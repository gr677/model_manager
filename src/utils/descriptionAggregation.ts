/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DiagramDocument,
  DiagramPage,
  DiagramNode,
  getNodeChildDiagrams,
  MaterializedAggregationEntry,
  MaterializedFieldSummary,
  WorkspaceSnapshotDiagramFile,
} from '../types/diagram';
import { Workspace } from '../services/workspaceService';
import { scriptEvaluationService } from '../services/scriptEvaluationService';
import { stripWordColorMarkup } from './coloredText';

export type AggregationDataType = 'text' | 'number' | 'date';

export interface AggregatedItem {
  id: string;
  type: AggregationDataType;
  name: string; // Normalized lowercase field name (e.g. "todo", "share", "due")
  displayName: string; // Preserved casing as authored
  value: string; // Raw text value
  numericValue?: number; // Parsed numeric value if type is 'number'
  dateValue?: Date; // Parsed Date object if type is 'date'
  formattedDate?: string;
  isScriptEvaluated?: boolean;
  scriptFormatted?: string;
  nodeId: string;
  nodeLabel: string;
  nodeType?: string;
  pageId: string;
  pageTitle: string;
  diagramFilename: string;
  diagramTitle: string;
  rawLine: string;
}

export interface AggregationGroup {
  name: string; // Normalized name
  displayName: string;
  type: AggregationDataType;
  items: AggregatedItem[];
  total?: number; // For number: sum of values
  avg?: number; // For number: average value
  min?: number;
  max?: number;
  earliestDate?: Date; // For date
  latestDate?: Date; // For date
}

// Regex matching: @type name: value on its own line
// e.g. @text todo: wash the car
// e.g. @number share: 345
// e.g. @date due: 2027-10-25
const AGGREGATION_LINE_REGEX = /^@(text|number|date)\s+([^:\r\n]+?)\s*:\s*(.+)$/i;

/**
 * Extracts all @type name: value occurrences from a text block
 */
