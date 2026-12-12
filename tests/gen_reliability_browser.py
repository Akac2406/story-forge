"""Narrative generation reliability (v132, Anna 2026-12-11). Real story replies through the app's send() with mocked connectors: a local
streaming server stands in for the OpenCode connector, and a routed fake stands in for OpenRouter. No paid requests.
Checks: complete replies untouched; a reply cut at the budget is continued seamlessly in the same chapter; recovery stops after two
continuations and marks the reply with a Continue button; manual Continue joins the same reply, keeps the partial as a version and does
not duplicate memories; repeat-only continuations stop recovery (no loops); thinking-only replies are retried once with thinking off;
a stream that ends early is continued; a failed continuation keeps the partial; Stop keeps the partial without continuing; thinking
controls reach OpenCode and fall back when unsupported; adaptive budgets learn a model's thinking; repeated paragraphs and a recap of
the previous reply are removed; the same recovery works on OpenRouter. Run: python tests/gen_reliability_browser.py"""
import json, socket, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright
SITE = Path(__file__).resolve().parents[1] / "site"
def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); return s.getsockname()[1]
PORT, MPORT = port(), port(); BASE = f"http://127.0.0.1:{PORT}"; CONN = f"http://127.0.0.1:{MPORT}"
fails, errors, REQS, QUEUE = [], [], [], []
def ok(c, m):
    print(("PASS " if c else "FAIL ") + m)
    if not c: fails.append(m)
def ev(obj): return ("data: " + json.dumps(obj) + "\n\n").encode()
def words(t, n): return [t[i:i + n] for i in range(0, len(t), n)]
class Mock(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"
    def log_message(self, *a): pass
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*"); self.send_header("Access-Control-Allow-Headers", "*"); self.send_header("Access-Control-Allow-Methods", "*")
    def do_OPTIONS(self): self.send_response(204); self.cors(); self.end_headers()
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}"); REQS.append(body)
        spec = QUEUE.pop(0) if QUEUE else {"text": "- ok", "fin": "stop"}
        if not body.get("stream"):
            self.send_response(200); self.cors(); self.send_header("Content-Type", "application/json"); self.end_headers()
            self.wfile.write(json.dumps({"choices": [{"message": {"content": "- ok"}, "finish_reason": "stop"}]}).encode()); return
        if spec.get("reject_effort") and "reasoning_effort" in body:
            QUEUE.insert(0, spec)
            self.send_response(400); self.cors(); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b'{"error":{"message":"reasoning_effort not supported"}}'); return
        if spec.get("refuse"): self.connection.close(); return
        self.send_response(200); self.cors(); self.send_header("Content-Type", "text/event-stream"); self.end_headers()
        try:
            for _ in range(spec.get("think", 0)): self.wfile.write(ev({"choices": [{"delta": {"reasoning_content": "planning "}}]}))
            for i, w in enumerate(words(spec.get("text", ""), 24)):
                self.wfile.write(ev({"choices": [{"delta": {"content": w}}]})); self.wfile.flush()
                if spec.get("slow") and i == 1: time.sleep(spec["slow"])
            if spec.get("drop"): return
            self.wfile.write(ev({"choices": [{"delta": {}, "finish_reason": spec.get("fin", "stop")}]}))
            self.wfile.write(ev({"choices": [], "usage": spec.get("usage", {"prompt_tokens": 1000, "completion_tokens": 400})})); self.wfile.write(b"data: [DONE]\n\n")
        except (BrokenPipeError, ConnectionResetError): pass
