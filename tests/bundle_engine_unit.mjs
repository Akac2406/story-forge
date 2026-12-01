// Story bundle validation and conversion (v127). Run: node tests/bundle_engine_unit.mjs
import {readFileSync} from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const ctx={};vm.createContext(ctx);for(const f of ['fanfic-engine.js','bundle-engine.js'])vm.runInContext(readFileSync(new URL('../site/'+f,import.meta.url),'utf8'),ctx);
const B=ctx.SFBundle,F=ctx.SFFan,good=JSON.parse(readFileSync(new URL('./fixtures/bundle-lantern-vale.json',import.meta.url),'utf8'));let n=0;const ok=(c,m)=>{assert.ok(c,m);n++};
const bad=f=>{const b=JSON.parse(JSON.stringify(good));f(b);return B.validate(b).issues.join(' | ')};
ok(B.validate(good).ok,'fixture is valid');
ok(/format/.test(bad(b=>{b.format='x'})),'wrong format');
ok(/revision/.test(bad(b=>{b.revision=0})),'revision ≥ 1');
ok(/used twice/.test(bad(b=>{b.characters.push(Object.assign({},b.characters[0]))})),'duplicate character id');
ok(/not a character id/.test(bad(b=>{b.events[0].who.push('nobody')})),'unknown character in an event');
ok(/past the end of the timeline/.test(bad(b=>{b.facts[0].firstAppears=99})),'position past the timeline');
ok(/API key/.test(bad(b=>{b.summary='sk-or-abcdefghijklmnopqrstu'})),'credentials refused');
ok(/images/.test(bad(b=>{b.summary='data:image/png;base64,AAAA';b.story.setting='"data:image/png;base64,AAAA"'})),'images refused');
ok(/12,000/.test(bad(b=>{b.bible[0].sections[0].text='x'.repeat(13000)})),'oversized section must be split');
ok(/opening/.test(bad(b=>{delete b.story.opening})),'opening required');
const r=B.build(good,{newCanon:F.newCanon,now:1});ok(r.ok&&F.validate(r.universe,r.story.fanfic.canon).ok,'builds a valid universe and canon');
ok(r.universe.records.every(x=>x.src==='deep'&&x.spoilerAt)&&r.universe.events.every(e=>e.src==='deep'),'rows use the indexed-canon shape');
ok(r.universe.events.find(e=>e.id.endsWith(':broken-wick')).leadsTo.length===1,'event dependencies linked');
ok(r.story.fanfic.canon.relationships.some(x=>x.trust===70),'relationships carried into canon');
const r2=B.build(Object.assign({},good,{revision:1}),{newCanon:F.newCanon,previous:r.universe});ok(r2.universe.rev===2,'reinstalling over an older copy raises the revision');
{const b=JSON.parse(JSON.stringify(good));b.facts[0].origin='original';b.facts[1].origin='secondary';const r3=B.build(b,{newCanon:F.newCanon});ok(r3.universe.records[0].canon==='original'&&r3.universe.records[1].canon==='secondary'&&r3.universe.records[2].canon==='source','fact origin kept: original and secondary lore are not franchise canon')}
console.log('bundle engine: '+n+' checks passed');
