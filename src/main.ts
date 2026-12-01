import './styles.css';
import { bootstrap } from './app';

bootstrap().catch((err) => {
  console.error(err);
  const app = document.getElementById('app');
  if (app) {
    app.innerHTML = `<div style="padding:40px;font-family:sans-serif">
      <h2>启动失败</h2><pre style="color:#d7263d">${String(err)}</pre>
      <p>请使用现代浏览器（Chrome/Edge 100+）并通过 http 服务访问。</p></div>`;
  }
});
