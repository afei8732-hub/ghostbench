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
function txt(r){ if(!r) return null; try{const c=r.result?.content; if(Array.isArray(c)) return c.map(x=>x.text??'').join('\n');}catch{} try{return JSON.stringify(r).slice(0,8000)}catch{return String(r)} }
const out={};
await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'s2',version:'1'}}});
await rpc({jsonrpc:'2.0',method:'notifications/initialized'});
const tl=(await rpc({jsonrpc:'2.0',id:2,method:'tools/list',params:{}})).result?.tools||[];
out.tools=tl.length;
for(const n of ['asset-graphql','scene-graphql','ExecuteEditorCode','RunAndCollectLogsTool','ListAllPanels','ConnectedLensMonitorTool']){
  const t=tl.find(x=>x.name===n); out[n]=t?{description:(t.description||'').slice(0,1200),inputSchema:t.inputSchema}:null;
}
try{ out.assets=txt(await rpc({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'asset-graphql',arguments:{query:'query { assets(limit:80) { matches { uniqueId name path type } } }'}})); }catch(e){out.assetsErr=String(e)}
fs.writeFileSync('C:/Users/Administrator/Documents/GhostBench/_cap/schema2_out.json', JSON.stringify(out,null,1));
console.log('DONE');
