/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  DiagramNode,
  DiagramEdge,
  DiagramPage,
  StickyNote,
  Comment,
  UserRole,
  AppTheme,
  getNodeChildDiagrams,
  ChildDiagramRef,
  NodeUrlLink,
  NodeImageAttachment,
} from '../../types/diagram';
import { isWorkspaceExampleUrl, openExampleFilePreview, resolveLinkHref } from '../../utils/exampleFiles';
import {
  FileText,
  Sliders,
  MessageSquare,
  Layers,
  Plus,
  Trash2,
  ExternalLink,
  FolderTree,
  StickyNote as StickyIcon,
  Tag,
  CheckCircle,
  Clock,
  Send,
  X,
  Code,
  ArrowUp,
  ArrowDown,
  Database,
  Cpu,
  FolderOpen,
  Palette,
  CornerDownRight,
  Spline,
  Minus,
  RotateCcw,
  Link2,
  Check,
  Calendar,
  Milestone,
  UserCheck,
  Hash,
  BarChart3,
  ImageIcon,
  Upload,
  Maximize2,
  Loader2,
  Coins,
  TrendingUp,
  Copy,
  Download,
  FileCode2,
  ClipboardPaste,
  Eraser,
  Type,
  Bold,
  Italic,
  ArrowLeftRight,
  User,
  Volume2,
  VolumeX,
  Table as TableIcon,
  Workflow,
} from 'lucide-react';
import {
  speechManager,
  speakNodeDescription,
  stopSpeaking,
  isSpeechSupported,
  ActiveSpeechState,
} from '../../utils/textToSpeech';
import { workspaceService } from '../../services/workspaceService';
import {
  extractImageFileFromDataTransfer,
  readImageFileFromNavigatorClipboard,
} from '../../utils/clipboardImage';
import { WORD_COLOR_PALETTE, applyWordColorToText } from '../../utils/coloredText';
import {
  STICKY_FONT_FAMILIES,
  STICKY_FONT_SIZES,
  resolveStickyFont,
} from '../../utils/stickyNoteFonts';
import {
  renderStickyNoteContent,
  insertTableIntoText,
  scanTablesInText,
} from '../../utils/stickyTableParser';
import { StickyTableTools } from '../canvas/StickyTableTools';
import { scriptEvaluationService } from '../../services/scriptEvaluationService';
import { THEMES } from '../../utils/themeConfig';
import { getDefaultConnectorStyleForDiagram, CONNECTOR_STYLE_OPTIONS } from '../../utils/diagramConnectorConfig';
import {
  VIBRANT_COLOR_PALETTES,
  PASTEL_COLOR_PALETTES,
  ColorPaletteItem,
  toColorInputHex,
} from '../../utils/colorUtils';
import {
  NODE_ANCHOR_DEFINITIONS,
  ALL_ANCHOR_DEFINITIONS,
  getNodeAnchorDefinitions,
  getAnchorLabel,
  NodeAnchor,
  getNodeAnchorCoords,
  isSequenceVerticalNode,
  parseSequenceAnchor,
  clampSequenceYOffset,
} from '../../utils/diagramAnchors';
import {
  buildOrthogonalVertices,
  getEditableSegments,
  getOptimalAnchors,
  splitOrthogonalSegment,
} from '../../utils/edgeRouting';

interface NodeInspectorProps {
  selectedNode: DiagramNode | null;
  selectedNodes?: DiagramNode[];
  selectedEdge?: DiagramEdge | null;
  currentPage: DiagramPage;
  allPages: DiagramPage[];
  userRole: UserRole;
  theme?: AppTheme;
  onUpdateNode: (updatedNode: DiagramNode) => void;
  onUpdateNodes?: (updatedNodes: DiagramNode[]) => void;
  onUpdateEdge?: (updatedEdge: DiagramEdge) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteNodes?: (nodeIds: string[]) => void;
  onDeleteEdge?: (edgeId: string) => void;
  onClose: () => void;
  onDrillDown?: (pageId: string) => void;
  onOpenChildDiagramModal?: (node: DiagramNode) => void;
  onNavigateChildDiagram?: (filename: string) => void;
  onUnlinkChildDiagram?: (nodeId: string, filename?: string) => void;
  onOpenImageLightbox?: (image: NodeImageAttachment, allImages?: NodeImageAttachment[]) => void;
}

