/* Story Package Studio (v128, Anna 2026-11-30: "create complete stories externally with ChatGPT or Claude, receive a downloadable story
 * package, and import it directly into Story Forge on my iPhone or PC without requiring an app update, GitHub commit or manual configuration").
 * Format and validation: package-engine.js (SFPack), docs/STORY-PACKAGE.md. The v127 catalog installer (bundle-app.js) uses this installer.
 *
 * pkPreview(fileOrBytes, o) -> {ok, reason, issues, warnings, counts, storage, install, sources, commit(o)}: nothing is saved until commit.
 *   Embedded sources are read on the device during the preview (EPUB, PDF, scripts, text) so their status is known before installing.
 * commit({history, play, say, signal}) / pkInstall(prep, o) -> {ok, applied, storyId, upgraded, sessions, reason}
 *   Atomic: the universe, every source's text, artwork, the package record and the app data are written in ONE IndexedDB transaction.
 *   If anything fails or the import is cancelled, nothing is kept and the in-memory state is rolled back.
 *   Duplicate-safe: the same package (id + revision + SHA-256) is not installed twice; a newer revision updates the universe and the
 *   story setup in place and keeps every playthrough (progress, notes, memories); an older revision is refused.
 *   No model request is ever made to install. AI analysis of embedded sources is optional and runs only after the player confirms the
 *   estimate (the existing Deep indexing panel).
 * pkExport(storyId, {history, art}) -> {ok, blob, name}: a .sfstory archive. Never includes API keys or account settings.
 * Gates: pkLocked(se) -> Set of locked gate keys for a playthrough; pkSync(se) records gates that opened (sticky, snapshotted). */
"use strict";
const PK_BUSY=new Set();
const pkArr=x=>Array.isArray(x)?x:[],pkStr=(x,n)=>String(x==null?"":x).trim().slice(0,n);
async function pkSha(u8){return[...new Uint8Array(await crypto.subtle.digest("SHA-256",u8))].map(b=>b.toString(16).padStart(2,"0")).join("")}
function pkBundleView(pkg){const v=Object.assign({},pkg,{format:"story-forge-bundle",version:1});delete v.sources;delete v.references;delete v.art;delete v.history;return v}
function pkB64(u8){let s="";for(let i=0;i<u8.length;i+=32768)s+=String.fromCharCode.apply(null,u8.subarray(i,i+32768));return btoa(s)}
const pkDataURL=(u8,mime)=>"data:"+mime+";base64,"+pkB64(u8);
function pkFmtBytes(n){n=Number(n)||0;return n>=1048576?(n/1048576).toFixed(n>=10485760?0:1)+" MB":n>=1024?Math.round(n/1024)+" KB":n+" bytes"}
/* Install state of a package id on this device: new | same | update | changed | older. */
function pkInstallState(pkg,sha){const cur=(DB.bundles||{})[pkg.id],st=cur&&getStory(cur.storyId);
  if(!cur||!st)return{state:"new"};
  if(pkg.revision<cur.revision)return{state:"older",current:cur.revision,storyId:cur.storyId};
  if(pkg.revision>cur.revision)return{state:"update",current:cur.revision,storyId:cur.storyId};
  return{state:cur.sha&&sha&&cur.sha!==sha?"changed":"same",current:cur.revision,storyId:cur.storyId}}
/* Read an embedded source into indexed chapters (on the device; free). */
async function pkReadSource(pkg,files,s,o){o=o||{};let parsed;
  if(s.chapters)parsed={input:s.chapters.map((c,i)=>({n:i+1,title:pkStr(c.title,120)||"Part "+(i+1),text:String(c.text||"")}))};
  else if(s.text!=null)parsed={input:String(s.text)};
  else{const f=SFPack.dataFile(pkg,files,s.file);if(!f)throw Error("missing from the package");
    const ext=(String(s.file).match(/\.([a-z0-9]+)$/i)||[])[1]||{"application/pdf":"pdf","application/epub+zip":"epub","application/json":"json"}[f.mime]||"txt";
    if(/^json$/i.test(ext)){let x;try{x=JSON.parse(new TextDecoder().decode(f.bytes))}catch(e){throw Error("its chapters file is not valid JSON")}
      const L=Array.isArray(x)?x:pkArr(x&&x.chapters);if(!L.length)throw Error("its chapters file has no chapters");parsed={input:L.map((c,i)=>({n:i+1,title:pkStr(c&&c.title,120)||"Part "+(i+1),text:String(c&&c.text||"")}))}}
    else parsed=await ffReadSource(new File([f.bytes],(s.id||"source")+"."+ext.toLowerCase(),{type:f.mime}),{signal:o.signal,kind:s.kind==="screenplay"?"screenplay":undefined,format:s.kind==="screenplay"?"screenplay":undefined})}
  const kind=parsed.kind||(s.kind==="screenplay"?"screenplay":"novel"),ix=SFFan.indexSource(parsed.input,{title:pkStr(s.title,200),kind});
  const chapters=ffIndexedChapters(ix);if(!chapters.length)throw Error("no readable text");
  return{ix,chapters,kind,chars:chapters.reduce((n,c)=>n+c.text.length,0)}}
