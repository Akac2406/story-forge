# Story bundles: ready-to-play fanfictions (v127)

> v128: bundles are one form of **story package**. For packages imported from a file (`.sfstory`), embedded sources, artwork,
> progression stages, prerequisite gates and export, see `docs/STORY-PACKAGE.md`. Every bundle field below still applies.

Goal (Anna, 2026-11-30): **Equestrian Adventures** (MLP G4) installs on her iPhone and plays with one tap: no source import, no paid
indexing, no data or API key moved from another device. ChatGPT writes the content; Claude owns the installer.

## How it works
- The app ships a catalog, `site/bundles/index.json`, and the bundle files next to it (`site/bundles/<id>.json`). They load from the
  Story Forge site itself, so any device can install them.
- Discover shows **Ready to play**. **Play** installs on first tap (download → SHA-256 check → validate → build → one IndexedDB
  transaction), then starts a playthrough with the bundle's player character, start point, opening, narrator rules and memory notes.
  No model request is made to install or start.
- Installing adds one universe (`bundle-<id>`) and one story. Other stories, artwork, settings, credentials and memory are not touched.
- **Duplicate-safe:** `DB.bundles[id] = {revision, storyId, universeId, at, sha}`. The same revision is never installed twice. A
  higher `revision` updates the universe and the story setup in place; existing playthroughs are kept.
- **Recoverable:** the universe, its timeline text and the app data are written in one transaction. On failure, in-memory changes are
  rolled back and Play can simply be tapped again. If the text is missing (restored from a backup), Play reinstalls it.
- Check a bundle without a browser: `node tools/validate-bundle.mjs path/to/bundle.json` (prints issues, warnings, counts, SHA-256).

## Catalog: `site/bundles/index.json`
```json
{"format":"story-forge-bundle-catalog","version":1,"bundles":[
  {"id":"equestrian-adventures","title":"Equestrian Adventures","summary":"one or two sentences",
   "revision":1,"file":"bundles/equestrian-adventures.json","sha256":"<hex of the file bytes>","size":123456}]}
```

## Bundle file (`format: "story-forge-bundle"`, `version: 1`), at most 12 MB, UTF-8 JSON, no images
| Field | Shape | Notes |
|---|---|---|
| `id` | `"equestrian-adventures"` | 2–63 lowercase letters, digits, hyphens. Never change it between revisions. |
| `revision` | integer ≥ 1 | Raise it for every update. |
| `title`, `summary`, `tags[]`, `creator.name`, `contentNotes` | strings | |
| `timeline[]` | `{n, label, summary}` | The canon's order: one entry per episode/point, `n` = 1, 2, 3 … These are the **positions** everything else refers to. `summary` ≤ 4,000 characters, your own synopsis (it becomes searchable reference text). |
| `bible[]` | `{volume, title, sections:[{title, text}]}` | Vitaelia's Story Bible: 8 volumes, each split into sections ≤ 12,000 characters. Searchable reference text, always available. |
| `characters[]` | `{id, name, aliases[], kind:"canon"\|"original", species, role, appearance, personality, values, speech, abilities, background, firstAppears, relationships:[{with, kind, trust, note, private}]}` | `id` like `twilight-sparkle`. `firstAppears` = timeline position. `relationships[].with` = another character `id` (or `"player"`); `kind` ∈ family, friend, mentor, student, rival, enemy, romance, ally, colleague, other; `trust` 0–100. |
| `facts[]` | `{id, kind, title, text, firstAppears, aliases[], who[], origin}` | `kind` ∈ law (magical laws), power, term, location, faction, item, culture, stage (progression stages), rule, relationship. Shown to the narrator when relevant; spoiler-gated by `firstAppears`. `origin` ∈ canon (default), original, secondary: non-canon facts reach the narrator labelled [original] / [secondary]. |
| `events[]` | `{id, title, summary, at, order, who[], where, when, importance:"major"\|"minor", requires[]}` | Canon events at timeline position `at`. Become "upcoming canon events" relative to the story position. `requires` = event ids. |
| `story` | see below | |
| `memory` | `{recall: true, notes:[{text, pri:"must"\|"should"\|"style", scope:{type:"always"\|"keyword"\|"character", value}}]}` | Notes start each playthrough; the player can edit them. |

`story`:
```json
{"title":"Equestrian Adventures","setting":"…","opening":"The first scene, your own prose, ends where the player acts.",
 "start":{"at":1,"label":"Ponyville, the day after the Summer Sun Celebration"},
 "player":{"name":"Vitaelia","desc":"…", "takeover":null},
 "modes":["oc"], "pov":"second", "romance":{"pref":"none"},
 "rules":{"powers":"locked","majorEvents":"adaptive"},
 "readTo":null, "length":"500",
 "stats":[{"n":"Magic","min":0,"max":100,"v":10,"rule":"grows with training"}],
 "narratorRules":["Never decide what Vitaelia says, thinks or does.", "…"],
 "director":{"pacing":"slow","dialogue":"high","humor":"balanced","timeSkips":"ask"},
 "styleProfile":{"pov":"second","tense":"present"}}
```
- `modes`: fanfiction insertion modes (`oc`, `self`, `takeover`, `divergence`, `fixit`, `au`, …); `takeover` needs `player.takeover` = a character id.
- `rules` keys: history, personalities, appearances, powers, family, friendships, romance, fates, majorEvents, minorEvents, chronology,
  organizations, protagonistAchievements, ending; values locked / adaptive / free.
- `readTo`: how far the player knows the canon (timeline position); `null` = all of it.
- `length`: default reply length in words ("150", "300", "500", "1000", "2500", "5000").
- `director`: Story Director settings (pacing slow|natural|fast; dialogue, humor, suspense, description off|low|secondary|balanced|high;
  timeSkips ask|allowed|never; subplots none|allowed|encouraged; canonSpeed slow|natural|fast; focus{mainPlot, characters, worldbuilding,
  relationships, everyday, mystery, progression}).

## Content rules
- All text in your own words: synopses, profiles, laws, summaries. **No episode transcripts, copied dialogue or copied prose**, and no
  images (the installer refuses image data). Short names and terms are fine.
- Nothing that looks like an API key (refused).
- Progression stages: `facts` with `kind:"stage"` (in order), plus `story.stats` if you want numbers tracked.

## Example
`tests/fixtures/bundle-lantern-vale.json` is a complete small bundle. Tests: `tests/bundle_engine_unit.mjs` (validation and conversion),
`tests/bundle_install_browser.py` (one-tap install and play, duplicate-safe, rollback, corrupted download, update, preservation, reload,
fresh device without a key).
