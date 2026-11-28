import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source=readFileSync(new URL('../site/research-app.js',import.meta.url),'utf8');
const body=source.slice(source.indexOf('async function drRun('),source.indexOf('async function drCommit('));
const state={work:'Test',version:'',docs:[{id:'doc',text:'evidence'}],stage:'gathered',recall:{},extracted:{},checks:{}};
let response='bad',commits=0;
const R={recallPrompts:()=>[{section:'world',messages:[]}],batches:()=>[[state.docs[0]]],extractPrompt:()=>[],
  parseEntries:()=>response==='bad'?null:[{kind:'power',title:'Ember Step',text:'Costs warmth.',via:'wiki'}],
  snippetsFor:()=>state.docs,verifyPrompt:()=>[],norm:x=>x.toLowerCase(),parseChecks:()=>response==='bad'?null:[{n:1,verdict:'supported'}]};
const ctx={SFResearch:R,drJobs:new Map(),drModelOk:()=>true,drLoad:async()=>state,
  drAsk:async()=>({text:response}),drSave:async()=>{},drCommit:async()=>{commits++;return{ok:true}},
  ffUniverse:()=>({research:{counts:{total:1},conflicts:[]}}),errMsg:e=>String(e),Date};
vm.createContext(ctx);vm.runInContext(body+'\nthis.run=drRun;',ctx);
const run=()=>ctx.run('rs-test',{confirmed:true});
let result=await run();
assert.equal(result.stage,'recall');assert.equal(commits,0);
response='good';result=await run();assert.equal(result.ok,true);assert.equal(commits,1);
state.extracted={};state.checks={};response='bad';
result=await run();assert.equal(result.stage,'extract');assert.equal(commits,1);
state.extracted={0:[{kind:'power',title:'Ember Step',text:'Costs warmth.',via:'recall'}]};
result=await run();assert.equal(result.stage,'verify');assert.equal(commits,1);
console.log('research recovery: unreadable stages remain pending');
