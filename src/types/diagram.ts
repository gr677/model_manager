/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type DiagramType =
  | 'erd'
  | 'bpmn'
  | 'swimlane'
  | 'uml'
  | 'uml-sequence'
  | 'uml-usecase'
  | 'uml-state'
  | 'dfd'
  | 'yourdon'
  | 'idef0'
  | 'sipoc'
  | 'flowchart'
  | 'ceqa'
  | 'gantt'
  | 'gantt-monday'
  | 'pert'
  | 'c4'
  | 'mindmap'
  | 'vsm'
  | 'fishbone'
  | 'generic';

export type UserRole = 'admin' | 'editor' | 'reviewer' | 'viewer';

export interface Collaborator {
  id: string;
  name: string;
  role: UserRole;
  color: string;
  avatar: string;
  activePageId: string;
  cursorPosition?: { x: number; y: number };
  lastAction?: string;
  selectedNodeId?: string;
}

export interface StickyNote {
  id: string;
  text: string;
  color: 'yellow' | 'pink' | 'green' | 'blue' | 'purple';
  author: string;
  updatedAt: string;
}

export interface Comment {
  id: string;
  author: string;
  authorColor: string;
  text: string;
  createdAt: string;
  resolved?: boolean;
}

export interface NodeDocumentation {
  description: string;
  tags: string[];
  apiEndpoint?: string;
  owner?: string;
  status: 'draft' | 'in-review' | 'approved' | 'deprecated';
  customFields?: Record<string, string>;
  externalDocUrl?: string;
  lastEditedBy?: string;
  lastEditedAt?: string;
}

export interface ChildDiagramRef {
  id: string;
  filename: string;
  title: string;
  diagramType: DiagramType;
  createdAt?: string;
}

export function getNodeChildDiagrams(node: DiagramNode | null | undefined): ChildDiagramRef[] {
  if (!node) return [];
  const list: ChildDiagramRef[] = [];
  if (Array.isArray(node.childDiagrams)) {
    list.push(...node.childDiagrams);
  }
  if (node.childDiagramFilename && !list.some(c => c.filename === node.childDiagramFilename)) {
    list.unshift({
      id: `legacy-${node.childDiagramFilename}`,
      filename: node.childDiagramFilename,
      title: node.childDiagramTitle || node.childDiagramFilename.replace('.json', ''),
      diagramType: node.childDiagramType || 'generic',
    });
  }
  return list;
}

export interface DiagramNode {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string; // For nested grouping inside other nodes
  isGroup?: boolean;
  collapsed?: boolean;
  drilldownPageId?: string; // Linked sub-process / page for drill-down navigation
  childDiagrams?: ChildDiagramRef[]; // Multi-child diagrams (one node can have many children)
  childDiagramFilename?: string; // Legacy single-child fallback
  childDiagramTitle?: string;
  childDiagramType?: DiagramType;
  style: {
    fill?: string;
    stroke?: string;
    strokeWidth?: number;
    strokeDasharray?: string;
    textColor?: string;
    fontSize?: number;
    fontFamily?: string;
    fontStyle?: string;
    fontWeight?: string | number;
    rounded?: number;
    opacity?: number;
    gradient?: boolean; // When true, background fill gradually darkens towards bottom
  };
  data: Record<string, any>; // Diagram-specific data (ERD fields, BPMN tasks, PERT numbers, etc.)
  documentation?: NodeDocumentation;
  links?: NodeUrlLink[]; // External URLs with labels (Change 4)
  images?: NodeImageAttachment[]; // Attached images stored in <workspace>/images/ (Change 2)
  stickyNotes?: StickyNote[];
  comments?: Comment[];
}

export interface NodeImageAttachment {
  id: string;
  filename: string; // Stored in <workspace>/images/<filename>
  title?: string;
  originalName?: string;
  url: string; // Access endpoint e.g. /api/workspaces/:wsId/images/:filename or base64 fallback
  size?: number;
  mimeType?: string;
  uploadedAt: string;
  caption?: string;
  thumbnailUrl?: string;
}

export interface NodeUrlLink {
  id: string;
  label: string;
  url: string;
}

export type NodeAnchor =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'right-top'
  | 'right'
  | 'right-bottom'
  | 'bottom-right'
  | 'bottom'
  | 'bottom-left'
  | 'left-bottom'
  | 'left'
  | 'left-top'
  | string;

export interface SequenceActivationBar {
  id: string;
  startY: number;
  endY: number;
  fill?: string;
  stroke?: string;
}

export type EdgeMarkerType =
  | 'none'
  | 'arrow'
  | 'open-arrow'
  | 'async-arrow'
  | 'crow-foot'
  | 'crow-foot-one' // Exactly one (1)
  | 'crow-foot-many' // Many (*)
  | 'crow-zero-many' // Zero through many (0..*)
  | 'crow-one-many' // One through many (1..*)
  | 'crow-one-only' // One and only one (1..1)
  | 'crow-zero-one' // Zero or one (0..1)
  | 'diamond'
  | 'diamond-filled'
  | 'circle'
  | 'icom-arrow';

