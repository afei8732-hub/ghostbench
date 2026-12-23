const task = await taskSpace("portscout publish");
const page = task.page("p1");
const props = [];
for (const k of Object.getOwnPropertyNames(Object.getPrototypeOf(page))) props.push(k);
console.log(JSON.stringify(props.sort()));
