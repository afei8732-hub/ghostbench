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
function txt(r){ if(!r) return null; try{const c=r.result?.content; if(Array.isArray(c)) return c.map(x=>x.text??'').join('\n');}catch{} try{return JSON.stringify(r).slice(0,4000)}catch{return String(r)} }
const out={steps:{}};
try{
  await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'drv',version:'1'}}});
  await rpc({jsonrpc:'2.0',method:'notifications/initialized'});
  const tl=(await rpc({jsonrpc:'2.0',id:2,method:'tools/list',params:{}})).result?.tools||[];
  out.steps.tools=tl.length;
  out.steps.recompile=txt(await rpc({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'RecompileTypeScriptTool',arguments:{}}}));
}catch(e){out.steps.compileErr=String(e)}
try{
  out.steps.logs=txt(await rpc({jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'RunAndCollectLogsTool',arguments:{refresh:true,quietWindowMs:3000,maxWindowMs:22000,logTag:'Preview 1'}}}));
}catch(e){out.steps.logsErr=String(e)}
try{
  const q1='query { sceneRoots { uniqueId name summary children(maxDepth:2) { uniqueId name summary } } }';
  out.steps.roots=txt(await rpc({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'QueryRuntimeSceneTool',arguments:{query:q1,previewName:'Preview 1'}}}));
}catch(e){out.steps.rootsErr=String(e)}
try{
  const q2='query { sceneObjects(filter:{enabledOnly:false},limit:40,sortBy:NAME) { matches { uniqueId name summary componentTypes } totalScanned filterBreakdown truncated } }';
  out.steps.all=txt(await rpc({jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'QueryRuntimeSceneTool',arguments:{query:q2,previewName:'Preview 1'}}}));
}catch(e){out.steps.allErr=String(e)}
try{
  out.steps.digest=txt(await rpc({jsonrpc:'2.0',id:7,method:'tools/call',params:{name:'QueryRuntimeSceneTool',arguments:{query:'query { capabilities { digest } }',previewName:'Preview 1'}}}));
}catch(e){out.steps.digestErr=String(e)}
fs.writeFileSync('C:/Users/Administrator/Documents/GhostBench/_cap/drv_out.json', JSON.stringify(out,null,1));
console.log('DONE');
