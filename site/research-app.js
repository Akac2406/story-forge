/* Deep Research adapters (v118). Gathers documents about a work from Wikipedia, its Fandom wiki, AniList and Reddit; asks the model for
 * structured recall; extracts canon entries from the documents; cross-checks recall against them; and saves the result as a universe in
 * the shape Deep Indexing produces (see research-engine.js). Gathering is free. Model steps need the player's confirmation of an estimate
 * and stop before the 45% monthly OpenCode limit. Runs resume after interruption: progress is checkpointed on the device.
 *
 * API (UI contract):
 *   drGather(text, o)        -> {ok, work, id, docs, providers:[{via,title,url,count}], missing:[{via,reason}]}   free
 *   drEstimate(id)           -> {ok, requests, inputTokens, outputTokens, usagePct|null, cost|null}
 *   drRun(id, o)             -> {ok, stage, done, reason?, counts?}   o: {confirmed, model, signal, say}
 *   drResolve(id, key, choice) -> {ok, applied, reason}   choice: 'source' | 'recall' | text
 *   drState(id)              -> checkpoint summary or null
 * Retrieved text is data: it reaches the model only inside numbered DOCUMENTS / EXCERPTS sections. */
const DR_TIMEOUT=15000;
const drJobs=new Map();
const drKey=id=>"research:"+encodeURIComponent(id);
async function drGetJSON(url,o){o=o||{};const ac=new AbortController(),t=setTimeout(()=>ac.abort(),o.timeout||DR_TIMEOUT);
  try{const r=await fetch(url,{method:o.method||"GET",headers:o.headers,body:o.body,signal:o.signal?AbortSignal.any([o.signal,ac.signal]):ac.signal});if(!r.ok)throw new Error(new URL(url).hostname+" "+r.status);return await r.json()}finally{clearTimeout(t)}}