export const NodeInspector: React.FC<NodeInspectorProps> = ({
  selectedNode,
  selectedNodes,
  selectedEdge,
  currentPage,
  allPages,
  userRole,
  theme = 'dark',
  onUpdateNode,
  onUpdateNodes,
  onUpdateEdge,
  onDeleteNode,
  onDeleteNodes,
  onDeleteEdge,
  onClose,
  onDrillDown,
  onOpenChildDiagramModal,
  onNavigateChildDiagram,
  onUnlinkChildDiagram,
  onOpenImageLightbox,
}) => {
  const [activeTab, setActiveTab] = useState<'props' | 'docs' | 'comments' | 'group'>('props');
  const [newTagInput, setNewTagInput] = useState('');
  const [newCommentText, setNewCommentText] = useState('');
  const [newStickyText, setNewStickyText] = useState('');
  const [stickyColor, setStickyColor] = useState<StickyNote['color']>('yellow');
  const [paletteCategory, setPaletteCategory] = useState<'pastel' | 'vibrant'>('pastel');
  const [newUrlInput, setNewUrlInput] = useState('');
  const [newUrlLabel, setNewUrlLabel] = useState('');
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [workspaceImages, setWorkspaceImages] = useState<Array<{ filename: string; url: string; size: number }>>([]);
  const [showWorkspaceImagePicker, setShowWorkspaceImagePicker] = useState(false);
  const [isAwaitingInspectorPaste, setIsAwaitingInspectorPaste] = useState(false);
  const [speechState, setSpeechState] = useState<ActiveSpeechState>(() => speechManager.getState());
  const inspectorPasteInputRef = React.useRef<HTMLInputElement>(null);
  const stickyDocsTextareaRef = React.useRef<HTMLTextAreaElement>(null);
  const [showInspectorTableTools, setShowInspectorTableTools] = useState(false);

  React.useEffect(() => {
    return speechManager.subscribe(setSpeechState);
  }, []);

  const isSpeakingDocs = Boolean(speechState.isSpeaking && selectedNode && speechState.nodeId === selectedNode.id);

  const handleToggleSpeechDocs = React.useCallback(() => {
    if (isSpeakingDocs) {
      stopSpeaking();
      return;
    }
    if (!selectedNode) return;
    const desc =
      selectedNode.documentation?.description ||
      selectedNode.data?.description ||
      selectedNode.data?.notes ||
      '';
    speakNodeDescription(selectedNode.id, selectedNode.label, desc);
  }, [isSpeakingDocs, selectedNode]);

  const handleApplyInspectorStickyWordColor = React.useCallback(
    (colorKey: string | null) => {
      if (!selectedNode || userRole === 'viewer') return;
      const currentText = selectedNode.documentation?.description || '';
      const el = stickyDocsTextareaRef.current;
      const selStart = el?.selectionStart ?? currentText.length;
      const selEnd = el?.selectionEnd ?? currentText.length;
      const { nextText, nextSelStart, nextSelEnd } = applyWordColorToText(
        currentText,
        selStart,
        selEnd,
        colorKey
      );
      const currentDocs = selectedNode.documentation || {
        description: '',
        tags: ['Notes'],
        status: 'draft',
      };
      const nextData =
        selectedNode.data?.description !== undefined
          ? { ...selectedNode.data, description: nextText }
          : selectedNode.data;
      onUpdateNode({
        ...selectedNode,
        ...(nextData !== selectedNode.data ? { data: nextData } : {}),
        documentation: { ...currentDocs, description: nextText },
      });
      window.requestAnimationFrame(() => {
        const target = stickyDocsTextareaRef.current;
        if (target) {
          target.focus();
          target.setSelectionRange(nextSelStart, nextSelEnd);
        }
      });
    },
    [selectedNode, userRole, onUpdateNode]
  );

  const themeDef = THEMES[theme] || THEMES.dark;
  const isDark = themeDef.isDark;

  if (selectedEdge && !selectedNode) {
    const sourceNode = currentPage.nodes.find(n => n.id === selectedEdge.sourceNodeId);
    const targetNode = currentPage.nodes.find(n => n.id === selectedEdge.targetNodeId);
    const defaultRouting = getDefaultConnectorStyleForDiagram(currentPage.diagramType);
    const isReadOnly = userRole === 'viewer';
    const isSequenceEdge =
      currentPage.diagramType === 'uml-sequence' ||
      isSequenceVerticalNode(sourceNode) ||
      isSequenceVerticalNode(targetNode) ||
      String(selectedEdge.sourceAnchor || '').startsWith('seq') ||
      String(selectedEdge.targetAnchor || '').startsWith('seq');

    const edgeColors = [
      { label: 'Ink / Dark', color: '#1e293b' },
      { label: 'Slate', color: '#94a3b8' },
      { label: 'Sky Blue', color: '#0ea5e9' },
      { label: 'Blue', color: '#3b82f6' },
      { label: 'Green', color: '#65a30d' },
      { label: 'Indigo', color: '#6366f1' },
      { label: 'Amber', color: '#f59e0b' },
      { label: 'Rose', color: '#f43f5e' },
      { label: 'Purple', color: '#a855f7' },
    ];

    return (
      <div className={`w-80 h-full border-l flex flex-col select-none transition-colors duration-150 ${themeDef.sidebarClass}`}>
        {/* Header */}
        <div className={`p-3.5 border-b flex items-center justify-between ${themeDef.isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-sky-400" />
            <h3 className={`text-xs font-bold uppercase tracking-wider ${themeDef.isDark ? 'text-slate-100' : 'text-slate-900'}`}>
              Connector Style
            </h3>
          </div>
          <button
            onClick={onClose}
            className={`p-1 rounded cursor-pointer transition-colors ${
              themeDef.isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-slate-200' : 'hover:bg-slate-100 text-slate-500 hover:text-slate-800'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 space-y-4 flex-1 overflow-y-auto text-xs">
          {/* Connection Target Overview */}
          <div className={`p-2.5 rounded-lg border flex items-center justify-between ${
            themeDef.isDark ? 'bg-slate-950/70 border-slate-800 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}>
            <span className="font-semibold truncate max-w-[100px] text-sky-400">
              {sourceNode?.label || 'Source'}
            </span>
            <span className="text-[10px] font-mono opacity-60">→</span>
            <span className="font-semibold truncate max-w-[100px] text-emerald-400">
              {targetNode?.label || 'Target'}
            </span>
          </div>

          {/* Change 1: Routing Style Selection (Orthogonal corners vs Bezier curves vs Straight) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className={`text-[10px] uppercase font-mono font-bold ${themeDef.textMutedClass}`}>
                Connection Routing Style
              </label>
              <span className="text-[9px] font-mono text-sky-400 capitalize">
                {selectedEdge.type || 'orthogonal'}
              </span>
            </div>

            <div className="space-y-1.5">
              {/* Corners (Orthogonal) */}
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => onUpdateEdge?.({ ...selectedEdge, type: 'orthogonal' })}
                className={`w-full p-2 rounded-lg border text-left transition-all cursor-pointer flex items-center justify-between ${
                  (selectedEdge.type || 'orthogonal') === 'orthogonal'
                    ? 'border-blue-500 bg-blue-600/15 text-blue-400 ring-1 ring-blue-500/50 font-semibold'
                    : themeDef.isDark
                    ? 'border-slate-800 bg-slate-950 hover:border-slate-700 text-slate-300'
                    : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="p-1.5 rounded bg-sky-500/10 text-sky-400">
                    <CornerDownRight className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-bold text-xs">Corners (Orthogonal)</div>
                    <div className="text-[10px] opacity-70">90° corners • Standard for ERD & BPMN</div>
                  </div>
                </div>
                {(selectedEdge.type || 'orthogonal') === 'orthogonal' && (
                  <Check className="w-4 h-4 text-blue-400 shrink-0" />
                )}
              </button>

              {/* Curves (Bezier) */}
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => onUpdateEdge?.({ ...selectedEdge, type: 'curved' })}
                className={`w-full p-2 rounded-lg border text-left transition-all cursor-pointer flex items-center justify-between ${
                  selectedEdge.type === 'curved'
                    ? 'border-purple-500 bg-purple-600/15 text-purple-400 ring-1 ring-purple-500/50 font-semibold'
                    : themeDef.isDark
                    ? 'border-slate-800 bg-slate-950 hover:border-slate-700 text-slate-300'
                    : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="p-1.5 rounded bg-purple-500/10 text-purple-400">
                    <Spline className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-bold text-xs">Curved (Bezier)</div>
                    <div className="text-[10px] opacity-70">Smooth curves • Standard for Mind Maps</div>
                  </div>
                </div>
                {selectedEdge.type === 'curved' && (
                  <Check className="w-4 h-4 text-purple-400 shrink-0" />
                )}
              </button>

              {/* Straight */}
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => onUpdateEdge?.({ ...selectedEdge, type: 'straight' })}
                className={`w-full p-2 rounded-lg border text-left transition-all cursor-pointer flex items-center justify-between ${
                  selectedEdge.type === 'straight'
                    ? 'border-emerald-500 bg-emerald-600/15 text-emerald-400 ring-1 ring-emerald-500/50 font-semibold'
                    : themeDef.isDark
                    ? 'border-slate-800 bg-slate-950 hover:border-slate-700 text-slate-300'
                    : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="p-1.5 rounded bg-emerald-500/10 text-emerald-400">
                    <Minus className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-bold text-xs">Straight</div>
                    <div className="text-[10px] opacity-70">Direct line • Standard for PERT & Sequence</div>
                  </div>
                </div>
                {selectedEdge.type === 'straight' && (
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
              </button>
            </div>

            {/* Diagram Default Reset pill */}
            <div className={`mt-2 p-2 rounded-lg border flex items-center justify-between text-[11px] ${
              themeDef.isDark ? 'bg-slate-950/50 border-slate-800' : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-mono text-slate-400">
                  {currentPage.diagramType.toUpperCase()} Standard:
                </span>
                <span className="font-bold font-mono text-sky-400 capitalize">
                  {defaultRouting}
                </span>
              </div>
              {selectedEdge.type !== defaultRouting && !isReadOnly && (
                <button
                  type="button"
                  onClick={() => onUpdateEdge?.({ ...selectedEdge, type: defaultRouting })}
                  className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[10px] font-mono flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Line Pattern (Solid, Dashed, Dotted) */}
          <div>
            <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
              Line Pattern
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(['solid', 'dashed', 'dotted'] as const).map(pattern => (
                <button
                  key={pattern}
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => onUpdateEdge?.({ ...selectedEdge, lineStyle: pattern })}
                  className={`py-1.5 rounded-lg border text-xs font-mono uppercase transition-colors cursor-pointer ${
                    (selectedEdge.lineStyle || 'solid') === pattern
                      ? 'bg-blue-600 text-white font-bold border-blue-500'
                      : themeDef.isDark
                      ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  {pattern}
                </button>
              ))}
            </div>
          </div>

          {/* Line Width (Thickness) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className={`text-[10px] uppercase font-mono font-bold ${themeDef.textMutedClass}`}>
                Line Width
              </label>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono font-bold text-sky-400">
                  {selectedEdge.strokeWidth !== undefined ? `${selectedEdge.strokeWidth}px` : '1.75px (Default)'}
                </span>
                {selectedEdge.strokeWidth !== undefined && !isReadOnly && (
                  <button
                    type="button"
                    onClick={() => onUpdateEdge?.({ ...selectedEdge, strokeWidth: undefined })}
                    className="text-[9px] font-mono text-amber-400 hover:text-amber-300 underline cursor-pointer"
                    title="Reset line width to default"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-6 gap-1 mb-2">
              {[1, 2, 3, 4, 6, 8].map(w => {
                const isActive = (selectedEdge.strokeWidth ?? 1.75) === w;
                return (
                  <button
                    key={w}
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => onUpdateEdge?.({ ...selectedEdge, strokeWidth: w })}
                    className={`py-1.5 rounded-lg border text-[10px] font-mono flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-600 text-white font-bold border-blue-500'
                        : themeDef.isDark
                        ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                    title={`Set line width to ${w}px`}
                  >
                    <span
                      className="w-5 rounded-full"
                      style={{
                        height: `${Math.min(w, 6)}px`,
                        backgroundColor: isActive ? '#ffffff' : (selectedEdge.color || '#94a3b8'),
                      }}
                    />
                    <span>{w}</span>
                  </button>
                );
              })}
            </div>
            <input
              type="range"
              min={0.5}
              max={12}
              step={0.5}
              disabled={isReadOnly}
              value={selectedEdge.strokeWidth ?? 1.75}
              onChange={e => onUpdateEdge?.({ ...selectedEdge, strokeWidth: parseFloat(e.target.value) })}
              className="w-full h-1.5 rounded-lg appearance-none cursor-pointer accent-blue-500 bg-slate-800"
              aria-label="Connector line width"
            />
          </div>

          {/* UML Sequence Quick Presets */}
          {isSequenceEdge && (
            <div>
              <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
                UML Sequence Message Presets
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() =>
                    onUpdateEdge?.({
                      ...selectedEdge,
                      type: 'straight',
                      lineStyle: 'solid',
                      markerStart: 'none',
                      markerEnd: 'open-arrow',
                      color: themeDef.isDark ? '#e2e8f0' : '#1e293b',
                      midOffset: undefined,
                      waypoints: undefined,
                    })
                  }
                  className={`p-1.5 rounded-lg border text-xs font-mono transition-colors text-left cursor-pointer ${
                    (selectedEdge.lineStyle || 'solid') === 'solid' && selectedEdge.markerEnd === 'open-arrow'
                      ? 'bg-emerald-600 text-white font-bold border-emerald-500'
                      : themeDef.isDark
                      ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  Call (Solid &gt;)
                </button>
                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() =>
                    onUpdateEdge?.({
                      ...selectedEdge,
                      type: 'straight',
                      lineStyle: 'solid',
                      markerStart: 'none',
                      markerEnd: 'arrow',
                      color: themeDef.isDark ? '#e2e8f0' : '#1e293b',
                      midOffset: undefined,
                      waypoints: undefined,
                    })
                  }
                  className={`p-1.5 rounded-lg border text-xs font-mono transition-colors text-left cursor-pointer ${
                    (selectedEdge.lineStyle || 'solid') === 'solid' && selectedEdge.markerEnd === 'arrow'
                      ? 'bg-blue-600 text-white font-bold border-blue-500'
                      : themeDef.isDark
                      ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  Sync (Filled ▶)
                </button>
                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() =>
                    onUpdateEdge?.({
                      ...selectedEdge,
                      type: 'straight',
                      lineStyle: 'dashed',
                      markerStart: 'none',
                      markerEnd: 'open-arrow',
                      color: '#0ea5e9',
                      midOffset: undefined,
                      waypoints: undefined,
                    })
                  }
                  className={`p-1.5 rounded-lg border text-xs font-mono transition-colors text-left cursor-pointer ${
                    selectedEdge.lineStyle === 'dashed' && selectedEdge.markerEnd === 'open-arrow'
                      ? 'bg-sky-600 text-white font-bold border-sky-500'
                      : themeDef.isDark
                      ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  Return (Dashed ⇠)
                </button>
                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() =>
                    onUpdateEdge?.({
                      ...selectedEdge,
                      sourceNodeId: selectedEdge.targetNodeId,
                      targetNodeId: selectedEdge.sourceNodeId,
                      sourceAnchor: selectedEdge.targetAnchor,
                      targetAnchor: selectedEdge.sourceAnchor,
                    })
                  }
                  className={`p-1.5 rounded-lg border text-xs font-mono transition-colors text-left flex items-center gap-1.5 cursor-pointer ${
                    themeDef.isDark
                      ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>Swap Direction</span>
                </button>
              </div>
            </div>
          )}

          {/* ERD Cardinality Quick Presets (Change 2) */}
          {!isSequenceEdge && (
            <div>
              <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
                ERD Cardinality Quick Presets
              </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => onUpdateEdge?.({
                  ...selectedEdge,
                  markerStart: 'crow-one-only',
                  markerEnd: 'crow-zero-many',
                  label: '1:0..*',
                })}
                className={`p-1.5 rounded-lg border text-xs font-mono transition-colors text-left ${
                  selectedEdge.markerStart === 'crow-one-only' && selectedEdge.markerEnd === 'crow-zero-many'
                    ? 'bg-sky-600 text-white font-bold border-sky-500'
                    : themeDef.isDark
                    ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
                title="One and only one to Zero through many (1:0..*)"
              >
                1 ➔ 0..* (Zero or Many)
              </button>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => onUpdateEdge?.({
                  ...selectedEdge,
                  markerStart: 'crow-one-only',
                  markerEnd: 'crow-one-many',
                  label: '1:1..*',
                })}
                className={`p-1.5 rounded-lg border text-xs font-mono transition-colors text-left ${
                  selectedEdge.markerStart === 'crow-one-only' && selectedEdge.markerEnd === 'crow-one-many'
                    ? 'bg-sky-600 text-white font-bold border-sky-500'
                    : themeDef.isDark
                    ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
                title="One and only one to One through many (1:1..*)"
              >
                1 ➔ 1..* (One or Many)
              </button>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => onUpdateEdge?.({
                  ...selectedEdge,
                  markerStart: 'crow-one-only',
                  markerEnd: 'crow-one-only',
                  label: '1:1',
                })}
                className={`p-1.5 rounded-lg border text-xs font-mono transition-colors text-left ${
                  selectedEdge.markerStart === 'crow-one-only' && selectedEdge.markerEnd === 'crow-one-only'
                    ? 'bg-sky-600 text-white font-bold border-sky-500'
                    : themeDef.isDark
                    ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
                title="One and only one to One and only one (1:1)"
              >
                1 ➔ 1 (One & Only One)
              </button>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => onUpdateEdge?.({
                  ...selectedEdge,
                  markerStart: 'crow-one-only',
                  markerEnd: 'crow-zero-one',
                  label: '1:0..1',
                })}
                className={`p-1.5 rounded-lg border text-xs font-mono transition-colors text-left ${
                  selectedEdge.markerStart === 'crow-one-only' && selectedEdge.markerEnd === 'crow-zero-one'
                    ? 'bg-sky-600 text-white font-bold border-sky-500'
                    : themeDef.isDark
                    ? 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
                title="One and only one to Zero or one (1:0..1)"
              >
                1 ➔ 0..1 (Zero or One)
              </button>
            </div>
          </div>
          )}

          {/* ERD Foreign Key Mapping & Referential Actions */}
          {sourceNode?.type === 'erd-entity' && targetNode?.type === 'erd-entity' && (() => {
            const fkMeta = selectedEdge.erdForeignKey;
            const childNode =
              (fkMeta?.childNodeId && (fkMeta.childNodeId === sourceNode.id ? sourceNode : targetNode)) ||
              targetNode;
            const parentNode = childNode.id === sourceNode.id ? targetNode : sourceNode;
            const childColsList: any[] = Array.isArray(childNode.data?.fields) ? childNode.data.fields : [];
            const parentColsList: any[] = Array.isArray(parentNode.data?.fields) ? parentNode.data.fields : [];

            const updateFkMeta = (patch: Partial<NonNullable<DiagramEdge['erdForeignKey']>>) => {
              const current = selectedEdge.erdForeignKey || {
                childNodeId: childNode.id,
                parentNodeId: parentNode.id,
                childColumns: [],
                parentColumns: [],
              };
              onUpdateEdge?.({
                ...selectedEdge,
                erdForeignKey: {
                  ...current,
                  childNodeId: patch.childNodeId ?? current.childNodeId ?? childNode.id,
                  parentNodeId: patch.parentNodeId ?? current.parentNodeId ?? parentNode.id,
                  childColumns: patch.childColumns ?? current.childColumns,
                  parentColumns: patch.parentColumns ?? current.parentColumns,
                  constraintName:
                    patch.constraintName !== undefined ? patch.constraintName : current.constraintName,
                  onDelete: patch.onDelete !== undefined ? patch.onDelete : current.onDelete,
                  onUpdate: patch.onUpdate !== undefined ? patch.onUpdate : current.onUpdate,
                },
              });
            };

            const REF_ACTIONS = ['', 'CASCADE', 'SET NULL', 'RESTRICT', 'NO ACTION', 'SET DEFAULT'];

            return (
              <div
                className={`p-2.5 rounded-xl border space-y-2 ${
                  themeDef.isDark
                    ? 'bg-slate-950/70 border-sky-500/30 text-slate-200'
                    : 'bg-sky-50/70 border-sky-200 text-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10px] uppercase font-mono font-bold text-sky-400 flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5" />
                    <span>Foreign Key Constraint</span>
                  </label>
                  <button
                    type="button"
                    disabled={isReadOnly}
                    onClick={() =>
                      updateFkMeta({
                        childNodeId: parentNode.id,
                        parentNodeId: childNode.id,
                        childColumns: fkMeta?.parentColumns || [],
                        parentColumns: fkMeta?.childColumns || [],
                      })
                    }
                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono border cursor-pointer transition-colors flex items-center gap-1 ${
                      themeDef.isDark
                        ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-sky-500'
                        : 'bg-white border-slate-300 text-slate-700 hover:border-sky-500'
                    }`}
                    title="Swap which table holds the Foreign Key vs Primary Key"
                  >
                    <ArrowLeftRight className="w-2.5 h-2.5 text-sky-400" />
                    <span>Swap FK Owner</span>
                  </button>
                </div>

                <div className="text-[10px] font-mono opacity-80 truncate">
                  {childNode.data?.tableName || childNode.label} ➔ {parentNode.data?.tableName || parentNode.label}
                </div>

                {/* Constraint Name */}
                <div>
                  <span className={`text-[9px] font-mono uppercase block mb-0.5 ${themeDef.textMutedClass}`}>
                    Constraint Name
                  </span>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={fkMeta?.constraintName || ''}
                    onChange={e => updateFkMeta({ constraintName: e.target.value || undefined })}
                    placeholder={`fk_${(childNode.data?.tableName || childNode.label).toLowerCase()}_...`}
                    className={`w-full px-2 py-1 rounded border text-[11px] font-mono focus:outline-none focus:border-sky-500 ${
                      themeDef.isDark
                        ? 'bg-slate-900 border-slate-800 text-slate-100'
                        : 'bg-white border-slate-300 text-slate-800'
                    }`}
                  />
                </div>

                {/* Child FK Column(s) & Parent Referenced Column(s) */}
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <span className={`text-[9px] font-mono uppercase block mb-0.5 ${themeDef.textMutedClass}`}>
                      FK Col ({childNode.data?.tableName || childNode.label})
                    </span>
                    {childColsList.length > 0 && (fkMeta?.childColumns?.length || 0) <= 1 ? (
                      <select
                        disabled={isReadOnly}
                        value={fkMeta?.childColumns?.[0] || ''}
                        onChange={e =>
                          updateFkMeta({
                            childColumns: e.target.value ? [e.target.value] : [],
                          })
                        }
                        className={`w-full px-1.5 py-1 rounded border text-[11px] font-mono focus:outline-none focus:border-sky-500 ${
                          themeDef.isDark
                            ? 'bg-slate-900 border-slate-800 text-slate-100'
                            : 'bg-white border-slate-300 text-slate-800'
                        }`}
                      >
                        <option value="">Auto-detect</option>
                        {childColsList.map((c: any, idx: number) => (
                          <option key={idx} value={c.name}>
                            {c.name} {c.isFk ? '(FK)' : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={(fkMeta?.childColumns || []).join(', ')}
                        onChange={e =>
                          updateFkMeta({
                            childColumns: e.target.value
                              .split(',')
                              .map(s => s.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="col_a, col_b"
                        className={`w-full px-1.5 py-1 rounded border text-[11px] font-mono focus:outline-none focus:border-sky-500 ${
                          themeDef.isDark
                            ? 'bg-slate-900 border-slate-800 text-slate-100'
                            : 'bg-white border-slate-300 text-slate-800'
                        }`}
                      />
                    )}
                  </div>

                  <div>
                    <span className={`text-[9px] font-mono uppercase block mb-0.5 ${themeDef.textMutedClass}`}>
                      Ref Col ({parentNode.data?.tableName || parentNode.label})
                    </span>
                    {parentColsList.length > 0 && (fkMeta?.parentColumns?.length || 0) <= 1 ? (
                      <select
                        disabled={isReadOnly}
                        value={fkMeta?.parentColumns?.[0] || ''}
                        onChange={e =>
                          updateFkMeta({
                            parentColumns: e.target.value ? [e.target.value] : [],
                          })
                        }
                        className={`w-full px-1.5 py-1 rounded border text-[11px] font-mono focus:outline-none focus:border-sky-500 ${
                          themeDef.isDark
                            ? 'bg-slate-900 border-slate-800 text-slate-100'
                            : 'bg-white border-slate-300 text-slate-800'
                        }`}
                      >
                        <option value="">Auto (PK)</option>
                        {parentColsList.map((c: any, idx: number) => (
                          <option key={idx} value={c.name}>
                            {c.name} {c.isPk ? '(PK)' : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={(fkMeta?.parentColumns || []).join(', ')}
                        onChange={e =>
                          updateFkMeta({
                            parentColumns: e.target.value
                              .split(',')
                              .map(s => s.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="pk_a, pk_b"
                        className={`w-full px-1.5 py-1 rounded border text-[11px] font-mono focus:outline-none focus:border-sky-500 ${
                          themeDef.isDark
                            ? 'bg-slate-900 border-slate-800 text-slate-100'
                            : 'bg-white border-slate-300 text-slate-800'
                        }`}
                      />
                    )}
                  </div>
                </div>

                {/* ON DELETE / ON UPDATE Referential Actions */}
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <span className={`text-[9px] font-mono uppercase block mb-0.5 ${themeDef.textMutedClass}`}>
                      ON DELETE
                    </span>
                    <select
                      disabled={isReadOnly}
                      value={fkMeta?.onDelete || ''}
                      onChange={e => updateFkMeta({ onDelete: e.target.value || undefined })}
                      className={`w-full px-1.5 py-1 rounded border text-[11px] font-mono focus:outline-none focus:border-sky-500 ${
                        themeDef.isDark
                          ? 'bg-slate-900 border-slate-800 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-800'
                      }`}
                    >
                      {REF_ACTIONS.map(act => (
                        <option key={act || 'none'} value={act}>
                          {act || 'Default'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <span className={`text-[9px] font-mono uppercase block mb-0.5 ${themeDef.textMutedClass}`}>
                      ON UPDATE
                    </span>
                    <select
                      disabled={isReadOnly}
                      value={fkMeta?.onUpdate || ''}
                      onChange={e => updateFkMeta({ onUpdate: e.target.value || undefined })}
                      className={`w-full px-1.5 py-1 rounded border text-[11px] font-mono focus:outline-none focus:border-sky-500 ${
                        themeDef.isDark
                          ? 'bg-slate-900 border-slate-800 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-800'
                      }`}
                    >
                      {REF_ACTIONS.map(act => (
                        <option key={act || 'none'} value={act}>
                          {act || 'Default'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Line Start Marker (Source End / Cardinality) */}
          <div>
            <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
              Line Start Marker (Source Cardinality)
            </label>
            <select
              disabled={isReadOnly}
              value={selectedEdge.markerStart || 'none'}
              onChange={e => onUpdateEdge?.({ ...selectedEdge, markerStart: e.target.value as any })}
              className={`w-full p-2 rounded-lg border text-xs focus:outline-none focus:border-blue-500 ${
                themeDef.isDark ? 'bg-slate-950 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}
            >
              <option value="none">None (Plain Line)</option>
              <option value="open-arrow">Open Chevron Arrow (&gt; — UML Sequence)</option>
              <option value="async-arrow">Half-Open Async Arrow (UML Async)</option>
              <option value="arrow">Filled Arrow (Sync / Flow)</option>
              <option value="crow-one-only">One and Only One (1..1 - || double bars)</option>
              <option value="crow-zero-many">Zero through Many (0..* - O&gt;-- circle + crow's foot)</option>
              <option value="crow-one-many">One through Many (1..* - |&gt;-- bar + crow's foot)</option>
              <option value="crow-zero-one">Zero or One (0..1 - O| circle + bar)</option>
              <option value="crow-foot-many">Many (* - &gt;-- crow's foot)</option>
              <option value="crow-foot-one">Exactly One (1 - | single bar)</option>
              <option value="diamond">Diamond (Composition)</option>
              <option value="diamond-filled">Filled Diamond (Aggregation)</option>
              <option value="circle">Circle Marker</option>
            </select>
          </div>

          {/* Line End Marker (Target End / Cardinality) */}
          <div>
            <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
              Line End Marker (Target Cardinality)
            </label>
            <select
              disabled={isReadOnly}
              value={selectedEdge.markerEnd || 'arrow'}
              onChange={e => onUpdateEdge?.({ ...selectedEdge, markerEnd: e.target.value as any })}
              className={`w-full p-2 rounded-lg border text-xs focus:outline-none focus:border-blue-500 ${
                themeDef.isDark ? 'bg-slate-950 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}
            >
              <option value="open-arrow">Open Chevron Arrow (&gt; — UML Sequence)</option>
              <option value="async-arrow">Half-Open Async Arrow (UML Async)</option>
              <option value="arrow">Filled Arrow (Sync / Flow)</option>
              <option value="crow-zero-many">Zero through Many (0..* - O&gt;-- circle + crow's foot)</option>
              <option value="crow-one-many">One through Many (1..* - |&gt;-- bar + crow's foot)</option>
              <option value="crow-one-only">One and Only One (1..1 - || double bars)</option>
              <option value="crow-zero-one">Zero or One (0..1 - O| circle + bar)</option>
              <option value="crow-foot-many">Many (* - &gt;-- crow's foot)</option>
              <option value="crow-foot-one">Exactly One (1 - | single bar)</option>
              <option value="diamond">Diamond (Composition)</option>
              <option value="diamond-filled">Filled Diamond (Aggregation)</option>
              <option value="circle">Circle Marker</option>
              <option value="none">None (Plain Line)</option>
            </select>
          </div>

          {/* Connection Attachment Points (Multi-point sticking or Sequence Timeline Y-offset) */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
                {sourceNode && isSequenceVerticalNode(sourceNode) ? 'Source Timeline Y (px)' : 'Source Point'}
              </label>
              {sourceNode && isSequenceVerticalNode(sourceNode) ? (
                <input
                  type="number"
                  disabled={isReadOnly}
                  value={
                    parseSequenceAnchor(selectedEdge.sourceAnchor)?.yOffset ??
                    Math.round(sourceNode.height * 0.35)
                  }
                  onChange={e => {
                    const raw = parseInt(e.target.value || '0', 10);
                    const clamped = clampSequenceYOffset(sourceNode, Number.isNaN(raw) ? 60 : raw);
                    onUpdateEdge?.({
                      ...selectedEdge,
                      sourceAnchor: `seq:${clamped}` as NodeAnchor,
                    });
                  }}
                  className={`w-full p-2 rounded-lg border text-xs focus:outline-none focus:border-blue-500 font-mono ${
                    themeDef.isDark ? 'bg-slate-950 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
                  }`}
                />
              ) : (() => {
                const sourceAnchorDefs = sourceNode ? getNodeAnchorDefinitions(sourceNode) : NODE_ANCHOR_DEFINITIONS;
                const hasCurrentSourceAnchor = sourceAnchorDefs.some(d => d.id === selectedEdge.sourceAnchor);
                return (
                  <select
                    disabled={isReadOnly}
                    value={selectedEdge.sourceAnchor || 'bottom'}
                    onChange={e => onUpdateEdge?.({ ...selectedEdge, sourceAnchor: e.target.value as NodeAnchor })}
                    className={`w-full p-2 rounded-lg border text-xs focus:outline-none focus:border-blue-500 font-mono ${
                      themeDef.isDark ? 'bg-slate-950 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  >
                    {sourceAnchorDefs.map(def => (
                      <option key={def.id} value={def.id}>
                        {def.label}
                      </option>
                    ))}
                    {selectedEdge.sourceAnchor && !hasCurrentSourceAnchor && (
                      <option value={selectedEdge.sourceAnchor}>
                        {getAnchorLabel(selectedEdge.sourceAnchor)}
                      </option>
                    )}
                  </select>
                );
              })()}
            </div>
            <div>
              <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
                {targetNode && isSequenceVerticalNode(targetNode) ? 'Target Timeline Y (px)' : 'Target Point'}
              </label>
              {targetNode && isSequenceVerticalNode(targetNode) ? (
                <input
                  type="number"
                  disabled={isReadOnly}
                  value={
                    parseSequenceAnchor(selectedEdge.targetAnchor)?.yOffset ??
                    Math.round(targetNode.height * 0.35)
                  }
                  onChange={e => {
                    const raw = parseInt(e.target.value || '0', 10);
                    const clamped = clampSequenceYOffset(targetNode, Number.isNaN(raw) ? 60 : raw);
                    onUpdateEdge?.({
                      ...selectedEdge,
                      targetAnchor: `seq:${clamped}` as NodeAnchor,
                    });
                  }}
                  className={`w-full p-2 rounded-lg border text-xs focus:outline-none focus:border-blue-500 font-mono ${
                    themeDef.isDark ? 'bg-slate-950 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
                  }`}
                />
              ) : (() => {
                const targetAnchorDefs = targetNode ? getNodeAnchorDefinitions(targetNode) : NODE_ANCHOR_DEFINITIONS;
                const hasCurrentTargetAnchor = targetAnchorDefs.some(d => d.id === selectedEdge.targetAnchor);
                return (
                  <select
                    disabled={isReadOnly}
                    value={selectedEdge.targetAnchor || 'top'}
                    onChange={e => onUpdateEdge?.({ ...selectedEdge, targetAnchor: e.target.value as NodeAnchor })}
                    className={`w-full p-2 rounded-lg border text-xs focus:outline-none focus:border-blue-500 font-mono ${
                      themeDef.isDark ? 'bg-slate-950 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
                    }`}
                  >
                    {targetAnchorDefs.map(def => (
                      <option key={def.id} value={def.id}>
                        {def.label}
                      </option>
                    ))}
                    {selectedEdge.targetAnchor && !hasCurrentTargetAnchor && (
                      <option value={selectedEdge.targetAnchor}>
                        {getAnchorLabel(selectedEdge.targetAnchor)}
                      </option>
                    )}
                  </select>
                );
              })()}
            </div>
          </div>

          {/* Stroke Color */}
          <div>
            <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
              Line Color
            </label>
            <div className="flex items-center gap-1.5 flex-wrap">
              {edgeColors.map(swatch => (
                <button
                  key={swatch.label}
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => onUpdateEdge?.({ ...selectedEdge, color: swatch.color })}
                  className="w-6 h-6 rounded-full border border-slate-500/40 hover:scale-115 transition-transform cursor-pointer relative shadow-xs"
                  style={{ backgroundColor: swatch.color }}
                  title={swatch.label}
                >
                  {(selectedEdge.color || (themeDef.isDark ? '#cbd5e1' : '#1e293b')) === swatch.color && (
                    <Check
                      className={`w-3.5 h-3.5 absolute inset-0 m-auto ${
                        swatch.color === '#1e293b' || swatch.color === '#6366f1' ? 'text-white' : 'text-black'
                      }`}
                    />
                  )}
                </button>
              ))}
              <input
                type="color"
                disabled={isReadOnly}
                value={toColorInputHex(selectedEdge.color, themeDef.isDark ? '#cbd5e1' : '#1e293b')}
                onChange={e => onUpdateEdge?.({ ...selectedEdge, color: e.target.value })}
                className="w-6 h-6 rounded cursor-pointer border border-slate-500/40 bg-transparent p-0"
                title="Custom line color"
              />
            </div>
          </div>

          {/* Label */}
          <div>
            <label className={`text-[10px] uppercase font-mono font-bold block mb-1.5 ${themeDef.textMutedClass}`}>
              Connector Label (Supports multiple lines)
            </label>
            <textarea
              rows={2}
              disabled={isReadOnly}
              placeholder={isSequenceEdge ? 'e.g. show package\nprice' : 'e.g. 1..*, has_many, transitions to'}
              value={selectedEdge.label || ''}
              onChange={e => onUpdateEdge?.({ ...selectedEdge, label: e.target.value })}
              className={`w-full p-2 rounded-lg border text-xs font-mono focus:outline-none focus:border-blue-500 resize-y ${
                themeDef.isDark ? 'bg-slate-950 border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}
            />
          </div>

          {/* Corner Routing & Reset Controls */}
          {!isReadOnly && (
            <div className={`pt-3 border-t space-y-2 ${themeDef.isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <label className={`text-[10px] uppercase font-mono font-bold block ${themeDef.textMutedClass}`}>
                Connector Routing {selectedEdge.waypoints?.length ? `(${selectedEdge.waypoints.length} waypoints)` : ''}
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(selectedEdge.type || 'orthogonal') === 'orthogonal' && (
                  <button
                    type="button"
                    onClick={() => {
                      const src = currentPage.nodes.find(n => n.id === selectedEdge.sourceNodeId);
                      const tgt = currentPage.nodes.find(n => n.id === selectedEdge.targetNodeId);
                      if (!src || !tgt) return;
                      const start = getNodeAnchorCoords(src, selectedEdge.sourceAnchor);
                      const end = getNodeAnchorCoords(tgt, selectedEdge.targetAnchor);
                      const pts = buildOrthogonalVertices(
                        start,
                        end,
                        selectedEdge.sourceAnchor,
                        selectedEdge.targetAnchor,
                        selectedEdge.midOffset,
                        selectedEdge.waypoints
                      );
                      const segs = getEditableSegments(pts);
                      const best =
                        segs.filter(s => s.isMovable).sort((a, b) => b.length - a.length)[0] ||
                        segs.sort((a, b) => b.length - a.length)[0];
                      if (!best) return;
                      const split = splitOrthogonalSegment(pts, best.index, undefined, 48);
                      onUpdateEdge?.({
                        ...selectedEdge,
                        type: 'orthogonal',
                        midOffset: undefined,
                        waypoints: split.waypoints,
                      });
                    }}
                    className={`py-1.5 px-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      themeDef.isDark
                        ? 'bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border-sky-500/30'
                        : 'bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-200'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Corner</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const src = currentPage.nodes.find(n => n.id === selectedEdge.sourceNodeId);
                    const tgt = currentPage.nodes.find(n => n.id === selectedEdge.targetNodeId);
                    if (src && tgt && (isSequenceVerticalNode(src) || isSequenceVerticalNode(tgt))) {
                      const worldY = getNodeAnchorCoords(src, selectedEdge.sourceAnchor, tgt).y;
                      const srcY = clampSequenceYOffset(src, Math.round(worldY - src.y));
                      const tgtY = clampSequenceYOffset(tgt, Math.round(worldY - tgt.y));
                      onUpdateEdge?.({
                        ...selectedEdge,
                        type: 'straight',
                        sourceAnchor: isSequenceVerticalNode(src) ? (`seq:${srcY}` as NodeAnchor) : selectedEdge.sourceAnchor,
                        targetAnchor: isSequenceVerticalNode(tgt) ? (`seq:${tgtY}` as NodeAnchor) : selectedEdge.targetAnchor,
                        midOffset: undefined,
                        waypoints: undefined,
                      });
                    } else {
                      const optimal = src && tgt ? getOptimalAnchors(src, tgt) : null;
                      onUpdateEdge?.({
                        ...selectedEdge,
                        type: defaultRouting,
                        sourceAnchor: optimal ? optimal.sourceAnchor : selectedEdge.sourceAnchor,
                        targetAnchor: optimal ? optimal.targetAnchor : selectedEdge.targetAnchor,
                        midOffset: undefined,
                        waypoints: undefined,
                      });
                    }
                  }}
                  className={`py-1.5 px-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    (selectedEdge.type || 'orthogonal') !== 'orthogonal' ? 'col-span-2' : ''
                  } ${
                    themeDef.isDark
                      ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Routing</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  onDeleteEdge?.(selectedEdge.id);
                  onClose();
                }}
                className="w-full py-2 px-3 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete Connector</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Multi-Node Selection Inspector View (Change 3)
  if (selectedNodes && selectedNodes.length > 1) {
    const isReadOnly = userRole === 'viewer';

    const batchUpdateSelectedNodes = (updater: (node: DiagramNode) => DiagramNode) => {
      const updated = currentPage.nodes.map(n => {
        if (selectedNodes.some(sn => sn.id === n.id)) {
          return updater(n);
        }
        return n;
      });
      if (onUpdateNodes) {
        onUpdateNodes(updated);
      } else {
        selectedNodes.forEach(sn => onUpdateNode(updater(sn)));
      }
    };

    const anyGradient = selectedNodes.some(n => n.style?.gradient);

    return (
      <div className={`w-80 h-full border-l flex flex-col select-none transition-colors duration-150 ${themeDef.sidebarClass}`}>
        {/* Header */}
        <div className={`p-3.5 border-b flex items-center justify-between ${themeDef.isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-400" />
            <div>
              <h3 className={`text-xs font-bold uppercase tracking-wider ${themeDef.isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                Multi-Selection
              </h3>
              <p className="text-[10px] text-slate-400 font-mono">
                {selectedNodes.length} nodes selected
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className={`p-1 rounded cursor-pointer transition-colors ${
              themeDef.isDark
                ? 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'
                : 'hover:bg-slate-100 text-slate-500 hover:text-slate-800'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Selected Nodes Tag List */}
          <div className="p-2.5 rounded-lg border border-indigo-500/20 bg-indigo-950/20 space-y-1.5">
            <div className="text-[10px] font-mono text-indigo-300 font-semibold uppercase tracking-wider flex items-center justify-between">
              <span>Selected Entities</span>
              <span className="px-1.5 py-0.2 bg-indigo-500/30 rounded text-[9px]">{selectedNodes.length}</span>
            </div>
            <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
              {selectedNodes.map(n => (
                <span
                  key={n.id}
                  className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-800 border border-slate-700 text-slate-200 truncate max-w-[120px]"
                  title={n.label}
                >
                  {n.label}
                </span>
              ))}
            </div>
          </div>

          {/* Color Palettes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono text-slate-400 font-semibold uppercase">Batch Color Palette</span>
              <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[9px] font-mono">
                <button
                  type="button"
                  onClick={() => setPaletteCategory('pastel')}
                  className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                    paletteCategory === 'pastel'
                      ? 'bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Pastels (12)
                </button>
                <button
                  type="button"
                  onClick={() => setPaletteCategory('vibrant')}
                  className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                    paletteCategory === 'vibrant'
                      ? 'bg-blue-500/20 text-blue-300 font-bold border border-blue-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Vibrant (12)
                </button>
              </div>
            </div>

            {/* Swatch Grid */}
            <div className="grid grid-cols-4 gap-1.5 max-h-36 overflow-y-auto pr-0.5">
              {(paletteCategory === 'pastel' ? PASTEL_COLOR_PALETTES : VIBRANT_COLOR_PALETTES).map(p => (
                <button
                  key={p.id}
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => {
                    batchUpdateSelectedNodes(n => ({
                      ...n,
                      style: {
                        ...n.style,
                        fill: p.fill,
                        stroke: p.stroke,
                        textColor: p.textColor,
                      },
                    }));
                  }}
                  className="p-1 rounded-md border border-slate-700/80 hover:scale-105 transition-all flex items-center gap-1 text-left cursor-pointer shadow-xs group"
                  style={{ backgroundColor: p.fill }}
                  title={`Apply ${p.name} to all ${selectedNodes.length} selected nodes`}
                >
                  <div
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/20"
                    style={{ backgroundColor: p.stroke }}
                  />
                  <span
                    className="text-[9px] font-semibold truncate leading-none"
                    style={{ color: p.textColor }}
                  >
                    {p.name.replace('Pastel ', '')}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Gradual Darkening Fill */}
          <div>
            <button
              type="button"
              disabled={isReadOnly}
              onClick={() => {
                batchUpdateSelectedNodes(n => ({
                  ...n,
                  style: {
                    ...n.style,
                    gradient: !anyGradient,
                  },
                }));
              }}
              className={`w-full p-2 rounded-lg border text-left transition-all cursor-pointer flex items-center justify-between ${
                anyGradient
                  ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/50'
                  : 'border-slate-800 bg-slate-950 hover:border-slate-700 text-slate-300'
              }`}
              title="Apply gradual darkening gradient to all selected nodes"
            >
              <div className="flex items-center gap-2">
                <div
                  className="w-5 h-5 rounded border border-white/20 shadow-sm shrink-0"
                  style={{ background: 'linear-gradient(180deg, #38bdf8 0%, #0369a1 100%)' }}
                />
                <div>
                  <div className="font-semibold text-xs text-slate-100">Gradual Darkening Fill</div>
                  <div className="text-[10px] text-slate-400">Darken all selected nodes toward bottom</div>
                </div>
              </div>
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                anyGradient ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'
              }`}>
                {anyGradient ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>

          {/* Custom Color Pickers */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">Fill Color</label>
              <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded p-1">
                <input
                  type="color"
                  disabled={isReadOnly}
                  value={toColorInputHex(selectedNodes[0].style?.fill, '#1e293b')}
                  onChange={e => {
                    const newFill = e.target.value;
                    batchUpdateSelectedNodes(n => ({
                      ...n,
                      style: { ...n.style, fill: newFill },
                    }));
                  }}
                  className="w-5 h-5 rounded cursor-pointer border-0 p-0 bg-transparent"
                />
                <input
                  type="text"
                  disabled={isReadOnly}
                  placeholder="#1e293b"
                  value={selectedNodes[0].style?.fill || ''}
                  onChange={e => {
                    const newFill = e.target.value;
                    batchUpdateSelectedNodes(n => ({
                      ...n,
                      style: { ...n.style, fill: newFill },
                    }));
                  }}
                  className="w-full bg-transparent text-[11px] font-mono text-slate-200 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="text-[10px] text-slate-400 block mb-1">Border Color</label>
              <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded p-1">
                <input
                  type="color"
                  disabled={isReadOnly}
                  value={toColorInputHex(selectedNodes[0].style?.stroke, '#0284c7')}
                  onChange={e => {
                    const newStroke = e.target.value;
                    batchUpdateSelectedNodes(n => ({
                      ...n,
                      style: { ...n.style, stroke: newStroke },
                    }));
                  }}
                  className="w-5 h-5 rounded cursor-pointer border-0 p-0 bg-transparent"
                />
                <input
                  type="text"
                  disabled={isReadOnly}
                  placeholder="#0284c7"
                  value={selectedNodes[0].style?.stroke || ''}
                  onChange={e => {
                    const newStroke = e.target.value;
                    batchUpdateSelectedNodes(n => ({
                      ...n,
                      style: { ...n.style, stroke: newStroke },
                    }));
                  }}
                  className="w-full bg-transparent text-[11px] font-mono text-slate-200 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Border Width & Style */}
          <div className="space-y-2">
            <div>
              <label className="text-[10px] text-slate-400 block mb-1">Border Width</label>
              <div className="grid grid-cols-3 gap-1.5">
                {[1, 2, 4].map(w => (
                  <button
                    key={w}
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => {
                      batchUpdateSelectedNodes(n => ({
                        ...n,
                        style: { ...n.style, strokeWidth: w },
                      }));
                    }}
                    className={`py-1 text-xs font-mono rounded border cursor-pointer transition-colors ${
                      (selectedNodes[0].style?.strokeWidth || 2) === w
                        ? 'bg-sky-500/20 border-sky-500 text-sky-300 font-bold'
                        : 'bg-slate-950 border-slate-800 hover:border-slate-700 text-slate-400'
                    }`}
                  >
                    {w}px
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[10px] text-slate-400 block mb-1">Border Style</label>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'solid', label: 'Solid', dash: undefined },
                  { id: 'dashed', label: 'Dashed', dash: '5 5' },
                  { id: 'dotted', label: 'Dotted', dash: '2 2' },
                ].map(s => (
                  <button
                    key={s.id}
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => {
                      batchUpdateSelectedNodes(n => ({
                        ...n,
                        style: { ...n.style, strokeDasharray: s.dash },
                      }));
                    }}
                    className={`py-1 text-xs rounded border cursor-pointer transition-colors ${
                      (selectedNodes[0].style?.strokeDasharray || undefined) === s.dash
                        ? 'bg-sky-500/20 border-sky-500 text-sky-300 font-bold'
                        : 'bg-slate-950 border-slate-800 hover:border-slate-700 text-slate-400'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Reset Style Button */}
          <div>
            <button
              type="button"
              disabled={isReadOnly}
              onClick={() => {
                batchUpdateSelectedNodes(n => ({
                  ...n,
                  style: {
                    ...n.style,
                    fill: undefined,
                    stroke: undefined,
                    textColor: undefined,
                    gradient: undefined,
                    strokeWidth: undefined,
                    strokeDasharray: undefined,
                  },
                }));
              }}
              className="w-full py-1.5 px-3 rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-900 text-slate-400 hover:text-slate-200 text-xs font-mono flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Default Colors ({selectedNodes.length} Nodes)</span>
            </button>
          </div>

          {/* Alignment Tools */}
          <div className="p-3 rounded-xl border border-slate-800 bg-slate-950/60 space-y-2">
            <span className="text-[10px] font-mono text-slate-400 font-semibold uppercase block">
              Align Selected Nodes
            </span>
            <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono">
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  const minX = Math.min(...selectedNodes.map(n => n.x));
                  batchUpdateSelectedNodes(n => ({ ...n, x: minX }));
                }}
                className="py-1 px-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-center cursor-pointer transition-colors"
                title="Align all selected nodes to left edge"
              >
                Align Left
              </button>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  const avgX = selectedNodes.reduce((acc, n) => acc + n.x + n.width / 2, 0) / selectedNodes.length;
                  batchUpdateSelectedNodes(n => ({ ...n, x: Math.round(avgX - n.width / 2) }));
                }}
                className="py-1 px-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-center cursor-pointer transition-colors"
                title="Align all selected nodes to center horizontally"
              >
                Center X
              </button>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  const maxRight = Math.max(...selectedNodes.map(n => n.x + n.width));
                  batchUpdateSelectedNodes(n => ({ ...n, x: maxRight - n.width }));
                }}
                className="py-1 px-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-center cursor-pointer transition-colors"
                title="Align all selected nodes to right edge"
              >
                Align Right
              </button>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  const minY = Math.min(...selectedNodes.map(n => n.y));
                  batchUpdateSelectedNodes(n => ({ ...n, y: minY }));
                }}
                className="py-1 px-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-center cursor-pointer transition-colors"
                title="Align all selected nodes to top edge"
              >
                Align Top
              </button>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  const avgY = selectedNodes.reduce((acc, n) => acc + n.y + n.height / 2, 0) / selectedNodes.length;
                  batchUpdateSelectedNodes(n => ({ ...n, y: Math.round(avgY - n.height / 2) }));
                }}
                className="py-1 px-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-center cursor-pointer transition-colors"
                title="Align all selected nodes to center vertically"
              >
                Center Y
              </button>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  const maxBottom = Math.max(...selectedNodes.map(n => n.y + n.height));
                  batchUpdateSelectedNodes(n => ({ ...n, y: maxBottom - n.height }));
                }}
                className="py-1 px-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-center cursor-pointer transition-colors"
                title="Align all selected nodes to bottom edge"
              >
                Align Bottom
              </button>
            </div>
          </div>

          {/* Delete Batch Button */}
          {!isReadOnly && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  if (onDeleteNodes) {
                    onDeleteNodes(selectedNodes.map(n => n.id));
                  } else {
                    selectedNodes.forEach(n => onDeleteNode(n.id));
                  }
                }}
                className="w-full py-2 px-3 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete Selected ({selectedNodes.length} Nodes)</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!selectedNode) {
    // Do not display properties for page architecture when no node is selected
    return null;
  }

  const isReadOnly = userRole === 'viewer';
  const isReviewer = userRole === 'reviewer';

  // Documentation updater helper
  const updateDocs = (partial: Partial<NonNullable<DiagramNode['documentation']>>) => {
    const currentDocs = selectedNode.documentation || {
      description: '',
      tags: [],
      status: 'draft',
    };
    const nextData =
      partial.description !== undefined && selectedNode.data?.description !== undefined
        ? { ...selectedNode.data, description: partial.description }
        : selectedNode.data;
    onUpdateNode({
      ...selectedNode,
      ...(nextData !== selectedNode.data ? { data: nextData } : {}),
      documentation: {
        ...currentDocs,
        ...partial,
        lastEditedBy: 'Current User',
        lastEditedAt: new Date().toISOString(),
      },
    });
  };

  // Add Sticky note
  const handleAddSticky = () => {
    if (!newStickyText.trim()) return;
    const notes = selectedNode.stickyNotes || [];
    const newNote: StickyNote = {
      id: `sn-${Date.now()}`,
      text: newStickyText.trim(),
      color: stickyColor,
      author: 'You',
      updatedAt: 'Just now',
    };
    onUpdateNode({
      ...selectedNode,
      stickyNotes: [...notes, newNote],
    });
    setNewStickyText('');
  };

  // Remove Sticky Note
  const handleRemoveSticky = (id: string) => {
    const notes = selectedNode.stickyNotes || [];
    onUpdateNode({
      ...selectedNode,
      stickyNotes: notes.filter(n => n.id !== id),
    });
  };

  // Add Comment
  const handleAddComment = () => {
    if (!newCommentText.trim()) return;
    const comments = selectedNode.comments || [];
    const newComment: Comment = {
      id: `comm-${Date.now()}`,
      author: userRole === 'admin' ? 'Sarah Chen (Admin)' : 'You',
      authorColor: userRole === 'admin' ? '#3b82f6' : '#10b981',
      text: newCommentText.trim(),
      createdAt: 'Just now',
    };
    onUpdateNode({
      ...selectedNode,
      comments: [...comments, newComment],
    });
    setNewCommentText('');
  };

  // Add External URL Link (Change 4)
  const handleAddLink = () => {
    if (!newUrlInput.trim()) return;
    const currentLinks = selectedNode.links || [];
    const newLink: NodeUrlLink = {
      id: `link-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      url: newUrlInput.trim(),
      label: newUrlLabel.trim() || newUrlInput.trim().replace(/^https?:\/\//, '').split('/')[0] || 'Link',
    };
    onUpdateNode({
      ...selectedNode,
      links: [...currentLinks, newLink],
    });
    setNewUrlInput('');
    setNewUrlLabel('');
  };

  // Remove External URL Link
  const handleRemoveLink = (linkId: string) => {
    const currentLinks = selectedNode.links || [];
    onUpdateNode({
      ...selectedNode,
      links: currentLinks.filter(l => l.id !== linkId),
    });
  };

  return (
    <div className={`w-80 h-full border-l flex flex-col select-none transition-colors duration-150 ${themeDef.sidebarClass}`}>
      {/* Inspector Header */}
      <div className={`p-3 border-b flex items-center justify-between ${themeDef.isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <div className="flex items-center gap-2 truncate">
          <div className="w-2.5 h-2.5 rounded-full bg-blue-500" />
          <span className={`text-xs font-bold truncate ${themeDef.isDark ? 'text-slate-100' : 'text-slate-900'}`}>{selectedNode.label}</span>
        </div>
        <button
          onClick={onClose}
          className={`p-1.5 rounded cursor-pointer transition-colors ${
            themeDef.isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-slate-200' : 'hover:bg-slate-100 text-slate-500 hover:text-slate-800'
          }`}
          title="Close Inspector"
          aria-label="Close properties panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation Tabs */}
      <div className={`flex items-center border-b text-xs ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-100/90'}`}>
        <button
          onClick={() => setActiveTab('props')}
          className={`flex-1 py-2 text-center border-b-2 font-medium cursor-pointer transition-colors ${
            activeTab === 'props'
              ? isDark
                ? 'border-blue-500 text-blue-400 bg-slate-900/60 font-semibold'
                : 'border-blue-600 text-blue-700 bg-white font-bold shadow-xs'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-600 hover:text-slate-900 font-semibold hover:bg-slate-200/50'
          }`}
        >
          Properties
        </button>
        <button
          onClick={() => setActiveTab('docs')}
          className={`flex-1 py-2 text-center border-b-2 font-medium cursor-pointer transition-colors ${
            activeTab === 'docs'
              ? isDark
                ? 'border-blue-500 text-blue-400 bg-slate-900/60 font-semibold'
                : 'border-blue-600 text-blue-700 bg-white font-bold shadow-xs'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-600 hover:text-slate-900 font-semibold hover:bg-slate-200/50'
          }`}
        >
          Docs &amp; Notes
        </button>
        <button
          onClick={() => setActiveTab('comments')}
          className={`flex-1 py-2 text-center border-b-2 font-medium cursor-pointer transition-colors ${
            activeTab === 'comments'
              ? isDark
                ? 'border-blue-500 text-blue-400 bg-slate-900/60 font-semibold'
                : 'border-blue-600 text-blue-700 bg-white font-bold shadow-xs'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-600 hover:text-slate-900 font-semibold hover:bg-slate-200/50'
          }`}
        >
          Comments
        </button>
        <button
          onClick={() => setActiveTab('group')}
          className={`flex-1 py-2 text-center border-b-2 font-medium cursor-pointer transition-colors ${
            activeTab === 'group'
              ? isDark
                ? 'border-blue-500 text-blue-400 bg-slate-900/60 font-semibold'
                : 'border-blue-600 text-blue-700 bg-white font-bold shadow-xs'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-600 hover:text-slate-900 font-semibold hover:bg-slate-200/50'
          }`}
        >
          Hierarchy
        </button>
      </div>

      {/* Tab 1: Properties */}
      {activeTab === 'props' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 text-xs">
          <div>
            <label className={`text-[10px] uppercase font-mono block mb-1 ${isDark ? 'text-slate-400' : 'text-slate-600 font-semibold'}`}>Node Title / Label</label>
            {selectedNode.type === 'uml-sequence-lifeline' ? (
              <textarea
                rows={2}
                disabled={isReadOnly}
                value={selectedNode.label}
                onChange={e => onUpdateNode({ ...selectedNode, label: e.target.value })}
                placeholder={'Participant\nName'}
                className={`w-full border rounded p-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-50 resize-y ${
                  isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900 shadow-2xs'
                }`}
              />
            ) : (
              <input
                type="text"
                disabled={isReadOnly}
                value={selectedNode.label}
                onChange={e => onUpdateNode({ ...selectedNode, label: e.target.value })}
                className={`w-full border rounded p-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-50 ${
                  isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900 shadow-2xs'
                }`}
              />
            )}
          </div>

          {/* Sticky Note Color Switcher (Change 2: Customizable Note Colors) */}
          {selectedNode.type === 'sticky-note' && (
            <div className={`p-3 rounded-xl space-y-2 ${isDark ? 'bg-amber-500/10 border border-amber-500/30' : 'bg-amber-50/80 border border-amber-200 shadow-2xs'}`}>
              <label className={`text-[10px] uppercase font-mono font-bold block ${isDark ? 'text-amber-300' : 'text-amber-900'}`}>
                Sticky Note Color Preset
              </label>
              <div className="grid grid-cols-6 gap-1.5">
                {[
                  { name: 'Yellow', fill: '#fef08a', stroke: '#eab308', text: '#713f12' },
                  { name: 'Pink', fill: '#fce7f3', stroke: '#f472b6', text: '#831843' },
                  { name: 'Green', fill: '#dcfce7', stroke: '#4ade80', text: '#14532d' },
                  { name: 'Blue', fill: '#e0f2fe', stroke: '#38bdf8', text: '#0c4a6e' },
                  { name: 'Purple', fill: '#f3e8ff', stroke: '#c084fc', text: '#581c87' },
                  { name: 'Orange', fill: '#ffedd5', stroke: '#fb923c', text: '#7c2d12' },
                ].map(col => (
                  <button
                    key={col.name}
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => {
                      onUpdateNode({
                        ...selectedNode,
                        style: {
                          ...selectedNode.style,
                          fill: col.fill,
                          stroke: col.stroke,
                          textColor: col.text,
                        },
                        data: {
                          ...selectedNode.data,
                          color: col.name.toLowerCase(),
                        },
                      });
                    }}
                    className="h-7 rounded border border-black/20 hover:scale-105 transition-all cursor-pointer shadow-xs"
                    style={{ backgroundColor: col.fill, borderColor: col.stroke }}
                    title={`${col.name} Note`}
                  />
                ))}
              </div>

              {/* Sticky Note Font Style & Typography */}
              {(() => {
                const resolvedFont = resolveStickyFont(selectedNode.style, selectedNode.data);
                return (
                  <div className={`pt-2.5 border-t ${isDark ? 'border-amber-500/20' : 'border-amber-200'} space-y-2`}>
                    <div className="flex items-center justify-between">
                      <label className={`text-[10px] uppercase font-mono font-bold flex items-center gap-1 ${isDark ? 'text-amber-300' : 'text-amber-900'}`}>
                        <Type className="w-3 h-3 text-amber-500" />
                        <span>Font Style &amp; Typography</span>
                      </label>
                      <span className={`text-[9px] font-mono ${isDark ? 'text-amber-400/80' : 'text-amber-800/80'}`}>
                        {resolvedFont.fontFamilyName} · {resolvedFont.sizeId.toUpperCase()}
                      </span>
                    </div>

                    {/* Font Families */}
                    <div className="grid grid-cols-5 gap-1">
                      {STICKY_FONT_FAMILIES.map(family => {
                        const isSelectedFamily = resolvedFont.familyId === family.id;
                        return (
                          <button
                            key={family.id}
                            type="button"
                            disabled={isReadOnly}
                            onClick={() => {
                              onUpdateNode({
                                ...selectedNode,
                                style: {
                                  ...selectedNode.style,
                                  fontFamily: family.cssFamily,
                                },
                                data: {
                                  ...selectedNode.data,
                                  fontPreset: family.id,
                                },
                              });
                            }}
                            className={`px-1 py-1.5 rounded-lg border text-center transition-all cursor-pointer flex flex-col items-center justify-center min-h-[46px] ${
                              isSelectedFamily
                                ? isDark
                                  ? 'bg-amber-500/25 border-amber-400 text-amber-200 shadow-sm ring-1 ring-amber-400/60'
                                  : 'bg-amber-100 border-amber-500 text-amber-950 font-bold shadow-xs ring-1 ring-amber-500/50'
                                : isDark
                                  ? 'bg-slate-950/60 border-slate-800 text-slate-300 hover:bg-slate-900 hover:border-slate-700'
                                  : 'bg-white/80 border-amber-200/80 text-slate-700 hover:bg-amber-50/60 hover:border-amber-300'
                            }`}
                            title={`${family.name}: ${family.description}`}
                          >
                            <span
                              className="text-[13px] leading-tight truncate max-w-full"
                              style={{ fontFamily: family.cssFamily }}
                            >
                              Aa
                            </span>
                            <span className="text-[8.5px] font-medium leading-none opacity-80 mt-1 truncate max-w-full">
                              {family.shortLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Size & Weight Controls */}
                    <div className="flex items-center justify-between gap-1.5 pt-0.5">
                      <div className="flex items-center gap-1">
                        <span className={`text-[9px] uppercase font-mono font-semibold mr-0.5 ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                          Size:
                        </span>
                        <div
                          className="flex rounded-md p-0.5 border gap-0.5"
                          style={{
                            backgroundColor: isDark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.06)',
                            borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
                          }}
                        >
                          {STICKY_FONT_SIZES.map(s => {
                            const isSelectedSize = resolvedFont.sizeId === s.id;
                            return (
                              <button
                                key={s.id}
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => {
                                  onUpdateNode({
                                    ...selectedNode,
                                    style: {
                                      ...selectedNode.style,
                                      fontSize: s.baseSizePx,
                                    },
                                    data: {
                                      ...selectedNode.data,
                                      fontSizePreset: s.id,
                                    },
                                  });
                                }}
                                className={`w-5 h-5 rounded text-[9.5px] font-mono font-bold flex items-center justify-center transition-colors cursor-pointer ${
                                  isSelectedSize
                                    ? isDark
                                      ? 'bg-amber-500 text-slate-950 shadow-xs'
                                      : 'bg-amber-600 text-white shadow-xs'
                                    : 'opacity-70 hover:opacity-100'
                                }`}
                                title={`Font size: ${s.title}`}
                              >
                                {s.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Bold & Italic toggles */}
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isReadOnly}
                          onClick={() => {
                            const nextBold = !resolvedFont.isBold;
                            onUpdateNode({
                              ...selectedNode,
                              style: {
                                ...selectedNode.style,
                                fontWeight: nextBold ? 'bold' : 'normal',
                              },
                              data: {
                                ...selectedNode.data,
                                isBold: nextBold,
                              },
                            });
                          }}
                          className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold transition-all cursor-pointer border ${
                            resolvedFont.isBold
                              ? isDark
                                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-xs'
                                : 'bg-amber-600 text-white border-amber-700 shadow-xs'
                              : isDark
                                ? 'bg-slate-950/70 border-slate-800 text-slate-300 hover:bg-slate-800'
                                : 'bg-white border-amber-200 text-slate-700 hover:bg-amber-50'
                          }`}
                          title={resolvedFont.isBold ? 'Unbold text' : 'Bold text'}
                        >
                          <Bold className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={isReadOnly}
                          onClick={() => {
                            const nextItalic = !resolvedFont.isItalic;
                            onUpdateNode({
                              ...selectedNode,
                              style: {
                                ...selectedNode.style,
                                fontStyle: nextItalic ? 'italic' : 'normal',
                              },
                              data: {
                                ...selectedNode.data,
                                isItalic: nextItalic,
                              },
                            });
                          }}
                          className={`w-6 h-6 rounded flex items-center justify-center text-xs italic transition-all cursor-pointer border ${
                            resolvedFont.isItalic
                              ? isDark
                                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-xs'
                                : 'bg-amber-600 text-white border-amber-700 shadow-xs'
                              : isDark
                                ? 'bg-slate-950/70 border-slate-800 text-slate-300 hover:bg-slate-800'
                                : 'bg-white border-amber-200 text-slate-700 hover:bg-amber-50'
                          }`}
                          title={resolvedFont.isItalic ? 'Remove italic' : 'Italic text'}
                        >
                          <Italic className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Direct Docs & Notes Content for Sticky Note (Change 4) */}
              <div className={`pt-2 border-t ${isDark ? 'border-amber-500/20' : 'border-amber-200'}`}>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className={`text-[10px] uppercase font-mono font-bold ${isDark ? 'text-amber-300' : 'text-amber-900'}`}>
                    Docs &amp; Notes Text
                  </label>
                  {!isReadOnly && (
                    <span className={`text-[9px] font-mono ${isDark ? 'text-amber-400/75' : 'text-amber-800/80'}`}>
                      Select word + color
                    </span>
                  )}
                </div>
                {!isReadOnly && (
                  <div className={`flex items-center flex-wrap gap-1.5 mb-1.5 px-2 py-1.5 rounded-lg border ${
                    isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-white/90 border-amber-200'
                  }`}>
                    <span className={`text-[9px] uppercase font-mono font-semibold mr-0.5 ${
                      isDark ? 'text-slate-400' : 'text-slate-600'
                    }`}>
                      Word:
                    </span>
                    {WORD_COLOR_PALETTE.map(swatch => (
                      <button
                        key={swatch.key}
                        type="button"
                        onMouseDown={e => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onClick={() => handleApplyInspectorStickyWordColor(swatch.key)}
                        className="w-4 h-4 rounded-full border border-black/30 hover:scale-115 transition-transform cursor-pointer shadow-2xs"
                        style={{ backgroundColor: swatch.swatchHex }}
                        title={`Color selected word ${swatch.label} (or place cursor on a word)`}
                      />
                    ))}
                    <button
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={() => handleApplyInspectorStickyWordColor(null)}
                      className={`ml-auto px-1.5 py-0.5 rounded text-[9px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                          : 'bg-amber-100 hover:bg-amber-200 text-amber-900'
                      }`}
                      title="Remove color from selected word"
                    >
                      <Eraser className="w-2.5 h-2.5" />
                      <span>Clear</span>
                    </button>
                  </div>
                )}
                <textarea
                  ref={stickyDocsTextareaRef}
                  rows={4}
                  disabled={isReadOnly}
                  value={selectedNode.documentation?.description || ''}
                  onChange={e => {
                    const desc = e.target.value;
                    const currentDocs = selectedNode.documentation || {
                      description: '',
                      tags: ['Notes'],
                      status: 'draft',
                    };
                    const nextData =
                      selectedNode.data?.description !== undefined
                        ? { ...selectedNode.data, description: desc }
                        : selectedNode.data;
                    onUpdateNode({
                      ...selectedNode,
                      ...(nextData !== selectedNode.data ? { data: nextData } : {}),
                      documentation: { ...currentDocs, description: desc },
                    });
                  }}
                  placeholder="Enter docs, commentary, and notes to show on this sticky note..."
                  style={{
                    fontFamily: resolveStickyFont(selectedNode.style, selectedNode.data).cssFamily,
                    fontSize: `${resolveStickyFont(selectedNode.style, selectedNode.data).bodyFontSizePx}px`,
                    lineHeight: resolveStickyFont(selectedNode.style, selectedNode.data).lineHeight,
                    fontWeight: resolveStickyFont(selectedNode.style, selectedNode.data).isBold ? 'bold' : 'normal',
                    fontStyle: resolveStickyFont(selectedNode.style, selectedNode.data).isItalic ? 'italic' : 'normal',
                  }}
                  className={`w-full border rounded p-2 focus:outline-none focus:border-amber-500 disabled:opacity-50 leading-relaxed ${
                    isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-amber-300 text-slate-900 shadow-2xs'
                  }`}
                />

                {/* Table Quick Insert & Formatting */}
                {!isReadOnly && (
                  <div className={`mt-2 pt-2 border-t ${isDark ? 'border-amber-500/20' : 'border-amber-200'} space-y-1.5`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-[10px] uppercase font-mono font-bold flex items-center gap-1 ${
                        isDark ? 'text-amber-300' : 'text-amber-900'
                      }`}>
                        <TableIcon className="w-3 h-3 text-amber-500" />
                        <span>Tables &amp; Formats</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowInspectorTableTools(v => !v)}
                        className={`px-2 py-0.5 rounded text-[9.5px] font-semibold flex items-center gap-1 cursor-pointer transition-colors border ${
                          showInspectorTableTools
                            ? 'bg-amber-500 text-slate-950 border-amber-600'
                            : isDark
                            ? 'bg-slate-850 border-slate-700 text-slate-300 hover:text-white'
                            : 'bg-amber-100 border-amber-300 text-amber-900 hover:bg-amber-200'
                        }`}
                      >
                        <span>{showInspectorTableTools ? 'Hide Formatter' : 'Table Formatter'}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {[
                        { label: '+ Status Table', type: 'status' as const },
                        { label: '+ Metrics', type: 'metrics' as const },
                        { label: '+ Pricing', type: 'pricing' as const },
                        { label: '+ 2x2 Grid', type: 'blank' as const },
                      ].map(t => (
                        <button
                          key={t.type}
                          type="button"
                          onClick={() => {
                            const curDesc = selectedNode.documentation?.description || '';
                            const textarea = stickyDocsTextareaRef.current;
                            const selStart = textarea?.selectionStart ?? curDesc.length;
                            const selEnd = textarea?.selectionEnd ?? curDesc.length;
                            const { nextText } = insertTableIntoText(curDesc, selStart, selEnd, t.type);

                            const currentDocs = selectedNode.documentation || {
                              description: '',
                              tags: ['Notes'],
                              status: 'draft',
                            };
                            onUpdateNode({
                              ...selectedNode,
                              documentation: { ...currentDocs, description: nextText },
                              ...(selectedNode.data?.description !== undefined
                                ? { data: { ...selectedNode.data, description: nextText } }
                                : {}),
                            });
                          }}
                          className={`px-1.5 py-0.5 text-[9px] font-mono rounded flex items-center gap-0.5 transition-colors cursor-pointer border ${
                            isDark
                              ? 'bg-amber-950/40 hover:bg-amber-900/60 text-amber-300 border-amber-800/60'
                              : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                          }`}
                        >
                          <Plus className="w-2.5 h-2.5" />
                          <span>{t.label}</span>
                        </button>
                      ))}
                    </div>

                    {showInspectorTableTools && (
                      <div className="pt-1.5">
                        <StickyTableTools
                          currentText={selectedNode.documentation?.description || ''}
                          cursorStart={stickyDocsTextareaRef.current?.selectionStart ?? 0}
                          cursorEnd={stickyDocsTextareaRef.current?.selectionEnd ?? 0}
                          onUpdateText={nextText => {
                            const currentDocs = selectedNode.documentation || {
                              description: '',
                              tags: ['Notes'],
                              status: 'draft',
                            };
                            onUpdateNode({
                              ...selectedNode,
                              documentation: { ...currentDocs, description: nextText },
                              ...(selectedNode.data?.description !== undefined
                                ? { data: { ...selectedNode.data, description: nextText } }
                                : {}),
                            });
                          }}
                          isDark={isDark}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* External URL Links Management Section (Change 4: Labeled URLs opening in new tab) */}
          <div className={`p-3 rounded-xl space-y-2.5 border ${
            isDark ? 'bg-sky-950/20 border-sky-500/30' : 'bg-sky-50/80 border-sky-200 shadow-2xs'
          }`}>
            <div className="flex items-center justify-between">
              <div className={`flex items-center gap-1.5 font-bold text-xs ${
                isDark ? 'text-sky-300' : 'text-sky-900'
              }`}>
                <Link2 className="w-3.5 h-3.5 text-sky-500" />
                <span>External URL Links ({(selectedNode.links || []).length})</span>
              </div>
            </div>

            {/* List of current links */}
            {(selectedNode.links || []).length > 0 ? (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {selectedNode.links!.map(link => (
                  <div
                    key={link.id}
                    className={`p-2 rounded-lg border flex items-center justify-between gap-2 ${
                      isDark ? 'bg-slate-950/90 border-slate-800' : 'bg-white border-sky-200 shadow-2xs'
                    }`}
                  >
                    <div className="truncate min-w-0 flex-1">
                      <div className={`font-semibold text-xs truncate flex items-center gap-1 ${
                        isDark ? 'text-sky-200' : 'text-sky-800'
                      }`}>
                        <span>{link.label}</span>
                      </div>
                      <div className={`text-[10px] font-mono truncate ${
                        isDark ? 'text-slate-400' : 'text-slate-600'
                      }`}>
                        {link.url}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isWorkspaceExampleUrl(link.url) ? (
                        <button
                          type="button"
                          onClick={() => openExampleFilePreview(link.url, link.label)}
                          className="p-1 rounded bg-emerald-600/30 hover:bg-emerald-500 text-emerald-200 hover:text-white cursor-pointer transition-colors"
                          title="View or download companion example file"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <a
                          href={resolveLinkHref(link.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1 rounded bg-sky-600/30 hover:bg-sky-500 text-sky-200 hover:text-white cursor-pointer transition-colors"
                          title="Open in new tab"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleRemoveLink(link.id)}
                          className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer transition-colors"
                          title="Remove link"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                Attach labeled links to this node. Clicking a link opens it in a new browser tab.
              </p>
            )}

            {/* Add new link form */}
            {!isReadOnly && (
              <div className={`pt-2 border-t space-y-1.5 ${isDark ? 'border-slate-800/80' : 'border-sky-200'}`}>
                <span className={`text-[10px] font-mono uppercase font-semibold block ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                  Add URL Link
                </span>
                <input
                  type="text"
                  placeholder="URL (e.g. https://example.com/docs)"
                  value={newUrlInput}
                  onChange={e => setNewUrlInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handleAddLink();
                  }}
                  className={`w-full border rounded px-2 py-1 text-xs focus:outline-none focus:border-sky-500 ${
                    isDark ? 'bg-slate-950 border-slate-800 text-slate-200 placeholder:text-slate-600' : 'bg-white border-slate-300 text-slate-800 placeholder:text-slate-400 shadow-2xs'
                  }`}
                />
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    placeholder="Label (e.g. Architecture RFC)"
                    value={newUrlLabel}
                    onChange={e => setNewUrlLabel(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') handleAddLink();
                    }}
                    className="flex-1 bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddLink}
                    disabled={!newUrlInput.trim()}
                    className="px-3 py-1 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:hover:bg-sky-600 text-white font-medium rounded text-xs cursor-pointer transition-colors flex items-center gap-1 shadow-sm"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Prominent Child Diagrams Card in Properties Tab (1-Click Navigate) */}
          {(() => {
            const childDiagrams = getNodeChildDiagrams(selectedNode);
            return (
              <div className="p-2.5 rounded-xl bg-purple-950/30 border border-purple-500/40 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-purple-300 font-bold text-xs">
                    <FolderTree className="w-3.5 h-3.5 text-purple-400" />
                    <span>Child Diagrams ({childDiagrams.length})</span>
                  </div>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => onOpenChildDiagramModal?.(selectedNode)}
                      className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-semibold cursor-pointer transition-colors flex items-center gap-1 shadow-sm"
                    >
                      <Plus className="w-3 h-3" />
                      <span>+ Add Child</span>
                    </button>
                  )}
                </div>

                {childDiagrams.length === 0 ? (
                  <div className="flex items-center justify-between text-[11px] text-slate-400 py-1">
                    <span>Break down this node into a sub-diagram.</span>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => onOpenChildDiagramModal?.(selectedNode)}
                        className="text-purple-400 hover:text-purple-300 font-semibold cursor-pointer"
                      >
                        Create
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {childDiagrams.map((child, idx) => (
                      <div
                        key={child.id || child.filename || idx}
                        className="p-2 rounded-lg bg-slate-950/90 border border-purple-500/30 flex items-center justify-between gap-1.5"
                      >
                        <div className="truncate min-w-0 flex-1">
                          <div className="font-bold text-purple-200 text-xs truncate flex items-center gap-1">
                            <span>{child.title || child.filename}</span>
                            {child.diagramType && (
                              <span className="text-[8px] uppercase font-mono px-1 py-0.2 bg-purple-500/20 text-purple-300 rounded border border-purple-500/30 shrink-0">
                                {child.diagramType}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 truncate">{child.filename}</div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onNavigateChildDiagram?.(child.filename)}
                            className="px-2.5 py-1 bg-purple-600 hover:bg-purple-500 text-white rounded text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1 shadow-md shadow-purple-600/30"
                            title={`Navigate to ${child.title || child.filename}`}
                          >
                            <span>Open</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() => {
                                if (onUnlinkChildDiagram) {
                                  onUnlinkChildDiagram(selectedNode.id, child.filename);
                                } else {
                                  const nextChildren = childDiagrams.filter(c => c.filename !== child.filename);
                                  const primary = nextChildren[0];
                                  onUpdateNode({
                                    ...selectedNode,
                                    childDiagrams: nextChildren,
                                    childDiagramFilename: primary ? primary.filename : undefined,
                                    childDiagramTitle: primary ? primary.title : undefined,
                                    childDiagramType: primary ? primary.diagramType : undefined,
                                  });
                                }
                              }}
                              className="p-1 rounded bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 hover:text-rose-100 cursor-pointer"
                              title="Unlink this child diagram"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Node Appearance & Color Palette (Universal for Mindmap, Flowchart, and all nodes) */}
          <div className="pt-2 border-t border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-[10px] uppercase font-mono text-slate-400 font-bold flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-blue-400" />
                <span>Appearance &amp; Colors</span>
              </label>
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  onUpdateNode({
                    ...selectedNode,
                    style: {
                      ...selectedNode.style,
                      fill: undefined,
                      stroke: undefined,
                      textColor: undefined,
                      rounded: undefined,
                    },
                  });
                }}
                className="text-[9px] font-mono text-slate-500 hover:text-slate-300 cursor-pointer"
                title="Reset to default node colors"
              >
                Reset Default
              </button>
            </div>

            {/* Extended Color Palettes (Pastel & Vibrant Collections - 24 Options) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono text-slate-400 font-semibold">Color Palettes</span>
                <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[9px] font-mono">
                  <button
                    type="button"
                    onClick={() => setPaletteCategory('pastel')}
                    className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                      paletteCategory === 'pastel'
                        ? 'bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Pastels (12)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaletteCategory('vibrant')}
                    className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                      paletteCategory === 'vibrant'
                        ? 'bg-blue-500/20 text-blue-300 font-bold border border-blue-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Vibrant (12)
                  </button>
                </div>
              </div>

              {/* Swatch Grid */}
              <div className="grid grid-cols-4 gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                {(paletteCategory === 'pastel' ? PASTEL_COLOR_PALETTES : VIBRANT_COLOR_PALETTES).map(p => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => {
                      onUpdateNode({
                        ...selectedNode,
                        style: {
                          ...selectedNode.style,
                          fill: p.fill,
                          stroke: p.stroke,
                          textColor: p.textColor,
                        },
                      });
                    }}
                    className="p-1 rounded-md border border-slate-700/80 hover:scale-105 transition-all flex items-center gap-1 text-left cursor-pointer shadow-xs group"
                    style={{ backgroundColor: p.fill }}
                    title={`${p.name} (Fill: ${p.fill}, Border: ${p.stroke})`}
                  >
                    <div
                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/20"
                      style={{ backgroundColor: p.stroke }}
                    />
                    <span
                      className="text-[9px] font-semibold truncate leading-none"
                      style={{ color: p.textColor }}
                    >
                      {p.name.replace('Pastel ', '')}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Gradual Darkening Gradient Toggle Option */}
            <div className="pt-1">
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  onUpdateNode({
                    ...selectedNode,
                    style: {
                      ...selectedNode.style,
                      gradient: !selectedNode.style?.gradient,
                    },
                  });
                }}
                className={`w-full p-2 rounded-lg border text-left transition-all cursor-pointer flex items-center justify-between ${
                  selectedNode.style?.gradient
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/50'
                    : 'border-slate-800 bg-slate-950 hover:border-slate-700 text-slate-300'
                }`}
                title="When enabled, the node background gradually darkens from top to bottom"
              >
                <div className="flex items-center gap-2">
                  <div
                    className="w-5 h-5 rounded border border-white/20 shadow-sm shrink-0"
                    style={{
                      background: 'linear-gradient(180deg, #38bdf8 0%, #0369a1 100%)',
                    }}
                  />
                  <div>
                    <div className="font-semibold text-xs text-slate-100">Gradual Darkening Fill</div>
                    <div className="text-[10px] text-slate-400">Darkens smoothly toward the bottom of the node</div>
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                  selectedNode.style?.gradient ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'
                }`}>
                  {selectedNode.style?.gradient ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            {/* Custom Color Pickers */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Fill Background</label>
                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded p-1">
                  <input
                    type="color"
                    disabled={isReadOnly}
                    value={toColorInputHex(selectedNode.style?.fill, '#1e293b')}
                    onChange={e => {
                      onUpdateNode({
                        ...selectedNode,
                        style: {
                          ...selectedNode.style,
                          fill: e.target.value,
                        },
                      });
                    }}
                    className="w-5 h-5 rounded cursor-pointer border-0 p-0 bg-transparent"
                  />
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={selectedNode.style?.fill || ''}
                    placeholder="#1e293b"
                    onChange={e => {
                      onUpdateNode({
                        ...selectedNode,
                        style: {
                          ...selectedNode.style,
                          fill: e.target.value,
                        },
                      });
                    }}
                    className="w-full bg-transparent text-[11px] font-mono text-slate-200 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Border / Stroke</label>
                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded p-1">
                  <input
                    type="color"
                    disabled={isReadOnly}
                    value={toColorInputHex(selectedNode.style?.stroke, '#3b82f6')}
                    onChange={e => {
                      onUpdateNode({
                        ...selectedNode,
                        style: {
                          ...selectedNode.style,
                          stroke: e.target.value,
                        },
                      });
                    }}
                    className="w-5 h-5 rounded cursor-pointer border-0 p-0 bg-transparent"
                  />
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={selectedNode.style?.stroke || ''}
                    placeholder="#3b82f6"
                    onChange={e => {
                      onUpdateNode({
                        ...selectedNode,
                        style: {
                          ...selectedNode.style,
                          stroke: e.target.value,
                        },
                      });
                    }}
                    className="w-full bg-transparent text-[11px] font-mono text-slate-200 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Corner Radius (Rounded Pill for Mindmaps vs Square) */}
            <div>
              <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                <span>Corner Rounding</span>
                <span className="font-mono text-sky-400">
                  {selectedNode.style?.rounded !== undefined
                    ? `${selectedNode.style.rounded}px`
                    : selectedNode.type === 'mindmap-node'
                    ? 'Pill (Mindmap)'
                    : '8px (Default)'}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {[
                  { label: 'Square (0)', val: 0 },
                  { label: 'Slight (6px)', val: 6 },
                  { label: 'Medium (12px)', val: 12 },
                  { label: 'Pill / Oval', val: 9999 },
                ].map(r => (
                  <button
                    key={r.label}
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => {
                      onUpdateNode({
                        ...selectedNode,
                        style: {
                          ...selectedNode.style,
                          rounded: r.val,
                        },
                      });
                    }}
                    className={`flex-1 py-1 text-[9px] rounded border transition-colors cursor-pointer ${
                      selectedNode.style?.rounded === r.val
                        ? 'bg-blue-600/30 text-blue-300 border-blue-500'
                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {r.label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>

            {/* Connection Points Density (Standard 12 vs Doubled 24) */}
            <div className="pt-2 border-t border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span className="flex items-center gap-1.5 font-semibold text-slate-300">
                  <Workflow className="w-3.5 h-3.5 text-indigo-400" />
                  Connection Points
                </span>
                <span className="font-mono text-indigo-400 text-[10px]">
                  {selectedNode.data?.anchorDensity === 'doubled'
                    ? '24 points (6 / side)'
                    : '12 points (3 / side)'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => {
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        anchorDensity: 'standard',
                      },
                    });
                  }}
                  className={`py-1.5 px-2 rounded-lg border text-left transition-all cursor-pointer flex flex-col gap-0.5 ${
                    selectedNode.data?.anchorDensity !== 'doubled'
                      ? 'bg-indigo-600/20 text-indigo-200 border-indigo-500/50 shadow-xs ring-1 ring-indigo-500/30'
                      : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold">Standard</span>
                    {selectedNode.data?.anchorDensity !== 'doubled' && (
                      <Check className="w-3 h-3 text-indigo-400" />
                    )}
                  </div>
                  <span className="text-[9px] text-slate-400">12 points (3 / side)</span>
                </button>

                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => {
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        anchorDensity: 'doubled',
                      },
                    });
                  }}
                  className={`py-1.5 px-2 rounded-lg border text-left transition-all cursor-pointer flex flex-col gap-0.5 ${
                    selectedNode.data?.anchorDensity === 'doubled'
                      ? 'bg-indigo-600/20 text-indigo-200 border-indigo-500/50 shadow-xs ring-1 ring-indigo-500/30'
                      : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold">Doubled</span>
                    {selectedNode.data?.anchorDensity === 'doubled' && (
                      <Check className="w-3 h-3 text-indigo-400" />
                    )}
                  </div>
                  <span className="text-[9px] text-slate-400">24 points (6 / side)</span>
                </button>
              </div>

              {/* 1-click batch option to apply to all nodes in current diagram */}
              {onUpdateNodes && currentPage.nodes.length > 1 && (
                <div className="flex justify-end pt-0.5">
                  <button
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => {
                      const newDensity = selectedNode.data?.anchorDensity === 'doubled' ? 'doubled' : 'standard';
                      const updatedAll = currentPage.nodes.map(n => ({
                        ...n,
                        data: {
                          ...n.data,
                          anchorDensity: newDensity,
                        },
                      }));
                      onUpdateNodes(updatedAll);
                    }}
                    className="text-[9px] text-indigo-400 hover:text-indigo-300 underline underline-offset-2 transition-colors cursor-pointer"
                  >
                    Apply {selectedNode.data?.anchorDensity === 'doubled' ? 'doubled (24)' : 'standard (12)'} to all nodes
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Specialized ERD Attributes & Columns Schema Editor */}
          {selectedNode.type === 'erd-entity' && (
            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <label className="text-[10px] uppercase font-mono text-sky-400 font-bold flex items-center gap-1">
                    <Database className="w-3.5 h-3.5" />
                    ERD Columns Schema
                  </label>
                  <span className="text-[9px] text-slate-400 font-mono">
                    {(selectedNode.data?.fields || []).length} columns defined
                  </span>
                </div>
                <button
                  disabled={isReadOnly}
                  onClick={() => {
                    const fields = selectedNode.data?.fields || [];
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        fields: [
                          ...fields,
                          { name: `col_${fields.length + 1}`, type: 'VARCHAR(255)', isPk: false, isFk: false, isNullable: true },
                        ],
                      },
                    });
                  }}
                  className="px-2 py-0.5 bg-sky-600 hover:bg-sky-500 text-white rounded text-[10px] font-semibold cursor-pointer transition-colors shadow-sm flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  Add Column
                </button>
              </div>

              {/* Quick Schema Helpers */}
              <div className="flex flex-wrap gap-1 p-1.5 bg-slate-950/60 rounded border border-slate-800/80">
                <span className="text-[9px] text-slate-400 font-mono w-full">Quick Schema Helpers:</span>
                <button
                  disabled={isReadOnly}
                  onClick={() => {
                    const fields = selectedNode.data?.fields || [];
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        fields: [{ name: 'id', type: 'UUID', isPk: true, isFk: false, unique: true }, ...fields],
                      },
                    });
                  }}
                  className="px-1.5 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700/60 rounded text-[9px] text-amber-300 font-mono cursor-pointer"
                  title="Add Primary Key id UUID column"
                >
                  + PK id
                </button>
                <button
                  disabled={isReadOnly}
                  onClick={() => {
                    const fields = selectedNode.data?.fields || [];
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        fields: [
                          ...fields,
                          { name: 'created_at', type: 'TIMESTAMPTZ', isPk: false, isFk: false },
                          { name: 'updated_at', type: 'TIMESTAMPTZ', isPk: false, isFk: false },
                        ],
                      },
                    });
                  }}
                  className="px-1.5 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700/60 rounded text-[9px] text-sky-300 font-mono cursor-pointer"
                  title="Add created_at and updated_at timestamps"
                >
                  + Timestamps
                </button>
                <button
                  disabled={isReadOnly}
                  onClick={() => {
                    const fields = selectedNode.data?.fields || [];
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        fields: [
                          ...fields,
                          { name: 'status', type: 'VARCHAR(50)', isPk: false, isFk: false },
                        ],
                      },
                    });
                  }}
                  className="px-1.5 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700/60 rounded text-[9px] text-emerald-300 font-mono cursor-pointer"
                >
                  + Status
                </button>
                <button
                  disabled={isReadOnly}
                  onClick={() => {
                    const fields = selectedNode.data?.fields || [];
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        fields: [
                          ...fields,
                          { name: 'user_id', type: 'UUID', isPk: false, isFk: true },
                        ],
                      },
                    });
                  }}
                  className="px-1.5 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700/60 rounded text-[9px] text-purple-300 font-mono cursor-pointer"
                  title="Add user_id foreign key"
                >
                  + FK User
                </button>
              </div>

              {/* Columns List with In-Depth Controls */}
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {(selectedNode.data?.fields || []).map((col: any, idx: number) => (
                  <div key={idx} className="p-2 bg-slate-950 rounded-lg border border-slate-800 space-y-1.5 group">
                    <div className="flex items-center gap-1.5">
                      {/* Reorder Buttons */}
                      <div className="flex flex-col gap-0.5">
                        <button
                          disabled={isReadOnly || idx === 0}
                          onClick={() => {
                            const fields = [...(selectedNode.data?.fields || [])];
                            const temp = fields[idx];
                            fields[idx] = fields[idx - 1];
                            fields[idx - 1] = temp;
                            onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                          }}
                          className="text-slate-500 hover:text-slate-200 disabled:opacity-20 p-0.2 cursor-pointer"
                          title="Move up"
                        >
                          <ArrowUp className="w-2.5 h-2.5" />
                        </button>
                        <button
                          disabled={isReadOnly || idx === (selectedNode.data?.fields?.length || 1) - 1}
                          onClick={() => {
                            const fields = [...(selectedNode.data?.fields || [])];
                            const temp = fields[idx];
                            fields[idx] = fields[idx + 1];
                            fields[idx + 1] = temp;
                            onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                          }}
                          className="text-slate-500 hover:text-slate-200 disabled:opacity-20 p-0.2 cursor-pointer"
                          title="Move down"
                        >
                          <ArrowDown className="w-2.5 h-2.5" />
                        </button>
                      </div>

                      {/* Column Name */}
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={col.name}
                        onChange={e => {
                          const fields = [...(selectedNode.data?.fields || [])];
                          fields[idx] = { ...fields[idx], name: e.target.value };
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                        }}
                        placeholder="column_name"
                        className="flex-1 bg-slate-900 border border-slate-700/60 rounded px-1.5 py-1 text-slate-100 font-mono text-xs focus:outline-none focus:border-sky-500"
                      />

                      {/* Delete Button */}
                      <button
                        disabled={isReadOnly}
                        onClick={() => {
                          const fields = (selectedNode.data?.fields || []).filter((_: any, i: number) => i !== idx);
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                        }}
                        className="text-slate-500 hover:text-rose-400 p-1 cursor-pointer rounded hover:bg-slate-900"
                        title="Delete Column"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Type & Constraint Badges Row */}
                    <div className="flex items-center gap-1.5">
                      {/* Data Type input */}
                      <div className="flex-1 relative">
                        <input
                          type="text"
                          disabled={isReadOnly}
                          value={col.type}
                          onChange={e => {
                            const fields = [...(selectedNode.data?.fields || [])];
                            fields[idx] = { ...fields[idx], type: e.target.value };
                            onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                          }}
                          placeholder="DATA_TYPE"
                          className="w-full bg-slate-900 border border-slate-700/60 rounded px-1.5 py-0.5 text-sky-300 font-mono text-[10px] uppercase focus:outline-none focus:border-sky-500"
                        />
                      </div>

                      {/* Constraints Toggles */}
                      <button
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => {
                          const fields = [...(selectedNode.data?.fields || [])];
                          fields[idx] = { ...fields[idx], isPk: !fields[idx].isPk };
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                        }}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold font-mono transition-colors border cursor-pointer ${
                          col.isPk
                            ? 'bg-amber-500/30 text-amber-300 border-amber-500/70 shadow-sm'
                            : 'bg-slate-900 text-slate-500 border-slate-800 hover:text-slate-300'
                        }`}
                        title="Toggle Primary Key"
                      >
                        PK
                      </button>

                      <button
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => {
                          const fields = [...(selectedNode.data?.fields || [])];
                          fields[idx] = { ...fields[idx], isFk: !fields[idx].isFk };
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                        }}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold font-mono transition-colors border cursor-pointer ${
                          col.isFk
                            ? 'bg-purple-500/30 text-purple-300 border-purple-500/70 shadow-sm'
                            : 'bg-slate-900 text-slate-500 border-slate-800 hover:text-slate-300'
                        }`}
                        title="Toggle Foreign Key"
                      >
                        FK
                      </button>

                      <button
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => {
                          const fields = [...(selectedNode.data?.fields || [])];
                          fields[idx] = { ...fields[idx], isUnique: !fields[idx].isUnique };
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                        }}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold font-mono transition-colors border cursor-pointer ${
                          col.isUnique
                            ? 'bg-teal-500/30 text-teal-300 border-teal-500/70 shadow-sm'
                            : 'bg-slate-900 text-slate-500 border-slate-800 hover:text-slate-300'
                        }`}
                        title="Toggle Unique Constraint"
                      >
                        UQ
                      </button>

                      <button
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => {
                          const fields = [...(selectedNode.data?.fields || [])];
                          fields[idx] = { ...fields[idx], isNullable: !fields[idx].isNullable };
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                        }}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold font-mono transition-colors border cursor-pointer ${
                          col.isNullable
                            ? 'bg-slate-700 text-slate-200 border-slate-600'
                            : 'bg-slate-900 text-slate-500 border-slate-800 hover:text-slate-300'
                        }`}
                        title="Toggle Nullable"
                      >
                        NULL
                      </button>
                    </div>

                    {/* Quick Types Row */}
                    <div className="flex items-center gap-1.5 overflow-x-auto text-[8px] font-mono text-slate-500 pt-0.5">
                      {['UUID', 'INT', 'VARCHAR', 'TEXT', 'BOOLEAN', 'TIMESTAMPTZ', 'DECIMAL', 'JSONB'].map(qt => (
                        <button
                          key={qt}
                          type="button"
                          disabled={isReadOnly}
                          onClick={() => {
                            const fields = [...(selectedNode.data?.fields || [])];
                            fields[idx] = { ...fields[idx], type: qt === 'VARCHAR' ? 'VARCHAR(255)' : qt };
                            onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, fields } });
                          }}
                          className="hover:text-sky-300 hover:underline cursor-pointer"
                        >
                          {qt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Specialized UML Class Attributes & Methods */}
          {selectedNode.type === 'uml-class' && (
            <div className="pt-2 border-t border-slate-800 space-y-3">
              {/* Stereotype */}
              <div>
                <label className="text-[10px] uppercase font-mono text-cyan-400 font-bold block mb-1">
                  Stereotype
                </label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={selectedNode.data?.stereotype || ''}
                  onChange={e => onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, stereotype: e.target.value } })}
                  placeholder="e.g. interface, entity, service"
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1 text-slate-100 font-mono text-xs"
                />
              </div>

              {/* Attributes Editor */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[10px] uppercase font-mono text-cyan-400 font-bold">
                    Class Attributes
                  </label>
                  <button
                    disabled={isReadOnly}
                    onClick={() => {
                      const attrs = selectedNode.data?.attributes || [];
                      onUpdateNode({
                        ...selectedNode,
                        data: {
                          ...selectedNode.data,
                          attributes: [...attrs, '- newField: string'],
                        },
                      });
                    }}
                    className="px-1.5 py-0.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-[10px] font-mono cursor-pointer"
                  >
                    + Add Field
                  </button>
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {(selectedNode.data?.attributes || []).map((attr: string, i: number) => (
                    <div key={i} className="flex items-center gap-1 bg-slate-950 p-1 rounded border border-slate-800">
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={attr}
                        onChange={e => {
                          const attrs = [...(selectedNode.data?.attributes || [])];
                          attrs[i] = e.target.value;
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, attributes: attrs } });
                        }}
                        className="flex-1 bg-transparent text-cyan-200 font-mono text-xs focus:outline-none"
                      />
                      <button
                        disabled={isReadOnly}
                        onClick={() => {
                          const attrs = (selectedNode.data?.attributes || []).filter((_: any, idx: number) => idx !== i);
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, attributes: attrs } });
                        }}
                        className="text-slate-500 hover:text-rose-400 p-0.5 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Methods Editor */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[10px] uppercase font-mono text-cyan-400 font-bold">
                    Class Methods
                  </label>
                  <button
                    disabled={isReadOnly}
                    onClick={() => {
                      const methods = selectedNode.data?.methods || [];
                      onUpdateNode({
                        ...selectedNode,
                        data: {
                          ...selectedNode.data,
                          methods: [...methods, '+ execute(): void'],
                        },
                      });
                    }}
                    className="px-1.5 py-0.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-[10px] font-mono cursor-pointer"
                  >
                    + Add Method
                  </button>
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {(selectedNode.data?.methods || []).map((m: string, i: number) => (
                    <div key={i} className="flex items-center gap-1 bg-slate-950 p-1 rounded border border-slate-800">
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={m}
                        onChange={e => {
                          const methods = [...(selectedNode.data?.methods || [])];
                          methods[i] = e.target.value;
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, methods } });
                        }}
                        className="flex-1 bg-transparent text-cyan-200 font-mono text-xs focus:outline-none"
                      />
                      <button
                        disabled={isReadOnly}
                        onClick={() => {
                          const methods = (selectedNode.data?.methods || []).filter((_: any, idx: number) => idx !== i);
                          onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, methods } });
                        }}
                        className="text-slate-500 hover:text-rose-400 p-0.5 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Specialized Swimlane Pool / Lanes Editor */}
          {selectedNode.type === 'swimlane-pool' && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[10px] uppercase font-mono text-blue-400 font-bold flex items-center gap-1">
                  <FolderOpen className="w-3.5 h-3.5" />
                  Swimlanes (Partitions)
                </label>
                <button
                  disabled={isReadOnly}
                  onClick={() => {
                    const lanes = selectedNode.data?.lanes || [];
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        lanes: [...lanes, `Lane ${lanes.length + 1}`],
                      },
                    });
                  }}
                  className="px-1.5 py-0.5 bg-blue-600 hover:bg-blue-500 text-white rounded text-[10px] font-mono cursor-pointer"
                >
                  + Add Lane
                </button>
              </div>
              <div className="space-y-1.5">
                {(selectedNode.data?.lanes || []).map((lane: string, idx: number) => (
                  <div key={idx} className="flex items-center gap-1.5 bg-slate-950 p-1.5 rounded border border-slate-800">
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={lane}
                      onChange={e => {
                        const next = [...(selectedNode.data?.lanes || [])];
                        next[idx] = e.target.value;
                        onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, lanes: next } });
                      }}
                      className="flex-1 bg-transparent text-slate-100 font-mono text-xs focus:outline-none"
                    />
                    <button
                      disabled={isReadOnly}
                      onClick={() => {
                        const next = (selectedNode.data?.lanes || []).filter((_: any, i: number) => i !== idx);
                        onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, lanes: next } });
                      }}
                      className="text-slate-500 hover:text-rose-400 p-0.5 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Specialized BPMN Task Configuration */}
          {selectedNode.type === 'bpmn-task' && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <label className="text-[10px] uppercase font-mono text-blue-400 font-bold flex items-center gap-1">
                <Cpu className="w-3.5 h-3.5" />
                BPMN Task Specifications
              </label>
              <div>
                <span className="text-[10px] text-slate-400 block mb-1">Task Sub-Type</span>
                <select
                  disabled={isReadOnly}
                  value={selectedNode.data?.taskType || 'user'}
                  onChange={e => onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, taskType: e.target.value } })}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1 text-slate-100 font-mono text-xs"
                >
                  <option value="user">User Task (Manual)</option>
                  <option value="service">Service Task (Automated / API)</option>
                  <option value="send">Send Message Task</option>
                  <option value="receive">Receive Message Task</option>
                  <option value="script">Script Task</option>
                  <option value="subprocess">Sub-Process Container</option>
                </select>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block mb-1">Expected SLA / Duration</span>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={selectedNode.data?.duration || ''}
                  onChange={e => onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, duration: e.target.value } })}
                  placeholder="e.g. 2 hours, 24h SLA"
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1 text-slate-100 font-mono text-xs"
                />
              </div>
            </div>
          )}

          {/* Specialized UML Sequence Lifeline & Activation Bars Configuration */}
          {selectedNode.type === 'uml-sequence-lifeline' && (
            <div className="pt-2 border-t border-slate-800 space-y-3">
              <label className="text-[10px] uppercase font-mono text-emerald-400 font-bold flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                UML Sequence Lifeline
              </label>

              {/* Participant Kind & Stereotype */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[10px] text-slate-400 block mb-1">Participant Role</span>
                  <select
                    disabled={isReadOnly}
                    value={selectedNode.data?.participantKind || 'system'}
                    onChange={e =>
                      onUpdateNode({
                        ...selectedNode,
                        data: { ...selectedNode.data, participantKind: e.target.value },
                      })
                    }
                    className={`w-full border rounded p-1.5 text-xs font-mono ${
                      isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    <option value="system">System / Object</option>
                    <option value="actor">Actor / User</option>
                    <option value="database">Database / Store</option>
                    <option value="boundary">Boundary</option>
                    <option value="control">Control</option>
                    <option value="entity">Entity</option>
                  </select>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block mb-1">Stereotype</span>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={selectedNode.data?.stereotype || ''}
                    onChange={e =>
                      onUpdateNode({
                        ...selectedNode,
                        data: { ...selectedNode.data, stereotype: e.target.value },
                      })
                    }
                    placeholder="e.g. actor, database"
                    className={`w-full border rounded p-1.5 text-xs font-mono ${
                      isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              {/* Clean Sequence Presets */}
              <div>
                <span className="text-[10px] text-slate-400 block mb-1.5">Lifeline Style Presets</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { name: 'Green (Actor / Primary)', fill: '#ffffff', stroke: '#84cc16', textColor: '#0f172a', lifelineColor: '#84cc16' },
                    { name: 'Indigo (Service / DB)', fill: '#ffffff', stroke: '#6366f1', textColor: '#0f172a', lifelineColor: '#6366f1' },
                    { name: 'Teal Dark', fill: '#0f766e', stroke: '#2dd4bf', textColor: '#f0fdfa', lifelineColor: '#2dd4bf' },
                    { name: 'Header Dark', fill: '#1e293b', stroke: '#64748b', textColor: '#f8fafc', lifelineColor: '#94a3b8' },
                  ].map(preset => (
                    <button
                      key={preset.name}
                      type="button"
                      disabled={isReadOnly}
                      onClick={() =>
                        onUpdateNode({
                          ...selectedNode,
                          style: {
                            ...selectedNode.style,
                            fill: preset.fill,
                            stroke: preset.stroke,
                            textColor: preset.textColor,
                          },
                          data: {
                            ...selectedNode.data,
                            lifelineColor: preset.lifelineColor,
                          },
                        })
                      }
                      className={`px-2 py-1.5 rounded-lg border text-[10px] font-medium text-left flex items-center gap-1.5 cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-slate-950 border-slate-800 text-slate-200 hover:border-slate-600'
                          : 'bg-white border-slate-200 text-slate-800 hover:border-slate-400'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-sm border shrink-0"
                        style={{ backgroundColor: preset.fill, borderColor: preset.stroke }}
                      />
                      <span className="truncate">{preset.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Dashed Lifeline Line Color */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-slate-400">Dashed Lifeline Color</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    disabled={isReadOnly}
                    value={toColorInputHex(selectedNode.data?.lifelineColor || selectedNode.style.stroke, '#6366f1')}
                    onChange={e =>
                      onUpdateNode({
                        ...selectedNode,
                        data: { ...selectedNode.data, lifelineColor: e.target.value },
                      })
                    }
                    className="w-6 h-6 rounded border border-slate-700 bg-transparent cursor-pointer p-0"
                  />
                  <span className="text-[10px] font-mono text-slate-400">
                    {selectedNode.data?.lifelineColor || selectedNode.style.stroke || '#6366f1'}
                  </span>
                </div>
              </div>

              {/* Activation Bars Manager */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-mono text-teal-400 font-bold">
                    Activation Bars ({(selectedNode.data?.activations || []).length})
                  </span>
                  <button
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => {
                      const existing = Array.isArray(selectedNode.data?.activations)
                        ? selectedNode.data.activations
                        : [];
                      const lastEnd = existing.reduce(
                        (max: number, bar: any) => Math.max(max, Number(bar.endY) || 60),
                        60
                      );
                      const startY = Math.min(Math.max(40, lastEnd + 24), Math.max(80, selectedNode.height - 130));
                      const endY = Math.min(startY + 90, Math.max(startY + 32, selectedNode.height - 76));
                      onUpdateNode({
                        ...selectedNode,
                        data: {
                          ...selectedNode.data,
                          activations: [
                            ...existing,
                            {
                              id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                              startY,
                              endY,
                              fill: '#99f6e4',
                              stroke: '#64748b',
                            },
                          ],
                        },
                      });
                    }}
                    className="px-2 py-0.5 bg-teal-600/20 hover:bg-teal-600/30 text-teal-300 border border-teal-500/30 rounded text-[10px] font-mono cursor-pointer"
                  >
                    + Add Bar
                  </button>
                </div>

                {(selectedNode.data?.activations || []).length === 0 ? (
                  <div className="text-[10px] text-slate-500 italic p-1">
                    No activation bars yet. Click "+ Add Bar" or hover the lifeline header.
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                    {(selectedNode.data?.activations || []).map((bar: any, idx: number) => (
                      <div
                        key={bar.id || idx}
                        className={`p-2 rounded-lg border space-y-1.5 ${
                          isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono font-bold text-slate-400">
                            Bar #{idx + 1}
                          </span>
                          <div className="flex items-center gap-1">
                            {[
                              { label: 'Mint Teal', fill: '#99f6e4' },
                              { label: 'White', fill: '#ffffff' },
                              { label: 'Sky', fill: '#bae6fd' },
                              { label: 'Amber', fill: '#fde68a' },
                              { label: 'Slate', fill: '#e2e8f0' },
                            ].map(swatch => (
                              <button
                                key={swatch.label}
                                type="button"
                                disabled={isReadOnly}
                                onClick={() => {
                                  const next = [...(selectedNode.data?.activations || [])];
                                  next[idx] = { ...next[idx], fill: swatch.fill };
                                  onUpdateNode({
                                    ...selectedNode,
                                    data: { ...selectedNode.data, activations: next },
                                  });
                                }}
                                className={`w-3.5 h-3.5 rounded-xs border cursor-pointer ${
                                  (bar.fill || '#99f6e4') === swatch.fill
                                    ? 'border-blue-500 ring-1 ring-blue-400'
                                    : 'border-slate-500/50'
                                }`}
                                style={{ backgroundColor: swatch.fill }}
                                title={swatch.label}
                              />
                            ))}
                            <button
                              type="button"
                              disabled={isReadOnly}
                              onClick={() => {
                                const next = (selectedNode.data?.activations || []).filter(
                                  (_: any, i: number) => i !== idx
                                );
                                onUpdateNode({
                                  ...selectedNode,
                                  data: { ...selectedNode.data, activations: next },
                                });
                              }}
                              className="ml-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                              title="Delete activation bar"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-400">
                            <span>Start</span>
                            <input
                              type="number"
                              disabled={isReadOnly}
                              value={Math.round(bar.startY ?? 40)}
                              onChange={e => {
                                const val = Math.max(12, parseInt(e.target.value || '12', 10) || 12);
                                const next = [...(selectedNode.data?.activations || [])];
                                next[idx] = {
                                  ...next[idx],
                                  startY: val,
                                  endY: Math.max(val + 24, Number(next[idx].endY) || val + 60),
                                };
                                onUpdateNode({
                                  ...selectedNode,
                                  data: { ...selectedNode.data, activations: next },
                                });
                              }}
                              className={`w-16 px-1.5 py-0.5 rounded border text-right ${
                                isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
                              }`}
                            />
                          </label>
                          <label className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-400">
                            <span>End</span>
                            <input
                              type="number"
                              disabled={isReadOnly}
                              value={Math.round(bar.endY ?? 140)}
                              onChange={e => {
                                const minEnd = (Number(bar.startY) || 12) + 24;
                                const val = Math.max(minEnd, parseInt(e.target.value || String(minEnd), 10) || minEnd);
                                const next = [...(selectedNode.data?.activations || [])];
                                next[idx] = { ...next[idx], endY: val };
                                onUpdateNode({
                                  ...selectedNode,
                                  data: { ...selectedNode.data, activations: next },
                                });
                              }}
                              className={`w-16 px-1.5 py-0.5 rounded border text-right ${
                                isDark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
                              }`}
                            />
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Specialized UML Sequence Combined Fragment Configuration */}
          {selectedNode.type === 'uml-sequence-fragment' && (
            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <label className="text-[10px] uppercase font-mono text-sky-400 font-bold flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                Combined Fragment Frame
              </label>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[10px] text-slate-400 block mb-1">Operator</span>
                  <select
                    disabled={isReadOnly}
                    value={selectedNode.data?.operator || 'alt'}
                    onChange={e =>
                      onUpdateNode({
                        ...selectedNode,
                        label: e.target.value,
                        data: { ...selectedNode.data, operator: e.target.value },
                      })
                    }
                    className={`w-full border rounded p-1.5 text-xs font-mono ${
                      isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    <option value="alt">alt (Alternatives)</option>
                    <option value="opt">opt (Optional)</option>
                    <option value="loop">loop (Iteration)</option>
                    <option value="par">par (Parallel)</option>
                    <option value="break">break (Interrupt)</option>
                    <option value="critical">critical (Atomic)</option>
                    <option value="ref">ref (Reference)</option>
                  </select>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block mb-1">Guard [Condition]</span>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={selectedNode.data?.guard || ''}
                    onChange={e =>
                      onUpdateNode({
                        ...selectedNode,
                        data: { ...selectedNode.data, guard: e.target.value },
                      })
                    }
                    placeholder="e.g. valid payment"
                    className={`w-full border rounded p-1.5 text-xs font-mono ${
                      isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isReadOnly}
                  checked={Boolean(selectedNode.data?.hasElse)}
                  onChange={e =>
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        hasElse: e.target.checked,
                        elseGuard: selectedNode.data?.elseGuard || 'else',
                        elseRatio: selectedNode.data?.elseRatio ?? 0.55,
                      },
                    })
                  }
                  className="rounded text-sky-500 focus:ring-0"
                />
                <span className="text-xs text-slate-300">Include [else] operand divider</span>
              </label>

              {selectedNode.data?.hasElse && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">Else Guard</span>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={selectedNode.data?.elseGuard || 'else'}
                      onChange={e =>
                        onUpdateNode({
                          ...selectedNode,
                          data: { ...selectedNode.data, elseGuard: e.target.value },
                        })
                      }
                      className={`w-full border rounded p-1.5 text-xs font-mono ${
                        isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">
                      Divider ({Math.round((selectedNode.data?.elseRatio ?? 0.55) * 100)}%)
                    </span>
                    <input
                      type="range"
                      min={0.25}
                      max={0.85}
                      step={0.05}
                      disabled={isReadOnly}
                      value={selectedNode.data?.elseRatio ?? 0.55}
                      onChange={e =>
                        onUpdateNode({
                          ...selectedNode,
                          data: { ...selectedNode.data, elseRatio: parseFloat(e.target.value) },
                        })
                      }
                      className="w-full mt-2 h-1.5 rounded-lg appearance-none cursor-pointer accent-sky-500 bg-slate-800"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Universal Custom Key-Value Attributes for ALL Node Types */}
          <div className="pt-2 border-t border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[10px] uppercase font-mono text-slate-400 font-bold">
                Custom Data &amp; Attributes
              </label>
              <button
                disabled={isReadOnly}
                onClick={() => {
                  const attrs = selectedNode.data?.customAttributes || [];
                  onUpdateNode({
                    ...selectedNode,
                    data: {
                      ...selectedNode.data,
                      customAttributes: [...attrs, { key: 'attribute', value: 'value' }],
                    },
                  });
                }}
                className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[9px] font-mono cursor-pointer"
              >
                + Add Prop
              </button>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {(selectedNode.data?.customAttributes || []).length === 0 ? (
                <div className="text-[10px] text-slate-500 italic p-1">
                  No custom attributes added. Click "+ Add Prop" to store metadata like owner, port, cost, SLA, etc.
                </div>
              ) : (
                (selectedNode.data?.customAttributes || []).map((attr: any, idx: number) => (
                  <div key={idx} className="flex items-center gap-1.5 bg-slate-950 p-1 rounded border border-slate-800">
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={attr.key}
                      onChange={e => {
                        const attrs = [...(selectedNode.data?.customAttributes || [])];
                        attrs[idx] = { ...attrs[idx], key: e.target.value };
                        onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, customAttributes: attrs } });
                      }}
                      placeholder="key"
                      className="w-24 bg-transparent text-slate-400 font-mono text-[11px] focus:outline-none"
                    />
                    <span className="text-slate-600">:</span>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={attr.value}
                      onChange={e => {
                        const attrs = [...(selectedNode.data?.customAttributes || [])];
                        attrs[idx] = { ...attrs[idx], value: e.target.value };
                        onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, customAttributes: attrs } });
                      }}
                      placeholder="value"
                      className="flex-1 bg-transparent text-slate-100 font-mono text-[11px] focus:outline-none"
                    />
                    <button
                      disabled={isReadOnly}
                      onClick={() => {
                        const attrs = (selectedNode.data?.customAttributes || []).filter((_: any, i: number) => i !== idx);
                        onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, customAttributes: attrs } });
                      }}
                      className="text-slate-500 hover:text-rose-400 p-0.5 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Specialized C4 Architecture Element & Embedded Python Editor */}
          {(selectedNode.type.startsWith('c4-') || Boolean(selectedNode.data?.c4Type)) && (
            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <label className="text-[10px] uppercase font-mono text-sky-400 font-bold flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                C4 Architecture Element
              </label>

              <div>
                <span className="text-[10px] text-slate-400 block mb-1">C4 Shape &amp; Layer</span>
                <select
                  disabled={isReadOnly}
                  value={selectedNode.type}
                  onChange={e => {
                    const nextType = e.target.value;
                    const levelMap: Record<string, string> = {
                      'c4-person': 'context',
                      'c4-system': 'context',
                      'c4-container': 'container',
                      'c4-database': 'container',
                      'c4-queue': 'container',
                      'c4-component': 'component',
                      'c4-code': 'code',
                      'c4-boundary': 'container',
                    };
                    const typeMap: Record<string, string> = {
                      'c4-person': 'person',
                      'c4-system': 'system',
                      'c4-container': 'container',
                      'c4-database': 'database',
                      'c4-queue': 'queue',
                      'c4-component': 'component',
                      'c4-code': 'code',
                      'c4-boundary': 'boundary',
                    };
                    const colorMap: Record<string, { fill: string; stroke: string; textColor: string }> = {
                      'c4-person': { fill: '#08427b', stroke: '#38bdf8', textColor: '#ffffff' },
                      'c4-system': { fill: '#1168bd', stroke: '#60a5fa', textColor: '#ffffff' },
                      'c4-container': { fill: '#1d4ed8', stroke: '#60a5fa', textColor: '#eff6ff' },
                      'c4-database': { fill: '#1e3a8a', stroke: '#38bdf8', textColor: '#e0f2fe' },
                      'c4-queue': { fill: '#0f766e', stroke: '#2dd4bf', textColor: '#f0fdfa' },
                      'c4-component': { fill: '#0e7490', stroke: '#67e8f9', textColor: '#ecfeff' },
                      'c4-code': { fill: '#0f172a', stroke: '#7dd3fc', textColor: '#e0f2fe' },
                      'c4-boundary': { fill: 'rgba(15, 23, 42, 0.25)', stroke: '#64748b', textColor: '#cbd5e1' },
                    };
                    const palette = colorMap[nextType] || colorMap['c4-system'];
                    onUpdateNode({
                      ...selectedNode,
                      type: nextType,
                      isGroup: nextType === 'c4-boundary' ? true : selectedNode.isGroup,
                      style: {
                        ...selectedNode.style,
                        fill: palette.fill,
                        stroke: palette.stroke,
                        textColor: palette.textColor,
                      },
                      data: {
                        ...selectedNode.data,
                        c4Type: typeMap[nextType] || 'system',
                        c4Level: levelMap[nextType] || 'context',
                      },
                    });
                  }}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 text-xs focus:outline-none focus:border-sky-500"
                >
                  <option value="c4-person">[L1/L2] Person (Actor Silhouette)</option>
                  <option value="c4-system">[L1] Software System</option>
                  <option value="c4-container">[L2] Container (App / API / CLI)</option>
                  <option value="c4-database">[L2] Database Store</option>
                  <option value="c4-queue">[L2] Message Queue / Bus</option>
                  <option value="c4-component">[L3] Component (Module / Port Tabs)</option>
                  <option value="c4-code">[L4] Code Element (Class / Module)</option>
                  <option value="c4-boundary">[Scope] C4 Boundary Box</option>
                </select>
              </div>

              {(selectedNode.type === 'c4-person' || selectedNode.type === 'c4-system') && (
                <label className="flex items-center gap-2 pt-0.5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={isReadOnly}
                    checked={Boolean(selectedNode.data?.isExternal)}
                    onChange={e => {
                      const isExt = e.target.checked;
                      const fill =
                        selectedNode.type === 'c4-person'
                          ? isExt
                            ? '#52525b'
                            : '#08427b'
                          : isExt
                          ? '#475569'
                          : '#1168bd';
                      const stroke =
                        selectedNode.type === 'c4-person'
                          ? isExt
                            ? '#a1a1aa'
                            : '#38bdf8'
                          : isExt
                          ? '#94a3b8'
                          : '#60a5fa';
                      onUpdateNode({
                        ...selectedNode,
                        style: { ...selectedNode.style, fill, stroke },
                        data: { ...selectedNode.data, isExternal: isExt },
                      });
                    }}
                    className="rounded text-sky-500 focus:ring-0"
                  />
                  <span className="text-xs text-slate-300">
                    External {selectedNode.type === 'c4-person' ? 'Person / User' : 'Third-Party System'}
                  </span>
                </label>
              )}

              <div>
                <span className="text-[10px] text-slate-400 block mb-1">
                  {selectedNode.type === 'c4-person' ? 'Actor Role / Responsibility' : 'Technology / Runtime'}
                </span>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={
                    selectedNode.type === 'c4-person'
                      ? selectedNode.data?.role || ''
                      : selectedNode.data?.technology || ''
                  }
                  placeholder={selectedNode.type === 'c4-person' ? 'e.g. Operations Analyst' : 'e.g. Python 3.12 · FastAPI'}
                  onChange={e =>
                    onUpdateNode({
                      ...selectedNode,
                      data: {
                        ...selectedNode.data,
                        ...(selectedNode.type === 'c4-person'
                          ? { role: e.target.value }
                          : { technology: e.target.value }),
                      },
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 text-xs focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <span className="text-[10px] text-slate-400 block mb-1">C4 Subtitle / Summary</span>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={selectedNode.data?.description || ''}
                  placeholder="Short architectural responsibility..."
                  onChange={e =>
                    onUpdateNode({
                      ...selectedNode,
                      data: { ...selectedNode.data, description: e.target.value },
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 text-xs focus:outline-none focus:border-sky-500"
                />
              </div>

              {(selectedNode.type === 'c4-container' ||
                selectedNode.type === 'c4-component' ||
                selectedNode.type === 'c4-code') && (
                <div>
                  <span className="text-[10px] text-slate-400 block mb-1">Python File Path</span>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={selectedNode.data?.filePath || ''}
                    placeholder="e.g. app/services/order_service.py"
                    onChange={e =>
                      onUpdateNode({
                        ...selectedNode,
                        data: { ...selectedNode.data, filePath: e.target.value },
                      })
                    }
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 font-mono text-xs focus:outline-none focus:border-sky-500"
                  />
                </div>
              )}

              {selectedNode.data?.pythonCode && (
                <div className="rounded-lg border border-sky-500/30 bg-slate-950 overflow-hidden">
                  <div className="px-2.5 py-1.5 bg-sky-950/50 border-b border-sky-500/20 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-semibold text-sky-300 flex items-center gap-1 truncate">
                      <FileCode2 className="w-3 h-3 shrink-0" />
                      {selectedNode.data.filePath || 'module.py'}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(String(selectedNode.data?.pythonCode || '')).catch(() => {});
                        }}
                        className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                        title="Copy Python code"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const codeStr = String(selectedNode.data?.pythonCode || '');
                          const blob = new Blob([codeStr], { type: 'text/plain;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = String(selectedNode.data?.filePath || 'module.py').split('/').pop() || 'module.py';
                          document.body.appendChild(a);
                          a.click();
                          document.body.removeChild(a);
                          URL.revokeObjectURL(url);
                        }}
                        className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
                        title="Download .py file"
                      >
                        <Download className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <pre className="p-2.5 max-h-56 overflow-auto font-mono text-[10px] leading-relaxed text-slate-200">
                    <code>{selectedNode.data.pythonCode}</code>
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* Specialized PERT Analysis */}
          {selectedNode.type === 'pert-activity' && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <label className="text-[10px] uppercase font-mono text-rose-400 font-bold block">PERT Metrics</label>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[10px] text-slate-400">Duration (Days)</span>
                  <input
                    type="number"
                    disabled={isReadOnly}
                    value={selectedNode.data?.duration ?? 5}
                    onChange={e => onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, duration: parseInt(e.target.value) || 0 } })}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1 text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-400">Slack Time</span>
                  <input
                    type="number"
                    disabled={isReadOnly}
                    value={selectedNode.data?.slack ?? 0}
                    onChange={e => onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, slack: parseInt(e.target.value) || 0 } })}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1 text-slate-100 font-mono"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isReadOnly}
                  checked={!!selectedNode.data?.isCritical}
                  onChange={e => onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, isCritical: e.target.checked } })}
                  className="rounded text-rose-500 focus:ring-0"
                />
                <span className="text-xs font-semibold text-rose-300">Highlight as Critical Path</span>
              </label>
            </div>
          )}

          {/* Specialized CEQA Settings */}
          {(selectedNode.type === 'ceqa-phase' || selectedNode.type === 'ceqa-review' || selectedNode.type === 'ceqa-eir') && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <label className="text-[10px] uppercase font-mono text-emerald-400 font-bold block">CEQA Compliance Mandates</label>
              <div>
                <span className="text-[10px] text-slate-400">Statutory Deadline</span>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={selectedNode.data?.deadline || ''}
                  onChange={e => onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, deadline: e.target.value } })}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1 text-slate-100 font-mono text-xs"
                />
              </div>
              <div>
                <span className="text-[10px] text-slate-400">CEQA Legal Statute</span>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={selectedNode.data?.statute || ''}
                  onChange={e => onUpdateNode({ ...selectedNode, data: { ...selectedNode.data, statute: e.target.value } })}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1 text-slate-100 font-mono text-xs"
                />
              </div>
            </div>
          )}

          {/* Specialized Gantt Task / Milestone Attributes Editor */}
          {selectedNode.type === 'gantt-task' && (
            <div className="pt-2 border-t border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-[10px] uppercase font-mono text-emerald-400 font-bold flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  Gantt Task &amp; Progress
                </label>
                <span className="text-[9px] font-mono text-emerald-300 font-semibold">
                  {selectedNode.data?.progress ?? 0}% done
                </span>
              </div>

              {/* Progress Slider & Input */}
              <div className="p-2.5 bg-slate-950 rounded-lg border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">Progress So Far</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      disabled={isReadOnly}
                      value={selectedNode.data?.progress ?? 0}
                      onChange={e => {
                        const val = Math.min(100, Math.max(0, parseInt(e.target.value) || 0));
                        onUpdateNode({
                          ...selectedNode,
                          data: { ...selectedNode.data, progress: val },
                        });
                      }}
                      className="w-14 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-emerald-400 font-mono font-bold text-xs text-right"
                    />
                    <span className="text-slate-400 font-mono text-xs">%</span>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  disabled={isReadOnly}
                  value={selectedNode.data?.progress ?? 0}
                  onChange={e => {
                    const val = parseInt(e.target.value, 10);
                    onUpdateNode({
                      ...selectedNode,
                      data: { ...selectedNode.data, progress: val },
                    });
                  }}
                  className="w-full accent-emerald-500 cursor-pointer"
                />
                <div className="w-full bg-slate-900 h-2 rounded-full overflow-hidden p-0.5 border border-slate-800">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 rounded-full transition-all"
                    style={{ width: `${selectedNode.data?.progress ?? 0}%` }}
                  />
                </div>
              </div>

              {/* Dates & Duration Grid */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Start Date</label>
                  <input
                    type="date"
                    disabled={isReadOnly}
                    value={selectedNode.data?.startDate || ''}
                    onChange={e => onUpdateNode({
                      ...selectedNode,
                      data: { ...selectedNode.data, startDate: e.target.value },
                    })}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 font-mono text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">End Date</label>
                  <input
                    type="date"
                    disabled={isReadOnly}
                    value={selectedNode.data?.endDate || ''}
                    onChange={e => onUpdateNode({
                      ...selectedNode,
                      data: { ...selectedNode.data, endDate: e.target.value },
                    })}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 font-mono text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Duration & Assignee */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Duration (Days)</label>
                  <input
                    type="number"
                    min={0}
                    disabled={isReadOnly}
                    value={selectedNode.data?.duration ?? 5}
                    onChange={e => onUpdateNode({
                      ...selectedNode,
                      data: { ...selectedNode.data, duration: parseInt(e.target.value) || 0 },
                    })}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 font-mono text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Assignee</label>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={selectedNode.data?.assignee || ''}
                    placeholder="e.g. Alex Chen"
                    onChange={e => onUpdateNode({
                      ...selectedNode,
                      data: { ...selectedNode.data, assignee: e.target.value },
                    })}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Status & Priority */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Task Status</label>
                  <select
                    disabled={isReadOnly}
                    value={selectedNode.data?.status || 'in-progress'}
                    onChange={e => onUpdateNode({
                      ...selectedNode,
                      data: { ...selectedNode.data, status: e.target.value },
                    })}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                  >
                    <option value="not-started">Not Started</option>
                    <option value="in-progress">In Progress</option>
                    <option value="completed">Completed (100%)</option>
                    <option value="blocked">Blocked</option>
                    <option value="on-hold">On Hold</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] text-slate-400 block mb-1">Priority</label>
                  <select
                    disabled={isReadOnly}
                    value={selectedNode.data?.priority || 'medium'}
                    onChange={e => onUpdateNode({
                      ...selectedNode,
                      data: { ...selectedNode.data, priority: e.target.value },
                    })}
                    className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
              </div>

              {/* Milestone Checkbox */}
              <label className="flex items-center gap-2 p-2 bg-slate-950 border border-slate-800 rounded-lg cursor-pointer hover:border-slate-700 transition-colors">
                <input
                  type="checkbox"
                  disabled={isReadOnly}
                  checked={!!selectedNode.data?.isMilestone}
                  onChange={e => onUpdateNode({
                    ...selectedNode,
                    data: { ...selectedNode.data, isMilestone: e.target.checked },
                  })}
                  className="rounded text-amber-500 focus:ring-0"
                />
                <Milestone className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-xs font-semibold text-amber-300">Mark as Key Project Milestone</span>
              </label>
            </div>
          )}

          {/* Specialized UML Actor Editor */}
          {(selectedNode.type === 'uml-actor' || selectedNode.type === 'actor') && (
            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <label className="text-[10px] uppercase font-mono text-cyan-400 font-bold block">
                UML Actor Notation
              </label>
              <div>
                <label className="text-[10px] text-slate-400 block mb-1">Actor Stereotype / Role</label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={selectedNode.data?.actorType || ''}
                  placeholder="e.g. Primary User, Customer, External System"
                  onChange={e => onUpdateNode({
                    ...selectedNode,
                    data: { ...selectedNode.data, actorType: e.target.value },
                  })}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 font-mono text-xs focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>
          )}

          {/* Specialized Flowchart Data Editor */}
          {selectedNode.type === 'flow-data' && (
            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <label className="text-[10px] uppercase font-mono text-sky-400 font-bold block">
                Flowchart Data (I/O) Notation
              </label>
              <div>
                <label className="text-[10px] text-slate-400 block mb-1">I/O Operation Type</label>
                <select
                  disabled={isReadOnly}
                  value={selectedNode.data?.ioType || 'INPUT'}
                  onChange={e => onUpdateNode({
                    ...selectedNode,
                    data: { ...selectedNode.data, ioType: e.target.value },
                  })}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-slate-100 font-mono text-xs"
                >
                  <option value="INPUT">Input (Read)</option>
                  <option value="OUTPUT">Output (Write)</option>
                  <option value="PAYLOAD">Payload / Message</option>
                  <option value="STREAM">Event Stream</option>
                </select>
              </div>
            </div>
          )}

          {/* Delete Node Button */}
          {!isReadOnly && (
            <div className="pt-4 border-t border-slate-800">
              <button
                onClick={() => onDeleteNode(selectedNode.id)}
                className="w-full py-1.5 px-3 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded text-xs font-medium cursor-pointer transition-colors flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Node</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Documentation & Sticky Notes */}
      {activeTab === 'docs' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
          {/* Documentation Status */}
          <div>
            <label className={`text-[10px] uppercase font-mono block mb-1 ${isDark ? 'text-slate-400' : 'text-slate-600 font-semibold'}`}>
              Architecture Status
            </label>
            <div className="flex items-center gap-1">
              {(['approved', 'in-review', 'draft', 'deprecated'] as const).map(st => (
                <button
                  key={st}
                  disabled={isReadOnly}
                  onClick={() => updateDocs({ status: st })}
                  className={`px-2 py-1 rounded text-[10px] font-mono uppercase tracking-wider cursor-pointer transition-all ${
                    (selectedNode.documentation?.status || 'draft') === st
                      ? 'bg-blue-600 text-white font-bold shadow-xs'
                      : isDark
                      ? 'bg-slate-800 text-slate-400 hover:text-slate-200'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-300 font-medium'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* Description & Specs */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className={`text-[10px] uppercase font-mono ${isDark ? 'text-slate-400' : 'text-slate-700 font-bold'}`}>
                Documentation &amp; Specifications
              </label>
              <div className="flex items-center gap-1.5">
                {isSpeechSupported() && (
                  <button
                    type="button"
                    onClick={handleToggleSpeechDocs}
                    className={`px-1.5 py-0.5 rounded border text-[9px] font-mono flex items-center gap-1 transition-all cursor-pointer ${
                      isSpeakingDocs
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 animate-pulse shadow-xs shadow-emerald-500/30'
                        : isDark
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300 hover:text-white'
                        : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                    }`}
                    title={isSpeakingDocs ? 'Reading description aloud... Click to stop' : 'Read description aloud (Text-to-Speech)'}
                  >
                    {isSpeakingDocs ? (
                      <>
                        <VolumeX className="w-2.5 h-2.5 text-emerald-400" />
                        <span>Stop</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-2.5 h-2.5" />
                        <span>Read</span>
                      </>
                    )}
                  </button>
                )}
                <span className={`text-[9px] font-mono ${isDark ? 'text-blue-400/80' : 'text-blue-700 font-medium'}`}>
                  Supports @type name: val
                </span>
              </div>
            </div>
            <textarea
              rows={4}
              disabled={isReadOnly}
              value={selectedNode.documentation?.description || ''}
              onChange={e => updateDocs({ description: e.target.value })}
              placeholder={`e.g. Core microservice.\n@text todo: wash the car\n@number share: 345\n@number shares: asset('TSLA', 1392, 'USD')\n@number crypto: crypto_gbp(35, "AVAX")\n@date due: 2027-10-25`}
              className={`w-full border rounded p-2 text-xs focus:outline-none focus:border-blue-500 disabled:opacity-50 font-mono text-[11px] leading-relaxed ${
                isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900 shadow-2xs'
              }`}
            />
            {/* Quick-insert instruction chips */}
            {!isReadOnly && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                <span className={`text-[9px] font-mono mr-0.5 ${isDark ? 'text-slate-500' : 'text-slate-600 font-semibold'}`}>Quick add:</span>
                <button
                  type="button"
                  onClick={() => {
                    const current = selectedNode.documentation?.description || '';
                    const newline = current ? (current.endsWith('\n') ? '' : '\n') : '';
                    updateDocs({ description: `${current}${newline}@text todo: ` });
                  }}
                  className={`px-1.5 py-0.5 text-[9px] font-mono rounded flex items-center gap-1 transition-colors ${
                    isDark
                      ? 'bg-sky-950/60 hover:bg-sky-900/60 text-sky-300 border border-sky-800/60'
                      : 'bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-300 font-medium'
                  }`}
                  title="Insert @text instruction"
                >
                  <FileText className="w-2.5 h-2.5" />
                  + @text
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const current = selectedNode.documentation?.description || '';
                    const newline = current ? (current.endsWith('\n') ? '' : '\n') : '';
                    updateDocs({ description: `${current}${newline}@number share: 100` });
                  }}
                  className={`px-1.5 py-0.5 text-[9px] font-mono rounded flex items-center gap-1 transition-colors ${
                    isDark
                      ? 'bg-amber-950/60 hover:bg-amber-900/60 text-amber-300 border border-amber-800/60'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-medium'
                  }`}
                  title="Insert @number instruction (3D bar/pie chart enabled)"
                >
                  <BarChart3 className="w-2.5 h-2.5" />
                  + @number
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const current = selectedNode.documentation?.description || '';
                    const newline = current ? (current.endsWith('\n') ? '' : '\n') : '';
                    updateDocs({ description: `${current}${newline}@number shares: asset('TSLA', 1392, 'USD')` });
                  }}
                  className={`px-1.5 py-0.5 text-[9px] font-mono rounded flex items-center gap-1 transition-colors ${
                    isDark
                      ? 'bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-300 border border-emerald-800/60'
                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-medium'
                  }`}
                  title="Insert @number shares: asset('TSLA', 1392, 'USD') via Python scripts/asset.py"
                >
                  <TrendingUp className="w-2.5 h-2.5 text-emerald-400" />
                  + asset(TSLA)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const current = selectedNode.documentation?.description || '';
                    const newline = current ? (current.endsWith('\n') ? '' : '\n') : '';
                    updateDocs({ description: `${current}${newline}@number crypto: crypto_gbp(35, "AVAX")` });
                  }}
                  className={`px-1.5 py-0.5 text-[9px] font-mono rounded flex items-center gap-1 transition-colors ${
                    isDark
                      ? 'bg-purple-950/60 hover:bg-purple-900/60 text-purple-300 border border-purple-800/60'
                      : 'bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-300 font-medium'
                  }`}
                  title="Insert @number crypto: crypto_gbp(35, 'AVAX') via Python scripts/crypto_gbp.py"
                >
                  <Coins className="w-2.5 h-2.5 text-purple-400" />
                  + crypto_gbp
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const current = selectedNode.documentation?.description || '';
                    const newline = current ? (current.endsWith('\n') ? '' : '\n') : '';
                    const todayStr = new Date().toISOString().slice(0, 10);
                    updateDocs({ description: `${current}${newline}@date due: ${todayStr}` });
                  }}
                  className={`px-1.5 py-0.5 text-[9px] font-mono rounded flex items-center gap-1 transition-colors ${
                    isDark
                      ? 'bg-blue-950/60 hover:bg-blue-900/60 text-blue-300 border border-blue-800/60'
                      : 'bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-300 font-medium'
                  }`}
                  title="Insert @date instruction (sorted ascending)"
                >
                  <Calendar className="w-2.5 h-2.5" />
                  + @date
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const current = selectedNode.documentation?.description || '';
                    const { nextText } = insertTableIntoText(current, current.length, current.length, 'status');
                    updateDocs({ description: nextText });
                  }}
                  className={`px-1.5 py-0.5 text-[9px] font-mono rounded flex items-center gap-1 transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-amber-950/60 hover:bg-amber-900/60 text-amber-300 border border-amber-800/60'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-medium'
                  }`}
                  title="Insert structured markdown table into description"
                >
                  <TableIcon className="w-2.5 h-2.5" />
                  + Table
                </button>
              </div>
            )}

            {/* Live Python Script Evaluation Preview if description contains asset() or crypto_gbp() */}
            {(() => {
              const desc = selectedNode.documentation?.description || '';
              const scriptMatches = desc.match(/@number\s+([^:]+):\s*([a-zA-Z0-9_-]+\s*\([^)]+\))/gi);
              if (!scriptMatches || scriptMatches.length === 0) return null;
              const activeWs = workspaceService.getActiveWorkspace();

              return (
                <div className={`mt-2 p-2 rounded-lg border text-xs space-y-1 ${
                  isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-slate-50 border-slate-200'
                }`}>
                  <div className="flex items-center justify-between text-[10px] font-mono text-emerald-400 font-bold">
                    <span className="flex items-center gap-1">
                      <TrendingUp className="w-3 h-3 text-emerald-400" />
                      <span>Evaluated Script Directives</span>
                    </span>
                    <span className="text-[9px] text-slate-400 font-normal">via scripts/</span>
                  </div>
                  {scriptMatches.map((m, idx) => {
                    const colonIdx = m.indexOf(':');
                    const labelPart = m.slice(7, colonIdx).trim();
                    const expr = m.slice(colonIdx + 1).trim();
                    const formatted = scriptEvaluationService.getFormattedResult(activeWs.id, expr);
                    const numVal = scriptEvaluationService.getEvaluatedNumber(activeWs.id, expr, false);

                    return (
                      <div key={idx} className="flex items-center justify-between text-[11px] font-mono pt-1 border-t border-slate-800/40">
                        <span className="text-slate-300 truncate max-w-[140px]">{labelPart}</span>
                        <div className="flex items-center gap-1">
                          {numVal !== null ? (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30">
                              {formatted || `£${numVal.toFixed(2)}`}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                scriptEvaluationService.evaluateAsync(activeWs.id, expr).catch(() => {});
                              }}
                              className="px-1.5 py-0.2 rounded bg-slate-800 hover:bg-emerald-900/60 text-slate-300 hover:text-emerald-300 border border-slate-700 text-[10px] cursor-pointer transition-colors"
                              title="Evaluate this script expression now"
                            >
                              Evaluate
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>

          {/* API Endpoint mapping */}
          <div>
            <label className={`text-[10px] uppercase font-mono block mb-1 ${isDark ? 'text-slate-400' : 'text-slate-600 font-semibold'}`}>
              Linked REST API Endpoint
            </label>
            <div className={`flex items-center gap-1.5 border rounded px-2 py-1 font-mono text-[11px] ${
              isDark ? 'bg-slate-950 border-slate-800 text-slate-300' : 'bg-white border-slate-300 text-slate-900 shadow-2xs'
            }`}>
              <Code className="w-3.5 h-3.5 text-blue-500" />
              <input
                type="text"
                disabled={isReadOnly}
                value={selectedNode.documentation?.apiEndpoint || ''}
                onChange={e => updateDocs({ apiEndpoint: e.target.value })}
                placeholder="e.g. POST /api/v1/orders"
                className={`w-full bg-transparent focus:outline-none ${isDark ? 'text-slate-100' : 'text-slate-900'}`}
              />
            </div>
          </div>

          {/* Sticky Notes section */}
          <div className={`pt-3 border-t space-y-2 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            <div className="flex items-center justify-between">
              <label className={`text-[10px] uppercase font-mono font-bold flex items-center gap-1 ${
                isDark ? 'text-amber-300' : 'text-amber-900'
              }`}>
                <StickyIcon className="w-3.5 h-3.5" />
                Attached Sticky Notes ({selectedNode.stickyNotes?.length || 0})
              </label>
            </div>

            {/* Sticky Notes List */}
            <div className="space-y-2">
              {(selectedNode.stickyNotes || []).map(note => {
                const colorBg =
                  note.color === 'yellow' ? 'bg-amber-100 text-amber-950 border-amber-300' :
                  note.color === 'pink' ? 'bg-rose-100 text-rose-950 border-rose-300' :
                  note.color === 'green' ? 'bg-emerald-100 text-emerald-950 border-emerald-300' :
                  note.color === 'blue' ? 'bg-sky-100 text-sky-950 border-sky-300' :
                  'bg-purple-100 text-purple-950 border-purple-300';
                return (
                  <div key={note.id} className={`p-2.5 rounded border shadow-sm ${colorBg}`}>
                    <div className="flex items-center justify-between text-[10px] font-semibold opacity-75 border-b border-black/10 pb-1 mb-1">
                      <span>{note.author}</span>
                      {!isReadOnly && (
                        <button
                          onClick={() => handleRemoveSticky(note.id)}
                          className="hover:text-rose-600 cursor-pointer p-0.5"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <div className="text-xs font-medium leading-relaxed">
                      {renderStickyNoteContent(note.text, {
                        fontConfig: resolveStickyFont(undefined, undefined),
                        strokeColor: note.color === 'yellow' ? '#eab308' : '#0ea5e9',
                        textColor: note.color === 'yellow' ? '#713f12' : '#0c4a6e',
                        variant: 'sticky',
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Add Sticky Note Form */}
            {!isReadOnly && (
              <div className={`p-2.5 rounded border space-y-2 ${
                isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200'
              }`}>
                <input
                  type="text"
                  value={newStickyText}
                  onChange={e => setNewStickyText(e.target.value)}
                  placeholder="New sticky annotation note..."
                  className={`w-full border rounded p-1.5 text-xs focus:outline-none ${
                    isDark ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900 shadow-2xs'
                  }`}
                />
                <div className="flex items-center justify-between">
                  {/* Color pickers */}
                  <div className="flex items-center gap-1">
                    {(['yellow', 'pink', 'green', 'blue', 'purple'] as const).map(c => (
                      <button
                        key={c}
                        onClick={() => setStickyColor(c)}
                        className={`w-4 h-4 rounded-full border cursor-pointer transition-transform ${
                          stickyColor === c ? 'scale-125 ring-2 ring-white' : ''
                        } ${
                          c === 'yellow' ? 'bg-amber-300 border-amber-400' :
                          c === 'pink' ? 'bg-rose-300 border-rose-400' :
                          c === 'green' ? 'bg-emerald-300 border-emerald-400' :
                          c === 'blue' ? 'bg-sky-300 border-sky-400' :
                          'bg-purple-300 border-purple-400'
                        }`}
                      />
                    ))}
                  </div>
                  <button
                    onClick={handleAddSticky}
                    className="px-2 py-1 bg-amber-500 hover:bg-amber-600 text-amber-950 rounded text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Attach Note
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Change 2: Attached Images Section (Stored in workspace images/ folder, miniature icon reflects contents, click expands to full size) */}
          <div className={`pt-3 border-t space-y-2 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            <div className="flex items-center justify-between">
              <label className={`text-[10px] uppercase font-mono font-bold flex items-center gap-1.5 ${
                isDark ? 'text-sky-400' : 'text-sky-700'
              }`}>
                <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
                <span>Attached Images ({selectedNode.images?.length || 0})</span>
              </label>
              <span className={`text-[9px] font-mono ${isDark ? 'text-slate-500' : 'text-slate-600'}`}>
                images/
              </span>
            </div>

            {/* Error Message if any */}
            {imageUploadError && (
              <div className="p-2 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-mono">
                {imageUploadError}
              </div>
            )}

            {/* Toggle: Display image preview card directly in node body on canvas */}
            {(selectedNode.images || []).length > 0 && (
              <label className={`flex items-center justify-between p-2 rounded-lg border text-xs cursor-pointer select-none transition-colors ${
                isDark
                  ? 'bg-slate-950/80 border-slate-800 text-slate-200 hover:border-slate-700'
                  : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 shadow-2xs'
              }`}>
                <span className={`flex items-center gap-1.5 text-[11px] font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                  <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
                  <span>Show image preview in node body</span>
                </span>
                <input
                  type="checkbox"
                  checked={
                    selectedNode.type === 'image' ||
                    selectedNode.type === 'image-attachment' ||
                    Boolean(selectedNode.data?.displayAsImagePreview) ||
                    Boolean(selectedNode.data?.isImageNode)
                  }
                  onChange={e => {
                    const checked = e.target.checked;
                    onUpdateNode({
                      ...selectedNode,
                      type: checked ? 'image' : (selectedNode.type === 'image' || selectedNode.type === 'image-attachment' ? 'process' : selectedNode.type),
                      data: {
                        ...(selectedNode.data || {}),
                        displayAsImagePreview: checked,
                        isImageNode: checked,
                      },
                      height: checked && selectedNode.height < 100 ? 125 : selectedNode.height,
                      width: checked && selectedNode.width < 140 ? 160 : selectedNode.width,
                    });
                  }}
                  className="w-3.5 h-3.5 rounded border-slate-700 text-sky-500 accent-sky-500 cursor-pointer"
                />
              </label>
            )}

            {/* Attached Images List */}
            <div className="space-y-1.5">
              {(selectedNode.images || []).length === 0 ? (
                <div className={`p-2.5 rounded-lg border text-[11px] text-center italic ${
                  isDark
                    ? 'border-slate-800 bg-slate-950/60 text-slate-500'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}>
                  No images attached yet. Import screenshots, mockups, or diagrams stored in your workspace <code className="text-sky-500 font-mono">images/</code> folder.
                </div>
              ) : (
                (selectedNode.images || []).map(img => (
                  <div
                    key={img.id}
                    className={`p-2 rounded-lg border flex items-center justify-between gap-2 transition-colors group ${
                      isDark
                        ? 'bg-slate-950 border-slate-800 hover:border-slate-700'
                        : 'bg-white border-slate-200 hover:border-slate-300 shadow-2xs'
                    }`}
                  >
                    <div
                      className="flex items-center gap-2.5 min-w-0 cursor-pointer"
                      onClick={() => onOpenImageLightbox?.(img, selectedNode.images)}
                      title="Click to expand full size"
                    >
                      <div className="relative w-10 h-10 rounded-md overflow-hidden bg-slate-900 border border-slate-700 shrink-0 group-hover:scale-105 transition-transform">
                        <img
                          src={img.url}
                          alt={img.title || img.filename}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-sky-950/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <Maximize2 className="w-3 h-3 text-white drop-shadow" />
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className={`text-xs font-semibold truncate transition-colors ${
                          isDark ? 'text-slate-200 group-hover:text-sky-400' : 'text-slate-800 group-hover:text-sky-700'
                        }`}>
                          {img.title || img.filename}
                        </div>
                        <div className={`text-[10px] font-mono truncate flex items-center gap-2 ${
                          isDark ? 'text-slate-400' : 'text-slate-600'
                        }`}>
                          <span className="truncate">{img.filename}</span>
                          {img.size && (
                            <>
                              <span>•</span>
                              <span>{(img.size / 1024).toFixed(1)} KB</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenImageLightbox?.(img, selectedNode.images)}
                        className={`p-1 rounded transition-colors cursor-pointer ${
                          isDark ? 'text-slate-400 hover:text-sky-400 hover:bg-slate-800' : 'text-slate-500 hover:text-sky-600 hover:bg-slate-100'
                        }`}
                        title="Expand image to full size"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => {
                            const updated = (selectedNode.images || []).filter(i => i.id !== img.id);
                            onUpdateNode({
                              ...selectedNode,
                              images: updated,
                            });
                          }}
                          className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer"
                          title="Detach image from this node"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Upload, Paste & Browse Buttons */}
            {!isReadOnly && (
              <div className="pt-1.5 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <label className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs cursor-pointer shadow-sm transition-colors">
                    {isUploadingImage ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={isUploadingImage}
                      onChange={async e => {
                        const file = e.target.files?.[0];
                        if (!file || !selectedNode) return;
                        setIsUploadingImage(true);
                        setImageUploadError(null);
                        try {
                          const activeWs = workspaceService.getActiveWorkspace();
                          const uploaded = await workspaceService.uploadWorkspaceImage(activeWs.id, file);
                          const existing = selectedNode.images || [];
                          onUpdateNode({
                            ...selectedNode,
                            images: [...existing, uploaded],
                          });
                        } catch (err: any) {
                          setImageUploadError(err?.message || 'Failed to upload image');
                        } finally {
                          setIsUploadingImage(false);
                          e.target.value = '';
                        }
                      }}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    disabled={isUploadingImage}
                    onClick={async () => {
                      if (!selectedNode) return;
                      setImageUploadError(null);
                      const res = await readImageFileFromNavigatorClipboard();
                      if (res.status === 'ok' && res.file) {
                        setIsAwaitingInspectorPaste(false);
                        setIsUploadingImage(true);
                        try {
                          const activeWs = workspaceService.getActiveWorkspace();
                          const uploaded = await workspaceService.uploadWorkspaceImage(activeWs.id, res.file);
                          const existing = selectedNode.images || [];
                          onUpdateNode({
                            ...selectedNode,
                            images: [...existing, uploaded],
                          });
                        } catch (err: any) {
                          setImageUploadError(err?.message || 'Failed to save pasted image');
                        } finally {
                          setIsUploadingImage(false);
                        }
                        return;
                      }
                      if (res.status === 'no-image') {
                        setImageUploadError('No image found in clipboard.');
                        return;
                      }
                      setIsAwaitingInspectorPaste(true);
                      window.requestAnimationFrame(() => inspectorPasteInputRef.current?.focus());
                    }}
                    className="flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    title="Paste image from clipboard and save to workspace images/ folder"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>Paste</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      const activeWs = workspaceService.getActiveWorkspace();
                      const list = await workspaceService.listWorkspaceImages(activeWs.id);
                      setWorkspaceImages(list);
                      setShowWorkspaceImagePicker(v => !v);
                    }}
                    className="px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-[11px] font-mono transition-colors cursor-pointer"
                    title="Browse images stored in workspace images/ folder"
                  >
                    Browse
                  </button>
                </div>

                {isAwaitingInspectorPaste && (
                  <input
                    ref={inspectorPasteInputRef}
                    type="text"
                    readOnly
                    data-image-paste-trap="true"
                    value="Press Ctrl+V here to paste clipboard image..."
                    onPaste={async e => {
                      const file = extractImageFileFromDataTransfer(e.clipboardData);
                      e.preventDefault();
                      e.stopPropagation();
                      setIsAwaitingInspectorPaste(false);
                      if (!file || !selectedNode) {
                        setImageUploadError('Clipboard did not contain an image.');
                        return;
                      }
                      setIsUploadingImage(true);
                      setImageUploadError(null);
                      try {
                        const activeWs = workspaceService.getActiveWorkspace();
                        const uploaded = await workspaceService.uploadWorkspaceImage(activeWs.id, file);
                        const existing = selectedNode.images || [];
                        onUpdateNode({
                          ...selectedNode,
                          images: [...existing, uploaded],
                        });
                      } catch (err: any) {
                        setImageUploadError(err?.message || 'Failed to save pasted image');
                      } finally {
                        setIsUploadingImage(false);
                      }
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Escape') setIsAwaitingInspectorPaste(false);
                    }}
                    onBlur={() => setIsAwaitingInspectorPaste(false)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-sky-500/60 bg-slate-950 text-sky-300 text-[11px] font-mono focus:outline-none"
                  />
                )}
              </div>
            )}

            {/* Workspace Images Picker Drawer */}
            {showWorkspaceImagePicker && (
              <div className="p-2.5 bg-slate-950 border border-slate-800 rounded-xl space-y-2 mt-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
                  <span>Workspace <code className="text-sky-400 font-mono">images/</code> folder</span>
                  <button
                    type="button"
                    onClick={() => setShowWorkspaceImagePicker(false)}
                    className="text-slate-500 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {workspaceImages.length === 0 ? (
                  <p className="text-[10px] text-slate-500 italic py-2 text-center">
                    No images found in workspace images/ folder yet. Upload an image above to populate the folder.
                  </p>
                ) : (
                  <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                    {workspaceImages.map(wImg => {
                      const isAlreadyAttached = (selectedNode.images || []).some(
                        i => i.filename === wImg.filename || i.url === wImg.url
                      );
                      return (
                        <div
                          key={wImg.filename}
                          className="flex items-center justify-between p-1.5 rounded bg-slate-900 border border-slate-800 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <img src={wImg.url} alt={wImg.filename} className="w-7 h-7 rounded object-cover shrink-0" />
                            <div className="truncate min-w-0">
                              <div className="truncate font-mono text-[11px] text-slate-200">{wImg.filename}</div>
                              <div className="text-[9px] text-slate-500">{(wImg.size / 1024).toFixed(1)} KB</div>
                            </div>
                          </div>
                          {isAlreadyAttached ? (
                            <span className="text-[9px] font-mono text-emerald-400 px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-800">
                              Attached
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                const newImg: NodeImageAttachment = {
                                  id: `img_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
                                  filename: wImg.filename,
                                  title: wImg.filename.replace(/\.[^/.]+$/, ''),
                                  url: wImg.url,
                                  size: wImg.size,
                                  uploadedAt: new Date().toISOString(),
                                };
                                const existing = selectedNode.images || [];
                                onUpdateNode({
                                  ...selectedNode,
                                  images: [...existing, newImg],
                                });
                                setShowWorkspaceImagePicker(false);
                              }}
                              className="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold cursor-pointer"
                            >
                              + Attach
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Comments & Team Collaboration */}
      {activeTab === 'comments' && (
        <div className="flex-1 flex flex-col p-3.5 text-xs">
          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
            {(selectedNode.comments || []).length === 0 ? (
              <div className="text-center py-8 text-slate-500 text-xs">
                No comments yet. Start a team discussion on this node!
              </div>
            ) : (
              (selectedNode.comments || []).map(comm => (
                <div key={comm.id} className={`p-2.5 border rounded-lg space-y-1 ${
                  isDark ? 'bg-slate-950 border-slate-800' : 'bg-white border-slate-200 shadow-2xs'
                }`}>
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-semibold" style={{ color: comm.authorColor }}>
                      {comm.author}
                    </span>
                    <span className={`font-mono ${isDark ? 'text-slate-500' : 'text-slate-600'}`}>{comm.createdAt}</span>
                  </div>
                  <p className={`leading-snug ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{comm.text}</p>
                </div>
              ))
            )}
          </div>

          {/* Add comment input */}
          {userRole !== 'viewer' && (
            <div className={`pt-2 border-t mt-2 flex items-center gap-1.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <input
                type="text"
                value={newCommentText}
                onChange={e => setNewCommentText(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleAddComment();
                }}
                placeholder="Write a comment..."
                className={`flex-1 border rounded px-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-500 ${
                  isDark ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-900 shadow-2xs'
                }`}
              />
              <button
                onClick={handleAddComment}
                className="p-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Hierarchy & Nested Grouping */}
      {activeTab === 'group' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
          {/* Change 4 & User Request 9: Dedicated Child Diagrams (Multi-Child Support) */}
          <div className={`p-3 rounded-xl space-y-2.5 ${
            isDark ? 'bg-purple-950/30 border border-purple-500/30' : 'bg-purple-50/80 border border-purple-200 shadow-2xs'
          }`}>
            <div className="flex items-center justify-between">
              <label className={`text-[10px] uppercase font-mono font-bold flex items-center gap-1.5 ${
                isDark ? 'text-purple-300' : 'text-purple-900'
              }`}>
                <FolderTree className="w-3.5 h-3.5 text-purple-400" />
                <span>Child Diagrams ({getNodeChildDiagrams(selectedNode).length})</span>
              </label>
              <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                isDark ? 'text-purple-300 bg-purple-500/20 border-purple-500/30' : 'text-purple-800 bg-purple-100 border-purple-200'
              }`}>
                Multi-Child Enabled
              </span>
            </div>

            <p className={`text-[11px] leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
              Every node can link multiple child diagrams of any type. Right-click the node on the canvas to quickly navigate between them.
            </p>

            {(() => {
              const children = getNodeChildDiagrams(selectedNode);
              return (
                <div className="space-y-2 pt-1">
                  {children.length > 0 && (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                      {children.map((child, idx) => (
                        <div
                          key={child.id || child.filename || idx}
                          className={`p-2 rounded-lg border flex items-center justify-between gap-2 ${
                            isDark ? 'bg-slate-950 border-purple-500/30' : 'bg-white border-purple-200 shadow-2xs'
                          }`}
                        >
                          <div className="truncate min-w-0 flex-1">
                            <div className={`font-bold text-xs truncate flex items-center gap-1.5 ${
                              isDark ? 'text-purple-200' : 'text-purple-900'
                            }`}>
                              <span>{child.title || child.filename}</span>
                              {child.diagramType && (
                                <span className={`text-[8px] uppercase font-mono px-1 py-0.2 rounded border shrink-0 ${
                                  isDark ? 'bg-purple-500/20 text-purple-300 border-purple-500/30' : 'bg-purple-100 text-purple-800 border-purple-200'
                                }`}>
                                  {child.diagramType}
                                </span>
                              )}
                            </div>
                            <div className={`text-[10px] font-mono truncate ${
                              isDark ? 'text-slate-400' : 'text-slate-600'
                            }`}>
                              {child.filename}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                onNavigateChildDiagram?.(child.filename);
                              }}
                              className="px-2 py-1 bg-purple-600 hover:bg-purple-500 text-white rounded text-[11px] font-semibold cursor-pointer transition-colors flex items-center gap-1 shadow-md shadow-purple-600/30"
                              title={`Open child diagram ${child.title || child.filename}`}
                            >
                              <span>Open</span>
                              <ExternalLink className="w-3 h-3" />
                            </button>
                            {!isReadOnly && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (onUnlinkChildDiagram) {
                                    onUnlinkChildDiagram(selectedNode.id, child.filename);
                                  } else {
                                    const nextChildren = children.filter(c => c.filename !== child.filename);
                                    const primary = nextChildren[0];
                                    onUpdateNode({
                                      ...selectedNode,
                                      childDiagrams: nextChildren,
                                      childDiagramFilename: primary ? primary.filename : undefined,
                                      childDiagramTitle: primary ? primary.title : undefined,
                                      childDiagramType: primary ? primary.diagramType : undefined,
                                    });
                                  }
                                }}
                                className="p-1 rounded bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 hover:text-rose-100 cursor-pointer"
                                title="Unlink this child diagram from node"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => onOpenChildDiagramModal?.(selectedNode)}
                      className="w-full py-2 px-3 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-1.5 shadow-lg shadow-purple-600/20 mt-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{children.length > 0 ? '+ Add Another Child Diagram' : 'Create / Link Child Diagram'}</span>
                    </button>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Sub-process In-Document Page Drill-down link */}
          <div className="pt-2 border-t border-slate-800">
            <label className="text-[10px] uppercase font-mono text-slate-400 font-bold block mb-1">
              Internal Page Drill-Down Link
            </label>
            <p className="text-[11px] text-slate-400 mb-2">
              Link this node to another page inside this same document file.
            </p>
            <select
              disabled={isReadOnly}
              value={selectedNode.drilldownPageId || ''}
              onChange={e => onUpdateNode({ ...selectedNode, drilldownPageId: e.target.value || undefined })}
              className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 focus:outline-none"
            >
              <option value="">None (Standard Node)</option>
              {allPages
                .filter(p => p.id !== currentPage.id)
                .map(page => (
                  <option key={page.id} value={page.id}>
                    {page.title} ({page.diagramType.toUpperCase()})
                  </option>
                ))}
            </select>

            {selectedNode.drilldownPageId && (
              <button
                onClick={() => {
                  if (selectedNode.drilldownPageId) onDrillDown?.(selectedNode.drilldownPageId);
                }}
                className="mt-2 w-full py-1.5 px-3 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-1.5 shadow"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Drill-down into Linked Page</span>
              </button>
            )}
          </div>

          {/* Group Parent Container Selection */}
          <div className="pt-3 border-t border-slate-800">
            <label className="text-[10px] uppercase font-mono text-slate-400 font-bold block mb-1">
              Parent Container Enclosure
            </label>
            <select
              disabled={isReadOnly}
              value={selectedNode.parentId || ''}
              onChange={e => onUpdateNode({ ...selectedNode, parentId: e.target.value || undefined })}
              className="w-full bg-slate-950 border border-slate-800 rounded p-1.5 text-xs text-slate-100 focus:outline-none"
            >
              <option value="">No Parent (Root Canvas)</option>
              {currentPage.nodes
                .filter(n => n.isGroup && n.id !== selectedNode.id)
                .map(group => (
                  <option key={group.id} value={group.id}>
                    {group.label} (Container)
                  </option>
                ))}
            </select>
          </div>

          {/* If node is itself a group container */}
          {selectedNode.isGroup && (
            <div className="pt-3 border-t border-slate-800">
              <label className="text-[10px] uppercase font-mono text-blue-400 font-bold block mb-1">
                Child Nodes Inside Container
              </label>
              <div className="space-y-1">
                {currentPage.nodes
                  .filter(n => n.parentId === selectedNode.id)
                  .map(child => (
                    <div key={child.id} className="p-1.5 bg-slate-950 rounded border border-slate-800 text-[11px] text-slate-300">
                      • {child.label} ({child.type})
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
