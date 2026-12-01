"""Ready-to-play story bundles (v127, Anna 2026-11-30: "the final experience should require only selecting the story and pressing Play").
A fixture bundle (tests/fixtures/bundle-lantern-vale.json, original content) is served as the app's catalog. Checks: one-tap install and
play with no model request and no API key needed to install; canon, characters, laws, events, Story Bible text, memory notes and the
opening are ready; installing again is a no-op; existing stories, artwork, settings, credentials and memory are untouched; a failed save
rolls back and a retry succeeds; a corrupted download is refused; a newer revision updates in place and keeps playthroughs; everything
survives a reload. No network. Run: python tests/bundle_install_browser.py"""
import copy, hashlib, json, socket, subprocess, sys, time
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
B1 = json.loads((ROOT / "tests/fixtures/bundle-lantern-vale.json").read_text())
B2 = copy.deepcopy(B1); B2["revision"] = 2; B2["facts"].append({"id": "law-names", "kind": "law", "title": "The Name Law", "text": "Names spoken in the fog are remembered by it.", "firstAppears": 2})
STATE = {"bundle": json.dumps(B1).encode(), "rev": 1, "sha": None, "posts": 0}
def catalog():
    data = STATE["bundle"]; sha = STATE["sha"] or hashlib.sha256(data).hexdigest()
    return {"format": "story-forge-bundle-catalog", "version": 1, "bundles": [{"id": "lantern-vale", "title": "Lantern Vale", "summary": "Light is magic.", "revision": STATE["rev"], "file": "bundles/lantern-vale.json", "sha256": sha, "size": len(data)}]}
def router(route):
    u = route.request.url
    if u.startswith(BASE + "/bundles/index.json"): return route.fulfill(json=catalog())
    if u.startswith(BASE + "/bundles/lantern-vale.json"): return route.fulfill(body=STATE["bundle"], content_type="application/json")
    if u.startswith(BASE): return route.continue_()
    if route.request.method == "POST": STATE["posts"] += 1
    return route.abort()
