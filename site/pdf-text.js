/* Story Forge PDF text extraction (v125, Anna 2026-11-28: "please build a pdf import" for screenplay PDFs).
 * Dependency-free and on-device: reads the PDF's objects (classic and compressed object streams), inflates FlateDecode streams with the
 * browser's DecompressionStream, decrypts files protected only by permissions (empty user password: RC4, AES-128, AES-256), walks the
 * page tree in order, decodes text with each font's ToUnicode map or simple encoding, and rebuilds lines from text positions.
 * Repeated page headers/footers ("FOR YOUR CONSIDERATION", page numbers, CONTINUED) are removed. Scanned PDFs (images only) have no text
 * and are reported as such. Nothing leaves the device.
 *   SFPdf.extract(arrayBuffer, {signal, onProgress}) -> Promise<{pages:[string], text, encrypted}>  (throws Error with a readable reason) */
(function(root){
'use strict';
const WS=new Set([0,9,10,12,13,32]),DELIM=new Set([40,41,60,62,91,93,123,125,47,37]);
const isWS=c=>WS.has(c),isDelim=c=>DELIM.has(c);
const latin1=b=>{let s='';for(let i=0;i<b.length;i+=0x8000)s+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000));return s};
const bytesOf=s=>{const b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i)&255;return b};
class Ref{constructor(n,g){this.n=n;this.g=g}}
class Name{constructor(v){this.v=v}}

/* ---------- object parser ---------- */
function Lexer(b,pos){this.b=b;this.p=pos||0}
Lexer.prototype.skip=function(){const b=this.b;for(;;){while(this.p<b.length&&isWS(b[this.p]))this.p++;if(b[this.p]===37){while(this.p<b.length&&b[this.p]!==10&&b[this.p]!==13)this.p++}else break}};
Lexer.prototype.token=function(){this.skip();const b=this.b;if(this.p>=b.length)return null;const c=b[this.p];
  if(c===47){let s='';this.p++;while(this.p<b.length&&!isWS(b[this.p])&&!isDelim(b[this.p])){if(b[this.p]===35){s+=String.fromCharCode(parseInt(String.fromCharCode(b[this.p+1],b[this.p+2]),16));this.p+=3}else s+=String.fromCharCode(b[this.p++])}return new Name(s)}
  if(c===40){this.p++;let depth=1;const out=[];while(this.p<b.length){let ch=b[this.p++];if(ch===92){ch=b[this.p++];const m={110:10,114:13,116:9,98:8,102:12,40:40,41:41,92:92};if(m[ch]!==undefined)out.push(m[ch]);else if(ch>=48&&ch<=55){let o=ch-48;for(let k=0;k<2&&b[this.p]>=48&&b[this.p]<=55;k++)o=o*8+(b[this.p++]-48);out.push(o&255)}else if(ch===13){if(b[this.p]===10)this.p++}else if(ch!==10)out.push(ch);continue}
      if(ch===40)depth++;else if(ch===41&&--depth===0)break;out.push(ch)}return{str:Uint8Array.from(out)}}
  if(c===60){if(b[this.p+1]===60){this.p+=2;return'<<'}this.p++;let h='';while(this.p<b.length&&b[this.p]!==62){if(!isWS(b[this.p]))h+=String.fromCharCode(b[this.p]);this.p++}this.p++;if(h.length%2)h+='0';const o=new Uint8Array(h.length/2);for(let i=0;i<o.length;i++)o[i]=parseInt(h.substr(i*2,2),16)||0;return{str:o,hex:true}}
  if(c===62&&b[this.p+1]===62){this.p+=2;return'>>'}
  if(c===91||c===93||c===123||c===125){this.p++;return String.fromCharCode(c)}
  let s='';while(this.p<b.length&&!isWS(b[this.p])&&!isDelim(b[this.p]))s+=String.fromCharCode(b[this.p++]);if(!s){this.p++;return this.token()}
  if(/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s))return Number(s);return{op:s}};
