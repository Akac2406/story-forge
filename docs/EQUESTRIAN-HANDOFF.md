# Equestrian Adventures — ChatGPT → Claude handoff
Branch: `bundle-install` only. **No production release is authorized.**

## Files now present
- `site/bundles/equestrian-adventures.json` — revision 1, full content bundle
- `site/bundles/index.json` — registered bundle with SHA-256 and byte size

## Content coverage
- Timeline: 225 ordered positions (1 original pre-series scene, 221 individually summarized G4 TV episodes, 2017 film, Best Gift Ever, Rainbow Roadtrip).
- Eight Vitaelia Story Bible volumes, 56 sections.
- 60 profiles (59 G4 animated canon characters and Thanatos, a gated original character; Vitaelia is represented as the player).
- 80 searchable facts (45 labeled original, 33 animated canon, 2 secondary).
- 59 causally linked episode milestones.
- 11 persistent memory notes, 13 narrator rules.
- Story starts at position 1 under roots in Everfree, several years before S1. Third-person limited, 5,000-word preset, slow pacing, player agency protected.

Primary timeline reference cross-checked against:
- https://en.wikipedia.org/wiki/List_of_My_Little_Pony:_Friendship_Is_Magic_episodes
- https://mlp.fandom.com/wiki/List_of_episodes

All descriptions and summaries are original prose. No scripts, substantial episode text, images or credentials.

## Validation performed by ChatGPT
- Independent structural and cross-reference audit: zero issues.
- Every timeline position 1..225 is present; no duplicate character/fact/event IDs; event dependencies reference existing entries and have no cycles; all referenced characters exist.
- All eight volumes, section lengths, timeline text lengths, allowed record kinds, story settings and narrator rules checked.
- SHA-256 computed over the UTF-8 bundle file and written to catalog:
  `aeaf27db2aea3a40c04d700323b9da4732cbd0c4e1ac349daf774ee6b6e2375e`
- File byte size: 187188, verified against GitHub contents metadata.

**Not yet verified:** ChatGPT could not run the repository's *actual* `node tools/validate-bundle.mjs` command because the connected GitHub API cannot execute code and the separate local container cannot clone the repository. Claude should run that exact validator and the full bundle browser test before asking for release approval. Do not report tests as passed until executed.

## Specific integration checks for Claude
1. Run `node tools/validate-bundle.mjs site/bundles/equestrian-adventures.json` and resolve any issues.
2. Run `node tests/bundle_engine_unit.mjs` and `python tests/bundle_install_browser.py` plus the normal regression suite with mocked providers, **no paid requests**.
3. Verify the iPhone's catalog shows Equestrian Adventures and first tap installs and opens the right story without touching other IndexedDB data; backup and rollback behavior must remain intact.
4. Verify `length:"5000"` and `pov:"thirdLimited"` actually reach the story creation/narration controls. Runtime output may be lower if the selected model cannot support 5,000 words.
5. **Provenance gap:** The bundle embeds `origin:"original"|"canon"|"secondary"` on facts and `origin:"canon"` on events, and prefixes factual text with explicit provenance labels. Current `site/bundle-engine.js` turns *every* fact into `u.records[].canon:"source"` and discards the origin field; update conversion to preserve origin so custom Vitaelia lore and supplementary lore are not misrepresented as franchise canon. This should not overwrite the memory engine.
6. **Future gating:** Thanatos is represented as original character `firstAppears:225`, with strict narrator and memory notes that he cannot appear before Vitaelia is adult and ascended. This timeline position is a conservative static gate, not an assertion he appears in the canonical final episode. Make sure reveal depends on **both** player adulthood and earned ascension, not simply reaching the last G4 episode.
7. **Open-page security:** The catalog is a static, keyless download. Installation and opening should never initiate a paid generation request. Normal story generation can subsequently use the model/key already configured on the iPhone.
8. Source notes and Story Bible must be searchable beyond the first generation and survive app reloads, story restarts, reinstall attempts and bundle revision updates.
9. The intro must not advance player action or introduce Celestia's recognition immediately; memory must keep Vitaelia's original appearance, early limitations and her independent ascension.
10. Verify the original-character mode accepts `modes:["oc","divergence"]`; the shared contract's MODE_PRESETS lists both.

## Owner and deployment
Claude owns installer integration and test execution; Anna owns the decision to release. Keep this branch separate from `main`, preserve existing stored data, and ask Anna before production deployment. No OpenRouter/API key transfer, no paid tests, no production deployment authorized.