export function parseAggregationLines(
  rawText: string,
  meta: {
    nodeId: string;
    nodeLabel: string;
    nodeType?: string;
    pageId: string;
    pageTitle: string;
    diagramFilename: string;
    diagramTitle: string;
  },
  workspaceId?: string,
  options?: { triggerScriptEval?: boolean }
): AggregatedItem[] {
  if (!rawText || typeof rawText !== 'string') return [];

  const items: AggregatedItem[] = [];
  const lines = rawText.split(/\r?\n/);
  const activeWsId = workspaceId || 'workspace1';
  const triggerScriptEval = options?.triggerScriptEval === true;

  lines.forEach((line, lineIndex) => {
    const trimmed = stripWordColorMarkup(line).trim();
    if (!trimmed.startsWith('@')) return;

    const match = trimmed.match(AGGREGATION_LINE_REGEX);
    if (!match) return;

    const type = match[1].toLowerCase() as AggregationDataType;
    const displayName = match[2].trim();
    const name = displayName.toLowerCase();
    const rawValue = match[3].trim();

    let numericValue: number | undefined = undefined;
    let dateValue: Date | undefined = undefined;
    let formattedDate: string | undefined = undefined;
    let isScriptEvaluated = false;
    let scriptFormatted: string | undefined = undefined;

    if (type === 'number') {
      if (scriptEvaluationService.isScriptExpression(rawValue)) {
        isScriptEvaluated = true;
        const evalNum = scriptEvaluationService.getEvaluatedNumber(activeWsId, rawValue, triggerScriptEval);
        if (evalNum !== null && typeof evalNum === 'number') {
          numericValue = evalNum;
          scriptFormatted = scriptEvaluationService.getFormattedResult(activeWsId, rawValue) || `£${evalNum.toFixed(2)}`;
        } else {
          numericValue = 0;
        }
      } else {
        const cleaned = rawValue.replace(/[^0-9.-]/g, '');
        const parsedNum = parseFloat(cleaned);
        numericValue = !isNaN(parsedNum) ? parsedNum : 0;
      }
    } else if (type === 'date') {
      const parsed = new Date(rawValue);
      if (!isNaN(parsed.getTime())) {
        dateValue = parsed;
        formattedDate = parsed.toISOString().split('T')[0];
      } else {
        // Fallback for YYYY-MM-DD or standard formats
        const matchIso = rawValue.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
        if (matchIso) {
          const yr = parseInt(matchIso[1], 10);
          const mo = parseInt(matchIso[2], 10) - 1;
          const da = parseInt(matchIso[3], 10);
          dateValue = new Date(yr, mo, da);
          formattedDate = `${yr}-${String(mo + 1).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
        } else {
          dateValue = new Date(0);
          formattedDate = rawValue;
        }
      }
    }

    items.push({
      id: `${meta.diagramFilename}::${meta.pageId}::${meta.nodeId}-${name}-${lineIndex}`,
      type,
      name,
      displayName,
      value: rawValue,
      numericValue,
      dateValue,
      formattedDate,
      isScriptEvaluated,
      scriptFormatted,
      nodeId: meta.nodeId,
      nodeLabel: meta.nodeLabel || 'Untitled Node',
      nodeType: meta.nodeType,
      pageId: meta.pageId,
      pageTitle: meta.pageTitle || 'Main Page',
      diagramFilename: meta.diagramFilename,
      diagramTitle: meta.diagramTitle,
      rawLine: trimmed,
    });
  });

  return items;
}

function findWorkspaceDiagramEntry(
  workspace: Workspace | null | undefined,
  rawFilename?: string | null
): { filename: string; doc: DiagramDocument; title: string } | null {
  if (!workspace?.diagrams || !rawFilename || typeof rawFilename !== 'string') return null;
  const trimmed = rawFilename.trim();
  if (!trimmed) return null;

  const withJson = trimmed.toLowerCase().endsWith('.json') ? trimmed : `${trimmed}.json`;
  const normalized = withJson.toLowerCase().replace(/[^a-z0-9._-]/g, '_');

  const direct =
    workspace.diagrams[trimmed] ||
    workspace.diagrams[withJson] ||
    workspace.diagrams[normalized];

  if (direct?.document && Array.isArray(direct.document.pages)) {
    return {
      filename: direct.filename || withJson,
      doc: direct.document,
      title: direct.name || direct.document.name || direct.filename || withJson,
    };
  }

  const targetLower = withJson.toLowerCase();
  const targetNormLower = normalized.toLowerCase();
  for (const [key, entry] of Object.entries(workspace.diagrams)) {
    const keyLower = key.toLowerCase();
    if (
      (keyLower === targetLower || keyLower === targetNormLower) &&
      entry?.document &&
      Array.isArray(entry.document.pages)
    ) {
      return {
        filename: entry.filename || key,
        doc: entry.document,
        title: entry.name || entry.document.name || key,
      };
    }
  }

  return null;
}

/**
 * Searches the current page as the root of a tree and recursively chases all children,
 * grandchildren, and deeper descendants (both intra-document `parentId` / `drilldownPageId`
 * sub-pages and cross-file `childDiagrams` `.json` files) to aggregate `@type name: value` tags.
 */
export function collectAggregationsFromPageAndChildren(
  currentPage: DiagramPage,
  activeDocument: DiagramDocument,
  workspace?: Workspace | null,
  options?: { triggerScriptEval?: boolean }
): {
  groups: AggregationGroup[];
  totalSearchedPages: number;
  totalItemsFound: number;
} {
  const allItems: AggregatedItem[] = [];
  const visitedPageKeys = new Set<string>();
  const visitedNodeKeys = new Set<string>();
  const visitedDiagramFilenames = new Set<string>();

  const normalizeDiagramKey = (fn: string): string => {
    const lower = (fn || 'root.json').trim().toLowerCase();
    return lower.endsWith('.json') ? lower : `${lower}.json`;
  };

  // Queue of pages to process: { page, diagramFilename, diagramTitle, doc }
  const queue: Array<{
    page: DiagramPage;
    diagramFilename: string;
    diagramTitle: string;
    doc: DiagramDocument;
  }> = [];

  const currentDocTitle = activeDocument.name || 'Current Diagram';
  const currentFilename = workspace?.activeDiagramFilename || 'root.json';

  // Seed with current page as the root of the tree; prevent circular jumps back into unrelated sibling pages of current file
  visitedDiagramFilenames.add(normalizeDiagramKey(currentFilename));
  queue.push({
    page: currentPage,
    diagramFilename: currentFilename,
    diagramTitle: currentDocTitle,
    doc: activeDocument,
  });

  const enqueuePage = (
    page: DiagramPage,
    diagramFilename: string,
    diagramTitle: string,
    doc: DiagramDocument
  ) => {
    const pageKey = `${diagramFilename.toLowerCase()}::${page.id}`;
    if (!visitedPageKeys.has(pageKey)) {
      queue.push({ page, diagramFilename, diagramTitle, doc });
    }
  };

  while (queue.length > 0) {
    const { page, diagramFilename, diagramTitle, doc } = queue.shift()!;
    const pageKey = `${diagramFilename.toLowerCase()}::${page.id}`;
    if (visitedPageKeys.has(pageKey)) continue;
    visitedPageKeys.add(pageKey);

    // 1. Traverse intra-document child pages whose parentId points to this page
    if (Array.isArray(doc.pages)) {
      for (const candidatePage of doc.pages) {
        if (candidatePage.parentId && candidatePage.parentId === page.id) {
          enqueuePage(candidatePage, diagramFilename, diagramTitle, doc);
        }
      }
    }

    // 2. Scan all nodes in this page
    const nodes = page.nodes || [];
    for (const node of nodes) {
      const nodeVisitKey = `${pageKey}::${node.id}`;
      if (visitedNodeKeys.has(nodeVisitKey)) continue;
      visitedNodeKeys.add(nodeVisitKey);

      // 2a. Gather all description & notes text on this node
      // Treat documentation.description as authoritative once defined so stale legacy data.description never double-counts an edited node.
      const descTexts: string[] = [];
      const hasDocDescription = typeof node.documentation?.description === 'string';
      if (node.documentation?.description) {
        descTexts.push(node.documentation.description);
      } else if (!hasDocDescription && node.data?.description) {
        descTexts.push(node.data.description);
      }
      if (node.data?.notes && node.data.notes !== node.documentation?.description) {
        descTexts.push(node.data.notes);
      }
      if (node.stickyNotes && Array.isArray(node.stickyNotes)) {
        node.stickyNotes.forEach(sn => {
          if (sn.text) descTexts.push(sn.text);
        });
      }

      const combinedText = descTexts.join('\n');
      if (combinedText.includes('@')) {
        const parsed = parseAggregationLines(
          combinedText,
          {
            nodeId: node.id,
            nodeLabel: node.label,
            nodeType: node.type,
            pageId: page.id,
            pageTitle: page.title || 'Page',
            diagramFilename,
            diagramTitle,
          },
          workspace?.id,
          { triggerScriptEval: options?.triggerScriptEval }
        );
        allItems.push(...parsed);
      }

      // 2b. Traverse child pages linked via drilldownPageId in the same document
      if (node.drilldownPageId && Array.isArray(doc.pages)) {
        const linkedPage = doc.pages.find(p => p.id === node.drilldownPageId);
        if (linkedPage) {
          enqueuePage(linkedPage, diagramFilename, diagramTitle, doc);
        }
      }

      // 2c. Traverse linked child diagrams in the workspace (and chase their children/grandchildren)
      const childRefs = getNodeChildDiagrams(node);
      const candidateFilenames: string[] = childRefs.map(c => c.filename).filter(Boolean);
      if (typeof node.data?.legacyTargetPage === 'string' && node.data.legacyTargetPage.trim()) {
        candidateFilenames.push(node.data.legacyTargetPage.trim());
      }

      for (const rawChildFilename of candidateFilenames) {
        const resolved = findWorkspaceDiagramEntry(workspace, rawChildFilename);
        if (!resolved) continue;

        const lowerResolved = normalizeDiagramKey(resolved.filename);
        if (visitedDiagramFilenames.has(lowerResolved)) continue;
        visitedDiagramFilenames.add(lowerResolved);

        const childDoc = resolved.doc;
        if (childDoc && Array.isArray(childDoc.pages) && childDoc.pages.length > 0) {
          // Order entry/active page first, followed by remaining pages in the child diagram
          const orderedPages = [...childDoc.pages].sort((a, b) => {
            if (a.id === childDoc.activePageId) return -1;
            if (b.id === childDoc.activePageId) return 1;
            return 0;
          });
          for (const childPage of orderedPages) {
            enqueuePage(childPage, resolved.filename, resolved.title, childDoc);
          }
        }
      }
    }
  }

  // Group items by name (case-insensitive)
  const groupMap = new Map<string, AggregationGroup>();

  for (const item of allItems) {
    let group = groupMap.get(item.name);
    if (!group) {
      group = {
        name: item.name,
        displayName: item.displayName,
        type: item.type,
        items: [],
      };
      groupMap.set(item.name, group);
    }
    group.items.push(item);
  }

  // Post-process each group
  const groups: AggregationGroup[] = Array.from(groupMap.values()).map(group => {
    // If date type: sort by date ascending (date asc)
    if (group.type === 'date') {
      group.items.sort((a, b) => {
        const timeA = a.dateValue ? a.dateValue.getTime() : 0;
        const timeB = b.dateValue ? b.dateValue.getTime() : 0;
        return timeA - timeB;
      });
      if (group.items.length > 0) {
        group.earliestDate = group.items[0].dateValue;
        group.latestDate = group.items[group.items.length - 1].dateValue;
      }
    } else if (group.type === 'number') {
      const numbers = group.items.map(it => it.numericValue ?? 0);
      const total = numbers.reduce((acc, curr) => acc + curr, 0);
      group.total = total;
      group.avg = numbers.length > 0 ? total / numbers.length : 0;
      group.min = numbers.length > 0 ? Math.min(...numbers) : 0;
      group.max = numbers.length > 0 ? Math.max(...numbers) : 0;
    }
    return group;
  });

  // Sort groups: numbers first, then dates, then text, then alphabetical
  groups.sort((a, b) => {
    const typeOrder = { number: 0, date: 1, text: 2 };
    if (typeOrder[a.type] !== typeOrder[b.type]) {
      return typeOrder[a.type] - typeOrder[b.type];
    }
    return a.displayName.localeCompare(b.displayName);
  });

  // Trigger batch evaluation only when explicitly requested on demand
  if (options?.triggerScriptEval) {
    const scriptExprs = allItems
      .filter(it => it.isScriptEvaluated && it.value)
      .map(it => it.value);
    if (scriptExprs.length > 0) {
      scriptEvaluationService.evaluateBatch(workspace?.id || 'workspace1', scriptExprs).catch(() => {});
    }
  }

  return {
    groups,
    totalSearchedPages: visitedPageKeys.size,
    totalItemsFound: allItems.length,
  };
}

function getNodeAggregationText(node: DiagramNode): string {
  const descTexts: string[] = [];
  const hasDocDescription = typeof node.documentation?.description === 'string';
  if (node.documentation?.description) {
    descTexts.push(node.documentation.description);
  } else if (!hasDocDescription && node.data?.description) {
    descTexts.push(node.data.description);
  }
  if (node.data?.notes && node.data.notes !== node.documentation?.description) {
    descTexts.push(node.data.notes);
  }
  if (node.stickyNotes && Array.isArray(node.stickyNotes)) {
    node.stickyNotes.forEach(sn => {
      if (sn.text) descTexts.push(sn.text);
    });
  }
  return descTexts.join('\n');
}

/**
 * Scans EVERY diagram file and EVERY page in the workspace to collect all @type name: value items
 * with stable cross-snapshot matching keys (`diagramFilename::pageId::nodeId::fieldName::occurrenceIdx`).
 */
export function collectAllWorkspaceAggregationItems(
  diagramsMap: Record<string, WorkspaceSnapshotDiagramFile>,
  workspaceId?: string
): Array<AggregatedItem & { itemKey: string }> {
  const results: Array<AggregatedItem & { itemKey: string }> = [];
  const wsId = workspaceId || 'workspace1';

  const entries = Object.values(diagramsMap || {}).sort((a, b) =>
    (a.filename || '').localeCompare(b.filename || '')
  );

  for (const diagEntry of entries) {
    const doc = diagEntry?.document;
    if (!doc || !Array.isArray(doc.pages)) continue;
    const diagramFilename = diagEntry.filename;
    const diagramTitle = diagEntry.name || doc.name || diagramFilename.replace(/\.json$/i, '');

    for (const page of doc.pages) {
      const nodes = page.nodes || [];
      for (const node of nodes) {
        const combinedText = getNodeAggregationText(node);
        if (!combinedText || !combinedText.includes('@')) continue;

        const parsed = parseAggregationLines(
          combinedText,
          {
            nodeId: node.id,
            nodeLabel: node.label,
            nodeType: node.type,
            pageId: page.id,
            pageTitle: page.title || 'Page',
            diagramFilename,
            diagramTitle,
          },
          wsId,
          { triggerScriptEval: false }
        );

        const perFieldCounts = new Map<string, number>();
        for (const item of parsed) {
          const occIdx = perFieldCounts.get(item.name) ?? 0;
          perFieldCounts.set(item.name, occIdx + 1);
          const itemKey = `${diagramFilename}::${page.id}::${node.id}::${item.name}::${occIdx}`;
          results.push({ ...item, itemKey });
        }
      }
    }
  }

  return results;
}

export function normalizeAggregationDiagramKey(fn?: string | null): string {
  const lower = (fn || 'root.json').trim().toLowerCase();
  return lower.endsWith('.json') ? lower : `${lower}.json`;
}

export function buildHierarchyPageKey(diagramFilename: string, pageId: string): string {
  return `${normalizeAggregationDiagramKey(diagramFilename)}::${pageId}`;
}

export interface HierarchyScopeResult {
  pageKeys: Set<string>;
  diagramKeys: Set<string>;
}

function findSnapshotDiagramEntry(
  diagramsMap: Record<string, WorkspaceSnapshotDiagramFile> | null | undefined,
  rawFilename?: string | null
): { filename: string; doc: DiagramDocument } | null {
  if (!diagramsMap || !rawFilename || typeof rawFilename !== 'string') return null;
  const trimmed = rawFilename.trim();
  if (!trimmed) return null;

  const withJson = trimmed.toLowerCase().endsWith('.json') ? trimmed : `${trimmed}.json`;
  const normalized = withJson.toLowerCase().replace(/[^a-z0-9._-]/g, '_');

  const direct =
    diagramsMap[trimmed] ||
    diagramsMap[withJson] ||
    diagramsMap[normalized];

  if (direct?.document && Array.isArray(direct.document.pages)) {
    return {
      filename: direct.filename || withJson,
      doc: direct.document,
    };
  }

  const targetLower = withJson.toLowerCase();
  const targetNormLower = normalized.toLowerCase();
  for (const [key, entry] of Object.entries(diagramsMap)) {
    const keyLower = key.toLowerCase();
    const entryFnLower = (entry?.filename || '').toLowerCase();
    if (
      (keyLower === targetLower ||
        keyLower === targetNormLower ||
        entryFnLower === targetLower ||
        entryFnLower === targetNormLower) &&
      entry?.document &&
      Array.isArray(entry.document.pages)
    ) {
      return {
        filename: entry.filename || key,
        doc: entry.document,
      };
    }
  }

  return null;
}

/**
 * Walks the diagram hierarchy starting from (startDiagramFilename, startPageId)
 * using the exact same rules as `collectAggregationsFromPageAndChildren`
 * (intra-document parentId / drilldownPageId sub-pages and cross-file childDiagrams / legacyTargetPage).
 */
export function collectHierarchyScopeFromRoot(
  startDiagramFilename: string,
  startPageId: string | undefined,
  diagramsMap: Record<string, WorkspaceSnapshotDiagramFile>,
  fallbackStartDoc?: DiagramDocument | null
): HierarchyScopeResult {
  const pageKeys = new Set<string>();
  const diagramKeys = new Set<string>();

  const startEntry = findSnapshotDiagramEntry(diagramsMap, startDiagramFilename);
  const rootFilename = startEntry?.filename || startDiagramFilename || 'root.json';
  const rootDoc = fallbackStartDoc?.pages?.length
    ? fallbackStartDoc
    : startEntry?.doc || null;

  if (!rootDoc || !Array.isArray(rootDoc.pages) || rootDoc.pages.length === 0) {
    return { pageKeys, diagramKeys };
  }

  const startPage =
    (startPageId ? rootDoc.pages.find(p => p.id === startPageId) : undefined) ||
    (rootDoc.activePageId ? rootDoc.pages.find(p => p.id === rootDoc.activePageId) : undefined) ||
    rootDoc.pages[0];

  if (!startPage) {
    return { pageKeys, diagramKeys };
  }

  const visitedNodeKeys = new Set<string>();
  const queue: Array<{
    page: DiagramPage;
    diagramFilename: string;
    doc: DiagramDocument;
  }> = [];

  diagramKeys.add(normalizeAggregationDiagramKey(rootFilename));
  queue.push({ page: startPage, diagramFilename: rootFilename, doc: rootDoc });

  const enqueuePage = (page: DiagramPage, diagramFilename: string, doc: DiagramDocument) => {
    const pk = buildHierarchyPageKey(diagramFilename, page.id);
    if (!pageKeys.has(pk)) {
      queue.push({ page, diagramFilename, doc });
    }
  };

  while (queue.length > 0) {
    const { page, diagramFilename, doc } = queue.shift()!;
    const pk = buildHierarchyPageKey(diagramFilename, page.id);
    if (pageKeys.has(pk)) continue;
    pageKeys.add(pk);

    // 1. Traverse intra-document child pages whose parentId points to this page
    if (Array.isArray(doc.pages)) {
      for (const candidatePage of doc.pages) {
        if (candidatePage.parentId && candidatePage.parentId === page.id) {
          enqueuePage(candidatePage, diagramFilename, doc);
        }
      }
    }

    // 2. Scan all nodes in this page for drilldown pages and child diagram links
    const nodes = page.nodes || [];
    for (const node of nodes) {
      const nodeVisitKey = `${pk}::${node.id}`;
      if (visitedNodeKeys.has(nodeVisitKey)) continue;
      visitedNodeKeys.add(nodeVisitKey);

      if (node.drilldownPageId && Array.isArray(doc.pages)) {
        const linkedPage = doc.pages.find(p => p.id === node.drilldownPageId);
        if (linkedPage) {
          enqueuePage(linkedPage, diagramFilename, doc);
        }
      }

      const childRefs = getNodeChildDiagrams(node);
      const candidateFilenames: string[] = childRefs.map(c => c.filename).filter(Boolean);
      if (typeof node.data?.legacyTargetPage === 'string' && node.data.legacyTargetPage.trim()) {
        candidateFilenames.push(node.data.legacyTargetPage.trim());
      }

      for (const rawChildFilename of candidateFilenames) {
        const resolved = findSnapshotDiagramEntry(diagramsMap, rawChildFilename);
        if (!resolved) continue;

        const normChildKey = normalizeAggregationDiagramKey(resolved.filename);
        if (diagramKeys.has(normChildKey)) continue;
        diagramKeys.add(normChildKey);

        const childDoc = resolved.doc;
        if (childDoc && Array.isArray(childDoc.pages) && childDoc.pages.length > 0) {
          const orderedPages = [...childDoc.pages].sort((a, b) => {
            if (a.id === childDoc.activePageId) return -1;
            if (b.id === childDoc.activePageId) return 1;
            return 0;
          });
          for (const childPage of orderedPages) {
            enqueuePage(childPage, resolved.filename, childDoc);
          }
        }
      }
    }
  }

  return { pageKeys, diagramKeys };
}

export function isEntryInHierarchyScope(
  entry: { diagramFilename: string; pageId: string },
  scope: HierarchyScopeResult
): boolean {
  return scope.pageKeys.has(buildHierarchyPageKey(entry.diagramFilename, entry.pageId));
}

/**
 * Force-evaluates all script expressions across the entire workspace and returns
 * materialized entries capturing BOTH evaluated values and function name + parameters.
 */
export async function materializeWorkspaceSnapshotData(
  workspaceId: string,
  diagramsMap: Record<string, WorkspaceSnapshotDiagramFile>
): Promise<{
  evaluatedAt: string;
  entries: MaterializedAggregationEntry[];
  fieldSummaries: MaterializedFieldSummary[];
  evaluatedScriptCount: number;
  failedScriptCount: number;
  numericTotalGbp: number;
}> {
  const wsId = workspaceId || 'workspace1';
  const collected = collectAllWorkspaceAggregationItems(diagramsMap, wsId);

  const uniqueScriptExprs = Array.from(
    new Set(
      collected
        .filter(item => item.type === 'number' && scriptEvaluationService.isScriptExpression(item.value))
        .map(item => item.value.trim())
    )
  );

  const freshResults = await scriptEvaluationService.evaluateExpressionsFresh(wsId, uniqueScriptExprs);

  let evaluatedScriptCount = 0;
  let failedScriptCount = 0;
  let numericTotalGbp = 0;

  const entries: MaterializedAggregationEntry[] = collected.map(item => {
    const parsedCall = scriptEvaluationService.parseScriptCall(item.value);

    if (item.type === 'number') {
      if (parsedCall.isScript) {
        const exprRes = freshResults[item.value.trim()];
        if (exprRes?.success && typeof exprRes.result === 'number' && !Number.isNaN(exprRes.result)) {
          evaluatedScriptCount++;
          numericTotalGbp += exprRes.result;
          return {
            itemKey: item.itemKey,
            diagramFilename: item.diagramFilename,
            diagramTitle: item.diagramTitle,
            pageId: item.pageId,
            pageTitle: item.pageTitle,
            nodeId: item.nodeId,
            nodeLabel: item.nodeLabel,
            fieldName: item.name,
            displayName: item.displayName,
            type: 'number',
            rawLine: item.rawLine,
            rawValue: item.value,
            isScriptEvaluated: true,
            functionName: parsedCall.functionName,
            parameters: parsedCall.parameters,
            parametersRaw: parsedCall.parametersRaw,
            numericValue: exprRes.result,
            formattedValue: exprRes.formatted,
            evaluationStatus: 'ok',
          };
        } else {
          failedScriptCount++;
          return {
            itemKey: item.itemKey,
            diagramFilename: item.diagramFilename,
            diagramTitle: item.diagramTitle,
            pageId: item.pageId,
            pageTitle: item.pageTitle,
            nodeId: item.nodeId,
            nodeLabel: item.nodeLabel,
            fieldName: item.name,
            displayName: item.displayName,
            type: 'number',
            rawLine: item.rawLine,
            rawValue: item.value,
            isScriptEvaluated: true,
            functionName: parsedCall.functionName,
            parameters: parsedCall.parameters,
            parametersRaw: parsedCall.parametersRaw,
            numericValue: undefined,
            formattedValue: undefined,
            evaluationStatus: 'error',
            evaluationError: exprRes?.error || 'Evaluation failed',
          };
        }
      }

      const numVal = typeof item.numericValue === 'number' && !Number.isNaN(item.numericValue) ? item.numericValue : 0;
      numericTotalGbp += numVal;
      return {
        itemKey: item.itemKey,
        diagramFilename: item.diagramFilename,
        diagramTitle: item.diagramTitle,
        pageId: item.pageId,
        pageTitle: item.pageTitle,
        nodeId: item.nodeId,
        nodeLabel: item.nodeLabel,
        fieldName: item.name,
        displayName: item.displayName,
        type: 'number',
        rawLine: item.rawLine,
        rawValue: item.value,
        isScriptEvaluated: false,
        numericValue: numVal,
        formattedValue: `£${numVal.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        evaluationStatus: 'literal',
      };
    }

    if (item.type === 'date') {
      return {
        itemKey: item.itemKey,
        diagramFilename: item.diagramFilename,
        diagramTitle: item.diagramTitle,
        pageId: item.pageId,
        pageTitle: item.pageTitle,
        nodeId: item.nodeId,
        nodeLabel: item.nodeLabel,
        fieldName: item.name,
        displayName: item.displayName,
        type: 'date',
        rawLine: item.rawLine,
        rawValue: item.value,
        isScriptEvaluated: false,
        dateValueIso: item.dateValue ? item.dateValue.toISOString() : undefined,
        formattedValue: item.formattedDate || item.value,
        evaluationStatus: 'literal',
      };
    }

    return {
      itemKey: item.itemKey,
      diagramFilename: item.diagramFilename,
      diagramTitle: item.diagramTitle,
      pageId: item.pageId,
      pageTitle: item.pageTitle,
      nodeId: item.nodeId,
      nodeLabel: item.nodeLabel,
      fieldName: item.name,
      displayName: item.displayName,
      type: 'text',
      rawLine: item.rawLine,
      rawValue: item.value,
      isScriptEvaluated: false,
      textValue: item.value,
      formattedValue: item.value,
      evaluationStatus: 'literal',
    };
  });

  // Compute field summaries
  const summaryMap = new Map<string, MaterializedFieldSummary & { nums: number[] }>();
  for (const entry of entries) {
    let summary = summaryMap.get(entry.fieldName);
    if (!summary) {
      summary = {
        fieldName: entry.fieldName,
        displayName: entry.displayName,
        type: entry.type,
        count: 0,
        nums: [],
      };
      summaryMap.set(entry.fieldName, summary);
    }
    summary.count++;
    if (entry.type === 'number' && typeof entry.numericValue === 'number') {
      summary.nums.push(entry.numericValue);
    }
  }

  const fieldSummaries: MaterializedFieldSummary[] = Array.from(summaryMap.values()).map(s => {
    if (s.type === 'number' && s.nums.length > 0) {
      const total = s.nums.reduce((a, b) => a + b, 0);
      return {
        fieldName: s.fieldName,
        displayName: s.displayName,
        type: s.type,
        count: s.count,
        total: Math.round(total * 100) / 100,
        avg: Math.round((total / s.nums.length) * 100) / 100,
        min: Math.min(...s.nums),
        max: Math.max(...s.nums),
      };
    }
    return {
      fieldName: s.fieldName,
      displayName: s.displayName,
      type: s.type,
      count: s.count,
    };
  });

  return {
    evaluatedAt: new Date().toISOString(),
    entries,
    fieldSummaries,
    evaluatedScriptCount,
    failedScriptCount,
    numericTotalGbp: Math.round(numericTotalGbp * 100) / 100,
  };
}

/**
 * Replaces @number script expression lines with frozen numeric values from materialized entries
 * while keeping a non-tag provenance note showing the original formula.
 */
export function applyFrozenValuesToDiagrams(
  diagramsMap: Record<string, WorkspaceSnapshotDiagramFile>,
  entries: MaterializedAggregationEntry[]
): Record<string, WorkspaceSnapshotDiagramFile> {
  const cloned: Record<string, WorkspaceSnapshotDiagramFile> = JSON.parse(JSON.stringify(diagramsMap));
  if (!entries || entries.length === 0) return cloned;

  const entryByNodeAndExpr = new Map<string, MaterializedAggregationEntry>();
  for (const e of entries) {
    if (e.type === 'number' && e.isScriptEvaluated && e.evaluationStatus === 'ok' && typeof e.numericValue === 'number') {
      entryByNodeAndExpr.set(`${e.diagramFilename}::${e.pageId}::${e.nodeId}::${e.fieldName}::${e.rawValue}`, e);
    }
  }

  const freezeText = (text: string, diagramFilename: string, pageId: string, nodeId: string): string => {
    if (!text || !text.includes('@')) return text;
    const lines = text.split(/\r?\n/);
    const outLines: string[] = [];
    for (const line of lines) {
      const stripped = stripWordColorMarkup(line).trim();
      const match = stripped.match(AGGREGATION_LINE_REGEX);
      if (match && match[1].toLowerCase() === 'number') {
        const displayName = match[2].trim();
        const fieldName = displayName.toLowerCase();
        const rawVal = match[3].trim();
        const found = entryByNodeAndExpr.get(`${diagramFilename}::${pageId}::${nodeId}::${fieldName}::${rawVal}`);
        if (found && typeof found.numericValue === 'number') {
          outLines.push(`@number ${displayName}: ${found.numericValue}`);
          outLines.push(`Frozen formula: ${rawVal} (${found.formattedValue || found.numericValue})`);
          continue;
        }
      }
      outLines.push(line);
    }
    return outLines.join('\n');
  };

  for (const diag of Object.values(cloned)) {
    if (!diag?.document?.pages) continue;
    for (const page of diag.document.pages) {
      for (const node of page.nodes || []) {
        if (typeof node.documentation?.description === 'string') {
          node.documentation.description = freezeText(node.documentation.description, diag.filename, page.id, node.id);
        }
        if (typeof node.data?.description === 'string') {
          node.data.description = freezeText(node.data.description, diag.filename, page.id, node.id);
        }
        if (typeof node.data?.notes === 'string') {
          node.data.notes = freezeText(node.data.notes, diag.filename, page.id, node.id);
        }
        if (Array.isArray(node.stickyNotes)) {
          node.stickyNotes.forEach(sn => {
            if (typeof sn.text === 'string') {
              sn.text = freezeText(sn.text, diag.filename, page.id, node.id);
            }
          });
        }
      }
    }
  }

  return cloned;
}

