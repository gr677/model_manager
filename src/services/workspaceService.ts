/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DiagramDocument,
  DiagramPage,
  DiagramType,
  NodeImageAttachment,
  WorkspaceSnapshot,
  WorkspaceSnapshotDiagramFile,
} from '../types/diagram';
import { initialDiagramDocument } from '../data/seedDiagrams';
import { convertLegacyJsonToDocument } from '../utils/legacyJsonImporter';
import { createFishboneExamplePage } from '../utils/fishboneBuilder';
import { createMondayGanttExamplePage } from '../utils/mondayGanttBuilder';
import {
  materializeWorkspaceSnapshotData,
  applyFrozenValuesToDiagrams,
} from '../utils/descriptionAggregation';

export interface WorkspaceDiagram {
  filename: string; // e.g. "root.json", "child_payment.json"
  name: string; // Display name
  lastModified: string;
  document: DiagramDocument;
}

export interface Workspace {
  id: string; // e.g. "workspace1"
  name: string; // e.g. "workspace1"
  basePath: string; // e.g. "c:/omnimind/data" or "C:\omnimind\data"
  diagrams: Record<string, WorkspaceDiagram>;
  activeDiagramFilename: string; // Starting entrypoint is "root.json"
  snapshots?: WorkspaceSnapshot[];
  images?: string[];
}

export interface WorkspaceStore {
  activeWorkspaceId: string;
  workspaces: Record<string, Workspace>;
}

export interface ServerSaveResult {
  success: boolean;
  workspaceId?: string;
  filename?: string;
  isRoot?: boolean;
  bytes?: number;
  physicalPath?: string;
  configuredPath?: string;
  timestamp?: string;
  error?: string;
  details?: string;
}

const STORAGE_KEY = 'omnimind_workspaces_v1';
const DEFAULT_BASE_PATH = 'c:/omnimind';

class WorkspaceService {
  private store: WorkspaceStore;
  private listeners: Array<() => void> = [];
  private lastSaveError: { message: string; timestamp: string; details?: string } | null = null;
  private lastServerSaveResult: ServerSaveResult | null = null;
  private serverSaveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private preloadingWorkspaces = new Map<string, Promise<number>>();
  private importingWorkspaceIds = new Set<string>();

  constructor() {
    this.store = this.loadStore();
    this.initFromServer();
  }

  private loadStore(): WorkspaceStore {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.workspaces && parsed?.activeWorkspaceId) {
          // Migration: Ensure root.json is the entrypoint for each workspace
          Object.values(parsed.workspaces).forEach((ws: any) => {
            if (ws.diagrams) {
              if (ws.diagrams['diagram1.json'] && !ws.diagrams['root.json']) {
                ws.diagrams['root.json'] = {
                  ...ws.diagrams['diagram1.json'],
                  filename: 'root.json',
                  name: ws.diagrams['diagram1.json'].name || 'Root Architecture',
                };
                delete ws.diagrams['diagram1.json'];
                if (ws.activeDiagramFilename === 'diagram1.json') {
                  ws.activeDiagramFilename = 'root.json';
                }
              }
              if (!ws.diagrams['root.json']) {
                ws.diagrams['root.json'] = {
                  filename: 'root.json',
                  name: 'Root Architecture & Workflows',
                  lastModified: new Date().toISOString(),
                  document: initialDiagramDocument,
                };
              }
              if (!ws.activeDiagramFilename || !ws.diagrams[ws.activeDiagramFilename]) {
                ws.activeDiagramFilename = 'root.json';
              }
            }
          });
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Failed to parse saved workspaces from localStorage:', e);
    }

    // Default Seed Workspace starting with root.json
    const defaultWorkspace: Workspace = {
      id: 'workspace1',
      name: 'workspace1',
      basePath: DEFAULT_BASE_PATH,
      activeDiagramFilename: 'root.json',
      diagrams: {
        'root.json': {
          filename: 'root.json',
          name: initialDiagramDocument.name || 'Enterprise Architecture & Workflows',
          lastModified: new Date().toISOString(),
          document: initialDiagramDocument,
        },
      },
    };

