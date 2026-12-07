/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { renderColoredText } from './coloredText';
import { ResolvedStickyFont } from './stickyNoteFonts';

export type TableBorderStyle = 'grid' | 'rows' | 'header' | 'none';
export type TableHeaderStyle = 'shaded' | 'accent' | 'bold' | 'none';
export type TableDensity = 'compact' | 'normal' | 'spacious';
export type ColumnAlignment = 'left' | 'center' | 'right';

export interface StickyTableFormatConfig {
  borders: TableBorderStyle;
  striped: boolean;
  header: TableHeaderStyle;
  density: TableDensity;
  font: 'inherit' | 'mono';
}

export const DEFAULT_TABLE_FORMAT: StickyTableFormatConfig = {
  borders: 'grid',
  striped: true,
  header: 'shaded',
  density: 'compact',
  font: 'inherit',
};

export interface ParsedTable {
  headers: string[];
  rows: string[][];
  alignments: ColumnAlignment[];
  format: StickyTableFormatConfig;
  rawDirective?: string;
}

export interface TableMatchInText {
  startIndex: number;
  endIndex: number;
  table: ParsedTable;
  rawText: string;
}

const DIRECTIVE_REGEX = /^(?:\[table:([^\]]+)\]|<!--\s*table:([^>]+)-->)/i;

/**
 * Parses directive strings like `borders=grid,striped=true,density=compact,header=shaded`
 * or shorthand `grid,striped,compact,shaded`.
 */
export function parseTableFormatDirective(rawArgs?: string | null): StickyTableFormatConfig {
  const config: StickyTableFormatConfig = { ...DEFAULT_TABLE_FORMAT };
  if (!rawArgs) return config;

  const tokens = rawArgs.split(/[,;\s]+/).map(t => t.trim().toLowerCase()).filter(Boolean);

  for (const token of tokens) {
    if (token.includes('=')) {
      const [key, val] = token.split('=').map(s => s.trim().toLowerCase());
      if (key === 'borders' || key === 'border') {
        if (['grid', 'rows', 'header', 'none'].includes(val)) {
          config.borders = val as TableBorderStyle;
        }
      } else if (key === 'striped' || key === 'zebra') {
        config.striped = val === 'true' || val === '1' || val === 'yes';
      } else if (key === 'header' || key === 'head') {
        if (['shaded', 'accent', 'bold', 'none'].includes(val)) {
          config.header = val as TableHeaderStyle;
        }
      } else if (key === 'density' || key === 'spacing' || key === 'size') {
        if (['compact', 'normal', 'spacious'].includes(val)) {
          config.density = val as TableDensity;
        }
      } else if (key === 'font') {
        if (['mono', 'inherit'].includes(val)) {
          config.font = val as 'inherit' | 'mono';
        }
      }
    } else {
      // Shorthand keywords
      if (token === 'grid') config.borders = 'grid';
      else if (token === 'rows') config.borders = 'rows';
      else if (token === 'header' || token === 'header-only') config.borders = 'header';
      else if (token === 'none' || token === 'borderless') config.borders = 'none';
      else if (token === 'striped' || token === 'zebra') config.striped = true;
      else if (token === 'no-striped' || token === 'plain-rows') config.striped = false;
      else if (token === 'shaded') config.header = 'shaded';
      else if (token === 'accent') config.header = 'accent';
      else if (token === 'bold') config.header = 'bold';
      else if (token === 'no-header') config.header = 'none';
      else if (token === 'compact' || token === 'dense') config.density = 'compact';
      else if (token === 'normal' || token === 'regular') config.density = 'normal';
      else if (token === 'spacious' || token === 'roomy') config.density = 'spacious';
      else if (token === 'mono') config.font = 'mono';
    }
  }

  return config;
}

/**
 * Serializes a format config into a canonical directive string, e.g.
 * `[table:borders=grid,striped=true,density=compact,header=shaded]`
 */
