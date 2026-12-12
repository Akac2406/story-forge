/* Story Forge story packages (v128, Anna 2026-11-30: "create complete stories externally with ChatGPT or Claude, receive a downloadable
 * story package, and import it directly into Story Forge on my iPhone or PC without requiring an app update"). Pure: no storage, no DOM.
 *
 * A package is the v127 bundle schema (docs/BUNDLE-API.md) plus: embedded sources (EPUB, PDF, scripts, text, or ready chapters), reference
 * links, artwork, progression stages, prerequisite gates and optional gameplay history. It arrives as
 *   - a .sfstory file: a ZIP archive with story.json at the root (or one folder down) and the files it names (sources/, art/, history/);
 *   - a plain JSON file: format "story-forge-package" (files inline as data: URLs or text) or a v127 "story-forge-bundle";
 *   - any compatible .zip holding one of those JSON files.
 * Full schema: docs/STORY-PACKAGE.md. API:
 *   open(bytes, name) -> {ok, pkg, files:Map(path->Uint8Array), container, reason}     (async)
 *   validate(pkg, files) -> {ok, issues[], warnings[]}        counts(pkg, files) -> content counts and byte sizes
 *   gates(universe, ctx) -> {locked:Set(gate keys), reached:Set(stage ids), open:Set(gate keys)}
 *   readZip(bytes) / writeZip(entries) (async)               dataFile(pkg, files, ref) -> {bytes, mime, name} | null */