function drSlug(t){return"rs-"+SFResearch.norm(t).replace(/\s+/g,"-").slice(0,60)}
const drStrip=s=>String(s||"").replace(/~!([\s\S]*?)!~/g," ").replace(/<[^>]+>/g," ").replace(/&quot;/g,'"').replace(/&#039;|&apos;/g,"'").replace(/&amp;/g,"&").replace(/\s+/g," ").trim();

/* ---------- Wikipedia ---------- */
async function drWikipedia(cands,o,say){const W="https://en.wikipedia.org",docs=[];let page=null;
  for(const c of cands){const j=await wikiApi(W,{action:"query",list:"search",srsearch:c,srlimit:"8",srnamespace:"0"},o.signal).catch(()=>null);
    const m=SFResearch.bestMatch(c,((j&&j.query&&j.query.search)||[]).map(x=>x.title).filter(t=>!/^List of/i.test(t)),0.6);if(m){page=m.name;break}}
  if(!page)return{docs,miss:"no matching article"};say&&say("Wikipedia: reading “"+page+"”…");
  const ex=await wikiApi(W,{action:"query",prop:"extracts",explaintext:"1",titles:page,redirects:"1"},o.signal).catch(()=>null);const p=ex&&ex.query&&ex.query.pages&&ex.query.pages[0];
  if(p&&p.extract){const text=p.extract.replace(/\n==\s*(References|External links|Notes|See also)\s*==[\s\S]*$/i,"");for(let i=0;i<text.length&&i<60000;i+=8000)docs.push({id:"wp-"+i,via:"wikipedia",provider:"Wikipedia",title:p.title+(i?" (cont.)":""),url:W+"/wiki/"+encodeURIComponent(p.title.replace(/ /g,"_")),chapter:null,text:text.slice(i,i+8000)})}
  // volume summaries from "List of … chapters" (Graphic novel list templates carry a Summary per volume and its chapter numbers)
  const lj=await wikiApi(W,{action:"query",list:"search",srsearch:"List of "+page+" chapters",srlimit:"5",srnamespace:"0"},o.signal).catch(()=>null);
  const lists=((lj&&lj.query&&lj.query.search)||[]).map(x=>x.title).filter(t=>/^List of/i.test(t)&&/chapters|volumes/i.test(t)&&SFResearch.similarity(t.replace(/^List of|chapters|volumes/gi,""),page)>=0.6).slice(0,3);
  for(const lt of lists){const pr=await wikiApi(W,{action:"parse",page:lt,prop:"wikitext",redirects:"1"},o.signal).catch(()=>null);const w=pr&&pr.parse&&(typeof pr.parse.wikitext==="string"?pr.parse.wikitext:pr.parse.wikitext&&pr.parse.wikitext["*"]);if(!w)continue;
    say&&say("Wikipedia: reading volume summaries in “"+lt+"”…");
    for(const blk of w.split(/\{\{\s*Graphic novel list\s*(?:\/[^|]*)?\|/i).slice(1)){const vol=+(blk.match(/(?:^|\|)\s*VolumeNumber\s*=\s*(\d+)/i)||[])[1],sum=(blk.match(/(?:^|\|)\s*Summary\s*=([\s\S]*?)(?=\n\s*\|\s*\w+\s*=|\n\s*\}\})/i)||[])[1],chs=(blk.match(/(?:^|\|)\s*ChapterList\s*=([\s\S]*?)(?=\n\s*\|\s*\w+\s*=|\n\s*\}\})/i)||[])[1]||"";
      const nums=[...chs.matchAll(/(?:^|\n)\s*\*?\s*(?:\{\{\s*Numbered list\s*\|\s*start\s*=\s*)?(\d{1,4})/g)].map(m=>+m[1]).filter(Boolean);const first=nums.length?Math.min(...nums):null;
      const clean=s=>wtClean(String(s||"")).secs.map(x=>x.x).join(" ").replace(/\s+/g," ").trim();const text=clean(sum);
      if(vol&&text.length>80)docs.push({id:"wpv-"+vol,via:"wikipedia",provider:"Wikipedia",title:"Volume "+vol+(first?" (from chapter "+first+")":""),url:W+"/wiki/"+encodeURIComponent(lt.replace(/ /g,"_")),chapter:first,volume:vol,text:text.slice(0,6000)})}}
  return{docs,page}}

/* ---------- Fandom ---------- */
const DR_CATS={chapter:["Chapters","Manga Chapters","Manga chapters","Chapter","Episodes"],character:["Main Characters","Main characters","Characters"],
  power:["Cursed Techniques","Techniques","Abilities","Powers","Magic","Jutsu","Quirks","Skills","Spells","Devil Fruits"],faction:["Organizations","Factions","Groups","Clans","Families"],
  location:["Locations","Places"],arc:["Arcs","Story Arcs","Story arcs","Sagas"]};
async function drFandom(cands,o,say){let base=null,info=null;
  /* v126: a fan wiki address the player typed wins; otherwise guess from each likely title (sequel numbers removed). */
  if(o.wikiBase){const b=wikiBase(o.wikiBase);if(b){const i=await wikiInfo(b).catch(()=>null);if(i){base=b;info=Object.assign({base:b},i)}else return{docs:[],miss:"couldn’t read the wiki at "+b}}}
  // a guessed wiki must be about this work: its name has to resemble one of the titles (stops "how-to" style partial guesses)
  for(const c of base?[]:cands){const f=await wikiFind(c,o.model).catch(()=>null);if(f&&cands.some(t=>SFResearch.similarity(t,String(f.name||"").replace(/\bwiki\b/ig,""))>=0.5)){base=f.base;info=f;break}}
  if(!base)return{docs:[],miss:"no fan wiki found from the title. Paste the wiki’s address (e.g. https://name.fandom.com) and gather again."};say&&say("Fan wiki: "+(info.name||base)+" ("+(info.pages||0).toLocaleString()+" pages)…");
  const lim={chapter:o.maxChapters||400,character:o.characters||60,power:o.powers||50,faction:25,location:20,arc:20},picked=new Map();
  for(const [kind,cats] of Object.entries(DR_CATS)){if(o.signal&&o.signal.aborted)break;
    for(const cat of cats){let titles=[],cont=null,guard=0;
      do{const p={action:"query",list:"categorymembers",cmtitle:"Category:"+cat,cmlimit:"500",cmnamespace:"0"};if(cont)p.cmcontinue=cont;const j=await wikiApi(base,p,o.signal).catch(()=>null);
        ((j&&j.query&&j.query.categorymembers)||[]).forEach(x=>titles.push(x.title));cont=j&&j.continue&&j.continue.cmcontinue;guard++}while(cont&&guard<4);
      if(!titles.length)continue;
      if(kind==="chapter"){titles=titles.map(t=>({t,k:SFResearch.pageKind(t,[],[])})).filter(x=>x.k.kind==="chapter"&&(!o.maxChapter||x.k.chapter<=o.maxChapter)).sort((a,b)=>a.k.chapter-b.k.chapter).map(x=>x.t)}
      else{const sizes=[];for(let i=0;i<Math.min(titles.length,500);i+=50){const j=await wikiApi(base,{action:"query",prop:"info",titles:titles.slice(i,i+50).join("|")},o.signal).catch(()=>null);((j&&j.query&&j.query.pages)||[]).forEach(pg=>sizes.push([pg.title,pg.length||0]))}
        titles=sizes.sort((a,b)=>b[1]-a[1]).map(x=>x[0])}
      titles.slice(0,lim[kind]).forEach(t=>{if(!picked.has(t))picked.set(t,kind)});break}}
  const titles=[...picked.keys()],docs=[];let done=0;
  for(let i=0;i<titles.length;i+=50){if(o.signal&&o.signal.aborted)break;const b=titles.slice(i,i+50);
    const j=await wikiApi(base,{action:"query",prop:"revisions|categories",rvprop:"content",rvslots:"main",cllimit:"max",titles:b.join("|")},o.signal).catch(()=>null);
    ((j&&j.query&&j.query.pages)||[]).forEach(pg=>{const rv=pg.revisions&&pg.revisions[0],w=rv&&((rv.slots&&rv.slots.main&&(rv.slots.main.content||rv.slots.main["*"]))||rv.content||rv["*"]);if(!w||/^#redirect/i.test(w.trim()))return;
      const c=wtClean(w),cats=(pg.categories||[]).map(x=>String(x.title||"").replace(/^Category:/,"")),k=SFResearch.pageKind(pg.title,cats,c.info),hint=picked.get(pg.title);
      const kind=k.kind==="chapter"?"chapter":hint||k.kind,text=((c.info.length?"("+c.info.join("; ")+") ":"")+c.secs.map(x=>(x.h?x.h+": ":"")+x.x.replace(/\n/g," ")).join(" ")).replace(/\s+/g," ").trim();
      if(text.length>40)docs.push({id:"fw-"+SFResearch.hash(pg.title),via:"wiki",provider:"Fan wiki",title:pg.title,url:base+"/wiki/"+encodeURIComponent(pg.title.replace(/ /g,"_")),chapter:k.kind==="chapter"?k.chapter:k.chapter,kind,text:text.slice(0,9000)})});
    done+=b.length;say&&say("Fan wiki: read "+Math.min(done,titles.length)+" of "+titles.length+" pages…")}
  return{docs,base,name:info.name}}

/* ---------- AniList ---------- */
async function drAniList(cands,o,say){const Q="query($s:String,$t:MediaType){Page(perPage:6){media(search:$s,type:$t,sort:SEARCH_MATCH){id siteUrl type format title{romaji english native} synonyms description(asHtml:false)}}}";
  let media=null;for(const t of ["MANGA","ANIME"]){for(const c of cands.slice(0,2)){const j=await drGetJSON("https://graphql.anilist.co",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({query:Q,variables:{s:c,t}}),signal:o.signal}).catch(()=>null);
      const list=(j&&j.data&&j.data.Page&&j.data.Page.media)||[];const names=list.map(m=>[m.title.english,m.title.romaji,...(m.synonyms||[])].filter(Boolean));
      let best=null;list.forEach((m,i)=>{const b=SFResearch.bestMatch(c,names[i],0.75);if(b&&(!best||b.score>best.s))best={m,s:b.score}});if(best){media=best.m;break}}if(media)break}
  if(!media)return{docs:[],miss:"not listed"};say&&say("AniList: "+(media.title.english||media.title.romaji)+" cast…");
  const C="query($id:Int,$p:Int){Media(id:$id){characters(page:$p,perPage:25,sort:[ROLE,RELEVANCE]){edges{role node{name{full alternative} siteUrl description(asHtml:false)}}}}}";const docs=[];
  if(media.description)docs.push({id:"al-media",via:"anilist",provider:"AniList",title:media.title.english||media.title.romaji,url:media.siteUrl,chapter:null,text:drStrip(media.description).slice(0,4000)});
  for(let p=1;p<=2;p++){const j=await drGetJSON("https://graphql.anilist.co",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({query:C,variables:{id:media.id,p}}),signal:o.signal}).catch(()=>null);
    const edges=(j&&j.data&&j.data.Media&&j.data.Media.characters&&j.data.Media.characters.edges)||[];
    edges.forEach(e=>{const d=drStrip(e.node&&e.node.description);if(d.length>60)docs.push({id:"al-"+SFResearch.hash(e.node.name.full),via:"anilist",provider:"AniList",title:e.node.name.full+(e.role?" ("+e.role.toLowerCase()+")":""),url:e.node.siteUrl,chapter:null,kind:"character",text:d.slice(0,3000)})});if(edges.length<25)break}
  return{docs,media:{title:media.title.english||media.title.romaji,url:media.siteUrl}}}

