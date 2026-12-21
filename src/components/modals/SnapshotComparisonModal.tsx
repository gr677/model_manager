/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AppTheme,
  MaterializedAggregationEntry,
  UserRole,
  WorkspaceSnapshot,
  WorkspaceSnapshotDiagramFile,
} from '../../types/diagram';
import { THEMES } from '../../utils/themeConfig';
import {
  collectAllWorkspaceAggregationItems,
  collectHierarchyScopeFromRoot,
  isEntryInHierarchyScope,
  HierarchyScopeResult,
} from '../../utils/descriptionAggregation';
import { scriptEvaluationService } from '../../services/scriptEvaluationService';
import { workspaceService } from '../../services/workspaceService';
import {
  X,
  TrendingUp,
  TrendingDown,
  Minus,
  Search,
  Download,
  RefreshCw,
  ArrowUpDown,
  AlertTriangle,
  Calendar,
  Layers,
  Check,
  Loader2,
  Plus,
  Calculator,
  FolderArchive,
  CheckCircle2,
} from 'lucide-react';

interface SnapshotComparisonModalProps {
  isOpen: boolean;
  onClose: () => void;
  snapshots: WorkspaceSnapshot[];
  workspaceId: string;
  workspaceName: string;
  activeDocument: any;
  activeDiagramFilename: string;
  activePageId?: string;
  activePageTitle?: string;
  theme?: AppTheme;
  onOpenSnapshotsModal?: () => void;
  onCreateSnapshot?: (params: {
    name: string;
    description: string;
    summary: string;
    mode: 'both' | 'materialized' | 'standard';
  }) => Promise<any> | void;
  userRole?: UserRole;
  diagramCount?: number;
}

interface ComparisonColumn {
  id: string;
  label: string;
  createdAt: string;
  isLive?: boolean;
  entriesMap: Map<string, MaterializedAggregationEntry>;
}

interface ComparisonRow {
  itemKey: string;
  nodeLabel: string;
  diagramFilename: string;
  diagramTitle: string;
  pageId: string;
  pageTitle: string;
  fieldName: string;
  displayName: string;
  latestEntry?: MaterializedAggregationEntry;
  baselineEntry?: MaterializedAggregationEntry;
  valuesByColId: Record<string, number | null>;
  entriesByColId: Record<string, MaterializedAggregationEntry | undefined>;
  baselineValue: number | null;
  latestValue: number | null;
  deltaAbs: number | null;
  deltaPct: number | null;
  paramsChanged: boolean;
  statusChanged: 'added' | 'removed' | 'normal';
}

type MovementFilter = 'all' | 'gaining' | 'losing' | 'param_changed' | 'added_removed';
type SortKey = 'node' | 'baseline' | 'latest' | 'deltaAbs' | 'deltaPct';

