const task = await taskSpace("portscout publish");
const page = task.page("p1");
const t = typeof page.cdp;
let keys = [];
try { keys = Object.keys(page.cdp); } catch (e) { keys = ["err"]; }
console.log(JSON.stringify({ type: t, keys, str: String(page.cdp).slice(0, 120) }));
