"""PDF import (v125, Anna 2026-11-28: "please build a pdf import" for screenplay PDFs). Builds test PDFs here (a hand-written classic
PDF with standard fonts, a Chrome-printed PDF with embedded fonts and ToUnicode maps, and qpdf versions with object streams and
permission-only protection RC4/AES-128/AES-256 when qpdf is installed), imports them in the app and checks scenes, order, headers and
footers removed, protected and image-only PDFs. Original screenplay text written for this test. No network.
Run: python tests/pdf_import_browser.py"""
import json, os, shutil, socket, subprocess, sys, tempfile, time, zlib
from pathlib import Path
from playwright.sync_api import sync_playwright
SITE = Path(__file__).resolve().parents[1] / "site"
TMP = Path(tempfile.mkdtemp(prefix="sf-pdf-"))
with socket.socket() as s:
    s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]
fails, errors = [], []
def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c: fails.append(m)

# ---- an original two-page screenplay ----
PAGES = [
  ["FOR YOUR CONSIDERATION", "1 EXT. CLIFFTOP VILLAGE - NIGHT 1", "Rain lashes the longhouses. TOVA (16) sprints between them,", "a lantern swinging.", "TOVA", "They're in the sheep pens again!", "(CONTINUED)", "1."],
  ["FOR YOUR CONSIDERATION", "CONTINUED:", "2 INT. FORGE - CONTINUOUS 2", "BRAM, a one-armed smith, hammers a hook. He doesn't look up.", "BRAM", "Then the sheep are braver than you.", "3 EXT. SEA STACKS - DAWN 3", "Tova's skiff noses into fog. Something huge breathes nearby.", "2."],
  ["FOR YOUR CONSIDERATION", "4 INT. TOVA'S HUT - DAY 4", "Tova sketches a wing on birch bark. Café smell from the hearth.", "3."],
  ["FOR YOUR CONSIDERATION", "5 EXT. CLIFFTOP VILLAGE - DUSK 5", "The village gathers. Bram raises his hook.", "BRAM", "Tonight we listen instead of fight.", "4."],
]
def classic_pdf(path, pages, compress=False):
    """Hand-written PDF 1.4: Courier (WinAnsiEncoding), one Td/Tj per line, optional Flate content."""
    objs = []; add = lambda b: objs.append(b) or len(objs)
    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")
    kids = []; pages_id = 2 + 2 * len(pages) + 1
    content_ids = []
    for p in pages:
        y = 740; ops = [b"BT /F1 12 Tf 72 740 Td 14 TL"]
        first = True
        for line in p:
            esc = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)").encode("cp1252")
            ops.append((b"" if first else b"T* ") + b"(" + esc + b") Tj"); first = False
        ops.append(b"ET"); data = b"\n".join(ops)
        if compress: data = zlib.compress(data); cid = add(b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(data) + data + b"\nendstream")
        else: cid = add(b"<< /Length %d >>\nstream\n" % len(data) + data + b"\nendstream")
        content_ids.append(cid)
    for cid in content_ids:
        kids.append(add(b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 612 792] /Contents %d 0 R >>" % (len(objs) + len(pages) - len(kids) + 1 - 0 if False else 0, cid)))
    pages_obj = add(b"<< /Type /Pages /Kids [" + b" ".join(b"%d 0 R" % k for k in kids) + b"] /Count %d /Resources << /Font << /F1 %d 0 R >> >> >>" % (len(kids), font))
    for k in kids: objs[k - 1] = objs[k - 1].replace(b"/Parent 0 0 R", b"/Parent %d 0 R" % pages_obj)
    cat = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_obj)
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"); offs = []
    for i, o in enumerate(objs, 1): offs.append(len(out)); out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out); out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root %d 0 R /ID [<0123456789abcdef0123456789abcdef><0123456789abcdef0123456789abcdef>] >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, cat, x)
    path.write_bytes(bytes(out))
classic_pdf(TMP / "classic.pdf", PAGES); classic_pdf(TMP / "flate.pdf", PAGES, compress=True)
HTML = "<html><body style='font-family:Courier New,monospace;font-size:12pt'>" + "".join(
    "<div style='page-break-after:always'>" + "".join(f"<p style='margin:0 0 6pt 0'>{l.replace('&','&amp;').replace('<','&lt;')}</p>" for l in p) + "</div>" for p in PAGES) + "</body></html>"