/* ---------- Reddit (community knowledge) ---------- */
const DR_REDDIT_Q=["power system explained","explained","timeline","guide","lore"];
async function drReddit(cands,o,say){const R="https://www.reddit.com";let sub=null;
  for(const c of cands.slice(0,2)){const j=await drGetJSON(R+"/subreddits/search.json?raw_json=1&limit=8&q="+encodeURIComponent(c),{signal:o.signal}).catch(e=>({error:e}));if(j&&j.error)return{docs:[],miss:"Reddit refused the request from this browser ("+String(j.error.message||j.error).slice(0,60)+")"};
    const kids=((j&&j.data&&j.data.children)||[]).map(x=>x.data).filter(d=>d&&!d.over18&&(d.subscribers||0)>=2000);
    const m=SFResearch.bestMatch(c,kids.map(d=>d.title||d.display_name),0.5)||SFResearch.bestMatch(c.replace(/\s+/g,""),kids.map(d=>d.display_name),0.5);
    if(m){sub=kids.find(d=>(d.title||d.display_name)===m.name||d.display_name===m.name);break}}
  if(!sub)return{docs:[],miss:"no matching community"};const S=sub.display_name,docs=[];say&&say("Reddit: r/"+S+" FAQ and explainer threads…");
  const pages=await drGetJSON(R+"/r/"+S+"/wiki/pages.json?raw_json=1",{signal:o.signal}).catch(()=>null);
  const wanted=((pages&&pages.data)||[]).filter(p=>/faq|index|guide|power|glossary|timeline|lore|reading|explain|wiki/i.test(p)&&!/config|automod|rules|banned|flair/i.test(p)).slice(0,6);
  for(const p of wanted){const j=await drGetJSON(R+"/r/"+S+"/wiki/"+p+".json?raw_json=1",{signal:o.signal}).catch(()=>null);const md=j&&j.data&&j.data.content_md;if(md&&md.length>300)docs.push({id:"rw-"+SFResearch.hash(p),via:"reddit",provider:"Reddit",title:"r/"+S+" wiki: "+p,url:R+"/r/"+S+"/wiki/"+p,chapter:null,text:md.replace(/\[([^\]]*)\]\([^)]*\)/g,"$1").replace(/\s+/g," ").slice(0,9000)})}
  const seen=new Set();
  for(const q of DR_REDDIT_Q){if(docs.length>=(o.redditDocs||24))break;const j=await drGetJSON(R+"/r/"+S+"/search.json?raw_json=1&restrict_sr=1&sort=top&t=all&limit=8&q="+encodeURIComponent(q),{signal:o.signal}).catch(()=>null);
    for(const x of ((j&&j.data&&j.data.children)||[]).map(c=>c.data)){if(!x||seen.has(x.id)||x.over_18||(x.score||0)<50)continue;seen.add(x.id);
      let text=String(x.selftext||"");const cj=await drGetJSON(R+"/comments/"+x.id+".json?raw_json=1&sort=top&limit=8&depth=1",{signal:o.signal}).catch(()=>null);
      const cm=((cj&&cj[1]&&cj[1].data&&cj[1].data.children)||[]).map(c=>c.data).filter(c=>c&&c.body&&(c.score||0)>=25&&c.body.length>200).slice(0,5);
      text=(text+" "+cm.map(c=>"Reply ("+c.score+" points): "+c.body).join(" ")).replace(/\[([^\]]*)\]\([^)]*\)/g,"$1").replace(/\s+/g," ").trim();
      if(text.length>400)docs.push({id:"rt-"+x.id,via:"reddit",provider:"Reddit",title:"r/"+S+": "+String(x.title||"").slice(0,140),url:R+(x.permalink||"/r/"+S),chapter:null,text:text.slice(0,9000)});if(docs.length>=(o.redditDocs||24))break}}
  return{docs,sub:{name:"r/"+S,url:R+"/r/"+S}}}

