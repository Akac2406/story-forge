/* Ready-to-play story bundles (v127). The catalog bundles/index.json ships with the app, so any device (an iPhone with no data from
 * another device) can install a prepared fanfiction with one tap: no source import, no indexing request, no API key needed to install.
 * Installing adds one universe and one story and never touches other stories, artwork, settings, credentials or memory.
 *   Duplicate-safe: DB.bundles[id] = {revision, storyId, universeId, at, sha}; the same revision is not installed twice; a newer revision
 *   updates the universe and the story's setup in place (existing playthroughs are kept).
 *   Recoverable: the universe, its timeline text and the updated app data are written in one IndexedDB transaction; on failure every
 *   in-memory change is rolled back and installing again starts clean. The Story Bible text is written first (harmless if left behind).
 * API: bdCatalog() -> [{id,title,summary,revision,file,sha256,size,installed,upToDate}]   bdInstall(id,o) -> {ok, applied, storyId, reason}
 *      bdPlay(id,o) -> installs if needed, then starts a playthrough   bdStatus(id) */
let BD_CAT=null;
async function bdSha(buf){return[...new Uint8Array(await crypto.subtle.digest("SHA-256",buf))].map(b=>b.toString(16).padStart(2,"0")).join("")}
async function bdCatalog(force){if(!BD_CAT||force){try{const r=await fetch("bundles/index.json",{cache:"no-cache"});BD_CAT=r.ok?await r.json():{bundles:[]}}catch(e){BD_CAT={bundles:[],offline:true}}}
  return(Array.isArray(BD_CAT.bundles)?BD_CAT.bundles:[]).filter(x=>x&&x.id&&x.file).map(x=>{const s=(DB.bundles||{})[x.id],st=s&&getStory(s.storyId);return Object.assign({},x,{installed:!!st,upToDate:!!st&&s.revision>=x.revision})})}
function bdStatus(id){const s=(DB.bundles||{})[id];if(!s)return null;return Object.assign({},s,{story:!!getStory(s.storyId),universe:!!ffUniverse(s.universeId)})}
const bdBusy=new Set();
async function bdInstall(id,o){o=o||{};const say=o.say||(()=>{});if(bdBusy.has(id))return{ok:false,applied:false,reason:"Already installing."};bdBusy.add(id);
  try{const cat=(await bdCatalog()).find(x=>x.id===id);if(!cat)return{ok:false,applied:false,reason:"This story isn’t in the catalog."};
    const cur=(DB.bundles||{})[id];
    if(cur&&cur.revision>=cat.revision&&getStory(cur.storyId)&&ffUniverse(cur.universeId)){const u=ffUniverse(cur.universeId),need=(u.sources||[]).filter(s=>(s.chapters||[]).length);
      let whole=true;for(const s of need)if(!(await ffStoredSource(u.id,s.id)).length)whole=false;
      if(whole)return{ok:true,applied:false,reason:"installed",storyId:cur.storyId}/* text missing (e.g. restored from a backup): reinstall */}
    if(!idb||sourceStoreReadOnly)return{ok:false,applied:false,reason:"This browser can’t store stories right now. Reopen Story Forge and try again."};
    say("Downloading “"+cat.title+"”…");const res=await fetch(cat.file,{cache:"no-cache",signal:o.signal});if(!res.ok)throw Error("The story file could not be downloaded ("+res.status+").");
    const buf=await res.arrayBuffer();if(cat.sha256){const h=await bdSha(buf);if(h!==cat.sha256)throw Error("The story file didn’t download completely. Try again.")}
    let b;try{b=JSON.parse(new TextDecoder().decode(buf))}catch(e){throw Error("The story file is damaged.")}
    if(b.id!==id)throw Error("The story file doesn’t match the catalog.");
    say("Preparing canon, characters and lore…");const uid="bundle-"+id,prevU=ffUniverse(uid);
    const r=SFBundle.build(b,{previous:prevU,newCanon:SFFan.newCanon});if(!r.ok)throw Error("The story file has a problem: "+r.reason);
    if(r.story.blueprint&&r.story.blueprint.director&&window.SFDirector){const d=SFDirector.set(SFDirector.defaults(),r.story.blueprint.director.settings||{});r.story.blueprint.director.settings=d.settings||SFDirector.defaults()}
    // Story Bible text first (its own key; harmless if an install stops later), then everything else in one transaction.
    await idbSet(ffSourceKey(uid,"src:bible"),r.sources.bible);
    const before={stories:DB.stories,bundles:DB.bundles},old=cur&&getStory(cur.storyId),oldSnap=old?JSON.stringify(old):null;let st;
    if(old){st=Object.assign({},old,r.story,{id:old.id,updated:Date.now()});DB.stories=DB.stories.map(x=>x===old?st:x)}else{st=Object.assign({id:uid+"-"+Date.now().toString(36),created:Date.now()},r.story);DB.stories=DB.stories.concat([st])}
    DB.bundles=Object.assign({},DB.bundles,{[id]:{revision:b.revision,storyId:st.id,universeId:uid,at:Date.now(),sha:cat.sha256||null,title:cat.title}});
    say("Saving on this device…");const c=await commitSourceIndex(r.universe,{key:ffSourceKey(uid,"src:timeline"),chapters:r.sources.timeline,signal:o.signal});
    if(!c.ok){DB.stories=before.stories;DB.bundles=before.bundles;throw Error(c.reason||"Saving failed. Try again.")}
    return{ok:true,applied:true,storyId:st.id,upgraded:!!old,warnings:r.warnings}}
  catch(e){return{ok:false,applied:false,reason:String(e&&e.message||e)}}
  finally{bdBusy.delete(id)}}