    return {
      activeWorkspaceId: 'workspace1',
      workspaces: {
        workspace1: defaultWorkspace,
      },
    };
  }

  public syncWithServerWorkspaces(serverWorkspaces: any[]): void {
    if (!Array.isArray(serverWorkspaces)) return;

    const updatedWorkspaces: Record<string, Workspace> = {};

    for (const sw of serverWorkspaces) {
      const existing = this.store.workspaces[sw.id];
      const mergedDiagrams: Record<string, WorkspaceDiagram> = existing?.diagrams ? { ...existing.diagrams } : {};

      // If server returned files list for this workspace, ensure every file is registered
      if (Array.isArray(sw.files)) {
        for (const file of sw.files) {
          if (!mergedDiagrams[file.filename]) {
            mergedDiagrams[file.filename] = {
              filename: file.filename,
              name: file.name || file.filename.replace('.json', ''),
              lastModified: file.lastModified || new Date().toISOString(),
              document: (file.filename === 'root.json' ? (existing?.diagrams?.['root.json']?.document || initialDiagramDocument) : (undefined as any)),
            };
          } else if (file.name && (!mergedDiagrams[file.filename].name || mergedDiagrams[file.filename].name === file.filename)) {
            mergedDiagrams[file.filename].name = file.name;
          }
        }
      }

      if (!mergedDiagrams['root.json']) {
        mergedDiagrams['root.json'] = {
          filename: 'root.json',
          name: `${sw.name || sw.id} Root Architecture`,
          lastModified: new Date().toISOString(),
          document: initialDiagramDocument,
        };
      }

      const activeDiag = existing?.activeDiagramFilename && mergedDiagrams[existing.activeDiagramFilename]
        ? existing.activeDiagramFilename
        : sw.activeDiagramFilename && mergedDiagrams[sw.activeDiagramFilename]
        ? sw.activeDiagramFilename
        : 'root.json';

      const friendlyName =
        sw.name && sw.name !== sw.id
          ? sw.name
          : existing?.name || sw.name || sw.id;

      updatedWorkspaces[sw.id] = {
        id: sw.id,
        name: friendlyName,
        basePath: sw.basePath || existing?.basePath || DEFAULT_BASE_PATH,
        activeDiagramFilename: activeDiag,
        diagrams: mergedDiagrams,
      };
    }

    // Preserve any workspace currently being imported so an in-flight sync never wipes it out
    for (const pendingId of this.importingWorkspaceIds) {
      if (!updatedWorkspaces[pendingId] && this.store.workspaces[pendingId]) {
        updatedWorkspaces[pendingId] = this.store.workspaces[pendingId];
      }
    }

    // Only update if server returned valid workspaces (at least 1)
    if (Object.keys(updatedWorkspaces).length > 0) {
      this.store.workspaces = updatedWorkspaces;
      if (!this.store.workspaces[this.store.activeWorkspaceId]) {
        this.store.activeWorkspaceId = Object.keys(updatedWorkspaces)[0];
      }
      this.saveStore();
    }
  }

  public async fetchServerWorkspaces(): Promise<any[]> {
    try {
      const resp = await fetch('/api/workspaces');
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data)) {
          this.syncWithServerWorkspaces(data);
          return data;
        }
      }
    } catch (err) {
      console.warn('[WorkspaceService] Failed to fetch server workspaces:', err);
    }
    return [];
  }

  /**
   * Ensures all diagram .json files in a workspace have their full `document` loaded in memory,
   * including any child/grandchild files referenced by nodes across the workspace.
   */
  public async preloadAllDiagramsInWorkspace(
    workspaceId?: string,
    options?: { forceRefresh?: boolean; skipFilename?: string }
  ): Promise<number> {
    const wsId = workspaceId || this.store.activeWorkspaceId;
    const ws = this.store.workspaces[wsId];
    if (!ws) return 0;

    if (!options?.forceRefresh && this.preloadingWorkspaces.has(wsId)) {
      return this.preloadingWorkspaces.get(wsId)!;
    }

    const runPreload = async (): Promise<number> => {
      let loadedCount = 0;
      const attempted = new Set<string>();
      const skipLower = options?.skipFilename?.toLowerCase();

      const extractChildFilenames = (doc?: DiagramDocument): string[] => {
        if (!doc || !Array.isArray(doc.pages)) return [];
        const refs: string[] = [];
        for (const page of doc.pages) {
          for (const node of page.nodes || []) {
            if (Array.isArray(node.childDiagrams)) {
              for (const c of node.childDiagrams) {
                if (c?.filename) refs.push(c.filename);
              }
            }
            if (node.childDiagramFilename) {
              refs.push(node.childDiagramFilename);
            }
            if (typeof node.data?.legacyTargetPage === 'string' && node.data.legacyTargetPage.trim()) {
              const raw = node.data.legacyTargetPage.trim().toLowerCase();
              refs.push(raw.endsWith('.json') ? raw : `${raw}.json`);
            }
          }
        }
        return refs;
      };

      const fetchFileIntoStore = async (rawFilename: string): Promise<string[]> => {
        const trimmed = rawFilename.trim();
        if (!trimmed) return [];
        const safeFile = trimmed.toLowerCase().endsWith('.json') ? trimmed : `${trimmed}.json`;
        const lower = safeFile.toLowerCase();
        if (attempted.has(lower)) return [];
        attempted.add(lower);

        const existingKey = Object.keys(ws.diagrams).find(k => k.toLowerCase() === lower) || safeFile;
        const existingEntry = ws.diagrams[existingKey];
        const hasLoadedDoc = Boolean(existingEntry?.document && Array.isArray(existingEntry.document.pages));

        if (skipLower && lower === skipLower && hasLoadedDoc) {
          return extractChildFilenames(existingEntry.document);
        }

        if (hasLoadedDoc && !options?.forceRefresh) {
          return extractChildFilenames(existingEntry.document);
        }

        try {
          const resp = await fetch(`/api/workspaces/${encodeURIComponent(ws.id)}/files/${encodeURIComponent(existingKey)}`);
          if (!resp.ok) return [];
          const data: DiagramDocument = await resp.json();
          if (data && Array.isArray(data.pages)) {
            ws.diagrams[existingKey] = {
              filename: existingKey,
              name: data.name || existingEntry?.name || existingKey.replace(/\.json$/i, ''),
              lastModified: existingEntry?.lastModified || new Date().toISOString(),
              document: data,
            };
            loadedCount++;
            return extractChildFilenames(data);
          }
        } catch {
          // Ignore individual missing/offline files
        }
        return [];
      };

      // Seed queue with all registered diagram files in workspace + any child refs from already-loaded docs
      const queue: string[] = [...Object.keys(ws.diagrams)];
      for (const entry of Object.values(ws.diagrams)) {
        if (entry?.document) {
          queue.push(...extractChildFilenames(entry.document));
        }
      }

      while (queue.length > 0) {
        const batch: string[] = [];
        while (queue.length > 0 && batch.length < 8) {
          const next = queue.shift()!;
          const normalized = next.trim().toLowerCase().endsWith('.json') ? next.trim().toLowerCase() : `${next.trim().toLowerCase()}.json`;
          if (!attempted.has(normalized)) {
            batch.push(next);
          }
        }
        if (batch.length === 0) break;

        const discoveredArrays = await Promise.all(batch.map(fn => fetchFileIntoStore(fn)));
        for (const refs of discoveredArrays) {
          for (const ref of refs) {
            const norm = ref.trim().toLowerCase().endsWith('.json') ? ref.trim().toLowerCase() : `${ref.trim().toLowerCase()}.json`;
            if (!attempted.has(norm)) {
              queue.push(ref);
            }
          }
        }
      }

      if (loadedCount > 0) {
        this.saveStore();
      }
      return loadedCount;
    };

    const promise = runPreload().finally(() => {
      this.preloadingWorkspaces.delete(wsId);
    });
    if (!options?.forceRefresh) {
      this.preloadingWorkspaces.set(wsId, promise);
    }
    return promise;
  }

  private async initFromServer(): Promise<void> {
    try {
      // 1. Fetch persistent settings & root directory from server
      const settingsData = await this.fetchPersistentSettings();
      if (!settingsData) {
        const configResp = await fetch('/api/storage/config');
        if (configResp.ok) {
          const configData = await configResp.json();
          if (configData.configuredRootDir) {
            Object.values(this.store.workspaces).forEach(ws => {
              ws.basePath = configData.configuredRootDir;
            });
            this.saveStore();
          }
        }
      }

      // 2. Fetch server workspaces and strictly sync with physical server disk
      await this.fetchServerWorkspaces();
    } catch (err) {
      console.warn('[WorkspaceService] Note: Running without server sync or server not ready:', err);
    }
  }

  private saveStore(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.store));
      this.lastSaveError = null;
    } catch (e: any) {
      console.error('Failed to write workspaces to localStorage:', e);
      this.lastSaveError = {
        message: e?.message || 'QuotaExceededError: Local browser storage limit reached or access denied',
        timestamp: new Date().toISOString(),
        details: String(e?.stack || e),
      };
    }
    this.notify();
  }

  public getLastSaveError(): { message: string; timestamp: string; details?: string } | null {
    return this.lastSaveError;
  }

  public getLastServerSaveResult(): ServerSaveResult | null {
    return this.lastServerSaveResult;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notify(): void {
    this.listeners.forEach(l => l());
  }

  public getStore(): WorkspaceStore {
    return this.store;
  }

  public getActiveWorkspace(): Workspace {
    const ws = this.store.workspaces[this.store.activeWorkspaceId];
    if (!ws) {
      const firstId = Object.keys(this.store.workspaces)[0];
      if (firstId) {
        this.store.activeWorkspaceId = firstId;
        return this.store.workspaces[firstId];
      }
      // Re-create default
      const defaultWs: Workspace = {
        id: 'workspace1',
        name: 'workspace1',
        basePath: DEFAULT_BASE_PATH,
        activeDiagramFilename: 'root.json',
        diagrams: {
          'root.json': {
            filename: 'root.json',
            name: 'Default Architecture',
            lastModified: new Date().toISOString(),
            document: initialDiagramDocument,
          },
        },
      };
      this.store.workspaces = { workspace1: defaultWs };
      this.store.activeWorkspaceId = 'workspace1';
      this.saveStore();
      return defaultWs;
    }
    return ws;
  }

  public getActiveWorkspacePath(): string {
    const ws = this.getActiveWorkspace();
    return `${ws.basePath}/${ws.name}/data/${ws.activeDiagramFilename}`;
  }

  public getActiveDiagram(): WorkspaceDiagram {
    const ws = this.getActiveWorkspace();
    let diag = ws.diagrams[ws.activeDiagramFilename];
    if (!diag) {
      if (ws.diagrams['root.json']) {
        ws.activeDiagramFilename = 'root.json';
        diag = ws.diagrams['root.json'];
      } else {
        const firstKey = Object.keys(ws.diagrams)[0];
        if (firstKey) {
          ws.activeDiagramFilename = firstKey;
          diag = ws.diagrams[firstKey];
        } else {
          const newDiag: WorkspaceDiagram = {
            filename: 'root.json',
            name: 'Root Architecture Model',
            lastModified: new Date().toISOString(),
            document: initialDiagramDocument,
          };
          ws.diagrams['root.json'] = newDiag;
          ws.activeDiagramFilename = 'root.json';
          this.saveStore();
          return newDiag;
        }
      }
    }
    return diag;
  }

  public getFullPath(workspaceId?: string, filename?: string): string {
    const ws = workspaceId ? this.store.workspaces[workspaceId] : this.getActiveWorkspace();
    if (!ws) return `${DEFAULT_BASE_PATH}/workspace1/data/root.json`;
    const fn = filename || ws.activeDiagramFilename || 'root.json';
    const basePath = (ws.basePath || DEFAULT_BASE_PATH).replace(/\/$/, '');
    return `${basePath}/${ws.name}/data/${fn}`;
  }

  public getWindowsFullPath(workspaceId?: string, filename?: string): string {
    const raw = this.getFullPath(workspaceId, filename);
    let winPath = raw.replace(/\//g, '\\');
    if (/^[a-z]:\\/i.test(winPath)) {
      winPath = winPath.charAt(0).toUpperCase() + winPath.slice(1);
    }
    return winPath;
  }

  public async saveToPhysicalDisk(doc: DiagramDocument, defaultFilename?: string): Promise<{
    success: boolean;
    method: 'filePicker' | 'download';
    savedPath?: string;
    error?: string;
    errorDetails?: string;
  }> {
    const filename = defaultFilename || this.getActiveWorkspace().activeDiagramFilename || 'root.json';
    const jsonStr = JSON.stringify(doc, null, 2);

    // Try modern File System Access API (showSaveFilePicker)
    if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName: filename,
          types: [
            {
              description: 'JSON Diagram File (*.json)',
              accept: { 'application/json': ['.json'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(jsonStr);
        await writable.close();
        return {
          success: true,
          method: 'filePicker',
          savedPath: handle.name || filename,
        };
      } catch (err: any) {
        if (err.name === 'AbortError') {
          return {
            success: false,
            method: 'filePicker',
            error: 'Save file dialog was dismissed.',
            errorDetails: 'The user cancelled the file picker without saving.',
          };
        }
        console.warn('showSaveFilePicker unavailable or blocked in iframe, falling back to direct download:', err);
        // Fall back to direct download
        try {
          this.downloadDiagramJson(filename);
          return {
            success: true,
            method: 'download',
            savedPath: filename,
          };
        } catch (downloadErr: any) {
          return {
            success: false,
            method: 'download',
            error: downloadErr?.message || 'Failed to download file to disk',
            errorDetails: String(downloadErr?.stack || downloadErr),
          };
        }
      }
    }

    // Direct download fallback
    try {
      this.downloadDiagramJson(filename);
      return {
        success: true,
        method: 'download',
        savedPath: filename,
      };
    } catch (err: any) {
      return {
        success: false,
        method: 'download',
        error: err?.message || 'Failed to save file to local disk',
        errorDetails: String(err?.stack || err),
      };
    }
  }

  public setActiveWorkspace(workspaceId: string): Workspace {
    if (this.store.workspaces[workspaceId]) {
      this.store.activeWorkspaceId = workspaceId;
      this.saveStore();
      return this.store.workspaces[workspaceId];
    }
    return this.getActiveWorkspace();
  }

  public async createWorkspace(name: string, diagramType: DiagramType = 'mindmap', basePath?: string): Promise<Workspace> {
    const safeId = name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || `workspace_${Date.now()}`;
    const id = this.store.workspaces[safeId] ? `${safeId}_${Date.now().toString().slice(-4)}` : safeId;
    const cleanBasePath = (basePath || this.getActiveWorkspace()?.basePath || DEFAULT_BASE_PATH).trim();

    const targetType: DiagramType = diagramType || 'generic';
    const starterPage: DiagramPage =
      targetType === 'fishbone'
        ? createFishboneExamplePage({
            title: name.trim() || 'High Customer Churn Rate (Fishbone)',
          })
        : targetType === 'gantt-monday'
        ? createMondayGanttExamplePage({
            title: name.trim() || 'Project Roadmap (Monday Gantt)',
          })
        : {
            id: `page-${targetType}-${Date.now()}`,
            title: name.trim() || 'Main Diagram',
            diagramType: targetType,
            description: '',
            viewport: { x: 50, y: 50, zoom: 1 },
            nodes: [],
            edges: [],
          };
    const starterDoc: DiagramDocument = {
      id: `doc-${id}-root`,
      name: `${name.trim()} Architecture`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      activePageId: starterPage.id,
      settings: {
        gridSnap: true,
        showGrid: true,
        theme: 'dark',
        showMinimap: true,
      },
      versions: [],
      pages: [starterPage],
    };

    const newWorkspace: Workspace = {
      id,
      name: name.trim() || id,
      basePath: cleanBasePath,
      activeDiagramFilename: 'root.json',
      diagrams: {
        'root.json': {
          filename: 'root.json',
          name: `${name.trim()} Root Architecture`,
          lastModified: new Date().toISOString(),
          document: starterDoc,
        },
      },
    };

    this.store.workspaces[id] = newWorkspace;
    this.store.activeWorkspaceId = id;
    this.saveStore();

    // Also register on server disk in <workspace>/data/root.json
    try {
      await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), id, diagramType, templateDoc: starterDoc }),
      });
      await this.fetchServerWorkspaces();
    } catch (err) {
      console.warn('[WorkspaceService] Note: Failed to create workspace on server disk:', err);
    }

    return newWorkspace;
  }

  public renameWorkspace(id: string, newName: string): void {
    const ws = this.store.workspaces[id];
    if (ws) {
      ws.name = newName.trim();
      this.saveStore();
    }
  }

  public updateBasePath(id: string, newBasePath: string): void {
    const ws = this.store.workspaces[id];
    if (ws) {
      ws.basePath = newBasePath.trim();
      this.saveStore();
    }
    this.updateServerRootDir(newBasePath.trim()).catch(() => {});
  }

  public async fetchPersistentSettings(): Promise<{ settings: any; locations: any; source?: string } | null> {
    try {
      const resp = await fetch('/api/settings');
      if (resp.ok) {
        const data = await resp.json();
        if (data.settings && data.settings.rootDir) {
          const root = data.settings.rootDir;
          Object.values(this.store.workspaces).forEach(ws => {
            ws.basePath = root;
          });
          this.saveStore();
        }
        return data;
      }
    } catch (e) {
      console.warn('[WorkspaceService] Failed to fetch persistent settings from server:', e);
    }
    return null;
  }

  public async savePersistentSettings(settings: Record<string, any>): Promise<boolean> {
    try {
      const resp = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.settings?.rootDir) {
          Object.values(this.store.workspaces).forEach(ws => {
            ws.basePath = data.settings.rootDir;
          });
          this.saveStore();
        }
        return true;
      }
    } catch (e) {
      console.warn('[WorkspaceService] Failed to save persistent settings to server:', e);
    }
    return false;
  }

  public async updateServerRootDir(newRootDir: string, otherSettings?: Record<string, any>): Promise<string> {
    const trimmed = (newRootDir || DEFAULT_BASE_PATH).trim();
    try {
      const resp = await fetch('/api/storage/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootDir: trimmed, ...(otherSettings || {}) }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const updated = data.configuredRootDir || trimmed;
        Object.values(this.store.workspaces).forEach(ws => {
          ws.basePath = updated;
        });
        this.saveStore();
        return updated;
      }
    } catch (e) {
      console.warn('Failed to update server rootDir:', e);
    }
    Object.values(this.store.workspaces).forEach(ws => {
      ws.basePath = trimmed;
    });
    this.saveStore();
    return trimmed;
  }

  public async deleteWorkspace(id: string): Promise<boolean> {
    const keys = Object.keys(this.store.workspaces);
    if (keys.length <= 1) {
      console.warn('Cannot delete the only remaining workspace.');
      return false;
    }
    delete this.store.workspaces[id];
    if (this.store.activeWorkspaceId === id) {
      this.store.activeWorkspaceId = Object.keys(this.store.workspaces)[0];
    }
    this.saveStore();

    // Also remove entire workspace folder from server disk
    try {
      await fetch(`/api/workspaces/${id}`, {
        method: 'DELETE',
      });
      await this.fetchServerWorkspaces();
    } catch (err) {
      console.warn('[WorkspaceService] Failed to delete workspace directory on server:', err);
    }

    return true;
  }

  public normalizeFilename(filename: string): string {
    let safe = (filename || '').trim().toLowerCase();
    if (!safe.toLowerCase().endsWith('.json')) safe += '.json';
    safe = safe.replace(/[^a-z0-9._-]/g, '_');
    return safe || 'diagram.json';
  }

  public filenameExists(filename: string, workspaceId?: string): boolean {
    const ws = workspaceId ? this.store.workspaces[workspaceId] : this.getActiveWorkspace();
    if (!ws) return false;
    const normalized = this.normalizeFilename(filename);
    const lower = normalized.toLowerCase();
    return Object.keys(ws.diagrams).some(k => k.toLowerCase() === lower);
  }

  public getUniqueFilename(baseFilename: string, workspaceId?: string): string {
    const ws = workspaceId ? this.store.workspaces[workspaceId] : this.getActiveWorkspace();
    const normalized = this.normalizeFilename(baseFilename);
    if (!ws) return normalized;
    const existingLower = new Set(Object.keys(ws.diagrams).map(k => k.toLowerCase()));
    if (!existingLower.has(normalized.toLowerCase())) return normalized;
    const stem = normalized.replace(/\.json$/i, '');
    let idx = 2;
    while (existingLower.has(`${stem}_${idx}.json`.toLowerCase())) {
      idx++;
    }
    return `${stem}_${idx}.json`;
  }

  public setActiveDiagram(filename: string): DiagramDocument {
    const ws = this.getActiveWorkspace();
    const matchedKey =
      Object.keys(ws.diagrams).find(k => k === filename) ||
      Object.keys(ws.diagrams).find(k => k.toLowerCase() === filename.toLowerCase()) ||
      filename;

    if (ws.diagrams[matchedKey] && ws.diagrams[matchedKey].document) {
      ws.activeDiagramFilename = matchedKey;
      this.saveStore();
      return JSON.parse(JSON.stringify(ws.diagrams[matchedKey].document));
    }
    return JSON.parse(JSON.stringify(this.getActiveDiagram().document));
  }

  public async loadAndSetActiveDiagram(filename: string, workspaceId?: string): Promise<DiagramDocument> {
    const ws = workspaceId ? (this.store.workspaces[workspaceId] || this.getActiveWorkspace()) : this.getActiveWorkspace();
    const rawTrimmed = filename.trim();
    const candidate = rawTrimmed.toLowerCase().endsWith('.json') ? rawTrimmed : `${rawTrimmed}.json`;
    const matchedKey =
      Object.keys(ws.diagrams).find(k => k === candidate) ||
      Object.keys(ws.diagrams).find(k => k.toLowerCase() === candidate.toLowerCase()) ||
      candidate.toLowerCase().replace(/[^a-z0-9._-]/g, '_');

    // Try fetching latest document from server first to ensure fresh data
    try {
      const doc = await this.fetchDiagramFromServer(ws.id, matchedKey);
      const cloned = JSON.parse(JSON.stringify(doc));
      ws.activeDiagramFilename = matchedKey;
      ws.diagrams[matchedKey] = {
        filename: matchedKey,
        name: doc.name || matchedKey.replace(/\.json$/i, ''),
        lastModified: new Date().toISOString(),
        document: cloned,
      };
      this.saveStore();
      return JSON.parse(JSON.stringify(cloned));
    } catch (err) {
      console.warn(`[WorkspaceService] Server fetch failed for ${matchedKey}, checking local cache:`, err);
    }

    // Fallback to local memory cache if available for THIS exact diagram
    if (ws.diagrams[matchedKey]?.document) {
      ws.activeDiagramFilename = matchedKey;
      this.saveStore();
      return JSON.parse(JSON.stringify(ws.diagrams[matchedKey].document));
    }

    throw new Error(`Diagram "${matchedKey}" could not be loaded from server or local cache.`);
  }

  public saveCurrentDiagram(doc: DiagramDocument, customFilename?: unknown, customWorkspaceId?: string): void {
    const ws = customWorkspaceId
      ? (this.store.workspaces[customWorkspaceId] || this.getActiveWorkspace())
      : this.getActiveWorkspace();
    const explicitFilename =
      typeof customFilename === 'string' &&
      customFilename.trim() &&
      !customFilename.includes('[object') &&
      !customFilename.includes('object_Object')
        ? customFilename.trim()
        : null;
    const filename = explicitFilename || ws.activeDiagramFilename || 'root.json';
    ws.diagrams[filename] = {
      filename,
      name: doc.name || filename.replace('.json', ''),
      lastModified: new Date().toISOString(),
      document: JSON.parse(JSON.stringify(doc)),
    };
    this.saveStore();
  }

  public updateLocalDiagramCache(filename: unknown, doc: DiagramDocument, customWorkspaceId?: string): void {
    const ws = customWorkspaceId
      ? (this.store.workspaces[customWorkspaceId] || this.getActiveWorkspace())
      : this.getActiveWorkspace();
    const explicitFilename =
      typeof filename === 'string' &&
      filename.trim() &&
      !filename.includes('[object') &&
      !filename.includes('object_Object')
        ? filename.trim()
        : null;
    const safeFilename = explicitFilename || ws.activeDiagramFilename || 'root.json';
    ws.diagrams[safeFilename] = {
      filename: safeFilename,
      name: doc.name || safeFilename.replace('.json', ''),
      lastModified: new Date().toISOString(),
      document: JSON.parse(JSON.stringify(doc)),
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.store));
    } catch {
      // ignore
    }
  }

  public async saveCurrentDiagramToServer(
    doc: DiagramDocument,
    customFilename?: unknown,
    customWorkspaceId?: string
  ): Promise<ServerSaveResult> {
    const ws = customWorkspaceId
      ? (this.store.workspaces[customWorkspaceId] || this.getActiveWorkspace())
      : this.getActiveWorkspace();
    const explicitFilename =
      typeof customFilename === 'string' &&
      customFilename.trim() &&
      !customFilename.includes('[object') &&
      !customFilename.includes('object_Object')
        ? customFilename.trim()
        : null;
    const filename = explicitFilename || ws.activeDiagramFilename || 'root.json';

    const targetPath = this.getWindowsFullPath(ws.id, filename);
    console.log(`[Storage Save] 💾 Sending save to server: workspace="${ws.id}", file="${filename}" (Target: ${targetPath})`);

    try {
      const resp = await fetch(`/api/workspaces/${ws.id}/files/${filename}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(doc),
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        const failure: ServerSaveResult = {
          success: false,
          workspaceId: ws.id,
          filename,
          error: errData.error || `Server HTTP ${resp.status}`,
          details: errData.details,
        };
        console.error(`[Storage Save] ❌ Save FAILED (HTTP ${resp.status}):`, failure.error, failure.details);
        this.lastServerSaveResult = failure;
        this.notify();
        return failure;
      }

      const data = await resp.json();
      const successResult: ServerSaveResult = {
        success: true,
        workspaceId: data.workspaceId || ws.id,
        filename: data.filename || filename,
        isRoot: data.isRoot ?? (filename === 'root.json'),
        bytes: data.bytes,
        physicalPath: data.physicalPath,
        configuredPath: data.configuredPath,
        timestamp: data.timestamp || new Date().toISOString(),
      };
      console.log(`[Storage Save] ✅ Save SUCCESS: ${data.configuredPath} -> Server Path: ${data.physicalPath} (${data.bytes} bytes)`);
      this.lastServerSaveResult = successResult;
      this.notify();
      return successResult;
    } catch (err: any) {
      const failure: ServerSaveResult = {
        success: false,
        workspaceId: ws.id,
        filename,
        error: err?.message || 'Could not connect to server storage API',
        details: String(err?.stack || err),
      };
      console.error(`[Storage Save] ❌ Network/Connection error during save:`, failure.error, failure.details);
      this.lastServerSaveResult = failure;
      this.notify();
      return failure;
    }
  }

  public async fetchDiagramFromServer(workspaceId: string, filename: string): Promise<DiagramDocument> {
    const resp = await fetch(`/api/workspaces/${workspaceId}/files/${filename}`);
    if (!resp.ok) {
      throw new Error(`Failed to load ${filename} from server (HTTP ${resp.status})`);
    }
    const data = await resp.json();
    const ws = this.store.workspaces[workspaceId];
    if (ws) {
      ws.diagrams[filename] = {
        filename,
        name: data.name || filename.replace('.json', ''),
        lastModified: new Date().toISOString(),
        document: JSON.parse(JSON.stringify(data)),
      };
      this.saveStore();
    }
    return data;
  }

  public createDiagram(
    filename: string,
    name: string,
    doc?: DiagramDocument,
    initialType?: DiagramType,
    _isEmpty: boolean = true
  ): DiagramDocument {
    const ws = this.getActiveWorkspace();
    let safeFilename = filename.trim().toLowerCase();
    if (!safeFilename.endsWith('.json')) safeFilename += '.json';
    safeFilename = safeFilename.replace(/[^a-z0-9._-]/g, '_');

    let newDoc: DiagramDocument;
    if (doc) {
      newDoc = JSON.parse(JSON.stringify(doc));
    } else {
      const targetType: DiagramType = initialType || 'generic';
      const initialPage: DiagramPage =
        targetType === 'fishbone'
          ? createFishboneExamplePage({
              title: name || safeFilename.replace('.json', '') || 'High Customer Churn Rate (Fishbone)',
            })
          : targetType === 'gantt-monday'
          ? createMondayGanttExamplePage({
              title: name || safeFilename.replace('.json', '') || 'Project Roadmap (Monday Gantt)',
            })
          : {
              id: `page-${targetType}-${Date.now()}`,
              title: name || safeFilename.replace('.json', '') || `${targetType.toUpperCase()} Diagram`,
              diagramType: targetType,
              description: '',
              viewport: { x: 50, y: 50, zoom: 1 },
              nodes: [],
              edges: [],
            };
      newDoc = {
        id: `doc-${ws.id}-${Date.now()}`,
        name: name || safeFilename.replace('.json', ''),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        activePageId: initialPage.id,
        settings: {
          gridSnap: true,
          showGrid: true,
          theme: 'dark',
          showMinimap: true,
        },
        versions: [],
        pages: [initialPage],
      };
    }

    ws.diagrams[safeFilename] = {
      filename: safeFilename,
      name: name || safeFilename.replace('.json', ''),
      lastModified: new Date().toISOString(),
      document: JSON.parse(JSON.stringify(newDoc)),
    };
    this.saveStore();

    return JSON.parse(JSON.stringify(newDoc));
  }

  public renameDiagram(oldFilename: string, newFilename: string, newName?: string): void {
    const ws = this.getActiveWorkspace();
    if (!ws.diagrams[oldFilename]) return;

    if (oldFilename === 'root.json') {
      console.warn('Cannot rename root.json: it is the required starting entrypoint for this workspace.');
      return;
    }

    let safeNewFilename = newFilename.trim().toLowerCase();
    if (!safeNewFilename.endsWith('.json')) safeNewFilename += '.json';
    safeNewFilename = safeNewFilename.replace(/[^a-z0-9._-]/g, '_');

    const diag = ws.diagrams[oldFilename];
    delete ws.diagrams[oldFilename];

    diag.filename = safeNewFilename;
    if (newName) diag.name = newName.trim();
    ws.diagrams[safeNewFilename] = diag;

    if (ws.activeDiagramFilename === oldFilename) {
      ws.activeDiagramFilename = safeNewFilename;
    }
    this.saveStore();

    // Write to server disk
    this.saveCurrentDiagramToServer(diag.document, safeNewFilename).catch(() => {});
  }

  public deleteDiagram(filename: string): boolean {
    const ws = this.getActiveWorkspace();
    if (!filename || filename.toLowerCase() === 'root.json') {
      console.warn('Cannot delete root.json: every workspace requires root.json as its starting entrypoint.');
      return false;
    }

    const keys = Object.keys(ws.diagrams);
    const targetKey = keys.find(k => k.toLowerCase() === filename.toLowerCase());
    if (!targetKey) {
      return false;
    }
    if (keys.length <= 1) {
      console.warn('Cannot delete the last diagram in this workspace. Create another diagram first.');
      return false;
    }
    delete ws.diagrams[targetKey];
    if (ws.activeDiagramFilename.toLowerCase() === targetKey.toLowerCase()) {
      const rootKey = Object.keys(ws.diagrams).find(k => k.toLowerCase() === 'root.json');
      ws.activeDiagramFilename = rootKey || Object.keys(ws.diagrams)[0];
    }
    this.saveStore();

    // Delete on server disk
    fetch(
      `/api/workspaces/${encodeURIComponent(ws.id)}/files/${encodeURIComponent(targetKey)}`,
      { method: 'DELETE' }
    )
      .then(resp => {
        if (!resp.ok && resp.status !== 404) {
          console.warn(`[WorkspaceService] Server returned HTTP ${resp.status} deleting "${targetKey}"`);
        }
      })
      .catch(err => {
        console.warn('[WorkspaceService] Failed to delete file on server:', err);
      });

    return true;
  }

  public downloadDiagramJson(filename?: string): void {
    const ws = this.getActiveWorkspace();
    const targetFilename = filename || ws.activeDiagramFilename || 'diagram1.json';
    const diag = ws.diagrams[targetFilename];
    if (!diag) return;

    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(diag.document, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', targetFilename);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  }

  private sanitizeDiagramFilename(rawName: string): string {
    const trimmed = String(rawName || '').trim();
    let safe = trimmed.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!safe || safe === '.' || safe === '..') safe = `diagram_${Date.now()}.json`;
    if (!safe.toLowerCase().endsWith('.json')) safe += '.json';
    return safe;
  }

  public isWorkspaceBundle(jsonContent: string | Record<string, any>): boolean {
    try {
      const parsed = typeof jsonContent === 'string' ? JSON.parse(jsonContent) : jsonContent;
      if (!parsed || typeof parsed !== 'object') return false;
      if (parsed.bundleType === 'omnimind_workspace_bundle') return true;
      if (parsed.workspace && typeof parsed.workspace === 'object' && parsed.workspace.diagrams && typeof parsed.workspace.diagrams === 'object') {
        return true;
      }
      if (parsed.diagrams && typeof parsed.diagrams === 'object' && !Array.isArray(parsed.diagrams) && !Array.isArray(parsed.pages)) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  public async exportWorkspaceBundle(
    workspaceId?: string,
    activeDoc?: DiagramDocument,
    activeFilename?: string
  ): Promise<{
    filename: string;
    workspaceName: string;
    diagramCount: number;
    snapshotCount: number;
    scriptCount: number;
    imageCount: number;
  }> {
    const ws = workspaceId ? this.store.workspaces[workspaceId] : this.getActiveWorkspace();
    if (!ws) {
      throw new Error('Workspace not found for export.');
    }

    // Flush unsaved active document into local cache so latest edits are always exported
    if (activeDoc) {
      const fn = activeFilename || ws.activeDiagramFilename || 'root.json';
      this.updateLocalDiagramCache(fn, activeDoc, ws.id);
    }

    let bundle: any = null;

    // 1. Try canonical server-side export (includes all diagrams on disk, full snapshots, scripts, and images)
    try {
      const resp = await fetch(`/api/workspaces/${encodeURIComponent(ws.id)}/export`);
      const contentType = resp.headers.get('content-type') || '';
      if (resp.ok && contentType.includes('application/json')) {
        bundle = await resp.json();
      }
    } catch (err) {
      console.warn('[WorkspaceService] Server export unavailable, falling back to client-side export:', err);
    }

    const currentWs = this.store.workspaces[ws.id] || ws;

    if (bundle && bundle.workspace && typeof bundle.workspace.diagrams === 'object') {
      // Merge in any local-only diagrams and make sure unsaved activeDoc wins
      const mergedDiagrams: Record<string, WorkspaceDiagram> = { ...bundle.workspace.diagrams };
      for (const [key, entry] of Object.entries(currentWs.diagrams || {})) {
        if (!entry?.document || !Array.isArray(entry.document.pages)) continue;
        const safeFn = this.sanitizeDiagramFilename(entry.filename || key);
        if (!mergedDiagrams[safeFn]) {
          mergedDiagrams[safeFn] = {
            filename: safeFn,
            name: entry.name || entry.document.name || safeFn.replace(/\.json$/i, ''),
            lastModified: entry.lastModified || new Date().toISOString(),
            document: JSON.parse(JSON.stringify(entry.document)),
          };
        }
      }
      if (activeDoc && Array.isArray(activeDoc.pages)) {
        const safeActiveFn = this.sanitizeDiagramFilename(activeFilename || currentWs.activeDiagramFilename || 'root.json');
        mergedDiagrams[safeActiveFn] = {
          filename: safeActiveFn,
          name: activeDoc.name || mergedDiagrams[safeActiveFn]?.name || safeActiveFn.replace(/\.json$/i, ''),
          lastModified: new Date().toISOString(),
          document: JSON.parse(JSON.stringify(activeDoc)),
        };
        bundle.workspace.activeDiagramFilename = safeActiveFn;
      }
      // Prefer friendly display name from local store if server only had folder ID
      if (currentWs.name && bundle.workspace.name === bundle.workspace.id) {
        bundle.workspace.name = currentWs.name;
        bundle.workspaceName = currentWs.name;
      }
      bundle.workspace.diagrams = mergedDiagrams;
      bundle.diagramCount = Object.keys(mergedDiagrams).length;
      bundle.snapshotCount = Array.isArray(bundle.workspace.snapshots) ? bundle.workspace.snapshots.length : 0;
      bundle.scriptCount = bundle.workspace.scripts && typeof bundle.workspace.scripts === 'object'
        ? Object.keys(bundle.workspace.scripts).length
        : 0;
      bundle.imageCount = Array.isArray(bundle.workspace.imageFiles) ? bundle.workspace.imageFiles.length : 0;
    } else {
      // 2. Client-side fallback (preload all diagrams & full snapshots if server is reachable)
      await this.preloadAllDiagramsInWorkspace(ws.id, {
        forceRefresh: false,
        skipFilename: activeDoc ? (activeFilename || ws.activeDiagramFilename || 'root.json') : undefined,
      }).catch(() => {});

      const refreshedWs = this.store.workspaces[ws.id] || currentWs;
      const diagrams: Record<string, WorkspaceDiagram> = {};
      for (const [key, entry] of Object.entries(refreshedWs.diagrams || {})) {
        if (!entry?.document || !Array.isArray(entry.document.pages)) continue;
        const safeFn = this.sanitizeDiagramFilename(entry.filename || key);
        diagrams[safeFn] = {
          filename: safeFn,
          name: entry.name || entry.document.name || safeFn.replace(/\.json$/i, ''),
          lastModified: entry.lastModified || new Date().toISOString(),
          document: JSON.parse(JSON.stringify(entry.document)),
        };
      }
      if (activeDoc && Array.isArray(activeDoc.pages)) {
        const safeActiveFn = this.sanitizeDiagramFilename(activeFilename || refreshedWs.activeDiagramFilename || 'root.json');
        diagrams[safeActiveFn] = {
          filename: safeActiveFn,
          name: activeDoc.name || safeActiveFn.replace(/\.json$/i, ''),
          lastModified: new Date().toISOString(),
          document: JSON.parse(JSON.stringify(activeDoc)),
        };
      }

      const snapshots = this.readLocalSnapshotsMap()[refreshedWs.id] || [];
      const activeFn = refreshedWs.activeDiagramFilename && diagrams[refreshedWs.activeDiagramFilename]
        ? refreshedWs.activeDiagramFilename
        : diagrams['root.json']
        ? 'root.json'
        : Object.keys(diagrams)[0] || 'root.json';

      bundle = {
        bundleType: 'omnimind_workspace_bundle',
        formatVersion: '1.1',
        exportedAt: new Date().toISOString(),
        workspaceName: refreshedWs.name,
        diagramCount: Object.keys(diagrams).length,
        snapshotCount: snapshots.length,
        scriptCount: 0,
        imageCount: 0,
        workspace: {
          id: refreshedWs.id,
          name: refreshedWs.name,
          basePath: refreshedWs.basePath || DEFAULT_BASE_PATH,
          activeDiagramFilename: activeFn,
          diagrams,
          snapshots,
          scripts: {},
          imageFiles: [],
        },
      };
    }

    const safeName = (bundle.workspace.name || currentWs.name || 'workspace').replace(/[^a-zA-Z0-9_\-]/g, '_');
    const downloadFilename = `${safeName}_workspace.json`;
    const jsonString = JSON.stringify(bundle, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', objectUrl);
    downloadAnchor.setAttribute('download', downloadFilename);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

    return {
      filename: downloadFilename,
      workspaceName: bundle.workspace.name || currentWs.name,
      diagramCount: bundle.diagramCount || Object.keys(bundle.workspace.diagrams || {}).length,
      snapshotCount: bundle.snapshotCount || 0,
      scriptCount: bundle.scriptCount || 0,
      imageCount: bundle.imageCount || 0,
    };
  }

  public importDiagramJson(filename: string, jsonContent: string): { filename: string; document: DiagramDocument } {
    const parsed = JSON.parse(jsonContent);
    let documentToImport: DiagramDocument;
    if (parsed && Array.isArray(parsed.pages)) {
      documentToImport = parsed as DiagramDocument;
    } else if (parsed && Array.isArray(parsed.nodes)) {
      documentToImport = convertLegacyJsonToDocument(filename, jsonContent, {
        diagramType: 'mindmap',
        linkTargetPagesAsChildDiagrams: true,
      });
    } else {
      throw new Error('Invalid diagram JSON format. Expected either "pages" or legacy "nodes" array.');
    }
    const uniqueFilename = this.getUniqueFilename(filename);
    const created = this.createDiagram(
      uniqueFilename,
      documentToImport.name || uniqueFilename.replace('.json', ''),
      documentToImport
    );
    this.saveCurrentDiagramToServer(created, uniqueFilename).catch(() => {});
    return { filename: uniqueFilename, document: created };
  }

  public async importWorkspaceBundle(
    jsonContent: string | Record<string, any>,
    options?: { customName?: string }
  ): Promise<Workspace> {
    const parsed = typeof jsonContent === 'string' ? JSON.parse(jsonContent) : jsonContent;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid JSON file. Expected a workspace bundle object.');
    }
    const wsData: any =
      (parsed.workspace && typeof parsed.workspace === 'object' ? parsed.workspace : null) ||
      parsed;

    const rawDiagrams = wsData?.diagrams;
    if (!rawDiagrams || typeof rawDiagrams !== 'object' || Array.isArray(rawDiagrams)) {
      throw new Error('Invalid workspace bundle format. Expected a workspace JSON file containing a "diagrams" object.');
    }

    const diagramKeys = Object.keys(rawDiagrams);
    if (diagramKeys.length === 0) {
      throw new Error('Workspace bundle contains no diagram files.');
    }

    // Normalize all diagram entries with sanitized filenames matching server.ts
    const normalizedDiagrams: Record<string, WorkspaceDiagram> = {};
    for (const [key, val] of Object.entries(rawDiagrams)) {
      const entry = val as any;
      if (!entry || typeof entry !== 'object') continue;
      const docCandidate =
        entry.document && Array.isArray(entry.document.pages)
          ? entry.document
          : Array.isArray(entry.pages)
          ? (entry as DiagramDocument)
          : null;
      if (!docCandidate) continue;

      const fn = this.sanitizeDiagramFilename(entry.filename || key);
      normalizedDiagrams[fn] = {
        filename: fn,
        name: entry.name || docCandidate.name || fn.replace(/\.json$/i, ''),
        lastModified: entry.lastModified || docCandidate.updatedAt || new Date().toISOString(),
        document: JSON.parse(JSON.stringify(docCandidate)),
      };
    }

    const normalizedKeys = Object.keys(normalizedDiagrams);
    if (normalizedKeys.length === 0) {
      throw new Error('Workspace bundle contains no valid diagram documents (each diagram must have a "pages" array).');
    }

    // Guarantee root.json exists as workspace entrypoint
    const rawActiveFn = wsData.activeDiagramFilename
      ? this.sanitizeDiagramFilename(wsData.activeDiagramFilename)
      : '';
    const targetFilename =
      rawActiveFn && normalizedDiagrams[rawActiveFn]
        ? rawActiveFn
        : normalizedDiagrams['root.json']
        ? 'root.json'
        : normalizedKeys[0];

    if (!normalizedDiagrams['root.json']) {
      normalizedDiagrams['root.json'] = {
        filename: 'root.json',
        name: normalizedDiagrams[targetFilename].name,
        lastModified: new Date().toISOString(),
        document: JSON.parse(JSON.stringify(normalizedDiagrams[targetFilename].document)),
      };
    }

    const rawName = String(options?.customName || wsData.name || parsed.workspaceName || 'Imported Workspace').trim() || 'Imported Workspace';
    const existingNames = new Set(
      Object.values(this.store.workspaces).map(w => w.name.trim().toLowerCase())
    );
    let candidateName = rawName;
    if (existingNames.has(candidateName.toLowerCase())) {
      candidateName = `${rawName} (Imported)`;
      let counter = 2;
      while (existingNames.has(candidateName.toLowerCase())) {
        candidateName = `${rawName} (Imported ${counter})`;
        counter++;
      }
    }

    const safeBaseId =
      candidateName.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') ||
      `workspace_${Date.now()}`;
    let newId = safeBaseId;
    if (this.store.workspaces[newId]) {
      let suffix = 2;
      while (this.store.workspaces[`${safeBaseId}_${suffix}`]) suffix++;
      newId = `${safeBaseId}_${suffix}`;
    }

    const snapshotsToImport: WorkspaceSnapshot[] = Array.isArray(wsData.snapshots)
      ? wsData.snapshots
      : Array.isArray(parsed.snapshots)
      ? parsed.snapshots
      : [];
    const scriptsToImport: Record<string, string> =
      wsData.scripts && typeof wsData.scripts === 'object' ? wsData.scripts : {};
    const imageFilesToImport: Array<{ filename: string; mimeType?: string; dataUrl: string }> =
      Array.isArray(wsData.imageFiles) ? wsData.imageFiles : [];

    const trackedIds = new Set<string>([newId]);
    this.importingWorkspaceIds.add(newId);
    try {
      let finalWs: Workspace | null = null;

      // 1. Primary path: atomic server-side import endpoint
      try {
        const resp = await fetch('/api/workspaces/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetId: newId,
            customName: candidateName,
            sourceWorkspaceId: wsData.id || '',
            workspace: {
              id: wsData.id,
              name: candidateName,
              activeDiagramFilename: targetFilename,
              diagrams: normalizedDiagrams,
              snapshots: snapshotsToImport,
              scripts: scriptsToImport,
              imageFiles: imageFilesToImport,
            },
          }),
        });

        const contentType = resp.headers.get('content-type') || '';
        if (resp.ok && contentType.includes('application/json')) {
          const data = await resp.json();
          if (data?.success && data?.workspace?.id) {
            const srvWs = data.workspace;
            const resolvedId: string = srvWs.id;
            trackedIds.add(resolvedId);
            this.importingWorkspaceIds.add(resolvedId);
            finalWs = {
              id: resolvedId,
              name: srvWs.name || candidateName,
              basePath: srvWs.basePath || wsData.basePath || DEFAULT_BASE_PATH,
              activeDiagramFilename: srvWs.activeDiagramFilename || targetFilename,
              diagrams: srvWs.diagrams || normalizedDiagrams,
              images: Array.isArray(wsData.images) ? wsData.images : [],
            };
          }
        } else if (contentType.includes('application/json')) {
          const errBody = await resp.json().catch(() => ({}));
          if (resp.status >= 400 && resp.status < 500 && errBody?.error) {
            throw new Error(errBody.error);
          }
          console.warn('[WorkspaceService] /api/workspaces/import returned HTTP', resp.status, errBody);
        }
      } catch (err: any) {
        if (err?.message && /no valid diagram|contains no diagram|Invalid target/i.test(err.message)) {
          throw err;
        }
        console.warn('[WorkspaceService] Atomic server import unavailable, falling back to sequential persistence:', err);
      }

      // 2. Fallback path (older server or offline): create workspace & upload files/snapshots sequentially
      if (!finalWs) {
        let resolvedFallbackId = newId;
        try {
          const createResp = await fetch('/api/workspaces', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: newId,
              name: candidateName,
              activeDiagramFilename: targetFilename,
              diagramType: normalizedDiagrams['root.json']?.document?.pages?.[0]?.diagramType || 'generic',
              templateDoc: normalizedDiagrams['root.json']?.document,
            }),
          });
          if (createResp.ok && (createResp.headers.get('content-type') || '').includes('application/json')) {
            const created = await createResp.json().catch(() => null);
            if (created?.id && typeof created.id === 'string') {
              resolvedFallbackId = created.id;
              trackedIds.add(resolvedFallbackId);
              this.importingWorkspaceIds.add(resolvedFallbackId);
            }
          }

          for (const [filename, fileEntry] of Object.entries(normalizedDiagrams)) {
            if (fileEntry?.document) {
              await this.saveCurrentDiagramToServer(fileEntry.document, filename, resolvedFallbackId);
            }
          }
          for (const snap of snapshotsToImport) {
            await fetch(`/api/workspaces/${encodeURIComponent(resolvedFallbackId)}/snapshots`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...snap, workspaceId: resolvedFallbackId }),
            }).catch(() => {});
          }
        } catch (err) {
          console.warn('[WorkspaceService] Offline/local-only workspace import:', err);
        }

        finalWs = {
          id: resolvedFallbackId,
          name: candidateName,
          basePath: wsData.basePath || this.getActiveWorkspace()?.basePath || DEFAULT_BASE_PATH,
          activeDiagramFilename: targetFilename,
          diagrams: normalizedDiagrams,
          images: Array.isArray(wsData.images) ? wsData.images : [],
        };
      }

      // Keep snapshots out of the main workspace store to avoid blowing localStorage quota
      this.store.workspaces[finalWs.id] = finalWs;
      this.store.activeWorkspaceId = finalWs.id;
      this.saveStore();

      if (snapshotsToImport.length > 0) {
        const normalizedSnaps = snapshotsToImport.map(s => ({ ...s, workspaceId: finalWs!.id }));
        this.writeLocalSnapshotsForWorkspace(finalWs.id, normalizedSnaps);
      }

      this.notify();
      return finalWs;
    } finally {
      for (const id of trackedIds) {
        this.importingWorkspaceIds.delete(id);
      }
    }
  }

  public async uploadWorkspaceImage(
    workspaceId: string,
    file: File,
    title?: string
  ): Promise<NodeImageAttachment> {
    const wsId = workspaceId || this.store.activeWorkspaceId || 'workspace1';
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read file as data URL'));
      reader.onload = async () => {
        try {
          const base64Data = reader.result as string;
          const resp = await fetch(`/api/workspaces/${encodeURIComponent(wsId)}/images`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              filename: file.name,
              name: file.name,
              title: title || file.name,
              dataUrl: base64Data,
              data: base64Data,
              mimeType: file.type || 'image/png',
            }),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            throw new Error(err.error || `Failed to upload image (HTTP ${resp.status})`);
          }
          const data = await resp.json();
          const attachment: NodeImageAttachment = {
            id: data.id || `img_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            filename: data.filename || file.name,
            url: data.url,
            size: data.size || file.size,
            mimeType: data.mimeType || file.type || 'image/png',
            uploadedAt: data.uploadedAt || new Date().toISOString(),
            title: data.title || title || file.name,
          };
          resolve(attachment);
        } catch (err) {
          reject(err);
        }
      };
      reader.readAsDataURL(file);
    });
  }

  public async listWorkspaceImages(
    workspaceId?: string
  ): Promise<Array<{ filename: string; url: string; size: number; lastModified: string }>> {
    const wsId = workspaceId || this.store.activeWorkspaceId || 'workspace1';
    try {
      const resp = await fetch(`/api/workspaces/${encodeURIComponent(wsId)}/images`);
      if (resp.ok) {
        const data = await resp.json();
        return Array.isArray(data.images) ? data.images : [];
      }
    } catch (err) {
      console.warn('[WorkspaceService] Failed to fetch workspace images:', err);
    }
    return [];
  }

  public async deleteWorkspaceImage(workspaceId: string, filename: string): Promise<boolean> {
    const wsId = workspaceId || this.store.activeWorkspaceId || 'workspace1';
    try {
      const resp = await fetch(`/api/workspaces/${encodeURIComponent(wsId)}/images/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
      });
      return resp.ok;
    } catch (err) {
      console.warn('[WorkspaceService] Failed to delete image:', err);
      return false;
    }
  }

  // ==========================================
  // FULL WORKSPACE SNAPSHOTS (STANDARD & MATERIALIZED)
  // ==========================================
  private getLocalSnapshotsKey(): string {
    return 'omnimind_workspace_snapshots_v1';
  }

  private readLocalSnapshotsMap(): Record<string, WorkspaceSnapshot[]> {
    try {
      const raw = localStorage.getItem(this.getLocalSnapshotsKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return {};
  }

  private writeLocalSnapshotsForWorkspace(wsId: string, snapshots: WorkspaceSnapshot[]): void {
    try {
      const all = this.readLocalSnapshotsMap();
      all[wsId] = snapshots;
      localStorage.setItem(this.getLocalSnapshotsKey(), JSON.stringify(all));
    } catch {
      // If quota exceeded with full diagrams, store metadata + materializedAggregations only
      try {
        const all = this.readLocalSnapshotsMap();
        all[wsId] = snapshots.map(({ diagrams: _d, scripts: _s, ...meta }) => meta);
        localStorage.setItem(this.getLocalSnapshotsKey(), JSON.stringify(all));
      } catch {
        // ignore
      }
    }
  }

  public async listWorkspaceSnapshots(workspaceId?: string): Promise<WorkspaceSnapshot[]> {
    const wsId = workspaceId || this.store.activeWorkspaceId || 'workspace1';
    const localList = this.readLocalSnapshotsMap()[wsId] || [];

    try {
      const resp = await fetch(`/api/workspaces/${encodeURIComponent(wsId)}/snapshots`);
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data.snapshots)) {
          // Preserve any locally-held diagrams payload for offline fallback if IDs match
          const localById = new Map(localList.map(s => [s.id, s]));
          const merged: WorkspaceSnapshot[] = data.snapshots.map((srv: WorkspaceSnapshot) => {
            const loc = localById.get(srv.id);
            return loc?.diagrams ? { ...srv, diagrams: loc.diagrams, scripts: loc.scripts } : srv;
          });
          this.writeLocalSnapshotsForWorkspace(wsId, merged);
          return data.snapshots;
        }
      }
    } catch (err) {
      console.warn('[WorkspaceService] Failed to list server snapshots, using local fallback:', err);
    }

    return [...localList].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public async getWorkspaceSnapshot(
    snapshotId: string,
    workspaceId?: string
  ): Promise<WorkspaceSnapshot | null> {
    const wsId = workspaceId || this.store.activeWorkspaceId || 'workspace1';
    try {
      const resp = await fetch(
        `/api/workspaces/${encodeURIComponent(wsId)}/snapshots/${encodeURIComponent(snapshotId)}`
      );
      if (resp.ok) {
        const data = await resp.json();
        if (data?.snapshot) return data.snapshot as WorkspaceSnapshot;
      }
    } catch (err) {
      console.warn('[WorkspaceService] Failed to fetch full snapshot from server:', err);
    }
    const local = (this.readLocalSnapshotsMap()[wsId] || []).find(s => s.id === snapshotId);
    return local || null;
  }

  public async createWorkspaceSnapshot(params: {
    workspaceId?: string;
    name: string;
    description?: string;
    changesSummary?: string;
    mode: 'both' | 'materialized' | 'standard';
    createdBy: string;
    activeDocument: DiagramDocument;
    activeDiagramFilename: string;
    activePageId: string;
  }): Promise<WorkspaceSnapshot[]> {
    const wsId = params.workspaceId || this.store.activeWorkspaceId || 'workspace1';
    const ws = this.store.workspaces[wsId] || this.getActiveWorkspace();
    const activeFn = params.activeDiagramFilename || ws.activeDiagramFilename || 'root.json';

    // 1. Flush active document into workspace store & cache
    const clonedActiveDoc: DiagramDocument = JSON.parse(JSON.stringify(params.activeDocument));
    this.updateLocalDiagramCache(activeFn, clonedActiveDoc, wsId);

    // 2. Ensure all sibling/child .json files in this workspace are loaded in memory
    await this.fetchServerWorkspaces();
    await this.preloadAllDiagramsInWorkspace(wsId, {
      forceRefresh: true,
      skipFilename: activeFn,
    });

    // Re-apply activeDoc after server refresh so unsaved in-memory edits are included in snapshot
    this.updateLocalDiagramCache(activeFn, clonedActiveDoc, wsId);

    const refreshedWs = this.store.workspaces[wsId] || ws;
    const diagramsMap: Record<string, WorkspaceSnapshotDiagramFile> = {};
    let pageCount = 0;
    let nodeCount = 0;
    let edgeCount = 0;

    for (const [key, entry] of Object.entries(refreshedWs.diagrams || {})) {
      if (!entry?.document || !Array.isArray(entry.document.pages)) continue;
      const clonedDoc: DiagramDocument = JSON.parse(JSON.stringify(entry.document));
      const fn = entry.filename || key;
      diagramsMap[fn] = {
        filename: fn,
        name: entry.name || clonedDoc.name || fn.replace(/\.json$/i, ''),
        lastModified: entry.lastModified || new Date().toISOString(),
        document: clonedDoc,
      };
      pageCount += clonedDoc.pages.length;
      for (const p of clonedDoc.pages) {
        nodeCount += Array.isArray(p.nodes) ? p.nodes.length : 0;
        edgeCount += Array.isArray(p.edges) ? p.edges.length : 0;
      }
    }

    const existingSnapshots = await this.listWorkspaceSnapshots(wsId);
    let nextNum =
      (existingSnapshots.length
        ? Math.max(...existingSnapshots.map(s => s.snapshotNumber || 0))
        : 0) + 1;

    const nowIso = new Date().toISOString();
    const ts = Date.now();
    const includeStandard = params.mode === 'both' || params.mode === 'standard';
    const includeMaterialized = params.mode === 'both' || params.mode === 'materialized';

    const standardId = includeStandard ? `snap_std_${ts}_${Math.random().toString(36).slice(2, 5)}` : undefined;
    const materializedId = includeMaterialized ? `snap_mat_${ts}_${Math.random().toString(36).slice(2, 5)}` : undefined;

    let materializedPayload: Awaited<ReturnType<typeof materializeWorkspaceSnapshotData>> | null = null;
    if (includeMaterialized) {
      materializedPayload = await materializeWorkspaceSnapshotData(wsId, diagramsMap);
    }

    const snapshotsToCreate: WorkspaceSnapshot[] = [];

    if (includeStandard && standardId) {
      snapshotsToCreate.push({
        id: standardId,
        workspaceId: wsId,
        snapshotNumber: nextNum++,
        name: params.mode === 'both' ? `${params.name.trim()} (Backup)` : params.name.trim(),
        description: params.description?.trim() || 'Full workspace raw backup',
        changesSummary: params.changesSummary?.trim() || 'Full workspace backup across all diagrams and scripts',
        createdAt: nowIso,
        createdBy: params.createdBy,
        kind: 'standard',
        pairedSnapshotId: materializedId,
        activeDiagramFilename: activeFn,
        activePageId: params.activePageId,
        diagrams: diagramsMap,
        stats: {
          diagramCount: Object.keys(diagramsMap).length,
          pageCount,
          nodeCount,
          edgeCount,
          scriptCount: 0,
          materializedEntryCount: 0,
          evaluatedScriptCount: 0,
          failedScriptCount: 0,
        },
      });
    }

    if (includeMaterialized && materializedId && materializedPayload) {
      snapshotsToCreate.push({
        id: materializedId,
        workspaceId: wsId,
        snapshotNumber: nextNum++,
        name: params.mode === 'both' ? `${params.name.trim()} (Materialized)` : params.name.trim(),
        description:
          params.description?.trim() ||
          'Full workspace backup with evaluated aggregation & Python script values',
        changesSummary:
          params.changesSummary?.trim() ||
          `Materialized ${materializedPayload.entries.length} entries (${materializedPayload.evaluatedScriptCount} scripts evaluated)`,
        createdAt: new Date(Date.now() + (includeStandard ? 1 : 0)).toISOString(),
        createdBy: params.createdBy,
        kind: 'materialized',
        pairedSnapshotId: standardId,
        activeDiagramFilename: activeFn,
        activePageId: params.activePageId,
        diagrams: diagramsMap,
        stats: {
          diagramCount: Object.keys(diagramsMap).length,
          pageCount,
          nodeCount,
          edgeCount,
          scriptCount: 0,
          materializedEntryCount: materializedPayload.entries.length,
          evaluatedScriptCount: materializedPayload.evaluatedScriptCount,
          failedScriptCount: materializedPayload.failedScriptCount,
          numericTotalGbp: materializedPayload.numericTotalGbp,
        },
        materializedAggregations: {
          evaluatedAt: materializedPayload.evaluatedAt,
          entries: materializedPayload.entries,
          fieldSummaries: materializedPayload.fieldSummaries,
        },
      });
    }

    const savedResults: WorkspaceSnapshot[] = [];
    for (const snap of snapshotsToCreate) {
      try {
        const resp = await fetch(`/api/workspaces/${encodeURIComponent(wsId)}/snapshots`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(snap),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data?.snapshot) {
            savedResults.push(data.snapshot);
            continue;
          }
        }
      } catch (err) {
        console.warn('[WorkspaceService] Failed to save snapshot to server, keeping local copy:', err);
      }
      savedResults.push(snap);
    }

    const updatedLocal = [...snapshotsToCreate.reverse(), ...existingSnapshots];
    this.writeLocalSnapshotsForWorkspace(wsId, updatedLocal);
    return savedResults;
  }

  public async restoreWorkspaceSnapshot(
    snapshotId: string,
    options?: { workspaceId?: string; restoreMode?: 'formulas' | 'frozen' }
  ): Promise<{
    workspace: Workspace;
    restoredDocument: DiagramDocument;
    restoredFilename: string;
    restoredPageId: string;
    restoredCount: number;
  }> {
    const wsId = options?.workspaceId || this.store.activeWorkspaceId || 'workspace1';
    const restoreMode = options?.restoreMode || 'formulas';
    const snapshot = await this.getWorkspaceSnapshot(snapshotId, wsId);

    if (!snapshot || !snapshot.diagrams || Object.keys(snapshot.diagrams).length === 0) {
      throw new Error('Snapshot data could not be loaded or contains no diagram files.');
    }

    let diagramsToRestore: Record<string, WorkspaceSnapshotDiagramFile> = JSON.parse(
      JSON.stringify(snapshot.diagrams)
    );

    if (
      restoreMode === 'frozen' &&
      snapshot.kind === 'materialized' &&
      snapshot.materializedAggregations?.entries?.length
    ) {
      diagramsToRestore = applyFrozenValuesToDiagrams(
        diagramsToRestore,
        snapshot.materializedAggregations.entries
      );
    }

    // Persist restored files on server disk
    try {
      await fetch(
        `/api/workspaces/${encodeURIComponent(wsId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            restoreMode === 'frozen' ? { diagramsOverride: diagramsToRestore } : {}
          ),
        }
      );
    } catch (err) {
      console.warn('[WorkspaceService] Server restore endpoint failed, syncing files individually:', err);
      await Promise.all(
        Object.values(diagramsToRestore).map(entry =>
          this.saveCurrentDiagramToServer(entry.document, entry.filename, wsId)
        )
      );
    }

    const ws = this.store.workspaces[wsId] || this.getActiveWorkspace();
    const nextDiagrams: Record<string, WorkspaceDiagram> = {};
    for (const [key, entry] of Object.entries(diagramsToRestore)) {
      const fn = entry.filename || key;
      nextDiagrams[fn] = {
        filename: fn,
        name: entry.name || entry.document?.name || fn.replace(/\.json$/i, ''),
        lastModified: new Date().toISOString(),
        document: JSON.parse(JSON.stringify(entry.document)),
      };
    }

    const targetFilename =
      snapshot.activeDiagramFilename && nextDiagrams[snapshot.activeDiagramFilename]
        ? snapshot.activeDiagramFilename
        : nextDiagrams['root.json']
        ? 'root.json'
        : Object.keys(nextDiagrams)[0];

    ws.diagrams = nextDiagrams;
    ws.activeDiagramFilename = targetFilename;
    this.store.workspaces[wsId] = ws;
    this.store.activeWorkspaceId = wsId;
    this.saveStore();

    const restoredDocument: DiagramDocument = JSON.parse(
      JSON.stringify(nextDiagrams[targetFilename].document)
    );
    const restoredPageId =
      snapshot.activePageId && restoredDocument.pages.some(p => p.id === snapshot.activePageId)
        ? snapshot.activePageId
        : restoredDocument.activePageId || restoredDocument.pages[0]?.id || '';

    return {
      workspace: ws,
      restoredDocument,
      restoredFilename: targetFilename,
      restoredPageId,
      restoredCount: Object.keys(nextDiagrams).length,
    };
  }

  public async deleteWorkspaceSnapshot(snapshotId: string, workspaceId?: string): Promise<boolean> {
    const wsId = workspaceId || this.store.activeWorkspaceId || 'workspace1';
    try {
      await fetch(
        `/api/workspaces/${encodeURIComponent(wsId)}/snapshots/${encodeURIComponent(snapshotId)}`,
        { method: 'DELETE' }
      );
    } catch (err) {
      console.warn('[WorkspaceService] Failed to delete snapshot on server:', err);
    }
    const existing = this.readLocalSnapshotsMap()[wsId] || [];
    this.writeLocalSnapshotsForWorkspace(
      wsId,
      existing.filter(s => s.id !== snapshotId)
    );
    return true;
  }
}

export const workspaceService = new WorkspaceService();
