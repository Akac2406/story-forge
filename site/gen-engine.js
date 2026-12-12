/* Narrative generation reliability (v132, Anna 2026-12-11: "automatic continuation, adaptive output budgets, supported thinking controls,
 * interrupted streaming recovery, incomplete chapter detection, and seamless continuation within the same chapter … Prevent repeated
 * paragraphs, duplicated events, unnecessary recaps, duplicate memory entries and uncontrolled retry loops … universal across all
 * stories and supported model providers"). Pure: no network, no storage, no DOM. The app's loop is genReply() in index.html.
 *
 *   classify({fin, text, expectMeta}) -> {complete, reason}      reason: length | interrupted | stalled | stopped | unfinished | empty
 *   join(prev, next) -> {text, added, dropped}                    seamless join: overlap at the seam and restarted paragraphs removed
 *   dedupe(text, previousReply) -> {text, removed}                repeated paragraphs inside a reply, and a recap of the previous reply
 *   continuation(messages, partial) -> messages                   the continue request (any OpenAI-compatible provider)
 *   budget({target, model, stats, think, provider}) -> tokens     output budget sized for the reply plus the model's usual thinking
 *   learn(stats, model, usage, visibleChars) -> stats             remember how much a model thinks (reasoning tokens)
 *   LIMITS                                                         hard caps that keep recovery from looping */
