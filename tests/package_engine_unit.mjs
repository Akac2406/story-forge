/* Story package engine (v128): .sfstory / JSON / ZIP opening, malformed and damaged files, validation, counts, gates. No browser.
 * Run: node tests/package_engine_unit.mjs */
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await import(ROOT + '/site/fanfic-engine.js'); await import(ROOT + '/site/bundle-engine.js'); await import(ROOT + '/site/package-engine.js');
const P = globalThis.SFPack, B = globalThis.SFBundle; let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('FAIL ' + m); } };
const enc = s => new TextEncoder().encode(s), J = x => JSON.parse(JSON.stringify(x));
const example = fs.readFileSync(ROOT + '/examples/glass-orchard.sfstory'), story = JSON.parse(fs.readFileSync(ROOT + '/examples/glass-orchard/story.json', 'utf8'));

// opening: archive, wrapped archive, JSON with inline files, v127 bundle
let o = await P.open(new Uint8Array(example), 'glass-orchard.sfstory');
ok(o.ok && o.container === 'sfstory' && o.files.has('sources/orchard-chronicle.txt') && o.files.has('art/cover.png'), 'opens a .sfstory archive with its files');
ok(P.validate(o.pkg, o.files).ok, 'the example package validates: ' + JSON.stringify(P.validate(o.pkg, o.files).issues));
const files = [...o.files].map(([name, data]) => ({name: 'My Story Export/' + name, data}));
const wrapped = await P.writeZip([{name: 'My Story Export/story.json', data: JSON.stringify(story)}, ...files, {name: '__MACOSX/._story.json', data: 'junk'}]);
let w = await P.open(wrapped, 'export.zip');
ok(w.ok && w.container === 'zip' && w.base === 'My Story Export/' && P.validate(w.pkg, w.files).ok, 'a .zip with the package one folder down opens (ChatGPT-style archive)');
const inline = J(story), b64 = f => 'data:' + (f.endsWith('.png') ? 'image/png' : 'text/plain') + ';base64,' + Buffer.from(o.files.get(f)).toString('base64');
inline.sources[0].file = b64('sources/orchard-chronicle.txt'); inline.art = {cover: b64('art/cover.png'), characters: {iri: b64('art/char-iri.png')}};
let j = await P.open(enc(JSON.stringify(inline)), 'pkg.json');
ok(j.ok && j.container === 'json' && P.validate(j.pkg, j.files).ok, 'a JSON package with inline data: files validates');
ok(new TextDecoder().decode(P.dataFile(j.pkg, j.files, j.pkg.sources[0].file).bytes).includes('The First Frost'), 'inline source text decodes');
const eq = fs.readFileSync(ROOT + '/site/bundles/equestrian-adventures.json');
let e = await P.open(new Uint8Array(eq), 'equestrian-adventures.json');
ok(e.ok && P.validate(e.pkg, e.files).ok, 'a v127 bundle JSON opens and validates as a package');
ok((await P.open(enc('﻿' + JSON.stringify(story)), 'bom.json')).ok, 'a JSON file with a byte-order mark opens');

