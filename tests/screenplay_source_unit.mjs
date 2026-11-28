import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ctx={};vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../site/source-index.js',import.meta.url),'utf8'),ctx);
const script=`FADE IN:\n\nINT. LIGHTHOUSE - NIGHT\nMira enters.\n\nMIRA\nWhere is the map?\n\nEXT. HARBOR - DAWN\nKael waits beside the boat.`;
const scenes=ctx.SFSource.screenplay(script);
assert.equal(scenes.length,2);
assert.equal(scenes[0].n,1);
assert.equal(scenes[0].title,'INT. LIGHTHOUSE - NIGHT');
assert.match(scenes[0].text,/FADE IN:[\s\S]*Where is the map/);
assert.equal(scenes[1].title,'EXT. HARBOR - DAWN');
assert.match(scenes[1].text,/Kael waits/);
assert.equal(ctx.SFSource.screenplay('A plain reference note with no scene headings.'),null);
assert.equal(ctx.SFSource.screenplay('INT. ROOM - DAY\nA single scene.',true).length,1);
console.log('screenplay import: 8 checks passed');
