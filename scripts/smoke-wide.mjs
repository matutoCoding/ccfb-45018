// 宽视口截图 + WebGL 渲染验证
const BASE = 'http://127.0.0.1:5199/';
const tabs = await (await fetch('http://127.0.0.1:9222/json')).json();
const tab = tabs.find((t) => t.type === 'page' && t.url.includes('5199')) ?? tabs[0];
const ws = new WebSocket(tab.webSocketDebuggerUrl);
let msgId = 0;
const pending = new Map();
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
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
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
  }
};
const { writeFileSync } = await import('node:fs');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1680, height: 950, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: BASE + '#/coverage' });
await new Promise((r) => setTimeout(r, 2500));
// 触发一次分析让色带显示
await send('Runtime.evaluate', { expression: `[...document.querySelectorAll('button')].find(b=>b.textContent.includes('运行覆盖分析'))?.click()`, awaitPromise: true });
await new Promise((r) => setTimeout(r, 2500));

const glInfo = await send('Runtime.evaluate', {
  returnByValue: true,
  expression: `(() => {
    const c = document.querySelector('canvas.view3d');
    if (!c) return { found: false };
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    return {
      found: true, cssW: c.clientWidth, cssH: c.clientHeight,
      drawingW: c.width, drawingH: c.height,
      hasGL: !!gl,
      // 读取中心像素确认不是纯背景清屏（有色带内容）
      centerPixel: gl ? (() => { const p = new Uint8Array(4); gl.readPixels(c.width/2, c.height/2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); return [...p]; })() : null,
    };
  })()`,
});
console.log('WebGL:', JSON.stringify(glInfo.result.value));

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('scripts/smoke-coverage-wide.png', Buffer.from(shot.data, 'base64'));

await send('Page.navigate', { url: BASE + '#/preview' });
await new Promise((r) => setTimeout(r, 3000));
const shot2 = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('scripts/smoke-preview-wide.png', Buffer.from(shot2.data, 'base64'));
const previewInfo = await send('Runtime.evaluate', {
  returnByValue: true,
  expression: `({cards: document.querySelectorAll('.preview-card').length, canvases: [...document.querySelectorAll('.preview-card canvas')].map(c=>({w:c.width,h:c.height}))})`,
});
console.log('Preview:', JSON.stringify(previewInfo.result.value));
await fetch(`http://127.0.0.1:9222/json/close/${tab.id}`);
ws.close();
