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
await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'sch3',version:'1'}}});
await rpc({jsonrpc:'2.0',method:'notifications/initialized'});
const tl=(await rpc({jsonrpc:'2.0',id:2,method:'tools/list',params:{}})).result?.tools||[];
const want=['asset-graphql','scene-graphql','ExecuteEditorCode','RunAndCollectLogsTool','QueryRuntimeSceneTool','PreviewInteractTool','InjectPreviewGesture','MovePreviewCamera','CaptureRuntimeViewTool','GetBoundingBox','SetLensStudioSelection','PreviewPanelTool'];
const out={count:tl.length,names:tl.map(t=>t.name)};
for(const w of want){const t=tl.find(x=>x.name===w); out[w]=t?{description:(t.description||''),inputSchema:t.inputSchema}:null;}
fs.writeFileSync('C:/Users/Administrator/Documents/GhostBench/_cap/sch3_out.json', JSON.stringify(out,null,1));
console.log('DONE count='+tl.length);