/* bdPlay(id) — one tap: install if needed, then start a playthrough with the bundle's player character, start point and length. */
async function bdPlay(id,o){o=o||{};const r=await bdInstall(id,o);if(!r.ok)return r;const st=getStory(r.storyId);if(!st)return{ok:false,reason:"The story is missing after installing."};
  if(!hasKey()){go({n:"story",id:st.id});toast("Installed. Add a model provider in Settings to play.");return{ok:true,installed:true,played:false}}
  const B=st.bundle||{};play(st,{name:B.player&&B.player.name||"",desc:B.player&&B.player.desc||"",start:(st.starts||[])[0]||"",storyDescription:"",play:"story",len:B.length||"500"});return{ok:true,installed:true,played:true}}
/* Discover section: one card per catalog story with Play (installs on first tap) and Details. */
function bdSection(m){const box=h("section",{class:"bd-ready"});ap(m,box);
  bdCatalog().then(list=>{if(!list.length)return;ap(box,h("h2",{text:"Ready to play"}),h("div",{class:"grid"},list.map(x=>{const status=h("small",{class:"sub",role:"status",text:x.installed?(x.upToDate?"Installed":"Update available"):""});
      const play=h("button",{class:"primary",text:x.installed&&x.upToDate?"Play":x.installed?"Update and play":"Play",onclick:async()=>{play.disabled=true;const r=await bdPlay(x.id,{say:t=>{status.textContent=t}});if(!r.ok){status.textContent=r.reason;play.disabled=false}}});
      return h("div",{class:"card bd-card",style:"padding:12px"},h("b",{text:x.title}),x.summary?h("p",{class:"sub",text:x.summary}):null,h("div",{class:"row tight"},play,x.installed?h("button",{text:"Details",onclick:()=>go({n:"story",id:(DB.bundles[x.id]||{}).storyId})}):null),status)})))})}
/* The home screen is first drawn before this file loads: draw it again so the Ready to play section appears. */
try{if(typeof view!=="undefined"&&view&&view.n==="home"&&(view.tab||"discover")==="discover"&&!document.getElementById("sheetbg"))render()}catch(e){}
