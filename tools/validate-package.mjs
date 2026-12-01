#!/usr/bin/env node
/* Validate a Story Forge story package (.sfstory archive, story-forge-package JSON, compatible .zip, or a v127 bundle JSON) with the
 * same code the app uses. Prints problems, notes, content counts and the file's SHA-256 and size.
 * Usage: node tools/validate-package.mjs <file> [--json]       Exit code 0 = importable, 1 = problems found, 2 = cannot read. */
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
await import(path.join(here, '../site/bundle-engine.js')); await import(path.join(here, '../site/package-engine.js'));
const file = process.argv[2], asJson = process.argv.includes('--json');
if (!file) { console.error('Usage: node tools/validate-package.mjs <file.sfstory|file.json|file.zip> [--json]'); process.exit(2); }
let bytes; try { bytes = fs.readFileSync(file); } catch (e) { console.error('Cannot read ' + file + ': ' + e.message); process.exit(2); }
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const opened = await globalThis.SFPack.open(new Uint8Array(bytes), path.basename(file));
if (!opened.ok) { if (asJson) console.log(JSON.stringify({ok: false, issues: [opened.reason], sha256, size: bytes.length})); else console.error('Cannot open: ' + opened.reason); process.exit(2); }
const v = globalThis.SFPack.validate(opened.pkg, opened.files), c = globalThis.SFPack.counts(opened.pkg, opened.files);
const out = {ok: v.ok, id: opened.pkg.id, revision: opened.pkg.revision, title: opened.pkg.title, container: opened.container, issues: v.issues, warnings: v.warnings,
  counts: {timeline: c.timeline, volumes: c.volumes, sections: c.sections, characters: c.characters, charactersBy: c.charactersBy, facts: c.facts, factsBy: c.factsBy, events: c.events,
    relationships: c.relationships, notes: c.notes, stages: c.stages, gated: c.gated, sources: c.sources.length, references: c.references, images: c.images, playthroughs: c.playthroughs},
  storageBytes: c.bytes.total, sha256, size: bytes.length};
if (asJson) console.log(JSON.stringify(out, null, 1));
else {
  console.log((v.ok ? 'OK' : 'PROBLEMS') + ': ' + (out.title || '(untitled)') + ' · id ' + out.id + ' · revision ' + out.revision + ' · ' + out.container);
  v.issues.forEach(x => console.log('  ✗ ' + x)); v.warnings.forEach(x => console.log('  · ' + x));
  console.log('  counts: ' + JSON.stringify(out.counts)); console.log('  needs about ' + Math.ceil(out.storageBytes / 1024) + ' KB on the device');
  console.log('  sha256 ' + sha256 + ' · size ' + bytes.length);
}
process.exit(v.ok ? 0 : 1);
