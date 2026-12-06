/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useCallback } from 'react';
import {
  Printer,
  Download,
  X,
  CheckSquare,
  Square,
  FileText,
  Layers,
  Settings2,
  Eye,
  Search,
  Check,
  Sparkles,
} from 'lucide-react';
import { DiagramDocument } from '../../types/diagram';
import { Workspace } from '../../services/workspaceService';
import {
  getWorkspacePrintablePages,
  getDefaultPrintOptions,
  PrintablePageItem,
  WorkspacePrintOptions,
} from '../../utils/workspacePrintData';
import { PrintDocumentView } from '../print/PrintDocumentView';

interface WorkspacePrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspace: Workspace | null | undefined;
  currentDocument: DiagramDocument | null;
  currentFilename?: string;
  activePageId?: string;
  isDark?: boolean;
}

export const WorkspacePrintModal: React.FC<WorkspacePrintModalProps> = ({
  isOpen,
  onClose,
  workspace,
  currentDocument,
  currentFilename,
  activePageId,
  isDark = true,
}) => {
  const allPages = useMemo(
    () => getWorkspacePrintablePages(workspace, currentDocument, currentFilename),
    [workspace, currentDocument, currentFilename]
  );

  const initialSelectedKeys = useMemo(() => allPages.map(p => p.key), [allPages]);

  const [options, setOptions] = useState<WorkspacePrintOptions>(() =>
    getDefaultPrintOptions(workspace?.name || 'Workspace', initialSelectedKeys)
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'pages' | 'options'>('pages');
  const [previewScale, setPreviewScale] = useState<number>(0.85);

  // Update selected keys if pages change and none were selected
  React.useEffect(() => {
    if (allPages.length > 0 && options.selectedPageKeys.length === 0) {
      setOptions(prev => ({
        ...prev,
        selectedPageKeys: allPages.map(p => p.key),
      }));
    }
  }, [allPages, options.selectedPageKeys.length]);

  const filteredPages = useMemo(() => {
    if (!searchQuery.trim()) return allPages;
    const q = searchQuery.toLowerCase();
    return allPages.filter(
      p =>
        p.pageTitle.toLowerCase().includes(q) ||
        p.diagramFilename.toLowerCase().includes(q) ||
        p.diagramType.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [allPages, searchQuery]);

  const isPageSelected = useCallback(
    (key: string) => options.selectedPageKeys.includes(key),
    [options.selectedPageKeys]
  );

  const togglePageSelection = useCallback((key: string) => {
    setOptions(prev => {
      const exists = prev.selectedPageKeys.includes(key);
      return {
        ...prev,
        selectedPageKeys: exists
          ? prev.selectedPageKeys.filter(k => k !== key)
          : [...prev.selectedPageKeys, key],
      };
    });
  }, []);

  const selectAllPages = useCallback(() => {
    setOptions(prev => ({
      ...prev,
      selectedPageKeys: allPages.map(p => p.key),
    }));
  }, [allPages]);

  const deselectAllPages = useCallback(() => {
    setOptions(prev => ({
      ...prev,
      selectedPageKeys: [],
    }));
  }, []);

  const selectOnlyCurrentPage = useCallback(() => {
    const current = allPages.find(
      p =>
        p.pageId === activePageId &&
        (!currentFilename || p.diagramFilename === currentFilename)
    ) || allPages[0];

    if (current) {
      setOptions(prev => ({
        ...prev,
        selectedPageKeys: [current.key],
      }));
    }
  }, [allPages, activePageId, currentFilename]);

  // Direct print trigger using window.print()
  const handleTriggerPrint = useCallback(() => {
    // Add print-ready marker class on body so print stylesheet shows the print document
    document.body.classList.add('is-printing-workspace');
    window.print();
    // Remove class on next tick or after print dialog closes
    window.setTimeout(() => {
      document.body.classList.remove('is-printing-workspace');
    }, 1000);
  }, []);

  // Download Standalone HTML report
  const handleDownloadHtmlReport = useCallback(() => {
    const printDocEl = document.getElementById('workspace-print-document');
    if (!printDocEl) return;

    const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${options.documentTitle} - ${options.workspaceName}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap');
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.5;
      padding: 24px;
    }
    #workspace-print-document {
      max-width: 1100px;
      margin: 0 auto;
      background: #ffffff;
      box-shadow: 0 4px 20px rgba(0,0,0,0.08);
      border-radius: 12px;
      overflow: hidden;
    }
    table { border-collapse: collapse; width: 100%; }
    @media print {
      body { background: #fff !important; padding: 0 !important; }
      #workspace-print-document { box-shadow: none !important; border-radius: 0 !important; max-width: 100% !important; }
      .no-print { display: none !important; }
      article, section { page-break-after: always; break-after: page; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="max-width: 1100px; margin: 0 auto 16px auto; display: flex; justify-content: space-between; align-items: center;">
    <h3 style="font-size: 14px; font-weight: 700; color: #475569;">OmniMind Workspace Report: ${options.workspaceName}</h3>
    <button onclick="window.print()" style="padding: 8px 16px; background: #0284c7; color: white; border: none; border-radius: 6px; font-weight: 600; cursor: pointer;">
      Print / Save to PDF
    </button>
  </div>
  ${printDocEl.outerHTML}
</body>
</html>`;

    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${options.workspaceName.replace(/\s+/g, '_')}_specification.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [options.documentTitle, options.workspaceName]);

  if (!isOpen) return null;

  const selectedCount = options.selectedPageKeys.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150 print:p-0 print:m-0 print:bg-transparent print:static print:block print:w-full print:h-auto">
      <div
        className={`w-full max-w-6xl h-[92vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden print:border-none print:shadow-none print:w-full print:h-auto print:max-w-none print:rounded-none print:bg-transparent print:static print:block ${
          isDark
            ? 'bg-slate-900 border-slate-700 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Modal Header */}
        <header
          className={`flex items-center justify-between px-6 py-4 border-b shrink-0 print:hidden ${
            isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-600/15 border border-blue-500/30 text-blue-400">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold tracking-tight">Print &amp; Export Workspace</h2>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/20">
                  PDF / Printer
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Workspace: <strong className="text-slate-200">{workspace?.name || 'workspace1'}</strong> · {selectedCount} of {allPages.length} pages selected
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Download Standalone HTML Button */}
            <button
              type="button"
              onClick={handleDownloadHtmlReport}
              disabled={selectedCount === 0}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
              }`}
              title="Download standalone formatted HTML document with vector diagrams"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Download HTML Report</span>
            </button>

            {/* Primary Print / Save to PDF Button */}
            <button
              type="button"
              onClick={handleTriggerPrint}
              disabled={selectedCount === 0}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 transition-all shadow-md shadow-blue-600/30 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="Send to physical printer or save as PDF via browser print"
            >
              <Printer className="w-4 h-4" />
              <span>Print / Save as PDF</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer ml-1"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Modal Body: Left Controls & Right Live Preview */}
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
          {/* Left Panel: Pages Checklist & Options */}
          <div
            className={`w-full md:w-[380px] lg:w-[420px] flex flex-col border-r shrink-0 overflow-hidden print:hidden ${
              isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-slate-50/60'
            }`}
          >
            {/* Tabs: Pages Checklist vs Formatting Options */}
            <div
              className={`flex items-center border-b p-1.5 gap-1 shrink-0 ${
                isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-100/70'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveTab('pages')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  activeTab === 'pages'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Pages ({selectedCount}/{allPages.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('options')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  activeTab === 'options'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Layout &amp; Content</span>
              </button>
            </div>

            {/* TAB 1: Pages Selection Checklist */}
            {activeTab === 'pages' && (
              <div className="flex-1 flex flex-col overflow-hidden p-3.5 space-y-3">
                {/* Search & Quick Toggles */}
                <div className="space-y-2 shrink-0">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Search pages or diagram types..."
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      className={`w-full pl-8 pr-3 py-1.5 rounded-lg text-xs border focus:outline-none focus:ring-1 ${
                        isDark
                          ? 'bg-slate-950 border-slate-700 text-slate-100 focus:ring-blue-500'
                          : 'bg-white border-slate-300 text-slate-900 focus:ring-blue-500'
                      }`}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={selectAllPages}
                        className="text-blue-400 hover:text-blue-300 cursor-pointer font-semibold"
                      >
                        Select All
                      </button>
                      <span className="text-slate-600">·</span>
                      <button
                        type="button"
                        onClick={deselectAllPages}
                        className="text-slate-400 hover:text-rose-400 cursor-pointer"
                      >
                        None
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={selectOnlyCurrentPage}
                      className="text-sky-400 hover:text-sky-300 cursor-pointer font-semibold"
                      title="Only include active page"
                    >
                      Active Page Only
                    </button>
                  </div>
                </div>

                {/* Scrollable Page List */}
                <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
                  {filteredPages.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No matching pages found
                    </div>
                  ) : (
                    filteredPages.map(pageItem => {
                      const selected = isPageSelected(pageItem.key);
                      return (
                        <div
                          key={pageItem.key}
                          onClick={() => togglePageSelection(pageItem.key)}
                          className={`p-2.5 rounded-xl border flex items-start gap-3 transition-all cursor-pointer ${
                            selected
                              ? isDark
                                ? 'bg-blue-950/30 border-blue-500/50 text-slate-100'
                                : 'bg-blue-50/70 border-blue-400 text-slate-900'
                              : isDark
                              ? 'bg-slate-950/40 border-slate-800 text-slate-400 hover:border-slate-700'
                              : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            className="mt-0.5 shrink-0 text-blue-500 cursor-pointer"
                            onClick={e => {
                              e.stopPropagation();
                              togglePageSelection(pageItem.key);
                            }}
                          >
                            {selected ? (
                              <CheckSquare className="w-4 h-4 text-blue-500" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-500" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-semibold text-xs truncate">
                                {pageItem.pageTitle}
                              </span>
                              <span className="text-[9px] font-mono uppercase px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-400 border border-sky-500/20 shrink-0">
                                {pageItem.diagramType}
                              </span>
                            </div>

                            <div className="flex items-center gap-2 mt-1 text-[10px] font-mono text-slate-400 truncate">
                              <span>{pageItem.diagramFilename}</span>
                              <span>·</span>
                              <span>{pageItem.nodeCount} node{pageItem.nodeCount === 1 ? '' : 's'}</span>
                              <span>·</span>
                              <span>{pageItem.edgeCount} link{pageItem.edgeCount === 1 ? '' : 's'}</span>
                            </div>

                            {pageItem.description && (
                              <p className="text-[10px] text-slate-400 mt-1 line-clamp-1">
                                {pageItem.description}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="pt-2 border-t border-slate-800 text-[10px] font-mono text-slate-400 text-center">
                  Check or uncheck pages to include in the printed output.
                </div>
              </div>
            )}

            {/* TAB 2: Formatting & Content Customization */}
            {activeTab === 'options' && (
              <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
                {/* Document Information Fields */}
                <div className="space-y-2.5">
                  <h3 className="font-mono uppercase font-bold text-slate-400 text-[10px]">
                    Document Identification
                  </h3>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Document Title
                    </label>
                    <input
                      type="text"
                      value={options.documentTitle}
                      onChange={e =>
                        setOptions(prev => ({ ...prev, documentTitle: e.target.value }))
                      }
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${
                        isDark
                          ? 'bg-slate-950 border-slate-700 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Subtitle / Purpose
                    </label>
                    <input
                      type="text"
                      value={options.subtitle}
                      onChange={e =>
                        setOptions(prev => ({ ...prev, subtitle: e.target.value }))
                      }
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${
                        isDark
                          ? 'bg-slate-950 border-slate-700 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-300 mb-1">
                        Author / Team
                      </label>
                      <input
                        type="text"
                        value={options.author}
                        onChange={e =>
                          setOptions(prev => ({ ...prev, author: e.target.value }))
                        }
                        className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${
                          isDark
                            ? 'bg-slate-950 border-slate-700 text-slate-100'
                            : 'bg-white border-slate-300 text-slate-900'
                        }`}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-300 mb-1">
                        Version
                      </label>
                      <input
                        type="text"
                        value={options.version}
                        onChange={e =>
                          setOptions(prev => ({ ...prev, version: e.target.value }))
                        }
                        className={`w-full px-2.5 py-1.5 rounded-lg border text-xs ${
                          isDark
                            ? 'bg-slate-950 border-slate-700 text-slate-100'
                            : 'bg-white border-slate-300 text-slate-900'
                        }`}
                      />
                    </div>
                  </div>
                </div>

                {/* Structure Inclusions */}
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <h3 className="font-mono uppercase font-bold text-slate-400 text-[10px]">
                    Document Sections
                  </h3>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.includeCoverPage}
                      onChange={e =>
                        setOptions(prev => ({ ...prev, includeCoverPage: e.target.checked }))
                      }
                      className="rounded border-slate-600 text-blue-600 accent-blue-600"
                    />
                    <span>Include Cover Page (Workspace title, date, metrics)</span>
                  </label>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.includeTableOfContents}
                      onChange={e =>
                        setOptions(prev => ({
                          ...prev,
                          includeTableOfContents: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-600 text-blue-600 accent-blue-600"
                    />
                    <span>Include Table of Contents (Paginated list of models)</span>
                  </label>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.includeDiagramGraphic}
                      onChange={e =>
                        setOptions(prev => ({
                          ...prev,
                          includeDiagramGraphic: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-600 text-blue-600 accent-blue-600"
                    />
                    <span>Include High-Resolution Vector Diagram View</span>
                  </label>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.includeNodeInventory}
                      onChange={e =>
                        setOptions(prev => ({
                          ...prev,
                          includeNodeInventory: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-600 text-blue-600 accent-blue-600"
                    />
                    <span>Include Component Inventory Table (Attributes &amp; types)</span>
                  </label>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.includeDescriptions}
                      onChange={e =>
                        setOptions(prev => ({
                          ...prev,
                          includeDescriptions: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-600 text-blue-600 accent-blue-600"
                    />
                    <span>Include Page &amp; Node Descriptions</span>
                  </label>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.includeStickyNotes}
                      onChange={e =>
                        setOptions(prev => ({
                          ...prev,
                          includeStickyNotes: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-600 text-blue-600 accent-blue-600"
                    />
                    <span>Include Sticky Notes &amp; Annotations</span>
                  </label>
                </div>

                {/* Appearance & Color */}
                <div className="space-y-2.5 pt-2 border-t border-slate-800">
                  <h3 className="font-mono uppercase font-bold text-slate-400 text-[10px]">
                    Print Styling
                  </h3>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setOptions(prev => ({ ...prev, colorTheme: 'light' }))}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer transition-all ${
                        options.colorTheme === 'light'
                          ? 'border-blue-500 bg-blue-600/15 text-white font-bold'
                          : 'border-slate-700 bg-slate-950 text-slate-400'
                      }`}
                    >
                      <div className="font-semibold text-xs">Print Clean Light</div>
                      <span className="text-[10px] text-slate-400 block mt-0.5">
                        High ink contrast (recommended for paper &amp; PDF)
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setOptions(prev => ({ ...prev, colorTheme: 'theme' }))}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer transition-all ${
                        options.colorTheme === 'theme'
                          ? 'border-blue-500 bg-blue-600/15 text-white font-bold'
                          : 'border-slate-700 bg-slate-950 text-slate-400'
                      }`}
                    >
                      <div className="font-semibold text-xs">Studio Dark</div>
                      <span className="text-[10px] text-slate-400 block mt-0.5">
                        Dark canvas presentation
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Panel: Live Document Preview */}
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-950/80 print:bg-white print:overflow-visible print:p-0 print:m-0 print:border-none print:w-full print:block">
            {/* Preview Toolbar */}
            <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-slate-900/60 text-xs font-mono text-slate-400 shrink-0 print:hidden">
              <div className="flex items-center gap-2">
                <Eye className="w-3.5 h-3.5 text-blue-400" />
                <span>Live Document Preview</span>
              </div>

              <div className="flex items-center gap-2">
                <span>Scale:</span>
                {[0.65, 0.85, 1.0].map(s => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setPreviewScale(s)}
                    className={`px-2 py-0.5 rounded text-[10px] cursor-pointer ${
                      previewScale === s
                        ? 'bg-blue-600 text-white font-bold'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {Math.round(s * 100)}%
                  </button>
                ))}
              </div>
            </div>

            {/* Scrollable Preview Area */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-8 flex justify-center bg-slate-900/40 print:bg-white print:p-0 print:m-0 print:overflow-visible print:w-full print:block">
              <div
                style={{
                  width: `${Math.round(100 / previewScale)}%`,
                  transform: `scale(${previewScale})`,
                  transformOrigin: 'top center',
                  transition: 'transform 0.15s ease',
                }}
                className="shadow-2xl rounded-xl overflow-hidden print:w-full! print:transform-none! print:shadow-none! print:rounded-none! print:border-none!"
              >
                <PrintDocumentView options={options} pages={allPages} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
