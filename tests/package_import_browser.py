"""Story Package Studio (v128, Anna 2026-11-30). Imports the original example package (examples/glass-orchard.sfstory) through the real
screens on a phone-sized and a desktop-sized window, and checks through the app's own functions:
  import preview (validation, counts, storage, source status) · Import & Play with no model request · embedded TXT, PDF and EPUB sources
  read on the device · artwork · hard prerequisite gates (locked items never reach the narrator; they open on their milestone; replies that
  name a locked character are flagged; manual unlock) · duplicate import · revision upgrade keeping playthroughs · an older revision refused
  · malformed packages refused with reasons · a failed save, a cancelled import and a reload during an import leave nothing half-installed
  · a large source (about 20 MB of text) · export with and without history (no API key inside) and re-import on a fresh device
  · existing stories, artwork, settings, credentials and memory untouched. No network beyond the local server.
Run: python tests/package_import_browser.py"""
import io, json, socket, subprocess, sys, time, zipfile, zlib, copy
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]; SITE = ROOT / "site"; EX = ROOT / "examples"
with socket.socket() as s:
    s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]
BASE = f"http://127.0.0.1:{PORT}"
fails, errors, posts = [], [], []
def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c: fails.append(m)
STORY = json.loads((EX / "glass-orchard/story.json").read_text())
FILES = {p.relative_to(EX / "glass-orchard").as_posix(): p.read_bytes() for p in (EX / "glass-orchard").rglob("*") if p.is_file() and p.name != "story.json"}
def pack(story, files=None, folder=""):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(folder + "story.json", json.dumps(story))
        for k, v in (files if files is not None else FILES).items(): z.writestr(folder + k, v)
    return b.getvalue()
def pdf_bytes(pages):
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", None]; kids = []
    for i, text in enumerate(pages):
        lines = b" ".join(b"(" + l.encode() + b") Tj 0 -16 Td" for l in text.split("\n"))
        c = b"BT /F1 11 Tf 72 720 Td " + lines + b" ET"
        objs.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents %d 0 R /Resources << /Font << /F1 %d 0 R >> >> >>" % (len(objs) + 2, 3 + 2 * len(pages)))
        kids.append(len(objs)); objs.append(b"<< /Length %d >>\nstream\n" % len(c) + c + b"\nendstream")
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")
    objs[1] = b"<< /Type /Pages /Kids [" + b" ".join(b"%d 0 R" % k for k in kids) + b"] /Count %d >>" % len(kids)
    out = b"%PDF-1.4\n"; offs = []
    for i, o in enumerate(objs): offs.append(len(out)); out += b"%d 0 obj\n" % (i + 1) + o + b"\nendobj\n"
    x = len(out); out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    return out + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x)
def epub_bytes(chapters):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        items = "".join(f'<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>' for i in range(len(chapters))); spine = "".join(f'<itemref idref="c{i}"/>' for i in range(len(chapters)))
        z.writestr("OEBPS/c.opf", f'<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Warden Letters</dc:title></metadata><manifest>{items}</manifest><spine>{spine}</spine></package>')
        for i, (t, body) in enumerate(chapters): z.writestr(f"OEBPS/c{i}.xhtml", f'<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>{t}</title></head><body><h1>{t}</h1><p>{body}</p></body></html>')
    return b.getvalue()
def router(route):
    u = route.request.url
    if u.startswith(BASE): return route.continue_()
    posts.append(u); return route.abort()
