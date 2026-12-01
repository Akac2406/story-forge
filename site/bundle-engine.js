/* Story Forge story bundles (v127, Anna 2026-11-30: "a complete, ready-to-play MLP G4 fanfiction called Equestrian Adventures … the final
 * experience should require only selecting the story and pressing Play"). Pure: validation and conversion, no storage, no network.
 *
 * A bundle is a fully prepared fanfiction: its canon (characters, facts and laws, events on a timeline, relationships), reference text
 * (timeline synopses and Story Bible volumes, already split for search), the story setup (player character, opening, start point, rules,
 * narrator rules, Story Director, stats) and memory setup. Installing it needs no source import and no model request: build() produces
 * the universe in the same shape Deep Indexing produces (rows with src "deep", so reading limit, canon per reply, upcoming events and
 * canon reviews work), plus a story whose playthroughs start with that canon. Text in a bundle is the authors' own: synopses and
 * summaries, never copied episode transcripts. Schema: docs/BUNDLE-API.md.
 *   validate(b) -> {ok, issues[], warnings[]}     build(b, o) -> {ok, universe, story, sources:{timeline:[rows], bible:[rows]}, reason}
 */
(function(root){
'use strict';
const FORMAT='story-forge-bundle',VERSION=1,MAX_BYTES=12*1024*1024;
const arr=x=>Array.isArray(x)?x:[],str=(x,n)=>String(x==null?'':x).trim().slice(0,n);
const ID=/^[a-z0-9][a-z0-9-]{1,62}$/;
const FACT_KINDS=['law','power','term','location','faction','item','culture','stage','rule','relationship'];
const REL_KINDS=['family','friend','mentor','student','rival','enemy','romance','ally','colleague','other'];
const RULE_KEYS=['history','personalities','appearances','powers','family','friendships','romance','fates','majorEvents','minorEvents','chronology','organizations','protagonistAchievements','ending'];
const POV=['first','second','thirdLimited','omniscient','multi'];
function hash(s){let h=2166136261>>>0;s=String(s||'');for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0}return h.toString(36)}
const CRED=/\b(sk-[A-Za-z0-9_-]{12,}|sk-or-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{12,})/;

/* validate(bundle) -> {ok, issues, warnings}. Issues block installation; warnings do not. */
function validate(b){const I=[],W=[];const need=(c,m)=>{if(!c)I.push(m)};
  if(!b||typeof b!=='object')return{ok:false,issues:['not a bundle'],warnings:[]};
  need(b.format===FORMAT,'format must be "'+FORMAT+'"');need(b.version===VERSION,'version must be '+VERSION);
  need(ID.test(String(b.id||'')),'id must be 2–63 lowercase letters, digits or hyphens');need(Number.isInteger(b.revision)&&b.revision>=1,'revision must be a whole number ≥ 1');
  need(str(b.title,200),'title is required');
  let size=0;try{size=JSON.stringify(b).length}catch(e){I.push('not serializable')}if(size>MAX_BYTES)I.push('larger than 12 MB');
  if(CRED.test(JSON.stringify(b)))I.push('contains something that looks like an API key');
  if(/"data:image\//.test(JSON.stringify(b)))I.push('images are not supported in bundles');
  const T=arr(b.timeline),tn=new Set();T.forEach((t,i)=>{if(!Number.isInteger(t&&t.n)||t.n<1)I.push('timeline['+i+'].n must be a whole number ≥ 1');else if(tn.has(t.n))I.push('timeline n '+t.n+' is used twice');else tn.add(t.n);if(!str(t&&t.label,200))I.push('timeline['+i+'].label is required');if(String(t&&t.summary||'').length>4000)W.push('timeline['+i+'].summary is longer than 4,000 characters')});
  const maxN=T.reduce((m,t)=>Math.max(m,t&&t.n||0),0),at=(x,where)=>{if(x==null)return;if(!Number.isInteger(x)||x<0)I.push(where+' must be a timeline position (whole number)');else if(maxN&&x>maxN)I.push(where+' is past the end of the timeline ('+maxN+')')};
  arr(b.bible).forEach((v,i)=>{if(!str(v&&v.title,200))I.push('bible['+i+'].title is required');arr(v&&v.sections).forEach((s,j)=>{if(!str(s&&s.text,1))I.push('bible['+i+'].sections['+j+'].text is empty');if(String(s&&s.text||'').length>12000)I.push('bible['+i+'].sections['+j+'] is longer than 12,000 characters: split it')})});
  const C=arr(b.characters),cid=new Set();C.forEach((c,i)=>{const w='characters['+i+']';if(!ID.test(String(c&&c.id||'')))I.push(w+'.id is missing or invalid');else if(cid.has(c.id))I.push(w+'.id '+c.id+' is used twice');else cid.add(c.id);if(!str(c&&c.name,120))I.push(w+'.name is required');at(c&&c.firstAppears,w+'.firstAppears');if(c&&c.kind&&!['canon','original'].includes(c.kind))I.push(w+'.kind must be canon or original')});
  C.forEach((c,i)=>arr(c&&c.relationships).forEach((r,j)=>{const w='characters['+i+'].relationships['+j+']';if(!cid.has(r&&r.with)&&r&&r.with!=='player')I.push(w+'.with "'+(r&&r.with)+'" is not a character id');if(r&&r.kind&&!REL_KINDS.includes(r.kind))I.push(w+'.kind must be one of '+REL_KINDS.join(', '));if(r&&r.trust!=null&&!(r.trust>=0&&r.trust<=100))I.push(w+'.trust must be 0–100')}));
  const F=arr(b.facts),fid=new Set();F.forEach((f,i)=>{const w='facts['+i+']';if(!ID.test(String(f&&f.id||'')))I.push(w+'.id is missing or invalid');else if(fid.has(f.id))I.push(w+'.id '+f.id+' is used twice');else fid.add(f.id);if(!FACT_KINDS.includes(f&&f.kind))I.push(w+'.kind must be one of '+FACT_KINDS.join(', '));if(!str(f&&f.title,200)||!str(f&&f.text,1))I.push(w+' needs a title and text');at(f&&f.firstAppears,w+'.firstAppears')});
  const E=arr(b.events),eid=new Set();E.forEach((e,i)=>{const w='events['+i+']';if(!ID.test(String(e&&e.id||'')))I.push(w+'.id is missing or invalid');else if(eid.has(e.id))I.push(w+'.id '+e.id+' is used twice');else eid.add(e.id);if(!str(e&&e.title,200))I.push(w+'.title is required');if(e&&e.at==null)I.push(w+'.at (timeline position) is required');at(e&&e.at,w+'.at');arr(e&&e.who).forEach(x=>{if(!cid.has(x))I.push(w+'.who "'+x+'" is not a character id')})});
  E.forEach((e,i)=>arr(e&&e.requires).forEach(x=>{if(!eid.has(x))I.push('events['+i+'].requires "'+x+'" is not an event id')}));
  const S=b.story||{};need(str(S.setting,1)||str(b.summary,1),'story.setting or summary is required');need(str(S.opening,1),'story.opening is required (the first scene shown before the player acts)');
  need(S.player&&str(S.player.name,80),'story.player.name is required');if(S.player&&S.player.takeover&&!cid.has(S.player.takeover))I.push('story.player.takeover is not a character id');
  if(S.start)at(S.start.at,'story.start.at');if(S.pov&&!POV.includes(S.pov))I.push('story.pov must be one of '+POV.join(', '));
  Object.entries(S.rules||{}).forEach(([k,v])=>{if(!RULE_KEYS.includes(k))I.push('story.rules.'+k+' is not a rule');if(!['locked','adaptive','free'].includes(v))I.push('story.rules.'+k+' must be locked, adaptive or free')});
  arr(S.stats).forEach((s,i)=>{if(!str(s&&s.n,40))I.push('story.stats['+i+'].n is required')});
  arr(b.memory&&b.memory.notes).forEach((n,i)=>{if(!str(n&&n.text,1))I.push('memory.notes['+i+'].text is empty');if(n&&n.pri&&!['must','should','style'].includes(n.pri))I.push('memory.notes['+i+'].pri must be must, should or style')});
  if(!C.length)W.push('no characters');if(!T.length)W.push('no timeline: events and spoiler positions will all be at 0');
  return{ok:!I.length,issues:I,warnings:W}}

/* build(bundle, o) -> {ok, universe, story, sources:{timeline, bible}}. o: {now, previous: existing universe or null, newCanon: SFFan.newCanon} */
function build(b,o){o=o||{};const v=validate(b);if(!v.ok)return{ok:false,reason:v.issues[0],issues:v.issues};
  const now=o.now||Date.now(),uid='bundle-'+b.id,prev=o.previous||null,rev=Math.max(b.revision,(prev&&prev.rev||0)+1);
  const cId=x=>x==='player'?'player':'char:'+uid+':'+x,eId=x=>'ev:'+uid+':'+x,P=(ch,sid)=>({sourceId:sid||'src:bundle',chapter:ch,via:['bundle']});
  // reference text
  const timeline=arr(b.timeline).slice().sort((a,c)=>a.n-c.n).map(t=>{const text=str(t.label,200)+'\n\n'+String(t.summary||'').trim();return{n:t.n,title:str(t.label,120),text,hash:hash(text)}});
  let k=0;const bible=[];arr(b.bible).forEach((vol,i)=>arr(vol.sections).forEach(s=>{const title=str(vol.title,80)+(s.title?' · '+str(s.title,80):''),text=title+'\n\n'+String(s.text||'').trim();bible.push({n:++k,title:title.slice(0,120),text,hash:hash(text),volume:vol.volume||i+1})}));
  const u={v:1,id:uid,name:str(b.title,120),rev,created:prev&&prev.created||now,updated:now,revisions:[],indexMode:'deep',bundle:{id:b.id,revision:b.revision},
    sources:[{id:'src:timeline',title:'Canon timeline',kind:'timeline',chapters:timeline.map(c=>({n:c.n,title:c.title,hash:c.hash,rev}))},{id:'src:bible',title:'Story Bible',kind:'bible',chapters:bible.map(c=>({n:c.n,title:c.title,hash:c.hash,rev}))}],
    aliases:{},chars:{},events:[],records:[],conflicts:[],rules:{},deep:{v:1,sources:{'src:bundle':{done:timeline.map(c=>c.n),failed:[],at:now}},entries:[]}};
  arr(b.characters).forEach(c=>{const id=cId(c.id),ch=c.firstAppears||0,desc=[c.species,c.role,c.appearance&&'Looks: '+c.appearance,c.background].filter(Boolean).map(x=>str(x,800)).join('. ');
    u.chars[id]={id,name:str(c.name,120),canon:c.kind==='original'?'original':'source',origin:c.kind==='original'?'original':'canon',firstCh:ch,desc,core:{personality:str(c.personality,600)||undefined,values:str(c.values,300)||undefined},speech:{tone:str(c.speech,300)||undefined},abilities:str(c.abilities,800)||undefined,species:str(c.species,80)||undefined};
    u.aliases[id]=[str(c.name,120),...arr(c.aliases).map(a=>str(a,80))].filter(Boolean);
    u.deep.entries.push({kind:'character',chapter:ch,title:str(c.name,120),text:[desc,c.personality&&'Personality: '+str(c.personality,600),c.abilities&&'Abilities: '+str(c.abilities,600)].filter(Boolean).join(' '),aliases:arr(c.aliases).map(a=>str(a,80)),private:false,rev,src:'deep',source:P(ch),status:'bundle'})});
  /* v127 (ChatGPT's handoff): keep provenance. origin "canon" = the franchise; "original" = the bundle's own lore; "secondary" = comics and
     other secondary material. The narrator sees non-canon facts labelled [original] / [secondary], never presented as franchise canon. */
  const ORG=['canon','original','secondary'],org=x=>ORG.includes(x&&x.origin)?x.origin:'canon';
  arr(b.facts).forEach(f=>{const ch=f.firstAppears||0,o=org(f);u.records.push({id:'fact:'+uid+':'+f.id,kind:f.kind==='law'||f.kind==='rule'?'rule':f.kind,title:str(f.title,200),text:str(f.text,3000),ch,spoilerAt:{ch},confidence:o==='secondary'?'uncertain':'confirmed',canon:o==='canon'?'source':o,origin:o,private:false,knownBy:[],who:arr(f.who).map(cId),rev,src:'deep',source:P(ch),status:'bundle'});
    u.deep.entries.push({kind:f.kind==='law'?'power':f.kind,chapter:ch,title:str(f.title,200),text:str(f.text,3000),aliases:arr(f.aliases).map(a=>str(a,80)),private:false,rev,src:'deep',source:P(ch),status:'bundle',origin:o})});
  arr(b.events).slice().sort((a,c)=>a.at-c.at||(a.order||0)-(c.order||0)).forEach((e,i)=>u.events.push({id:eId(e.id),title:str(e.title,200),summary:str(e.summary,2000),ch:e.at,order:e.at*1000+(e.order!=null?Math.max(0,Math.min(999,e.order)):i%1000),
    when:str(e.when,120)||undefined,who:arr(e.who).map(cId),where:str(e.where,160)||undefined,imp:e.importance==='major'?'major':'minor',requires:arr(e.requires).map(eId),needs:[],leadsTo:[],private:false,rev,src:'deep',source:P(e.at),status:'bundle',origin:org(e)}));
  u.events.forEach(e=>e.requires.forEach(r=>{const p=u.events.find(x=>x.id===r);if(p&&!p.leadsTo.includes(e.id))p.leadsTo.push(e.id)}));
  // story and canon
  const S=b.story||{},player=S.player||{};let canon=null;
  if(o.newCanon){const opts={modes:arr(S.modes).length?S.modes:[player.takeover?'takeover':'oc'],player:{name:str(player.name,80),desc:str(player.desc,1000)}};if(player.takeover)opts.takeover=cId(player.takeover);
    if(S.start&&S.start.at!=null)opts.start={ch:S.start.at,order:S.start.at*1000};if(S.pov)opts.pov={mode:S.pov};if(S.romance)opts.romance=S.romance;if(S.rules)opts.rules=S.rules;
    const r=o.newCanon(u,opts);if(!r.ok)return{ok:false,reason:'canon: '+r.reason};canon=r.canon;
    if(S.start&&S.start.at!=null)canon.position={ch:S.start.at,order:S.start.at*1000};
    const rels=[];arr(b.characters).forEach(c=>arr(c.relationships).forEach(x=>{const a=cId(c.id),bb=cId(x.with);rels.push({id:'rel:'+a+'>'+bb,a,b:bb,kinds:[x.kind||'other'],trust:x.trust!=null?x.trust:null,note:str(x.note,300)||undefined,private:!!x.private})}));
    canon.relationships=rels}
  const notes=arr(b.memory&&b.memory.notes).map((n,i)=>({id:'bundle-'+b.id+'-'+(i+1),text:str(n.text,6000),pri:n.pri||'must',on:true,created:now,scope:Object.assign({type:'always',value:''},n.scope||{}),from:'bundle'}));
  arr(S.narratorRules).forEach((t,i)=>{if(str(t,1))notes.unshift({id:'bundle-'+b.id+'-rule-'+(i+1),text:str(t,4000),pri:'must',on:true,created:now,scope:{type:'always',value:''},from:'bundle'})});
  const story={kind:'story',title:str(S.title||b.title,120),setting:str(S.setting||b.summary,4000),desc:str(b.summary,1000),tags:arr(b.tags).map(t=>str(t,40)).slice(0,10),
    prologue:String(S.opening||'').trim(),starts:[str(S.start&&S.start.label,300)||'The beginning'],follow:'strict',stats:arr(S.stats).map(s=>({n:str(s.n,40),min:s.min!=null?+s.min:0,max:s.max!=null?+s.max:100,v:s.v!=null?+s.v:50,rule:str(s.rule,300)})),
    endings:[],entries:[],author:str(b.creator&&b.creator.name,80),
    fanfic:{universe:uid,canon,readTo:S.readTo!=null?S.readTo:99999,setup:{memoryRecall:b.memory?b.memory.recall!==false:true,memoryRecallSet:true,memoryMode:'on'},styleProfile:S.styleProfile||undefined},
    bundle:{id:b.id,revision:b.revision,player:{name:str(player.name,80),desc:str(player.desc,1000)},length:String(S.length||'500')},bundleNotes:notes};
  if(S.director)story.blueprint={game:null,director:{enabled:true,settings:S.director}};
  return{ok:true,universe:u,story,sources:{timeline,bible},warnings:v.warnings}}

root.SFBundle=Object.freeze({FORMAT,VERSION,validate,build,hash,FACT_KINDS,REL_KINDS});
})(typeof window!=='undefined'?window:globalThis);
