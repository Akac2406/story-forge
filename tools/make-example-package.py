"""Build the original example package "The Glass Orchard" (all text written for Story Forge; no copyrighted material)."""
import json, os, sys, zipfile
from PIL import Image, ImageDraw
OUT = sys.argv[1]; D = os.path.join(OUT, "glass-orchard")
for sub in ("sources", "art"): os.makedirs(os.path.join(D, sub), exist_ok=True)
def img(path, size, top, bottom, mark):
    im = Image.new("RGB", size, top); d = ImageDraw.Draw(im); w, h = size
    for y in range(h):
        t = y / h; c = tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(3)); d.line([(0, y), (w, y)], fill=c)
    d.ellipse([w*0.3, h*0.25, w*0.7, h*0.25 + w*0.4], outline=mark, width=max(2, w//60)); im.save(path, optimize=True)
img(os.path.join(D, "art/cover.png"), (600, 900), (24, 40, 62), (120, 170, 160), (235, 240, 220))
img(os.path.join(D, "art/char-iri.png"), (320, 320), (60, 40, 70), (200, 150, 170), (250, 230, 240))
img(os.path.join(D, "art/char-moth-king.png"), (320, 320), (20, 20, 30), (90, 80, 120), (200, 200, 255))
chronicle = """Chapter 1: The First Frost

Every winter the orchard turns to glass. The keepers walk the rows at dawn with lanterns, listening for trees that ring the wrong note.

Chapter 2: The Lantern Wardens

The wardens keep three rules: never strike a glass branch, never carry fire past the wall, never answer a voice from inside a tree.

Chapter 3: The Hollow Bell

In the oldest row stands a tree that rings by itself. The wardens call it the Hollow Bell and say it rings when something under the orchard wakes.
"""
open(os.path.join(D, "sources/orchard-chronicle.txt"), "w").write(chronicle)
story = {
 "format": "story-forge-package", "version": 1, "id": "glass-orchard", "revision": 1,
 "title": "The Glass Orchard", "summary": "A small original example story: an orchard that turns to glass each winter, and the apprentice warden who learns why.",
 "tags": ["Fantasy", "Mystery", "Example"], "creator": {"name": "Story Forge example"},
 "timeline": [{"n": 1, "label": "First Frost", "summary": "The orchard turns to glass; Iri begins as an apprentice warden."},
              {"n": 2, "label": "The Night Walk", "summary": "Iri walks the rows alone and hears a tree ring the wrong note."},
              {"n": 3, "label": "The Warden's Test", "summary": "Elder Sabine tests Iri with the three rules."},
              {"n": 4, "label": "The Hollow Bell", "summary": "The oldest tree rings by itself for the first time in a century."},
              {"n": 5, "label": "Under the Roots", "summary": "Something beneath the orchard answers the bell."},
              {"n": 6, "label": "Thaw", "summary": "Spring decides what the orchard keeps."}],
 "bible": [{"volume": 1, "title": "Volume I: The Orchard", "sections": [
              {"title": "How the glass works", "text": "Glass trees hold the warmth of the year inside them. Striking a branch releases that warmth all at once and the tree dies."},
              {"title": "The Lantern Wardens", "text": "The wardens are a small order of keepers. Apprentices earn their lantern by passing the Warden's Test."}]},
           {"volume": 2, "title": "Volume II: What Sleeps Below", "unlock": {"events": ["bell-rings"]}, "sections": [
              {"title": "The Moth King", "text": "Beneath the orchard sleeps the Moth King, an old spirit who feeds on the warmth the trees keep. The Hollow Bell is his alarm clock."}]}],
 "characters": [
   {"id": "iri", "name": "Iri Vale", "kind": "original", "species": "human", "role": "apprentice warden", "appearance": "Short, wind-burned, a patched grey coat", "personality": "Curious, stubborn, kind to anything small", "speech": "Quick, asks too many questions", "firstAppears": 1,
    "relationships": [{"with": "sabine", "kind": "mentor", "trust": 60, "note": "Sabine trains Iri and doubts her patience."}]},
   {"id": "sabine", "name": "Elder Sabine", "aliases": ["Sabine"], "kind": "original", "species": "human", "role": "head warden", "personality": "Strict, tired, secretly proud", "speech": "Short sentences, never raises her voice", "firstAppears": 1},
   {"id": "tomas", "name": "Tomas Reed", "aliases": ["Tomas"], "kind": "original", "species": "human", "role": "lantern-maker", "personality": "Cheerful, nervous around the trees", "firstAppears": 2},
   {"id": "moth-king", "name": "The Moth King", "aliases": ["Moth King"], "kind": "original", "species": "spirit", "role": "what sleeps below", "appearance": "A crown of pale wings, eyes like lantern glass", "personality": "Patient, hungry, polite", "firstAppears": 5,
    "unlock": {"events": ["bell-rings"]}}],
 "facts": [
   {"id": "law-strike", "kind": "law", "title": "Never strike a glass branch", "text": "A struck branch releases its stored warmth and the tree dies.", "firstAppears": 1, "origin": "original"},
   {"id": "law-fire", "kind": "law", "title": "No fire past the wall", "text": "Open flame cracks glass trees; wardens use cold lanterns.", "firstAppears": 1, "origin": "original"},
   {"id": "law-voice", "kind": "law", "title": "Never answer a voice from a tree", "text": "Answering lets whatever speaks learn your name.", "firstAppears": 3, "origin": "original"},
   {"id": "hollow-bell", "kind": "item", "title": "The Hollow Bell", "text": "The oldest glass tree. It rings by itself when something beneath the orchard stirs.", "firstAppears": 4, "origin": "original"},
   {"id": "moth-hunger", "kind": "power", "title": "The Moth King's hunger", "text": "The Moth King drinks warmth; a tree he touches goes dark.", "firstAppears": 5, "origin": "original", "unlock": {"events": ["bell-rings"]}},
   {"id": "stage-lantern", "kind": "stage", "title": "Lantern Bearer", "text": "A warden who passed the test may carry a cold lantern alone.", "firstAppears": 3, "origin": "original"}],
 "events": [
   {"id": "frost", "title": "The first frost", "summary": "The orchard turns to glass overnight.", "at": 1, "who": ["iri", "sabine"], "importance": "major", "origin": "original"},
   {"id": "wrong-note", "title": "A tree rings the wrong note", "summary": "Iri hears a tree ring flat during the night walk.", "at": 2, "who": ["iri"], "requires": ["frost"], "origin": "original"},
   {"id": "test", "title": "The Warden's Test", "summary": "Sabine tests Iri on the three rules.", "at": 3, "who": ["iri", "sabine"], "requires": ["frost"], "importance": "major", "origin": "original"},
   {"id": "bell-rings", "title": "The Hollow Bell rings", "summary": "The oldest tree rings by itself.", "at": 4, "who": ["iri", "sabine", "tomas"], "requires": ["test"], "importance": "major", "origin": "original"},
   {"id": "king-wakes", "title": "The Moth King wakes", "summary": "Something beneath the roots answers the bell.", "at": 5, "who": ["moth-king"], "requires": ["bell-rings"], "importance": "major", "origin": "original", "unlock": {"events": ["bell-rings"]}}],
 "progression": {"stages": [
   {"id": "apprentice", "title": "Apprentice", "text": "Iri follows Sabine on every walk."},
   {"id": "lantern-bearer", "title": "Lantern Bearer", "text": "Iri may walk the rows alone.", "unlock": {"events": ["test"]}},
   {"id": "warden", "title": "Warden", "text": "Iri may enter the oldest row.", "unlock": {"stages": ["lantern-bearer"], "stats": [{"n": "Courage", "min": 60}]}}]},
 "story": {
   "setting": "A walled orchard in a cold valley. Each winter its trees turn to glass and the Lantern Wardens keep them safe until spring.",
   "prompt": "Write a quiet, eerie mystery. Keep the orchard's three rules consistent. Reveal what sleeps below slowly.",
   "opening": "The frost came in the night, the way it always does. When Iri opened the shutters, the orchard was glass: every branch, every leaf, every frozen pear catching the first grey light. Somewhere down the rows, Elder Sabine was already calling her name.",
   "start": {"at": 1, "label": "The morning of the first frost"},
   "player": {"name": "Iri Vale", "desc": "An apprentice Lantern Warden, sixteen winters into her training? No: an adult apprentice of twenty-two who came late to the order.", "takeover": "iri"},
   "modes": ["takeover"], "pov": "thirdLimited", "follow": "strict", "length": "400",
   "stats": [{"n": "Courage", "min": 0, "max": 100, "v": 40, "rule": "Rises when Iri faces the orchard alone."}],
   "narratorRules": ["Never let a glass branch be struck without consequence.", "Whatever sleeps below cannot appear before the Hollow Bell rings."]},
 "memory": {"recall": True, "notes": [{"text": "Iri keeps a frost diary.", "pri": "should"},
             {"text": "The Moth King remembers every name spoken to a tree.", "pri": "must", "unlock": {"events": ["bell-rings"]}}]},
 "sources": [{"id": "orchard-chronicle", "title": "The Orchard Chronicle", "kind": "novel", "origin": "original", "file": "sources/orchard-chronicle.txt", "analyze": "offer"}],
 "references": [{"url": "https://example.com/glass-orchard/notes", "title": "Author's notes (example link)", "origin": "original"}],
 "art": {"cover": "art/cover.png", "characters": {"iri": "art/char-iri.png", "moth-king": "art/char-moth-king.png"}}
}
story["story"]["player"]["desc"] = "An adult apprentice Lantern Warden, twenty-two, who came late to the order."
json.dump(story, open(os.path.join(D, "story.json"), "w"), indent=1, ensure_ascii=False)
with zipfile.ZipFile(os.path.join(OUT, "glass-orchard.sfstory"), "w", zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(D):
        for f in sorted(files):
            p = os.path.join(root, f); z.write(p, os.path.relpath(p, D))
print("ok")