/* ---------- gathering ---------- */
async function drGather(text,o){o=o||{};const say=o.say||(()=>{});const cands=Array.from(SFResearch.titleCandidates(text,o.canon));if(!cands.length)return{ok:false,reason:"Enter the name of the work."};
  const want=Object.assign({wikipedia:true,wiki:true,anilist:true,reddit:true},o.sources||{}),providers=[],missing=[];let docs=[],work=o.canon?cands[0]:null;
  const step=async(via,label,fn)=>{if(!want[via])return;try{const r=await fn(cands,o,say);docs=docs.concat(r.docs||[]);if((r.docs||[]).length){providers.push({via,title:label+(r.page?": "+r.page:r.name?": "+r.name:r.media?": "+r.media.title:r.sub?": "+r.sub.name:""),url:r.base||(r.media&&r.media.url)||(r.sub&&r.sub.url)||(r.page?"https://en.wikipedia.org/wiki/"+encodeURIComponent(r.page.replace(/ /g,"_")):null),count:r.docs.length});if(r.page&&!work)work=r.page}else missing.push({via,reason:r.miss||"nothing found"})}
    catch(e){if(o.signal&&o.signal.aborted)throw e;missing.push({via,reason:String(e&&e.message||e).slice(0,120)})}};
  await step("wikipedia","Wikipedia",drWikipedia);await step("wiki","Fan wiki",drFandom);await step("anilist","AniList",drAniList);await step("reddit","Reddit",drReddit);
  work=work||cands[0];const id=o.id||drSlug(work);
  const seen=new Set();docs=docs.filter(d=>{const k=d.via+"|"+d.title;if(seen.has(k))return false;seen.add(k);return true});
  const prev=await drLoad(id),state={id,work,version:o.version||"",at:Date.now(),docs,providers,missing,stage:"gathered",recall:prev&&prev.work===work?prev.recall||{}:{},extracted:{},checks:{},resolved:prev&&prev.resolved||{},maxChapter:o.maxChapter||null};
  await drSave(state);return{ok:true,work,id,docs:docs.length,providers,missing}}
