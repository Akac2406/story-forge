# Story packages: `.sfstory` (v128)

Goal (Anna, 2026-11-30): create a complete story outside Story Forge (with ChatGPT, Claude or by hand), get **one downloadable file**,
and import it on an iPhone or PC with **no app update, no GitHub commit and no setup**. Installing costs nothing and needs no API key.

This format extends the v127 bundle schema (`docs/BUNDLE-API.md`). Every v127 bundle is also a valid package.

## Quick start for package authors (ChatGPT, Claude, people)

1. Write `story.json` (schema below). All text must be **your own words**: synopses, profiles and lore. Never include episode
   transcripts, copied dialogue, book passages you do not own, API keys or personal data.
2. Put any source files in `sources/` and pictures in `art/`.
3. ZIP the folder so that `story.json` is at the top of the archive or one folder down. Name the file `<id>.sfstory`.
   A `.zip` works too, and so does a plain `.json` file with files inlined as `data:` URLs.
4. Check it with the same code the app uses: `node tools/validate-package.mjs my-story.sfstory`.
   - Exit code 0 means it imports.
   - **Problems** block the import.
   - **Notes** are advice (for example, "an unlocked fact names a locked character").
5. In Story Forge: **Discover → Story packages → Import a story package**. Then press **Import & Play**.

There is a complete original example in `examples/glass-orchard/` and `examples/glass-orchard.sfstory`, built by
`tools/make-example-package.py`.

## The archive
```
glass-orchard.sfstory          (a ZIP archive; standard "deflate" or "store" compression, no password, no ZIP64)
├── story.json                 (required; or <one folder>/story.json)
├── sources/…                  (optional: .epub .pdf .txt .md .fountain .fdx, or .json chapters)
├── art/…                      (optional: .png .jpg .webp .gif, each up to 12 MB)
└── history/playthroughs.json  (optional; written by Export with history)
```

The import refuses an archive that:
- is damaged, truncated or fails its CRC check;
- has unsafe paths (`..` or absolute paths);
- is password-protected;
- has more than 4,000 files;
- unpacks to more than 400 MB;
- holds any single file over 120 MB.

`story.json` itself may be up to 40 MB.

## `story.json`
Everything from the bundle schema, plus the fields marked **new**.

| Field | Shape | Notes |
|---|---|---|
| `format`, `version` | `"story-forge-package"`, `1` | `"story-forge-bundle"` v1 is also accepted. |
| `id` | `"glass-orchard"` | 2–63 lowercase letters, digits or hyphens. **Identity:** keep it the same for every revision. |
| `revision` | integer ≥ 1 | Raise it for every update. An installed story only updates to a higher revision. |
| `title`, `summary`, `tags[]`, `creator.name` | strings | |
| `timeline[]` | `{n, label, summary}` | Canon order. All positions (`firstAppears`, `at`, `unlock.at`) refer to `n`. |
| `bible[]` | `{volume, title, unlock?, sections:[{title, text, unlock?}]}` | Story Bible. Any number of volumes. Sections are at most 12,000 characters each; split longer text. The whole `story.json` limit is 40 MB. |
| `characters[]` | `{id, name, aliases[], kind:"canon"\|"original", origin?, species, role, appearance, personality, values, speech, abilities, background, firstAppears, relationships[], unlock?}` | `kind:"original"` marks your own characters. **new:** `origin` can also be `"secondary"`. |
| `facts[]` | `{id, kind, title, text, firstAppears, aliases[], who[], origin, unlock?}` | `kind`: law, power, term, location, faction, item, culture, stage, rule, relationship. |
| `events[]` | `{id, title, summary, at, order, who[], importance, requires[], origin, unlock?}` | `requires` = events that must happen first (story logic). `unlock` = when the narrator may know about it (see Gates). |
| **`progression`** | `{stages:[{id, title, text, order?, unlock?}]}` | Progression system, such as the nine magic stages. A stage without `unlock` is reached at the start. |
| `story` | see below | |
| `memory` | `{recall, notes:[{text, pri, scope, unlock?}]}` | Notes start every playthrough. |
| **`sources[]`** | `{id, title, kind, origin, file\|text\|chapters, unlock?, analyze?}` | Embedded sources (see below). |
| **`references[]`** | `{url, title, origin, note}` | `https://` links kept with the story for the reader. They are never downloaded. |
| **`art`** | `{cover, characters:{<character id>: path}}` | Paths inside the archive, or `data:image/...;base64,` in a JSON package. A story holds up to 11 character pictures. |
| **`history`** | `"history/playthroughs.json"` or `{playthroughs:[…]}` | Written by Export. On import the player chooses whether to bring it in. |

`story` holds the v127 fields: `setting`, `opening`, `start{at,label}`, `player{name,desc,takeover}`, `modes`, `pov`, `romance`, `rules`,
`readTo`, `length`, `stats[]`, `narratorRules[]` and `director`. New in v128:
- **`prompt`**: the story prompt. It becomes the first "must" note in every playthrough.
- **`follow`**: `"strict"`, `"loose"` or your own sentence describing how closely to follow canon.
- **`director`** (v131 check): use the director engine's words.
  - `pacing` and `canonSpeed`: `slow`, `natural` or `fast`.
  - `dialogue`, `humor`, `suspense`, `description` and every `focus` key (`mainPlot`, `characters`, `worldbuilding`,
    `relationships`, `everyday`, `mystery`, `progression`): `off`, `low`, `secondary`, `balanced` or `high`.
  - `timeSkips`: `ask`, `allowed` or `never`. `subplots`: `none`, `allowed` or `encouraged`.
  - Numbers 0–100 and words like "balanced" speed are translated (the validator notes it). Anything else is a problem.