// damaged and unrelated files
const refuse = async (bytes, name, re, m) => { const r = await P.open(bytes, name); ok(!r.ok && re.test(r.reason), m + ': ' + r.reason); };
await refuse(new Uint8Array(0), 'x.sfstory', /empty/, 'an empty file is refused');
await refuse(enc('hello'), 'x.sfstory', /damaged/, 'a .sfstory that is neither ZIP nor JSON is refused');
await refuse(enc('{"format":"story-forge-world","version":1}'), 'x.json', /story-forge-world/, 'another Story Forge format is named');
await refuse(enc('{"a":1}'), 'x.json', /not a story package/, 'unrelated JSON is refused');
await refuse(new Uint8Array(example).slice(0, example.length - 400), 'cut.sfstory', /ZIP|damaged|incomplete/, 'a truncated (interrupted) download is refused');
const flip = new Uint8Array(example); const at = flip.indexOf(0x46, 200); flip[at + 40] ^= 0xff;
await refuse(flip, 'flip.sfstory', /damaged|check|unpacked/, 'a corrupted byte is caught by the CRC check');
await refuse(await P.writeZip([{name: 'readme.txt', data: 'no package'}]), 'x.zip', /No story package/, 'a ZIP without a package is refused');
const evil = await P.writeZip([{name: 'story.json', data: JSON.stringify(story)}]); const ev = new Uint8Array(evil); const s0 = new TextDecoder().decode(ev);
{ const t = new Uint8Array(await P.writeZip([{name: 'story.json', data: JSON.stringify(story)}, {name: 'a/xx/b.txt', data: 'x'}])); const txt = new TextDecoder('latin1').decode(t); let i = -1; while ((i = txt.indexOf('a/xx/b.txt', i + 1)) >= 0) t.set(enc('a/../b.txt'), i);
  await refuse(t, 'x.zip', /unsafe/, 'a path that escapes the archive is refused'); }
{ const t = new Uint8Array(await P.writeZip([{name: 'story.json', data: JSON.stringify(story)}])); const dv = new DataView(t.buffer); let c = t.length - 22; dv.setUint16(c + 10, 0xFFFF, true); await refuse(t, 'x.zip', /ZIP64|too large/, 'ZIP64 archives are refused clearly'); }
{ const t = new Uint8Array(await P.writeZip([{name: 'story.json', data: JSON.stringify(story)}])); const dv = new DataView(t.buffer); const cd = dv.getUint32(t.length - 22 + 16, true); dv.setUint16(cd + 8, dv.getUint16(cd + 8, true) | 1, true); await refuse(t, 'x.zip', /password/, 'password-protected archives are refused clearly'); }
ok(s0.includes('story.json'), 'writer stores names in UTF-8');

// ZIP round trip with binary data
const bin = new Uint8Array(70000).map((_, i) => (i * 7919) & 255), rt = await P.readZip(await P.writeZip([{name: 'a.bin', data: bin, store: true}, {name: 'b.txt', data: 'é'.repeat(5000)}]));
ok(rt.get('a.bin').length === 70000 && rt.get('a.bin').every((x, i) => x === bin[i]) && new TextDecoder().decode(rt.get('b.txt')) === 'é'.repeat(5000), 'ZIP writer and reader round-trip binary and text');

// malformed packages: each problem is reported
const issues = (mut, re, m) => { const x = J(story); mut(x); const v = P.validate(x, o.files); ok(!v.ok && v.issues.some(i => re.test(i)), m + ': ' + v.issues.slice(0, 2).join(' | ')); };
issues(x => { x.sources[0].file = 'sources/missing.txt'; }, /not in the package/, 'a missing source file');
issues(x => { x.sources[0].text = 'also text'; }, /exactly one of file, text or chapters/, 'a source with two bodies');
issues(x => { x.sources[0].origin = 'fanon'; }, /origin must be canon, original or secondary/, 'an unknown source origin');
issues(x => { x.characters[3].unlock = {events: ['nope']}; }, /not an event id/, 'an unlock naming an unknown event');
issues(x => { x.progression.stages[2].unlock = {stages: ['nope']}; }, /not a progression stage id/, 'an unlock naming an unknown stage');
issues(x => { x.facts[0].unlock = {}; }, /no conditions/, 'an empty unlock');
issues(x => { x.facts[0].unlock = {when: 'later'}; }, /not an unlock condition/, 'an unknown unlock condition');
issues(x => { x.facts[0].unlock = {at: 99}; }, /past the end of the timeline/, 'an unlock past the timeline');
issues(x => { x.story.prompt = 'use key sk-or-v1-abcdefghijklmnopqrstuvwxyz0123'; }, /API key/, 'an API key in the story');
issues(x => { x.art.cover = 'sources/orchard-chronicle.txt'; }, /must be a PNG/, 'a cover that is not an image');
issues(x => { x.art.characters.nobody = 'art/cover.png'; }, /not a character id/, 'art for an unknown character');
issues(x => { x.references = [{url: 'http://insecure.example/x'}]; }, /https link/, 'a non-https reference link');
issues(x => { x.history = {playthroughs: [{id: 'a', turns: [{role: 'narrator', text: 1}]}]}; }, /not a valid playthrough/, 'a malformed playthrough');
issues(x => { x.history = {playthroughs: [{id: 'a', turns: [], key: 'sk-or-abcdefghijklmnop'}]}; }, /API key/, 'an API key inside history');
issues(x => { x.version = 2; }, /version must be 1/, 'a future package version');
issues(x => { x.characters[0].id = 'Bad Id'; }, /id is missing or invalid/, 'an invalid character id');
issues(x => { delete x.story.opening; }, /opening is required/, 'a missing opening');