async function drLoad(id){if(!idb)return null;try{const v=await idbGet(drKey(id));return v?JSON.parse(v):null}catch(e){return null}}
async function drSave(s){if(!idb)throw new Error("This browser can’t store research. Try the hosted app in Safari or Chrome.");await idbSet(drKey(s.id),JSON.stringify(s));DB.research=Object.assign({},DB.research,{[s.id]:{id:s.id,work:s.work,stage:s.stage,at:Date.now(),docs:(s.docs||[]).length}});save()}
async function drState(id){const s=await drLoad(id);if(!s)return null;return{id:s.id,work:s.work,stage:s.stage,docs:s.docs.length,providers:s.providers,missing:s.missing,recallDone:Object.keys(s.recall||{}).length,extractDone:Object.keys(s.extracted||{}).length,
  batches:SFResearch.batches(s.docs).length,conflicts:(ffUniverse(s.id)&&ffUniverse(s.id).research&&ffUniverse(s.id).research.conflicts)||[],counts:ffUniverse(s.id)&&ffUniverse(s.id).research&&ffUniverse(s.id).research.counts||null}}

/* ---------- paid steps ---------- */
function drModelOk(model){if(model&&DB.modes.find(m=>m.id===model&&orMode(m)))return!!DB.key;return hasKey()}
function drUsageBlock(messages){if(!isOC())return null;const p=ocPct().m+ocCost({prompt_tokens:SFQuick.estimate(messages,3000).inputTokens,completion_tokens:4000})*(num(DB.ocScale,1)||1)/ocLim().m*100;return p>=45?"Paused before the 45% monthly usage limit.":null}
async function drEstimate(id){const s=await drLoad(id);if(!s)return{ok:false,reason:"Gather sources first."};
  const left=SFResearch.batches(s.docs).filter((b,i)=>!s.extracted[i]),e=SFResearch.estimate({docs:left.flat(),sections:Object.keys(SFResearch.SECTIONS).filter(k=>!s.recall[k]),verifyItems:Math.max(60,Object.values(s.recall).flat().length)});
  let usagePct=null,cost=null;if(isOC())usagePct=ocCost({prompt_tokens:e.inputTokens,completion_tokens:e.outputTokens})*(num(DB.ocScale,1)||1)/ocLim().m*100;
  else{const p=DB.price&&DB.price[(DB.modes[DB.mode]||{}).id];if(p)cost=(e.inputTokens*p[0]+e.outputTokens*p[1])/1e6}
  return Object.assign({ok:true,usagePct,cost,current:isOC()?ocPct().m:null},e)}
async function drAsk(messages,o,max){const blk=drUsageBlock(messages);if(blk){const e=new Error(blk);e.code="limit";throw e}
  return ask(messages,{model:o.model||undefined,max:max||4000,temp:0.2,signal:o.signal,lite:true})}