async function pkStorage(){try{if(navigator.storage&&navigator.storage.estimate){const e=await navigator.storage.estimate();if(e&&e.quota)return{quota:e.quota,usage:e.usage||0,free:Math.max(0,e.quota-(e.usage||0))}}}catch(e){}return null}
/* pkPreview(input, o): input = File | {bytes, name} | {pkg, files}. o: {signal, onProgress(text)}. */
async function pkPreview(input,o){o=o||{};const say=o.onProgress||(()=>{});
  try{let opened,bytes=null,name="";
    if(input&&input.pkg)opened={ok:true,pkg:input.pkg,files:input.files||new Map(),container:input.container||"json"};
    else{name=input&&input.name||"";if(input&&input.size>420*1024*1024)return{ok:false,reason:"This package is larger than 400 MB. Split its sources into separate packages."};
      say("Reading the package…");bytes=input instanceof Uint8Array?input:typeof Blob!=="undefined"&&input instanceof Blob?new Uint8Array(await input.arrayBuffer()):input&&input.bytes&&typeof input.bytes!=="function"?new Uint8Array(input.bytes):new Uint8Array(await input.arrayBuffer());opened=await SFPack.open(bytes,name)}
    if(!opened.ok)return{ok:false,reason:opened.reason};
    const {pkg,files}=opened,v=SFPack.validate(pkg,files);
    const sha=input&&input.sha||(bytes?await pkSha(bytes):await pkSha(new TextEncoder().encode(JSON.stringify(pkg))));
    const counts=SFPack.counts(pkg,files),storage=await pkStorage(),install=v.ok?pkInstallState(pkg,sha):{state:"invalid"};
    const parsed=new Map(),sources=[];
    if(v.ok)for(const s of counts.sources){if(o.signal&&o.signal.aborted)return{ok:false,reason:"Cancelled."};say("Reading source “"+s.title+"”…");
      try{const r=await pkReadSource(pkg,files,pkArr(pkg.sources).find(x=>x.id===s.id),{signal:o.signal});parsed.set(s.id,r);sources.push(Object.assign({},s,{status:"ready",chapters:r.chapters.length,chars:r.chars}))}
      catch(e){if(o.signal&&o.signal.aborted)return{ok:false,reason:"Cancelled."};sources.push(Object.assign({},s,{status:"unreadable",reason:String(e&&e.message||e)}))}}
    const bad=sources.filter(s=>s.status!=="ready"),issues=v.issues.concat(bad.map(s=>"source “"+s.title+"” can’t be read: "+s.reason));
    const need=counts.bytes.total;if(storage&&storage.free<need*1.25)issues.push("Not enough storage on this device: needs about "+pkFmtBytes(need)+", "+pkFmtBytes(storage.free)+" free.");
    const warnings=v.warnings.slice();if(install.state==="older")issues.push("A newer revision ("+install.current+") of this story is already installed.");
    if(install.state==="new"&&DB.stories.some(x=>(x.title||"").toLowerCase()===String(pkg.title||"").toLowerCase()))warnings.push("You already have a story called “"+pkg.title+"”. This package is installed as a separate story.");
    const prep={pkg,files,sha,counts,parsed,container:opened.container};
    return{ok:!issues.length,reason:issues[0]||null,issues,warnings,counts,storage,install,sources,title:pkStr(pkg.title,200),id:pkg.id,revision:pkg.revision,container:opened.container,
      commit:c=>issues.length?Promise.resolve({ok:false,applied:false,reason:issues[0]}):pkInstall(prep,c)}}
  catch(e){return{ok:false,reason:String(e&&e.message||e)}}}
/* Playthroughs carried in a package (exported history). Whitelisted fields only; ids are remapped; never any credentials. */
const PK_PLAY_EXTRA=["canon","memRecall","pkOpen","pkStages","notes","sv","svBase","canonReviews","readTo"];
function pkPlaythroughs(list,storyId,uid){const ids=new Map(list.map(s=>[s.id,"pk"+Date.now().toString(36)+Math.random().toString(36).slice(2,8)])),now=Date.now();
  return list.slice(0,100).map(src=>{const se=portablePlaythrough(src);PK_PLAY_EXTRA.forEach(k=>{if(src[k]!=null)se[k]=JSON.parse(JSON.stringify(src[k]))});
    if(se.canon){se.canon.universe=uid;delete se.canon.rev}
    return Object.assign({temp:"",mems:[],note:"",stats:{},upto:0,len:"500",sugg:[],ending:null,ended:[]},se,{char:Object.assign({name:"",desc:"",trait:""},se.char),id:ids.get(src.id),parent:ids.get(src.parent),root:ids.get(src.root),storyId,updated:now,imported:true})})}
