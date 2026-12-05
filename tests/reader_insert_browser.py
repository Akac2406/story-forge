"""Reader-insert names in the Library (v130, Anna 2026-12-05): books written with (Y/n) placeholders show and read aloud a name the
reader picks. Imports small original EPUBs through the real Library screen and checks: placeholders are detected and the name sheet
opens; the chapter shows the name; Listen reads the name (speech is stubbed); chapter titles and the menu use it; the stored book is
unchanged; changing or clearing the name works; "use for later books" applies to the next import; books without placeholders and
books imported before v130 behave. Run: python tests/reader_insert_browser.py"""
import io, json, socket, subprocess, sys, time, zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright
SITE = Path(__file__).resolve().parents[1] / "site"
with socket.socket() as s:
    s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]
BASE = f"http://127.0.0.1:{PORT}"; fails, errors = [], []
def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c: fails.append(m)
def epub(title, chapters):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        items = "".join(f'<item id="c{i}" href="c{i}.xhtml" media-type="application/xhtml+xml"/>' for i in range(len(chapters))); spine = "".join(f'<itemref idref="c{i}"/>' for i in range(len(chapters)))
        z.writestr("OEBPS/c.opf", f'<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{title}</dc:title></metadata><manifest>{items}</manifest><spine>{spine}</spine></package>')
        for i, (t, paras) in enumerate(chapters):
            z.writestr(f"OEBPS/c{i}.xhtml", f'<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>{t}</title></head><body><h1>{t}</h1>' + "".join(f"<p>{p}</p>" for p in paras) + "</body></html>")
    return b.getvalue()
long = "The lantern swung in the wind while the harbor bells rang across the water. " * 120
A = epub("Harbor Lights", [("Chapter One: Meeting (Y/n)", ["(Y/n) stepped onto the dock with her (h/c) hair tied back.", "“(y/n)!” Jake called. “Over here.”", "[Y/N]’s boots were soaked. " + long]),
                          ("Chapter Two", ["Y/N (L/n) signed the harbor ledger. " + long, "Nobody else saw the ship. " + long])])
B = epub("Second Tide", [("Chapter One", ["(Y/n) woke before dawn. " + long, "The tide was out. " + long])])
C = epub("Plain Book", [("Chapter One", ["Mara walked along the cliffs. " + long, "Answer the letter, she thought. " + long])])
TMP = Path("/tmp/sf_ins"); TMP.mkdir(exist_ok=True)
for n, d in (("harbor.epub", A), ("second.epub", B), ("plain.epub", C)): (TMP / n).write_bytes(d)
SEED = {"key": "sk-or-test-not-real", "migrated": True, "theme": "paper", "modes": [{"n": "Swift", "id": "a/b", "d": ""}], "mode": 0, "chars": [], "found": {}, "stories": [], "sessions": [],
        "books": [{"id": "old1", "title": "Old Book", "author": "", "n": 1, "w": 50, "pos": {"c": 0, "y": 0}, "at": 1, "chT": ["Chapter One"]}]}
