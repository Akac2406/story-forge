"""A screenplay can be indexed by scene without changing existing stories or artwork."""
import socket
import subprocess
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

SITE=Path(__file__).resolve().parents[1]/"site"
with socket.socket() as sock:
    sock.bind(("127.0.0.1",0)); port=sock.getsockname()[1]
server=subprocess.Popen([sys.executable,"-m","http.server",str(port),"--bind","127.0.0.1"],cwd=SITE,
                        stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    time.sleep(.5)
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        page=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
        page.goto(f"http://127.0.0.1:{port}/index.html")
        page.wait_for_function("!!idb")
        page.route("**/.netlify/functions/script-page",lambda route:route.fulfill(status=200,content_type="application/json",body='{"html":"<table><tr><td class=\\"scrtext\\"><pre>INT. LIGHTHOUSE - NIGHT\\nA map.\\nEXT. HARBOR - DAY\\nA boat.</pre></td></tr></table>"}'))
        result=page.evaluate("""async()=>{
          DB.migrated=true;DB.stories=[{id:'old',kind:'story',title:'Existing story',cover:'data:image/png;base64,AAAA'}];save();
          const text='FADE IN:\\n\\nINT. LIGHTHOUSE - NIGHT\\nMira finds a map.\\n\\nEXT. HARBOR - DAWN\\nKael boards the boat.';
          const file=new File([text],'Lantern.fountain',{type:'text/plain'});
          const parsed=await ffReadSource(file);
          const preview=await ffImportPreview(file,{mode:'smart',kind:'screenplay'});
          const committed=preview.ok?await preview.commit():preview;
          const source=preview.ok?ffUniverse(preview.preview.universe):null;
          const sequel=new File(['INT. MOUNTAIN - DAY\\nA second story begins.\\n\\nEXT. HARBOR - NIGHT\\nThe crew returns.'],'Sequel.fountain',{type:'text/plain'});
          const next=await ffImportPreview(sequel,{mode:'smart',kind:'screenplay',universeId:source.id});
          const sequelSaved=next.ok?await next.commit():next;
          const franchise=ffUniverse(source.id);
          const brief=await ffFranchiseBrief(franchise);
          const hits=source?await ffSearchSource(source.id,'lighthouse map'):[];
          const xml='<FinalDraft><Content><Paragraph Type="Scene Heading"><Text>INT. ROOM - DAY</Text></Paragraph><Paragraph Type="Action"><Text>A bell rings.</Text></Paragraph><Paragraph Type="Scene Heading"><Text>EXT. STREET - NIGHT</Text></Paragraph><Paragraph Type="Action"><Text>Mira runs.</Text></Paragraph></Content></FinalDraft>';
          const fdx=await ffReadSource(new File([xml],'Lantern.fdx',{type:'application/xml'}));
          const plain=await ffReadSource(new File(['Just a summary.'],'notes.txt',{type:'text/plain'}));
          const linked=await ffReadSource({url:'https://imsdb.com/scripts/How-to-Train-Your-Dragon.html'});
          return {parsed:parsed.input.map(x=>x.title),kind:parsed.kind,committed:committed.ok,
            stored:source?.sources[0]?.kind,hits:hits.length,fdx:fdx.input.map(x=>x.title),
            linked:linked.input.map(x=>x.title),plain:typeof plain.input==='string',old:DB.stories[0],
            sequelSaved:sequelSaved.ok,sourceCount:franchise.sources.length,brief:brief.map(x=>x.title)};
        }""")
        assert result["parsed"]==["INT. LIGHTHOUSE - NIGHT","EXT. HARBOR - DAWN"],result
        assert result["kind"]==result["stored"]=="screenplay",result
        assert result["committed"] and result["hits"]>0,result
        assert result["fdx"]==["INT. ROOM - DAY","EXT. STREET - NIGHT"],result
        assert result["plain"] and result["old"]["cover"].startswith("data:image/png"),result
        assert result["linked"]==["INT. LIGHTHOUSE - NIGHT","EXT. HARBOR - DAY"],result
        assert result["sequelSaved"] and result["sourceCount"]==2 and result["brief"]==["Lantern","Sequel"],result
        page.reload();page.wait_for_function("!!idb")
        assert page.evaluate("DB.stories.some(s=>s.id==='old'&&s.cover?.startsWith('data:image/png'))")
        browser.close()
finally:
    server.terminate();server.wait()
print("ERRORS: []")