async function pkInstall(prep,o){o=o||{};const say=o.say||(()=>{}),{pkg,files}=prep,id=pkg.id;
  if(PK_BUSY.has(id))return{ok:false,applied:false,reason:"Already installing."};PK_BUSY.add(id);
  const before={stories:DB.stories,bundles:DB.bundles,sessions:DB.sessions};
  try{if(!idb||sourceStoreReadOnly)return{ok:false,applied:false,reason:"This browser can’t store stories right now. Reopen Story Forge and try again."};
    const v=SFPack.validate(pkg,files);if(!v.ok)return{ok:false,applied:false,reason:"The package has a problem: "+v.issues[0]};
    const ins=pkInstallState(pkg,prep.sha);if(ins.state==="older")return{ok:false,applied:false,reason:"A newer revision ("+ins.current+") of this story is already installed."};
    const cur=(DB.bundles||{})[id],uidU="bundle-"+id;
    if(ins.state==="same"&&!o.reinstall){const u=ffUniverse(cur.universeId);let whole=!!u;for(const s of(u&&u.sources||[]).filter(s=>(s.chapters||[]).length))if(!(await ffStoredSource(u.id,s.id)).length)whole=false;
      if(whole)return{ok:true,applied:false,reason:"installed",storyId:cur.storyId}}
    say("Preparing canon, characters and lore…");const prevU=ffUniverse(uidU);
    const r=SFBundle.build(pkBundleView(pkg),{previous:prevU,newCanon:SFFan.newCanon,validate:{package:true,maxBytes:SFPack.MAX_JSON}});if(!r.ok)throw Error("The package has a problem: "+r.reason);
    /* v131: apply each director value on its own, so one value the engine rejects can't discard the rest */
    if(r.story.blueprint&&r.story.blueprint.director&&window.SFDirector){let cur=SFDirector.defaults();const want=r.story.blueprint.director.settings||{};for(const [k,v] of Object.entries(want)){if(k==='focus'&&v&&typeof v==='object'){for(const [f,x] of Object.entries(v)){const t=SFDirector.set(cur,{focus:{[f]:x}});if(t.applied)cur=t.settings}}else{const t=SFDirector.set(cur,{[k]:v});if(t.applied)cur=t.settings}}r.story.blueprint.director.settings=cur}
    const u=r.universe,puts=[[ffSourceKey(uidU,"src:bible"),r.sources.bible]],keep=new Set([ffSourceKey(uidU,"src:timeline"),ffSourceKey(uidU,"src:bible")]);
    // embedded sources: indexed on this device, kept apart by origin (canon / secondary / original)
    for(const s of pkArr(pkg.sources)){if(o.signal&&o.signal.aborted)throw Error("Import cancelled. Nothing was changed.");say("Storing source “"+pkStr(s.title,80)+"”…");
      const got=prep.parsed&&prep.parsed.get(s.id)||await pkReadSource(pkg,files,s,{signal:o.signal}),sid="src:pkg:"+s.id,origin=SFPack.ORIGINS.includes(s.origin)?s.origin:"canon";
      const chapters=got.chapters,src={id:sid,title:pkStr(s.title,200),kind:got.kind,origin,role:origin==="canon"?"primary":origin,chapters:got.ix.source.chapters.map(c=>({n:c.n,title:c.title,hash:c.hash,rev:u.rev})),text:{stored:true,chapters:chapters.length,chars:got.chars,at:Date.now()},analyze:s.analyze==="offer"};
      if(s.unlock){src.gate="source:"+s.id;u.gates["source:"+s.id]={kind:"source",title:src.title,unlock:{at:s.unlock.at,events:pkArr(s.unlock.events).map(x=>"ev:"+uidU+":"+x),stages:pkArr(s.unlock.stages).map(String),stats:pkArr(s.unlock.stats)}}}
      u.sources.push(src);const key=ffSourceKey(uidU,sid);puts.push([key,chapters]);keep.add(key)}
    u.references=pkArr(pkg.references).map(x=>({url:String(x.url),title:pkStr(x.title,200)||String(x.url),origin:SFPack.ORIGINS.includes(x.origin)?x.origin:"canon",note:pkStr(x.note,300)||undefined}));
    const dels=[];if(prevU)for(const s of prevU.sources||[]){const k=ffSourceKey(uidU,s.id);if(!keep.has(k))dels.push(k)}
    // artwork: cover and character pictures (only characters that are not gated go on the story's cast; gated ones wait for their gate)
    const old=cur&&getStory(cur.storyId),A=pkg.art||{},art={};const pics=[];
    if(A.cover){say("Saving artwork…");const f=SFPack.dataFile(pkg,files,A.cover),file=new File([f.bytes],"cover",{type:f.mime});const key="img:"+uid();puts.push([key,await imgShrink(file,1200,.86)]);art.cover=key;art.coverT=await imgShrink(file,360,.8)}
    const cast0=[],locked={};for(const [cid,ref] of Object.entries(A.characters||{}).slice(0,11)){const c=pkArr(pkg.characters).find(x=>x.id===cid),f=SFPack.dataFile(pkg,files,ref),file=new File([f.bytes],cid,{type:f.mime}),key="img:"+uid(),th=await imgShrink(file,360,.8);
      puts.push([key,await imgShrink(file,1200,.86)]);pics.push(key);const card={n:pkStr(c.name,48),role:pkStr(c.role,120),looks:pkStr(c.appearance,300),img:key,th};if(c.unlock)locked["char:"+cid]=card;else cast0.push(card)}
    // the package as installed (without file bodies) so it can be exported again exactly
    const record=JSON.parse(JSON.stringify(pkg));delete record.history;record.art=A.cover||Object.keys(A.characters||{}).length?{stored:true}:undefined;record.sources=pkArr(pkg.sources).map(s=>({id:s.id,title:s.title,kind:s.kind,origin:s.origin,unlock:s.unlock,analyze:s.analyze,stored:true}));
    puts.push(["pkg:"+id,JSON.stringify(record)]);
    // story: new, or updated in place (playthroughs, the player's own cover and edits to notes inside playthroughs are kept)
    let st;const pk={id,revision:pkg.revision,sha:prep.sha,source:o.source||"file",at:Date.now(),references:u.references.length};
    const userCover=old&&old.cover&&old.cover!==(old.pkg&&old.pkg.cover);
    const fresh=Object.assign({},r.story,{pkg:Object.assign(pk,{cover:art.cover||null,pics,locked}),cast0:cast0.length?cast0:undefined});
    if(art.cover&&!userCover){fresh.cover=art.cover;fresh.coverT=art.coverT}
    if(old){st=Object.assign({},old,fresh,{id:old.id,updated:Date.now()});if(userCover){st.cover=old.cover;st.coverT=old.coverT}if(!cast0.length&&old.cast0&&!(old.pkg&&old.pkg.pics||[]).length)st.cast0=old.cast0;
      for(const k of[old.pkg&&old.pkg.cover,...(old.pkg&&old.pkg.pics||[])])if(k&&k!==st.cover)dels.push(k);DB.stories=DB.stories.map(x=>x===old?st:x)}
    else{st=Object.assign({id:uidU+"-"+Date.now().toString(36),created:Date.now()},fresh);DB.stories=DB.stories.concat([st])}
    const migrated=old?pkMigrate(old,st):0;
    let added=[];if(o.history){const list=SFPack.histList(pkg,files)||[];added=pkPlaythroughs(list,st.id,uidU);DB.sessions=DB.sessions.concat(added)}
    DB.bundles=Object.assign({},DB.bundles,{[id]:{revision:pkg.revision,storyId:st.id,universeId:uidU,at:Date.now(),sha:prep.sha||null,title:pkStr(pkg.title,200),source:o.source||"file"}});
    if(o.signal&&o.signal.aborted)throw Error("Import cancelled. Nothing was changed.");
    say("Saving on this device…");const c=await commitSourceIndex(u,{key:ffSourceKey(uidU,"src:timeline"),chapters:r.sources.timeline,puts,dels,signal:o.signal});
    if(!c.ok){DB.stories=before.stories;DB.bundles=before.bundles;DB.sessions=before.sessions;return{ok:false,applied:false,reason:/cancel/i.test(c.reason||"")?"Import cancelled. Nothing was changed.":c.reason||"Saving failed. Nothing was changed. Try again."}}
    return{ok:true,applied:true,storyId:st.id,upgraded:!!old,sessions:added.length,migrated,warnings:r.warnings}}
  catch(e){DB.stories=before.stories;DB.bundles=before.bundles;DB.sessions=before.sessions;return{ok:false,applied:false,reason:String(e&&e.message||e)}}
  finally{PK_BUSY.delete(id)}}