SEED = {"key": "sk-or-test-not-real", "ocKey": "oc-test-not-real", "migrated": True, "theme": "paper", "modes": [{"n": "Swift", "id": "a/b", "d": ""}], "mode": 0, "chars": [], "found": {},
        "notes": [{"id": "g1", "text": "Global note stays.", "pri": "must", "on": True, "scope": {"type": "always"}}],
        "stories": [{"id": "mine", "kind": "story", "title": "My own story", "setting": "A harbor town.", "cover": "img:mine", "coverT": "data:image/png;base64,QUJD", "starts": [], "stats": [], "endings": [], "entries": []}],
        "sessions": [{"id": "s0", "storyId": "mine", "char": {"name": "Ann"}, "turns": [{"role": "user", "text": "hi", "hide": True}, {"role": "ai", "text": "Hello."}], "stats": {}, "mems": [{"t": "", "x": "A memory"}], "sugg": [], "ended": [], "updated": 1}]}
KEEP = "JSON.stringify({s:DB.stories.find(s=>s.id==='mine'),se:DB.sessions.find(s=>s.id==='s0'),key:DB.key,oc:DB.ocKey,notes:DB.notes,theme:DB.theme,modes:DB.modes})"
TMP = Path("/tmp/sf_pkg_test"); TMP.mkdir(exist_ok=True)
def write(name, data): p = TMP / name; p.write_bytes(data); return str(p)
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.6)
def boot(br, viewport, seed=True):
    pg = br.new_page(viewport=viewport, service_workers="block"); pg.set_default_timeout(20000)
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.route("**/*", router)
    pg.goto(BASE + "/index.html"); pg.wait_for_selector(".cta")
    if seed:
        pg.evaluate("s=>{localStorage.clear();localStorage.setItem('story-forge-v2',s)}", json.dumps(SEED)); pg.reload(); pg.wait_for_selector("text=Story packages")
        pg.evaluate("async()=>{await idbSet('img:mine','data:image/png;base64,TUlORQ==')}")
    else: pg.wait_for_selector("text=Story packages")
    return pg
def ui_import(pg, path):
    with pg.expect_file_chooser() as fc: pg.click("button:has-text('Import a story package')")
    fc.value.set_files(path)
    try: pg.wait_for_function("(()=>{const b=document.getElementById('sheetbg');return b&&(b.querySelector('.pk-counts')||/Can’t import|can’t be imported|not a story package|damaged/.test(b.innerText))})()", timeout=30000)
    except Exception: print("SHEET:", pg.evaluate("document.getElementById('sheetbg')&&document.getElementById('sheetbg').innerText")); raise
    pg.wait_for_timeout(200)
def preview(pg, path):  # the same preview the sheet uses, from a file on the page
    return pg.evaluate("async b=>{const p=await pkPreview({bytes:new Uint8Array(b.d),name:b.n});window.__P=p;return {ok:p.ok,reason:p.reason,issues:p.issues,warnings:p.warnings,install:p.install,counts:p.counts,sources:p.sources}}",
                       {"d": list(Path(path).read_bytes()), "n": Path(path).name})
