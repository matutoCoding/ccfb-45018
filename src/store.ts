// 轻量全局状态：发布订阅模式，框架无关，所有页面共享同一实例
import type {
  AppSettings,
  CameraModel,
  CampusProject,
  CoverageResult,
} from './types';
import {
  DEFAULT_SETTINGS,
  idb,
  loadSettings,
  STORES,
  uid,
  type CoverageRecord,
} from './db/idb';
import { SAMPLE_CAMERA_MODELS, createSampleProject } from './data/sampleCampus';
import { analyzeInWorker } from './core/workerClient';
import type { AnalyzerInput } from './core/analyzer';

type Listener = () => void;

class Store {
  project: CampusProject | null = null;
  cameraModels: CameraModel[] = [];
  settings: AppSettings = DEFAULT_SETTINGS;
  coverage: CoverageResult | null = null;
  /** 当前选中的布点相机 id（三维场景与属性面板联动） */
  selectedPlacementId: string | null = null;
  analyzing = false;
  lastError = '';
  loaded = false;

  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const fn of this.listeners) fn();
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    this.settings = await loadSettings();
    this.cameraModels = await idb.getAll<CameraModel>(STORES.cameraModels);
    const projects = await idb.getAll<CampusProject>(STORES.projects);
    if (!this.cameraModels.length) {
      this.cameraModels = SAMPLE_CAMERA_MODELS.map((m) => ({ ...m }));
      for (const m of this.cameraModels) await idb.put(STORES.cameraModels, m);
    }
    if (projects.length) {
      this.project = projects.sort((a, b) => b.updatedAt - a.updatedAt)[0];
      const rec = await idb.get<CoverageRecord>(STORES.coverage, this.project.id);
      if (rec) {
        const { projectId: _projectId, ...result } = rec;
        void _projectId;
        this.coverage = result;
      }
    } else {
      this.project = createSampleProject();
      await this.persistProject();
    }
    this.loaded = true;
    this.emit();
  }

  async persistProject(): Promise<void> {
    if (!this.project) return;
    this.project.updatedAt = Date.now();
    await idb.put(STORES.projects, this.project);
    this.emit();
  }

  async saveModel(model: CameraModel): Promise<void> {
    const i = this.cameraModels.findIndex((m) => m.id === model.id);
    if (i >= 0) this.cameraModels[i] = model;
    else this.cameraModels.push(model);
    await idb.put(STORES.cameraModels, model);
    this.emit();
  }

  async deleteModel(id: string): Promise<void> {
    this.cameraModels = this.cameraModels.filter((m) => m.id !== id);
    await idb.delete(STORES.cameraModels, id);
    this.emit();
  }

  selectPlacement(id: string | null): void {
    this.selectedPlacementId = id;
    this.emit();
  }

  async upsertPlacement(p: CampusProject['placements'][number]): Promise<void> {
    if (!this.project) return;
    const i = this.project.placements.findIndex((x) => x.id === p.id);
    if (i >= 0) this.project.placements[i] = p;
    else this.project.placements.push(p);
    await this.persistProject();
  }

  async deletePlacement(id: string): Promise<void> {
    if (!this.project) return;
    this.project.placements = this.project.placements.filter((p) => p.id !== id);
    if (this.selectedPlacementId === id) this.selectedPlacementId = null;
    await this.persistProject();
  }

  async upsertZone(zone: CampusProject['zones'][number]): Promise<void> {
    if (!this.project) return;
    const i = this.project.zones.findIndex((z) => z.id === zone.id);
    if (i >= 0) this.project.zones[i] = zone;
    else this.project.zones.push(zone);
    await this.persistProject();
  }

  async deleteZone(id: string): Promise<void> {
    if (!this.project) return;
    this.project.zones = this.project.zones.filter((z) => z.id !== id);
    await this.persistProject();
  }

  async saveSettings(patch: Partial<AppSettings>): Promise<void> {
    this.settings = { ...this.settings, ...patch };
    await idb.put(STORES.settings, this.settings);
    this.emit();
  }

  async runAnalysis(): Promise<CoverageResult | null> {
    if (!this.project) return null;
    this.analyzing = true;
    this.lastError = '';
    this.emit();
    try {
      const input: AnalyzerInput = {
        models: this.cameraModels,
        placements: this.project.placements,
        footprints: this.project.footprints,
        zones: this.project.zones,
        bounds: this.project.bounds,
        gridSizeM: this.settings.gridSizeM,
        nightMode: this.settings.nightMode,
        defaultPassRatio: this.settings.defaultPassRatio,
      };
      const result = await analyzeInWorker(input);
      this.coverage = result;
      await idb.put(STORES.coverage, { ...result, projectId: this.project.id });
      return result;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return null;
    } finally {
      this.analyzing = false;
      this.emit();
    }
  }

  async resetSampleProject(): Promise<void> {
    if (!this.project) return;
    const fresh = createSampleProject();
    fresh.id = this.project.id;
    fresh.createdAt = this.project.createdAt;
    this.project = fresh;
    this.coverage = null;
    await idb.delete(STORES.coverage, this.project.id);
    await this.persistProject();
  }

  newPlacement(): CampusProject['placements'][number] {
    const model = this.cameraModels[0];
    const h = this.settings.defaultMountHeightM;
    return {
      id: uid('cam'),
      modelId: model?.id ?? '',
      position: { x: 0, y: h, z: 0 },
      azimuthDeg: 0,
      tiltDeg: 30,
      focalMm: model?.focalMinMm ?? 4,
      enabled: true,
    };
  }
}

export const store = new Store();