/* v131: a new revision updates existing playthroughs' package-written notes and director settings. Kept: the player's own notes, package
   notes the player edited (they become the player's), notes switched off (stay off if unchanged), notes deleted (stay deleted if unchanged),
   director settings the player changed, and all progress (turns, canon position, unlocks, memories). Returns how many playthroughs changed. */
function pkMigrate(old,st){const oldN=new Map(pkArr(old.bundleNotes).map(n=>[n.id,n])),newN=pkArr(st.bundleNotes),oldDir=old.blueprint&&old.blueprint.director&&old.blueprint.director.settings,newDir=st.blueprint&&st.blueprint.director&&st.blueprint.director.settings;let changed=0;
  DB.sessions=DB.sessions.map(se=>{if(se.storyId!==old.id)return se;const x=Object.assign({},se),mine=[],off=new Set(),have=new Set();
    const cur=new Map();
    for(const n of pkArr(se.notes)){have.add(n.id);if(n.from!=="bundle"){mine.push(n);continue}const o=oldN.get(n.id);
      if(o&&o.text===n.text){cur.set(n.id,n);if(n.on===false)off.add(n.id);continue}
      mine.push(Object.assign({},n,{from:"player",edited:true}))}
    const gone=new Set([...oldN.keys()].filter(id=>!have.has(id)&&pkArr(se.notes).length)),same=n=>oldN.has(n.id)&&oldN.get(n.id).text===n.text;
    /* unchanged package notes stay exactly as they are in the playthrough; changed or new ones come from the new revision */
    const fresh=newN.filter(n=>!(gone.has(n.id)&&same(n))).map(n=>same(n)&&cur.has(n.id)?cur.get(n.id):Object.assign(JSON.parse(JSON.stringify(n)),off.has(n.id)&&same(n)?{on:false}:{}));
    const nx=fresh.concat(mine);if(JSON.stringify(nx)!==JSON.stringify(se.notes||[]))x.notes=nx;
    if(newDir){const cur=se.director&&se.director.settings;if(!cur||!oldDir||JSON.stringify(cur)===JSON.stringify(oldDir))x.director=Object.assign({},se.director||{},{enabled:se.director?se.director.enabled!==false:true,settings:JSON.parse(JSON.stringify(newDir))})}
    if(x.notes===se.notes&&x.director===se.director)return se;changed++;return x});
  return changed}
/* Start a playthrough of an installed package story (the same one-tap start as the v127 catalog). */
function pkPlayStory(st){if(!hasKey()){go({n:"story",id:st.id});toast("Installed. Add a model provider in Settings to play.");return{ok:true,installed:true,played:false}}
  const B=st.bundle||{};play(st,{name:B.player&&B.player.name||"",desc:B.player&&B.player.desc||"",start:(st.starts||[])[0]||"",storyDescription:"",play:"story",len:B.length||"500"});return{ok:true,installed:true,played:true}}

/* ---------- gates during play ---------- */
function pkGateCtx(se){const u=ffRawU(se);if(!u||!u.gates)return null;const happened=new Set();
  try{const ev=SFFan.evaluate(u,se.canon,ffWorldState(se)),pos=se.canon.position&&se.canon.position.order||0;for(const e of u.events||[])if(e.order<=pos&&["unchanged","altered","replaced"].includes((ev.status[e.id]||{}).status))happened.add(e.id)}catch(e){}
  const stats={};Object.entries(se.stats||{}).forEach(([k,v])=>{const n=Number(v&&typeof v==="object"?v.v:v);if(Number.isFinite(n))stats[k]=n});
  return{u,ctx:{pos:Number(se.canon.position&&se.canon.position.ch)||0,happened,stats,open:pkArr(se.pkOpen),manual:pkArr(se.pkStages)}}}
function pkGates(se){const g=pkGateCtx(se);return g?SFPack.gates(g.u,g.ctx):null}
function pkLocked(se){const g=pkGates(se);return g?g.locked:new Set()}
/* After each reply: remember gates that opened (sticky) and add an unlocked character's picture to the cast. Returns newly opened keys. */
function pkSync(se){const g=pkGates(se);if(!g)return[];const was=new Set(pkArr(se.pkOpen)),now=[...g.open].filter(k=>!was.has(k));if(!now.length)return[];
  se.pkOpen=[...was,...now];const st=getStory(se.storyId),L=st&&st.pkg&&st.pkg.locked||{};
  now.forEach(k=>{const c=L[k];if(c&&c.n){se.cast=Object.assign({},se.cast);if(!se.cast[c.n])se.cast[c.n]={r:c.role||"",l:c.looks||"",pic:c.th}}});return now}
/* The narrator's view of a universe with locked items removed (characters, facts, events, relationships). */
function pkFilterView(se,view,canon){const L=pkLocked(se);if(!L.size)return{view,canon};const ok=x=>!x||!x.gate||!L.has(x.gate);
  const chars={},aliases={};Object.entries(view.chars||{}).forEach(([k,c])=>{if(ok(c)){chars[k]=c;if(view.aliases&&view.aliases[k])aliases[k]=view.aliases[k]}});
  const gone=new Set(Object.keys(view.chars||{}).filter(k=>!chars[k]));
  const c2=Object.assign({},canon,{relationships:pkArr(canon.relationships).filter(r=>!gone.has(r.a)&&!gone.has(r.b))});
  return{view:Object.assign({},view,{chars,aliases,events:pkArr(view.events).filter(ok),records:pkArr(view.records).filter(ok),deep:view.deep?Object.assign({},view.deep,{entries:pkArr(view.deep.entries).filter(ok)}):view.deep}),canon:c2,gone}}
