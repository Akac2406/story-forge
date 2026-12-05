"""OpenCode Go model choice per mode (v129, Anna 2026-12-02: use Kimi on her Go subscription). A fake connector answers every
request, so no allowance or money is used. Checks: Settings shows a model dropdown for OpenCode modes; picking Kimi K3.1 Pro sends
narration to kimi-k3.1-pro while background jobs stay on DeepSeek V4.1 Flash; the mode pickers name the model; Test uses the mode's
model; the usage estimate prices each reply by its model and uses each model's own monthly limit; OpenRouter modes, old usage entries
and switching back to DeepSeek behave. Run: python tests/go_models_browser.py"""
import json, socket, subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
SITE = Path(__file__).resolve().parents[1] / "site"
with socket.socket() as s:
    s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]
BASE = f"http://127.0.0.1:{PORT}"; CONN = "https://sf-connector.example"
fails, errors, sent, outside = [], [], [], []
def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c: fails.append(m)
def route(r):
    u = r.request.url
    if u.startswith(BASE): return r.continue_()
    if u.startswith(CONN):
        if r.request.method == "OPTIONS": return r.fulfill(status=204, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"})
        b = json.loads(r.request.post_data or "{}"); sent.append(b.get("model"))
        usage = {"prompt_tokens": 10000, "completion_tokens": 800}
        if b.get("stream"):
            body = "data: " + json.dumps({"choices": [{"delta": {"content": "ready"}}]}) + "\n\ndata: " + json.dumps({"choices": [], "usage": usage}) + "\n\ndata: [DONE]\n\n"
            return r.fulfill(status=200, body=body, headers={"content-type": "text/event-stream", "access-control-allow-origin": "*"})
        return r.fulfill(status=200, json={"choices": [{"message": {"content": "ready"}}], "usage": usage}, headers={"access-control-allow-origin": "*"})
    outside.append(u); return r.abort()
SEED = {"prov": "opencode", "ocKey": "oc-test-not-real", "ocProxy": CONN, "ocMon": 100, "migrated": True, "theme": "paper", "mode": 0,
        "modes": [{"n": "Story", "id": "", "d": "Rich scenes"}, {"n": "Gemini world", "id": "google/gemini-x", "or": True, "d": ""}],
        "ocLog": [[int(time.time() * 1000) - 3600000, 0.5]], "chars": [], "found": {}, "stories": [], "sessions": []}
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.6)
try:
  with sync_playwright() as p:
    br = p.chromium.launch(); pg = br.new_page(viewport={"width": 390, "height": 844}, service_workers="block"); pg.set_default_timeout(15000)
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.route("**/*", route)
    pg.goto(BASE + "/index.html"); pg.wait_for_selector(".cta")
    pg.evaluate("s=>{localStorage.clear();localStorage.setItem('story-forge-v2',s)}", json.dumps(SEED)); pg.reload(); pg.wait_for_selector(".cta")
    J = lambda e, *a: pg.evaluate(e, *a)
    ok(J("VER") >= 129, "version 129 or later")
    old_pct = J("ocPct().m")
    ok(abs(old_pct - 0.5) < 1e-6, "an older usage entry (no model recorded) still counts as DeepSeek: %.3f%%" % old_pct)
    J("go({n:'settings'})"); pg.wait_for_selector("text=OpenCode Go model")
    txt = pg.inner_text("main") if pg.locator("main").count() else pg.inner_text("body")
    ok("Each mode below picks its OpenCode Go model" in txt and "Background jobs such as summaries always use DeepSeek V4.1 Flash" in txt, "Settings explains the per-mode model")
    sel = pg.locator("label:has-text('OpenCode Go model') select").first
    ok(pg.locator("label:has-text('OpenCode Go model') select").count() == 1, "only the OpenCode mode gets a model dropdown (the OpenRouter mode keeps its model ID)")
    opts = sel.locator("option").all_inner_texts()
    ok(any(o.startswith("Kimi K3.1 Pro") for o in opts) and opts[0].startswith("DeepSeek V4.1 Flash"), "the dropdown lists DeepSeek first, then Kimi and others: " + str(opts))
    sel.select_option("kimi-k3.1-pro"); pg.wait_for_timeout(300)
    ok(J("DB.modes[0].oc") == "kimi-k3.1-pro" and J("modelOf(DB.modes[0])") == "kimi-k3.1-pro", "picking Kimi K3.1 Pro saves it on the mode")
    ok(pg.locator("label:has-text('Monthly limit for Kimi K3.1 Pro')").count() == 1, "a monthly limit field appears for Kimi")
    # test button uses the mode's model
    sent.clear(); pg.locator(".item:has(label:has-text('OpenCode Go model')) button:has-text('Test')").first.click(); pg.wait_for_timeout(800)
    ok(sent == ["kimi-k3.1-pro"], "Test sends to the mode's model: " + str(sent))
    # narration vs background jobs
    sent.clear(); J("async()=>await ask([{role:'user',content:'hi'}],{max:50})"); J("async()=>await ask([{role:'user',content:'sum'}],{model:cheapId(),max:50})")
    ok(sent == ["kimi-k3.1-pro", "deepseek-v4.1-flash"], "narration uses Kimi; background jobs stay on DeepSeek V4.1 Flash: " + str(sent))
    sent.clear(); J("async()=>await ask([{role:'user',content:'hi'}],{max:50,onText:()=>{}})"); ok(sent == ["kimi-k3.1-pro"], "streamed replies use Kimi too")
    # usage priced per model and against each model's limit
    L = J("DB.ocLog.slice(-4)")
    kimi = [x for x in L if len(x) > 2 and x[2] == "kimi-k3.1-pro"]; ds = [x for x in L if len(x) == 2]
    ok(kimi and abs(kimi[0][1] - (10000 * 2.0 + 800 * 10.0) / 1e6) < 1e-9 and ds and abs(ds[-1][1] - (10000 * 0.30 + 800 * 1.20) / 1e6) < 1e-9, "each reply is priced at its own model's rate")
    before = J("ocPct().m"); J("DB.ocLims={'kimi-k3.1-pro':20};save()"); after = J("ocPct().m")
    ks = J("DB.ocLog.filter(x=>x[2]==='kimi-k3.1-pro').reduce((a,x)=>a+x[1],0)")
    ok(abs((after - before) - ks * (1 / 20 - 1 / 100) * 100) < 1e-6, "Kimi usage counts against Kimi's own monthly limit (%.2f%% → %.2f%% with a $20 Kimi limit)" % (before, after))
    # pickers name the model
    J("modeSheet(null)"); t = pg.inner_text("#sheetbg")
    ok("Kimi K3.1 Pro · Rich scenes" in t and "Each mode uses its own OpenCode Go model" in t, "the mode picker names each mode's model")
    J("closeSheet(true)")
    # the OpenRouter mode is unaffected (no key set, so it asks for one rather than using OpenCode)
    J("DB.mode=1"); r = J("async()=>{try{await ask([{role:'user',content:'x'}],{max:20});return 'sent'}catch(e){return e.code||e.message}}")
    ok(r == "or_key", "an OpenRouter mode still goes to OpenRouter: " + str(r)); J("DB.mode=0")
    # switching back
    J("go({n:'settings'})"); pg.wait_for_selector("text=OpenCode Go model")
    pg.locator("label:has-text('OpenCode Go model') select").first.select_option("deepseek-v4.1-flash"); pg.wait_for_timeout(300)
    ok(J("DB.modes[0].oc") is None and J("modelOf(DB.modes[0])") == "deepseek-v4.1-flash", "switching back to DeepSeek clears the choice")
    ok(not outside, "nothing left the page except the fake connector: " + str(outside[:3]))
    br.close()
finally:
    srv.terminate()
ok(not errors, "no page errors " + str(errors[:3]))
print("ERRORS:", fails); sys.exit(1 if fails else 0)
