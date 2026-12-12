"""Equestrian Adventures revision 1 -> revision 2 on a fresh phone profile (v131, requested by Anna and ChatGPT 2026-12-11).
Installs revision 1 from the app's catalog, plays, adds personal notes, an edited and a switched-off package note, memories and progress,
then serves revision 2 and updates. Checks: progress kept; old slow-pacing rules replaced, not kept alongside; new rules and the story
prompt in place; personal notes, edits, switched-off notes, global notes and memories intact; director pacing values reach the engine;
progression stages need marking (they no longer all open at once); Thanatos needs Stage VI and Adulthood confirmed; the new rules,
the director block and the gates reach the actual generation prompt (simulated model, no paid request). Run: python tests/eq_rev2_upgrade_browser.py"""
import json, socket, subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]; SITE = ROOT / "site"
REV1 = subprocess.check_output(["git", "-C", str(ROOT), "show", "0ddc32b:site/bundles/equestrian-adventures.json"])
REV1_CAT = subprocess.check_output(["git", "-C", str(ROOT), "show", "0ddc32b:site/bundles/index.json"])
REV2 = (SITE / "bundles/equestrian-adventures.json").read_bytes(); REV2_CAT = (SITE / "bundles/index.json").read_bytes()
with socket.socket() as s:
    s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]
BASE = f"http://127.0.0.1:{PORT}"; fails, errors = [], []; SERVE = {"rev": 1}; POSTS = {"allow": False, "sys": "", "all": ""}
def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c: fails.append(m)
def router(route):
    u = route.request.url
    if u.startswith(BASE + "/bundles/index.json"): return route.fulfill(body=REV1_CAT if SERVE["rev"] == 1 else REV2_CAT, content_type="application/json")
    if u.startswith(BASE + "/bundles/equestrian-adventures.json"): return route.fulfill(body=REV1 if SERVE["rev"] == 1 else REV2, content_type="application/json")
    if u.startswith(BASE): return route.continue_()
    if route.request.method == "POST" and u.startswith("https://openrouter.ai/") and POSTS["allow"]:
        b = json.loads(route.request.post_data)
        if b.get("stream"):
            m = b["messages"]; POSTS["sys"] = m[0]["content"] if isinstance(m[0]["content"], str) else json.dumps(m[0]["content"]); POSTS["all"] = json.dumps(m)
            return route.fulfill(status=200, content_type="text/event-stream", body="data: " + json.dumps({"choices": [{"delta": {"content": "Dawn light moves through the Everfree.\n\n[[META]]\nENDING: none"}}]}) + "\n\ndata: [DONE]\n\n")
        return route.fulfill(json={"choices": [{"message": {"content": "- ok"}, "finish_reason": "stop"}]})
    return route.abort()
