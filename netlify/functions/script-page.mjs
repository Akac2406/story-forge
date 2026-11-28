// Constrained public script reader. No credentials or script text are retained here.
export default async function handler(request) {
  if (request.method !== "POST") return Response.json({error:"Use the import form."},{status:405});
  let url;
  try {
    const body=await request.json();
    url=new URL(body.url);
    if (url.protocol!=="https:" || !/^(?:www\.)?imsdb\.com$/i.test(url.hostname) || !/^\/scripts\/[a-z0-9-]+\.html$/i.test(url.pathname) || url.username || url.password || url.port || url.search || url.hash) throw Error();
  } catch {return Response.json({error:"Only public IMSDb script links are supported. Download other scripts as files."},{status:400})}
  try {
    const response=await fetch(url,{redirect:"manual",signal:AbortSignal.timeout(12000),headers:{"Accept":"text/html","User-Agent":"StoryForgeScriptImport/1.0"}});
    if (!response.ok || response.status>=300) throw Error("The script website did not provide this page.");
    if (!/^text\/html\b/i.test(response.headers.get("content-type")||"")) throw Error("The link did not return an HTML script page.");
    const length=Number(response.headers.get("content-length")||0);
    if (length>8*1024*1024) throw Error("The script page is too large to import.");
    const reader=response.body.getReader();let size=0;const chunks=[];
    try {
      while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8*1024*1024)throw Error("The script page is too large to import.");chunks.push(value)}
    } finally {reader.cancel().catch(()=>{})}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
    const html=new TextDecoder().decode(bytes);
    if(!/<(?:td|div)\b[^>]*class\s*=\s*["'][^"']*scrtext/i.test(html)) throw Error("No readable script was found on that page.");
    return Response.json({html},{headers:{"Cache-Control":"no-store"}});
  } catch(e){return Response.json({error:e.message||"Could not fetch the script. Download it as a file instead."},{status:502})}
}
