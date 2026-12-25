/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface GeneratedExampleFile {
  filename: string;
  language?: string;
  description?: string;
  url: string;
  downloadUrl: string;
  sizeBytes?: number;
  attachToTitle?: string;
}

export interface OpenExampleFileEventDetail {
  url: string;
  label?: string;
}

export const OPEN_EXAMPLE_FILE_EVENT = 'mindsuite:open-example-file';

const WORKSPACE_EXAMPLE_URL_RE = /^\/api\/workspaces\/([^/?#]+)\/examples\/([^/?#]+)(?:\?.*)?$/;

export function isWorkspaceExampleUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  return WORKSPACE_EXAMPLE_URL_RE.test(url.trim());
}

export function resolveLinkHref(url?: string | null): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '#';
  if (trimmed.startsWith('/api/') || /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function extractExampleFilename(url?: string | null): string {
  if (!url) return 'example.txt';
  const match = url.trim().match(WORKSPACE_EXAMPLE_URL_RE);
  if (!match) return 'example.txt';
  try {
    return decodeURIComponent(match[2]);
  } catch {
    return match[2];
  }
}

export function extractExampleWorkspaceId(url?: string | null): string {
  if (!url) return '';
  const match = url.trim().match(WORKSPACE_EXAMPLE_URL_RE);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function detectLanguageFromFilename(filename: string): string {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  const map: Record<string, string> = {
    cpp: 'C++',
    cc: 'C++',
    cxx: 'C++',
    hpp: 'C++ Header',
    hh: 'C++ Header',
    h: 'C/C++ Header',
    c: 'C',
    py: 'Python',
    js: 'JavaScript',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    jsx: 'JSX',
    ts: 'TypeScript',
    tsx: 'TSX',
    java: 'Java',
    cs: 'C#',
    go: 'Go',
    rs: 'Rust',
    rb: 'Ruby',
    php: 'PHP',
    swift: 'Swift',
    kt: 'Kotlin',
    sql: 'SQL',
    html: 'HTML',
    htm: 'HTML',
    css: 'CSS',
    scss: 'SCSS',
    json: 'JSON',
    xml: 'XML',
    yaml: 'YAML',
    yml: 'YAML',
    toml: 'TOML',
    sh: 'Shell',
    bash: 'Bash',
    ps1: 'PowerShell',
    bat: 'Batch',
    md: 'Markdown',
    txt: 'Plain Text',
    cmake: 'CMake',
    makefile: 'Makefile',
  };
  return map[ext] || (ext ? ext.toUpperCase() : 'TEXT');
}

export function openExampleFilePreview(url: string, label?: string): void {
  if (typeof window === 'undefined' || !isWorkspaceExampleUrl(url)) return;
  window.dispatchEvent(
    new CustomEvent<OpenExampleFileEventDetail>(OPEN_EXAMPLE_FILE_EVENT, {
      detail: { url: url.trim(), label },
    })
  );
}