(function(root){
'use strict';
const LIMITS=Object.freeze({autoContinues:2,thinkRetries:1,minAdded:1,maxBudget:32000,minBudget:600});
const META=/\n?\s*\[\[META\]\]/;
const TERMINAL=/[.!?…"”’'*)\]—~:;>»」』]\s*$/;
const words=s=>String(s||'').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu,' ').split(/\s+/).filter(Boolean);
function shingles(s,n){const w=words(s),out=new Set();if(w.length<n){if(w.length)out.add(w.join(' '));return out}for(let i=0;i+n<=w.length;i++)out.add(w.slice(i,i+n).join(' '));return out}
/* similarity of two passages (0..1): share of the shorter one's 3-word runs found in the other */
function similar(a,b){const A=shingles(a,3),B=shingles(b,3);if(!A.size||!B.size)return 0;let k=0;const [S,L]=A.size<=B.size?[A,B]:[B,A];for(const x of S)if(L.has(x))k++;return k/S.size}
const paras=t=>String(t||'').split(/\n\s*\n/);
function visible(text){const t=String(text||''),m=t.match(META);return m?t.slice(0,m.index):t}
/* Is the reply finished? fin is the provider's finish_reason, or the app's own: interrupted (stream broke), stalled (watchdog), stopped (player). */
function classify(o){const fin=String(o.fin||''),text=String(o.text||''),vis=visible(text).trim();
  if(!vis)return{complete:false,reason:fin==='length'?'length':'empty'};
  if(fin==='length'||fin==='max_tokens')return{complete:false,reason:'length'};
  if(fin==='interrupted'||fin==='stalled'||fin==='stopped')return{complete:false,reason:fin};
  const hasMeta=META.test(text),ends=TERMINAL.test(vis);
  if(!fin&&!ends)return{complete:false,reason:'interrupted'};
  if(!ends&&o.expectMeta&&!hasMeta)return{complete:false,reason:'unfinished'};
  return{complete:true,reason:null}}
/* Join a continuation onto a partial reply. Drops: text repeated across the seam, and leading paragraphs that restart or recap what the
   partial already says. Keeps a mid-sentence or mid-word cut joined without a paragraph break. */
function join(prev,next){prev=String(prev||'');let n=String(next||'');const before=n.length;
  if(!prev.trim())return{text:n.replace(/^\s+/,''),added:n.trim().length,dropped:0};
  n=n.replace(/^\s*(\(?\s*continued\s*\)?|continuing[^\n]*:)\s*/i,'');
  // exact overlap at the seam (the model repeats the last words before continuing)
  const tail=prev.slice(-800).toLowerCase(),nn=n.replace(/^\s+/,''),nl=nn.toLowerCase();let cut=0;
  for(let k=Math.min(tail.length,nn.length,800);k>=12;k--){if(tail.endsWith(nl.slice(0,k))&&(k===nn.length||/[\s,.;:!?…]/.test(nn[k]||' ')||/\s/.test(nn[k-1]))){cut=k;break}}
  let rest=nn.slice(cut).replace(/^[ \t]+/,'');
  // restarted or recapped paragraphs at the start of the continuation
  const P=paras(prev).filter(x=>x.trim().length>=40),R=paras(rest);let drop=0;
  while(drop<R.length&&drop<4){const p=R[drop];if(p.trim().length<40)break;if(P.some(q=>similar(p,q)>=0.8))drop++;else break}
  if(drop)rest=R.slice(drop).join('\n\n').replace(/^\s+/,'');
  if(!rest.trim())return{text:prev,added:0,dropped:before};
  /* separator: none before punctuation, a space mid-sentence (cuts almost always fall between words), a paragraph break after a finished one */
  const ended=TERMINAL.test(prev.trimEnd()),base=prev.replace(/\s+$/,'');
  const sep=/^[,.;:!?…'’”)\]]/.test(rest)?'':!ended?' ':'\n\n';
  const text=base+sep+rest;
  return{text,added:text.length-prev.length,dropped:before-rest.length}}
/* Repeated paragraphs inside a reply (kept once) and a recap of the previous reply at its start (dropped). META is left alone. */
function dedupe(text,previous){let t=String(text||'');
  /* two memory blocks (one per fragment of a continued reply): keep the story before the first and the last, complete block */
  const all=[...t.matchAll(/\n?\s*\[\[META\]\]/g)];if(all.length>1)t=t.slice(0,all[0].index)+t.slice(all[all.length-1].index);
  const m=t.match(META),vis=m?t.slice(0,m.index):t,meta=m?t.slice(m.index):'';
  const P=paras(vis),out=[],prevP=paras(previous||'').filter(x=>x.trim().length>=60);let removed=0,lead=true;
  for(const p of P){const s=p.trim();if(s.length>=60){
      if(out.some(q=>q.trim().length>=60&&similar(s,q)>=0.9)){removed++;continue}
      if(lead&&prevP.length&&prevP.some(q=>similar(s,q)>=0.85)&&out.length<3){removed++;continue}}
    if(s)lead=false;out.push(p)}
  if(!out.some(x=>x.trim()))return{text:t,removed:0};
  return{text:out.join('\n\n')+(meta?(/\n$/.test(out[out.length-1]||'')?'':'')+meta:''),removed}}
const CONTINUE="(Story Forge: your previous reply was cut off where the text above ends. Continue it seamlessly from exactly that point, mid-sentence if needed. Do not repeat, summarise or recap anything already written, do not restart the scene and do not add a heading. Finish the reply as you intended, including anything the format asks for at the end.)";
function continuation(messages,partial){const m=(messages||[]).slice();m.push({role:'assistant',content:String(partial||'')},{role:'user',content:CONTINUE});return m}
/* Output budget. target = tokens the visible reply needs. Thinking models get room for their usual reasoning (learned per model), so the
   story is not crowded out. think: null = model default, 0 = off, 1..3 = low/medium/high. */
function budget(o){const target=Math.max(200,Number(o.target)||800),st=o.stats&&o.stats[o.model]||null,think=o.think;
  let room;if(think===0)room=400;else{const learned=st&&st.n?st.r*1.5+600:null,byLevel=think>0?[0,2500,6000,12000][think]:null;
    room=Math.max(learned||0,byLevel||0,o.thinking===false?400:(learned==null&&byLevel==null?(o.provider==='opencode'?6000:1200):0))}
  return Math.round(Math.min(LIMITS.maxBudget,Math.max(LIMITS.minBudget,target*1.15+room)))}
/* Learn a model's thinking overhead from usage (reasoning tokens if the provider reports them, otherwise output beyond the visible text). */
function learn(stats,model,usage,visibleChars){stats=Object.assign({},stats||{});if(!model||!usage)return stats;
  const out=Number(usage.completion_tokens)||0,rt=usage.completion_tokens_details&&Number(usage.completion_tokens_details.reasoning_tokens);
  const r=Number.isFinite(rt)?rt:Math.max(0,out-Math.round((visibleChars||0)/3.6));const cur=stats[model]||{r:0,n:0};
  const n=Math.min(cur.n+1,20),avg=cur.n?cur.r+(r-cur.r)/n:r;stats[model]={r:Math.round(avg),n,at:Date.now()};
  const keys=Object.keys(stats);if(keys.length>40)keys.sort((a,b)=>(stats[a].at||0)-(stats[b].at||0)).slice(0,keys.length-40).forEach(k=>delete stats[k]);return stats}
root.SFGen=Object.freeze({LIMITS,classify,join,dedupe,continuation,budget,learn,similar,visible,CONTINUE});
})(typeof window!=='undefined'?window:globalThis);