export function formatToDirective(format: Partial<StickyTableFormatConfig>): string {
  const f = { ...DEFAULT_TABLE_FORMAT, ...format };
  return `[table:borders=${f.borders},striped=${f.striped},header=${f.header},density=${f.density}${
    f.font === 'mono' ? ',font=mono' : ''
  }]`;
}

/**
 * Splits a markdown row by pipes `|`, preserving escaped pipes `\|`.
 */
function splitRowCells(rowStr: string): string[] {
  const trimmed = rowStr.trim();
  // Strip outer edge pipes if present
  let inner = trimmed;
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|') && !inner.endsWith('\\|')) inner = inner.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  let isEscaped = false;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (isEscaped) {
      current += ch;
      isEscaped = false;
    } else if (ch === '\\') {
      isEscaped = true;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Parses column alignments from markdown delimiter row (e.g. `:---`, `:---:`, `---:`).
 */
function parseAlignments(delimiterRow: string, columnCount: number): ColumnAlignment[] {
  const cells = splitRowCells(delimiterRow);
  const alignments: ColumnAlignment[] = [];

  for (let i = 0; i < columnCount; i++) {
    const cell = (cells[i] || '').trim();
    const hasLeft = cell.startsWith(':');
    const hasRight = cell.endsWith(':');

    if (hasLeft && hasRight) alignments.push('center');
    else if (hasRight) alignments.push('right');
    else alignments.push('left');
  }

  return alignments;
}

function isTableDelimiter(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  // Must be composed strictly of |, -, :, and whitespace
  return /^\|?(\s*:?-+:?\s*\|?)+$/.test(trimmed);
}

/**
 * Serializes a ParsedTable structure back into standard Markdown with the format directive.
 */
export function serializeMarkdownTable(table: ParsedTable): string {
  const colCount = Math.max(
    table.headers.length,
    ...table.rows.map(r => r.length),
    1
  );

  const paddedHeaders = Array.from({ length: colCount }, (_, i) => table.headers[i] || `Col ${i + 1}`);

  const delimiterCells = paddedHeaders.map((_, i) => {
    const align = table.alignments[i] || 'left';
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    return ':---';
  });

  const lines: string[] = [];

  // Add directive
  lines.push(formatToDirective(table.format));

  // Add Header
  lines.push(`| ${paddedHeaders.join(' | ')} |`);

  // Add Delimiter
  lines.push(`| ${delimiterCells.join(' | ')} |`);

  // Add Rows
  table.rows.forEach(row => {
    const paddedRow = Array.from({ length: colCount }, (_, i) => row[i] || '');
    lines.push(`| ${paddedRow.join(' | ')} |`);
  });

  return lines.join('\n');
}

/**
 * Scans text line-by-line and extracts all markdown table blocks along with any
 * format directives attached to them.
 */
export function scanTablesInText(text: string): TableMatchInText[] {
  if (!text) return [];

  const lines = text.split('\n');
  const matches: TableMatchInText[] = [];

  let lineOffset = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Check if line is a table directive
    let directiveMatch = trimmed.match(DIRECTIVE_REGEX);
    let pendingFormat = directiveMatch
      ? parseTableFormatDirective(directiveMatch[1] || directiveMatch[2])
      : null;
    let directiveLineIdx = directiveMatch ? i : -1;

    let candidateHeaderIdx = directiveMatch ? i + 1 : i;

    if (candidateHeaderIdx < lines.length - 1) {
      const headerLine = lines[candidateHeaderIdx].trim();
      const delimiterLine = lines[candidateHeaderIdx + 1].trim();

      if (headerLine.includes('|') && isTableDelimiter(delimiterLine)) {
        // We found a table!
        const headers = splitRowCells(headerLine);
        const alignments = parseAlignments(delimiterLine, headers.length);
        const rows: string[][] = [];

        let rowIdx = candidateHeaderIdx + 2;
        while (rowIdx < lines.length) {
          const rLine = lines[rowIdx].trim();
          if (!rLine || !rLine.includes('|')) break;
          // Stop if a new directive begins
          if (DIRECTIVE_REGEX.test(rLine)) break;
          rows.push(splitRowCells(rLine));
          rowIdx++;
        }

        // Calculate character offsets
        let startChar = 0;
        const startLineIdx = directiveMatch ? directiveLineIdx : candidateHeaderIdx;
        for (let l = 0; l < startLineIdx; l++) {
          startChar += lines[l].length + 1; // +1 for \n
        }

        let endChar = startChar;
        for (let l = startLineIdx; l < rowIdx; l++) {
          endChar += lines[l].length + (l < lines.length - 1 ? 1 : 0);
        }

        const rawSlice = text.slice(startChar, endChar);

        matches.push({
          startIndex: startChar,
          endIndex: endChar,
          rawText: rawSlice,
          table: {
            headers,
            rows,
            alignments,
            format: pendingFormat || { ...DEFAULT_TABLE_FORMAT },
            rawDirective: directiveMatch ? lines[directiveLineIdx] : undefined,
          },
        });

        i = rowIdx;
        continue;
      }
    }

    i++;
  }

  return matches;
}