STUB = """window.__spoken=[];const SS={speaking:false,paused:false,pending:false,speak(u){window.__spoken.push(u.text);setTimeout(()=>{u.onstart&&u.onstart();setTimeout(()=>u.onend&&u.onend(),5)},5)},cancel(){},pause(){},resume(){},getVoices(){return[]},addEventListener(){},removeEventListener(){}};
Object.defineProperty(window,'speechSynthesis',{value:SS,configurable:true});window.SpeechSynthesisUtterance=function(t){this.text=t};"""
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.6)
try:
  with sync_playwright() as p:
    br = p.chromium.launch(); pg = br.new_page(viewport={"width": 390, "height": 844}, service_workers="block"); pg.set_default_timeout(15000)
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.add_init_script(STUB)
    pg.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE) else r.abort())
    pg.goto(BASE + "/index.html"); pg.wait_for_selector(".cta")
    pg.evaluate("s=>{localStorage.clear();localStorage.setItem('story-forge-v2',s)}", json.dumps(SEED)); pg.reload(); pg.wait_for_selector(".cta")
    J = lambda e, *a: pg.evaluate(e, *a)
    J("async()=>{await idbSet('book:old1',JSON.stringify([{t:'Chapter One',p:['(Y/n) found the old map.']}]))}")
    ok(J("VER") >= 130, "version 130 or later")
    J("go({n:'home',tab:'library'})"); pg.wait_for_selector("text=Import an EPUB or text file")
    pg.set_input_files("input[type=file][accept*='.epub']", str(TMP / "harbor.epub")); pg.wait_for_selector("#sheetbg :text('Reader-insert names')")
    t = pg.inner_text("#sheetbg")
    tu = t.upper(); ok("YOUR NAME (Y/N)" in tu and "LAST NAME (L/N)" in tu and "HAIR COLOR (H/C)" in tu and "EYE COLOR" not in tu, "importing a (Y/n) book opens the name sheet with the placeholders it uses")
    b = J("DB.books.find(b=>b.title==='Harbor Lights')"); ok(sorted(b["insKeys"]) == ["hc", "ln", "yn"], "placeholders are recorded: " + str(b["insKeys"]))
    fields = pg.locator("#sheetbg input[type=text], #sheetbg input:not([type])")
    fields.nth(0).fill("Anna"); fields.nth(1).fill("Kay"); fields.nth(2).fill("auburn")
    pg.click("#sheetbg label:has-text('Use these for books I import later')"); pg.click("#sheetbg button:has-text('Save')"); pg.wait_for_timeout(300)
    ok(J("DB.books.find(b=>b.title==='Harbor Lights').ins") == {"yn": "Anna", "ln": "Kay", "hc": "auburn"} and J("DB.insDefault.yn") == "Anna", "the names are saved for this book and as the default")
    bid = b["id"]; J(f"go({{n:'book',id:'{bid}'}})"); pg.wait_for_selector(".bookpage .body p")
    body = pg.inner_text(".bookpage")
    ok("Anna stepped onto the dock with her auburn hair" in body and "“Anna!” Jake called" in body and "Anna’s boots" in body and "Meeting Anna" in body, "the chapter shows the name, possessives and hair color")
    ok("(Y/n)" not in body and "[Y/N]" not in body and "(y/n)" not in body and "choose a name" not in body.lower(), "no placeholders or prompt remain")
    raw = J(f"(async()=>await idbGet('book:{bid}'))()"); ok("(Y/n) stepped onto the dock" in raw and "Anna" not in raw, "the stored book is unchanged")
    J(f"bookToc(DB.books.find(b=>b.id==='{bid}'))"); ok("Chapter One: Meeting Anna" in pg.inner_text("#sheetbg"), "chapter titles use the name"); J("closeSheet(true)")
    J(f"bookMenu(DB.books.find(b=>b.id==='{bid}'))"); ok("Reader-insert names" in pg.inner_text("#sheetbg") and "Anna" in pg.inner_text("#sheetbg"), "the book menu shows Reader-insert names"); J("closeSheet(true)")
    # listening reads the name
    pg.click("button[aria-label=Listen]"); pg.wait_for_selector("#sheetbg :text('Read here')"); pg.click("#sheetbg button:has-text('Read here')"); pg.wait_for_timeout(1200)
    spoken = " ".join(J("window.__spoken"))
    ok("Anna stepped onto the dock" in spoken and "(Y/n)" not in spoken and "Y/N" not in spoken, "Listen reads the name aloud: " + spoken[:90])
    J("try{ttsStop()}catch(e){}")
    # next chapter: last name
    J(f"go({{n:'book',id:'{bid}',c:1}})"); pg.wait_for_selector(".bookpage .body p"); ok(J("DB.books.find(b=>b.title==='Harbor Lights').n") == 2 and "Anna Kay signed the harbor ledger" in pg.inner_text(".bookpage"), "chapter two uses the first and last name")
    # change the name, then clear it
    J(f"insSheet(DB.books.find(b=>b.id==='{bid}'))"); f = pg.locator("#sheetbg input[type=text], #sheetbg input:not([type])"); f.nth(0).fill("Lyra"); pg.click("#sheetbg button:has-text('Save')"); pg.wait_for_timeout(400)
    ok("Lyra Kay signed" in pg.inner_text(".bookpage"), "changing the name updates the page")
    J(f"insSheet(DB.books.find(b=>b.id==='{bid}'))"); f = pg.locator("#sheetbg input[type=text], #sheetbg input:not([type])")
    for i in range(3): f.nth(i).fill("")
    pg.click("#sheetbg button:has-text('Save')"); pg.wait_for_timeout(400)
    t = pg.inner_text(".bookpage"); ok("Y/N (L/n) signed" in t and "Choose a name" in t, "clearing the names brings the placeholders back with a Choose a name prompt")
    # next import uses the default
    J("go({n:'home',tab:'library'})"); pg.wait_for_selector("text=Import an EPUB or text file")
    pg.set_input_files("input[type=file][accept*='.epub']", str(TMP / "second.epub")); pg.wait_for_function("DB.books.some(b=>b.title==='Second Tide')"); pg.wait_for_timeout(300)
    ok(J("DB.books.find(b=>b.title==='Second Tide').ins.yn") == "Anna" and not pg.locator("#sheetbg").count(), "the next (Y/n) book uses the saved default without asking")
    # a book without placeholders
    pg.set_input_files("input[type=file][accept*='.epub']", str(TMP / "plain.epub")); pg.wait_for_function("DB.books.some(b=>b.title==='Plain Book')"); pg.wait_for_timeout(300)
    pb = J("DB.books.find(b=>b.title==='Plain Book')")
    ok(pb["insKeys"] == [] and "ins" not in pb and not pg.locator("#sheetbg").count(), "a book without placeholders is left alone")
    J(f"bookMenu(DB.books.find(b=>b.title==='Plain Book'))"); ok("Reader-insert names" not in pg.inner_text("#sheetbg"), "and its menu has no names row"); J("closeSheet(true)")
    # a book imported before v130
    J("go({n:'book',id:'old1'})"); pg.wait_for_selector(".bookpage .body p")
    ok(J("DB.books.find(b=>b.id==='old1').insKeys") == ["yn"] and "Choose a name" in pg.inner_text(".bookpage"), "an older book is checked when opened and offers Choose a name")
    br.close()
finally:
    srv.terminate()
ok(not errors, "no page errors " + str(errors[:3]))
print("ERRORS:", fails); sys.exit(1 if fails else 0)
