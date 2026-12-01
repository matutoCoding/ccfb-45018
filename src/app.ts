import { h, mount } from './ui/dom';
import { currentRoute, navigate, onRouteChange, type Route } from './router';
import { store } from './store';
import { renderCampusPage } from './ui/pages/campus';
import { renderLibraryPage } from './ui/pages/library';
import { renderPlacementPage } from './ui/pages/placement';
import { renderCoveragePage } from './ui/pages/coverage';
import { renderPreviewPage } from './ui/pages/preview';
import { renderManifestPage } from './ui/pages/manifest';

const TAB_LABELS: { route: Route; label: string }[] = [
  { route: 'campus', label: '园区' },
  { route: 'library', label: '摄像机库' },
  { route: 'placement', label: '布点' },
  { route: 'coverage', label: '覆盖分析' },
  { route: 'preview', label: '画面预览' },
  { route: 'manifest', label: '清单预算' },
];

const RENDERERS: Record<Route, (root: HTMLElement) => void> = {
  campus: renderCampusPage,
  library: renderLibraryPage,
  placement: renderPlacementPage,
  coverage: renderCoveragePage,
  preview: renderPreviewPage,
  manifest: renderManifestPage,
};

function renderShell(): void {
  const app = document.getElementById('app')!;
  const route = currentRoute();
  const nav = h(
    'nav',
    { class: 'tabs' },
    ...TAB_LABELS.map((t) =>
      h(
        'a',
        {
          href: `#/${t.route}`,
          class: t.route === route ? 'active' : '',
        },
        t.label,
      ),
    ),
  );
  const status = h(
    'div',
    { class: 'status' },
    store.project ? store.project.name : '未加载工程',
  );
  const header = h(
    'header',
    { class: 'topbar' },
    h('div', { class: 'logo' }, '📹 园区监控布点校核系统'),
    nav,
    status,
  );
  const main = h('main', { class: 'page' });
  mount(app, h('div', {}, header, main) as HTMLElement);
  RENDERERS[route](main);
}

export async function bootstrap(): Promise<void> {
  await store.init();
  renderShell();
  onRouteChange(() => renderShell());
  store.subscribe(() => {
    // 数据变化后仅刷新当前页（保留滚动位置由页面自行处理）
    const main = document.querySelector('main.page') as HTMLElement | null;
    if (main) RENDERERS[currentRoute()](main);
  });
}

let toastTimer: number | undefined;
export function toast(message: string, isError = false): void {
  const old = document.querySelector('.toast');
  if (old) old.remove();
  const el = h('div', { class: isError ? 'toast error' : 'toast' }, message);
  document.body.append(el);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), 3200);
}

// 路由切换时避免 store 订阅重复渲染冲突：导航动作显式导出
export { navigate };