/**
 * Finds if the cursor is currently inside or touching a table in the text.
 */
export function findTableAtCursor(text: string, cursorIndex: number): TableMatchInText | null {
  const tables = scanTablesInText(text);
  for (const m of tables) {
    if (cursorIndex >= m.startIndex && cursorIndex <= m.endIndex) {
      return m;
    }
  }
  return null;
}

/**
 * Quick template generators for commonly used sticky note tables.
 */
export function createTableTemplate(
  type: 'status' | 'metrics' | 'pricing' | 'checklist' | 'blank',
  format?: Partial<StickyTableFormatConfig>
): ParsedTable {
  const mergedFormat = { ...DEFAULT_TABLE_FORMAT, ...format };

  switch (type) {
    case 'status':
      return {
        headers: ['Task', 'Owner', 'Status'],
        rows: [
          ['Fix responsive layout', 'Alice', '[c:green]Done[/c]'],
          ['Review architecture', 'Bob', '[c:blue]In Progress[/c]'],
          ['Security signoff', 'Carol', '[c:amber]Pending[/c]'],
        ],
        alignments: ['left', 'left', 'center'],
        format: { ...mergedFormat, borders: 'grid', striped: true, header: 'shaded', density: 'compact' },
      };

    case 'metrics':
      return {
        headers: ['Metric', 'Target', 'Actual'],
        rows: [
          ['Latency (p99)', '< 200ms', '142ms'],
          ['Availability', '99.9%', '[c:green]99.98%[/c]'],
          ['Error Budget', '< 0.1%', '0.02%'],
        ],
        alignments: ['left', 'right', 'right'],
        format: { ...mergedFormat, borders: 'rows', striped: true, header: 'accent', density: 'compact' },
      };

    case 'pricing':
      return {
        headers: ['Item / Service', 'Qty', 'Est. Cost'],
        rows: [
          ['Cloud Instances', '4', '$850'],
          ['Managed Database', '1', '$420'],
          ['Storage Backup', '10 TB', '$210'],
        ],
        alignments: ['left', 'center', 'right'],
        format: { ...mergedFormat, borders: 'grid', striped: true, header: 'shaded', density: 'compact' },
      };

    case 'checklist':
      return {
        headers: ['Item', 'Priority', 'Done'],
        rows: [
          ['Unit test coverage', 'P0', '[c:green]Yes[/c]'],
          ['Load test validation', 'P1', '[c:amber]Pending[/c]'],
          ['Documentation updated', 'P2', '[c:green]Yes[/c]'],
        ],
        alignments: ['left', 'center', 'center'],
        format: { ...mergedFormat, borders: 'rows', striped: true, header: 'shaded', density: 'compact' },
      };

    case 'blank':
    default:
      return {
        headers: ['Column 1', 'Column 2'],
        rows: [
          ['Data 1', 'Value 1'],
          ['Data 2', 'Value 2'],
        ],
        alignments: ['left', 'left'],
        format: mergedFormat,
      };
  }
}

/**
 * Inserts a markdown table at the current cursor position in text.
 */
