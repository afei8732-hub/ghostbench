import fs from 'node:fs';
const cfgPath = 'C:/Users/Administrator/Documents/GhostBench/.mcp.json';
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const srv = cfg.mcpServers['lens-studio'];
let sid = null;
async function rpc(body) {
  const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'Authorization': srv.headers.Authorization };
  if (sid) headers['Mcp-Session-Id'] = sid;
  const r = await fetch(srv.url, { method: 'POST', headers, body: JSON.stringify(body) });
  sid = r.headers.get('mcp-session-id') || sid;
  const text = await r.text();
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('text/event-stream')) {
    const out = [];
    for (const block of text.split('\n\n')) {
      const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (data) { try { out.push(JSON.parse(data)); } catch {} }
    }
    return out.length ? out[out.length - 1] : null;
  }
  try { return JSON.parse(text); } catch { return { raw: text }; }
}
await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'gb-cli', version: '1.0' } } });
await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
const args = process.argv.slice(2);
if (args[0] === '--list') {
  const r = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  console.log(JSON.stringify((r.result?.tools || []).map(t => t.name)));
} else if (args[0] === '--schema') {
  const r = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  const t = (r.result?.tools || []).find(x => x.name === args[1]);
  console.log(JSON.stringify(t, null, 1));
} else {
  const name = args[0];
  let params = {};
  if (args[1]) {
    if (args[1].startsWith('@')) params = JSON.parse(fs.readFileSync(args[1].slice(1), 'utf8'));
    else if (args[1] === '-') params = JSON.parse(fs.readFileSync(0, 'utf8'));
    else params = JSON.parse(args[1]);
  }
  const r = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: params } });
  console.log(JSON.stringify(r, null, 1));
}