QPDF = shutil.which("qpdf")
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.6)
try:
  with sync_playwright() as pw:
    br = pw.chromium.launch(); pg = br.new_page(); pg.set_content(HTML); pg.pdf(path=str(TMP / "chrome.pdf"), format="Letter"); pg.close()
    variants = ["classic", "flate", "chrome"]
    if QPDF:
        subprocess.run([QPDF, "--object-streams=generate", str(TMP / "chrome.pdf"), str(TMP / "objstm.pdf")], check=True); variants.append("objstm")
        for name, args in [("rc4", ["--encrypt", "", "owner1", "128", "--use-aes=n", "--"]), ("aes128", ["--encrypt", "", "owner2", "128", "--use-aes=y", "--"]), ("aes256", ["--encrypt", "", "owner3", "256", "--"])]:
            subprocess.run([QPDF, "--allow-weak-crypto"] + args + [str(TMP / "chrome.pdf"), str(TMP / f"{name}.pdf")], check=True); variants.append(name)
        subprocess.run([QPDF, "--encrypt", "userpw", "owner4", "256", "--", str(TMP / "chrome.pdf"), str(TMP / "locked.pdf")], check=True)
    else: print("-- qpdf not installed: object-stream and protected PDF checks skipped")
    # an image-only page (no text)
    img = zlib.compress(bytes([200] * 30))
    (TMP / "scan.pdf").write_bytes(b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>\nendobj\n4 0 obj\n<< /Length 30 >>\nstream\nq 612 0 0 792 0 0 cm /Im1 Do Q\nendstream\nendobj\n5 0 obj\n<< /Type /XObject /Subtype /Image /Width 10 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length " + str(len(img)).encode() + b" >>\nstream\n" + img + b"\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n")
    page = br.new_page(viewport={"width": 390, "height": 844}, service_workers="block"); page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"http://127.0.0.1:{PORT}/index.html"); page.wait_for_function("!!window.SFPdf&&!!idb")
    def read(name):
        data = list((TMP / f"{name}.pdf").read_bytes())
        return page.evaluate("""async d=>{try{const f=new File([new Uint8Array(d)],'Dragon Cliffs.pdf',{type:'application/pdf'});const r=await ffReadSource(f);
          return {ok:true,kind:r.kind||null,title:r.title,n:r.input.length,titles:r.input.map(x=>x.title),texts:r.input.map(x=>x.text)}}catch(e){return {ok:false,reason:e.message}}}""", data)
    for v in variants:
        r = read(v)
        ok(r["ok"] and r["kind"] == "screenplay" and r["n"] == 5, f"{v}: read as a screenplay with 5 scenes: " + json.dumps({k: r.get(k) for k in ("ok", "kind", "n", "reason")}))
        if not r["ok"]: continue
        ok(r["titles"] == ["EXT. CLIFFTOP VILLAGE - NIGHT", "INT. FORGE - CONTINUOUS", "EXT. SEA STACKS - DAWN", "INT. TOVA'S HUT - DAY", "EXT. CLIFFTOP VILLAGE - DUSK"], f"{v}: scenes in page order, scene numbers removed: " + json.dumps(r["titles"]))
        allt = "\n".join(r["texts"])
        ok("They're in the sheep pens again!" in allt and "Then the sheep are braver than you." in allt and "Café smell" in allt, f"{v}: dialogue and accented text intact")
        ok("FOR YOUR CONSIDERATION" not in allt and "(CONTINUED)" not in allt and "CONTINUED:" not in allt and not any(l.strip() in ("1.", "2.", "3.", "4.") for l in allt.split("\n")), f"{v}: repeated header, CONTINUED and page numbers removed")
    if QPDF:
        r = read("locked"); ok(not r["ok"] and "password" in r["reason"], "a PDF that needs a password is refused with a clear reason: " + str(r.get("reason")))
    r = read("scan"); ok(not r["ok"] and "no selectable text" in r["reason"], "an image-only PDF is refused with a clear reason: " + str(r.get("reason")))
    nf = page.evaluate("async()=>{const f=new File(['not a pdf'],'x.pdf',{type:'application/pdf'});try{await ffReadSource(f);return 'read'}catch(e){return e.message}}")
    ok("not a PDF" in nf, "a broken file is refused: " + nf)
    # whole import into a franchise universe and search
    data = list((TMP / "chrome.pdf").read_bytes())
    res = page.evaluate("""async d=>{const f=new File([new Uint8Array(d)],'Dragon Cliffs.pdf',{type:'application/pdf'});const p=await ffImportPreview(f,{mode:'smart',kind:'screenplay'});if(!p.ok)return {ok:false,reason:p.reason};
      const c=await p.commit();const u=ffUniverse(p.preview.universe);const hits=await ffSearchSource(u.id,'sheep pens');return {ok:c.ok,sources:u.sources.length,kind:u.sources[0].kind,hits:hits.length}}""", data)
    ok(res.get("ok") and res.get("hits", 0) >= 1, "a PDF screenplay imports into a universe and is searchable: " + json.dumps(res))
    msg = page.evaluate("async()=>{try{await ffReadSource(new File(['x'],'a.docx'));return ''}catch(e){return e.message}}")
    ok("PDF" in msg, "the unsupported-file message lists PDF: " + msg)
    ok(page.evaluate("fetch('fanfic-ui.js').then(r=>r.text()).then(t=>(t.match(/accept:\".epub,.pdf,/g)||[]).length)") == 3, "all three source file pickers accept PDF")
    br.close()
finally:
    srv.terminate(); shutil.rmtree(TMP, ignore_errors=True)
ok(not errors, "no page errors " + str(errors[:3]))
print("ERRORS:", fails); sys.exit(1 if fails else 0)