function formatGbp(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  return `${sign}£${abs.toLocaleString('en-GB', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDeltaGbp(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  const abs = Math.abs(val);
  const formatted = `£${abs.toLocaleString('en-GB', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  if (val > 0.004) return `▲ +${formatted}`;
  if (val < -0.004) return `▼ -${formatted}`;
  return `■ £0.00`;
}

function formatPct(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  const sign = pct > 0.004 ? '+' : pct < -0.004 ? '-' : '';
  return `${sign}${Math.abs(pct).toFixed(2)}%`;
}

function formatFormulaText(entry?: MaterializedAggregationEntry): string {
  if (!entry) return '—';
  if (entry.isScriptEvaluated && entry.functionName) {
    return `${entry.functionName}(${entry.parametersRaw ?? ''})`;
  }
  return entry.rawValue || '—';
}

export const SnapshotComparisonModal: React.FC<SnapshotComparisonModalProps> = ({
  isOpen,
  onClose,
  snapshots,
  workspaceId,
  workspaceName,
  activeDocument,
  activeDiagramFilename,
  activePageId,
  activePageTitle,
  theme = 'dark',
  onOpenSnapshotsModal,
  onCreateSnapshot,
  userRole = 'editor',
  diagramCount = 1,
}) => {
  const themeDef = THEMES[theme] || THEMES.dark;
  const isDark = themeDef.isDark;

  const currentDiagramFn = activeDiagramFilename || 'root.json';
  const resolvedPageId =
    activePageId || activeDocument?.activePageId || activeDocument?.pages?.[0]?.id;
  const resolvedPageTitle =
    activePageTitle ||
    activeDocument?.pages?.find((p: any) => p.id === resolvedPageId)?.title ||
    'Main Page';
  const currentDiagramTitle =
    activeDocument?.name || currentDiagramFn.replace(/\.json$/i, '');

  const materializedSnapshots = useMemo(() => {
    return snapshots
      .filter(s => s.kind === 'materialized' && s.materializedAggregations)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [snapshots]);

  const [selectedSnapshotIds, setSelectedSnapshotIds] = useState<string[]>([]);
  const [compareScope, setCompareScope] = useState<'current_level' | 'workspace'>('current_level');
  const [includeLive, setIncludeLive] = useState(false);
  const [liveEntries, setLiveEntries] = useState<MaterializedAggregationEntry[] | null>(null);
  const [liveDiagramsMap, setLiveDiagramsMap] = useState<Record<string, WorkspaceSnapshotDiagramFile> | null>(null);
  const [snapshotDiagramsByKey, setSnapshotDiagramsByKey] = useState<Record<string, Record<string, WorkspaceSnapshotDiagramFile>>>({});
  const [isEvaluatingLive, setIsEvaluatingLive] = useState(false);

  // Snapshot creation state inside compare modal
  const [isCreatingSnapshot, setIsCreatingSnapshot] = useState(false);
  const [snapshotName, setSnapshotName] = useState('');
  const [snapshotDesc, setSnapshotDesc] = useState('');
  const [changesSummary, setChangesSummary] = useState('');
  const [snapshotMode, setSnapshotMode] = useState<'both' | 'materialized' | 'standard'>('both');
  const [isSubmittingSnapshot, setIsSubmittingSnapshot] = useState(false);
  const [createSnapshotError, setCreateSnapshotError] = useState<string | null>(null);
  const [snapshotNotice, setSnapshotNotice] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedField, setSelectedField] = useState<string>('all');
  const [selectedDiagram, setSelectedDiagram] = useState<string>('all');
  const [movementFilter, setMovementFilter] = useState<MovementFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('deltaAbs');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [chartMode, setChartMode] = useState<'portfolio' | 'holdings'>('portfolio');
  const [hoveredChartIdx, setHoveredChartIdx] = useState<number | null>(null);

  // Reset scope and filters when reopening modal or changing workspace/diagram/page
  useEffect(() => {
    if (!isOpen) return;
    setCompareScope('current_level');
    setSelectedDiagram('all');
  }, [isOpen, workspaceId, currentDiagramFn, resolvedPageId]);

  useEffect(() => {
    setLiveEntries(null);
    setLiveDiagramsMap(null);
  }, [workspaceId]);

  // Preload live workspace diagram graph for accurate hierarchy traversal even when Live evaluation is off
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const loadGraph = async () => {
      try {
        const ws = workspaceService.getActiveWorkspace();
        const wsId = workspaceId || ws.id || 'workspace1';
        workspaceService.updateLocalDiagramCache(currentDiagramFn, activeDocument, wsId);
        await workspaceService.preloadAllDiagramsInWorkspace(wsId, {
          skipFilename: currentDiagramFn,
        });
        if (cancelled) return;
        const refreshedWs = workspaceService.getStore().workspaces[wsId] || ws;
        const map: Record<string, WorkspaceSnapshotDiagramFile> = {};
        for (const [key, entry] of Object.entries(refreshedWs.diagrams || {})) {
          if (!entry?.document?.pages) continue;
          map[entry.filename || key] = {
            filename: entry.filename || key,
            name: entry.name || entry.document.name || key,
            lastModified: entry.lastModified || new Date().toISOString(),
            document: entry.document,
          };
        }
        setLiveDiagramsMap(map);
      } catch (err) {
        console.warn('[SnapshotComparisonModal] Failed to preload hierarchy graph:', err);
      }
    };
    void loadGraph();
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId, currentDiagramFn, resolvedPageId, activeDocument]);

  // Lazily fetch diagram graphs for selected snapshots so added/removed descendants at the current level are included
  useEffect(() => {
    if (!isOpen || compareScope !== 'current_level' || selectedSnapshotIds.length === 0) return;
    const wsId = workspaceId || 'workspace1';
    const missingIds = selectedSnapshotIds.filter(id => {
      const cacheKey = `${wsId}::${id}`;
      if (snapshotDiagramsByKey[cacheKey]) return false;
      const snap = materializedSnapshots.find(s => s.id === id);
      if (snap?.diagrams && Object.keys(snap.diagrams).length > 0) return false;
      return true;
    });
    if (missingIds.length === 0) return;

    let cancelled = false;
    const fetchMissing = async () => {
      const loaded: Record<string, Record<string, WorkspaceSnapshotDiagramFile>> = {};
      await Promise.all(
        missingIds.map(async id => {
          try {
            const full = await workspaceService.getWorkspaceSnapshot(id, wsId);
            if (full?.diagrams && Object.keys(full.diagrams).length > 0) {
              loaded[`${wsId}::${id}`] = full.diagrams;
            }
          } catch {
            // Fall back to live graph if snapshot detail cannot be fetched
          }
        })
      );
      if (!cancelled && Object.keys(loaded).length > 0) {
        setSnapshotDiagramsByKey(prev => ({ ...prev, ...loaded }));
      }
    };
    void fetchMissing();
    return () => {
      cancelled = true;
    };
  }, [isOpen, compareScope, selectedSnapshotIds, workspaceId, materializedSnapshots, snapshotDiagramsByKey]);

  const openCreateSnapshotForm = () => {
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    setSnapshotName(`Snapshot ${stamp}`);
    setSnapshotDesc('');
    setChangesSummary('');
    setCreateSnapshotError(null);
    setSnapshotNotice(null);
    setIsCreatingSnapshot(true);
  };

  const handleCreateSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshotName.trim()) return;
    setIsSubmittingSnapshot(true);
    setCreateSnapshotError(null);
    setSnapshotNotice(null);
    try {
      if (onCreateSnapshot) {
        await onCreateSnapshot({
          name: snapshotName.trim(),
          description: snapshotDesc.trim(),
          summary: changesSummary.trim(),
          mode: snapshotMode,
        });
      } else {
        const ws = workspaceService.getActiveWorkspace();
        const wsId = workspaceId || ws.id || 'workspace1';
        const activeFn = activeDiagramFilename || ws.activeDiagramFilename || 'root.json';
        await workspaceService.createWorkspaceSnapshot({
          workspaceId: wsId,
          name: snapshotName.trim(),
          description: snapshotDesc.trim(),
          changesSummary: changesSummary.trim(),
          mode: snapshotMode,
          createdBy: userRole === 'admin' ? 'Sarah Chen (Lead Architect)' : 'Current User',
          activeDocument,
          activeDiagramFilename: activeFn,
          activePageId: activeDocument?.pages?.[0]?.id || 'page-1',
        });
      }
      setIsCreatingSnapshot(false);
      setSnapshotName('');
      setSnapshotDesc('');
      setChangesSummary('');
      setSnapshotNotice(
        snapshotMode === 'both'
          ? 'Created backup + materialized snapshot pair! Both are now available in this view.'
          : snapshotMode === 'materialized'
          ? 'Materialized snapshot created & evaluated with frozen values!'
          : 'Standard workspace backup created!'
      );
      setTimeout(() => setSnapshotNotice(null), 4500);
    } catch (err: any) {
      setCreateSnapshotError(err?.message || 'Failed to create workspace snapshot.');
    } finally {
      setIsSubmittingSnapshot(false);
    }
  };

  // Automatically select the newest materialized snapshot when a new one is created
  const prevMatCountRef = React.useRef(materializedSnapshots.length);
  useEffect(() => {
    if (materializedSnapshots.length > prevMatCountRef.current) {
      const newest = materializedSnapshots[materializedSnapshots.length - 1];
      if (newest) {
        setSelectedSnapshotIds(prev => (prev.includes(newest.id) ? prev : [...prev, newest.id]));
      }
    }
    prevMatCountRef.current = materializedSnapshots.length;
  }, [materializedSnapshots]);

  // Initialize default selection: 2 newest materialized snapshots (or 1 + Live if only 1 exists)
  useEffect(() => {
    if (!isOpen) return;
    setSelectedSnapshotIds(prev => {
      const validPrev = prev.filter(id => materializedSnapshots.some(s => s.id === id));
      if (validPrev.length >= 2 || (materializedSnapshots.length === 1 && validPrev.length === 1)) {
        return validPrev;
      }
      if (materializedSnapshots.length >= 2) {
        return materializedSnapshots.slice(-2).map(s => s.id);
      }
      if (materializedSnapshots.length === 1) {
        return [materializedSnapshots[0].id];
      }
      return [];
    });
    if (materializedSnapshots.length === 1) {
      setIncludeLive(true);
    }
  }, [isOpen, materializedSnapshots]);

  // Evaluate live current workspace values on demand when "Include Live" is toggled ON
  const evaluateLiveWorkspace = async () => {
    setIsEvaluatingLive(true);
    try {
      const ws = workspaceService.getActiveWorkspace();
      const wsId = workspaceId || ws.id || 'workspace1';
      workspaceService.updateLocalDiagramCache(activeDiagramFilename || 'root.json', activeDocument, wsId);
      await workspaceService.preloadAllDiagramsInWorkspace(wsId, {
        skipFilename: activeDiagramFilename || 'root.json',
      });
      const refreshedWs = workspaceService.getStore().workspaces[wsId] || ws;
      const diagramsMap: Record<string, WorkspaceSnapshotDiagramFile> = {};
      for (const [key, entry] of Object.entries(refreshedWs.diagrams || {})) {
        if (!entry?.document?.pages) continue;
        diagramsMap[entry.filename || key] = {
          filename: entry.filename || key,
          name: entry.name || entry.document.name || key,
          lastModified: entry.lastModified || new Date().toISOString(),
          document: entry.document,
        };
      }
      setLiveDiagramsMap(diagramsMap);
      const items = collectAllWorkspaceAggregationItems(diagramsMap, wsId).filter(
        it => it.type === 'number'
      );
      const scriptExprs = Array.from(
        new Set(
          items
            .filter(it => scriptEvaluationService.isScriptExpression(it.value))
            .map(it => it.value.trim())
        )
      );
      const evalResults = await scriptEvaluationService.evaluateExpressionsFresh(wsId, scriptExprs);
      const entries: MaterializedAggregationEntry[] = items.map(it => {
        const parsedCall = scriptEvaluationService.parseScriptCall(it.value);
        if (parsedCall.isScript) {
          const res = evalResults[it.value.trim()];
          return {
            itemKey: it.itemKey,
            diagramFilename: it.diagramFilename,
            diagramTitle: it.diagramTitle,
            pageId: it.pageId,
            pageTitle: it.pageTitle,
            nodeId: it.nodeId,
            nodeLabel: it.nodeLabel,
            fieldName: it.name,
            displayName: it.displayName,
            type: 'number',
            rawLine: it.rawLine,
            rawValue: it.value,
            isScriptEvaluated: true,
            functionName: parsedCall.functionName,
            parameters: parsedCall.parameters,
            parametersRaw: parsedCall.parametersRaw,
            numericValue: res?.success ? res.result : undefined,
            formattedValue: res?.formatted,
            evaluationStatus: res?.success ? 'ok' : 'error',
            evaluationError: res?.error,
          };
        }
        return {
          itemKey: it.itemKey,
          diagramFilename: it.diagramFilename,
          diagramTitle: it.diagramTitle,
          pageId: it.pageId,
          pageTitle: it.pageTitle,
          nodeId: it.nodeId,
          nodeLabel: it.nodeLabel,
          fieldName: it.name,
          displayName: it.displayName,
          type: 'number',
          rawLine: it.rawLine,
          rawValue: it.value,
          isScriptEvaluated: false,
          numericValue: typeof it.numericValue === 'number' ? it.numericValue : 0,
          formattedValue: formatGbp(it.numericValue ?? 0),
          evaluationStatus: 'literal',
        };
      });
      setLiveEntries(entries);
    } finally {
      setIsEvaluatingLive(false);
    }
  };

  useEffect(() => {
    if (isOpen && includeLive && liveEntries === null && !isEvaluatingLive) {
      void evaluateLiveWorkspace();
    }
  }, [isOpen, includeLive]);

  const toggleSnapshotSelection = (id: string) => {
    setSelectedSnapshotIds(prev => {
      if (prev.includes(id)) {
        const minSnapshots = includeLive ? 1 : 2;
        if (prev.length <= minSnapshots) return prev;
        return prev.filter(x => x !== id);
      }
      return [...prev, id];
    });
  };

  // Compute union hierarchy scope starting at the current diagram & page across live + selected snapshots
  const hierarchyScope: HierarchyScopeResult = useMemo(() => {
    const pageKeys = new Set<string>();
    const diagramKeys = new Set<string>();
    const merge = (s: HierarchyScopeResult) => {
      s.pageKeys.forEach(k => pageKeys.add(k));
      s.diagramKeys.forEach(k => diagramKeys.add(k));
    };

    merge(
      collectHierarchyScopeFromRoot(
        currentDiagramFn,
        resolvedPageId,
        liveDiagramsMap || {},
        activeDocument
      )
    );

    const wsId = workspaceId || 'workspace1';
    for (const snapId of selectedSnapshotIds) {
      const snap = materializedSnapshots.find(s => s.id === snapId);
      const snapDiagrams =
        (snap?.diagrams && Object.keys(snap.diagrams).length > 0 ? snap.diagrams : null) ||
        snapshotDiagramsByKey[`${wsId}::${snapId}`];
      if (snapDiagrams) {
        merge(collectHierarchyScopeFromRoot(currentDiagramFn, resolvedPageId, snapDiagrams));
      }
    }

    return { pageKeys, diagramKeys };
  }, [
    currentDiagramFn,
    resolvedPageId,
    liveDiagramsMap,
    activeDocument,
    workspaceId,
    selectedSnapshotIds,
    materializedSnapshots,
    snapshotDiagramsByKey,
  ]);

  // Helper for computing snapshot total in the active scope (current level vs entire workspace)
  const getSnapshotDisplayTotal = React.useCallback(
    (s: WorkspaceSnapshot): number | undefined => {
      if (compareScope === 'workspace') {
        return s.stats?.numericTotalGbp;
      }
      const entries = s.materializedAggregations?.entries;
      if (!entries) return 0;
      let sum = 0;
      for (const e of entries) {
        if (
          e.type === 'number' &&
          e.evaluationStatus !== 'error' &&
          typeof e.numericValue === 'number' &&
          isEntryInHierarchyScope(e, hierarchyScope)
        ) {
          sum += e.numericValue;
        }
      }
      return Math.round(sum * 100) / 100;
    },
    [compareScope, hierarchyScope]
  );

  // Ordered comparison columns (chronological snapshots + optional Live Now) filtered by active scope
  const columns: ComparisonColumn[] = useMemo(() => {
    const selectedSnaps = materializedSnapshots.filter(s => selectedSnapshotIds.includes(s.id));
    const inScope = (e: MaterializedAggregationEntry) =>
      compareScope === 'workspace' || isEntryInHierarchyScope(e, hierarchyScope);

    const cols: ComparisonColumn[] = selectedSnaps.map(s => {
      const map = new Map<string, MaterializedAggregationEntry>();
      for (const e of s.materializedAggregations?.entries || []) {
        if (e.type === 'number' && inScope(e)) {
          map.set(e.itemKey, e);
        }
      }
      return {
        id: s.id,
        label: s.name,
        createdAt: s.createdAt,
        entriesMap: map,
      };
    });

    if (includeLive && liveEntries) {
      const map = new Map<string, MaterializedAggregationEntry>();
      for (const e of liveEntries) {
        if (e.type === 'number' && inScope(e)) map.set(e.itemKey, e);
      }
      cols.push({
        id: '__live__',
        label: 'Live Workspace',
        createdAt: new Date().toISOString(),
        isLive: true,
        entriesMap: map,
      });
    }

    return cols;
  }, [
    materializedSnapshots,
    selectedSnapshotIds,
    includeLive,
    liveEntries,
    compareScope,
    hierarchyScope,
  ]);

  // All distinct numeric field names & diagrams across selected columns
  const { availableFields, availableDiagrams } = useMemo(() => {
    const fieldMap = new Map<string, string>();
    const diagMap = new Map<string, string>();
    for (const col of columns) {
      col.entriesMap.forEach(e => {
        if (!fieldMap.has(e.fieldName)) fieldMap.set(e.fieldName, e.displayName);
        if (!diagMap.has(e.diagramFilename)) diagMap.set(e.diagramFilename, e.diagramTitle || e.diagramFilename);
      });
    }
    return {
      availableFields: Array.from(fieldMap.entries()).map(([id, label]) => ({ id, label })),
      availableDiagrams: Array.from(diagMap.entries()).map(([id, label]) => ({ id, label })),
    };
  }, [columns]);

  // Build unified aligned comparison rows across all selected columns
  const allRows: ComparisonRow[] = useMemo(() => {
    if (columns.length === 0) return [];
    const allKeys = new Set<string>();
    for (const col of columns) {
      col.entriesMap.forEach((_v, k) => allKeys.add(k));
    }

    const baseCol = columns[0];
    const latestCol = columns[columns.length - 1];
    const rows: ComparisonRow[] = [];

    allKeys.forEach(itemKey => {
      const entriesByColId: Record<string, MaterializedAggregationEntry | undefined> = {};
      const valuesByColId: Record<string, number | null> = {};
      let sampleEntry: MaterializedAggregationEntry | undefined;
      const formulaSignatures = new Set<string>();

      for (const col of columns) {
        const e = col.entriesMap.get(itemKey);
        entriesByColId[col.id] = e;
        if (e) {
          if (!sampleEntry) sampleEntry = e;
          formulaSignatures.add(formatFormulaText(e));
        }
        valuesByColId[col.id] =
          e && e.evaluationStatus !== 'error' && typeof e.numericValue === 'number'
            ? e.numericValue
            : null;
      }

      if (!sampleEntry) return;

      const baseEntry = entriesByColId[baseCol.id];
      const latestEntry = entriesByColId[latestCol.id];
      const baselineValue = valuesByColId[baseCol.id] ?? null;
      const latestValue = valuesByColId[latestCol.id] ?? null;

      let deltaAbs: number | null = null;
      let deltaPct: number | null = null;
      if (baselineValue !== null && latestValue !== null) {
        deltaAbs = Math.round((latestValue - baselineValue) * 100) / 100;
        deltaPct = baselineValue !== 0 ? (deltaAbs / Math.abs(baselineValue)) * 100 : null;
      } else if (baselineValue === null && latestValue !== null) {
        deltaAbs = Math.round(latestValue * 100) / 100;
      } else if (baselineValue !== null && latestValue === null) {
        deltaAbs = Math.round(-baselineValue * 100) / 100;
        deltaPct = -100;
      }

      const statusChanged: 'added' | 'removed' | 'normal' =
        !baseEntry && latestEntry ? 'added' : baseEntry && !latestEntry ? 'removed' : 'normal';

      rows.push({
        itemKey,
        nodeLabel: (latestEntry || sampleEntry).nodeLabel,
        diagramFilename: sampleEntry.diagramFilename,
        diagramTitle: (latestEntry || sampleEntry).diagramTitle,
        pageId: sampleEntry.pageId,
        pageTitle: (latestEntry || sampleEntry).pageTitle,
        fieldName: sampleEntry.fieldName,
        displayName: (latestEntry || sampleEntry).displayName,
        latestEntry: latestEntry || sampleEntry,
        baselineEntry: baseEntry,
        valuesByColId,
        entriesByColId,
        baselineValue,
        latestValue,
        deltaAbs,
        deltaPct,
        paramsChanged: formulaSignatures.size > 1,
        statusChanged,
      });
    });

    return rows;
  }, [columns]);

  // Apply filters & sorting
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allRows.filter(row => {
      if (selectedField !== 'all' && row.fieldName !== selectedField) return false;
      if (selectedDiagram !== 'all' && row.diagramFilename !== selectedDiagram) return false;
      if (movementFilter === 'gaining' && !(row.deltaAbs !== null && row.deltaAbs > 0.004)) return false;
      if (movementFilter === 'losing' && !(row.deltaAbs !== null && row.deltaAbs < -0.004)) return false;
      if (movementFilter === 'param_changed' && !row.paramsChanged) return false;
      if (movementFilter === 'added_removed' && row.statusChanged === 'normal') return false;

      if (q) {
        const formulaText = formatFormulaText(row.latestEntry).toLowerCase();
        const baseFormulaText = formatFormulaText(row.baselineEntry).toLowerCase();
        const hay = `${row.nodeLabel} ${row.diagramFilename} ${row.pageTitle} ${row.displayName} ${formulaText} ${baseFormulaText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'node') {
        cmp = a.nodeLabel.localeCompare(b.nodeLabel);
      } else if (sortKey === 'baseline') {
        cmp = (a.baselineValue ?? -Infinity) - (b.baselineValue ?? -Infinity);
      } else if (sortKey === 'latest') {
        cmp = (a.latestValue ?? -Infinity) - (b.latestValue ?? -Infinity);
      } else if (sortKey === 'deltaPct') {
        cmp = (a.deltaPct ?? -Infinity) - (b.deltaPct ?? -Infinity);
      } else {
        cmp = (a.deltaAbs ?? -Infinity) - (b.deltaAbs ?? -Infinity);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [allRows, searchQuery, selectedField, selectedDiagram, movementFilter, sortKey, sortDir]);

  // Summary KPIs computed over filteredRows
  const summary = useMemo(() => {
    const totalsByColId: Record<string, number> = {};
    for (const col of columns) {
      let sum = 0;
      for (const row of filteredRows) {
        const v = row.valuesByColId[col.id];
        if (typeof v === 'number') sum += v;
      }
      totalsByColId[col.id] = Math.round(sum * 100) / 100;
    }

    const baseCol = columns[0];
    const latestCol = columns[columns.length - 1];
    const baseTotal = baseCol ? totalsByColId[baseCol.id] ?? 0 : 0;
    const latestTotal = latestCol ? totalsByColId[latestCol.id] ?? 0 : 0;
    const netDelta = Math.round((latestTotal - baseTotal) * 100) / 100;
    const netPct = baseTotal !== 0 ? (netDelta / Math.abs(baseTotal)) * 100 : null;

    let gaining = 0;
    let losing = 0;
    let flat = 0;
    let paramChanges = 0;
    for (const r of filteredRows) {
      if (r.paramsChanged) paramChanges++;
      if (r.deltaAbs !== null && r.deltaAbs > 0.004) gaining++;
      else if (r.deltaAbs !== null && r.deltaAbs < -0.004) losing++;
      else flat++;
    }

    return {
      totalsByColId,
      baseTotal,
      latestTotal,
      netDelta,
      netPct,
      gaining,
      losing,
      flat,
      paramChanges,
    };
  }, [columns, filteredRows]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'node' ? 'asc' : 'desc');
    }
  };

  const handleExportCsv = () => {
    if (columns.length === 0 || filteredRows.length === 0) return;
    const escapeCsv = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Node',
      'Diagram',
      'Page',
      'Field',
      'Function',
      'Parameters / Expression',
      ...columns.map(c => `${c.label} (${new Date(c.createdAt).toLocaleDateString()})`),
      'Net Change (£)',
      'Net Change (%)',
      'Status',
    ];

    const lines = [header.map(escapeCsv).join(',')];
    for (const r of filteredRows) {
      const e = r.latestEntry;
      lines.push(
        [
          r.nodeLabel,
          r.diagramFilename,
          r.pageTitle,
          r.displayName,
          e?.functionName || '',
          e?.isScriptEvaluated ? e.parametersRaw || '' : e?.rawValue || '',
          ...columns.map(c => {
            const val = r.valuesByColId[c.id];
            return val !== null && val !== undefined ? val.toFixed(2) : '';
          }),
          r.deltaAbs !== null ? r.deltaAbs.toFixed(2) : '',
          r.deltaPct !== null ? r.deltaPct.toFixed(2) : '',
          r.statusChanged !== 'normal' ? r.statusChanged : r.paramsChanged ? 'params changed' : 'ok',
        ]
          .map(escapeCsv)
          .join(',')
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeScopeSuffix =
      compareScope === 'current_level'
        ? `_${currentDiagramFn.replace(/\.json$/i, '').replace(/[^a-z0-9_-]/gi, '_')}_${resolvedPageTitle.replace(/[^a-z0-9_-]/gi, '_')}`
        : '_full_workspace';
    a.download = `${workspaceName}${safeScopeSuffix}_snapshot_comparison_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!isOpen) return null;

  const surfaceBg = isDark ? 'bg-slate-900' : 'bg-white';
  const subSurfaceBg = isDark ? 'bg-slate-950' : 'bg-slate-50';
  const borderCol = isDark ? 'border-slate-800' : 'border-slate-200';
  const textPrimary = isDark ? 'text-slate-100' : 'text-slate-900';
  const textMuted = isDark ? 'text-slate-400' : 'text-slate-500';
  const gainText = isDark ? 'text-emerald-400' : 'text-emerald-600';
  const lossText = isDark ? 'text-rose-400' : 'text-rose-600';
  const inputCls = isDark
    ? 'bg-slate-950 border-slate-700 text-slate-100 placeholder:text-slate-500'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400';

  const canCompare = columns.length >= 2;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-5">
      <div
        className={`w-full max-w-6xl ${surfaceBg} border ${borderCol} rounded-xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden`}
      >
        {/* Header */}
        <div className={`px-5 py-3.5 border-b ${borderCol} flex items-center justify-between ${subSurfaceBg}`}>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 rounded-lg">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <h2 className={`text-sm font-bold ${textPrimary} tracking-tight`}>
                Compare Snapshot Values
              </h2>
              <p className={`text-xs ${textMuted}`}>
                {compareScope === 'current_level' ? (
                  <>
                    Comparing{' '}
                    <span className={`font-mono font-medium ${textPrimary}`}>
                      {currentDiagramTitle} &rsaquo; {resolvedPageTitle}
                    </span>{' '}
                    &amp; descendants ({hierarchyScope.pageKeys.size}{' '}
                    {hierarchyScope.pageKeys.size === 1 ? 'page' : 'pages'},{' '}
                    {hierarchyScope.diagramKeys.size}{' '}
                    {hierarchyScope.diagramKeys.size === 1 ? 'diagram' : 'diagrams'})
                  </>
                ) : (
                  <>
                    Comparing entire workspace{' '}
                    <span className="font-mono font-medium">{workspaceName}</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (isCreatingSnapshot) {
                  setIsCreatingSnapshot(false);
                } else {
                  openCreateSnapshotForm();
                }
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer transition-colors shadow-xs"
              title="Create a new workspace snapshot right now without leaving comparison"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isCreatingSnapshot ? 'Close Form' : 'Take Snapshot'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!canCompare || filteredRows.length === 0}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                isDark
                  ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                  : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className={`p-1.5 rounded-lg cursor-pointer ${
                isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200'
              }`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Snapshot Action Notice Banner */}
          {snapshotNotice && (
            <div className="p-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-xs flex items-center justify-between gap-2 shadow-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="font-medium">{snapshotNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setSnapshotNotice(null)}
                className="text-emerald-400 hover:text-emerald-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Inline Create Snapshot Form */}
          {isCreatingSnapshot && (
            <form
              onSubmit={handleCreateSnapshot}
              className={`p-4 ${subSurfaceBg} border-2 border-blue-500/50 rounded-xl space-y-3.5 shadow-lg`}
            >
              <div className={`flex items-center justify-between pb-2 border-b ${borderCol}`}>
                <div className="flex items-center gap-2">
                  <div className="p-1 rounded bg-blue-500/20 text-blue-400">
                    <FolderArchive className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-xs font-bold text-blue-400 block">Take Full-Workspace Snapshot</span>
                    <span className={`text-[10px] ${textMuted}`}>Create a new checkpoint directly without leaving this comparison view</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCreatingSnapshot(false)}
                  disabled={isSubmittingSnapshot}
                  className={`text-xs cursor-pointer ${textMuted} hover:underline`}
                >
                  Cancel
                </button>
              </div>

              {/* Mode Selector */}
              <div>
                <label className={`text-[11px] font-semibold block mb-1.5 ${textPrimary}`}>
                  Snapshot Mode
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setSnapshotMode('both')}
                    className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      snapshotMode === 'both'
                        ? isDark
                          ? 'border-blue-500 bg-blue-500/15 text-slate-100 ring-1 ring-blue-500/40'
                          : 'border-blue-600 bg-blue-50 text-slate-900 ring-1 ring-blue-600/30'
                        : `${borderCol} ${surfaceBg} ${textMuted} hover:border-slate-500`
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <Layers className="w-3.5 h-3.5 text-blue-500" />
                      <span>Both Snapshots</span>
                    </div>
                    <p className={`text-[11px] mt-1 leading-snug ${textMuted}`}>
                      Creates a linked Raw Backup + Materialized Values snapshot pair.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSnapshotMode('materialized')}
                    className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      snapshotMode === 'materialized'
                        ? isDark
                          ? 'border-emerald-500 bg-emerald-500/15 text-slate-100 ring-1 ring-emerald-500/40'
                          : 'border-emerald-600 bg-emerald-50 text-slate-900 ring-1 ring-emerald-600/30'
                        : `${borderCol} ${surfaceBg} ${textMuted} hover:border-slate-500`
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <Calculator className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Materialized Only</span>
                    </div>
                    <p className={`text-[11px] mt-1 leading-snug ${textMuted}`}>
                      Evaluates all Python scripts &amp; freezes values + formulas.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSnapshotMode('standard')}
                    className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      snapshotMode === 'standard'
                        ? isDark
                          ? 'border-slate-400 bg-slate-800 text-slate-100 ring-1 ring-slate-400/40'
                          : 'border-slate-500 bg-slate-100 text-slate-900 ring-1 ring-slate-500/30'
                        : `${borderCol} ${surfaceBg} ${textMuted} hover:border-slate-500`
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <FolderArchive className="w-3.5 h-3.5 text-slate-400" />
                      <span>Raw Backup Only</span>
                    </div>
                    <p className={`text-[11px] mt-1 leading-snug ${textMuted}`}>
                      Backs up workspace diagrams &amp; scripts without evaluating values.
                    </p>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={`text-[11px] font-medium block mb-1 ${textMuted}`}>
                    Snapshot Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Portfolio Close - Dec 2026"
                    value={snapshotName}
                    onChange={e => setSnapshotName(e.target.value)}
                    className={`w-full border rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-500 ${inputCls}`}
                  />
                </div>
                <div>
                  <label className={`text-[11px] font-medium block mb-1 ${textMuted}`}>
                    Notes / Summary (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Rebalanced portfolio before Q4 compare"
                    value={changesSummary}
                    onChange={e => setChangesSummary(e.target.value)}
                    className={`w-full border rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-500 ${inputCls}`}
                  />
                </div>
              </div>

              {createSnapshotError && (
                <div className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{createSnapshotError}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className={`text-[11px] ${textMuted}`}>
                  Evaluates &amp; archives all {diagramCount} diagram {diagramCount === 1 ? 'file' : 'files'} across {workspaceName}.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsCreatingSnapshot(false)}
                    disabled={isSubmittingSnapshot}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                      isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-300 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingSnapshot}
                    className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors shadow-sm"
                  >
                    {isSubmittingSnapshot ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>
                          {snapshotMode === 'standard'
                            ? 'Backing up workspace...'
                            : 'Evaluating scripts & saving...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          {snapshotMode === 'both'
                            ? 'Create Backup + Materialized Pair'
                            : snapshotMode === 'materialized'
                            ? 'Create Materialized Snapshot'
                            : 'Create Workspace Backup'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          )}

          {materializedSnapshots.length === 0 ? (
            <div className={`py-14 text-center border border-dashed ${borderCol} rounded-xl space-y-3`}>
              <TrendingUp className={`w-9 h-9 mx-auto ${textMuted} opacity-60`} />
              <div>
                <p className={`text-sm font-semibold ${textPrimary}`}>
                  No Materialized Snapshots Available Yet
                </p>
                <p className={`text-xs ${textMuted} mt-1 max-w-md mx-auto`}>
                  Take at least two Materialized snapshots over time (or one Materialized snapshot to compare against live values) to track gains and losses.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={openCreateSnapshotForm}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-2 shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  <span>Take First Snapshot Now</span>
                </button>
                {onOpenSnapshotsModal && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSnapshotsModal();
                    }}
                    className={`px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                      isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-300 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    Open Workspace Snapshots
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Snapshot Picker Strip */}
              <div className={`p-3.5 rounded-xl border ${borderCol} ${subSurfaceBg} space-y-2.5`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-3.5 h-3.5 text-blue-500" />
                    <span className={`text-xs font-semibold ${textPrimary}`}>
                      Snapshots in Comparison ({columns.length} selected)
                    </span>
                    <span className={`text-[11px] ${textMuted}`}>
                      Select 2 or more chronological points
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      className={`inline-flex rounded-lg border ${borderCol} p-0.5 ${surfaceBg} text-[11px]`}
                      title="Compare only the current diagram/page and its descendants, or switch to the entire workspace"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCompareScope('current_level');
                          setSelectedDiagram('all');
                        }}
                        className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                          compareScope === 'current_level' ? 'bg-blue-600 text-white' : textMuted
                        }`}
                      >
                        Current Level ({hierarchyScope.pageKeys.size}{' '}
                        {hierarchyScope.pageKeys.size === 1 ? 'page' : 'pages'})
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompareScope('workspace')}
                        className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                          compareScope === 'workspace' ? 'bg-blue-600 text-white' : textMuted
                        }`}
                      >
                        Entire Workspace
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIncludeLive(v => !v)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        includeLive
                          ? isDark
                            ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                            : 'bg-cyan-50 border-cyan-300 text-cyan-800'
                          : `${surfaceBg} ${borderCol} ${textMuted}`
                      }`}
                    >
                      {includeLive ? <Check className="w-3 h-3" /> : <RefreshCw className="w-3 h-3" />}
                      <span>Include Live Workspace</span>
                    </button>

                    {includeLive && (
                      <button
                        type="button"
                        onClick={() => void evaluateLiveWorkspace()}
                        disabled={isEvaluatingLive}
                        className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${surfaceBg} ${borderCol} ${textMuted} hover:text-blue-400`}
                        title="Re-evaluate live Python prices now"
                      >
                        {isEvaluatingLive ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        <span>Refresh Live</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openCreateSnapshotForm}
                    className={`text-left px-3 py-1.5 rounded-lg border border-dashed text-xs transition-colors cursor-pointer flex items-center gap-1.5 font-medium ${
                      isDark
                        ? 'border-blue-500/50 text-blue-400 hover:bg-blue-500/10'
                        : 'border-blue-400 text-blue-600 hover:bg-blue-50'
                    }`}
                    title="Take a new workspace snapshot to add to comparison"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Take New Snapshot</span>
                  </button>

                  {materializedSnapshots.map(s => {
                    const isSelected = selectedSnapshotIds.includes(s.id);
                    const total = getSnapshotDisplayTotal(s);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleSnapshotSelection(s.id)}
                        className={`text-left px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer flex items-center gap-2 ${
                          isSelected
                            ? isDark
                              ? 'bg-blue-600/20 border-blue-500 text-slate-100'
                              : 'bg-blue-50 border-blue-600 text-slate-900'
                            : `${surfaceBg} ${borderCol} ${textMuted} opacity-75 hover:opacity-100`
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                            isSelected
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : borderCol
                          }`}
                        >
                          {isSelected && <Check className="w-2.5 h-2.5" />}
                        </span>
                        <span className="font-semibold">{s.name}</span>
                        <span className={`font-mono text-[10px] ${textMuted}`}>
                          {new Date(s.createdAt).toLocaleDateString()}
                        </span>
                        {typeof total === 'number' && (
                          <span className="font-mono tabular-nums text-[11px] font-semibold text-emerald-500">
                            {formatGbp(total)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {!canCompare ? (
                <div className={`p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400 text-xs flex items-center justify-between gap-3`}>
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Select at least 2 snapshots (or toggle <strong>Include Live Workspace</strong>) to compare values.
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  {/* 4-Column Summary KPI Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className={`p-3.5 rounded-xl border ${borderCol} ${subSurfaceBg}`}>
                      <div className={`text-[11px] font-medium ${textMuted} truncate`}>
                        Baseline · {columns[0]?.label}
                      </div>
                      <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${textPrimary}`}>
                        {formatGbp(summary.baseTotal)}
                      </div>
                      <div className={`text-[11px] font-mono ${textMuted} mt-0.5`}>
                        {new Date(columns[0].createdAt).toLocaleString()}
                      </div>
                    </div>

                    <div className={`p-3.5 rounded-xl border ${borderCol} ${subSurfaceBg}`}>
                      <div className={`text-[11px] font-medium ${textMuted} truncate`}>
                        Latest · {columns[columns.length - 1]?.label}
                      </div>
                      <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${textPrimary}`}>
                        {formatGbp(summary.latestTotal)}
                      </div>
                      <div className={`text-[11px] font-mono ${textMuted} mt-0.5`}>
                        {new Date(columns[columns.length - 1].createdAt).toLocaleString()}
                      </div>
                    </div>

                    <div className={`p-3.5 rounded-xl border ${borderCol} ${subSurfaceBg}`}>
                      <div className={`text-[11px] font-medium ${textMuted}`}>
                        Net Change (Baseline &rarr; Latest)
                      </div>
                      <div
                        className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                          summary.netDelta > 0.004
                            ? gainText
                            : summary.netDelta < -0.004
                            ? lossText
                            : textPrimary
                        }`}
                      >
                        {formatDeltaGbp(summary.netDelta)}
                      </div>
                      <div
                        className={`text-xs font-mono tabular-nums font-semibold mt-0.5 ${
                          summary.netDelta > 0.004
                            ? gainText
                            : summary.netDelta < -0.004
                            ? lossText
                            : textMuted
                        }`}
                      >
                        {formatPct(summary.netPct)} overall return
                      </div>
                    </div>

                    <div className={`p-3.5 rounded-xl border ${borderCol} ${subSurfaceBg}`}>
                      <div className={`text-[11px] font-medium ${textMuted}`}>
                        Holdings Breakdown ({filteredRows.length})
                      </div>
                      <div className="flex items-baseline gap-3 mt-1 font-mono tabular-nums text-sm font-bold">
                        <span className={gainText}>▲ {summary.gaining} Gaining</span>
                        <span className={lossText}>▼ {summary.losing} Losing</span>
                      </div>
                      <div className={`text-[11px] font-mono tabular-nums ${textMuted} mt-1`}>
                        {summary.flat} flat · {summary.paramChanges} param changes
                      </div>
                    </div>
                  </div>

                  {/* Visual Trajectory / Holdings Chart */}
                  <div className={`p-4 rounded-xl border ${borderCol} ${subSurfaceBg}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <span className={`text-xs font-semibold ${textPrimary}`}>
                        {chartMode === 'portfolio'
                          ? 'Total Value Across Selected Snapshots'
                          : 'Top Holdings Net Gain / Loss'}
                      </span>
                      <div className={`inline-flex rounded-lg border ${borderCol} p-0.5 ${surfaceBg} text-[11px]`}>
                        <button
                          type="button"
                          onClick={() => setChartMode('portfolio')}
                          className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                            chartMode === 'portfolio' ? 'bg-blue-600 text-white' : textMuted
                          }`}
                        >
                          Portfolio Trajectory
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartMode('holdings')}
                          className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                            chartMode === 'holdings' ? 'bg-blue-600 text-white' : textMuted
                          }`}
                        >
                          Top Movers
                        </button>
                      </div>
                    </div>

                    {chartMode === 'portfolio' ? (
                      <PortfolioTrendSvg
                        columns={columns}
                        totalsByColId={summary.totalsByColId}
                        isDark={isDark}
                        hoveredIdx={hoveredChartIdx}
                        onHoverIdx={setHoveredChartIdx}
                      />
                    ) : (
                      <TopMoversBarChart rows={filteredRows} isDark={isDark} />
                    )}
                  </div>

                  {/* Filter Bar */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${textMuted}`} />
                      <input
                        type="text"
                        placeholder="Search holding, node, function/ticker (e.g. TSLA), page..."
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        className={`w-full border rounded-lg pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-blue-500 ${inputCls}`}
                      />
                    </div>

                    <select
                      value={selectedField}
                      onChange={e => setSelectedField(e.target.value)}
                      className={`border rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-500 ${inputCls}`}
                    >
                      <option value="all">All numeric fields ({availableFields.length})</option>
                      {availableFields.map(f => (
                        <option key={f.id} value={f.id}>
                          @{f.label}
                        </option>
                      ))}
                    </select>

                    <select
                      value={selectedDiagram}
                      onChange={e => setSelectedDiagram(e.target.value)}
                      className={`border rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-500 ${inputCls}`}
                    >
                      <option value="all">All diagrams ({availableDiagrams.length})</option>
                      {availableDiagrams.map(d => (
                        <option key={d.id} value={d.id}>
                          {d.label} ({d.id})
                        </option>
                      ))}
                    </select>

                    <div className={`inline-flex rounded-lg border ${borderCol} p-0.5 ${subSurfaceBg} text-[11px]`}>
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'gaining', label: 'Gaining ▲' },
                          { id: 'losing', label: 'Losing ▼' },
                          { id: 'param_changed', label: 'Params Edited' },
                          { id: 'added_removed', label: 'Added/Removed' },
                        ] as const
                      ).map(m => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setMovementFilter(m.id)}
                          className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                            movementFilter === m.id ? 'bg-blue-600 text-white' : textMuted
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Multi-Snapshot Ledger Table */}
                  <div className={`border ${borderCol} rounded-xl overflow-hidden ${surfaceBg}`}>
                    <div className="overflow-x-auto max-h-[380px]">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className={`${subSurfaceBg} sticky top-0 z-10 border-b ${borderCol} text-[10px] uppercase tracking-wider ${textMuted}`}>
                          <tr>
                            <th className="py-2.5 px-3 font-semibold">
                              <button
                                type="button"
                                onClick={() => handleSort('node')}
                                className="inline-flex items-center gap-1 cursor-pointer hover:text-blue-400"
                              >
                                <span>Holding / Node</span>
                                <ArrowUpDown className="w-3 h-3" />
                              </button>
                            </th>
                            <th className="py-2.5 px-3 font-semibold">Formula &amp; Parameters</th>
                            {columns.map((col, cIdx) => {
                              const isBase = cIdx === 0;
                              const isLatest = cIdx === columns.length - 1;
                              return (
                                <th key={col.id} className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                                  {isBase || isLatest ? (
                                    <button
                                      type="button"
                                      onClick={() => handleSort(isBase ? 'baseline' : 'latest')}
                                      className="inline-flex items-center gap-1 cursor-pointer hover:text-blue-400"
                                    >
                                      <span>{col.label}</span>
                                      <ArrowUpDown className="w-3 h-3" />
                                    </button>
                                  ) : (
                                    <span>{col.label}</span>
                                  )}
                                  <div className="text-[9px] font-mono font-normal opacity-75">
                                    {col.isLive ? 'Live Now' : new Date(col.createdAt).toLocaleDateString()}
                                  </div>
                                </th>
                              );
                            })}
                            {columns.length >= 3 && (
                              <th className="py-2.5 px-3 font-semibold text-center">Trend</th>
                            )}
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleSort('deltaAbs')}
                                className="inline-flex items-center gap-1 cursor-pointer hover:text-blue-400"
                              >
                                <span>Net Gain / Loss</span>
                                <ArrowUpDown className="w-3 h-3" />
                              </button>
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleSort('deltaPct')}
                                className="inline-flex items-center gap-1 cursor-pointer hover:text-blue-400"
                              >
                                <span>% Change</span>
                                <ArrowUpDown className="w-3 h-3" />
                              </button>
                            </th>
                          </tr>
                        </thead>

                        <tbody className={`divide-y ${borderCol}`}>
                          {filteredRows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={columns.length + (columns.length >= 3 ? 5 : 4)}
                                className={`py-8 text-center text-xs ${textMuted}`}
                              >
                                {allRows.length === 0 && compareScope === 'current_level' ? (
                                  <div className="space-y-2">
                                    <p>
                                      No numeric <span className="font-mono">@number</span> tags found in{' '}
                                      <span className="font-mono font-medium">
                                        {currentDiagramTitle} &rsaquo; {resolvedPageTitle}
                                      </span>{' '}
                                      or its descendants.
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => setCompareScope('workspace')}
                                      className="px-3 py-1 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 text-xs font-medium cursor-pointer"
                                    >
                                      Switch to Entire Workspace
                                    </button>
                                  </div>
                                ) : (
                                  'No entries match the current filters.'
                                )}
                              </td>
                            </tr>
                          ) : (
                            filteredRows.map(row => {
                              const delta = row.deltaAbs;
                              const isGain = delta !== null && delta > 0.004;
                              const isLoss = delta !== null && delta < -0.004;
                              const latestE = row.latestEntry;
                              const baseE = row.baselineEntry;

                              return (
                                <tr
                                  key={row.itemKey}
                                  className={isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}
                                >
                                  <td className="py-2 px-3 align-top">
                                    <div className={`font-semibold ${textPrimary} flex items-center gap-1.5`}>
                                      <span>{row.nodeLabel}</span>
                                      {row.statusChanged === 'added' && (
                                        <span className="text-[10px] font-mono text-emerald-500">NEW</span>
                                      )}
                                      {row.statusChanged === 'removed' && (
                                        <span className="text-[10px] font-mono text-rose-500">REMOVED</span>
                                      )}
                                    </div>
                                    <div className={`text-[11px] ${textMuted} font-mono`}>
                                      {row.diagramFilename} &rsaquo; {row.pageTitle} · @{row.displayName}
                                    </div>
                                  </td>

                                  <td className="py-2 px-3 align-top font-mono text-[11px]">
                                    <div>
                                      {latestE?.isScriptEvaluated ? (
                                        <span>
                                          <span className="text-purple-400 font-semibold">
                                            {latestE.functionName}
                                          </span>
                                          <span className={textMuted}>({latestE.parametersRaw || ''})</span>
                                        </span>
                                      ) : (
                                        <span className={textMuted}>{latestE?.rawValue || '—'}</span>
                                      )}
                                    </div>
                                    {row.paramsChanged && baseE && (
                                      <div className="text-[10px] text-amber-500 mt-0.5">
                                        Baseline was: {formatFormulaText(baseE)}
                                      </div>
                                    )}
                                  </td>

                                  {columns.map((col, cIdx) => {
                                    const val = row.valuesByColId[col.id];
                                    const entry = row.entriesByColId[col.id];
                                    const prevVal = cIdx > 0 ? row.valuesByColId[columns[cIdx - 1].id] : null;
                                    const stepDiff =
                                      cIdx > 0 && val !== null && prevVal !== null
                                        ? Math.round((val - prevVal) * 100) / 100
                                        : null;

                                    return (
                                      <td
                                        key={col.id}
                                        className="py-2 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap"
                                      >
                                        {entry?.evaluationStatus === 'error' ? (
                                          <span className="text-amber-500 text-[11px]" title={entry.evaluationError}>
                                            Err
                                          </span>
                                        ) : (
                                          <span className={textPrimary}>{formatGbp(val)}</span>
                                        )}
                                        {columns.length >= 3 && stepDiff !== null && Math.abs(stepDiff) > 0.004 && (
                                          <div
                                            className={`text-[10px] ${
                                              stepDiff > 0 ? gainText : lossText
                                            }`}
                                          >
                                            {stepDiff > 0 ? '▲ +' : '▼ -'}
                                            {formatGbp(Math.abs(stepDiff))}
                                          </div>
                                        )}
                                      </td>
                                    );
                                  })}

                                  {columns.length >= 3 && (
                                    <td className="py-2 px-3 align-middle text-center">
                                      <MiniSparkline
                                        values={columns.map(c => row.valuesByColId[c.id])}
                                        isGain={isGain}
                                        isLoss={isLoss}
                                      />
                                    </td>
                                  )}

                                  <td
                                    className={`py-2 px-3 align-top text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                      isGain ? gainText : isLoss ? lossText : textMuted
                                    }`}
                                  >
                                    {formatDeltaGbp(row.deltaAbs)}
                                  </td>

                                  <td
                                    className={`py-2 px-3 align-top text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                      isGain ? gainText : isLoss ? lossText : textMuted
                                    }`}
                                  >
                                    {formatPct(row.deltaPct)}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>

                        {/* Totals Footer Row */}
                        {filteredRows.length > 0 && (
                          <tfoot className={`${subSurfaceBg} sticky bottom-0 border-t-2 ${borderCol} font-mono tabular-nums font-bold`}>
                            <tr>
                              <td className={`py-2.5 px-3 font-sans ${textPrimary}`}>
                                Total ({filteredRows.length} items)
                              </td>
                              <td className={`py-2.5 px-3 text-[11px] font-normal ${textMuted}`}>
                                —
                              </td>
                              {columns.map(col => (
                                <td key={col.id} className={`py-2.5 px-3 text-right whitespace-nowrap ${textPrimary}`}>
                                  {formatGbp(summary.totalsByColId[col.id])}
                                </td>
                              ))}
                              {columns.length >= 3 && <td />}
                              <td
                                className={`py-2.5 px-3 text-right whitespace-nowrap ${
                                  summary.netDelta > 0.004
                                    ? gainText
                                    : summary.netDelta < -0.004
                                    ? lossText
                                    : textMuted
                                }`}
                              >
                                {formatDeltaGbp(summary.netDelta)}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right whitespace-nowrap ${
                                  summary.netDelta > 0.004
                                    ? gainText
                                    : summary.netDelta < -0.004
                                    ? lossText
                                    : textMuted
                                }`}
                              >
                                {formatPct(summary.netPct)}
                              </td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className={`px-5 py-3 border-t ${borderCol} ${subSurfaceBg} flex items-center justify-between text-xs ${textMuted}`}>
          <div className="flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-blue-500" />
            <span>
              {compareScope === 'current_level'
                ? `Scoped to ${currentDiagramTitle} › ${resolvedPageTitle} and descendants`
                : 'Scope: Entire workspace'}{' '}
              · Matching items by Diagram &rsaquo; Page &rsaquo; Node &rsaquo; Field.
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-1.5 rounded-lg border font-medium cursor-pointer ${
              isDark
                ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
            }`}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

// =========================================================================
// Inline SVG Portfolio Trajectory Chart
// =========================================================================
const PortfolioTrendSvg: React.FC<{
  columns: ComparisonColumn[];
  totalsByColId: Record<string, number>;
  isDark: boolean;
  hoveredIdx: number | null;
  onHoverIdx: (idx: number | null) => void;
}> = ({ columns, totalsByColId, isDark, hoveredIdx, onHoverIdx }) => {
  const width = 780;
  const height = 160;
  const padL = 68;
  const padR = 28;
  const padT = 18;
  const padB = 34;

  const values = columns.map(c => totalsByColId[c.id] ?? 0);
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const span = maxV - minV;
  const yMin = span === 0 ? Math.max(0, minV * 0.9) : Math.max(0, minV - span * 0.15);
  const yMax = span === 0 ? minV * 1.1 + 10 : maxV + span * 0.15;
  const ySpan = Math.max(1, yMax - yMin);

  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const points = columns.map((c, idx) => {
    const x = columns.length === 1 ? padL + plotW / 2 : padL + (idx / (columns.length - 1)) * plotW;
    const val = values[idx];
    const y = padT + plotH - ((val - yMin) / ySpan) * plotH;
    return { x, y, val, col: c };
  });

  const isOverallGain = values.length >= 2 && values[values.length - 1] >= values[0];
  const strokeHex = isOverallGain ? '#16A34A' : '#DC2626';
  const fillRgba = isOverallGain ? 'rgba(22,163,74,0.14)' : 'rgba(220,38,38,0.14)';

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const gridLineColor = isDark ? '#1e293b' : '#e2e8f0';
  const labelColor = isDark ? '#94a3b8' : '#64748b';

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-40 select-none overflow-visible">
        {[0, 0.5, 1].map(frac => {
          const y = padT + plotH * (1 - frac);
          const v = yMin + ySpan * frac;
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke={gridLineColor} strokeDasharray="3 3" />
              <text
                x={padL - 8}
                y={y + 3}
                textAnchor="end"
                fontSize="10"
                fill={labelColor}
                fontFamily="monospace"
              >
                {v >= 1000 ? `£${(v / 1000).toFixed(1)}k` : `£${v.toFixed(0)}`}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill={fillRgba} />}
        {linePath && <path d={linePath} fill="none" stroke={strokeHex} strokeWidth="2.5" strokeLinejoin="round" />}

        {points.map((pt, idx) => {
          const isHovered = hoveredIdx === idx;
          return (
            <g
              key={pt.col.id}
              onMouseEnter={() => onHoverIdx(idx)}
              onMouseLeave={() => onHoverIdx(null)}
              className="cursor-pointer"
            >
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isHovered ? 6 : 4.5}
                fill={isDark ? '#0f172a' : '#ffffff'}
                stroke={strokeHex}
                strokeWidth="2.5"
              />
              <text
                x={pt.x}
                y={height - 12}
                textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
                fontSize="10"
                fill={labelColor}
              >
                {pt.col.label.length > 18 ? `${pt.col.label.slice(0, 16)}…` : pt.col.label}
              </text>
              <text
                x={pt.x}
                y={pt.y - 9}
                textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
                fontSize="10"
                fontWeight="bold"
                fill={isDark ? '#e2e8f0' : '#0f172a'}
                fontFamily="monospace"
              >
                {formatGbp(pt.val)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

// =========================================================================
// Horizontal Top Movers Bar Chart
// =========================================================================
const TopMoversBarChart: React.FC<{ rows: ComparisonRow[]; isDark: boolean }> = ({ rows, isDark }) => {
  const movers = useMemo(() => {
    return [...rows]
      .filter(r => r.deltaAbs !== null && Math.abs(r.deltaAbs) > 0.004)
      .sort((a, b) => Math.abs(b.deltaAbs || 0) - Math.abs(a.deltaAbs || 0))
      .slice(0, 8);
  }, [rows]);

  if (movers.length === 0) {
    return (
      <div className={`py-8 text-center text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
        All displayed items have identical values between baseline and latest snapshot.
      </div>
    );
  }

  const maxAbs = Math.max(...movers.map(m => Math.abs(m.deltaAbs || 0)), 1);

  return (
    <div className="space-y-2">
      {movers.map(m => {
        const val = m.deltaAbs || 0;
        const pctWidth = Math.max(4, Math.round((Math.abs(val) / maxAbs) * 100));
        const isPos = val >= 0;
        return (
          <div key={m.itemKey} className="grid grid-cols-12 items-center gap-2 text-xs">
            <div className={`col-span-4 truncate font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
              {m.nodeLabel}{' '}
              <span className={`font-mono text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                ({m.latestEntry?.parameters?.[0] ?? m.displayName})
              </span>
            </div>
            <div className="col-span-5 h-3.5 rounded bg-slate-500/10 overflow-hidden flex items-center">
              <div
                style={{ width: `${pctWidth}%` }}
                className={`h-full rounded ${isPos ? 'bg-emerald-500' : 'bg-rose-500'}`}
              />
            </div>
            <div
              className={`col-span-3 text-right font-mono tabular-nums font-semibold ${
                isPos
                  ? isDark
                    ? 'text-emerald-400'
                    : 'text-emerald-600'
                  : isDark
                  ? 'text-rose-400'
                  : 'text-rose-600'
              }`}
            >
              {formatDeltaGbp(val)} ({formatPct(m.deltaPct)})
            </div>
          </div>
        );
      })}
    </div>
  );
};

// =========================================================================
// Micro-Sparkline for 3+ Snapshots
// =========================================================================
const MiniSparkline: React.FC<{
  values: Array<number | null>;
  isGain: boolean;
  isLoss: boolean;
}> = ({ values, isGain, isLoss }) => {
  const nums = values.filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
  if (nums.length < 2) {
    return <Minus className="w-3 h-3 mx-auto text-slate-500" />;
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = Math.max(1e-6, max - min);
  const w = 68;
  const h = 20;
  const pad = 3;

  const pts = values
    .map((v, i) => {
      if (v === null) return null;
      const x = values.length === 1 ? w / 2 : pad + (i / (values.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .filter((p): p is string => Boolean(p));

  const color = isGain ? '#16A34A' : isLoss ? '#DC2626' : '#64748B';

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="mx-auto">
      <polyline fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" points={pts.join(' ')} />
    </svg>
  );
};
