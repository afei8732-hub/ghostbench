const task = await taskSpace("portscout publish");
const page = task.page("p1");
await page.screenshot({ path: "C:/Users/Administrator/Documents/Steady/recaptcha.png", fullPage: false });
console.log("shot");