- The same instruction should appear once: an exact repeat across `prompt`, `narratorRules` and `memory.notes` is sent once.

### Keeping canon, secondary sources and original lore apart
Use `origin` on facts, events, characters, sources and references:
- `canon`: the franchise's primary canon. This is the default.
- `secondary`: comics, guides and other secondary material. The narrator sees it as *uncertain*.
- `original`: your own lore. The narrator sees it labelled `[original]`, never as franchise canon.

For characters, `kind:"original"` is the same as `origin:"original"`.

### Embedded sources
Each source needs exactly one of these:
- `file`: a path in the archive, or a `data:` URL;
- `text`: one string;
- `chapters`: `[{title, text}]`.

How sources are handled:
- **Reading:** files are read **on the device during the import preview**, with the same readers as Source Library: EPUB,
  text-based PDF, TXT/MD, Fountain and FDX scripts. Scanned image-only PDFs are refused with a clear reason.
- **Search:** the text becomes searchable reference passages right away. This is free, with no AI request.
- **Optional AI analysis:** `analyze:"offer"` shows an "Analyze" button on the story page. It is never automatic. It uses the
  existing Deep indexing panel, which shows the estimate and needs the player's confirmation before anything is sent.
- **Pre-indexed knowledge:** put it in `characters`, `facts`, `events`, `timeline` and `bible`. It is ready the moment the story
  installs.

## Gates: hard prerequisites (new)
Any character, fact, event, Story Bible volume or section, memory note, progression stage or source can carry
`"unlock": {"at": 5, "events": ["bell-rings"], "stages": ["lantern-bearer"], "stats": [{"n": "Courage", "min": 60}]}`.
All listed conditions must hold:
- `at`: the playthrough's story position has reached timeline position `n`.
- `events`: those events have happened in this playthrough. They are behind the position and not prevented.
- `stages`: those progression stages are reached.
- `stats`: the player's stat values meet `min` and/or `max`.
- `manual: true` (v131): only when the player marks it in **Story milestones** (stages) or unlocks it by hand. Any other
  conditions still apply, so `{"stages": ["stage-v"], "manual": true}` can be marked only after Stage V.

**Progression stages that the player earns in the story need `"manual": true`** (or a position, event or stat condition).
A stage whose only condition is earlier stages is reached as soon as they are, so a chain like II → III → … opens all at
once at the start. The validator warns about this.

Until a gate opens, the item is **left out of the narrator's instructions entirely**: canon facts, character lines, relationships,
upcoming events, Story Bible passages, source passages and memory notes. Locked franchise characters are also listed as "not in this
story yet". Locked original characters are never named.

The app also enforces gates in other ways:
- If a reply names a locked character anyway, the continuity check flags it.
- An unlock is remembered for that playthrough. Rewinding or deleting replies restores the earlier locks, because unlocks are stored
  in the reply snapshots.
- The player sees **Story milestones** in the story menu. They can mark a stage reached or unlock an item early, with confirmation.

Authoring tip: the validator warns when unlocked content names a locked character, because the narrator would see that name early.
Lock that content too, or reword it.

## What importing does
- **Preview first:** validation problems and notes, content counts by origin, storage needed versus free space, each source's status,
  and whether the story is new, already installed, an update or older. Nothing is saved before you confirm.
- **Atomic:** the universe, every source's text, the artwork, the package record and the app data are written in **one IndexedDB
  transaction**. A failure, a cancel, a closed tab or a full device leaves nothing half-installed, and existing data is never touched.
- **Updating playthroughs (v131):** a new revision replaces each existing playthrough's package-written notes with the new
  revision's and updates its director settings. These are kept: the player's own notes, package notes the player edited
  (they become the player's), notes switched off or deleted (if unchanged), director settings the player changed, and all
  progress.
- **Duplicates and revisions:**
  - The same id, revision and file reports "Already installed" and offers Play.
  - A higher revision updates the story in place. Every playthrough keeps its turns, notes, memories and unlocks, and the player's
    own cover is kept.
  - A lower revision is refused.
- **Never imported:** API keys, account settings or anything outside the package. A package that contains something that looks like
  an API key is refused.

## Export
On the story page, open **Story package → Export story package**. Turn on **Include my playthroughs (history)** to bring your progress.

The export is a `.sfstory` file holding:
- the story setup and canon;
- every source's stored text, as `sources/<id>.json` chapters;
- artwork;
- optionally `history/playthroughs.json`.

API keys and account settings are never written, and an export is refused if a story or note contains something that looks like a
key. Stories that did not come from a package can be exported too. Their universe's characters, facts and events become the
package's canon.

## For ChatGPT and Claude: checklist
- [ ] `node tools/validate-package.mjs <file>` exits 0 with no problems. Read the notes too.
- [ ] Every text field is original prose. No transcripts, no copied passages, no images of real people.
- [ ] Every item is labelled: `origin` / `kind` keeps canon, secondary and original material apart.
- [ ] Future characters, powers and events carry `unlock`. Nothing unlocked names them.
- [ ] Romance settings follow the app rules: adults only, never real people, never anyone under 18.
- [ ] To update a package, keep `id` the same and raise `revision`.
