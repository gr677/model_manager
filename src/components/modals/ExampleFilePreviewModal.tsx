/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { X, FileCode2, Copy, Check, Download, Loader2, AlertCircle, FolderOpen } from 'lucide-react';
import { AppTheme } from '../../types/diagram';
import { THEMES } from '../../utils/themeConfig';
import {
  detectLanguageFromFilename,
  extractExampleFilename,
  extractExampleWorkspaceId,
  isWorkspaceExampleUrl,
} from '../../utils/exampleFiles';

interface ExampleFilePreviewModalProps {
  isOpen: boolean;
  url: string | null;
  label?: string;
  onClose: () => void;
  theme?: AppTheme;
}

export const ExampleFilePreviewModal: React.FC<ExampleFilePreviewModalProps> = ({
  isOpen,
  url,
  label,
  onClose,
  theme = 'dark',
}) => {
  const [content, setContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const themeDef = THEMES[theme] || THEMES.dark;
  const isDark = themeDef.isDark;

  const filename = extractExampleFilename(url);
  const workspaceId = extractExampleWorkspaceId(url);
  const language = detectLanguageFromFilename(filename);

  useEffect(() => {
    if (!isOpen || !url) return;

    if (!isWorkspaceExampleUrl(url)) {
      setError('Invalid workspace example file path.');
      setContent('');
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const loadFile = async () => {
      setIsLoading(true);
      setError(null);
      setCopied(false);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          let message = `Failed to load ${filename} (HTTP ${res.status})`;
          try {
            const errJson = await res.json();
            if (errJson?.error) message = errJson.error;
          } catch {
            // Non-JSON error response
          }
          throw new Error(message);
        }
        const text = await res.text();
        if (!cancelled) {
          setContent(text);
        }
      } catch (err: any) {
        if (!cancelled && err?.name !== 'AbortError') {
          setError(err?.message || 'Could not load example file.');
          setContent('');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    loadFile();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isOpen, url, filename]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !url) return null;

  const handleCopy = async () => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API fallback
      const ta = document.createElement('textarea');
      ta.value = content;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const handleDownload = () => {
    if (!content) return;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  const lines = content ? content.split('\n') : [];
  const byteSize = new Blob([content]).size;
  const formattedSize = byteSize < 1024 ? `${byteSize} B` : `${(byteSize / 1024).toFixed(1)} KB`;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-3xl max-h-[85vh] rounded-2xl border shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-150 ${
          isDark
            ? 'bg-slate-900 border-emerald-500/40 text-slate-100 shadow-emerald-950/30'
            : 'bg-white border-emerald-300 text-slate-900 shadow-xl'
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 border-b ${
            isDark
              ? 'border-slate-800 bg-gradient-to-r from-emerald-950/40 via-slate-900 to-slate-900'
              : 'border-slate-200 bg-gradient-to-r from-emerald-50 via-white to-white'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                isDark
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                  : 'bg-emerald-100 border-emerald-300 text-emerald-700'
              }`}
            >
              <FileCode2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-mono font-bold truncate">{filename}</h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold border ${
                    isDark
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-emerald-100 border-emerald-200 text-emerald-800'
                  }`}
                >
                  {language}
                </span>
                {!isLoading && !error && (
                  <span className={`text-[10px] font-mono ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {lines.length} {lines.length === 1 ? 'line' : 'lines'} · {formattedSize}
                  </span>
                )}
              </div>
              {label && label !== filename && label !== `File: ${filename}` && (
                <p className={`text-[11px] truncate ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{label}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              disabled={isLoading || !!error || !content}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                copied
                  ? 'bg-emerald-600 border-emerald-500 text-white'
                  : isDark
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                  : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
              }`}
              title="Copy code to clipboard"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={isLoading || !!error || !content}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 shadow-sm"
              title={`Download ${filename}`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isDark
                  ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
              }`}
              title="Close viewer (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Code Body */}
        <div
          className={`flex-1 overflow-auto min-h-[220px] ${
            isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-950 text-slate-100'
          }`}
        >
          {isLoading ? (
            <div className="flex flex-col items-center justify-center h-64 gap-2 text-slate-400 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
              <span>Loading {filename}...</span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center h-64 gap-2 px-6 text-center text-rose-300 text-xs">
              <AlertCircle className="w-6 h-6" />
              <div className="font-semibold">{error}</div>
            </div>
          ) : (
            <div className="p-4 overflow-x-auto">
              <pre className="text-xs leading-relaxed font-mono m-0">
                <code>
                  {lines.map((line, idx) => (
                    <div key={idx} className="flex hover:bg-slate-900/80 rounded-sm">
                      <span className="select-none w-10 pr-3 text-right text-slate-600 shrink-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <span className="whitespace-pre text-slate-100 flex-1">{line || ' '}</span>
                    </div>
                  ))}
                </code>
              </pre>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className={`px-4 py-2 border-t flex items-center justify-between text-[11px] font-mono ${
            isDark
              ? 'border-slate-800 bg-slate-900/90 text-slate-400'
              : 'border-slate-200 bg-slate-50 text-slate-600'
          }`}
        >
          <div className="flex items-center gap-1.5 truncate">
            <FolderOpen className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span className="truncate">
              Saved in workspace: {workspaceId || 'workspace1'}/examples/{filename}
            </span>
          </div>
          <span className="shrink-0 ml-2">Esc to close</span>
        </div>
      </div>
    </div>
  );
};