SEED = {"key": "sk-or-test-not-real", "migrated": True, "theme": "paper", "modes": [{"n": "Swift", "id": "a/b", "d": ""}], "mode": 0, "chars": [], "found": {}, "stories": [], "sessions": [],
        "notes": [{"id": "g1", "text": "Global: keep chapter titles short.", "pri": "should", "on": True, "scope": {"type": "always"}}]}
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.6)
try:
  with sync_playwright() as p:
    br = p.chromium.launch(); pg = br.new_page(viewport={"width": 390, "height": 844}, service_workers="block"); pg.set_default_timeout(30000)
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.route("**/*", router)
    pg.goto(BASE + "/index.html"); pg.wait_for_selector(".cta")
    pg.evaluate("s=>{localStorage.clear();localStorage.setItem('story-forge-v2',s)}", json.dumps(SEED)); pg.reload(); pg.wait_for_selector(".cta")
    J = lambda e, *a: pg.evaluate(e, *a)
    # ---- revision 1 from the catalog, then play ----
    r = J("async()=>await bdInstall('equestrian-adventures')"); ok(r["ok"] and J("DB.bundles['equestrian-adventures'].revision") == 1, "revision 1 installs from the catalog")
    J("bdPlay('equestrian-adventures')"); pg.wait_for_function("DB.sessions.length===1&&!busy")
    S = "DB.sessions[0]"
    rules1 = J(f"{S}.notes.filter(n=>n.from==='bundle').map(n=>n.text)")
    ok(any("slow organic development" in t for t in rules1), "a revision 1 playthrough carries the old slow-pacing rule")
    # the player's own changes
    J(f"""(()=>{{const se={S};
      se.notes.push({{id:'mine1',text:'Vitaelia is afraid of thunderstorms.',pri:'must',on:true,created:Date.now(),scope:{{type:'always',value:''}}}});
      const keep=se.notes.find(n=>n.from==='bundle'&&/Do not decide Vitaelia/.test(n.text));keep.on=false;
      const ed=se.notes.find(n=>n.from==='bundle'&&/Tree of Life is not the Tree of Harmony/.test(n.text));ed.text=ed.text+' Vitaelia calls it the Old Grove.';
      se.mems=[{{t:'',x:'Met Zecora at the forest edge.'}}];se.turns.push({{role:'user',text:'I follow the river.'}},{{role:'ai',text:'The river bends toward a ruin.'}});
      se.canon.position={{ch:3,order:3000}};se.director=se.director||{{}};save()}})()""")
    pg.wait_for_timeout(700)
    before = J(f"JSON.stringify({{turns:{S}.turns,pos:{S}.canon.position,mems:{S}.mems,id:{S}.id}})")
    dir1 = J(f"JSON.stringify({S}.director&&{S}.director.settings)")
    sid = J("DB.bundles['equestrian-adventures'].storyId")
    # ---- revision 2 arrives ----
    SERVE["rev"] = 2; pg.reload(); pg.wait_for_selector(".cta"); J("go({n:'home',tab:'discover'})"); pg.wait_for_selector("text=Ready to play")
    ok("Update and play" in pg.inner_text("body"), "Discover offers Update and play for revision 2")
    r = J("async()=>await bdInstall('equestrian-adventures')")
    ok(r["ok"] and r.get("upgraded") and r.get("migrated") == 1 and J("DB.bundles['equestrian-adventures'].revision") == 2, "revision 2 updates in place: " + json.dumps(r)[:160])
    ok(J("DB.stories.length") == 1 and J("DB.bundles['equestrian-adventures'].storyId") == sid and J("DB.sessions.length") == 1, "same story, same playthrough, nothing duplicated")
    ok(J(f"JSON.stringify({{turns:{S}.turns,pos:{S}.canon.position,mems:{S}.mems,id:{S}.id}})") == before, "progress kept: turns, story position, memories")
    notes = J(f"{S}.notes")
    texts = [n["text"] for n in notes]
    ok(not any("slow organic development" in t for t in texts), "the old slow-pacing rule is replaced, not kept alongside")
    ok(any("brisk adventure pacing" in t for t in texts) and any(t.startswith("Every response must advance the plot") for t in texts), "the new pacing rule and the story prompt are in place")
    ok(any(n["id"] == "mine1" and n["text"] == "Vitaelia is afraid of thunderstorms." for n in notes), "the player's personal note is kept")
    ed = [n for n in notes if "Old Grove" in n["text"]]
    ok(len(ed) == 1 and ed[0]["from"] == "player", "a package note the player edited is kept as the player's own")
    off = [n for n in notes if "Do not decide Vitaelia" in n["text"]]
    ok(len(off) == 1 and off[0].get("on") is False, "a package note the player switched off stays off")
    ok(len(texts) == len(set(texts)), "no note appears twice")
    ok(J("DB.notes.length===1&&DB.notes[0].text==='Global: keep chapter titles short.'"), "global notes are untouched")
    # director
    d2 = J(f"{S}.director.settings")
    ok(d2["pacing"] == "fast" and d2["dialogue"] == "high" and d2["focus"]["mainPlot"] == "high" and d2["focus"]["everyday"] == "low" and d2["canonSpeed"] == "natural", "the playthrough's director now uses revision 2's pacing: " + json.dumps(d2)[:160])
    ok(J(f"SFDirector.set(SFDirector.defaults(),{S}.director.settings).applied"), "the director engine accepts every value")
    ok(dir1 != json.dumps(d2), "revision 1's director settings were not what revision 2 asks for (they had been ignored)")
    # gates and stages
    ok(J(f"pkLocked({S}).has('char:thanatos')") and J(f"[...pkGates({S}).reached].join()") == "stage-i", "after the update only Stage I is reached and Thanatos is locked")
    cb = J(f"ffCanonFor({S},{{text:'death realm thanatos primordial of death'}})"); ok("Thanatos" not in cb, "Thanatos is not in the narrator's canon")
    J(f"pkGateSheet({S})"); t = pg.inner_text("#sheetbg")
    ok("Mark reached" in t and "Needs: stage “II — Trained Unicorn”" in t, "Story milestones offers Stage II and says what later stages need"); J("closeSheet(true)")
    J(f"(()=>{{const s={S};s.pkStages=['stage-ii','stage-iii','stage-iv','stage-v','stage-vi'];pkSync(s)}})()")
    ok(J(f"pkLocked({S}).has('char:thanatos')") and J(f"pkGates({S}).reached.has('stage-vi')"), "Stage VI alone does not unlock Thanatos")
    J(f"(()=>{{const s={S};s.pkStages=s.pkStages.concat('adult-confirmed');pkSync(s)}})()")
    ok(not J(f"pkLocked({S}).has('char:thanatos')") and "Thanatos" in J(f"ffCanonFor({S},{{text:'death realm thanatos primordial of death'}})"), "Stage VI plus Adulthood confirmed unlocks Thanatos")
    J(f"(()=>{{const s={S};s.pkStages=[];s.pkOpen=[];save()}})()")
    # the real generation prompt (simulated model)
    J(f"go({{n:'chat',id:{S}.id}})"); pg.wait_for_timeout(500)
    POSTS["allow"] = True; J("send('Vitaelia studies the ruin carefully.');null"); pg.wait_for_function(f"!busy&&{S}.turns.length>=6"); POSTS["allow"] = False
    sp, allm = POSTS["sys"], POSTS["all"]
    ok("Every response must advance the plot" in allm and "brisk adventure pacing" in allm, "the new narrator rules and story prompt reach the generation prompt")
    ok("slow organic development" not in allm, "the old slow rule does not reach the generation prompt")
    ok("Vitaelia is afraid of thunderstorms" in allm, "the personal note reaches the generation prompt")
    ok("Thanatos" not in allm, "nothing about Thanatos reaches the generation prompt while he is locked")
    ok(len(sp) > 2000, f"system prompt built normally ({len(sp)} characters)")
    br.close()
finally:
    srv.terminate()
ok(not errors, "no page errors " + str(errors[:3]))
print("ERRORS:", fails); sys.exit(1 if fails else 0)
