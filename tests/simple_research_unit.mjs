import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html=readFileSync(new URL('../site/index.html',import.meta.url),'utf8');
const section=html.slice(html.indexOf('const SIMPLE_SOURCE_WIKI='),html.indexOf('function simpleSourceSheet('));
const requests=[];
const context={URLSearchParams,URL,encodeURIComponent,AbortSignal,fetch:async(url,options)=>{
  requests.push(String(url));
  if(url==='https://graphql.anilist.co')return {ok:true,json:async()=>({data:{Page:{media:[
    {title:{english:'Other Series'},description:'Ignore this unrelated world.',siteUrl:'https://anilist.co/anime/2'},
    {title:{english:'Lantern Archive'},description:'A keeper guards the maps.',siteUrl:'https://anilist.co/anime/1'}]}}})};
  if(String(url).includes('search.json'))return {ok:true,json:async()=>({docs:[
    {title:'Other Series',key:'/works/OL2W'},
    {title:'Lantern Archive',key:'/works/OL1W'}]})};
  if(String(url).endsWith('/works/OL1W.json'))return {ok:true,json:async()=>({description:{value:'The archive sits on an island.'}})};
  throw Error('unexpected '+url);
}};
context.wikiApi=async()=>({query:{pages:[{title:'Lantern Archive',extract:'The keeper lives by the sea.'}]}});
vm.createContext(context);
vm.runInContext(section+'\nthis.lookup=findSimpleSource;',context);
const result=await context.lookup('Lantern Archive',new AbortController().signal);
assert.deepEqual(Array.from(result.sources,s=>s.provider),['Wikipedia','AniList','Open Library']);
assert.equal(result.sources[0].text,'The keeper lives by the sea.');
assert.ok(!JSON.stringify(result).includes('Other Series'));
assert.equal(requests.filter(url=>url.endsWith('.json')).length,1);
console.log('simple research: 4 checks passed');
