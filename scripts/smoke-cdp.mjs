// CDP 无头浏览器冒烟测试：捕获 console/异常，验证六页面、IndexedDB、Worker 分析
import { writeFileSync, readFileSync } from 'node:fs';

const BASE = 'http://127.0.0.1:5199/';
const tabs = await (await fetch('http://127.0.0.1:9222/json')).json();
const tab = tabs.find((t) => t.type === 'page' && t.url.includes('5199')) ?? tabs[0];
const ws = new WebSocket(tab.webSocketDebuggerUrl);
let msgId = 0;
const pending = new Map();
const logs = [];
const errors = [];

await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});

function send(method, params = {}) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p.reject(new Error(JSON.stringify(m.error)));
    else p.resolve(m.result);
    return;
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const text = m.params.args?.map((a) => a.value ?? a.description ?? '').join(' ');
    logs.push(`[${m.params.type}] ${text}`);
  }
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  }
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: BASE });
await new Promise((r) => setTimeout(r, 3500));

async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed');
  return r.result.value;
}

const results = {};
results.title = await evalJs('document.title');
results.tabs = await evalJs('[...document.querySelectorAll("nav.tabs a")].map(a=>a.textContent)');
results.hasProject = await evalJs('document.querySelector(".topbar .status")?.textContent');
results.campusObjects = await evalJs('document.body.innerText.match(/对象列表（\\d+）/)?.[0]');
results.idbWorks = await evalJs(
  'new Promise((res)=>{ const r=indexedDB.open("cctv-planner-db"); r.onsuccess=()=>{res(true);r.result.close();}; r.onerror=()=>res(false);})',
);

// 切到覆盖分析页并真实触发 Worker
await evalJs('location.hash="#/coverage"');
await new Promise((r) => setTimeout(r, 600));
results.coverageTab = await evalJs('document.querySelector("nav.tabs a.active")?.textContent');
const clickResult = await evalJs(`new Promise((resolve)=>{
  const btn=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('运行覆盖分析'));
  if(!btn){resolve('按钮未找到');return;}
  btn.click();
  const t0=Date.now();
  const timer=setInterval(()=>{
    const done=[...document.querySelectorAll('button')].some(b=>b.textContent.includes('重新运行'));
    if(done||Date.now()-t0>15000){clearInterval(timer);
      resolve(JSON.stringify({done, ms:Date.now()-t0,
        cards:[...document.querySelectorAll('.stat-card .v')].slice(0,4).map(e=>e.textContent),
        zones:[...document.querySelectorAll('.badge.fail,.badge.ok')].map(e=>e.textContent)}));}
  },200);
})`);
results.coverageRun = JSON.parse(clickResult);

// 其余四个页面可渲染性
for (const [hash, probe] of [
  ['#/library', '摄像机库'],
  ['#/placement', '布点调机'],
  ['#/preview', '实时画面预览'],
  ['#/manifest', '设备清单'],
]) {
  await evalJs(`location.hash="${hash}"`);
  await new Promise((r) => setTimeout(r, 700));
  results[`page-${hash.slice(2)}`] = (await evalJs('document.body.innerText')).includes(probe);
}

// 截图（回到覆盖页）
await evalJs('location.hash="#/coverage"');
await new Promise((r) => setTimeout(r, 1200));
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('scripts/smoke-coverage.png', Buffer.from(shot.data, 'base64'));
const shotCampus = await (async () => {
  await evalJs('location.hash="#/campus"');
  await new Promise((r) => setTimeout(r, 1200));
  const s = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync('scripts/smoke-campus.png', Buffer.from(s.data, 'base64'));
})();

// 关闭测试 tab
await fetch(`http://127.0.0.1:9222/json/close/${tab.id}`);

console.log(JSON.stringify({ results, logs: logs.slice(0, 10), errors }, null, 2));
writeFileSync('scripts/smoke-result.json', JSON.stringify({ results, logs, errors }, null, 2));
if (errors.length) process.exitCode = 1;
ws.close();