/* Names the narrator must not bring in yet: locked franchise (canon) characters only. Original characters are never named before they unlock. */
function pkLockedLine(se){const u=ffRawU(se);if(!u||!u.gates)return"";const L=pkLocked(se),names=Object.values(u.chars||{}).filter(c=>c.gate&&L.has(c.gate)&&c.origin!=="original").map(c=>c.name).slice(0,20);
  return names.length?"Not in this story yet (do not introduce, name or hint at them until the story unlocks them): "+names.join(", ")+".":""}
function pkSourceOk(se){const u=ffRawU(se);if(!u||!u.gates)return()=>true;const L=pkLocked(se);if(!L.size)return()=>true;const srcGate=new Map((u.sources||[]).filter(s=>s.gate).map(s=>[s.id,s.gate]));
  return hit=>{const sid=hit.sourceId,n=hit.n!=null?hit.n:hit.chapter;if(srcGate.has(sid)&&L.has(srcGate.get(sid)))return false;if(sid==="src:bible"&&L.has("bible:"+n))return false;return true}}
/* Reply check: a locked character's name in a reply. */
function pkCheck(se,text){const u=ffRawU(se);if(!u||!u.gates)return[];const L=pkLocked(se),T=String(text||""),out=[];
  for(const c of Object.values(u.chars||{})){if(!c.gate||!L.has(c.gate))continue;const names=[c.name,...pkArr(u.aliases&&u.aliases[c.id])].filter(n=>n&&n.length>2);
    if(names.some(n=>new RegExp("(^|[^\\p{L}])"+n.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"($|[^\\p{L}])","iu").test(T)))out.push({kind:"locked",text:c.name+" appeared before the story unlocked them."})}
  return out}
/* Story milestones sheet: what is locked, what opens it, and a confirmed manual unlock. */
function pkGateSheet(se){const draw=()=>{const u=ffRawU(se),g=pkGates(se),box=h("div");if(!u||!g){ap(box,h("p",{text:"This story has no milestones."}));return box}
    const st=getStory(se.storyId),evName=id=>(u.events.find(e=>e.id===id)||{}).title||id,stName=id=>(pkArr(u.stages).find(s=>s.id===id)||{}).title||id;
    const why=un=>[un.at!=null?"story position "+un.at:null,...pkArr(un.events).map(e=>"after “"+evName(e)+"”"),...pkArr(un.stages).map(s=>"stage “"+stName(s)+"”"),...pkArr(un.stats).map(t=>t.n+(t.min!=null?" ≥ "+t.min:"")+(t.max!=null?" ≤ "+t.max:""))].filter(Boolean).join(", ");
    if(pkArr(u.stages).length)ap(box,h("h3",{text:"Progression"}),...u.stages.slice().sort((a,b)=>a.order-b.order).map(s=>h("div",{class:"item"},h("b",{text:(g.reached.has(s.id)?"✓ ":"○ ")+s.title}),s.text?h("p",{class:"sub",text:s.text}):null,
      g.reached.has(s.id)?null:(()=>{const gc=pkGateCtx(se),un=(u.gates[s.gate]||{}).unlock||{};if(gc&&!SFPack.prereqMet(u,gc.ctx,s.id))return h("p",{class:"sub",text:"Needs: "+why(Object.assign({},un,{manual:false}))});
        return confirmBtn("Mark reached",()=>{se.pkStages=[...new Set([...pkArr(se.pkStages),s.id])];pkSync(se);save();redraw()},"Mark “"+s.title+"” reached? Things that need this stage unlock.")})())));
    const L=[...g.locked].filter(k=>!k.startsWith("stage:"));
    ap(box,h("h3",{text:"Locked until a milestone"}),L.length?null:h("p",{class:"sub",text:"Nothing is locked right now."}),
      ...L.map(k=>{const x=u.gates[k],c=x.kind==="character"&&Object.values(u.chars).find(c=>c.gate===k),secret=c&&c.origin==="original";
        return h("div",{class:"item"},h("b",{text:"🔒 "+(secret?"A character (hidden until it unlocks)":x.kind==="bible"?"Story Bible section":x.kind[0].toUpperCase()+x.kind.slice(1)+": "+x.title)}),h("p",{class:"sub",text:"Opens at: "+why(x.unlock)}),
          confirmBtn("Unlock now",()=>{se.pkOpen=[...new Set([...pkArr(se.pkOpen),k])];pkSync(se);save();redraw()},"Unlock this now? The narrator can use it from the next reply on. Rewinding before now locks it again."))}));
    if(st&&st.pkg)ap(box,h("p",{class:"sub",text:"Locked items are left out of the narrator’s instructions entirely until they open. Rewinding or deleting replies locks them again."}));return box};
  let body=draw();const redraw=()=>{const n=draw();body.replaceWith(n);body=n};sheet("Story milestones",body)}

