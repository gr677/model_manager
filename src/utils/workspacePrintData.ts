/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DiagramDocument,
  DiagramPage,
  DiagramNode,
  DiagramEdge,
  DiagramType,
} from '../types/diagram';
import { Workspace } from '../services/workspaceService';
import { stripWordColorMarkup } from './coloredText';

export interface PrintablePageItem {
  key: string; // e.g. "root.json::page-1"
  pageId: string;
  pageTitle: string;
  diagramFilename: string;
  diagramName: string;
  diagramType: DiagramType;
  nodeCount: number;
  edgeCount: number;
  description: string;
  stickyNotesCount: number;
  aggregationsCount: number;
  page: DiagramPage;
}

export interface WorkspacePrintOptions {
  // Document Information
  documentTitle: string;
  subtitle: string;
  workspaceName: string;
  author: string;
  version: string;
  generatedDate: string;

  // Selected Pages
  selectedPageKeys: string[];

  // Included Sections
  includeCoverPage: boolean;
  includeTableOfContents: boolean;
  includeDiagramGraphic: boolean;
  includeNodeInventory: boolean;
  includeDescriptions: boolean;
  includeStickyNotes: boolean;
  includeAggregations: boolean;
  includePageHeaderFooter: boolean;

  // Layout & Color
  pageOrientation: 'landscape' | 'portrait';
  colorTheme: 'light' | 'theme';
}

/**
 * Gathers all printable pages from the workspace and currently active document.
 */
export function getWorkspacePrintablePages(
  workspace: Workspace | null | undefined,
  currentDocument?: DiagramDocument | null,
  currentFilename?: string
): PrintablePageItem[] {
  const result: PrintablePageItem[] = [];
  const seenKeys = new Set<string>();

  // 1. First add pages from current active document to preserve unsaved live changes
  if (currentDocument && currentDocument.pages) {
    const filename = currentFilename || 'root.json';
    const diagName = workspace?.diagrams[filename]?.name || 'Root Diagram';

    currentDocument.pages.forEach((p, idx) => {
      const key = `${filename}::${p.id || `page-${idx}`}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        result.push(buildPrintablePageItem(p, filename, diagName, key));
      }
    });
  }

  // 2. Add pages from all other diagram files in the workspace
  if (workspace && workspace.diagrams) {
    Object.values(workspace.diagrams).forEach(diag => {
      const filename = diag.filename;
      const diagName = diag.name || filename;
      const doc = diag.document;

      if (doc && doc.pages) {
        doc.pages.forEach((p, idx) => {
          const key = `${filename}::${p.id || `page-${idx}`}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            result.push(buildPrintablePageItem(p, filename, diagName, key));
          }
        });
      }
    });
  }

  return result;
}

function buildPrintablePageItem(
  page: DiagramPage,
  filename: string,
  diagramName: string,
  key: string
): PrintablePageItem {
  const nodes = page.nodes || [];
  const edges = page.edges || [];

  let stickyNotesCount = 0;
  let aggregationsCount = 0;

  nodes.forEach(n => {
    if (n.stickyNotes && n.stickyNotes.length > 0) {
      stickyNotesCount += n.stickyNotes.length;
    }
    const desc = n.documentation?.description || n.data?.notes || n.data?.description || '';
    if (desc && (desc.includes('@number') || desc.includes('@date') || desc.includes('@text'))) {
      aggregationsCount++;
    }
  });

  return {
    key,
    pageId: page.id,
    pageTitle: page.title || 'Untitled Page',
    diagramFilename: filename,
    diagramName,
    diagramType: page.diagramType || 'generic',
    nodeCount: nodes.length,
    edgeCount: edges.length,
    description: stripWordColorMarkup(page.description || '').trim(),
    stickyNotesCount,
    aggregationsCount,
    page,
  };
}

/**
 * Calculates bounding box of all nodes and edge waypoints for SVG auto-scaling.
 */
export function calculatePageBoundingBox(page: DiagramPage, padding = 40): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
} {
  const nodes = page.nodes || [];
  if (nodes.length === 0) {
    return { minX: 0, minY: 0, maxX: 800, maxY: 500, width: 800, height: 500 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  nodes.forEach(n => {
    const x = n.x ?? 0;
    const y = n.y ?? 0;
    const w = n.width ?? 140;
    const h = n.height ?? 80;

    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  });

  // Also include edge waypoints
  (page.edges || []).forEach(e => {
    if (Array.isArray(e.waypoints)) {
      e.waypoints.forEach(pt => {
        if (typeof pt.x === 'number' && typeof pt.y === 'number') {
          minX = Math.min(minX, pt.x);
          minY = Math.min(minY, pt.y);
          maxX = Math.max(maxX, pt.x);
          maxY = Math.max(maxY, pt.y);
        }
      });
    }
  });

  minX -= padding;
  minY -= padding;
  maxX += padding;
  maxY += padding;

  const width = Math.max(maxX - minX, 400);
  const height = Math.max(maxY - minY, 250);

  return { minX, minY, maxX, maxY, width, height };
}

/**
 * Formats a clean printable human date string.
 */
export function formatPrintDate(d: Date = new Date()): string {
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/**
 * Default options for a clean, professional workspace print.
 */
export function getDefaultPrintOptions(
  workspaceName = 'OmniMind Workspace',
  pageKeys: string[] = []
): WorkspacePrintOptions {
  return {
    documentTitle: `${workspaceName} Specification`,
    subtitle: 'System Architecture, Workflows & Model Catalog',
    workspaceName,
    author: 'Architecture Team',
    version: '1.0',
    generatedDate: formatPrintDate(),
    selectedPageKeys: pageKeys,
    includeCoverPage: true,
    includeTableOfContents: true,
    includeDiagramGraphic: true,
    includeNodeInventory: true,
    includeDescriptions: true,
    includeStickyNotes: true,
    includeAggregations: true,
    includePageHeaderFooter: true,
    pageOrientation: 'landscape',
    colorTheme: 'light',
  };
}
