/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import {
  PrintablePageItem,
  WorkspacePrintOptions,
} from '../../utils/workspacePrintData';
import { PrintableDiagramSvg } from './PrintableDiagramSvg';
import { stripWordColorMarkup } from '../../utils/coloredText';
import { renderStickyNoteContent } from '../../utils/stickyTableParser';
import { resolveStickyFont } from '../../utils/stickyNoteFonts';

interface PrintDocumentViewProps {
  options: WorkspacePrintOptions;
  pages: PrintablePageItem[];
  isStandaloneExport?: boolean;
}

export const PrintDocumentView: React.FC<PrintDocumentViewProps> = ({
  options,
  pages,
  isStandaloneExport = false,
}) => {
  const selectedKeysSet = new Set(options.selectedPageKeys);
  const selectedPages = pages.filter(p => selectedKeysSet.has(p.key));

  const isLight = options.colorTheme === 'light';
  const orientation = options.pageOrientation;

  const totalNodes = selectedPages.reduce((acc, p) => acc + p.nodeCount, 0);
  const totalEdges = selectedPages.reduce((acc, p) => acc + p.edgeCount, 0);

  // Compute page numbers for TOC
  let currentPageIndex = 1;
  const pageNumberMap = new Map<string, number>();

  if (options.includeCoverPage) currentPageIndex++;
  if (options.includeTableOfContents) currentPageIndex++;

  selectedPages.forEach(p => {
    pageNumberMap.set(p.key, currentPageIndex);
    // If node inventory is included and long, it can take 1-2 pages
    currentPageIndex++;
  });

  const totalDocumentPages = currentPageIndex - 1;

  const getSectionId = (diagramFilename: string, pageId: string) => {
    const safeFilename = diagramFilename.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safePageId = pageId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `section-${safeFilename}-${safePageId}`;
  };

  const handleAnchorClick = (e: React.MouseEvent<HTMLAnchorElement>, targetId: string) => {
    const targetEl = document.getElementById(targetId);
    if (targetEl) {
      e.preventDefault();
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div
      id="workspace-print-document"
      className={`w-full font-sans transition-colors ${
        isLight ? 'bg-white text-slate-900' : 'bg-slate-950 text-slate-100'
      }`}
      style={{
        width: '100%',
        margin: '0 auto',
      }}
    >
      {/* 1. COVER PAGE */}
      {options.includeCoverPage && (
        <section
          className={`print-cover-page min-h-[90vh] flex flex-col justify-between p-10 md:p-16 border-b ${
            isLight ? 'border-slate-200' : 'border-slate-800'
          }`}
          style={{
            pageBreakAfter: 'always',
            breakAfter: 'page',
          }}
        >
          <div className="space-y-6">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-sky-600">
              <span>OmniMind Architecture</span>
              <span aria-hidden="true">·</span>
              <span>Workspace Specification</span>
            </div>

            <div className="space-y-3 pt-6">
              <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight leading-tight">
                {options.documentTitle}
              </h1>
              <p className="text-lg md:text-xl font-medium text-slate-500">
                {options.subtitle}
              </p>
            </div>

            {/* Clean summary metrics strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-8 border-y border-slate-200">
              <div>
                <span className="block text-xs font-mono uppercase text-slate-400">Workspace</span>
                <span className="text-base font-bold text-slate-800">{options.workspaceName}</span>
              </div>
              <div>
                <span className="block text-xs font-mono uppercase text-slate-400">Diagram Pages</span>
                <span className="text-base font-bold text-slate-800">{selectedPages.length}</span>
              </div>
              <div>
                <span className="block text-xs font-mono uppercase text-slate-400">Total Nodes</span>
                <span className="text-base font-bold text-slate-800">{totalNodes}</span>
              </div>
              <div>
                <span className="block text-xs font-mono uppercase text-slate-400">Connections</span>
                <span className="text-base font-bold text-slate-800">{totalEdges}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 pt-8 border-t border-slate-200 font-mono">
            <div>
              <span>Author: </span>
              <strong className="text-slate-700">{options.author}</strong>
            </div>
            <div>
              <span>Date: </span>
              <span>{options.generatedDate}</span>
            </div>
            <div>
              <span>Version: </span>
              <span>{options.version}</span>
            </div>
          </div>
        </section>
      )}

      {/* 2. TABLE OF CONTENTS */}
      {options.includeTableOfContents && (
        <section
          id="table-of-contents"
          className={`print-toc-page scroll-mt-6 p-10 md:p-14 border-b ${
            isLight ? 'border-slate-200' : 'border-slate-800'
          }`}
          style={{
            pageBreakAfter: 'always',
            breakAfter: 'page',
          }}
        >
          <div className="flex items-center justify-between pb-6 border-b border-slate-200">
            <div>
              <h2 className="text-2xl font-bold tracking-tight">Table of Contents</h2>
              <p className="text-xs text-slate-500 mt-1">
                Index of included diagrams and system models in this workspace (click an item to jump to its page)
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400">
              {selectedPages.length} diagram{selectedPages.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className={`mt-6 divide-y ${isLight ? 'divide-slate-100' : 'divide-slate-800/80'}`}>
            {selectedPages.map((item, idx) => {
              const targetPageNum = pageNumberMap.get(item.key) || idx + 1;
              const sectionId = getSectionId(item.diagramFilename, item.pageId);

              return (
                <a
                  key={item.key}
                  href={`#${sectionId}`}
                  onClick={e => handleAnchorClick(e, sectionId)}
                  title={`Jump to ${item.pageTitle} (Page ${targetPageNum})`}
                  className={`toc-item-link group block py-3.5 px-3 -mx-3 rounded-lg transition-colors text-inherit no-underline cursor-pointer ${
                    isLight ? 'hover:bg-slate-50/90' : 'hover:bg-slate-900/60'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-4 text-sm">
                    <div className="flex items-baseline gap-3 min-w-0">
                      <span className="toc-num font-mono text-xs text-slate-400 group-hover:text-sky-600 transition-colors shrink-0 w-6">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <span
                          className={`toc-title font-semibold group-hover:text-sky-600 transition-colors mr-2 ${
                            isLight ? 'text-slate-800' : 'text-slate-200'
                          }`}
                        >
                          {item.pageTitle}
                        </span>
                        <span className="text-xs font-mono text-slate-500 mr-2">
                          ({item.diagramFilename})
                        </span>
                        <span className="text-[10px] font-mono uppercase text-sky-700 font-bold bg-sky-50 px-1.5 py-0.5 rounded">
                          {item.diagramType}
                        </span>
                        {item.description && (
                          <p className="text-xs text-slate-500 mt-0.5 truncate max-w-xl">
                            {item.description}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-6 shrink-0 font-mono text-xs">
                      <span className="text-slate-400 hidden sm:inline">
                        {item.nodeCount} nodes · {item.edgeCount} links
                      </span>
                      <span
                        className={`toc-page-num font-bold group-hover:text-sky-600 transition-colors w-14 text-right flex items-center justify-end gap-1 ${
                          isLight ? 'text-slate-700' : 'text-slate-300'
                        }`}
                      >
                        <span>p. {targetPageNum}</span>
                        <span className="text-sky-500 opacity-0 group-hover:opacity-100 transition-opacity print:hidden text-xs">
                          →
                        </span>
                      </span>
                    </div>
                  </div>
                </a>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. DIAGRAM PAGES */}
      {selectedPages.map((item, pageIdx) => {
        const pageNum = pageNumberMap.get(item.key) || pageIdx + 1;
        const pageNodes = item.page.nodes || [];
        const sectionId = getSectionId(item.diagramFilename, item.pageId);

        return (
          <article
            key={item.key}
            id={sectionId}
            className={`print-diagram-page scroll-mt-6 p-8 md:p-12 mb-8 ${
              isLight ? 'border-b border-slate-200' : 'border-b border-slate-800'
            }`}
            style={{
              pageBreakBefore: 'always',
              breakBefore: 'page',
            }}
          >
            {/* Page Header */}
            {options.includePageHeaderFooter ? (
              <header className="flex items-center justify-between pb-3 mb-6 border-b border-slate-200 text-xs font-mono text-slate-500">
                <div className="flex items-center gap-2 truncate">
                  <span className="font-bold text-slate-800">{options.workspaceName}</span>
                  <span aria-hidden="true">/</span>
                  <span className="truncate">{item.diagramFilename}</span>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  {options.includeTableOfContents && (
                    <a
                      href="#table-of-contents"
                      onClick={e => handleAnchorClick(e, 'table-of-contents')}
                      className="back-to-toc-btn print:hidden text-slate-400 hover:text-sky-600 transition-colors flex items-center gap-1 font-sans text-[11px] no-underline"
                      title="Return to Table of Contents"
                    >
                      <span aria-hidden="true">↑</span>
                      <span>Contents</span>
                    </a>
                  )}
                  <span className="uppercase text-sky-700 font-bold bg-sky-50 px-1.5 py-0.5 rounded">
                    {item.diagramType}
                  </span>
                  <span>
                    Page {pageNum} of {totalDocumentPages}
                  </span>
                </div>
              </header>
            ) : options.includeTableOfContents ? (
              <div className="flex justify-end pb-3 mb-2 print:hidden">
                <a
                  href="#table-of-contents"
                  onClick={e => handleAnchorClick(e, 'table-of-contents')}
                  className="back-to-toc-btn text-slate-400 hover:text-sky-600 transition-colors flex items-center gap-1 font-sans text-[11px] no-underline"
                  title="Return to Table of Contents"
                >
                  <span aria-hidden="true">↑</span>
                  <span>Back to Contents</span>
                </a>
              </div>
            ) : null}

            {/* Title & Description */}
            <div className="mb-4">
              <h2 className="text-2xl font-extrabold tracking-tight text-slate-900">
                {item.pageTitle}
              </h2>
              {options.includeDescriptions && item.description && (
                <p className="text-xs leading-relaxed text-slate-600 mt-1 max-w-3xl">
                  {item.description}
                </p>
              )}
            </div>

            {/* Visual Vector SVG Diagram */}
            {options.includeDiagramGraphic && (
              <div
                className="my-4 p-3 border border-slate-200 rounded-xl bg-white shadow-xs overflow-hidden"
                style={{
                  pageBreakInside: 'avoid',
                  breakInside: 'avoid',
                }}
              >
                <PrintableDiagramSvg
                  page={item.page}
                  colorTheme={options.colorTheme}
                  className="w-full h-auto"
                />
              </div>
            )}

            {/* Node Inventory Table */}
            {options.includeNodeInventory && pageNodes.length > 0 && (
              <div
                className="mt-8 pt-4 border-t border-slate-200"
                style={{
                  pageBreakInside: 'avoid',
                  breakInside: 'avoid',
                }}
              >
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-mono uppercase font-bold text-slate-700">
                    Component Inventory &amp; Specification ({pageNodes.length})
                  </h3>
                  <span className="text-[11px] font-mono text-slate-400">
                    {item.pageTitle}
                  </span>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-mono text-[10px] uppercase">
                        <th className="py-2 px-3 font-semibold w-1/4">Component / Label</th>
                        <th className="py-2 px-3 font-semibold w-24">Type</th>
                        <th className="py-2 px-3 font-semibold">Description &amp; Metadata</th>
                        <th className="py-2 px-3 font-semibold text-right w-24">Dimensions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-sans">
                      {pageNodes.map(node => {
                        const cleanNodeLabel = stripWordColorMarkup(node.label || 'Unnamed');
                        const nodeDesc =
                          node.documentation?.description ||
                          node.data?.description ||
                          node.data?.notes ||
                          '';
                        const cleanDesc = stripWordColorMarkup(nodeDesc).trim();
                        const tags = node.documentation?.tags || [];

                        return (
                          <tr key={node.id} className="hover:bg-slate-50/50">
                            <td className="py-2 px-3 font-medium text-slate-900 align-top">
                              <span className="font-semibold block">{cleanNodeLabel}</span>
                              {node.data?.tableName && node.data.tableName !== cleanNodeLabel && (
                                <span className="text-[10px] font-mono text-slate-400">
                                  Table: {node.data.tableName}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-600 align-top">
                              <span className="px-1 py-0.5 rounded bg-slate-100 text-slate-700">
                                {node.type}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-600 align-top leading-relaxed">
                              {cleanDesc ? (
                                <p className="text-[11px] mb-1">{cleanDesc}</p>
                              ) : (
                                <span className="text-slate-400 italic text-[10px]">
                                  No description provided
                                </span>
                              )}
                              {tags.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {tags.map((t, ti) => (
                                    <span
                                      key={ti}
                                      className="text-[9px] font-mono text-slate-500 bg-slate-100 px-1 py-0.2 rounded"
                                    >
                                      #{t}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono text-[10px] text-slate-400 text-right align-top">
                              {node.width}×{node.height}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Sticky Notes & Annotation Callouts */}
            {options.includeStickyNotes && item.stickyNotesCount > 0 && (
              <div
                className="mt-6 pt-4 border-t border-slate-200"
                style={{
                  pageBreakInside: 'avoid',
                  breakInside: 'avoid',
                }}
              >
                <h3 className="text-xs font-mono uppercase font-bold text-slate-700 mb-3">
                  Annotations &amp; Sticky Notes ({item.stickyNotesCount})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {pageNodes
                    .filter(n => n.stickyNotes && n.stickyNotes.length > 0)
                    .flatMap(n => n.stickyNotes!.map(sn => ({ sn, nodeLabel: n.label })))
                    .map(({ sn, nodeLabel }, sni) => (
                      <div
                        key={sni}
                        className="p-3 rounded-lg border border-amber-200 bg-amber-50/70 text-amber-950 text-xs"
                      >
                        <div className="flex items-center justify-between font-mono text-[10px] text-amber-700 mb-1">
                          <span>On: <strong>{nodeLabel}</strong></span>
                          <span>{sn.author || 'Author'}</span>
                        </div>
                        <div className="leading-relaxed">
                          {renderStickyNoteContent(sn.text, {
                            fontConfig: resolveStickyFont(undefined, undefined),
                            strokeColor: '#eab308',
                            textColor: '#713f12',
                            variant: 'sticky',
                          })}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Page Footer */}
            {options.includePageHeaderFooter && (
              <footer className="mt-8 pt-4 border-t border-slate-100 flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>{options.documentTitle} · Confidential</span>
                <div className="flex items-center gap-4">
                  {options.includeTableOfContents && (
                    <a
                      href="#table-of-contents"
                      onClick={e => handleAnchorClick(e, 'table-of-contents')}
                      className="back-to-toc-btn print:hidden text-slate-400 hover:text-sky-600 transition-colors flex items-center gap-1 font-sans text-[11px] no-underline"
                      title="Return to Table of Contents"
                    >
                      <span aria-hidden="true">↑</span>
                      <span>Back to Contents</span>
                    </a>
                  )}
                  <span>
                    Page {pageNum} of {totalDocumentPages}
                  </span>
                </div>
              </footer>
            )}
          </article>
        );
      })}
    </div>
  );
};