/* ---------- export ---------- */
async function pkExport(storyId,o){o=o||{};try{const st=getStory(storyId);if(!st)return{ok:false,reason:"Story not found."};
    const uid0=st.fanfic&&st.fanfic.universe,u=uid0&&ffUniverse(uid0),files=[];let pkg;
    if(st.pkg&&st.pkg.id){const raw=await idbGet("pkg:"+st.pkg.id);if(raw)pkg=JSON.parse(raw)}
    if(!pkg)pkg=pkFromStory(st,u);
    pkg.format="story-forge-package";pkg.version=1;delete pkg.history;
    // sources travel as ready chapters (the text stored on this device)
    const srcs=[];for(const s of(u&&u.sources||[]).filter(s=>!["src:timeline","src:bible"].includes(s.id))){const ch=await ffStoredSource(u.id,s.id);if(!ch.length)continue;
      const meta=pkArr(pkg.sources).find(x=>"src:pkg:"+x.id===s.id)||{},slug=String(s.id).replace(/^src:(pkg:)?/,"").toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60);
      let id=meta.id||(SFBundle.ID.test(slug)?slug:"source-"+(srcs.length+1));if(srcs.some(x=>x.id===id))id=id.slice(0,54)+"-"+(srcs.length+1);
      const path="sources/"+id+".json";files.push({name:path,data:JSON.stringify({chapters:ch.map(c=>({title:c.title,text:c.text}))})});
      srcs.push(Object.assign({id,title:s.title,kind:s.kind==="screenplay"?"screenplay":"novel",origin:s.origin||meta.origin||"canon"},meta.unlock?{unlock:meta.unlock}:{},meta.analyze?{analyze:meta.analyze}:{},{file:path}))}
    if(srcs.length)pkg.sources=srcs;else delete pkg.sources;
    if(u&&pkArr(u.references).length)pkg.references=u.references.map(r=>({url:r.url,title:r.title,origin:r.origin,note:r.note}));
    // artwork
    delete pkg.art;if(o.art!==false){const A={};const add=async(key,name)=>{try{const d=await idbGet(key);const m=String(d||"").match(/^data:(image\/(png|jpeg|webp|gif));base64,(.+)$/);if(!m)return null;const path="art/"+name+"."+(m[2]==="jpeg"?"jpg":m[2]);files.push({name:path,data:Uint8Array.from(atob(m[3]),c=>c.charCodeAt(0)),store:true});return path}catch(e){return null}};
      if(st.cover){const p=await add(st.cover,"cover");if(p)A.cover=p}
      const cards=[...pkArr(st.cast0).map(c=>[c,false]),...Object.entries(st.pkg&&st.pkg.locked||{}).map(([k,c])=>[c,k])];
      for(const [c,k] of cards){if(!c.img)continue;const ch=pkArr(pkg.characters).find(x=>x.name===c.n||(k&&"char:"+x.id===k));if(!ch)continue;const p=await add(c.img,"char-"+ch.id);if(p)(A.characters=A.characters||{})[ch.id]=p}
      if(A.cover||A.characters)pkg.art=A}
    if(o.history){const list=DB.sessions.filter(x=>x.storyId===st.id&&Array.isArray(x.turns)).map(se=>{const x=portablePlaythrough(se);PK_PLAY_EXTRA.forEach(k=>{if(se[k]!=null)x[k]=JSON.parse(JSON.stringify(se[k]))});return x});
      if(list.length){files.push({name:"history/playthroughs.json",data:JSON.stringify({playthroughs:list})});pkg.history="history/playthroughs.json"}}
    const json=JSON.stringify(pkg,null,1);if(SFBundle.CRED.test(json)||files.some(f=>typeof f.data==="string"&&SFBundle.CRED.test(f.data)))return{ok:false,reason:"The story contains something that looks like an API key, so it wasn’t exported. Remove it from the story or its notes first."};
    const fm=new Map(files.map(f=>[f.name,typeof f.data==="string"?new TextEncoder().encode(f.data):f.data])),v=SFPack.validate(pkg,fm);
    if(!v.ok)return{ok:false,reason:"This story can’t be packaged yet: "+v.issues[0]};
    const zip=await SFPack.writeZip([{name:"story.json",data:json},...files]),name=(pkStr(st.title,60)||"story").replace(/[^\p{L}\p{N} _-]+/gu,"").trim().replace(/\s+/g,"-")+(o.history?"-with-history":"")+".sfstory";
    return{ok:true,blob:new Blob([zip],{type:"application/zip"}),name,size:zip.length,warnings:v.warnings}}
  catch(e){return{ok:false,reason:String(e&&e.message||e)}}}
/* A package made from any story (not installed from a package): story setup, plus the universe's characters, facts and events. */
function pkFromStory(st,u){const id=(pkStr(st.title,50).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"story").slice(0,50);
  const short=x=>String(x).split(":").pop().toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60)||"x";
  const cid=new Map(),seen=new Set(),mk=(x,pre)=>{let k=short(x);if(!/^[a-z0-9]/.test(k))k=pre+"-"+k;let n=k,i=2;while(seen.has(n))n=k.slice(0,56)+"-"+i++;seen.add(n);return n};
  const chars=u?Object.values(u.chars||{}).filter(c=>c&&c.name).slice(0,400).map(c=>{const k=mk(c.id,"c");cid.set(c.id,k);return{id:k,name:pkStr(c.name,120),kind:c.canon==="original"||c.origin==="original"?"original":"canon",aliases:pkArr(u.aliases&&u.aliases[c.id]).filter(a=>a!==c.name).slice(0,10),
    personality:pkStr(c.core&&c.core.personality,600)||undefined,speech:pkStr(c.speech&&c.speech.tone,300)||undefined,background:pkStr(c.desc,800)||undefined,firstAppears:Number.isInteger(c.firstCh)?c.firstCh:undefined}}):[];
  const tl=u?(u.sources||[]).find(s=>s.id==="src:timeline"):null,maxN=tl?Math.max(0,...tl.chapters.map(c=>c.n)):0,pos=x=>Number.isInteger(x)&&x>=0&&(!maxN||x<=maxN)?x:undefined;
  const ev=u?pkArr(u.events).filter(e=>!e.untilRev).slice(0,600).map(e=>({id:mk(e.id,"e"),_id:e.id,title:pkStr(e.title,200),summary:pkStr(e.summary,2000),at:pos(e.ch)??0,who:pkArr(e.who).map(w=>cid.get(w)).filter(Boolean),importance:e.imp==="major"?"major":"minor",origin:e.origin}))
    :[];const eid=new Map(ev.map(e=>[e._id,e.id]));ev.forEach(e=>{const src=u.events.find(x=>x.id===e._id);e.requires=pkArr(src.requires).map(r=>eid.get(r)).filter(Boolean);delete e._id;if(!e.origin)delete e.origin});
  const K=SFBundle.FACT_KINDS,facts=u?pkArr(u.records).filter(r=>!r.untilRev&&!r.private&&r.text).slice(0,1500).map(r=>({id:mk(r.id||r.title,"f"),kind:K.includes(r.kind)?r.kind:r.kind==="rule"?"rule":"term",title:pkStr(r.title||r.text,200),text:pkStr(r.text,3000),firstAppears:pos(r.ch),origin:["original","secondary"].includes(r.origin||r.canon)?(r.origin||r.canon):"canon"})):[];
  const P=st.bundle&&st.bundle.player||{},cn=st.fanfic&&st.fanfic.canon,pl=cn&&cn.mode&&cn.mode.player||{};
  return{format:"story-forge-package",version:1,id,revision:1,title:pkStr(st.title,200)||"Untitled",summary:pkStr(st.desc||st.setting,1000),tags:pkArr(st.tags).slice(0,10),creator:st.author?{name:st.author}:undefined,
    timeline:tl?tl.chapters.map(c=>({n:c.n,label:pkStr(c.title,200)||"Chapter "+c.n})):[],bible:[],characters:chars,facts,events:ev,
    story:{setting:pkStr(st.setting||st.desc,4000)||pkStr(st.title,200),opening:String(st.prologue||st.greeting||"The story begins.").slice(0,20000),start:{at:cn&&cn.position&&pos(cn.position.ch)||undefined,label:pkStr((st.starts||[])[0],300)||undefined},
      player:{name:pkStr(P.name||pl.name||st.charName,80)||"You",desc:pkStr(P.desc||pl.desc||st.charDesc,1000)||undefined},follow:pkStr(st.follow,300)||undefined,length:st.bundle&&st.bundle.length||undefined,
      stats:pkArr(st.stats).filter(s=>s&&s.n).map(s=>({n:pkStr(s.n,40),min:s.min,max:s.max,v:s.v,rule:s.rule})),narratorRules:[]},
    memory:{recall:!!(st.fanfic&&st.fanfic.setup&&st.fanfic.setup.memoryRecall),notes:pkArr(st.bundleNotes).filter(n=>n.from==="bundle"&&!/-(rule|prompt)-?\d*$/.test(n.id)).map(n=>({text:n.text,pri:n.pri}))}}}
