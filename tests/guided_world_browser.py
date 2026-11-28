"""Title-first setup keeps research, role, timeline, and opening in one flow."""
import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1] / "site"
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
BASE = f"http://127.0.0.1:{port}"
TITLE = "The Lantern Archive"
OVERVIEW = "The island’s lighthouse doubles as an archive."
QUESTION = "Who will you play, and where should we start?"
OPENING = "The keeper lays an unmarked map beside the lantern."
calls, lookups, errors = [], [], []


def mock(route):
    url = route.request.url
    if url.startswith(BASE + "/"):
        route.continue_()
        return
    if url.startswith("https://en.wikipedia.org/w/api.php?"):
        title = parse_qs(urlsplit(url).query)["titles"][0]
        lookups.append(title)
        route.fulfill(json={"query": {"pages": [{"title": title, "extract": OVERVIEW}]}})
        return
    if url == "https://graphql.anilist.co/":
        route.fulfill(json={"data": {"Page": {"media": [
            {"title": {"english": TITLE}, "siteUrl": "https://anilist.co/anime/123",
             "description": "The keeper catalogs maps before the annual voyage."},
            {"title": {"english": "Unrelated"}, "siteUrl": "https://anilist.co/anime/456",
             "description": "A different world."}]}}})
        return
    if url.startswith("https://openlibrary.org/search.json?"):
        route.fulfill(json={"docs": [{"title": TITLE, "key": "/works/OL123W"}]})
        return
    if url == "https://openlibrary.org/works/OL123W.json":
        route.fulfill(json={"description": "The archive contains charts of the surrounding sea."})
        return
    if not url.startswith("https://openrouter.ai/"):
        route.abort()
        return
    messages = json.loads(route.request.post_data)["messages"]
    setup = json.loads(messages[-1]["content"])
    calls.append(setup)
    reply = {"canon": TITLE, "briefing": "A lighthouse keeper protects the island’s maps.",
             "confidence": "The overview establishes the setting. Later events are uncertain."}
    if setup["setup"]:
        reply.update(title="An Unmarked Map", setting=OVERVIEW, role="A visitor",
                     timeline="Before the keeper leaves", opening=OPENING)
    else:
        reply["question"] = QUESTION
    route.fulfill(json={"choices": [{"message": {"content": json.dumps(reply)}}]})


server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
                          cwd=SITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    time.sleep(.5)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("STORY_FORGE_CHROMIUM") or None)
        page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page.set_default_timeout(12000)
        page.route("**/*", mock)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(BASE)
        page.wait_for_function("!!idb")
        page.evaluate("""()=>{
            DB.key='fixture';DB.migrated=true;DB.modes=[{id:'mock/model',n:'Mock'}];
            DB.stories=[{id:'existing',title:'Existing story',kind:'story'}];
            save();go({n:'home',tab:'create'});
        }""")
        page.get_by_role("button", name="Explore a world").click()
        page.get_by_label("World or story idea").fill(TITLE)
        page.get_by_role("button", name="Explore world", exact=True).click()
        page.get_by_text(QUESTION, exact=True).wait_for()
        page.get_by_role("link", name=TITLE + " · Wikipedia").wait_for()
        page.get_by_role("link", name=TITLE + " · AniList").wait_for()
        page.get_by_role("link", name=TITLE + " · Open Library").wait_for()
        assert calls[0]["source"]["text"] == OVERVIEW
        assert [s["provider"] for s in calls[0]["source"]["sources"]] == ["Wikipedia", "AniList", "Open Library"]
        assert "Unrelated" not in str(calls[0]["source"])
        assert page.get_by_role("button", name="Play story").count() == 0
        page.get_by_label("Your reply").fill("A visitor. Start before the keeper leaves.")
        page.get_by_role("button", name="Continue setup").click()
        page.get_by_text(OPENING, exact=True).wait_for()
        assert lookups == [TITLE]
        assert calls[1]["setup"][0]["user"] == TITLE
        assert page.evaluate("[DB.stories.length,DB.sessions.length]") == [1, 0]
        page.get_by_role("button", name="Play story").click()
        page.locator(".turn.ai").get_by_text(OPENING).wait_for()
        assert len(calls) == 2
        assert page.evaluate("""()=>{
            const se=DB.sessions[0],st=getStory(se.storyId);
            return [st.canon,st.simpleSource.text,se.start,se.char.desc,!!getStory('existing')];
        }""") == [TITLE, OVERVIEW, "Before the keeper leaves", "A visitor", True]
        assert page.evaluate("""()=>{
            const se=DB.sessions[0];
            return buildMsgs(se,getStory(se.storyId),se.turns,'Examine the map')[0].content.includes('Source overview for The Lantern Archive');
        }""")
        assert page.evaluate("""()=>buildMsgs(DB.sessions[0],getStory(DB.sessions[0].storyId),DB.sessions[0].turns,'Examine the map')[0].content.includes('[Open Library]')""")
        assert not errors, errors
        browser.close()
finally:
    server.terminate()
    server.wait()
print("ERRORS: []")