Lexer.prototype.value=function(t){if(t===undefined)t=this.token();if(t==='<<'){const d={};for(;;){const k=this.token();if(k===null||k==='>>')break;if(!(k instanceof Name))continue;d[k.v]=this.value()}return d}
  if(t==='['){const a=[];for(;;){this.skip();if(this.b[this.p]===93){this.p++;break}const v=this.value();if(v===null)break;a.push(v)}return a}
  if(typeof t==='number'){const save=this.p,t2=this.token();if(typeof t2==='number'&&Number.isInteger(t)){const save2=this.p,t3=this.token();if(t3&&t3.op==='R')return new Ref(t,t2);this.p=save2}this.p=save;return t}
  if(t&&t.op==='true')return true;if(t&&t.op==='false')return false;if(t&&t.op==='null')return null;return t};

/* ---------- crypto (empty user password) ---------- */
function md5(data){const K=new Int32Array(64),S=[7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  for(let i=0;i<64;i++)K[i]=Math.floor(Math.abs(Math.sin(i+1))*4294967296)|0;const len=data.length,n=((len+8)>>6)+1,buf=new Uint8Array(n*64);buf.set(data);buf[len]=0x80;const bits=len*8;buf[n*64-8]=bits&255;buf[n*64-7]=(bits>>>8)&255;buf[n*64-6]=(bits>>>16)&255;buf[n*64-5]=(bits>>>24)&255;
  let a0=0x67452301,b0=0xefcdab89|0,c0=0x98badcfe|0,d0=0x10325476;const M=new Int32Array(16);
  for(let o=0;o<buf.length;o+=64){for(let i=0;i<16;i++)M[i]=buf[o+i*4]|(buf[o+i*4+1]<<8)|(buf[o+i*4+2]<<16)|(buf[o+i*4+3]<<24);let A=a0,B=b0,C=c0,D=d0;
    for(let i=0;i<64;i++){let F,g;if(i<16){F=(B&C)|(~B&D);g=i}else if(i<32){F=(D&B)|(~D&C);g=(5*i+1)%16}else if(i<48){F=B^C^D;g=(3*i+5)%16}else{F=C^(B|~D);g=(7*i)%16}F=(F+A+K[i]+M[g])|0;A=D;D=C;C=B;B=(B+((F<<S[i])|(F>>>(32-S[i]))))|0}
    a0=(a0+A)|0;b0=(b0+B)|0;c0=(c0+C)|0;d0=(d0+D)|0}
  const out=new Uint8Array(16);[a0,b0,c0,d0].forEach((v,i)=>{out[i*4]=v&255;out[i*4+1]=(v>>>8)&255;out[i*4+2]=(v>>>16)&255;out[i*4+3]=(v>>>24)&255});return out}
function rc4(key,data){const s=new Uint8Array(256);for(let i=0;i<256;i++)s[i]=i;for(let i=0,j=0;i<256;i++){j=(j+s[i]+key[i%key.length])&255;[s[i],s[j]]=[s[j],s[i]]}
  const out=new Uint8Array(data.length);for(let k=0,i=0,j=0;k<data.length;k++){i=(i+1)&255;j=(j+s[i])&255;[s[i],s[j]]=[s[j],s[i]];out[k]=data[k]^s[(s[i]+s[j])&255]}return out}
const PAD=Uint8Array.from([0x28,0xBF,0x4E,0x5E,0x4E,0x75,0x8A,0x41,0x64,0x00,0x4E,0x56,0xFF,0xFA,0x01,0x08,0x2E,0x2E,0x00,0xB6,0xD0,0x68,0x3E,0x80,0x2F,0x0C,0xA9,0xFE,0x64,0x53,0x69,0x7A]);
const cat=(...a)=>{const n=a.reduce((x,y)=>x+y.length,0),o=new Uint8Array(n);let p=0;a.forEach(x=>{o.set(x,p);p+=x.length});return o};
async function aesCbc(key,data){if(data.length<32)return new Uint8Array(0);const iv=data.slice(0,16),k=await crypto.subtle.importKey('raw',key,'AES-CBC',false,['decrypt']);try{return new Uint8Array(await crypto.subtle.decrypt({name:'AES-CBC',iv},k,data.slice(16)))}catch(e){return new Uint8Array(0)}}
async function sha(name,d){return new Uint8Array(await crypto.subtle.digest(name,d))}
async function aesEcbFirst(key,block){/* AES-CBC with zero IV on one block = ECB */const k=await crypto.subtle.importKey('raw',key,'AES-CBC',false,['encrypt']);return new Uint8Array(await crypto.subtle.encrypt({name:'AES-CBC',iv:new Uint8Array(16)},k,block)).slice(0,block.length)}
/* R6 hash (ISO 32000-2 algorithm 2.B) with an empty password. */
async function hash2B(pwd,salt,u){let K=await sha('SHA-256',cat(pwd,salt,u));for(let r=0;;r++){const k1=cat(pwd,K,u),k64=new Uint8Array(k1.length*64);for(let i=0;i<64;i++)k64.set(k1,i*k1.length);
    const key=await crypto.subtle.importKey('raw',K.slice(0,16),'AES-CBC',false,['encrypt']),E=new Uint8Array(await crypto.subtle.encrypt({name:'AES-CBC',iv:K.slice(16,32)},key,k64)).slice(0,k64.length);
    let m=0;for(let i=0;i<16;i++)m+=E[i];m%=3;K=await sha(m===0?'SHA-256':m===1?'SHA-384':'SHA-512',E);if(r>=63&&E[E.length-1]<=r-32)break}return K.slice(0,32)}
async function makeDecryptor(enc,id0,get){const V=enc.V||0,R=enc.R||2,str=x=>x&&x.str?x.str:new Uint8Array(0);
  if(!enc.Filter||enc.Filter.v!=='Standard')throw Error('This PDF uses a protection method Story Forge can’t open.');
  let method='rc4',keyLen=(enc.Length||40)/8;
  if(V===4){const cf=enc.CF&&enc.StmF&&enc.CF[enc.StmF.v];method=cf&&cf.CFM&&cf.CFM.v==='AESV2'?'aes':cf&&cf.CFM&&cf.CFM.v==='None'?'none':'rc4';keyLen=cf&&cf.Length?(cf.Length>32?cf.Length/8:cf.Length):16}
  if(V===5){const U=str(enc.U),UE=str(enc.UE);let key;
    if(R>=6){const h=await hash2B(new Uint8Array(0),U.slice(32,40),new Uint8Array(0));if(!eq(h,U.slice(0,32)))throw Error('This PDF needs a password to open.');const ik=await hash2B(new Uint8Array(0),U.slice(40,48),new Uint8Array(0));key=await aesNoIv(ik,UE)}
    else{const h=await sha('SHA-256',U.slice(32,40));if(!eq(h,U.slice(0,32)))throw Error('This PDF needs a password to open.');key=await aesNoIv(await sha('SHA-256',U.slice(40,48)),UE)}
    return{decrypt:async(n,g,d)=>aesCbc(key,d)}}
  const O=str(enc.O),P=enc.P|0,pb=Uint8Array.from([P&255,(P>>>8)&255,(P>>>16)&255,(P>>>24)&255]);
  let k=md5(cat(PAD,O.slice(0,32),pb,id0,R>=4&&enc.EncryptMetadata===false?Uint8Array.from([255,255,255,255]):new Uint8Array(0)));
  if(R>=3)for(let i=0;i<50;i++)k=md5(k.slice(0,keyLen));k=k.slice(0,R===2?5:keyLen);
  // check the empty user password
  const U=str(enc.U);let ok;if(R===2)ok=eq(rc4(k,PAD),U.slice(0,32));else{let x=rc4(k,md5(cat(PAD,id0)));for(let i=1;i<=19;i++)x=rc4(k.map(v=>v^i),x);ok=eq(x,U.slice(0,16))}
  if(!ok)throw Error('This PDF needs a password to open.');
  return{decrypt:async(n,g,d)=>{if(method==='none')return d;const ok2=cat(k,Uint8Array.from([n&255,(n>>8)&255,(n>>16)&255,g&255,(g>>8)&255]),method==='aes'?Uint8Array.from([0x73,0x41,0x6c,0x54]):new Uint8Array(0)),kk=md5(ok2).slice(0,Math.min(k.length+5,16));
    return method==='aes'?aesCbc(kk,d):rc4(kk,d)}}}
async function aesNoIv(key,data){const k=await crypto.subtle.importKey('raw',key,'AES-CBC',false,['decrypt']);/* CBC, zero IV, no padding: append a block that decrypts to valid padding */
  const enc=await crypto.subtle.importKey('raw',key,'AES-CBC',false,['encrypt']),pad=new Uint8Array(await crypto.subtle.encrypt({name:'AES-CBC',iv:data.slice(16,32)},enc,new Uint8Array(0)));
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-CBC',iv:new Uint8Array(16)},k,cat(data.slice(0,32),pad))).slice(0,32)}
const eq=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);

/* ---------- streams ---------- */
async function inflate(data){for(const fmt of['deflate','deflate-raw']){const src=fmt==='deflate-raw'?data.slice(2):data;try{const ds=new DecompressionStream(fmt),w=ds.writable.getWriter();w.write(src).catch(()=>{});w.close().catch(()=>{});
      const r=ds.readable.getReader(),chunks=[];try{for(;;){const{done,value}=await r.read();if(done)break;chunks.push(value)}}catch(e){if(!chunks.length)continue}return cat(...chunks)}catch(e){}}return new Uint8Array(0)}
function a85(d){const s=latin1(d).replace(/\s+/g,'').replace(/^<~/,'').replace(/~>.*$/,''),out=[];let g=[];const flush=n=>{while(g.length<5)g.push(84);let v=0;for(const c of g)v=v*85+(c-33);for(let i=3;i>=4-n;i--)out.push((v>>>(i*8))&255);g=[]};
  for(const ch of s){if(ch==='z'&&!g.length){out.push(0,0,0,0);continue}g.push(ch.charCodeAt(0));if(g.length===5)flush(4)}if(g.length)flush(g.length-1);return Uint8Array.from(out)}

/* ---------- glyph names and simple encodings ---------- */
const WIN={128:'€',130:'‚',131:'ƒ',132:'„',133:'…',134:'†',135:'‡',136:'ˆ',137:'‰',138:'Š',139:'‹',140:'Œ',142:'Ž',145:'‘',146:'’',147:'“',148:'”',149:'•',150:'–',151:'—',152:'˜',153:'™',154:'š',155:'›',156:'œ',158:'ž',159:'Ÿ'};
const STD={39:'’',96:'‘',170:'“',186:'”',177:'–',208:'—',188:'…'};
const GLYPH={space:' ',exclam:'!',quotedbl:'"',numbersign:'#',dollar:'$',percent:'%',ampersand:'&',quotesingle:"'",quoteright:'’',quoteleft:'‘',parenleft:'(',parenright:')',asterisk:'*',plus:'+',comma:',',hyphen:'-',minus:'-',period:'.',slash:'/',colon:':',semicolon:';',less:'<',equal:'=',greater:'>',question:'?',at:'@',bracketleft:'[',backslash:'\\',bracketright:']',underscore:'_',grave:'`',braceleft:'{',bar:'|',braceright:'}',asciitilde:'~',quotedblleft:'“',quotedblright:'”',endash:'–',emdash:'—',ellipsis:'…',bullet:'•',zero:'0',one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9',fi:'fi',fl:'fl',eacute:'é',egrave:'è',agrave:'à',ccedilla:'ç',odieresis:'ö',udieresis:'ü',adieresis:'ä',quotesinglbase:'‚',quotedblbase:'„',nbspace:' ',uni00A0:' '};
const glyph=n=>GLYPH[n]||(/^[A-Za-z]$/.test(n)?n:/^uni([0-9A-F]{4})/i.test(n)?String.fromCharCode(parseInt(n.slice(3,7),16)):/^u([0-9A-F]{4,6})$/i.test(n)?String.fromCodePoint(parseInt(n.slice(1),16)):/^[A-Za-z]\.\w+$/.test(n)?n[0]:'');
function cmapParse(s){const map=new Map();let bytes=1;const cs=s.match(/begincodespacerange([\s\S]*?)endcodespacerange/);if(cs){const m=cs[1].match(/<([0-9a-fA-F]+)>/);if(m)bytes=m[1].length/2}
  const u16=h=>{let o='';for(let i=0;i+4<=h.length;i+=4)o+=String.fromCharCode(parseInt(h.substr(i,4),16));if(h.length===2)o=String.fromCharCode(parseInt(h,16));return o};
  for(const blk of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))for(const m of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g))map.set(parseInt(m[1],16),u16(m[2]));
  for(const blk of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))for(const m of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)){const a=parseInt(m[1],16),b=parseInt(m[2],16);
    if(m[3][0]==='['){const items=[...m[3].matchAll(/<([0-9a-fA-F]*)>/g)].map(x=>u16(x[1]));for(let c=a;c<=b&&c-a<items.length;c++)map.set(c,items[c-a])}
    else{const h=m[3].slice(1,-1),base=parseInt(h.slice(-4)||'0',16),pre=u16(h.slice(0,-4));for(let c=a;c<=b&&c-a<65536;c++)map.set(c,pre+String.fromCharCode(base+c-a))}}
  return{map,bytes}}

