import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync('C:/Users/Administrator/Documents/GhostBench/.mcp.json','utf8'));
const srv = cfg.mcpServers['lens-studio'];
let sid=null;
async function rpc(body){
  const h={'Content-Type':'application/json','Accept':'application/json, text/event-stream','Authorization':srv.headers.Authorization};
  if(sid)h['Mcp-Session-Id']=sid;
  const r=await fetch(srv.url,{method:'POST',headers:h,body:JSON.stringify(body)});
  sid=r.headers.get('mcp-session-id')||sid;
  const t=await r.text(); const ct=r.headers.get('content-type')||'';
  if(ct.includes('text/event-stream')){
    const o=[];
    for(const b of t.split('\n\n')){const d=b.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trim()).join('');if(d){try{o.push(JSON.parse(d))}catch{}}}
    return o.length?o[o.length-1]:null;
  }
  try{return JSON.parse(t)}catch{return {raw:t}}
}
function txt(r){ if(!r) return null; try{const c=r.result?.content; if(Array.isArray(c)) return c.map(x=>x.text??'').join('\n');}catch{} try{return JSON.stringify(r).slice(0,6000)}catch{return String(r)} }
const out={};
await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'p3',version:'1'}}});
await rpc({jsonrpc:'2.0',method:'notifications/initialized'});
out.tools=(await rpc({jsonrpc:'2.0',id:2,method:'tools/list',params:{}})).result?.tools?.length;
try{ out.previews=txt(await rpc({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'PreviewPanelTool',arguments:{action:'listPreviews'}}})); }catch(e){out.previewsErr=String(e)}
try{ out.cfg0=txt(await rpc({jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'PreviewPanelTool',arguments:{action:'getConfig',index:0}}})); }catch(e){out.cfg0Err=String(e)}
try{ out.cap=txt(await rpc({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'CapturePanelScreenshotTool',arguments:{pluginId:'Snap.Plugin.Gui.PreviewPanel',previewName:'Preview 1',outputPath:'C:/Users/Administrator/Documents/GhostBench/_cap/p7.png',maxDimension:1400}}})); }catch(e){out.capErr=String(e)}
try{ const q='query { sceneRoots { uniqueId name summary children(maxDepth:4) { uniqueId name summary } } }'; out.roots=txt(await rpc({jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'QueryRuntimeSceneTool',arguments:{query:q,previewName:'Preview 1'}}})); }catch(e){out.rootsErr=String(e)}
try{ const q='query { sceneObjects(filter:{hasComponents:["Interactable"]}) { matches { uniqueId name summary transform { worldPosition } } totalScanned } }'; out.inter=txt(await rpc({jsonrpc:'2.0',id:7,method:'tools/call',params:{name:'QueryRuntimeSceneTool',arguments:{query:q,previewName:'Preview 1'}}})); }catch(e){out.interErr=String(e)}
fs.writeFileSync('C:/Users/Administrator/Documents/GhostBench/_cap/probe3_out.json', JSON.stringify(out,null,1));
console.log('DONE');
