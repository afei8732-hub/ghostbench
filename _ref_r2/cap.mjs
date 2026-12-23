// usage: node cap.mjs <Tool> <argsfile> [outfile]
import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync('C:/Users/Administrator/Documents/GhostBench/.mcp.json','utf8'));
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
await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'cap',version:'1'}}});
await rpc({jsonrpc:'2.0',method:'notifications/initialized'});
const tool=process.argv[2];
const params=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
const outfile=process.argv[4];
const r=await rpc({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:tool,arguments:params}});
const items=r?.result?.content || [];
let saved=false;
for(const it of items){
  if(it.type==='image' && it.data){
    const buf=Buffer.from(it.data,'base64');
    const p=outfile || 'C:/Users/Administrator/Documents/GhostBench/_cap/out.jpg';
    fs.writeFileSync(p, buf);
    console.log(JSON.stringify({saved:p,bytes:buf.length,mime:it.mimeType||''}));
    saved=true;
  } else if(it.type==='text'){
    console.log(it.text.slice(0,6000));
  }
}
if(!saved && outfile && items[0] && !items[0].data && !items[0].text) console.log(JSON.stringify(r).slice(0,500));
if(!items.length) console.log(JSON.stringify(r).slice(0,1000));