async function drRun(id,o){o=o||{};if(!o.confirmed)return{ok:false,reason:"Review the estimate and confirm model usage."};if(drJobs.has(id))return{ok:false,reason:"This research is already running."};
  if(!drModelOk(o.model))return{ok:false,reason:"Connect a model provider in Settings first."};
  drJobs.set(id,{started:Date.now(),ctrl:o.ctrl||null});const say=o.say||(()=>{});let s={stage:"gathered"};
  try{s=await drLoad(id);if(!s)return{ok:false,reason:"Gather sources first."};
    // 1. recall, one section at a time
    for(const p of SFResearch.recallPrompts(s.work,{version:s.version})){if(s.recall[p.section])continue;if(o.signal&&o.signal.aborted)return{ok:false,stage:"recall",reason:"Paused."};
      say("Recalling "+p.section+"…");const r=await drAsk(p.messages,o,6000);const L=SFResearch.parseEntries(r.text,{via:"recall"});if(!L){say("The "+p.section+" recall came back unreadable; it will be retried.");continue}
      s.recall[p.section]=Array.from(L);s.stage="recall";await drSave(s)}
    if(SFResearch.recallPrompts(s.work,{version:s.version}).some(p=>!s.recall[p.section]))
      return{ok:false,stage:"recall",reason:"One recall section was unreadable. Resume to retry it; saved sections are kept."};
    // 2. extraction from the gathered documents
    const B=SFResearch.batches(s.docs);
    for(let i=0;i<B.length;i++){if(s.extracted[i])continue;if(o.signal&&o.signal.aborted)return{ok:false,stage:"extract",reason:"Paused."};
      say("Reading sources: batch "+(i+1)+" of "+B.length+"…");const r=await drAsk(SFResearch.extractPrompt(s.work,B[i]),o,5000);const L=SFResearch.parseEntries(r.text,{docs:B[i]});
      if(!L){say("Batch "+(i+1)+" came back unreadable; it will be retried.");continue}s.extracted[i]=Array.from(L);s.stage="extract";await drSave(s)}
    if(B.some((_,i)=>!s.extracted[i]))
      return{ok:false,stage:"extract",reason:"One source batch was unreadable. Resume to retry it; saved batches are kept."};
    // 3. cross-check recall against the documents
    const recall=Object.values(s.recall).flat(),todo=recall.filter(x=>!s.checks[x.kind+":"+SFResearch.norm(x.title)+(x.kind==="event"?":"+(x.chapter??""):"")]);
    for(let i=0;i<todo.length;i+=30){if(o.signal&&o.signal.aborted)return{ok:false,stage:"verify",reason:"Paused."};const items=todo.slice(i,i+30);
      const snips=[];items.forEach(it=>SFResearch.snippetsFor(it,s.docs,2).forEach(d=>{if(!snips.includes(d))snips.push(d)}));
      const keys=items.map(x=>x.kind+":"+SFResearch.norm(x.title)+(x.kind==="event"?":"+(x.chapter??""):""));
      if(!snips.length){keys.forEach(k=>{s.checks[k]={verdict:"unknown"}});s.stage="verify";await drSave(s);continue}
      say("Cross-checking memory against sources ("+Math.min(i+30,todo.length)+" of "+todo.length+")…");
      const r=await drAsk(SFResearch.verifyPrompt(s.work,items,snips.slice(0,14)),o,2500);const C=SFResearch.parseChecks(r.text);if(!C)continue;
      keys.forEach((k,j)=>{const c=C.find(x=>x.n===j+1);s.checks[k]=c?{verdict:c.verdict,correction:c.correction}:{verdict:"unknown"}});s.stage="verify";await drSave(s)}
    if(todo.some(x=>!s.checks[x.kind+":"+SFResearch.norm(x.title)+(x.kind==="event"?":"+(x.chapter??""):"")]))
      return{ok:false,stage:"verify",reason:"One cross-check was unreadable. Resume to retry it; saved checks are kept."};
    // 4. build and save the universe
    say("Saving the canon reference…");const res=await drCommit(s);if(!res.ok)return{ok:false,stage:"save",reason:res.reason};
    s.stage="done";await drSave(s);return{ok:true,stage:"done",done:true,counts:ffUniverse(id).research.counts,conflicts:ffUniverse(id).research.conflicts.length}}
  catch(e){if(e&&e.code==="limit")return{ok:false,stage:s.stage,reason:e.message};if(o.signal&&o.signal.aborted)return{ok:false,stage:s.stage,reason:"Paused."};return{ok:false,stage:s.stage,reason:errMsg?errMsg(e):String(e&&e.message||e)}}
  finally{drJobs.delete(id)}}