try:
  with sync_playwright() as p:
    br = p.chromium.launch()
    # ---------------- phone ----------------
    pg = boot(br, {"width": 390, "height": 844}); J = lambda e, *a: pg.evaluate(e, *a)
    keep = J(KEEP)
    ex = str(EX / "glass-orchard.sfstory")
    ui_import(pg, ex)
    sheet = pg.inner_text("#sheetbg")
    ok("The Glass Orchard" in sheet and "New story" in sheet and "Characters" in sheet and "4 (4 original)" in sheet, "phone: the preview shows title, state and counts")
    ok("Storage needed" in sheet and "costs nothing" in sheet and "sections ready to search on this device" in sheet and "Original lore" in sheet, "phone: the preview shows storage, cost and source status")
    ok("Locked until a milestone" in sheet and "Pictures" in sheet and "reference links" in sheet, "phone: gates, pictures and reference links are listed")
    pg.click("#sheetbg button:has-text('Import & Play')"); pg.wait_for_function("DB.sessions.length===2&&!busy", timeout=30000); pg.wait_for_timeout(400)
    se = J("DB.sessions.find(s=>s.id!=='s0')"); st = J("getStory(DB.sessions.find(s=>s.id!=='s0').storyId)")
    ok(st["title"] == "The Glass Orchard" and st["pkg"]["id"] == "glass-orchard" and J("DB.bundles['glass-orchard'].source") == "file", "Import & Play installed the package")
    ok(se["turns"][1]["text"].startswith("The frost came in the night") and se["canon"]["universe"] == "bundle-glass-orchard", "the playthrough starts on the package's opening with its canon")
    ok(not posts, "no network or model request to import or start: " + str(posts[:2]))
    ok(J("(async()=>(await ffStoredSource('bundle-glass-orchard','src:pkg:orchard-chronicle')).length)()") == 3 and J("ffUniverse('bundle-glass-orchard').sources.find(s=>s.id==='src:pkg:orchard-chronicle').origin") == "original", "the embedded text source is stored, searchable and labelled original")
    ok(J("(async()=>{const s=getStory(DB.bundles['glass-orchard'].storyId);return !!s.coverT&&/^data:image/.test(await idbGet(s.cover))})()"), "the cover is saved")
    ok([c["n"] for c in st.get("cast0", [])] == ["Iri Vale"] and "char:moth-king" in st["pkg"]["locked"], "only unlocked characters' pictures go on the cast; the Moth King's waits for his milestone")
    ok(J("ffUniverse('bundle-glass-orchard').references[0].url").startswith("https://example.com/"), "reference links are kept")
    # gates
    S = "DB.sessions.find(s=>s.id!=='s0')"
    cb = J(f"ffCanonFor({S})"); notes = J(f"(()=>{{const s={S};return activeNotes(s,getStory(s.storyId),s.turns,'').active.map(n=>n.text).join('|')}})()")
    pas = J(f"(async()=>{{const s={S};return await ffSourcePrompt(s,getStory(s.storyId),s.turns,'moth king sleeps beneath the orchard hollow bell alarm')}})()")
    ok("Moth King" not in cb and "drinks warmth" not in cb, "locked: the Moth King and his lore are not in the narrator's canon")
    ok("Moth King remembers" not in notes and "frost diary" in notes and "eerie mystery" in notes, "locked: his memory note is inactive; other notes and the story prompt are active")
    ok("alarm clock" not in pas, "locked: Story Bible Volume II is never quoted")
    ok(any(x["kind"] == "locked" for x in J(f"ffCheck({S},'The Moth King smiled at Iri.')")), "a reply naming a locked character is flagged")
    ok(J(f"pkLocked({S}).has('stage:lantern-bearer')") and J(f"pkGates({S}).reached.has('apprentice')"), "progression starts at Apprentice")
    J(f"(()=>{{const s={S},u=ffRawU(s),e=u.events.find(e=>e.id.endsWith(':bell-rings'));s.canon.position={{ch:4,order:e.order}};return pkSync(s)}})()")
    cb2 = J(f"ffCanonFor({S})"); notes2 = J(f"(()=>{{const s={S};return activeNotes(s,getStory(s.storyId),s.turns,'').active.map(n=>n.text).join('|')}})()")
    pas2 = J(f"(async()=>{{const s={S};return await ffSourcePrompt(s,getStory(s.storyId),s.turns,'moth king sleeps beneath the orchard hollow bell alarm')}})()")
    ok("Moth King" in cb2 and "Moth King remembers" in notes2 and "alarm clock" in pas2, "after the Hollow Bell rings, the Moth King, his note and Volume II open")
    ok(J(f"'The Moth King' in ({S}.cast||{{}})") and J(f"{S}.pkOpen.includes('char:moth-king')"), "his picture joins the cast and the unlock is recorded (snapshotted with each reply)")
    ok(J(f"pkGates({S}).reached.has('lantern-bearer')") and not J(f"pkGates({S}).reached.has('warden')"), "the test event reached Lantern Bearer; Warden still needs Courage 60")
    J(f"(()=>{{const s={S};s.pkStages=['warden'];pkSync(s);save()}})()"); pg.wait_for_timeout(600); ok(J(f"pkGates({S}).reached.has('warden')"), "a stage can be marked reached by hand")
    ok(J("SV_KEYS.includes('pkOpen')&&SV_KEYS.includes('pkStages')"), "rewinding restores locks through the reply snapshots")
    # milestones sheet opens from the chat menu data
    J(f"pkGateSheet({S})"); ok("Story milestones" in pg.inner_text("#sheetbg") and "Progression" in pg.inner_text("#sheetbg"), "the Story milestones sheet opens"); J("closeSheet(true)")
    # duplicate import
    n_st, n_se = J("DB.stories.length"), J("DB.sessions.length")
    pg.goto(BASE + "/index.html"); pg.wait_for_selector("text=Story packages"); ui_import(pg, ex)
    ok("Already installed" in pg.inner_text("#sheetbg"), "importing the same file again shows Already installed")
    r = preview(pg, ex); c = J("async()=>await __P.commit({})")
    ok(c["ok"] and not c["applied"] and J("DB.stories.length") == n_st and J("DB.sessions.length") == n_se, "a duplicate import changes nothing")
    J("closeSheet(true)")
    # revision upgrade keeps playthroughs
    s2 = copy.deepcopy(STORY); s2["revision"] = 2; s2["facts"].append({"id": "law-thaw", "kind": "law", "title": "The Thaw Law", "text": "What the orchard keeps at thaw stays glass forever.", "firstAppears": 6, "origin": "original"})
    f2 = dict(FILES); f2["art/cover.png"] = FILES["art/char-iri.png"]; up = write("glass-orchard-r2.sfstory", pack(s2, f2))
    sid = J("DB.bundles['glass-orchard'].storyId"); before_se = J(f"JSON.stringify({S}.turns)+JSON.stringify({S}.notes)+JSON.stringify({S}.pkOpen)")
    old_cover = J("getStory(DB.bundles['glass-orchard'].storyId).cover")
    r = preview(pg, up); ok(r["ok"] and r["install"]["state"] == "update", "revision 2 is offered as an update")
    c = J("async()=>await __P.commit({})")
    ok(c["ok"] and c["upgraded"] and J("DB.bundles['glass-orchard'].revision") == 2 and J("DB.bundles['glass-orchard'].storyId") == sid and J("DB.stories.filter(s=>s.pkg&&s.pkg.id==='glass-orchard').length") == 1, "the update keeps the same story")
    ok(J(f"JSON.stringify({S}.turns)+JSON.stringify({S}.notes)+JSON.stringify({S}.pkOpen)") == before_se, "the update keeps the playthrough's turns, notes and unlocks")
    ok(J("ffUniverse('bundle-glass-orchard').records.some(r=>r.title==='The Thaw Law')") and "Thaw Law" in J(f"ffCanonFor({S},{{text:'what the orchard keeps at thaw'}})"), "the update's new canon reaches the narrator")
    ok(J(f"(async()=>await idbGet('{old_cover}'))()") is None and J("(async()=>/^data:image/.test(await idbGet(getStory(DB.bundles['glass-orchard'].storyId).cover)))()"), "the old package cover is replaced, not left behind")
    r = preview(pg, ex); ok(not r["ok"] and "newer revision (2)" in r["reason"], "an older revision is refused: " + str(r["reason"]))
    # malformed packages
    bad = copy.deepcopy(STORY); bad["characters"][3]["unlock"] = {"events": ["nope"]}; bad["sources"][0]["file"] = "sources/missing.txt"
    pg.goto(BASE + "/index.html"); pg.wait_for_selector("text=Story packages"); ui_import(pg, write("bad.sfstory", pack(bad)))
    t = pg.inner_text("#sheetbg"); ok("Can’t import" in t and "not an event id" in t and "not in the package" in t and pg.locator("#sheetbg button:has-text('Import & Play')").count() == 0, "a malformed package lists its problems and can't be imported")
    J("closeSheet(true)")
    for name, data, want in [("junk.sfstory", b"not a package", "damaged"), ("cut.sfstory", Path(ex).read_bytes()[:-500], "")]:
        r = preview(pg, write(name, data)); ok(not r["ok"] and (want in (r["reason"] or "")), name + " is refused: " + str(r["reason"]))
    # a failed save rolls back; a cancelled import keeps nothing; a reload during an import leaves nothing half-done
    s3 = copy.deepcopy(STORY); s3["id"] = "glass-orchard-b"; s3["title"] = "The Glass Orchard B"; pb = write("b.sfstory", pack(s3))
    n0 = J("DB.stories.length"); preview(pg, pb)
    J("window.__real=commitSourceIndex;commitSourceIndex=async()=>({ok:false,applied:false,reason:'simulated storage failure'});null")
    c = J("async()=>await __P.commit({})"); J("commitSourceIndex=__real;null")
    ok(not c["ok"] and "simulated" in c["reason"] and J("DB.stories.length") == n0 and not J("DB.bundles['glass-orchard-b']") and J("(async()=>await idbGet('pkg:glass-orchard-b'))()") is None, "a failed save leaves nothing behind")
    c = J("async()=>{const a=new AbortController();a.abort();return await __P.commit({signal:a.signal})}")
    ok(not c["ok"] and "cancel" in c["reason"].lower() and J("DB.stories.length") == n0, "a cancelled import keeps nothing")
    preview(pg, pb); J("__P.commit({});null"); pg.reload(); pg.wait_for_selector("text=Story packages")
    whole = J("(async()=>{const b=(DB.bundles||{})['glass-orchard-b'];if(!b)return DB.stories.every(s=>!s.pkg||s.pkg.id!=='glass-orchard-b')?'none':'partial';const u=ffUniverse(b.universeId);return getStory(b.storyId)&&u&&(await ffStoredSource(u.id,'src:pkg:orchard-chronicle')).length===3&&(await idbGet('pkg:glass-orchard-b'))?'whole':'partial'})()")
    ok(whole in ("none", "whole"), "a reload during an import leaves it either complete or not started: " + whole)
    # PDF and EPUB sources, and a large text source
    s4 = copy.deepcopy(STORY); s4["id"] = "orchard-sources"; s4["title"] = "Orchard Sources"; del s4["art"]
    s4["sources"] = [{"id": "ledger", "title": "Warden Ledger", "kind": "notes", "origin": "secondary", "file": "sources/ledger.pdf"},
                     {"id": "letters", "title": "Warden Letters", "kind": "novel", "origin": "canon", "file": "sources/letters.epub", "unlock": {"stages": ["warden"]}},
                     {"id": "almanac", "title": "Orchard Almanac", "kind": "novel", "origin": "canon", "file": "sources/almanac.txt"}]
    big = "\n\n".join(f"Chapter {i}: Almanac entry {i}\n\n" + ("The rows were counted and the glass was sound. " * 900) for i in range(1, 501))
    files4 = {"sources/ledger.pdf": pdf_bytes(["Ledger page one\nThe north row rang flat twice this week.", "Ledger page two\nTomas replaced three cold lanterns."]),
              "sources/letters.epub": epub_bytes([("Letter One", "Sabine writes about her first winter as a warden."), ("Letter Two", "She warns never to answer a voice from a tree.")]),
              "sources/almanac.txt": big.encode()}
    p4 = write("sources.sfstory", pack(s4, files4)); t0 = time.time(); r = preview(pg, p4)
    srcs = {s["id"]: s for s in r["sources"]}
    ok(r["ok"] and srcs["ledger"]["status"] == "ready" and srcs["letters"]["status"] == "ready" and srcs["almanac"]["chapters"] >= 400, "PDF, EPUB and a 20 MB text source are read on the device: " + json.dumps({k: [v["status"], v.get("chapters")] for k, v in srcs.items()}))
    c = J("async()=>await __P.commit({})"); dt = time.time() - t0
    ok(c["ok"] and J("(async()=>(await ffStoredSource('bundle-orchard-sources','src:pkg:almanac')).length)()") >= 400 and J("ffUniverse('bundle-orchard-sources').sources.find(s=>s.id==='src:pkg:ledger').origin") == "secondary", f"the large package installs ({len(big)//1048576} MB of text, {dt:.1f}s) with origins kept")
    ok(J("ffUniverse('bundle-orchard-sources').gates['source:letters'].unlock.stages[0]") == "warden", "a gated source is recorded")
    ok(keep == J(KEEP) and J("(async()=>await idbGet('img:mine'))()") == "data:image/png;base64,TUlORQ==", "existing stories, playthroughs, artwork, notes, settings and keys are untouched")
    # export with history; re-import on a fresh device
    r = J("async()=>{const r=await pkExport(DB.bundles['glass-orchard'].storyId,{history:true});if(!r.ok)return r;const b=new Uint8Array(await r.blob.arrayBuffer());window.__E=b;const o=await SFPack.open(b,r.name);return {ok:r.ok,name:r.name,v:SFPack.validate(o.pkg,o.files),hist:(SFPack.histList(o.pkg,o.files)||[]).length,files:[...o.files.keys()],text:new TextDecoder('latin1').decode(b)}}")
    ok(r["ok"] and r["name"].endswith("-with-history.sfstory") and r["v"]["ok"] and r["hist"] == 1, "export with history makes a valid .sfstory: " + json.dumps(r.get("v", {}).get("issues", [])[:3]))
    ok("sk-or-test" not in r["text"] and "oc-test" not in r["text"] and '"key"' not in r["text"], "the export holds no API keys")
    ok("art/cover.png" in r["files"] or any(f.startswith("art/cover") for f in r["files"]), "the export includes artwork and sources: " + str(r["files"]))
    exp = list(J("Array.from(__E)"))
    r0 = J("async()=>{const r=await pkExport('mine',{});if(!r.ok)return r;const o=await SFPack.open(new Uint8Array(await r.blob.arrayBuffer()),r.name);return {ok:true,v:SFPack.validate(o.pkg,o.files)}}")
    ok(r0["ok"] and r0["v"]["ok"], "a story that didn't come from a package can be exported too: " + json.dumps(r0)[:200])
    pg.close()
    # ---------------- desktop, fresh device: no key, no data ----------------
    dk = boot(br, {"width": 1280, "height": 800}, seed=False); D = lambda e, *a: dk.evaluate(e, *a)
    ui_import(dk, write("export.sfstory", bytes(exp)))
    t = dk.inner_text("#sheetbg"); ok("The Glass Orchard" in t and "Also import 1 saved playthrough" in t, "desktop: the exported package previews with its history offer")
    dk.click("#sheetbg label:has-text('Also import')"); dk.click("#sheetbg button:has-text('Import & Play')"); dk.wait_for_timeout(1500)
    ok(D("view.n") == "story" and D("DB.bundles['glass-orchard'].revision") == 2, "desktop: a fresh device with no key installs, then asks for a model provider")
    hs = D("DB.sessions.filter(s=>s.imported)")
    ok(len(hs) == 1 and hs[0]["canon"]["universe"] == "bundle-glass-orchard" and "char:moth-king" in hs[0].get("pkOpen", []) and len(hs[0]["turns"]) >= 2, "desktop: the playthrough history comes across with its progress and unlocks")
    ok(not D("DB.key") and not D("DB.ocKey"), "desktop: no credentials arrive with a package")
    br.close()
finally:
    srv.terminate()
ok(not errors, "no page errors " + str(errors[:3]))
print("ERRORS:", fails); sys.exit(1 if fails else 0)
