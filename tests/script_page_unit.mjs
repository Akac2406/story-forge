import assert from 'node:assert/strict';
import handler from '../netlify/functions/script-page.mjs';

const request=(url)=>new Request('https://example.test/.netlify/functions/script-page',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url})});
let calls=0;
globalThis.fetch=async url=>{calls++;assert.equal(url.hostname,'imsdb.com');return new Response('<html><td class="scrtext"><pre>INT. ROOM - DAY\nA scene.</pre></td></html>',{headers:{'content-type':'text/html'}})};
for(const url of ['http://imsdb.com/scripts/Test.html','https://imsdb.com.evil.test/scripts/Test.html','https://127.0.0.1/scripts/Test.html','https://imsdb.com/other/Test.html','https://imsdb.com/scripts/Test.html?next=https://private.test','https://www.scriptslug.com/script/test']) {
  assert.equal((await handler(request(url))).status,400,url);
}
assert.equal(calls,0);
const valid=await handler(request('https://imsdb.com/scripts/How-to-Train-Your-Dragon.html'));
assert.equal(valid.status,200);
assert.match((await valid.json()).html,/scrtext/);
assert.equal(calls,1);
globalThis.fetch=async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1/'}});
assert.equal((await handler(request('https://imsdb.com/scripts/Test.html'))).status,502);
globalThis.fetch=async()=>new Response('x'.repeat(8*1024*1024+1),{headers:{'content-type':'text/html'}});
assert.equal((await handler(request('https://imsdb.com/scripts/Test.html'))).status,502);
console.log('Script page import: 9 checks passed');