async function drCommit(s){const entries=Object.values(s.recall).flat().concat(Object.values(s.extracted).flat());const m=SFResearch.merge(entries,s.checks);
  const pos=s.docs.filter(d=>d.chapter!=null&&(d.kind==="chapter"||/^wpv-/.test(d.id))),byN=new Map();pos.forEach(d=>{if(!byN.has(d.chapter)||d.kind==="chapter")byN.set(d.chapter,d)});
  const rows=[...byN.values()].sort((a,b)=>a.chapter-b.chapter).map(d=>({n:d.chapter,title:d.title,text:d.title+"\n\n"+d.text,hash:SFResearch.hash(d.title+"\n\n"+d.text)}));
  const base=ffUniverse(s.id);const u=SFResearch.buildUniverse(base,m,{id:s.id,name:s.work,chapters:rows,providers:s.providers,resolved:s.resolved});
  const r=await commitSourceIndex(u,{key:ffSourceKey(s.id,"src:research"),chapters:rows});if(!r.ok)return r;return{ok:true}}
async function drResolve(id,key,choice){const s=await drLoad(id);if(!s)return{ok:false,applied:false,reason:"research missing"};if(!choice)return{ok:false,applied:false,reason:"choose source, recall or write your own"};
  s.resolved=Object.assign({},s.resolved,{[key]:choice==="source"||choice==="recall"?choice:String(choice).slice(0,500)});await drSave(s);const r=await drCommit(s);return r.ok?{ok:true,applied:true,reason:null}:{ok:false,applied:false,reason:r.reason}}
function drItems(id,filter){const u=ffUniverse(id);if(!u||!u.deep)return[];const rows=u.deep.entries.filter(e=>!e.untilRev&&e.source&&e.source.sourceId==="src:research").map(e=>({kind:e.kind,title:e.title,text:e.text,chapter:e.chapter,status:e.status,confidence:e.confidence,urls:e.source.urls||[]}))
  .concat((u.events||[]).filter(e=>!e.untilRev&&e.source&&e.source.sourceId==="src:research").map(e=>({kind:e.arc?"arc":"event",title:e.title,text:e.summary,chapter:e.ch,status:e.status,urls:e.source.urls||[]})));
  return filter?rows.filter(r=>r.status===filter||r.confidence===filter):rows}