mock = ThreadingHTTPServer(("127.0.0.1", MPORT), Mock); threading.Thread(target=mock.serve_forever, daemon=True).start()
OR = {"queue": [], "reqs": []}
def route(r):
    u = r.request.url
    if u.startswith(BASE) or u.startswith(CONN): return r.continue_()
    if u.startswith("https://openrouter.ai/") and r.request.method == "POST":
        b = json.loads(r.request.post_data or "{}")
        if not b.get("stream"): return r.fulfill(json={"choices": [{"message": {"content": "- ok"}, "finish_reason": "stop"}]})
        OR["reqs"].append(b); spec = OR["queue"].pop(0) if OR["queue"] else {"text": "Fine.", "fin": "stop"}
        body = b"".join(ev({"choices": [{"delta": {"content": w}}]}) for w in words(spec["text"], 24)) + ev({"choices": [{"delta": {}, "finish_reason": spec["fin"]}]}) + b"data: [DONE]\n\n"
        return r.fulfill(status=200, body=body, headers={"content-type": "text/event-stream"})
    return r.abort()
def META_(what): return "\n\n[[META]]\nEVENTS: 3 | discovery | Vitaelia | the ruin | Vitaelia " + what + ". | Vitaelia\nLEARNED: none\nSCENE: the ruin | Vitaelia | dawn\nENDING: none"
META = META_("noticed the quiet river")
P1 = "Vitaelia stepped carefully across the mossy stones, her horn glowing a soft gold as the river murmured beside her in the dawn light."
SEED = {"prov": "opencode", "ocKey": "oc-test", "ocProxy": CONN, "migrated": True, "theme": "paper", "memv2": True, "mode": 0,
        "modes": [{"n": "Story", "id": "", "oc": "kimi-k3.1-pro"}], "chars": [], "found": {}, "stallWait": 300,
        "stories": [{"id": "st1", "kind": "story", "title": "Lantern", "setting": "A forest ruin.", "starts": ["Dawn"], "stats": [], "endings": [], "entries": []}],
        "sessions": [{"id": "s1", "storyId": "st1", "char": {"name": "Vitaelia", "desc": "A unicorn mare."}, "len": "500", "turns": [{"role": "user", "text": "start", "hide": True}, {"role": "ai", "text": P1}], "stats": {}, "mems": [], "sugg": [], "ended": [], "updated": 1}]}
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(.6)
try:
  with sync_playwright() as p:
    br = p.chromium.launch(); pg = br.new_page(viewport={"width": 390, "height": 844}, service_workers="block"); pg.set_default_timeout(30000)
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.route("**/*", route)
    pg.goto(BASE + "/index.html"); pg.wait_for_selector(".cta")
    pg.evaluate("s=>{localStorage.clear();localStorage.setItem('story-forge-v2',s)}", json.dumps(SEED)); pg.reload(); pg.wait_for_selector(".cta")
    J = lambda e, *a: pg.evaluate(e, *a); S = "DB.sessions[0]"
    J("go({n:'chat',id:'s1'})"); pg.wait_for_timeout(400)
    def turn(text, specs):
        QUEUE[:] = specs; REQS.clear(); n0 = J(f"{S}.turns.length")
        J(f"send({json.dumps(text)});null"); pg.wait_for_function(f"!busy&&{S}.turns.length>={n0 + 2}"); pg.wait_for_timeout(300)
        return J(f"{S}.turns[{S}.turns.length-1]")
    mem = lambda w: J(f"JSON.stringify({S}.mem||{{}}).split({json.dumps(w)}).length-1")
    ok(J("VER") == 132, "version 132")
    # 1 complete
    a = turn("I look around.", [{"text": "The forest is quiet and the river runs clear beside the old stones." + META}])
    ok(len(REQS) == 1 and "cut" not in a and a["text"].startswith("The forest is quiet"), "a complete reply needs one request and is left as it is")
    exp = J("SFGen.budget({target:Math.round(500*1.4)+250,provider:'opencode',model:'kimi-k3.1-pro',stats:{}})")
    ok(REQS[0]["max_tokens"] == exp and "reasoning_effort" not in REQS[0], f"first budget leaves room for Kimi's thinking ({REQS[0]['max_tokens']} tokens) and keeps the model's own thinking")
    # 2 cut at the budget -> continued seamlessly
    a = turn("I enter the ruin.", [{"text": "The lantern flickered as Vitaelia stepped into the", "fin": "length", "usage": {"prompt_tokens": 1000, "completion_tokens": 3500, "completion_tokens_details": {"reasoning_tokens": 3000}}},
                                   {"text": "ruin and found the Lantern Stone resting on a cracked altar." + META_("found the Lantern Stone")}])
    last = REQS[1]["messages"]
    ok(len(REQS) == 2 and last[-2]["role"] == "assistant" and last[-2]["content"].endswith("stepped into the") and last[-1]["role"] == "user" and "Continue it seamlessly" in last[-1]["content"], "a reply cut at the budget is continued with the partial text and a continue instruction")
    ok(a["text"] == "The lantern flickered as Vitaelia stepped into the ruin and found the Lantern Stone resting on a cracked altar." and "cut" not in a and a.get("parts") == 2, "the continuation joins mid-sentence into one reply")
    ok(mem("found the Lantern Stone") == 1, "the joined reply's memory is recorded once")
    ok(J("DB.genStats['kimi-k3.1-pro'].r") > 0, "the model's thinking overhead is learned")
    exp = J("SFGen.budget({target:Math.round(500*1.4)+250,provider:'opencode',model:'kimi-k3.1-pro',stats:DB.genStats})")
    a = turn("I lift the stone.", [{"text": "The stone was warm in her magic." + META}])
    ok(REQS[0]["max_tokens"] == exp, f"the next budget uses what was learned ({exp} tokens)")
    # 3 cut three times -> stops after two continuations; manual Continue
    a = turn("I listen.", [{"text": "A low hum rose from", "fin": "length"}, {"text": "deep beneath the floor, growing", "fin": "length"}, {"text": "louder with every heartbeat until the", "fin": "length"}])
    ok(len(REQS) == 3 and a.get("cut", {}).get("r") == "length" and a["text"].endswith("until the"), "recovery stops after two continuations and keeps the partial reply")
    J("rerender()"); pg.wait_for_timeout(200)
    ok(pg.locator(".cutbar button:has-text('Continue')").count() == 1 and "stopped early" in pg.inner_text(".cutbar"), "the reply shows that it stopped early, with a Continue button")
    n_before = J(f"{S}.turns.length")
    QUEUE[:] = [{"text": "walls trembled and the hum fell silent." + META_("heard the hum fall silent")}]; REQS.clear()
    pg.click(".cutbar button:has-text('Continue')"); pg.wait_for_function(f"!busy&&!{S}.turns[{S}.turns.length-1].cut"); pg.wait_for_timeout(300)
    a = J(f"{S}.turns[{S}.turns.length-1]")
    ok(len(REQS) == 1 and REQS[0]["messages"][-2]["content"].endswith("until the"), "manual Continue sends the partial reply to be continued")
    ok(J(f"{S}.turns.length") == n_before and a["text"].endswith("until the walls trembled and the hum fell silent.") and a["text"].startswith("A low hum rose from"), "manual Continue finishes the same reply in the same chapter")
    ok(any(v["t"].endswith("until the") for v in a.get("vs", [])), "the partial version is kept in the reply's versions")
    ok(mem("heard the hum fall silent") == 1, "continuing does not duplicate memories")
    # 4 repeat-only continuation -> no loop
    a = turn("I wait.", [{"text": "The silence stretched on and on while the", "fin": "length"}, {"text": "The silence stretched on and on while the", "fin": "stop"}])
    ok(len(REQS) == 2 and a.get("cut"), "a continuation that only repeats stops recovery (no retry loop)")
    # 5 thinking-only -> retried once with thinking off
    a = turn("I think.", [{"think": 40, "text": "", "fin": "length"}, {"text": "She decided to follow the river." + META}])
    ok(len(REQS) == 2 and REQS[1].get("reasoning_effort") == "none" and a["text"].startswith("She decided"), "a reply that only thought is asked again once, with thinking off")
    # 6 stream ends early -> continued
    a = turn("I run.", [{"text": "She ran along the bank until the path", "drop": True}, {"text": "turned toward the falls." + META}])
    ok(len(REQS) == 2 and a["text"].endswith("until the path turned toward the falls.") and "cut" not in a, "a stream that ends without finishing is continued")
    # 7 continuation fails -> partial kept
    a = turn("I climb.", [{"text": "She climbed the slick rocks, hooves slipping, until", "fin": "length"}, {"refuse": True}])
    ok(len(REQS) >= 1 and a.get("cut", {}).get("r") == "interrupted" and a["text"].endswith("slipping, until"), "a failed continuation keeps the partial reply and marks it")
    # 8 Stop mid-stream -> partial kept, no continuation
    QUEUE[:] = [{"text": "The wind carried a song across the water, soft and strange, older than", "slow": 4}]; REQS.clear(); n0 = J(f"{S}.turns.length")
    J("send('I listen to the wind.');null"); pg.wait_for_function(f"{S}.turns.length>={n0 + 2}&&{S}.turns[{S}.turns.length-1].text.length>10"); pg.wait_for_timeout(300)
    pg.click("button[aria-label=Stop]"); pg.wait_for_function("!busy"); pg.wait_for_timeout(500)
    a = J(f"{S}.turns[{S}.turns.length-1]")
    ok(len(REQS) == 1 and a.get("cut", {}).get("r") == "stopped" and a["text"].startswith("The wind carried"), "Stop keeps the partial reply and does not continue on its own")
    # 9 thinking controls
    J(f"{S}.think=0;{S}.thinkSet=true"); turn("I rest.", [{"text": "She rested." + META}])
    ok(REQS[0].get("reasoning_effort") == "none", "thinking Off is sent to OpenCode")
    J(f"{S}.think=3"); turn("I dream.", [{"text": "She dreamed." + META}])
    ok(REQS[0].get("reasoning_effort") == "high", "Deeper thinking is sent as high")
    turn("I wake.", [{"text": "She woke." + META, "reject_effort": True}])
    ok(len(REQS) == 2 and "reasoning_effort" not in REQS[1] and "temperature" in REQS[1] and J("quirk('kimi-k3.1-pro').oe") == 1 and not J("quirk('kimi-k3.1-pro').t"), "a model that refuses the thinking setting is asked again without just that setting, and that is remembered")
    J(f"{S}.think=0;delete {S}.thinkSet;quirk('kimi-k3.1-pro').oe=0")
    # 10 repeated paragraphs and recap
    J(f"{S}.turns[{S}.turns.length-1].text={json.dumps(P1)}")
    NEW = "Then the ground shook beneath her hooves and a crack split the ancient flagstones wide open."
    a = turn("What happens?", [{"text": P1 + "\n\n" + NEW + "\n\n" + NEW + META}])
    ok(a["text"] == NEW, "a recap of the previous reply and a repeated paragraph are removed")
    # 11 OpenRouter
    J("DB.prov='openrouter';DB.key='sk-or-test';DB.modes=[{n:'Swift',id:'x/y'}];DB.mode=0")
    OR["queue"][:] = [{"text": "The owl watched from the branch as Vitaelia crossed the", "fin": "length"}, {"text": "clearing." + META, "fin": "stop"}]; OR["reqs"].clear(); n0 = J(f"{S}.turns.length")
    J("send('I cross the clearing.');null"); pg.wait_for_function(f"!busy&&{S}.turns.length>={n0 + 2}"); pg.wait_for_timeout(300)
    a = J(f"{S}.turns[{S}.turns.length-1]")
    ok(len(OR["reqs"]) == 2 and a["text"] == "The owl watched from the branch as Vitaelia crossed the clearing." and "cut" not in a, "OpenRouter replies are continued the same way")
    ok(OR["reqs"][0].get("reasoning") == {"effort": "none"} and OR["reqs"][0]["max_tokens"] == J("SFGen.budget({target:Math.round(500*1.4)+250,provider:'openrouter',model:'x/y',stats:{},think:0})"), "OpenRouter gets the adaptive budget with thinking off by default")
    br.close()
finally:
    srv.terminate(); mock.shutdown()
ok(not errors, "no page errors " + str(errors[:3]))
print("ERRORS:", fails); sys.exit(1 if fails else 0)
