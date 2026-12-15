/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  X,
  Database,
  Code2,
  Copy,
  Check,
  Download,
  AlertTriangle,
  Table,
  Key,
  Link2,
  Layers,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { AppTheme, DiagramEdge, DiagramNode, DiagramPage } from '../../types/diagram';
import { THEMES } from '../../utils/themeConfig';
import {
  DEFAULT_DDL_OPTIONS,
  ForeignKeyStyle,
  generateDdlFromErd,
  GenerateDdlOptions,
  IdentifierQuoting,
  SQL_DIALECT_META,
  SqlDialect,
} from '../../utils/erdDdlGenerator';

interface GenerateDdlModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPage: DiagramPage;
  allPages?: DiagramPage[];
  theme?: AppTheme;
}

const DIALECT_ORDER: SqlDialect[] = ['postgresql', 'mysql', 'sqlite', 'sqlserver', 'ansi'];

export const GenerateDdlModal: React.FC<GenerateDdlModalProps> = ({
  isOpen,
  onClose,
  currentPage,
  allPages = [],
  theme = 'dark',
}) => {
  const [options, setOptions] = useState<GenerateDdlOptions>(DEFAULT_DDL_OPTIONS);
  const [scope, setScope] = useState<'current' | 'all_erd'>('current');
  const [copied, setCopied] = useState(false);
  const [showWarnings, setShowWarnings] = useState(false);

  const themeDef = THEMES[theme] || THEMES.dark;
  const isDark = themeDef.isDark;

  const erdPages = useMemo(
    () =>
      allPages.filter(
        p => p.diagramType === 'erd' || p.nodes.some(n => n.type === 'erd-entity')
      ),
    [allPages]
  );

  const { scopedNodes, scopedEdges, scopeLabel } = useMemo(() => {
    if (scope === 'all_erd' && erdPages.length > 1) {
      const combinedNodes: DiagramNode[] = [];
      const combinedEdges: DiagramEdge[] = [];
      for (const p of erdPages) {
        combinedNodes.push(...p.nodes);
        combinedEdges.push(...p.edges);
      }
      return {
        scopedNodes: combinedNodes,
        scopedEdges: combinedEdges,
        scopeLabel: `${erdPages.length} ERD Pages`,
      };
    }
    return {
      scopedNodes: currentPage.nodes,
      scopedEdges: currentPage.edges,
      scopeLabel: currentPage.title,
    };
  }, [scope, erdPages, currentPage]);

  const ddlResult = useMemo(
    () =>
      generateDdlFromErd(scopedNodes, scopedEdges, {
        ...options,
        pageTitle: scopeLabel,
      }),
    [scopedNodes, scopedEdges, options, scopeLabel]
  );

  const sqlLines = useMemo(() => ddlResult.sql.split('\n'), [ddlResult.sql]);

  if (!isOpen) return null;

  const dialectMeta = SQL_DIALECT_META[options.dialect];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(ddlResult.sql);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback textarea copy
      const el = document.createElement('textarea');
      el.value = ddlResult.sql;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    const slug = (scope === 'all_erd' ? 'workspace_erd' : currentPage.title || 'schema')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'schema';
    const filename = `${slug}_${options.dialect}.sql`;
    const blob = new Blob([ddlResult.sql], { type: 'application/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        className={`w-full max-w-5xl max-h-[90vh] rounded-2xl shadow-2xl border flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150 ${
          isDark
            ? 'bg-slate-900 border-slate-700 text-slate-100 shadow-emerald-950/30'
            : 'bg-white border-slate-200 text-slate-800 shadow-slate-300'
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between px-6 py-4 border-b shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-950/80' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Code2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold tracking-tight">Generate SQL DDL from ERD</h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-semibold">
                  {dialectMeta.label}
                </span>
              </div>
              <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Export tables, primary keys, foreign key constraints, indexes, and comments directly from your ERD entities.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200'
            }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Dialect Tabs + Scope Selector */}
        <div
          className={`px-6 py-3 border-b flex flex-wrap items-center justify-between gap-3 shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50/70'
          }`}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {DIALECT_ORDER.map(d => {
              const active = options.dialect === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setOptions(prev => ({ ...prev, dialect: d }))}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer border ${
                    active
                      ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm shadow-emerald-600/30'
                      : isDark
                      ? 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {SQL_DIALECT_META[d].label}
                </button>
              );
            })}
          </div>

          {erdPages.length > 1 && (
            <div className="flex items-center gap-1.5 text-xs">
              <Layers className="w-3.5 h-3.5 text-sky-400" />
              <select
                value={scope}
                onChange={e => setScope(e.target.value as 'current' | 'all_erd')}
                className={`px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer focus:outline-none ${
                  isDark
                    ? 'bg-slate-900 border-slate-700 text-slate-200'
                    : 'bg-white border-slate-300 text-slate-800'
                }`}
              >
                <option value="current">Current Page ({currentPage.title})</option>
                <option value="all_erd">All ERD Pages ({erdPages.length})</option>
              </select>
            </div>
          )}
        </div>

        {/* Options Bar */}
        <div
          className={`px-6 py-2.5 border-b flex flex-wrap items-center gap-x-5 gap-y-2 text-xs shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-900/80' : 'border-slate-200 bg-white'
          }`}
        >
          {/* FK Placement */}
          <label className="flex items-center gap-1.5">
            <span className={`font-mono text-[10px] uppercase ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              FKs:
            </span>
            <select
              value={dialectMeta.supportsAlterFk ? options.foreignKeyStyle : 'inline'}
              disabled={!dialectMeta.supportsAlterFk}
              onChange={e =>
                setOptions(prev => ({ ...prev, foreignKeyStyle: e.target.value as ForeignKeyStyle }))
              }
              className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-60 ${
                isDark
                  ? 'bg-slate-950 border-slate-700 text-slate-200'
                  : 'bg-slate-50 border-slate-300 text-slate-800'
              }`}
              title={
                dialectMeta.supportsAlterFk
                  ? 'Choose whether foreign keys are emitted via ALTER TABLE or inline inside CREATE TABLE'
                  : 'SQLite requires inline FOREIGN KEY constraints inside CREATE TABLE'
              }
            >
              <option value="alter">ALTER TABLE</option>
              <option value="inline">Inline in CREATE</option>
            </select>
          </label>

          {/* Identifier Quoting */}
          <label className="flex items-center gap-1.5">
            <span className={`font-mono text-[10px] uppercase ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Quotes:
            </span>
            <select
              value={options.quoteIdentifiers}
              onChange={e =>
                setOptions(prev => ({ ...prev, quoteIdentifiers: e.target.value as IdentifierQuoting }))
              }
              className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                isDark
                  ? 'bg-slate-950 border-slate-700 text-slate-200'
                  : 'bg-slate-50 border-slate-300 text-slate-800'
              }`}
            >
              <option value="auto">Auto (Reserved / Spaces)</option>
              <option value="always">Always Quote</option>
              <option value="never">Never</option>
            </select>
          </label>

          {/* Default Schema */}
          {dialectMeta.supportsSchemas && (
            <label className="flex items-center gap-1.5">
              <span className={`font-mono text-[10px] uppercase ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Schema:
              </span>
              <input
                type="text"
                value={options.defaultSchema}
                onChange={e => setOptions(prev => ({ ...prev, defaultSchema: e.target.value }))}
                placeholder="e.g. public"
                className={`w-24 px-2 py-1 rounded border text-[11px] font-mono focus:outline-none focus:border-emerald-500 ${
                  isDark
                    ? 'bg-slate-950 border-slate-700 text-slate-200 placeholder-slate-600'
                    : 'bg-slate-50 border-slate-300 text-slate-800 placeholder-slate-400'
                }`}
              />
            </label>
          )}

          {/* Checkboxes */}
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={options.includeIfNotExists}
              onChange={e => setOptions(prev => ({ ...prev, includeIfNotExists: e.target.checked }))}
              className="accent-emerald-500 rounded cursor-pointer"
            />
            <span>IF NOT EXISTS</span>
          </label>

          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={options.includeDropStatements}
              onChange={e => setOptions(prev => ({ ...prev, includeDropStatements: e.target.checked }))}
              className="accent-emerald-500 rounded cursor-pointer"
            />
            <span>DROP TABLE</span>
          </label>

          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={options.includeIndexes}
              onChange={e => setOptions(prev => ({ ...prev, includeIndexes: e.target.checked }))}
              className="accent-emerald-500 rounded cursor-pointer"
            />
            <span>FK Indexes</span>
          </label>

          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={options.includeComments}
              onChange={e => setOptions(prev => ({ ...prev, includeComments: e.target.checked }))}
              className="accent-emerald-500 rounded cursor-pointer"
            />
            <span>Comments</span>
          </label>

          <label
            className="flex items-center gap-1.5 cursor-pointer select-none"
            title="Automatically synthesize an FK column (e.g. user_id) when two tables are connected by an edge without an explicit FK column"
          >
            <input
              type="checkbox"
              checked={options.inferMissingFkColumns}
              onChange={e => setOptions(prev => ({ ...prev, inferMissingFkColumns: e.target.checked }))}
              className="accent-emerald-500 rounded cursor-pointer"
            />
            <span>Infer FKs from edges</span>
          </label>
        </div>

        {/* Live Stats + Warnings Strip */}
        <div
          className={`px-6 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className="flex flex-wrap items-center gap-4 font-mono">
            <span className="flex items-center gap-1.5 text-sky-400">
              <Table className="w-3.5 h-3.5" />
              <strong>{ddlResult.stats.tableCount}</strong> tables
            </span>
            <span className="flex items-center gap-1.5 text-slate-400">
              <Database className="w-3.5 h-3.5" />
              <strong>{ddlResult.stats.columnCount}</strong> columns
            </span>
            <span className="flex items-center gap-1.5 text-amber-400">
              <Key className="w-3.5 h-3.5" />
              <strong>{ddlResult.stats.pkCount}</strong> PKs
            </span>
            <span className="flex items-center gap-1.5 text-purple-400">
              <Link2 className="w-3.5 h-3.5" />
              <strong>{ddlResult.stats.fkCount}</strong> FKs
            </span>
            <span className="text-emerald-400">
              <strong>{ddlResult.stats.indexCount}</strong> indexes
            </span>
          </div>

          {ddlResult.warnings.length > 0 && (
            <button
              type="button"
              onClick={() => setShowWarnings(v => !v)}
              className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-400 hover:bg-amber-500/25 cursor-pointer transition-colors"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{ddlResult.warnings.length} notice{ddlResult.warnings.length === 1 ? '' : 's'}</span>
              {showWarnings ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          )}
        </div>

        {/* Collapsible Warnings List */}
        {showWarnings && ddlResult.warnings.length > 0 && (
          <div
            className={`px-6 py-2.5 border-b max-h-32 overflow-y-auto space-y-1 text-xs shrink-0 ${
              isDark ? 'border-slate-800 bg-amber-950/20 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {ddlResult.warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* SQL Code Viewer */}
        <div
          className={`flex-1 min-h-0 overflow-auto font-mono text-xs leading-relaxed ${
            isDark ? 'bg-slate-950 text-slate-200' : 'bg-slate-900 text-slate-100'
          }`}
        >
          <table className="w-full border-collapse">
            <tbody>
              {sqlLines.map((line, idx) => {
                const isComment = line.trimStart().startsWith('--');
                const isDdlKeyword = /^(CREATE|ALTER|DROP|COMMENT|IF)\b/i.test(line.trimStart());
                return (
                  <tr key={idx} className="hover:bg-slate-800/40">
                    <td className="select-none text-right pr-4 pl-4 py-0.5 text-[10px] text-slate-600 w-12 align-top border-r border-slate-800/70">
                      {idx + 1}
                    </td>
                    <td
                      className={`pl-4 pr-6 py-0.5 whitespace-pre ${
                        isComment
                          ? 'text-slate-500 italic'
                          : isDdlKeyword
                          ? 'text-emerald-300 font-semibold'
                          : 'text-slate-200'
                      }`}
                    >
                      {line || ' '}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer Actions */}
        <div
          className={`px-6 py-3.5 border-t flex items-center justify-between gap-3 shrink-0 ${
            isDark ? 'border-slate-800 bg-slate-950/80' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <span className={`text-[11px] font-mono ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {sqlLines.length} lines • {ddlResult.sql.length.toLocaleString()} chars
          </span>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className={`px-4 py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                isDark
                  ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                  : 'border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Close
            </button>

            <button
              type="button"
              disabled={ddlResult.stats.tableCount === 0}
              onClick={handleCopy}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-all disabled:opacity-40 ${
                copied
                  ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                  : isDark
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                  : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied SQL!' : 'Copy SQL'}</span>
            </button>

            <button
              type="button"
              disabled={ddlResult.stats.tableCount === 0}
              onClick={handleDownload}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer transition-all shadow-md shadow-emerald-600/30 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download .sql</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