(function(root){
'use strict';
const FORMAT='story-forge-package',VERSION=1,MAX_JSON=40*1024*1024,MAX_FILE=120*1024*1024,MAX_TOTAL=400*1024*1024,MAX_FILES=4000,MAX_IMG=12*1024*1024;
const arr=x=>Array.isArray(x)?x:[],str=(x,n)=>String(x==null?'':x).trim().slice(0,n);
const ORIGINS=['canon','original','secondary'],SRC_EXT=/\.(epub|pdf|txt|md|fountain|fdx|json)$/i,IMG_EXT=/\.(png|jpe?g|webp|gif)$/i;
const B=()=>root.SFBundle;

/* ---------- ZIP (store and deflate; no ZIP64, no encryption) ---------- */
const CRCT=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(b){let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=CRCT[(c^b[i])&255]^(c>>>8);return(c^0xFFFFFFFF)>>>0}
async function pipe(u8,stream){return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer())}
function cleanPath(p){p=String(p||'').replace(/\\/g,'/');if(/^\/|^[a-z]:/i.test(p)||p.split('/').some(x=>x==='..'))return null;return p.replace(/^\.\//,'')}
/* readZip(bytes, o) -> Map(path -> Uint8Array). Refuses archives that are damaged, too large, too many files, or use unsupported features. */
async function readZip(buf,o){o=o||{};const u8=buf instanceof Uint8Array?buf:new Uint8Array(buf),dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength),L=u8.length,td=new TextDecoder();
  let e=L-22;const stop=Math.max(0,L-65557);while(e>=stop&&dv.getUint32(e,true)!==0x06054b50)e--;if(e<stop)throw Error('This file is not a ZIP archive.');
  const count=dv.getUint16(e+10,true),cdOff=dv.getUint32(e+16,true);if(cdOff===0xFFFFFFFF||count===0xFFFF)throw Error('This archive is too large (ZIP64). Split it into smaller packages.');
  if(count>(o.maxFiles||MAX_FILES))throw Error('This archive has too many files.');
  const out=new Map();let p=cdOff,total=0;
  for(let i=0;i<count;i++){if(p+46>L||dv.getUint32(p,true)!==0x02014b50)throw Error('This archive is damaged (its file list is broken).');
    const flags=dv.getUint16(p+8,true),method=dv.getUint16(p+10,true),crc=dv.getUint32(p+16,true),csize=dv.getUint32(p+20,true),size=dv.getUint32(p+24,true),nl=dv.getUint16(p+28,true),xl=dv.getUint16(p+30,true),cl=dv.getUint16(p+32,true),lo=dv.getUint32(p+42,true);
    const raw=td.decode(u8.subarray(p+46,p+46+nl));p+=46+nl+xl+cl;
    if(raw.endsWith('/'))continue;const name=cleanPath(raw);if(!name)throw Error('This archive has an unsafe file path: '+raw);
    if(/(^|\/)(__MACOSX|\.DS_Store)/.test(name))continue;
    if(flags&1)throw Error('This archive is password-protected. Export it without a password.');
    if(size>(o.maxFile||MAX_FILE))throw Error(name+' is larger than '+Math.round((o.maxFile||MAX_FILE)/1048576)+' MB.');
    total+=size;if(total>(o.maxTotal||MAX_TOTAL))throw Error('This archive is larger than '+Math.round((o.maxTotal||MAX_TOTAL)/1048576)+' MB when unpacked.');
    if(lo+30>L||dv.getUint32(lo,true)!==0x04034b50)throw Error('This archive is damaged ('+name+').');
    const start=lo+30+dv.getUint16(lo+26,true)+dv.getUint16(lo+28,true);if(start+csize>L)throw Error('This archive is incomplete: it may not have finished downloading.');
    const comp=u8.subarray(start,start+csize);let data;
    if(method===0)data=comp.slice();
    else if(method===8){if(typeof DecompressionStream==='undefined')throw Error('This browser can’t open compressed archives. Update the browser or use a JSON package.');
      try{data=await pipe(comp,new DecompressionStream('deflate-raw'))}catch(x){throw Error('This archive is damaged ('+name+' can’t be unpacked).')}}
    else throw Error(name+' uses a compression method Story Forge can’t read. Re-save the archive with standard ZIP compression.');
    if(data.length!==size||crc32(data)!==crc)throw Error('This archive is damaged ('+name+' failed its check). It may not have finished downloading.');
    out.set(name,data)}
  return out}
/* writeZip([{name, data:Uint8Array|string, store?}]) -> Uint8Array. Text is deflated when the browser can; images and PDFs are stored. */
async function writeZip(entries){const enc=new TextEncoder(),parts=[],central=[];let off=0;
  const canZ=typeof CompressionStream!=='undefined';
  for(const f of entries){const name=enc.encode(cleanPath(f.name)||'file'),d=typeof f.data==='string'?enc.encode(f.data):f.data,crc=crc32(d);
    let method=0,body=d;if(canZ&&!f.store&&d.length>256){try{const z=await pipe(d,new CompressionStream('deflate-raw'));if(z.length<d.length*0.95){body=z;method=8}}catch(e){}}
    const lh=new DataView(new ArrayBuffer(30));lh.setUint32(0,0x04034b50,true);lh.setUint16(4,20,true);lh.setUint16(6,0x0800,true);lh.setUint16(8,method,true);lh.setUint32(14,crc,true);lh.setUint32(18,body.length,true);lh.setUint32(22,d.length,true);lh.setUint16(26,name.length,true);
    const ch=new DataView(new ArrayBuffer(46));ch.setUint32(0,0x02014b50,true);ch.setUint16(4,20,true);ch.setUint16(6,20,true);ch.setUint16(8,0x0800,true);ch.setUint16(10,method,true);ch.setUint32(16,crc,true);ch.setUint32(20,body.length,true);ch.setUint32(24,d.length,true);ch.setUint16(28,name.length,true);ch.setUint32(42,off,true);
    parts.push(new Uint8Array(lh.buffer),name,body);central.push(new Uint8Array(ch.buffer),name);off+=30+name.length+body.length}
  const cdSize=central.reduce((n,x)=>n+x.length,0),end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,entries.length,true);end.setUint16(10,entries.length,true);end.setUint32(12,cdSize,true);end.setUint32(16,off,true);
  const all=parts.concat(central,[new Uint8Array(end.buffer)]),out=new Uint8Array(all.reduce((n,x)=>n+x.length,0));let p=0;all.forEach(x=>{out.set(x,p);p+=x.length});return out}

/* ---------- opening a file ---------- */
const isPkg=x=>x&&typeof x==='object'&&(x.format===FORMAT||x.format==='story-forge-bundle');
function decodeJSON(u8){let t=new TextDecoder().decode(u8);if(t.charCodeAt(0)===0xFEFF)t=t.slice(1);return JSON.parse(t)}
/* open(bytes, name) -> {ok, pkg, files, container:'sfstory'|'zip'|'json', base, reason}. base = folder holding story.json inside a ZIP. */
async function open(buf,name){try{const u8=buf instanceof Uint8Array?buf:new Uint8Array(buf);if(!u8.length)return{ok:false,reason:'This file is empty.'};
    const zip=u8[0]===0x50&&u8[1]===0x4B;
    if(!zip){if(u8.length>MAX_JSON)return{ok:false,reason:'This JSON package is larger than 40 MB. Use a .sfstory archive for large sources.'};
      let pkg;try{pkg=decodeJSON(u8)}catch(e){return{ok:false,reason:/\.sfstory$/i.test(name||'')?'This .sfstory file is damaged: it is neither a ZIP archive nor JSON.':'This file is not a story package (it isn’t valid JSON or a ZIP archive).'}}
      if(!isPkg(pkg))return{ok:false,reason:pkg&&pkg.format?'This is a “'+String(pkg.format).slice(0,60)+'” file, not a story package.':'This JSON file is not a story package (no "format": "story-forge-package").'};
      return{ok:true,pkg,files:new Map(),container:'json',base:''}}
    const all=await readZip(u8);let base=null,pkg=null;
    const cands=[...all.keys()].filter(k=>/\.json$/i.test(k)&&k.split('/').length<=2).sort((a,b)=>(/(^|\/)story\.json$/i.test(b)-/(^|\/)story\.json$/i.test(a))||a.split('/').length-b.split('/').length);
    for(const k of cands){if(all.get(k).length>MAX_JSON)continue;let x;try{x=decodeJSON(all.get(k))}catch(e){continue}if(isPkg(x)){pkg=x;base=k.includes('/')?k.slice(0,k.lastIndexOf('/')+1):'';break}}
    if(!pkg)return{ok:false,reason:'No story package was found in this archive. It needs a story.json with "format": "story-forge-package".'};
    const files=new Map();for(const [k,v] of all)if(k.startsWith(base)&&k!==base+'story.json')files.set(k.slice(base.length),v);
    return{ok:true,pkg,files,container:/\.sfstory$/i.test(name||'')?'sfstory':'zip',base}}
  catch(e){return{ok:false,reason:String(e&&e.message||e)}}}

/* ---------- embedded files ---------- */
function b64(s){if(typeof atob==='function'){const b=atob(s),u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u}return new Uint8Array(Buffer.from(s,'base64'))}
function mimeOf(name,u8){if(u8&&u8.length>12){if(u8[0]===0x89&&u8[1]===0x50)return'image/png';if(u8[0]===0xFF&&u8[1]===0xD8)return'image/jpeg';if(u8[0]===0x47&&u8[1]===0x49)return'image/gif';if(u8[8]===0x57&&u8[9]===0x45&&u8[10]===0x42&&u8[11]===0x50)return'image/webp';if(u8[0]===0x25&&u8[1]===0x50)return'application/pdf';if(u8[0]===0x50&&u8[1]===0x4B)return'application/epub+zip'}
  const m=String(name||'').toLowerCase().match(/\.([a-z0-9]+)$/);return{png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',pdf:'application/pdf',epub:'application/epub+zip',json:'application/json'}[m&&m[1]]||'text/plain'}
/* dataFile(pkg, files, ref) -> {bytes, mime, name} | null. ref: a path inside the archive, or a data: URL (JSON packages). */
function dataFile(pkg,files,ref){if(!ref)return null;ref=String(ref);
  const m=ref.match(/^data:([a-z0-9.+\/-]+)(;[^,]*)?,(.*)$/is);if(m){let bytes;try{bytes=/;base64/i.test(m[2]||'')?b64(m[3]):new TextEncoder().encode(decodeURIComponent(m[3]))}catch(e){return null}return{bytes,mime:m[1].toLowerCase(),name:'inline'}}
  const p=cleanPath(ref);if(!p||!files||!files.has(p))return null;const bytes=files.get(p);return{bytes,mime:mimeOf(p,bytes),name:p.split('/').pop()}}
const imgOk=f=>f&&/^image\/(png|jpeg|webp|gif)$/.test(f.mime)&&f.bytes.length<=MAX_IMG;

/* ---------- validation ---------- */
function bundleView(pkg){const v=Object.assign({},pkg);delete v.sources;delete v.references;delete v.art;delete v.history;delete v.snapshot;return v}
function textish(pkg){try{return JSON.stringify(bundleView(pkg))}catch(e){return''}}
function validate(pkg,files){files=files||new Map();const I=[],W=[];if(!isPkg(pkg))return{ok:false,issues:['not a story package'],warnings:[]};
  if(pkg.format===FORMAT&&pkg.version!==VERSION)I.push('version must be '+VERSION+' (this Story Forge reads story-forge-package version 1)');
  const view=Object.assign(bundleView(pkg),{format:'story-forge-bundle',version:1});
  const v=B().validate(view,{package:true,maxBytes:MAX_JSON});
  v.issues.filter(x=>!/^format must be|^version must be/.test(x)).forEach(x=>I.push(x));v.warnings.forEach(x=>W.push(x));
  if(B().CRED.test(textish(pkg)))I.push('contains something that looks like an API key: remove it');
  // sources
  const sid=new Set(),eid=new Set(arr(pkg.events).map(e=>e&&e.id)),stid=new Set(arr(pkg.progression&&pkg.progression.stages).map(g=>g&&g.id));
  arr(pkg.sources).forEach((s,i)=>{const w='sources['+i+']';if(!s||typeof s!=='object'){I.push(w+' must be an object');return}
    if(!B().ID.test(String(s.id||'')))I.push(w+'.id is missing or invalid');else if(sid.has(s.id))I.push(w+'.id '+s.id+' is used twice');else sid.add(s.id);
    if(!str(s.title,200))I.push(w+'.title is required');if(s.origin&&!ORIGINS.includes(s.origin))I.push(w+'.origin must be canon, original or secondary');
    if(s.kind&&!['novel','screenplay','notes','wiki','transcript','other'].includes(s.kind))I.push(w+'.kind must be novel, screenplay, notes, wiki, transcript or other');
    const has=[s.file!=null,s.text!=null,s.chapters!=null].filter(Boolean).length;if(has!==1)I.push(w+' needs exactly one of file, text or chapters');
    if(s.file!=null){const f=dataFile(pkg,files,s.file);if(!f)I.push(w+'.file "'+String(s.file).slice(0,80)+'" is not in the package');else if(!/^data:/.test(s.file)&&!SRC_EXT.test(s.file))I.push(w+'.file must be .epub, .pdf, .txt, .md, .fountain, .fdx or .json')}
    if(s.text!=null&&!str(s.text,1))I.push(w+'.text is empty');
    if(s.chapters!=null){if(!Array.isArray(s.chapters)||!s.chapters.length)I.push(w+'.chapters must be a non-empty list');else s.chapters.forEach((c,j)=>{if(!c||!str(c.text,1))I.push(w+'.chapters['+j+'].text is empty')})}
    if(s.unlock){const ctx={at:(x,where)=>{if(!Number.isInteger(x)||x<0)I.push(where+' must be a timeline position (whole number)')},eid,sid:stid};unlockCheck(s.unlock,w+'.unlock',I,ctx)}
    if(s.analyze!=null&&!['none','offer'].includes(s.analyze))I.push(w+'.analyze must be none or offer')});
  arr(pkg.references).forEach((r,i)=>{const w='references['+i+']';if(!r||!/^https:\/\/[^\s]+$/i.test(String(r.url||'')))I.push(w+'.url must be an https link');if(r&&r.origin&&!ORIGINS.includes(r.origin))I.push(w+'.origin must be canon, original or secondary')});
  // artwork
  const A=pkg.art||{};if(pkg.art!=null&&(typeof A!=='object'||Array.isArray(A)))I.push('art must be an object');
  if(A.cover!=null){const f=dataFile(pkg,files,A.cover);if(!f)I.push('art.cover "'+String(A.cover).slice(0,80)+'" is not in the package');else if(!imgOk(f))I.push('art.cover must be a PNG, JPEG, WebP or GIF image under 12 MB')}
  const cids=new Set(arr(pkg.characters).map(c=>c&&c.id));Object.entries(A.characters||{}).forEach(([k,ref])=>{if(!cids.has(k))I.push('art.characters.'+k+' is not a character id');const f=dataFile(pkg,files,ref);if(!f)I.push('art.characters.'+k+' "'+String(ref).slice(0,80)+'" is not in the package');else if(!imgOk(f))I.push('art.characters.'+k+' must be a PNG, JPEG, WebP or GIF image under 12 MB')});
  if(Object.keys(A.characters||{}).length>11)W.push('only the first 11 character pictures are used (a story holds 12 pictures)');
  // history
  const H=pkg.history;if(H!=null){const list=histList(pkg,files);if(!list)I.push('history must be {"playthroughs":[...]} or a file reference');else list.forEach((se,i)=>{if(!se||typeof se.id!=='string'||!Array.isArray(se.turns)||se.turns.some(t=>!t||!['user','ai'].includes(t.role)||typeof t.text!=='string'))I.push('history.playthroughs['+i+'] is not a valid playthrough')});
    if(list&&list.length>100)I.push('history has more than 100 playthroughs')}
  if(H!=null){let t='';try{t=JSON.stringify(histList(pkg,files)||[])}catch(e){}if(B().CRED.test(t))I.push('history contains something that looks like an API key: remove it')}
  /* authoring check: stages that need only other stages (no position, event, stat or manual) all open at the start, in a chain */
  {const ST=arr(pkg.progression&&pkg.progression.stages).filter(g=>g&&g.id),r=new Set(ST.filter(g=>!g.unlock).map(g=>g.id)),auto=[];
    for(let k=0,ch=true;ch&&k<60;k++){ch=false;for(const g of ST){const un=g.unlock;if(r.has(g.id)||!un||un.manual===true||un.at!=null||arr(un.events).length||arr(un.stats).length)continue;if(arr(un.stages).every(x=>r.has(x))){r.add(g.id);auto.push(g.id);ch=true}}}
    if(auto.length)W.push('progression stages '+auto.join(', ')+' are reached at the start: each needs only earlier stages, which are reached at the start too. Add "manual": true to stages the player earns in the story, or a position, event or stat condition')}
  /* authoring check: a locked character named in content that is NOT locked reaches the narrator before the character does */
  const lockedNames=arr(pkg.characters).filter(c=>c&&c.unlock).flatMap(c=>[c.name,...arr(c.aliases)].filter(x=>x&&String(x).length>2).map(n=>({c:c.name,n:String(n)})));
  if(lockedNames.length){const re=lockedNames.map(x=>({c:x.c,r:new RegExp('(^|[^\\p{L}])'+x.n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'($|[^\\p{L}])','iu')}));const seen=new Set();
    const scan=(text,where)=>{const t=String(text||'');for(const x of re)if(x.r.test(t)&&!seen.has(x.c+where)){seen.add(x.c+where);W.push(where+' names '+x.c+', who is locked: the narrator sees this before '+x.c+' unlocks (lock it too, or reword it)')}};
    arr(pkg.facts).forEach(f=>{if(f&&!f.unlock)scan(f.title+' '+f.text,'facts '+f.id)});arr(pkg.events).forEach(e=>{if(e&&!e.unlock)scan(e.title+' '+e.summary,'events '+e.id)});
    arr(pkg.characters).forEach(c=>{if(c&&!c.unlock)scan([c.background,c.personality,c.appearance,c.abilities,...arr(c.relationships).map(r=>r&&r.note)].join(' '),'characters '+c.id)});
    arr(pkg.bible).forEach((v,i)=>{if(v&&!v.unlock)arr(v.sections).forEach((s,j)=>{if(s&&!s.unlock)scan(s.title+' '+s.text,'bible['+i+'].sections['+j+']')})});
    arr(pkg.memory&&pkg.memory.notes).forEach((n,i)=>{if(n&&!n.unlock)scan(n.text,'memory.notes['+i+']')});
    const S=pkg.story||{};scan(S.opening,'story.opening');scan(S.prompt,'story.prompt');arr(S.narratorRules).forEach((t,i)=>scan(t,'story.narratorRules['+i+']'))}
  return{ok:!I.length,issues:I,warnings:W}}
function unlockCheck(x,where,I,ctx){if(typeof x!=='object'||Array.isArray(x)){I.push(where+' must be an object');return}
  if(x.at!=null)ctx.at(x.at,where+'.at');arr(x.events).forEach(e=>{if(!ctx.eid.has(e))I.push(where+'.events "'+e+'" is not an event id')});arr(x.stages).forEach(e=>{if(!ctx.sid.has(e))I.push(where+'.stages "'+e+'" is not a progression stage id')})}
function histList(pkg,files){const H=pkg.history;if(H==null)return[];if(H&&Array.isArray(H.playthroughs))return H.playthroughs;
  const ref=typeof H==='string'?H:H&&H.file;if(!ref)return null;const f=dataFile(pkg,files,ref);if(!f)return null;try{const x=decodeJSON(f.bytes);return Array.isArray(x)?x:arr(x&&x.playthroughs)}catch(e){return null}}

/* counts(pkg, files) -> what the import preview shows. bytes are what will be stored on the device (approximate). */
function counts(pkg,files){files=files||new Map();const C=arr(pkg.characters),F=arr(pkg.facts),E=arr(pkg.events),by=(L,f)=>L.reduce((m,x)=>{const k=f(x);m[k]=(m[k]||0)+1;return m},{});
  const org=x=>ORIGINS.includes(x&&x.origin)?x.origin:'canon',corg=c=>c&&c.kind==='original'?'original':org(c);
  const gated=[...C,...F,...E,...arr(pkg.memory&&pkg.memory.notes),...arr(pkg.sources),...arr(pkg.progression&&pkg.progression.stages).filter(g=>g&&g.unlock)].filter(x=>x&&x.unlock).length+arr(pkg.bible).reduce((n,v)=>n+(v&&v.unlock?arr(v.sections).length:arr(v&&v.sections).filter(s=>s&&s.unlock).length),0);
  let text=0;try{text=JSON.stringify(bundleView(pkg)).length*2}catch(e){}
  const src=arr(pkg.sources).map(s=>{const f=s.file!=null?dataFile(pkg,files,s.file):null,size=f?f.bytes.length:s.text!=null?String(s.text).length:JSON.stringify(s.chapters||[]).length;
    return{id:s.id,title:str(s.title,200),kind:s.kind||null,origin:org(s),format:f?(String(s.file).match(/\.([a-z0-9]+)$/i)||[])[1]||f.mime:s.chapters?'chapters':'text',size,gated:!!s.unlock,analyze:s.analyze==='offer'}});
  const A=pkg.art||{},imgs=[A.cover,...Object.values(A.characters||{})].filter(Boolean).map(r=>dataFile(pkg,files,r)).filter(Boolean);
  const hist=histList(pkg,files)||[];
  const sourceBytes=src.reduce((n,s)=>n+(s.format==='pdf'||s.format==='epub'?Math.round(s.size*0.6):s.size*2),0),imageBytes=imgs.reduce((n,f)=>n+Math.round(f.bytes.length*1.4),0);
  return{timeline:arr(pkg.timeline).length,volumes:arr(pkg.bible).length,sections:arr(pkg.bible).reduce((n,v)=>n+arr(v&&v.sections).length,0),
    characters:C.length,charactersBy:by(C,corg),facts:F.length,factsBy:by(F,org),events:E.length,eventsBy:by(E,org),relationships:C.reduce((n,c)=>n+arr(c&&c.relationships).length,0),
    notes:arr(pkg.memory&&pkg.memory.notes).length+arr(pkg.story&&pkg.story.narratorRules).length+(pkg.story&&pkg.story.prompt?1:0),stages:arr(pkg.progression&&pkg.progression.stages).length,gated,
    sources:src,references:arr(pkg.references).length,images:imgs.length,playthroughs:hist.length,turns:hist.reduce((n,s)=>n+arr(s&&s.turns).length,0),
    bytes:{text,sources:sourceBytes,images:imageBytes,history:hist.length?JSON.stringify(hist).length*2:0,total:text+sourceBytes+imageBytes+(hist.length?JSON.stringify(hist).length*2:0)}}}

/* ---------- prerequisite gates ---------- */
/* gates(u, ctx) -> {locked, reached, open}. ctx: {pos: story chapter, happened: Set(universe event ids), stats: {name: number},
   open: [gate keys already unlocked in this playthrough (sticky)], manual: [gate keys or stage ids the player unlocked by hand]}.
   A stage is reached when its own conditions hold (or by hand); everything gated stays locked until all its conditions hold. Once a gate
   opens it stays open for that playthrough (rewinding restores the earlier state through the reply snapshots). */
function gates(u,ctx){ctx=ctx||{};const G=(u&&u.gates)||{},open=new Set(arr(ctx.open).concat(arr(ctx.manual))),happened=ctx.happened instanceof Set?ctx.happened:new Set(arr(ctx.happened)),stats=ctx.stats||{},pos=Number(ctx.pos)||0;
  const manual=new Set(arr(ctx.manual)),reached=new Set(arr(u&&u.stages).filter(g=>open.has(g.gate)||open.has('stage:'+g.id)||manual.has(g.id)).map(g=>g.id));
  /* manual:true = only when the player marks it (Story milestones) or unlocks it by hand; the other conditions still apply to stages */
  const meets=(un,key,sid)=>{if(!un)return true;if(un.manual&&!(open.has(key)||(sid&&manual.has(sid))))return false;if(un.at!=null&&pos<un.at)return false;if(arr(un.events).some(e=>!happened.has(e)))return false;if(arr(un.stages).some(s=>!reached.has(s)))return false;
    return arr(un.stats).every(t=>{const k=t.n in stats?t.n:Object.keys(stats).find(x=>x.toLowerCase()===String(t.n).toLowerCase()),v=Number(k!=null?stats[k]:NaN);if(!Number.isFinite(v))return false;return(t.min==null||v>=t.min)&&(t.max==null||v<=t.max)})};
  // stages may depend on other stages: repeat until nothing changes
  for(let k=0,changed=true;changed&&k<50;k++){changed=false;for(const g of arr(u&&u.stages))if(!reached.has(g.id)){const gg=G[g.gate];if(!gg||meets(gg.unlock,g.gate,g.id)){reached.add(g.id);open.add(g.gate);changed=true}}}
  const locked=new Set();for(const [key,g] of Object.entries(G)){if(open.has(key))continue;if(g.kind==='stage'){const id=key.slice(6);if(reached.has(id))open.add(key);else locked.add(key);continue}if(meets(g.unlock,key))open.add(key);else locked.add(key)}
  return{locked,reached,open}}
/* prereqMet(u, ctx, stageId): are a stage's conditions other than manual met? (Story milestones only offers "Mark reached" then.) */
function prereqMet(u,ctx,sid){const g=arr(u&&u.stages).find(x=>x.id===sid),gg=g&&u.gates&&u.gates[g.gate];if(!gg)return true;const un=Object.assign({},gg.unlock,{manual:false}),G2=Object.assign({},u.gates,{[g.gate]:Object.assign({},gg,{unlock:un})});return gates(Object.assign({},u,{gates:G2}),ctx).reached.has(sid)}

root.SFPack=Object.freeze({FORMAT,VERSION,ORIGINS,open,validate,counts,gates,prereqMet,readZip,writeZip,dataFile,mimeOf,crc32,histList,cleanPath,MAX_JSON,MAX_IMG});
})(typeof window!=='undefined'?window:globalThis);
