// hash 路由：#/campus | #/library | #/placement | #/coverage | #/preview | #/manifest
export type Route =
  | 'campus'
  | 'library'
  | 'placement'
  | 'coverage'
  | 'preview'
  | 'manifest';

const ROUTES: Route[] = [
  'campus',
  'library',
  'placement',
  'coverage',
  'preview',
  'manifest',
];

export function currentRoute(): Route {
  const raw = location.hash.replace(/^#\/?/, '') as Route;
  return ROUTES.includes(raw) ? raw : 'campus';
}

export function navigate(route: Route): void {
  location.hash = `#/${route}`;
}

export function onRouteChange(fn: (r: Route) => void): () => void {
  const handler = () => fn(currentRoute());
  window.addEventListener('hashchange', handler);
  return () => window.removeEventListener('hashchange', handler);
}
