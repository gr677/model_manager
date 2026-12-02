/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  AppTheme,
  DiagramVersion,
  UserRole,
  WorkspaceSnapshot,
} from '../../types/diagram';
import { THEMES } from '../../utils/themeConfig';
import {
  History,
  RotateCcw,
  Plus,
  Clock,
  User,
  X,
  FolderArchive,
  Calculator,
  Layers,
  ChevronDown,
  ChevronRight,
  Trash2,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  Snowflake,
  Loader2,
} from 'lucide-react';

interface VersionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  snapshots: WorkspaceSnapshot[];
  legacyVersions?: DiagramVersion[];
  workspaceName: string;
  diagramCount: number;
  userRole: UserRole;
  theme?: AppTheme;
  isLoadingSnapshots?: boolean;
  onCreateSnapshot: (params: {
    name: string;
    description: string;
    summary: string;
    mode: 'both' | 'materialized' | 'standard';
  }) => Promise<void>;
  onRestoreSnapshot: (snapshotId: string, restoreMode: 'formulas' | 'frozen') => Promise<void>;
  onDeleteSnapshot: (snapshotId: string) => Promise<void>;
  onRestoreLegacyVersion?: (versionId: string) => Promise<void>;
  onOpenCompareModal: () => void;
}

type FilterKind = 'all' | 'materialized' | 'standard';

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  isOpen,
  onClose,
  snapshots,
  legacyVersions = [],
  workspaceName,
  diagramCount,
  userRole,
  theme = 'dark',
  isLoadingSnapshots = false,
  onCreateSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
  onRestoreLegacyVersion,
  onOpenCompareModal,
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const [snapshotMode, setSnapshotMode] = useState<'both' | 'materialized' | 'standard'>('both');
  const [snapshotName, setSnapshotName] = useState('');
  const [snapshotDesc, setSnapshotDesc] = useState('');
  const [changesSummary, setChangesSummary] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [expandedMaterializedIds, setExpandedMaterializedIds] = useState<Set<string>>(new Set());
  const [inspectedSearchById, setInspectedSearchById] = useState<Record<string, string>>({});
  const [confirmRestoreId, setConfirmRestoreId] = useState<{
    id: string;
    mode: 'formulas' | 'frozen';
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busySnapshotId, setBusySnapshotId] = useState<string | null>(null);
  const [showLegacy, setShowLegacy] = useState(false);

  const themeDef = THEMES[theme] || THEMES.dark;
  const isDark = themeDef.isDark;

  const materializedCount = useMemo(
    () => snapshots.filter(s => s.kind === 'materialized').length,
    [snapshots]
  );

  const filteredSnapshots = useMemo(() => {
    if (filterKind === 'all') return snapshots;
    return snapshots.filter(s => s.kind === filterKind);
  }, [snapshots, filterKind]);

  if (!isOpen) return null;

  const canManage = userRole === 'admin' || userRole === 'editor';

  const openCreateForm = () => {
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    setSnapshotName(`Snapshot ${stamp}`);
    setSnapshotDesc('');
    setChangesSummary('');
    setCreateError(null);
    setIsCreating(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshotName.trim()) return;
    setIsSubmitting(true);
    setCreateError(null);
    try {
      await onCreateSnapshot({
        name: snapshotName.trim(),
        description: snapshotDesc.trim(),
        summary: changesSummary.trim(),
        mode: snapshotMode,
      });
      setIsCreating(false);
      setSnapshotName('');
      setSnapshotDesc('');
      setChangesSummary('');
    } catch (err: any) {
      setCreateError(err?.message || 'Failed to create workspace snapshot.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleInspectMaterialized = (id: string) => {
    setExpandedMaterializedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmRestore = async (snapshotId: string, mode: 'formulas' | 'frozen') => {
    setBusySnapshotId(snapshotId);
    try {
      await onRestoreSnapshot(snapshotId, mode);
      setConfirmRestoreId(null);
    } finally {
      setBusySnapshotId(null);
    }
  };

  const handleConfirmDelete = async (snapshotId: string) => {
    setBusySnapshotId(snapshotId);
    try {
      await onDeleteSnapshot(snapshotId);
      setConfirmDeleteId(null);
    } finally {
      setBusySnapshotId(null);
    }
  };

  const surfaceBg = isDark ? 'bg-slate-900' : 'bg-white';
  const subSurfaceBg = isDark ? 'bg-slate-950' : 'bg-slate-50';
  const borderCol = isDark ? 'border-slate-800' : 'border-slate-200';
  const textPrimary = isDark ? 'text-slate-100' : 'text-slate-900';
  const textMuted = isDark ? 'text-slate-400' : 'text-slate-500';
  const inputCls = isDark
    ? 'bg-slate-900 border-slate-700 text-slate-100 placeholder:text-slate-500'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <div
        className={`w-full max-w-4xl ${surfaceBg} border ${borderCol} rounded-xl shadow-2xl flex flex-col max-h-[88vh] overflow-hidden`}
      >
        {/* Header */}
        <div className={`px-5 py-4 border-b ${borderCol} flex items-center justify-between ${subSurfaceBg}`}>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-600/15 text-blue-500 border border-blue-500/30 rounded-lg">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h2 className={`text-sm font-bold ${textPrimary} tracking-tight`}>
                Workspace Snapshots
              </h2>
              <p className={`text-xs ${textMuted}`}>
                Full backup of <span className="font-mono font-medium">{workspaceName}</span> ({diagramCount} diagram{' '}
                {diagramCount === 1 ? 'file' : 'files'}) &amp; materialized script values
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCompareModal();
              }}
              disabled={materializedCount === 0}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                materializedCount === 0
                  ? isDark
                    ? 'border-slate-800 bg-slate-900 text-slate-600 cursor-not-allowed'
                    : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                  : isDark
                  ? 'border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300'
                  : 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
              }`}
              title={
                materializedCount === 0
                  ? 'Take at least one Materialized snapshot to compare values'
                  : 'Compare materialized asset & portfolio values across snapshots'
              }
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Compare Values</span>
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

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Action / Filter bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={`inline-flex rounded-lg border ${borderCol} p-0.5 ${subSurfaceBg} text-xs`}>
              {(
                [
                  { id: 'all', label: `All (${snapshots.length})` },
                  { id: 'materialized', label: `Materialized (${materializedCount})` },
                  { id: 'standard', label: `Raw Backup (${snapshots.length - materializedCount})` },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterKind(tab.id)}
                  className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    filterKind === tab.id
                      ? 'bg-blue-600 text-white'
                      : isDark
                      ? 'text-slate-400 hover:text-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {canManage && !isCreating && (
              <button
                type="button"
                onClick={openCreateForm}
                className="py-1.5 px-3.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Take Workspace Snapshot</span>
              </button>
            )}
          </div>

          {/* Create Snapshot Form */}
          {isCreating && (
            <form onSubmit={handleCreate} className={`p-4 ${subSurfaceBg} border border-blue-500/40 rounded-xl space-y-3.5`}>
              <div className={`flex items-center justify-between pb-2 border-b ${borderCol}`}>
                <div className="flex items-center gap-2">
                  <FolderArchive className="w-4 h-4 text-blue-500" />
                  <span className="text-xs font-bold text-blue-500">New Full-Workspace Snapshot</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCreating(false)}
                  disabled={isSubmitting}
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
                          ? 'border-blue-500 bg-blue-500/15 text-slate-100'
                          : 'border-blue-600 bg-blue-50 text-slate-900'
                        : `${borderCol} ${surfaceBg} ${textMuted}`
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
                          ? 'border-emerald-500 bg-emerald-500/15 text-slate-100'
                          : 'border-emerald-600 bg-emerald-50 text-slate-900'
                        : `${borderCol} ${surfaceBg} ${textMuted}`
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <Calculator className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Materialized Only</span>
                    </div>
                    <p className={`text-[11px] mt-1 leading-snug ${textMuted}`}>
                      Evaluates all Python scripts &amp; keeps values + function/params.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSnapshotMode('standard')}
                    className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      snapshotMode === 'standard'
                        ? isDark
                          ? 'border-slate-400 bg-slate-800 text-slate-100'
                          : 'border-slate-500 bg-slate-100 text-slate-900'
                        : `${borderCol} ${surfaceBg} ${textMuted}`
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <FolderArchive className="w-3.5 h-3.5 text-slate-400" />
                      <span>Raw Backup Only</span>
                    </div>
                    <p className={`text-[11px] mt-1 leading-snug ${textMuted}`}>
                      Backs up all workspace diagrams &amp; scripts without evaluating values.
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
                    placeholder="e.g. Rebalanced TSLA & added BTC position"
                    value={changesSummary}
                    onChange={e => setChangesSummary(e.target.value)}
                    className={`w-full border rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-500 ${inputCls}`}
                  />
                </div>
              </div>

              {createError && (
                <div className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{createError}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className={`text-[11px] ${textMuted}`}>
                  Covers all {diagramCount} diagram {diagramCount === 1 ? 'file' : 'files'} in {workspaceName}.
                </span>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {snapshotMode === 'standard'
                          ? 'Backing up workspace...'
                          : 'Evaluating scripts & saving...'}
                      </span>
                    </>
                  ) : (
                    <span>
                      {snapshotMode === 'both'
                        ? 'Create Backup + Materialized Pair'
                        : snapshotMode === 'materialized'
                        ? 'Create Materialized Snapshot'
                        : 'Create Workspace Backup'}
                    </span>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Snapshots List */}
          {isLoadingSnapshots && snapshots.length === 0 ? (
            <div className={`py-12 text-center text-xs ${textMuted} flex items-center justify-center gap-2`}>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading workspace snapshots...</span>
            </div>
          ) : filteredSnapshots.length === 0 ? (
            <div className={`py-12 text-center border border-dashed ${borderCol} rounded-xl`}>
              <FolderArchive className={`w-8 h-8 mx-auto mb-2 ${textMuted} opacity-60`} />
              <p className={`text-xs font-medium ${textPrimary}`}>
                No workspace snapshots recorded yet
              </p>
              <p className={`text-xs ${textMuted} mt-1 max-w-md mx-auto`}>
                Take a snapshot to back up every diagram file in <span className="font-mono">{workspaceName}</span> and capture live Python valuation results for future comparison.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredSnapshots.map((snap, idx) => {
                const isMaterialized = snap.kind === 'materialized';
                const entries = snap.materializedAggregations?.entries || [];
                const isExpanded = expandedMaterializedIds.has(snap.id);
                const searchQuery = (inspectedSearchById[snap.id] || '').trim().toLowerCase();
                const filteredEntries = searchQuery
                  ? entries.filter(
                      e =>
                        e.nodeLabel.toLowerCase().includes(searchQuery) ||
                        e.displayName.toLowerCase().includes(searchQuery) ||
                        e.rawValue.toLowerCase().includes(searchQuery) ||
                        e.diagramFilename.toLowerCase().includes(searchQuery) ||
                        e.pageTitle.toLowerCase().includes(searchQuery) ||
                        (e.functionName || '').toLowerCase().includes(searchQuery)
                    )
                  : entries;

                const isBusy = busySnapshotId === snap.id;
                const isRestoringConfirm = confirmRestoreId?.id === snap.id;
                const isDeletingConfirm = confirmDeleteId === snap.id;

                return (
                  <div
                    key={snap.id}
                    className={`${subSurfaceBg} border ${borderCol} rounded-xl p-4 transition-colors`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`font-mono text-[11px] ${textMuted}`}>
                            #{snap.snapshotNumber}
                          </span>
                          <span className={`font-semibold text-sm ${textPrimary}`}>
                            {snap.name}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              isMaterialized
                                ? isDark
                                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : isDark
                                ? 'bg-slate-800 text-slate-300 border-slate-700'
                                : 'bg-slate-100 text-slate-700 border-slate-300'
                            }`}
                          >
                            {isMaterialized ? (
                              <Calculator className="w-3 h-3" />
                            ) : (
                              <FolderArchive className="w-3 h-3" />
                            )}
                            {isMaterialized ? 'Materialized Values' : 'Raw Backup'}
                          </span>
                          {idx === 0 && filterKind === 'all' && (
                            <span className="text-[10px] font-mono font-semibold text-blue-500 uppercase">
                              Latest
                            </span>
                          )}
                        </div>

                        {(snap.description || snap.changesSummary) && (
                          <p className={`text-xs ${textMuted} mt-1`}>
                            {snap.changesSummary || snap.description}
                          </p>
                        )}

                        <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-[11px] ${textMuted} font-mono tabular-nums`}>
                          <span className="flex items-center gap-1 font-sans">
                            <User className="w-3 h-3" />
                            {snap.createdBy}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {new Date(snap.createdAt).toLocaleString()}
                          </span>
                          <span>
                            {snap.stats?.diagramCount ?? 0} files · {snap.stats?.pageCount ?? 0} pages · {snap.stats?.nodeCount ?? 0} nodes
                          </span>
                          {isMaterialized && typeof snap.stats?.numericTotalGbp === 'number' && (
                            <span className={isDark ? 'text-emerald-300 font-semibold' : 'text-emerald-700 font-semibold'}>
                              Total: £{snap.stats.numericTotalGbp.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          )}
                          {isMaterialized && (snap.stats?.failedScriptCount ?? 0) > 0 && (
                            <span className="text-amber-500 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              {snap.stats.failedScriptCount} script warning(s)
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Actions */}
                      {canManage && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {isRestoringConfirm ? (
                            <div className={`flex items-center gap-1.5 p-1 rounded-lg border ${borderCol} ${surfaceBg}`}>
                              <span className="text-[11px] px-1.5 font-medium">
                                {confirmRestoreId.mode === 'frozen'
                                  ? 'Restore with frozen values?'
                                  : 'Restore workspace files?'}
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleConfirmRestore(snap.id, confirmRestoreId.mode)}
                                className="px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded text-[11px] font-semibold cursor-pointer"
                              >
                                {isBusy ? 'Restoring...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRestoreId(null)}
                                className={`px-2 py-1 rounded text-[11px] cursor-pointer ${textMuted}`}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setConfirmRestoreId({ id: snap.id, mode: 'formulas' })}
                                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                                  isDark
                                    ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                                }`}
                                title="Restore all diagram files & scripts keeping formulas intact"
                              >
                                <RotateCcw className="w-3 h-3 text-blue-500" />
                                <span>Restore</span>
                              </button>

                              {isMaterialized && entries.some(e => e.isScriptEvaluated && e.evaluationStatus === 'ok') && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRestoreId({ id: snap.id, mode: 'frozen' })}
                                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                                    isDark
                                      ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-cyan-300'
                                      : 'bg-white hover:bg-slate-100 border-slate-300 text-cyan-700'
                                  }`}
                                  title="Restore workspace with evaluated snapshot numbers written directly (keeping formula provenance)"
                                >
                                  <Snowflake className="w-3 h-3" />
                                  <span>Restore Frozen</span>
                                </button>
                              )}
                            </>
                          )}

                          {isDeletingConfirm ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleConfirmDelete(snap.id)}
                                className="px-2 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded text-[11px] font-semibold cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className={`px-1.5 py-1 text-[11px] cursor-pointer ${textMuted}`}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(snap.id)}
                              className={`p-1.5 rounded-lg border border-transparent hover:border-rose-500/30 hover:bg-rose-500/10 text-slate-400 hover:text-rose-400 cursor-pointer transition-colors`}
                              title="Delete snapshot"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Inspect Materialized Values Drawer */}
                    {isMaterialized && entries.length > 0 && (
                      <div className={`mt-3 pt-2.5 border-t ${borderCol}`}>
                        <button
                          type="button"
                          onClick={() => toggleInspectMaterialized(snap.id)}
                          className={`flex items-center gap-1.5 text-xs font-medium cursor-pointer ${
                            isDark ? 'text-emerald-300 hover:text-emerald-200' : 'text-emerald-700 hover:text-emerald-800'
                          }`}
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          <span>
                            Inspect Materialized Values ({entries.length} items · {snap.stats?.evaluatedScriptCount ?? 0} evaluated scripts)
                          </span>
                        </button>

                        {isExpanded && (
                          <div className="mt-2.5 space-y-2">
                            <input
                              type="text"
                              placeholder="Filter by node, ticker/function, field, or diagram..."
                              value={inspectedSearchById[snap.id] || ''}
                              onChange={e =>
                                setInspectedSearchById(prev => ({ ...prev, [snap.id]: e.target.value }))
                              }
                              className={`w-full border rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:border-blue-500 ${inputCls}`}
                            />

                            <div className={`max-h-64 overflow-auto border ${borderCol} rounded-lg ${surfaceBg}`}>
                              <table className="w-full text-left border-collapse text-xs">
                                <thead className={`${subSurfaceBg} sticky top-0 border-b ${borderCol} text-[10px] uppercase tracking-wider ${textMuted}`}>
                                  <tr>
                                    <th className="py-2 px-2.5 font-semibold">Node / Holding</th>
                                    <th className="py-2 px-2.5 font-semibold">Location</th>
                                    <th className="py-2 px-2.5 font-semibold">Field</th>
                                    <th className="py-2 px-2.5 font-semibold">Function &amp; Parameters</th>
                                    <th className="py-2 px-2.5 font-semibold text-right">Value at Snapshot</th>
                                  </tr>
                                </thead>
                                <tbody className={`divide-y ${borderCol}`}>
                                  {filteredEntries.map(entry => (
                                    <tr key={entry.itemKey} className={isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}>
                                      <td className={`py-1.5 px-2.5 font-medium ${textPrimary}`}>
                                        {entry.nodeLabel}
                                      </td>
                                      <td className={`py-1.5 px-2.5 font-mono text-[11px] ${textMuted}`}>
                                        {entry.diagramFilename} &rsaquo; {entry.pageTitle}
                                      </td>
                                      <td className="py-1.5 px-2.5 font-mono text-[11px] text-blue-500">
                                        @{entry.displayName}
                                      </td>
                                      <td className="py-1.5 px-2.5 font-mono text-[11px]">
                                        {entry.isScriptEvaluated ? (
                                          <span>
                                            <span className="text-purple-400 font-semibold">{entry.functionName}</span>
                                            <span className={textMuted}>({entry.parametersRaw || ''})</span>
                                          </span>
                                        ) : (
                                          <span className={textMuted}>{entry.rawValue}</span>
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold">
                                        {entry.evaluationStatus === 'error' ? (
                                          <span className="text-amber-500 text-[11px]" title={entry.evaluationError}>
                                            Error
                                          </span>
                                        ) : entry.type === 'number' ? (
                                          <span className={isDark ? 'text-emerald-300' : 'text-emerald-700'}>
                                            {entry.formattedValue ||
                                              (typeof entry.numericValue === 'number'
                                                ? `£${entry.numericValue.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                                : '—')}
                                          </span>
                                        ) : (
                                          <span className={textPrimary}>{entry.formattedValue || entry.rawValue}</span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Legacy per-file versions fallback if present */}
          {legacyVersions.length > 0 && (
            <div className={`pt-3 border-t ${borderCol}`}>
              <button
                type="button"
                onClick={() => setShowLegacy(v => !v)}
                className={`flex items-center gap-1.5 text-xs font-medium cursor-pointer ${textMuted} hover:underline`}
              >
                {showLegacy ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                <span>Legacy Single-File Revisions ({legacyVersions.length})</span>
              </button>
              {showLegacy && (
                <div className="mt-2 space-y-2">
                  {legacyVersions.map(ver => (
                    <div
                      key={ver.id}
                      className={`${subSurfaceBg} border ${borderCol} rounded-lg p-3 flex items-center justify-between gap-3`}
                    >
                      <div>
                        <div className={`text-xs font-semibold ${textPrimary}`}>{ver.name}</div>
                        <div className={`text-[11px] ${textMuted} font-mono`}>
                          {new Date(ver.createdAt).toLocaleString()} · {ver.snapshot.pages.length} pages
                        </div>
                      </div>
                      {onRestoreLegacyVersion && canManage && (
                        <button
                          type="button"
                          onClick={() => onRestoreLegacyVersion(ver.id)}
                          className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer ${borderCol} ${surfaceBg}`}
                        >
                          Restore File
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`px-5 py-3 border-t ${borderCol} ${subSurfaceBg} flex items-center justify-between text-xs ${textMuted}`}>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            <span>
              Role: <strong className={`${textPrimary} capitalize`}>{userRole}</strong> · Stored in{' '}
              <span className="font-mono">{workspaceName}/snapshots/</span>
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
