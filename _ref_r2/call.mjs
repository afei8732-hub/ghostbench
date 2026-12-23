import fs from 'node:fs';
const cfgPath = process.argv[4] || 'C:/Users/Administrator/Documents/GhostBench/.mcp.json';
const cfg = JSON.parse(fs.readFileSync(cfgPath,'utf8'));
const srv = cfg.mcpServers['lens-studio'];
let sid=null;
async function rpc(body){
  const h={'Content-Type':'application/json','Accept':'application/json, text/event-stream','Authorization':srv.headers.Authorization};
  if(sid)h['Mcp-Session-Id']=sid;
  const r=await fetch(srv.url,{method:'POST',headers:h,body:JSON.stringify(body)});
  sid=r.headers.get('mcp-session-id')||sid;
  const t=await r.text();
  const ct=r.headers.get('content-type')||'';
  if(ct.includes('text/event-stream')){
    const o=[];
    for(const b of t.split('\n\n')){const d=b.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trim()).join('');if(d){try{o.push(JSON.parse(d))}catch{}}}
    return o.length?o[o.length-1]:null;
  }
  try{return JSON.parse(t)}catch{return {raw:t}}
}
await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'call-cli',version:'1'}}});
await rpc({jsonrpc:'2.0',method:'notifications/initialized'});
const tool=process.argv[2];
let params={};
if(process.argv[3]) params=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
const r=await rpc({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:tool,arguments:params}});
console.log(JSON.stringify(r,null,1));
