"""Every bundle in the real catalog (site/bundles/index.json) installs and starts on a phone-sized fresh profile exactly as shipped:
SHA-256 matches, validation passes, one tap on Play installs and opens the opening scene, no model request is made, canon and Story Bible
text are available, provenance labels are kept, the reading of settings (length, point of view, modes) reaches the playthrough, and a
reload or a second Play does not duplicate anything. Run: python tests/bundle_catalog_browser.py"""
import hashlib, json, socket, subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]; SITE = ROOT / "site"
with socket.socket() as s:
    s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]
BASE = f"http://127.0.0.1:{PORT}"
fails, errors = [], []
def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c: fails.append(m)
CAT = json.loads((SITE / "bundles/index.json").read_text())
for e in CAT["bundles"]:
    data = (SITE / e["file"]).read_bytes()
    ok(hashlib.sha256(data).hexdigest() == e["sha256"] and len(data) == e["size"], f"{e['id']}: catalog SHA-256 and size match the file")
    r = subprocess.run(["node", str(ROOT / "tools/validate-bundle.mjs"), str(SITE / e["file"])], capture_output=True, text=True)
    ok(r.returncode == 0, f"{e['id']}: validator reports no issues" + ("" if r.returncode == 0 else ": " + r.stdout[-400:]))
POSTS = {"n": 0, "sys": ""}
def router(route):
    if route.request.url.startswith(BASE): return route.continue_()
    if route.request.method == "POST":
        POSTS["n"] += 1
        if route.request.url.startswith("https://openrouter.ai/") and POSTS.get("allow"):
            b = json.loads(route.request.post_data)
            if b.get("stream"):
                POSTS["sys"] = b["messages"][0]["content"] if isinstance(b["messages"][0]["content"], str) else json.dumps(b["messages"][0]["content"])
                return route.fulfill(status=200, content_type="text/event-stream", body="data: " + json.dumps({"choices": [{"delta": {"content": "The forest stirs.\n\n[[META]]\nENDING: none"}}]}) + "\n\ndata: [DONE]\n\n")
            return route.fulfill(json={"choices": [{"message": {"content": "- ok"}, "finish_reason": "stop"}]})
    return route.abort()
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.6)
try:
  with sync_playwright() as p:
    br = p.chromium.launch()
    for e in CAT["bundles"]:
        b = json.loads((SITE / e["file"]).read_text())
        pg = br.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block"); pg.set_default_timeout(30000)
        pg.on("pageerror", lambda x: errors.append(str(x))); pg.route("**/*", router)
        pg.goto(BASE + "/index.html"); pg.wait_for_selector("text=Ready to play")
        J = lambda x, *a: pg.evaluate(x, *a)
        # a key exists on this device (set up separately on the phone); nothing is transferred from another device
        J("(()=>{DB.key='sk-or-test-phone';DB.migrated=true;save();return null})()")
        t0 = time.time(); pg.locator(".bd-card", has_text=e["title"]).locator("button:has-text('Play')").click()
        pg.wait_for_function("DB.sessions.length===1&&!busy"); took = time.time() - t0
        se = J("DB.sessions[0]"); st = J("getStory(DB.sessions[0].storyId)"); S = b["story"]
        ok(st["title"] == S.get("title", b["title"]) and se["turns"][1]["text"].strip()[:60] == S["opening"].strip()[:60], f"{e['id']}: one tap installs and opens the opening scene ({took:.1f}s)")
        ok(se["char"]["name"] == S["player"]["name"] and se["len"] == str(S.get("length", "500")), f"{e['id']}: player and reply length ({se['len']}) set")
        ok(se["canon"]["pov"]["mode"] == S.get("pov", "second") and sorted(se["canon"]["mode"]["types"]) == sorted(S.get("modes", ["oc"])), f"{e['id']}: point of view and modes set")
        if S.get("start"): ok(se["canon"]["position"]["ch"] == S["start"]["at"], f"{e['id']}: starts at timeline position {S['start']['at']}")
        texts = ([S["prompt"]] if S.get("prompt") else []) + list(S.get("narratorRules", [])) + [n["text"] for n in b.get("memory", {}).get("notes", [])]
        norm = lambda t: " ".join(t.split()).lower(); uniq = len({norm(t) for t in texts if t.strip()}) + sum(1 for n in b.get("memory", {}).get("notes", []) if n.get("unlock") and [norm(x) for x in texts].count(norm(n["text"])) > 1)
        ok(len(se.get("notes", [])) == uniq, f"{e['id']}: {len(se.get('notes', []))} narrator rules and memory notes set (prompt, rules and notes, each instruction once)")
        ok(POSTS["n"] == 0, f"{e['id']}: no model request to install or start")
        u = J("ffUniverse('bundle-'+arguments[0])".replace("arguments[0]", json.dumps(e["id"])))
        ok(len(u["chars"]) == len(b["characters"]) and len([r for r in u["records"] if not r.get("untilRev")]) == len(b["facts"]) and len(u["events"]) == len(b["events"]), f"{e['id']}: {len(u['chars'])} characters, {len(b['facts'])} facts, {len(b['events'])} events installed")
        orig = sum(1 for f in b["facts"] if f.get("origin") in ("original", "secondary"))
        ok(sum(1 for r in u["records"] if r["canon"] in ("original", "secondary")) == orig, f"{e['id']}: {orig} original/secondary facts keep their label")
        n = J("(async id=>(await ffSourceChapters(ffUniverse('bundle-'+id))).length)", e["id"])
        ok(n == len(b.get("timeline", [])) + sum(len(v.get("sections", [])) for v in b.get("bible", [])), f"{e['id']}: {n} timeline and Story Bible sections searchable")
        cb = J("ffCanonFor(DB.sessions[0])"); ok(len(cb) > 400 and "FANFICTION CANON" in cb, f"{e['id']}: canon block ready ({len(cb)} characters)")
        pas = J("(async()=>{const s=DB.sessions[0];return await ffSourcePrompt(s,getStory(s.storyId),s.turns,s.turns[1].text)})()")
        ok("SOURCE PASSAGES" in pas, f"{e['id']}: Story Bible / timeline passages reach the narrator")
        # first real turn (simulated model): the narrator prompt carries the canon, the rules and the bundle's settings
        POSTS["allow"] = True; J("send('She opens her eyes and looks around.');null"); pg.wait_for_function("!busy&&DB.sessions[0].turns.length>=4"); POSTS["allow"] = False
        sp = POSTS["sys"]; tk = J("document.querySelector('#toast')?.textContent||''")
        ok("FANFICTION CANON" in sp and S["narratorRules"][0][:40] in sp and "too long" not in tk, f"{e['id']}: first reply's prompt has canon and narrator rules, not blocked ({len(sp)} characters)")
        pg.reload(); pg.wait_for_selector("text=Ready to play")
        ok(pg.locator(".bd-card", has_text=e["title"]).locator("text=Installed").count() == 1, f"{e['id']}: shows Installed after a reload")
        pg.locator(".bd-card", has_text=e["title"]).locator("button:has-text('Play')").click(); pg.wait_for_function("DB.sessions.length===2&&!busy")
        ok(J("DB.stories.filter(s=>s.bundle&&s.bundle.id===arguments[0]).length".replace("arguments[0]", json.dumps(e["id"]))) == 1 and J("Object.keys(DB.universes).length") == 1, f"{e['id']}: a second Play starts a new playthrough without reinstalling")
        pg.close()
    br.close()
finally:
    srv.terminate()
ok(not errors, "no page errors " + str(errors[:3]))
print("ERRORS:", fails); sys.exit(1 if fails else 0)