export function insertTableIntoText(
  currentText: string,
  cursorStart: number,
  cursorEnd: number,
  template: 'status' | 'metrics' | 'pricing' | 'checklist' | 'blank',
  format?: Partial<StickyTableFormatConfig>
): { nextText: string; nextCursorPos: number } {
  const table = createTableTemplate(template, format);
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
  const nextCursorPos = (before + prefix + markdown).length;

  return { nextText, nextCursorPos };
}

/**
 * Formats a table within text (or replaces its directive) and updates the markdown.
 */
export function updateTableFormatInText(
  currentText: string,
  cursorIndex: number,
  partialFormat: Partial<StickyTableFormatConfig>
): string {
  const match = findTableAtCursor(currentText, cursorIndex);
  if (!match) return currentText;

  const nextTable: ParsedTable = {
    ...match.table,
    format: { ...match.table.format, ...partialFormat },
  };

  const newMarkdown = serializeMarkdownTable(nextTable);
  return currentText.slice(0, match.startIndex) + newMarkdown + currentText.slice(match.endIndex);
}

/**
 * Table structure modification helpers
 */
export function addRowToTable(table: ParsedTable): ParsedTable {
  const colCount = Math.max(table.headers.length, 1);
  const newRow = Array.from({ length: colCount }, () => '');
  return {
    ...table,
    rows: [...table.rows, newRow],
  };
}

export function removeRowFromTable(table: ParsedTable, index?: number): ParsedTable {
  if (table.rows.length <= 1) return table;
  const targetIndex = index ?? table.rows.length - 1;
  return {
    ...table,
    rows: table.rows.filter((_, i) => i !== targetIndex),
  };
}

export function addColumnToTable(table: ParsedTable, colName?: string): ParsedTable {
  const newIndex = table.headers.length + 1;
  const newHeader = colName || `Col ${newIndex}`;
  return {
    ...table,
    headers: [...table.headers, newHeader],
    alignments: [...table.alignments, 'left'],
    rows: table.rows.map(r => [...r, '']),
  };
}

export function removeColumnFromTable(table: ParsedTable, index?: number): ParsedTable {
  if (table.headers.length <= 1) return table;
  const targetIndex = index ?? table.headers.length - 1;
  return {
    ...table,
    headers: table.headers.filter((_, i) => i !== targetIndex),
    alignments: table.alignments.filter((_, i) => i !== targetIndex),
    rows: table.rows.map(r => r.filter((_, i) => i !== targetIndex)),
  };
}

export interface RenderStickyContentOptions {
  fontConfig: ResolvedStickyFont;
  strokeColor: string;
  textColor: string;
  isDark?: boolean;
  variant?: 'sticky' | 'dark';
}

/**
 * Main renderer: Splits sticky note text into text and table chunks, rendering
 * beautiful, styled tables with custom borders, striped rows, shaded headers,
 * and colored text within table cells.
 */
