import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync('C:/Users/Administrator/Documents/GhostBench/.mcp.json','utf8'));
const srv = cfg.mcpServers['lens-studio'];
let sid=null;
function log(m){ fs.appendFileSync('C:/Users/Administrator/Documents/GhostBench/_probe.log', m+'\n'); }
async function rpc(body){
  const h={'Content-Type':'application/json','Accept':'application/json, text/event-stream','Authorization':srv.headers.Authorization};
  if(sid)h['Mcp-Session-Id']=sid;
  const r=await fetch(srv.url,{method:'POST',headers:h,body:JSON.stringify(body)});
  sid=r.headers.get('mcp-session-id')||sid;
  const t=await r.text();
  return {status:r.status, ct:r.headers.get('content-type'), text:t};
}
try{
  log('start '+new Date().toISOString());
  const init=await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'x',version:'1'}}});
  log('init status='+init.status+' ct='+init.ct+' len='+init.text.length);
  const ni=await rpc({jsonrpc:'2.0',method:'notifications/initialized'});
  log('notif status='+ni.status);
  const t=process.argv[2];
  log('calling '+t);
  const c=await rpc({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:t,arguments:{}}});
  log('call status='+c.status+' ct='+c.ct+' len='+c.text.length);
  log('head='+c.text.slice(0,600));
}catch(e){ log('ERR '+e.stack); }
log('done');
