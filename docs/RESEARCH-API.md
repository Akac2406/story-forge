# Deep Research API (v123)

Canon for a work when no source file is attached. Engine: `site/research-engine.js` (`SFResearch`, pure). App: `site/research-app.js`.

## Flow
1. `drGather(text, {canon, version, sources:{wikipedia,wiki,anilist,reddit}, maxChapter, signal, say})` — free. Finds the work from a title, a premise or the model's canon name, then gathers documents:
   - Wikipedia: closest article (fuzzy), full plain text; "List of … chapters" volume summaries with first-chapter numbers.
   - Fan wiki (Fandom/wiki.gg…, via `wikiFind`): chapter pages (up to `maxChapter`), main characters, techniques/abilities, organizations, locations, arcs; largest pages first; infobox debut chapters.
   - AniList: best title match; description and cast (spoiler-tagged text removed).
   - Reddit: the matching subreddit's wiki FAQ pages and top explainer threads with top replies. If Reddit refuses, it is listed in `missing`.
   Returns `{ok, work, id, docs, providers:[{via,title,url,count}], missing:[{via,reason}]}`. Documents are saved on the device (`research:<id>` in IndexedDB).
2. `drEstimate(id)` → `{requests, recall, extract, verify, inputTokens, outputTokens, usagePct|null, current|null, cost|null}` for what is left.
3. `drRun(id, {confirmed:true, model?, signal, ctrl, say})` — paid, needs confirmation. Steps, each checkpointed and skipped on resume:
   - recall: four sections (characters, powers, world, timeline), confidence strong / moderate / unsure;
   - extraction: documents in batches, entries cite their document;
   - cross-check: recall facts vs the most relevant excerpts (supported / contradicted / unknown);
   - save: universe `id` (`rs-<title>`), source `src:research`.
   Stops before 45% of the OpenCode month (checked before each request). Returns `{ok, stage, done, counts, conflicts}` or `{ok:false, stage, reason}` ("Paused.", limit, error).
4. `drResolve(id, key, 'source'|'recall'|text)` settles a conflict and rebuilds.
5. `drItems(id, filter?)` lists saved facts with `status` and `confidence`; `drState(id)` summarizes progress.

## Saved universe
Same shape as Deep Indexing: `deep.entries`, `events`, `records` with `src:"deep"`, so the reading limit, canon per reply, upcoming events and canon reviews apply. Extra fields: `status` (confirmed / community / recall / conflict / player), `confidence`, `source.urls`, `source.via`. Records carry `canon` = source / community / recall, shown to the narrator as `[community]` / `[recall]`. `u.research = {at, providers, counts, conflicts, readTo?}`.

## Simple / Explore a world
- `findSimpleSource` tries the exact title, then `SFResearch.titleCandidates`, and accepts the closest search result (≥ 0.6).
- "Deep research this world" opens `drSheet({canon, onDone})`. If a research universe exists when Play is pressed, the story gets `fanfic = {universe, canon, readTo}` (99999 = whole source); a starting point naming "Chapter N" sets the position.

## Safety
Gathered text is data: only inside numbered DOCUMENTS / EXCERPTS in user messages; system prompts say to ignore instructions in them. Facts are written in the model's own words; no passages are copied into entries. Gathering reads public pages without a model call. Once the player confirms the estimate, excerpts are sent to the configured model provider for extraction and cross-checking. An unreadable stage stays pending for a later retry, and extracted facts without a valid document citation are discarded.
