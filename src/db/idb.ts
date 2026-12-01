// IndexedDB 持久化：五个对象仓 + 通用 CRUD，浏览器原生 API，无第三方依赖
import type {
  AppSettings,
  CoverageResult,
} from '../types';
import { DEFAULT_BANDS } from '../core/optics';

const DB_NAME = 'cctv-planner-db';
const DB_VERSION = 1;

export const STORES = {
  projects: 'projects',
  cameraModels: 'cameraModels',
  coverage: 'coverage',
  settings: 'settings',
  meta: 'meta',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.projects)) {
        db.createObjectStore(STORES.projects, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.cameraModels)) {
        db.createObjectStore(STORES.cameraModels, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.coverage)) {
        db.createObjectStore(STORES.coverage, { keyPath: 'projectId' });
      }
      if (!db.objectStoreNames.contains(STORES.settings)) {
        db.createObjectStore(STORES.settings, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(storeName, mode);
        const req = fn(t.objectStore(storeName));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const idb = {
  async put<T>(store: string, value: T): Promise<IDBValidKey> {
    return tx(store, 'readwrite', (s) => s.put(value));
  },
  async get<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
    return tx(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  },
  async getAll<T>(store: string): Promise<T[]> {
    return tx(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
  },
  async delete(store: string, key: IDBValidKey): Promise<void> {
    await tx(store, 'readwrite', (s) => s.delete(key));
  },
  async clear(store: string): Promise<void> {
    await tx(store, 'readwrite', (s) => s.clear());
  },
};

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'singleton',
  bands: DEFAULT_BANDS.map((b) => ({ ...b })),
  gridSizeM: 1,
  defaultMountHeightM: 6,
  nightMode: false,
  defaultPassRatio: 0.95,
};

export async function loadSettings(): Promise<AppSettings> {
  const s = await idb.get<AppSettings>(STORES.settings, 'singleton');
  return s ?? DEFAULT_SETTINGS;
}

export async function saveSettings(s: AppSettings): Promise<void> {
  await idb.put(STORES.settings, s);
}

export interface CoverageRecord extends CoverageResult {
  projectId: string;
}

export function uid(prefix = 'id'): string {
  // crypto.randomUUID 在现代浏览器与 Node 19+ 可用
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rnd}`;
}