SEED = {"key": "sk-or-test-not-real", "migrated": True, "theme": "paper", "modes": [{"n": "Swift", "id": "a/b", "d": ""}], "mode": 0, "chars": [], "found": {},
        "notes": [{"id": "g1", "text": "Global note stays.", "pri": "must", "on": True, "scope": {"type": "always"}}],
        "stories": [{"id": "mine", "kind": "story", "title": "My own story", "setting": "x", "cover": "data:image/png;base64,QUJD", "starts": [], "stats": [], "endings": [], "entries": []}],
        "sessions": [{"id": "s0", "storyId": "mine", "char": {"name": "Ann"}, "turns": [{"role": "user", "text": "hi", "hide": True}, {"role": "ai", "text": "Hello."}], "stats": {}, "mems": [{"t": "", "x": "A memory"}], "sugg": [], "ended": [], "updated": 1}]}
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.6)
try:
  with sync_playwright() as p:
    br = p.chromium.launch(); pg = br.new_page(viewport={"width": 390, "height": 844}, service_workers="block"); pg.set_default_timeout(15000)
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.route("**/*", router)
    pg.goto(BASE + "/index.html"); pg.wait_for_selector(".cta")
    pg.evaluate("s=>{localStorage.clear();localStorage.setItem('story-forge-v2',s)}", json.dumps(SEED)); pg.reload(); pg.wait_for_selector("text=Ready to play")
    J = lambda e, *a: pg.evaluate(e, *a)
    keep = J("JSON.stringify({s:DB.stories.find(s=>s.id==='mine'),se:DB.sessions.find(s=>s.id==='s0'),key:DB.key,notes:DB.notes,theme:DB.theme})")
    # a failed save rolls back cleanly
    J("window.__realCommit=commitSourceIndex;commitSourceIndex=async()=>({ok:false,applied:false,reason:'simulated storage failure'});null")
    r = J("async()=>await bdInstall('lantern-vale')")
    ok(not r["ok"] and "simulated" in r["reason"] and J("DB.stories.length") == 1 and not J("(DB.bundles||{})['lantern-vale']"), "a failed save leaves nothing half-installed: " + json.dumps(r))
    J("commitSourceIndex=__realCommit;null")
    # a corrupted download is refused
    STATE["sha"] = "0" * 64; J("BD_CAT=null;null")
    r = J("async()=>await bdInstall('lantern-vale')"); ok(not r["ok"] and "didn’t download completely" in r["reason"] and J("DB.stories.length") == 1, "a corrupted download is refused")
    STATE["sha"] = None; J("BD_CAT=null;null")
    # one tap: Play
    pg.reload(); pg.wait_for_selector("text=Ready to play"); pg.click(".bd-card button:has-text('Play')")
    pg.wait_for_function("DB.sessions.length===2&&!busy"); pg.wait_for_timeout(300)
    se = J("DB.sessions.find(s=>s.id!=='s0')"); st = J("getStory(DB.sessions.find(s=>s.id!=='s0').storyId)")
    ok(st["title"] == "Lantern Vale" and st["bundle"]["id"] == "lantern-vale", "Play installed the story")
    ok(se["turns"][1]["text"].startswith("Dusk settles over Lantern Vale") and se["char"]["name"] == "Wren", "the playthrough starts on the bundle's opening with its player character")
    ok(se["canon"]["universe"] == "bundle-lantern-vale" and se["canon"]["position"]["ch"] == 1, "the playthrough has the bundle's canon and start point")
    ok(len(se.get("notes", [])) == 3 and any("Promise Law" in n["text"] for n in se["notes"]), "narrator rules and memory notes are set up")
    ok(bool(se.get("memv2")) and bool(se.get("memRecall")), "story memory is on")
    ok(se.get("director") and se["director"]["settings"]["pacing"] == "slow", "Story Director settings applied")
    ok(STATE["posts"] == 0, "no model request was made to install or start")
    cb = J("ffCanonFor(DB.sessions.find(s=>s.id!=='s0'))")
    ok("Promise Law" in cb and "Threshold Law" in cb, "the bundle's laws reach the narrator: " + cb[:160].replace("\n", " | "))
    ok("The broken wick" in cb, "upcoming events come from the bundle's timeline")
    pas = J("(async()=>{const s=DB.sessions.find(s=>s.id!=='s0');return await ffSourcePrompt(s,getStory(s.storyId),s.turns,'the fog and the threshold')})()")
    ok("fog" in pas.lower() and "SOURCE PASSAGES" in pas, "Story Bible and timeline text are searchable without any import")
    # duplicate-safe
    r = J("async()=>await bdInstall('lantern-vale')")
    ok(r["ok"] and not r["applied"] and J("DB.stories.filter(s=>s.bundle&&s.bundle.id==='lantern-vale').length") == 1 and J("Object.keys(DB.universes).filter(k=>k.startsWith('bundle-')).length") == 1, "installing again changes nothing")
    ok(keep == J("JSON.stringify({s:DB.stories.find(s=>s.id==='mine'),se:DB.sessions.find(s=>s.id==='s0'),key:DB.key,notes:DB.notes,theme:DB.theme})"), "other stories, artwork, sessions, memory, settings and credentials are untouched")
    # survives reload
    pg.reload(); pg.wait_for_selector("text=Ready to play")
    ok(J("!!getStory(DB.bundles['lantern-vale'].storyId)&&!!ffUniverse('bundle-lantern-vale')") and J("(async()=>(await ffSourceChapters(ffUniverse('bundle-lantern-vale'))).length)()") == 5, "installed story, canon and text survive a reload")
    ok(pg.locator(".bd-card:has-text('Installed')").count() == 1, "the card shows it is installed")
    # a newer revision updates in place
    STATE["bundle"] = json.dumps(B2).encode(); STATE["rev"] = 2; J("BD_CAT=null;null"); pg.reload(); pg.wait_for_selector("text=Update and play")
    sid = J("DB.bundles['lantern-vale'].storyId"); n0 = J("DB.sessions.length")
    pg.click(".bd-card button:has-text('Update and play')"); pg.wait_for_function(f"DB.sessions.length==={n0+1}&&!busy")
    ok(J("DB.bundles['lantern-vale'].revision") == 2 and J("DB.bundles['lantern-vale'].storyId") == sid and J("DB.stories.filter(s=>s.bundle&&s.bundle.id==='lantern-vale').length") == 1, "the update keeps the same story")
    ok(J("ffUniverse('bundle-lantern-vale').records.some(r=>r.title==='The Name Law'&&!r.untilRev)") and J("ffUniverse('bundle-lantern-vale').rev") >= 2, "the update adds the new canon")
    ok(J("DB.sessions.filter(s=>s.storyId===DB.bundles['lantern-vale'].storyId).length") == 2, "earlier playthroughs are kept")
    # a fresh device with no key or data: installs, then asks for a provider to play
    pg2 = br.new_page(service_workers="block"); pg2.route("**/*", router); pg2.on("pageerror", lambda e: errors.append(str(e)))
    pg2.goto(BASE + "/index.html"); pg2.wait_for_selector("text=Ready to play"); pg2.click(".bd-card button:has-text('Play')"); pg2.wait_for_timeout(1500)
    ok(pg2.evaluate("!!DB.bundles&&!!DB.bundles['lantern-vale']&&!!ffUniverse('bundle-lantern-vale')") and pg2.evaluate("view.n") == "story", "a fresh device installs without any key or transferred data")
    br.close()
finally:
    srv.terminate()
ok(not errors, "no page errors " + str(errors[:3]))
print("ERRORS:", fails); sys.exit(1 if fails else 0)