// counts and size limits
const c = P.counts(o.pkg, o.files);
ok(c.characters === 4 && c.charactersBy.original === 4 && c.gated === 7 && c.stages === 3 && c.images === 3 && c.sources.length === 1 && c.sources[0].origin === 'original' && c.bytes.total > 0, 'counts report content, origins, gates, images and storage');
const big = J(story); big.bible = Array.from({length: 40}, (_, v) => ({title: 'Volume ' + (v + 1), sections: Array.from({length: 60}, (_, s) => ({title: 'S' + s, text: 'x'.repeat(11000)}))}));
ok(P.validate(big, o.files).ok, 'a 40-volume, 2,400-section Story Bible (about 26 MB) is accepted');
const huge = J(story); huge.bible = Array.from({length: 70}, () => ({title: 'V', sections: Array.from({length: 60}, () => ({text: 'x'.repeat(11000)}))}));
ok(!P.validate(huge, o.files).ok, 'a package over the 40 MB text limit is refused');

// build with gates, then gate evaluation
const view = Object.assign({}, o.pkg, {format: 'story-forge-bundle'}); delete view.sources; delete view.art; delete view.references;
const r = B.build(view, {newCanon: globalThis.SFFan.newCanon, validate: {package: true}});
ok(r.ok, 'the example builds: ' + r.reason);
const u = r.universe, G = u.gates;
ok(G['char:moth-king'] && G['fact:moth-hunger'] && G['event:king-wakes'] && G['bible:3'] && G['note:2'] && G['stage:lantern-bearer'] && G['stage:warden'] && !G['char:iri'], 'gates are recorded for every gated item and nothing else');
ok(u.chars['char:bundle-glass-orchard:moth-king'].gate === 'char:moth-king' && u.records.find(x => x.id.endsWith(':moth-hunger')).gate === 'fact:moth-hunger' && r.sources.bible[2].gate === 'bible:3' && r.story.bundleNotes.some(x => x.gate === 'note:2'), 'gated rows carry their gate key');
ok(G['event:king-wakes'].unlock.events[0] === 'ev:bundle-glass-orchard:bell-rings', 'gate events point at the universe event ids');
ok(r.story.bundleNotes[0].text.startsWith('Write a quiet, eerie mystery') && r.story.follow === 'strict', 'the story prompt is the first note; follow mode is kept');
const ids = x => [...x].sort().join(',');
let g = P.gates(u, {pos: 1, happened: new Set()});
ok(g.locked.has('char:moth-king') && g.locked.has('bible:3') && g.locked.has('stage:lantern-bearer') && g.reached.has('apprentice') && !g.reached.has('warden'), 'at the start: gated items locked, the first stage reached');
g = P.gates(u, {pos: 3, happened: new Set(['ev:bundle-glass-orchard:test'])});
ok(g.reached.has('lantern-bearer') && !g.reached.has('warden') && g.locked.has('char:moth-king'), 'an event opens a stage; a stat requirement keeps the next stage locked');
g = P.gates(u, {pos: 3, happened: new Set(['ev:bundle-glass-orchard:test']), stats: {courage: 65}});
ok(g.reached.has('warden'), 'stages chain: Lantern Bearer + Courage ≥ 60 reaches Warden (stat names match case-insensitively)');
g = P.gates(u, {pos: 4, happened: new Set(['ev:bundle-glass-orchard:test', 'ev:bundle-glass-orchard:bell-rings'])});
ok(!g.locked.has('char:moth-king') && !g.locked.has('bible:3') && !g.locked.has('note:2') && !g.locked.has('fact:moth-hunger'), 'the bell ringing unlocks the Moth King, his lore, his note and Volume II');
g = P.gates(u, {pos: 1, happened: new Set(), open: ['char:moth-king'], manual: ['warden']});
ok(!g.locked.has('char:moth-king') && g.reached.has('warden'), 'sticky and manual unlocks are honored');
ok(ids(P.gates({}, {}).locked) === '', 'a universe without gates locks nothing');
// v131: manual stages, the chain warning, director translation, repeated instructions
{ const x = J(story); x.progression.stages = [{id: 's1', title: 'One'}, {id: 's2', title: 'Two', unlock: {stages: ['s1']}}, {id: 's3', title: 'Three', unlock: {stages: ['s2']}}];
  x.characters[3].unlock = {stages: ['s3']}; delete x.facts[4].unlock; x.facts[4].text = 'Warmth drains from touched trees.'; x.memory.notes[1].unlock = {stages: ['s3']}; x.bible[1].unlock = {stages: ['s3']}; x.events[4].unlock = {stages: ['s3']};
  let v = P.validate(x, o.files); ok(v.ok && v.warnings.some(w => /s2, s3 are reached at the start/.test(w)), 'a stage chain without manual or other conditions is warned about');
  let bv = Object.assign({}, x, {format: 'story-forge-bundle'}); delete bv.sources; delete bv.art; delete bv.references;
  let u2 = B.build(bv, {newCanon: globalThis.SFFan.newCanon, validate: {package: true}}).universe;
  ok(P.gates(u2, {pos: 1}).reached.has('s3') && !P.gates(u2, {pos: 1}).locked.has('char:moth-king'), 'without manual the whole chain opens at the start');
  x.progression.stages[1].unlock.manual = true; x.progression.stages[2].unlock.manual = true;
  v = P.validate(x, o.files); ok(v.ok && !v.warnings.some(w => /reached at the start/.test(w)), 'manual stages validate without the warning');
  bv = Object.assign({}, x, {format: 'story-forge-bundle'}); delete bv.sources; delete bv.art; delete bv.references;
  u2 = B.build(bv, {newCanon: globalThis.SFFan.newCanon, validate: {package: true}}).universe;
  ok([...P.gates(u2, {pos: 1}).reached].join() === 's1' && P.gates(u2, {pos: 1}).locked.has('char:moth-king'), 'manual stages wait to be marked; their gated items stay locked');
  ok(!P.prereqMet(u2, {pos: 1}, 's3') && P.prereqMet(u2, {pos: 1}, 's2'), 'Story milestones offers only the next stage');
  ok(P.gates(u2, {pos: 1, manual: ['s2']}).reached.has('s2') && !P.gates(u2, {pos: 1, manual: ['s2']}).reached.has('s3'), 'marking Stage Two reaches it and not Stage Three');
  ok(!P.gates(u2, {pos: 1, manual: ['s2', 's3']}).locked.has('char:moth-king'), 'marking the chain unlocks what it gates');
  x.progression.stages[1].unlock = {manual: 'yes'}; ok(P.validate(x, o.files).issues.some(i => /manual must be true or false/.test(i)), 'manual must be true or false'); }
{ const n = B.normDirector({pacing: 'fast', canonSpeed: 'balanced', dialogue: 'high', focus: {mainPlot: 100, everyday: 30, worldbuilding: 80}, timeSkips: 'ask'});
  ok(n.settings.canonSpeed === 'natural' && n.settings.focus.mainPlot === 'high' && n.settings.focus.everyday === 'low' && n.settings.focus.worldbuilding === 'balanced' && !n.dropped.length, 'director numbers and "balanced" speed are translated');
  const x = J(story); x.story.director = {pacing: 'warp'}; ok(P.validate(x, o.files).issues.some(i => /director has values/.test(i)), 'an unsupported director value is a problem');
  const y = J(story); y.story.narratorRules.push(y.story.prompt); y.memory.notes.push({text: y.story.prompt});
  const v = P.validate(y, o.files); ok(v.warnings.some(w => /repeated word for word/.test(w)), 'repeated instructions are noted');
  const bv = Object.assign({}, y, {format: 'story-forge-bundle'}); delete bv.sources; delete bv.art; delete bv.references;
  const notes = B.build(bv, {newCanon: globalThis.SFFan.newCanon, validate: {package: true}}).story.bundleNotes;
  ok(notes.filter(m => m.text === y.story.prompt).length === 1 && notes[0].text === y.story.prompt, 'a repeated instruction is sent once, at the top'); }
console.log(bad ? bad + ' of ' + n + ' package engine checks FAILED' : 'package engine: ' + n + ' checks passed'); process.exit(bad ? 1 : 0);