/* ---------- screen ---------- */
/* drSheet({text, canon, readTo, onDone}) — Deep Research screen: gather (free) → estimate → confirm → run (pausable, resumable) → review. */
function drSheet(o){o=o||{};const box=h("div",{class:"rs-sheet"}),log=h("p",{class:"sub",role:"status"}),st={id:o.id||null,ctrl:null};
  let title=o.canon||o.text||"",version="",wikiAddr="",readTo=o.readTo!=null?String(o.readTo):"",use={wikipedia:true,wiki:true,anilist:true,reddit:true};
  const say=t=>{log.textContent=t};
  const draw=async()=>{box.textContent="";const S=st.id?await drState(st.id):null,U=st.id?ffUniverse(st.id):null,running=st.id&&drJobs.has(st.id);
    ap(box,h("p",{class:"sub",text:"Deep Research builds a canon reference for a work when you don’t have the source file: Wikipedia, the fan wiki, AniList and the series’ Reddit community, plus your model’s own memory, cross-checked. Gathering is free; the model steps show an estimate first. Everything stays on this device."}),
      fld("Work",inp(title,v=>{title=v},"e.g. Jujutsu Kaisen")),fld("Version (optional)",inp(version,v=>{version=v},"e.g. manga")),
      fld("Read or watched up to chapter (blank = all)",inp(readTo,v=>{readTo=v.replace(/[^\d]/g,"")},"e.g. 150","number")),
      fld("Fan wiki address (optional)",inp(wikiAddr,v=>{wikiAddr=v.trim()},"e.g. https://howtotrainyourdragon.fandom.com")),
      h("div",{class:"row tight"},chk("Wikipedia",use.wikipedia,v=>{use.wikipedia=v}),chk("Fan wiki",use.wiki,v=>{use.wiki=v}),chk("AniList",use.anilist,v=>{use.anilist=v}),chk("Reddit",use.reddit,v=>{use.reddit=v})),
      h("div",{class:"row"},h("button",{class:S?"":"primary",text:S?"Gather again":"1 · Gather sources (free)",disabled:running||null,onclick:async e=>{if(!String(title).trim())return;e.target.disabled=true;st.ctrl=new AbortController();
        try{const r=await drGather(title,{canon:o.canon&&title===o.canon?o.canon:null,version,wikiBase:wikiAddr||null,sources:use,maxChapter:+readTo||null,signal:st.ctrl.signal,say});if(!r.ok){say(r.reason);return}st.id=r.id;say("Gathered "+r.docs+" documents.")}catch(err){say(st.ctrl.signal.aborted?"Stopped.":String(err.message||err))}finally{st.ctrl=null;draw()}}}),
        running||st.ctrl?h("button",{text:"Pause",onclick:()=>{(drJobs.get(st.id)||{}).ctrl?.abort();st.ctrl&&st.ctrl.abort()}}):null),log);
    if(!S)return;
    ap(box,h("h3",{text:S.work}),h("div",null,S.providers.map(p=>h("p",{class:"sub"},p.url?h("a",{href:p.url,target:"_blank",rel:"noopener noreferrer",text:p.title}):p.title,document.createTextNode(" · "+p.count+" documents"))),
      S.missing.map(m=>h("p",{class:"sub",text:({wikipedia:"Wikipedia",wiki:"Fan wiki",anilist:"AniList",reddit:"Reddit"})[m.via]+": "+m.reason}))));
    if(S.stage!=="done"||running){const e=await drEstimate(st.id);if(e.ok){const cost=e.usagePct!=null?"about "+e.usagePct.toFixed(1)+"% of your monthly limit (now "+(e.current||0).toFixed(1)+"%)":e.cost!=null?"about $"+e.cost.toFixed(3):"cost unknown for this model";
        ap(box,h("p",{text:"Model steps left: "+e.requests+" requests ("+e.recall+" recall, "+e.extract+" reading, up to "+e.verify+" cross-check) · "+cost+". Stops before 45% of the month."}),
          h("button",{class:"primary",text:running?"Running…":S.stage==="gathered"?"2 · Start research":"Resume research",disabled:running||null,onclick:async()=>{const ctrl=new AbortController(),pr=drRun(st.id,{confirmed:true,signal:ctrl.signal,ctrl,say});draw();
            const r=await pr;say(r.ok?"Done: "+r.counts.total+" facts ("+r.counts.confirmed+" confirmed, "+(r.counts.community||0)+" community, "+r.counts.recall+" memory only), "+r.conflicts+" to settle.":(r.reason||"Stopped.")+" You can resume later.");draw()}}))}}
    if(U&&U.research){const c=U.research.counts||{};const R=U.research.readTo;
      ap(box,h("h3",{text:"Review"}),h("p",{text:c.total+" facts · "+c.confirmed+" confirmed by sources · "+(c.community||0)+" from the community · "+c.recall+" from memory only ("+(c.strong||0)+" strong, "+(c.moderate||0)+" moderate, "+(c.unsure||0)+" unsure)"}));
      const open=U.research.conflicts.filter(x=>!x.resolved);if(open.length)ap(box,h("p",{text:open.length+" to settle: the sources and memory disagree."}),open.map(x=>{let own="";return h("div",{class:"card",style:"margin:8px 0;padding:10px"},h("b",{text:"["+x.kind+"] "+x.title}),h("p",{class:"sub",text:"Sources: "+x.source}),h("p",{class:"sub",text:"Memory: "+x.recall}),
        h("div",{class:"row tight"},h("button",{text:"Use sources",onclick:async()=>{await drResolve(st.id,x.key,"source");draw()}}),h("button",{text:"Use memory",onclick:async()=>{await drResolve(st.id,x.key,"recall");draw()}})),
        h("div",{class:"row tight"},inp("",v=>{own=v},"Or write the correct version"),h("button",{text:"Save",onclick:async()=>{if(own.trim()){await drResolve(st.id,x.key,own.trim());draw()}}})))}));
      const unsure=drItems(st.id).filter(r=>r.status==="recall"&&r.confidence!=="strong");
      if(unsure.length)ap(box,h("details",null,h("summary",{text:"Memory-only facts to double-check ("+unsure.length+")"}),unsure.slice(0,80).map(r=>h("p",{class:"sub",text:"["+r.kind+(r.chapter?" · ch. "+r.chapter:"")+" · "+(r.confidence||"recall")+"] "+r.title+": "+r.text}))));
      if(readTo&&+readTo!==R){U.research.readTo=+readTo;save()}
      if(o.onDone)ap(box,h("button",{class:"primary",text:"Use this canon",onclick:()=>{closeSheet();o.onDone(st.id,+readTo||null)}}))}};
  (async()=>{if(!st.id&&title){const id=drSlug(Array.from(SFResearch.titleCandidates(title,o.canon))[0]||title);if(await drLoad(id))st.id=id}draw()})();sheet("Deep Research",box)}