/* ---------- document ---------- */
async function extract(buf,o){o=o||{};const B=new Uint8Array(buf),S=latin1(B);if(!/^%PDF-/.test(S.slice(0,1024).trimStart()))throw Error('This file is not a PDF.');
  const objs=new Map(),check=()=>{if(o.signal&&o.signal.aborted)throw Error('cancelled')};
  const re=/(\d+)\s+(\d+)\s+obj\b/g;let m;
  while((m=re.exec(S))){const n=+m[1],g=+m[2],L=new Lexer(B,re.lastIndex);let v;try{v=L.value()}catch(e){continue}L.skip();let stream=null;
    if(S.startsWith('stream',L.p)){let p=L.p+6;if(B[p]===13)p++;if(B[p]===10)p++;let len=v&&typeof v.Length==='number'?v.Length:-1,end=len>=0?p+len:-1;
      if(end<0||!S.startsWith('endstream',S.slice(end,end+20).search(/\S/)+end)){end=S.indexOf('endstream',p);while(end>p&&(B[end-1]===10||B[end-1]===13))end--}
      stream=B.subarray(p,end);re.lastIndex=end}
    objs.set(n,{n,g,v,stream})}
  if(!objs.size)throw Error('This PDF could not be read.');
  // trailer: classic trailer or the last cross-reference stream
  let trailer={};for(const t of S.matchAll(/trailer\s*<</g)){const L=new Lexer(B,t.index+7);const v=L.value();if(v&&typeof v==='object')trailer=Object.assign({},trailer,v)}
  for(const ob of objs.values())if(ob.v&&ob.v.Type&&ob.v.Type.v==='XRef')trailer=Object.assign({},ob.v,trailer.Root?trailer:{});
  let dec=null,encrypted=false;
  const deref=x=>x instanceof Ref?(objs.get(x.n)||{}).v:x;
  if(trailer.Encrypt){encrypted=true;const enc=deref(trailer.Encrypt),id=trailer.ID&&trailer.ID[0]&&trailer.ID[0].str||new Uint8Array(0);dec=await makeDecryptor(enc,id,deref);if(trailer.Encrypt instanceof Ref)objs.get(trailer.Encrypt.n).skipDecrypt=true}
  const streamData=async ob=>{if(!ob||!ob.stream)return new Uint8Array(0);if(ob.data)return ob.data;let d=ob.stream;
    if(dec&&!ob.inObjStm&&!ob.skipDecrypt&&!(ob.v&&ob.v.Type&&ob.v.Type.v==='XRef'))d=await dec.decrypt(ob.n,ob.g,d);
    let f=deref(ob.v&&ob.v.Filter);f=Array.isArray(f)?f.map(deref):f?[f]:[];
    for(const x of f){const nm=x&&x.v;if(nm==='FlateDecode'||nm==='Fl')d=await inflate(d);else if(nm==='ASCII85Decode'||nm==='A85')d=a85(d);else if(nm==='ASCIIHexDecode'||nm==='AHx'){const h=latin1(d).replace(/[^0-9a-fA-F]/g,'');d=Uint8Array.from(h.match(/../g)||[],x=>parseInt(x,16))}else return new Uint8Array(0)}
    ob.data=d;return d};
  // compressed object streams
  for(const ob of [...objs.values()])if(ob.v&&ob.v.Type&&ob.v.Type.v==='ObjStm'){const d=await streamData(ob),N=ob.v.N|0,first=ob.v.First|0,L=new Lexer(d,0),hdr=[];for(let i=0;i<N;i++){const a=L.token(),b=L.token();hdr.push([a,b])}
    hdr.forEach(([num,off])=>{if(objs.has(num)&&objs.get(num).v!==undefined&&!objs.get(num).fromStm)return;const L2=new Lexer(d,first+off);let v;try{v=L2.value()}catch(e){return}objs.set(num,{n:num,g:0,v,stream:null,fromStm:true})})}
  // pages in order
  let root=deref(trailer.Root);if(!root)for(const ob of objs.values())if(ob.v&&ob.v.Type&&ob.v.Type.v==='Catalog'){root=ob.v;break}
  const pages=[],seen=new Set();
  const walk=(node,inh,depth)=>{if(!node||depth>40)return;const n=deref(node);if(!n||typeof n!=='object')return;if(node instanceof Ref){if(seen.has(node.n))return;seen.add(node.n)}
    const res=n.Resources!==undefined?n.Resources:inh;if(n.Type&&n.Type.v==='Page'||(!n.Kids&&n.Contents)){pages.push({page:n,res});return}for(const k of (deref(n.Kids)||[]))walk(k,res,depth+1)};
  walk(root&&root.Pages,null,0);
  if(!pages.length)for(const ob of objs.values())if(ob.v&&ob.v.Type&&ob.v.Type.v==='Page')pages.push({page:ob.v,res:ob.v.Resources});
  if(!pages.length)throw Error('This PDF has no pages Story Forge can read.');
  // fonts
  const fontCache=new Map();
  const fontOf=async ref=>{const key=ref instanceof Ref?'r'+ref.n:null;if(key&&fontCache.has(key))return fontCache.get(key);const f=deref(ref)||{};let font={bytes:1,map:null,enc:{},std:false};
    const sub=f.Subtype&&f.Subtype.v;if(sub==='Type0')font.bytes=2;
    if(f.ToUnicode){const ob=f.ToUnicode instanceof Ref?objs.get(f.ToUnicode.n):null;const c=cmapParse(latin1(await streamData(ob)));if(c.map.size){font.map=c.map;font.bytes=sub==='Type0'?c.bytes||2:1}}
    const e=deref(f.Encoding);const base=e&&(e.v||(e.BaseEncoding&&e.BaseEncoding.v));font.std=base==='StandardEncoding'||(!base&&sub!=='TrueType');
    if(e&&e.Differences){let code=0;for(const x of deref(e.Differences)){if(typeof x==='number')code=x;else if(x instanceof Name){const g=glyph(x.v);if(g)font.enc[code]=g;code++}}}
    if(key)fontCache.set(key,font);return font};
  const decode=(font,s)=>{let out='';if(font.bytes===2){for(let i=0;i+1<s.length;i+=2){const c=(s[i]<<8)|s[i+1];out+=font.map&&font.map.has(c)?font.map.get(c):''}return out}
    for(const c of s){out+=font.map&&font.map.has(c)?font.map.get(c):font.enc[c]!==undefined?font.enc[c]:font.std&&STD[c]?STD[c]:WIN[c]||(c>=32?String.fromCharCode(c):'')}return out};
  // content
  const runContent=async(data,res,state,depth)=>{const L=new Lexer(data,0),ops=[];const fonts=deref(res&&deref(res).Font)||{},xo=deref(res&&deref(res).XObject)||{};
    for(;;){const t=L.token();if(t===null)break;
      if(t&&t.op){const op=t.op;
        if(op==='BI'){const i=latin1(data.subarray(L.p)).search(/\sID[\s]/);if(i<0)break;const e=latin1(data.subarray(L.p+i)).search(/\sEI(\s|$)/);L.p=L.p+i+(e<0?0:e+3);ops.length=0;continue}
        const a=ops.splice(0);
        if(op==='Tf'){const fr=fonts[a[0]&&a[0].v];state.font=fr?await fontOf(fr):{bytes:1,map:null,enc:{},std:false};state.size=a[1]||state.size}
        else if(op==='BT'){state.tx=0;state.ty=0;state.lx=0;state.ly=0}
        else if(op==='Td'||op==='TD'){state.lx+=a[0]||0;state.ly+=a[1]||0;state.tx=state.lx;state.ty=state.ly;if(op==='TD')state.lead=-(a[1]||0);state.moved=true}
        else if(op==='Tm'){state.lx=state.tx=a[4]||0;state.ly=state.ty=a[5]||0;state.scale=Math.abs(a[3]||1)||1;state.moved=true}
        else if(op==='TL'){state.lead=a[0]||0}
        else if(op==='T*'){state.ly-=state.lead||12;state.ty=state.ly;state.tx=state.lx;state.moved=true}
        else if(op==='cm'){state.cmy=(a[5]||0);state.moved=true}
        else if(op==='Tj'||op==="'"||op==='"'||op==='TJ'){if(op!=='Tj'&&op!=='TJ'){state.ly-=state.lead||12;state.ty=state.ly;state.moved=true}
          let txt='';const items=op==='TJ'?(Array.isArray(a[0])?a[0]:[]):[a[a.length-1]];for(const it of items){if(it&&it.str)txt+=decode(state.font||{bytes:1,enc:{}},it.str);else if(typeof it==='number'&&it<-180)txt+=' '}
          emit(state,txt)}
        else if(op==='Do'&&depth<4){const x=xo[a[0]&&a[0].v];const ob=x instanceof Ref?objs.get(x.n):null;if(ob&&ob.v&&ob.v.Subtype&&ob.v.Subtype.v==='Form'){await runContent(await streamData(ob),ob.v.Resources||res,state,depth+1)}}
        continue}
      ops.push(t==='['||t==='<<'?L.value(t):t)}};
  const emit=(st,txt)=>{if(!txt)return;const y=Math.round((st.ty+(st.cmy||0))*10)/10;
    if(st.line===null||Math.abs(y-st.lineY)>((st.size||10)*(st.scale||1))*0.4){if(st.line!==null){if(st.lineY-y>((st.size||10)*(st.scale||1))*1.8)st.lines.push('');st.lines.push(st.line)}st.line=txt;st.lineY=y;st.moved=false;st.lastX=st.tx}
    else{if(st.moved&&st.tx>st.lastX&&!/\s$/.test(st.line)&&!/^\s/.test(txt))st.line+=' ';st.line+=txt;st.moved=false;st.lastX=st.tx}};
  const out=[];
  for(let i=0;i<pages.length;i++){check();o.onProgress&&o.onProgress(i+1,pages.length);const pg=pages[i].page;let cs=deref(pg.Contents);cs=Array.isArray(cs)?cs:pg.Contents?[pg.Contents]:[];
    const parts=[];for(const c of cs){const ob=c instanceof Ref?objs.get(c.n):null;parts.push(await streamData(ob))}
    const st={lines:[],line:null,lineY:0,font:null,size:10,tx:0,ty:0,lx:0,ly:0,lead:12,scale:1};
    await runContent(cat(...parts.map(p=>cat(p,Uint8Array.from([10])))),pages[i].res,st,0);if(st.line!==null)st.lines.push(st.line);
    out.push(st.lines.map(l=>l.replace(/\s+$/,'')))}
  const clean=stripRepeats(out);const text=clean.map(p=>p.join('\n')).join('\n\n').replace(/\n{3,}/g,'\n\n').trim();
  if(text.replace(/\s/g,'').length<40)throw Error(encrypted?'This PDF is protected in a way Story Forge can’t read.':'This PDF has no selectable text (it may be scanned images). Use a text-based PDF or another format.');
  return{pages:clean.map(p=>p.join('\n')),text,encrypted}}
/* Lines that repeat on most pages (headers, footers, watermarks, page numbers, CONTINUED markers) are removed. */
function stripRepeats(pages){const key=l=>l.trim().toUpperCase().replace(/\d+/g,'#').replace(/\s+/g,' ');const count=new Map(),N=pages.length;
  pages.forEach(p=>{new Set(p.map(key)).forEach(k=>{if(k)count.set(k,(count.get(k)||0)+1)})});
  const noise=k=>/^\(?(CONTINUED|CONT'?D|MORE)\)?:?$/.test(k)||/^#\.?$/.test(k)||/^(PAGE )?#( OF #)?$/.test(k)||/^#[A-Z]?\.?$/.test(k);
  return pages.map(p=>p.filter(l=>{const k=key(l);return!(noise(k)||(N>=4&&count.get(k)>=Math.max(3,N*0.5)))}))}

root.SFPdf=Object.freeze({extract,stripRepeats,md5,rc4});
})(typeof window!=='undefined'?window:globalThis);
