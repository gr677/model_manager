/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Table as TableIcon,
  Plus,
  Minus,
  Grid,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Check,
  Columns,
  Rows as RowsIcon,
  Sparkles,
  Sliders,
  Type,
} from 'lucide-react';
import {
  StickyTableFormatConfig,
  TableBorderStyle,
  TableHeaderStyle,
  TableDensity,
  ColumnAlignment,
  createTableTemplate,
  serializeMarkdownTable,
  findTableAtCursor,
  scanTablesInText,
  addRowToTable,
  removeRowFromTable,
  addColumnToTable,
  removeColumnFromTable,
  ParsedTable,
  DEFAULT_TABLE_FORMAT,
} from '../../utils/stickyTableParser';

interface StickyTableToolsProps {
  currentText: string;
  cursorStart?: number;
  cursorEnd?: number;
  onUpdateText: (nextText: string, newCursorPos?: number) => void;
  onClose?: () => void;
  isDark?: boolean;
}

export const StickyTableTools: React.FC<StickyTableToolsProps> = ({
  currentText,
  cursorStart = 0,
  cursorEnd = 0,
  onUpdateText,
  onClose,
  isDark = true,
}) => {
  const [activeTab, setActiveTab] = useState<'insert' | 'format' | 'edit'>('insert');

  // Detect if text already has a table
  const allTables = scanTablesInText(currentText);
  const activeTableMatch = findTableAtCursor(currentText, cursorStart) || allTables[0] || null;

  // Insert a template
  const handleInsertTemplate = (type: 'status' | 'metrics' | 'pricing' | 'checklist' | 'blank') => {
    const table = createTableTemplate(type);
    const markdown = serializeMarkdownTable(table);

    const start = Math.max(0, Math.min(cursorStart, currentText.length));
    const end = Math.max(0, Math.min(cursorEnd, currentText.length));

    const before = currentText.slice(0, start);
    const after = currentText.slice(end);

    const needLeadingNewline = before.length > 0 && !before.endsWith('\n\n') && !before.endsWith('\n');
    const needTrailingNewline = after.length > 0 && !after.startsWith('\n');

    const prefix = needLeadingNewline ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const suffix = needTrailingNewline ? '\n\n' : '';

    const insertion = `${prefix}${markdown}${suffix}`;
    const nextText = before + insertion + after;
    const nextPos = (before + prefix + markdown).length;

    onUpdateText(nextText, nextPos);
    setActiveTab('format');
  };

  // Modify active table formatting
  const handleUpdateFormat = (partial: Partial<StickyTableFormatConfig>) => {
    if (!activeTableMatch) return;
    const nextTable: ParsedTable = {
      ...activeTableMatch.table,
      format: { ...activeTableMatch.table.format, ...partial },
    };
    const newMarkdown = serializeMarkdownTable(nextTable);
    const nextText =
      currentText.slice(0, activeTableMatch.startIndex) +
      newMarkdown +
      currentText.slice(activeTableMatch.endIndex);

    onUpdateText(nextText, activeTableMatch.startIndex + newMarkdown.length);
  };

  // Modify table structure
  const handleAddRow = () => {
    if (!activeTableMatch) return;
    const nextTable = addRowToTable(activeTableMatch.table);
    const newMarkdown = serializeMarkdownTable(nextTable);
    const nextText =
      currentText.slice(0, activeTableMatch.startIndex) +
      newMarkdown +
      currentText.slice(activeTableMatch.endIndex);
    onUpdateText(nextText);
  };

  const handleRemoveRow = () => {
    if (!activeTableMatch || activeTableMatch.table.rows.length <= 1) return;
    const nextTable = removeRowFromTable(activeTableMatch.table);
    const newMarkdown = serializeMarkdownTable(nextTable);
    const nextText =
      currentText.slice(0, activeTableMatch.startIndex) +
      newMarkdown +
      currentText.slice(activeTableMatch.endIndex);
    onUpdateText(nextText);
  };

  const handleAddCol = () => {
    if (!activeTableMatch) return;
    const nextTable = addColumnToTable(activeTableMatch.table);
    const newMarkdown = serializeMarkdownTable(nextTable);
    const nextText =
      currentText.slice(0, activeTableMatch.startIndex) +
      newMarkdown +
      currentText.slice(activeTableMatch.endIndex);
    onUpdateText(nextText);
  };

  const handleRemoveCol = () => {
    if (!activeTableMatch || activeTableMatch.table.headers.length <= 1) return;
    const nextTable = removeColumnFromTable(activeTableMatch.table);
    const newMarkdown = serializeMarkdownTable(nextTable);
    const nextText =
      currentText.slice(0, activeTableMatch.startIndex) +
      newMarkdown +
      currentText.slice(activeTableMatch.endIndex);
    onUpdateText(nextText);
  };

  // Cell edit in Visual Grid Mode
  const handleCellChange = (rowIndex: number, colIndex: number, value: string) => {
    if (!activeTableMatch) return;
    const table = activeTableMatch.table;
    const nextRows = table.rows.map((r, rIdx) => {
      if (rIdx !== rowIndex) return r;
      const nextR = [...r];
      nextR[colIndex] = value;
      return nextR;
    });
    const nextTable: ParsedTable = { ...table, rows: nextRows };
    const newMarkdown = serializeMarkdownTable(nextTable);
    const nextText =
      currentText.slice(0, activeTableMatch.startIndex) +
      newMarkdown +
      currentText.slice(activeTableMatch.endIndex);
    onUpdateText(nextText);
  };

  const handleHeaderChange = (colIndex: number, value: string) => {
    if (!activeTableMatch) return;
    const table = activeTableMatch.table;
    const nextHeaders = [...table.headers];
    nextHeaders[colIndex] = value;
    const nextTable: ParsedTable = { ...table, headers: nextHeaders };
    const newMarkdown = serializeMarkdownTable(nextTable);
    const nextText =
      currentText.slice(0, activeTableMatch.startIndex) +
      newMarkdown +
      currentText.slice(activeTableMatch.endIndex);
    onUpdateText(nextText);
  };

  const handleColumnAlign = (colIndex: number, align: ColumnAlignment) => {
    if (!activeTableMatch) return;
    const table = activeTableMatch.table;
    const nextAlign = [...table.alignments];
    nextAlign[colIndex] = align;
    const nextTable: ParsedTable = { ...table, alignments: nextAlign };
    const newMarkdown = serializeMarkdownTable(nextTable);
    const nextText =
      currentText.slice(0, activeTableMatch.startIndex) +
      newMarkdown +
      currentText.slice(activeTableMatch.endIndex);
    onUpdateText(nextText);
  };

  const currentFormat = activeTableMatch?.table.format || DEFAULT_TABLE_FORMAT;

  return (
    <div
      className={`p-2.5 rounded-xl border text-xs shadow-2xl backdrop-blur-md select-none max-w-sm w-80 animate-in fade-in zoom-in-95 duration-100 ${
        isDark
          ? 'bg-slate-900/98 border-slate-700 text-slate-100'
          : 'bg-white/98 border-slate-300 text-slate-900'
      }`}
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
    >
      {/* Header & Tabs */}
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-700/50">
        <div className="flex items-center gap-1.5 font-bold text-[11px] uppercase tracking-wider text-amber-500">
          <TableIcon className="w-3.5 h-3.5" />
          <span>Sticky Note Tables</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('insert')}
            className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'insert'
                ? 'bg-amber-500 text-slate-950'
                : isDark
                ? 'bg-slate-800 text-slate-300 hover:text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Insert
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('format')}
            disabled={!activeTableMatch}
            className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'format'
                ? 'bg-amber-500 text-slate-950'
                : !activeTableMatch
                ? 'opacity-40 cursor-not-allowed'
                : isDark
                ? 'bg-slate-800 text-slate-300 hover:text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Format
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('edit')}
            disabled={!activeTableMatch}
            className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'edit'
                ? 'bg-amber-500 text-slate-950'
                : !activeTableMatch
                ? 'opacity-40 cursor-not-allowed'
                : isDark
                ? 'bg-slate-800 text-slate-300 hover:text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Grid
          </button>
        </div>
      </div>

      {/* TAB 1: INSERT TABLE TEMPLATES */}
      {activeTab === 'insert' && (
        <div className="space-y-2">
          <div className="text-[10px] text-slate-400 font-mono">
            Choose a quick table template to insert:
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => handleInsertTemplate('status')}
              className={`p-2 rounded-lg border text-left cursor-pointer transition-all hover:scale-[1.02] ${
                isDark
                  ? 'bg-slate-800/80 border-slate-700 hover:border-amber-400 text-slate-100'
                  : 'bg-slate-50 border-slate-200 hover:border-amber-500 text-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-[11px] text-amber-500">
                <Sparkles className="w-3 h-3" />
                <span>Task / Status</span>
              </div>
              <p className="text-[9.5px] opacity-70 mt-0.5">Task | Owner | Status</p>
            </button>

            <button
              type="button"
              onClick={() => handleInsertTemplate('metrics')}
              className={`p-2 rounded-lg border text-left cursor-pointer transition-all hover:scale-[1.02] ${
                isDark
                  ? 'bg-slate-800/80 border-slate-700 hover:border-amber-400 text-slate-100'
                  : 'bg-slate-50 border-slate-200 hover:border-amber-500 text-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-[11px] text-sky-400">
                <Sliders className="w-3 h-3" />
                <span>Metrics / KPI</span>
              </div>
              <p className="text-[9.5px] opacity-70 mt-0.5">Metric | Target | Actual</p>
            </button>

            <button
              type="button"
              onClick={() => handleInsertTemplate('pricing')}
              className={`p-2 rounded-lg border text-left cursor-pointer transition-all hover:scale-[1.02] ${
                isDark
                  ? 'bg-slate-800/80 border-slate-700 hover:border-amber-400 text-slate-100'
                  : 'bg-slate-50 border-slate-200 hover:border-amber-500 text-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-[11px] text-emerald-400">
                <Grid className="w-3 h-3" />
                <span>Pricing / Qty</span>
              </div>
              <p className="text-[9.5px] opacity-70 mt-0.5">Item | Qty | Cost</p>
            </button>

            <button
              type="button"
              onClick={() => handleInsertTemplate('checklist')}
              className={`p-2 rounded-lg border text-left cursor-pointer transition-all hover:scale-[1.02] ${
                isDark
                  ? 'bg-slate-800/80 border-slate-700 hover:border-amber-400 text-slate-100'
                  : 'bg-slate-50 border-slate-200 hover:border-amber-500 text-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-[11px] text-purple-400">
                <Check className="w-3 h-3" />
                <span>Checklist</span>
              </div>
              <p className="text-[9.5px] opacity-70 mt-0.5">Item | Priority | Done</p>
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleInsertTemplate('blank')}
            className={`w-full py-1.5 px-2 rounded-lg border text-center font-semibold text-[10px] cursor-pointer transition-colors ${
              isDark
                ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
            }`}
          >
            + Insert Blank 2x2 Table
          </button>
        </div>
      )}

      {/* TAB 2: FORMAT TABLE */}
      {activeTab === 'format' && activeTableMatch && (
        <div className="space-y-2.5">
          {/* Border Styles */}
          <div>
            <span className="block text-[9.5px] font-mono uppercase text-slate-400 mb-1">
              Border Style
            </span>
            <div className="grid grid-cols-4 gap-1">
              {[
                { id: 'grid', label: 'Grid' },
                { id: 'rows', label: 'Rows' },
                { id: 'header', label: 'Header' },
                { id: 'none', label: 'None' },
              ].map(b => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => handleUpdateFormat({ borders: b.id as TableBorderStyle })}
                  className={`py-1 px-1 rounded text-center text-[10px] font-medium cursor-pointer transition-all border ${
                    currentFormat.borders === b.id
                      ? 'bg-amber-500/25 border-amber-400 text-amber-300 font-bold'
                      : isDark
                      ? 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-750'
                      : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          {/* Row Shading & Header Style */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="block text-[9.5px] font-mono uppercase text-slate-400 mb-1">
                Zebra Rows
              </span>
              <button
                type="button"
                onClick={() => handleUpdateFormat({ striped: !currentFormat.striped })}
                className={`w-full py-1 px-2 rounded text-center text-[10px] font-medium cursor-pointer transition-all border flex items-center justify-between ${
                  currentFormat.striped
                    ? 'bg-amber-500/25 border-amber-400 text-amber-300 font-bold'
                    : isDark
                    ? 'bg-slate-800/80 border-slate-700 text-slate-300'
                    : 'bg-slate-100 border-slate-200 text-slate-700'
                }`}
              >
                <span>Alternating Shading</span>
                {currentFormat.striped && <Check className="w-3 h-3 text-amber-400" />}
              </button>
            </div>

            <div>
              <span className="block text-[9.5px] font-mono uppercase text-slate-400 mb-1">
                Header Style
              </span>
              <div className="flex rounded border border-slate-700 overflow-hidden text-[9.5px]">
                {[
                  { id: 'shaded', label: 'Shaded' },
                  { id: 'accent', label: 'Accent' },
                  { id: 'bold', label: 'Plain' },
                ].map(h => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => handleUpdateFormat({ header: h.id as TableHeaderStyle })}
                    className={`flex-1 py-1 text-center cursor-pointer transition-colors ${
                      currentFormat.header === h.id
                        ? 'bg-amber-500 text-slate-950 font-bold'
                        : isDark
                        ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {h.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Cell Density */}
          <div>
            <span className="block text-[9.5px] font-mono uppercase text-slate-400 mb-1">
              Cell Spacing / Density
            </span>
            <div className="grid grid-cols-3 gap-1">
              {[
                { id: 'compact', label: 'Compact' },
                { id: 'normal', label: 'Normal' },
                { id: 'spacious', label: 'Spacious' },
              ].map(d => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => handleUpdateFormat({ density: d.id as TableDensity })}
                  className={`py-1 px-1.5 rounded text-center text-[10px] font-medium cursor-pointer transition-all border ${
                    currentFormat.density === d.id
                      ? 'bg-amber-500/25 border-amber-400 text-amber-300 font-bold'
                      : isDark
                      ? 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-750'
                      : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {/* Font & Structure Buttons */}
          <div className="pt-2 border-t border-slate-700/50 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() =>
                handleUpdateFormat({
                  font: currentFormat.font === 'mono' ? 'inherit' : 'mono',
                })
              }
              className={`px-2 py-1 rounded text-[10px] font-mono flex items-center gap-1 border cursor-pointer transition-colors ${
                currentFormat.font === 'mono'
                  ? 'bg-amber-500/20 border-amber-400 text-amber-300 font-bold'
                  : isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-300'
                  : 'bg-slate-100 border-slate-200 text-slate-700'
              }`}
              title="Use tabular monospace font for table numbers & data"
            >
              <Type className="w-3 h-3" />
              <span>Mono</span>
            </button>

            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={handleAddRow}
                className="px-2 py-1 rounded bg-black/20 hover:bg-black/30 border border-slate-700 text-[10px] font-semibold flex items-center gap-0.5 cursor-pointer text-slate-200 hover:text-white"
                title="Add Row to table"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>Row</span>
              </button>
              <button
                type="button"
                onClick={handleRemoveRow}
                disabled={activeTableMatch.table.rows.length <= 1}
                className="px-1.5 py-1 rounded bg-black/20 hover:bg-black/30 border border-slate-700 text-[10px] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed text-slate-300"
                title="Remove last row"
              >
                <Minus className="w-2.5 h-2.5" />
              </button>

              <button
                type="button"
                onClick={handleAddCol}
                className="px-2 py-1 rounded bg-black/20 hover:bg-black/30 border border-slate-700 text-[10px] font-semibold flex items-center gap-0.5 cursor-pointer text-slate-200 hover:text-white"
                title="Add Column to table"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>Col</span>
              </button>
              <button
                type="button"
                onClick={handleRemoveCol}
                disabled={activeTableMatch.table.headers.length <= 1}
                className="px-1.5 py-1 rounded bg-black/20 hover:bg-black/30 border border-slate-700 text-[10px] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed text-slate-300"
                title="Remove last column"
              >
                <Minus className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: VISUAL GRID CELL EDITOR */}
      {activeTab === 'edit' && activeTableMatch && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
            <span>Direct Cell Editor ({activeTableMatch.table.rows.length} rows × {activeTableMatch.table.headers.length} cols):</span>
          </div>

          <div className="overflow-x-auto max-h-48 overflow-y-auto border border-slate-700 rounded-lg p-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-700">
                  {activeTableMatch.table.headers.map((h, cIdx) => (
                    <th key={cIdx} className="p-1 min-w-[70px]">
                      <div className="space-y-0.5">
                        <input
                          type="text"
                          value={h}
                          onChange={e => handleHeaderChange(cIdx, e.target.value)}
                          className={`w-full px-1 py-0.5 text-[10px] font-bold rounded border ${
                            isDark
                              ? 'bg-slate-800 border-slate-600 text-slate-100'
                              : 'bg-slate-100 border-slate-300 text-slate-900'
                          }`}
                        />
                        <div className="flex items-center justify-center gap-0.5">
                          {(['left', 'center', 'right'] as ColumnAlignment[]).map(al => (
                            <button
                              key={al}
                              type="button"
                              onClick={() => handleColumnAlign(cIdx, al)}
                              className={`p-0.5 rounded cursor-pointer ${
                                (activeTableMatch.table.alignments[cIdx] || 'left') === al
                                  ? 'bg-amber-500 text-slate-950 font-bold'
                                  : 'text-slate-400 hover:text-white'
                              }`}
                              title={`Align ${al}`}
                            >
                              {al === 'left' ? (
                                <AlignLeft className="w-2.5 h-2.5" />
                              ) : al === 'center' ? (
                                <AlignCenter className="w-2.5 h-2.5" />
                              ) : (
                                <AlignRight className="w-2.5 h-2.5" />
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeTableMatch.table.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="border-b border-slate-800 last:border-b-0">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="p-1 min-w-[70px]">
                        <input
                          type="text"
                          value={cell}
                          onChange={e => handleCellChange(rIdx, cIdx, e.target.value)}
                          className={`w-full px-1 py-0.5 text-[10px] rounded border ${
                            isDark
                              ? 'bg-slate-950 border-slate-700 text-slate-200 focus:border-amber-400'
                              : 'bg-white border-slate-300 text-slate-800 focus:border-amber-500'
                          }`}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[9px] text-slate-400 font-mono">Supports [c:color]text[/c] tags</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleAddRow}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[9.5px] font-semibold text-slate-200 cursor-pointer"
              >
                + Row
              </button>
              <button
                type="button"
                onClick={handleAddCol}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[9.5px] font-semibold text-slate-200 cursor-pointer"
              >
                + Col
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