export interface ErdForeignKeyMetadata {
  constraintName?: string;
  childNodeId?: string;
  parentNodeId?: string;
  childColumns: string[];
  parentColumns: string[];
  onDelete?: string;
  onUpdate?: string;
}

export interface DiagramEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  sourceAnchor: NodeAnchor;
  targetAnchor: NodeAnchor;
  label?: string;
  type: 'straight' | 'orthogonal' | 'curved';
  lineStyle: 'solid' | 'dashed' | 'dotted';
  markerStart: EdgeMarkerType;
  markerEnd: EdgeMarkerType;
  cardinality?: {
    source?: string;
    target?: string;
  };
  color?: string;
  strokeWidth?: number;
  midOffset?: number; // Custom position for movable orthogonal line segments
  waypoints?: { x: number; y: number }[]; // Custom intermediate corner vertices for multi-corner routing
  erdForeignKey?: ErdForeignKeyMetadata; // Structured FK column mapping & referential actions
}

export interface DiagramPage {
  id: string;
  title: string;
  diagramType: DiagramType;
  parentId?: string; // For breadcrumb page hierarchy
  description?: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  viewport: {
    x: number;
    y: number;
    zoom: number;
  };
}

export interface DiagramVersion {
  id: string;
  versionNumber: number;
  name: string;
  description: string;
  createdAt: string;
  createdBy: string;
  changesSummary: string;
  snapshot: {
    pages: DiagramPage[];
    activePageId: string;
  };
}

export type AppTheme =
  | 'dark'
  | 'light'
  | 'cyberpunk'
  | 'parchment'
  | 'nord'
  | 'monochrome'
  | 'pastel-mint'
  | 'pastel-rose'
  | 'pastel-lavender'
  | 'pastel-peach'
  | 'pastel-sky';

export type GridStyle = 'dots' | 'lines' | 'crosshairs' | 'none';

export interface StudioSettings {
  theme: AppTheme;
  gridStyle: GridStyle;
  gridSize: number;
  snapToGrid: boolean;
  showHoverTooltips: boolean;
  showCollaborators: boolean;
  autoSaveInterval: 'instant' | '30s' | 'manual';
  defaultConnectorType: 'orthogonal' | 'curved' | 'straight';
  rootDir?: string;
}

export interface DiagramDocument {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  activePageId: string;
  pages: DiagramPage[];
  versions: DiagramVersion[];
  settings: {
    gridSnap: boolean;
    showGrid: boolean;
    theme: AppTheme;
    showMinimap: boolean;
  };
}

export interface SyncQueueItem {
  id: string;
  timestamp: string;
  action: 'UPDATE_PAGE' | 'CREATE_PAGE' | 'DELETE_PAGE' | 'CREATE_VERSION' | 'FULL_SYNC';
  payload: any;
  status: 'pending' | 'synced' | 'failed';
}

export type SnapshotKind = 'standard' | 'materialized';

export interface MaterializedAggregationEntry {
  itemKey: string;
  diagramFilename: string;
  diagramTitle: string;
  pageId: string;
  pageTitle: string;
  nodeId: string;
  nodeLabel: string;
  fieldName: string;
  displayName: string;
  type: 'number' | 'date' | 'text';
  rawLine: string;
  rawValue: string;
  isScriptEvaluated: boolean;
  functionName?: string;
  parameters?: Array<string | number | boolean>;
  parametersRaw?: string;
  numericValue?: number;
  formattedValue?: string;
  dateValueIso?: string;
  textValue?: string;
  evaluationStatus: 'ok' | 'error' | 'literal';
  evaluationError?: string;
}

export interface MaterializedFieldSummary {
  fieldName: string;
  displayName: string;
  type: 'number' | 'date' | 'text';
  count: number;
  total?: number;
  avg?: number;
  min?: number;
  max?: number;
}

export interface WorkspaceSnapshotDiagramFile {
  filename: string;
  name: string;
  lastModified: string;
  document: DiagramDocument;
}

export interface WorkspaceSnapshotStats {
  diagramCount: number;
  pageCount: number;
  nodeCount: number;
  edgeCount: number;
  scriptCount: number;
  materializedEntryCount: number;
  evaluatedScriptCount: number;
  failedScriptCount: number;
  numericTotalGbp?: number;
}

export interface WorkspaceSnapshot {
  id: string;
  workspaceId: string;
  snapshotNumber: number;
  name: string;
  description: string;
  changesSummary: string;
  createdAt: string;
  createdBy: string;
  kind: SnapshotKind;
  pairedSnapshotId?: string;
  activeDiagramFilename: string;
  activePageId: string;
  diagrams?: Record<string, WorkspaceSnapshotDiagramFile>;
  scripts?: Record<string, string>;
  stats: WorkspaceSnapshotStats;
  materializedAggregations?: {
    evaluatedAt: string;
    entries: MaterializedAggregationEntry[];
    fieldSummaries: MaterializedFieldSummary[];
  };
}