async function pkDownload(storyId,o){const r=await pkExport(storyId,o);if(!r.ok){toast(r.reason);return r}await shareFile(r.blob,r.name);return r}

/* ---------- UI ---------- */
function pkCountsList(c){const by=o=>Object.entries(o||{}).map(([k,v])=>v+" "+k).join(", ");
  return[["Timeline positions",c.timeline],["Story Bible",c.sections?c.volumes+" volumes, "+c.sections+" sections":0],["Characters",c.characters?c.characters+" ("+by(c.charactersBy)+")":0],["Facts and laws",c.facts?c.facts+" ("+by(c.factsBy)+")":0],
    ["Events",c.events?c.events+" ("+by(c.eventsBy)+")":0],["Relationships",c.relationships],["Narrator rules and memory notes",c.notes],["Progression stages",c.stages],["Locked until a milestone",c.gated],
    ["Sources",c.sources.length],["Reference links",c.references],["Pictures",c.images],["Saved playthroughs",c.playthroughs?c.playthroughs+" ("+c.turns+" turns)":0]].filter(x=>x[1])}
function pkImportSheet(input){const box=h("div"),status=h("p",{class:"sub",role:"status",text:"Reading the package…"});ap(box,status);sheet("Import a story package",box);
  const ctl=new AbortController();let P=null;
  ap(box,h("button",{class:"ghost",text:"Cancel",onclick:()=>{ctl.abort();closeSheet()}}));
  pkPreview(input,{signal:ctl.signal,onProgress:t=>{status.textContent=t}}).then(p=>{P=p;box.textContent="";
    if(!p.counts){ap(box,h("p",{text:p.reason||"This file can’t be imported."}),h("button",{text:"Close",onclick:()=>closeSheet()}));return}
    const st=p.install||{},label={new:"New story",same:"Already installed (revision "+st.current+")",update:"Update: revision "+st.current+" → "+p.revision+" (your playthroughs are kept)",changed:"Installed revision "+st.current+" differs from this file: importing replaces the story setup (your playthroughs are kept)",older:"Older than the installed revision "+st.current,invalid:"Not valid"}[st.state];
    ap(box,h("h2",{text:p.title||"Untitled"}),h("p",{class:"sub",text:label+" · revision "+p.revision+" · "+(p.container==="json"?"JSON package":"package archive")}));
    ap(box,h("dl",{class:"pk-counts"},...pkCountsList(p.counts).flatMap(([k,v])=>[h("dt",{text:k}),h("dd",{text:String(v)})])));
    const b=p.counts.bytes;ap(box,h("p",{class:"sub",text:"Storage needed: about "+pkFmtBytes(b.total)+(p.storage?" · "+pkFmtBytes(p.storage.free)+" free on this device":"")+". Installing makes no AI requests and costs nothing."}));
    if(p.sources.length)ap(box,h("h3",{text:"Sources"}),...p.sources.map(s=>h("div",{class:"item"},h("b",{text:s.title}),h("p",{class:"sub",text:[s.origin==="canon"?"Primary canon":s.origin==="secondary"?"Secondary source":"Original lore",String(s.format||"").toUpperCase(),pkFmtBytes(s.size),
      s.status==="ready"?s.chapters+" sections ready to search on this device":"Can’t be read: "+s.reason,s.gated?"locked until a milestone":null,s.analyze?"optional AI analysis offered after installing":null].filter(Boolean).join(" · ")}))));
    if(p.counts.references)ap(box,h("p",{class:"sub",text:p.counts.references+(p.counts.references>1?" reference links are":" reference link is")+" kept with the story (not downloaded)."}));
    if(p.warnings.length)ap(box,h("details",null,h("summary",{text:p.warnings.length+" note"+(p.warnings.length>1?"s":"")}),...p.warnings.slice(0,30).map(w=>h("p",{class:"sub",text:w}))));
    if(!p.ok){ap(box,h("h3",{text:"Can’t import"}),...p.issues.slice(0,30).map(w=>h("p",{class:"sub",text:"• "+w})),p.issues.length>30?h("p",{class:"sub",text:"…and "+(p.issues.length-30)+" more"}):null);
      if(st.state==="older"||st.state==="same")ap(box,h("button",{class:"primary",text:"Open the installed story",onclick:()=>{closeSheet();go({n:"story",id:st.storyId})}}));
      ap(box,h("button",{text:"Close",onclick:()=>closeSheet()}));return}
    const opt={history:false};if(p.counts.playthroughs)ap(box,chk("Also import "+p.counts.playthroughs+" saved playthrough"+(p.counts.playthroughs>1?"s":""),false,v=>{opt.history=v}));
    const msg=h("p",{class:"sub",role:"status"}),ctl2=new AbortController(),btns=h("div",{class:"row"});
    const go2=async playNow=>{btns.querySelectorAll("button").forEach(x=>x.disabled=true);
      const r=await p.commit({history:opt.history,say:t=>{msg.textContent=t},signal:ctl2.signal,reinstall:st.state==="same"});
      if(!r.ok){msg.textContent=r.reason;btns.querySelectorAll("button").forEach(x=>x.disabled=false);return}
      closeSheet(true);const s=getStory(r.storyId);toast(r.applied?(r.upgraded?"Updated “"+s.title+"”."+(r.migrated?" "+r.migrated+" playthrough"+(r.migrated>1?"s":"")+" now use"+(r.migrated>1?"":"s")+" the new narrator rules; your progress and your own notes are kept.":""):"Installed “"+s.title+"”."):"Already installed.");
      if(playNow)pkPlayStory(s);else go({n:"story",id:s.id})};
    ap(btns,h("button",{class:"primary",text:st.state==="same"?"Play":"Import & Play",onclick:()=>st.state==="same"?(closeSheet(true),pkPlayStory(getStory(st.storyId))):go2(true)}),
      h("button",{text:st.state==="same"?"Reinstall":st.state==="new"?"Import":"Update",onclick:()=>go2(false)}),h("button",{class:"ghost",text:"Cancel",onclick:()=>{ctl2.abort();closeSheet()}}));
    ap(box,btns,msg)})}
