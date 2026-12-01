// Validate a Story Forge story bundle without a browser: node tools/validate-bundle.mjs path/to/bundle.json
// Prints issues (block installing) and warnings, then a summary of what installing would create. No network, no model calls.
import {readFileSync} from 'node:fs';import vm from 'node:vm';import {createHash} from 'node:crypto';
const ctx={};vm.createContext(ctx);for(const f of ['fanfic-engine.js','bundle-engine.js'])vm.runInContext(readFileSync(new URL('../site/'+f,import.meta.url),'utf8'),ctx);
const file=process.argv[2];if(!file){console.error('usage: node tools/validate-bundle.mjs bundle.json');process.exit(2)}
const raw=readFileSync(file);let b;try{b=JSON.parse(raw.toString('utf8'))}catch(e){console.error('Not valid JSON: '+e.message);process.exit(1)}
const v=ctx.SFBundle.validate(b);v.issues.forEach(x=>console.log('ISSUE   '+x));v.warnings.forEach(x=>console.log('WARNING '+x));
if(!v.ok){console.log('\n'+v.issues.length+' issue(s): the bundle cannot be installed.');process.exit(1)}
const r=ctx.SFBundle.build(b,{newCanon:ctx.SFFan.newCanon});if(!r.ok){console.log('BUILD   '+r.reason);process.exit(1)}
const canonCheck=ctx.SFFan.validate(r.universe,r.story.fanfic.canon);canonCheck.issues.forEach(x=>console.log('CANON   '+x));
console.log(JSON.stringify({id:b.id,revision:b.revision,bytes:raw.length,sha256:createHash('sha256').update(raw).digest('hex'),characters:Object.keys(r.universe.chars).length,events:r.universe.events.length,facts:r.universe.records.length,
  timeline:r.sources.timeline.length,bibleSections:r.sources.bible.length,notes:r.story.bundleNotes.length,start:r.story.fanfic.canon.position},null,1));
process.exit(canonCheck.ok?0:1);