export function renderStickyNoteContent(
  text: string,
  options: RenderStickyContentOptions
): React.ReactNode {
  if (!text) return null;

  const tableMatches = scanTablesInText(text);
  if (tableMatches.length === 0) {
    return renderColoredText(text, options.variant || 'sticky');
  }

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let keyCounter = 0;

  for (const match of tableMatches) {
    // 1. Text segment before table
    if (match.startIndex > lastIndex) {
      const textBefore = text.slice(lastIndex, match.startIndex).trim();
      if (textBefore) {
        nodes.push(
          <div key={`txt-${keyCounter++}`} className="whitespace-pre-wrap">
            {renderColoredText(textBefore, options.variant || 'sticky')}
          </div>
        );
      }
    }

    // 2. Render Table
    const { table } = match;
    const format = table.format;

    // Density padding
    const cellPadding =
      format.density === 'compact'
        ? 'py-0.5 px-1.5 text-[9.5px]'
        : format.density === 'spacious'
        ? 'py-1.5 px-3 text-[11.5px]'
        : 'py-1 px-2 text-[10.5px]';

    // Border classes
    let tableBorderClass = '';
    let headerBorderClass = '';
    let cellBorderClass = '';

    if (format.borders === 'grid') {
      tableBorderClass = 'border border-current/25';
      headerBorderClass = 'border-b border-current/25';
      cellBorderClass = 'border-r border-b border-current/20 last:border-r-0';
    } else if (format.borders === 'rows') {
      tableBorderClass = 'border-y border-current/25';
      headerBorderClass = 'border-b border-current/25';
      cellBorderClass = 'border-b border-current/15';
    } else if (format.borders === 'header') {
      tableBorderClass = '';
      headerBorderClass = 'border-b-2 border-current/30';
      cellBorderClass = '';
    } else {
      // none
      tableBorderClass = '';
      headerBorderClass = '';
      cellBorderClass = '';
    }

    // Header styling
    let headerBgStyle: React.CSSProperties = {};
    let headerFontWeight = 'font-bold';
    if (format.header === 'shaded') {
      headerBgStyle = {
        backgroundColor: options.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)',
      };
      headerFontWeight = 'font-bold';
    } else if (format.header === 'accent') {
      headerBgStyle = {
        backgroundColor: 'rgba(56, 189, 248, 0.12)',
        borderBottom: '2px solid rgba(14, 165, 233, 0.45)',
      };
      headerFontWeight = 'font-extrabold';
    } else if (format.header === 'bold') {
      headerFontWeight = 'font-bold';
    } else {
      headerFontWeight = 'font-normal';
    }

    const tableFontFamily = format.font === 'mono' ? 'ui-monospace, monospace' : options.fontConfig.cssFamily;

    nodes.push(
      <div
        key={`tbl-${keyCounter++}`}
        className="my-1.5 overflow-x-auto max-w-full rounded shadow-2xs"
        style={{ fontFamily: tableFontFamily }}
      >
        <table
          className={`w-full border-collapse text-left ${tableBorderClass}`}
          style={{
            borderColor: `${options.strokeColor}55`,
            color: options.textColor,
          }}
        >
          {table.headers.length > 0 && format.header !== 'none' && (
            <thead>
              <tr style={headerBgStyle} className={headerBorderClass}>
                {table.headers.map((h, hIdx) => {
                  const align = table.alignments[hIdx] || 'left';
                  const alignClass =
                    align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left';

                  return (
                    <th
                      key={hIdx}
                      className={`${cellPadding} ${headerFontWeight} ${alignClass} ${cellBorderClass} tracking-tight select-text`}
                      style={{ borderColor: `${options.strokeColor}40` }}
                    >
                      {renderColoredText(h, options.variant || 'sticky')}
                    </th>
                  );
                })}
              </tr>
            </thead>
          )}
          <tbody>
            {table.rows.map((row, rIdx) => {
              const isEven = rIdx % 2 === 1;
              const rowBg =
                format.striped && isEven
                  ? options.isDark
                    ? 'rgba(255,255,255,0.04)'
                    : 'rgba(0,0,0,0.04)'
                  : undefined;

              return (
                <tr
                  key={rIdx}
                  style={rowBg ? { backgroundColor: rowBg } : undefined}
                  className="hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
                >
                  {row.map((cell, cIdx) => {
                    const align = table.alignments[cIdx] || 'left';
                    const alignClass =
                      align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left';

                    return (
                      <td
                        key={cIdx}
                        className={`${cellPadding} ${alignClass} ${cellBorderClass} align-middle select-text`}
                        style={{ borderColor: `${options.strokeColor}30` }}
                      >
                        {renderColoredText(cell || '—', options.variant || 'sticky')}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );

    lastIndex = match.endIndex;
  }

  // 3. Trailing text after final table
  if (lastIndex < text.length) {
    const trailing = text.slice(lastIndex).trim();
    if (trailing) {
      nodes.push(
        <div key={`txt-${keyCounter++}`} className="whitespace-pre-wrap">
          {renderColoredText(trailing, options.variant || 'sticky')}
        </div>
      );
    }
  }

  return nodes.length > 0 ? <div className="space-y-1">{nodes}</div> : null;
}