function pkPickFile(){const f=h("input",{type:"file",style:"display:none"});/* no accept filter: iPhone greys out unknown types such as .sfstory */
  f.onchange=()=>{const x=f.files[0];f.remove();if(x)pkImportSheet(x)};document.body.append(f);f.click()}
/* Discover: import button and installed packages. */
function pkSection(m){const mine=Object.entries(DB.bundles||{}).filter(([,b])=>b.source==="file"&&getStory(b.storyId));
  ap(m,h("section",{class:"pk-studio"},h("h2",{text:"Story packages"}),h("p",{class:"sub",text:"Import a .sfstory or story package file made with ChatGPT, Claude or another device. No app update needed."}),
    h("div",{class:"row"},h("button",{class:"primary",text:"Import a story package",onclick:pkPickFile})),
    mine.length?h("div",{class:"grid"},mine.map(([id,b])=>{const st=getStory(b.storyId);return h("div",{class:"card",style:"padding:12px"},h("b",{text:st.title}),h("small",{class:"sub",text:"Revision "+b.revision}),
      h("div",{class:"row tight"},h("button",{class:"primary",text:"Play",onclick:()=>pkPlayStory(st)}),h("button",{text:"Details",onclick:()=>go({n:"story",id:st.id})})))})):null))}
/* Story page: package details, export, optional AI analysis of included sources. */
function pkStoryPanel(st){const P=st.pkg,u=st.fanfic&&st.fanfic.universe&&ffUniverse(st.fanfic.universe);if(!P&&!u)return null;
  const box=h("details",{class:"pk-panel item"},h("summary",{text:P?"Story package · revision "+P.revision:"Story package"}));
  if(P){const srcs=(u&&u.sources||[]).filter(s=>String(s.id).startsWith("src:pkg:"));
    ap(box,h("p",{class:"sub",text:(P.source==="catalog"?"From the Story Forge catalog":"Imported from a package file")+" · installed "+new Date(P.at).toLocaleDateString()}));
    if(srcs.length)ap(box,h("p",{class:"sub",text:"Included sources: "+srcs.map(s=>s.title+" ("+(s.origin==="canon"?"primary canon":s.origin==="secondary"?"secondary":"original lore")+")").join(", ")}));
    if(u&&pkArr(u.references).length)ap(box,h("p",{class:"sub",text:"Reference links:"}),...u.references.slice(0,30).map(r=>h("p",{class:"sub"},h("a",{href:r.url,target:"_blank",rel:"noopener noreferrer",text:r.title}),r.origin!=="canon"?" ("+r.origin+")":"")));
    if(srcs.length&&window.SFFanUI&&SFFanUI.sourceIndex)ap(box,h("h3",{text:"Optional AI analysis"}),h("p",{class:"sub",text:"Not needed to play. Analysis uses your model and may cost money; you’ll see the estimate and confirm before anything is sent."}),
      h("div",{class:"row tight"},...srcs.slice(0,6).map(s=>h("button",{text:"Analyze “"+s.title.slice(0,40)+"”",onclick:()=>SFFanUI.sourceIndex(u.id,s.id)}))))}
  const hist={v:false},msg=h("p",{class:"sub",role:"status"});
  ap(box,h("h3",{text:"Export"}),chk("Include my playthroughs (history)",false,v=>{hist.v=v}),h("div",{class:"row"},h("button",{text:"Export story package",onclick:async e=>{e.target.disabled=true;msg.textContent="Packing…";const r=await pkDownload(st.id,{history:hist.v});msg.textContent=r.ok?"Exported "+r.name+" ("+pkFmtBytes(r.size)+"). API keys and settings are never included.":r.reason;e.target.disabled=false}})),msg);
  return box}
try{if(typeof view!=="undefined"&&view&&(view.n==="home"&&(view.tab||"discover")==="discover"||view.n==="story")&&!document.getElementById("sheetbg"))render()}catch(e){}
