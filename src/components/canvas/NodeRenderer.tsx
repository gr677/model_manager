/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { DiagramNode, Collaborator, getNodeChildDiagrams, NodeImageAttachment, SequenceActivationBar } from '../../types/diagram';
import { isWorkspaceExampleUrl, openExampleFilePreview, resolveLinkHref } from '../../utils/exampleFiles';
import {
  Table,
  CheckCircle2,
  GitFork,
  Layers,
  ArrowUpRight,
  FileText,
  StickyNote as StickyIcon,
  Clock,
  Sparkles,
  Database,
  Cpu,
  UserCheck,
  Calendar,
  AlertTriangle,
  FolderOpen,
  Plus,
  ExternalLink,
  FileCode2,
  Milestone,
  Users,
  FolderTree,
  ChevronDown,
  Hash,
  ImageIcon,
  Maximize2,
  Settings,
  Headphones,
  Handshake,
  Tag,
  Trophy,
  Heart,
  Bug,
  Puzzle,
  Gauge,
  AlertCircle,
  TrendingUp,
  RefreshCw,
  HelpCircle,
  Coins,
  DollarSign,
  Percent,
  Smartphone,
  Megaphone,
  MessageSquare,
  Gift,
  Mail,
  Target,
  Pencil,
  Check,
  X,
  ClipboardPaste,
  Upload,
  Eraser,
  Type,
  Bold,
  Italic,
  Trash2,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { parseAggregationLines } from '../../utils/descriptionAggregation';
import { WORD_COLOR_PALETTE, renderColoredText, applyWordColorToText } from '../../utils/coloredText';
import {
  cleanTextForSpeech,
  speechManager,
  speakNodeDescription,
  stopSpeaking,
  isSpeechSupported,
  ActiveSpeechState,
} from '../../utils/textToSpeech';
import {
  STICKY_FONT_FAMILIES,
  STICKY_FONT_SIZES,
  StickyFontFamilyId,
  StickyFontSizeId,
  getStickyFontFamily,
  getStickyFontSize,
  resolveStickyFont,
} from '../../utils/stickyNoteFonts';
import { renderStickyNoteContent } from '../../utils/stickyTableParser';
import { StickyTableTools } from './StickyTableTools';
import { workspaceService } from '../../services/workspaceService';
import { scriptEvaluationService } from '../../services/scriptEvaluationService';
import { getNodeBackgroundStyle, getDarkerShade } from '../../utils/colorUtils';
import {
  NodeAnchor,
  NODE_ANCHOR_DEFINITIONS,
  getNodeAnchorDefinitions,
  isNodeDoubledAnchors,
  getNodeAnchorRelativeCoords,
  isSequenceVerticalNode,
  getSequenceLifelineBounds,
  clampSequenceYOffset,
  getSequenceActivationHalfWidth,
} from '../../utils/diagramAnchors';
import {
  extractImageFileFromDataTransfer,
  readImageFileFromNavigatorClipboard,
} from '../../utils/clipboardImage';

interface NodeRendererProps {
  node: DiagramNode;
  isSelected: boolean;
  isDragging: boolean;
  collaborators: Collaborator[];
  isDeemphasized?: boolean;
  isConnectingActive?: boolean;
  connectingSourceNodeId?: string | null;
  connectingSourceY?: number | null;
  zoom?: number;
  onMouseEnterNode?: (nodeId: string) => void;
  onMouseLeaveNode?: (nodeId: string) => void;
  onNodeMouseDown?: (nodeId: string, e: React.MouseEvent) => void;
  onStartResize?: (
    nodeId: string,
    direction: 'se' | 'e' | 's' | 'sw' | 'ne' | 'nw' | 'n' | 'w',
    e: React.MouseEvent
  ) => void;
  onDrillDown?: (pageId: string) => void;
  onStartConnection?: (nodeId: string, anchor: NodeAnchor, e: React.MouseEvent) => void;
  onCompleteConnection?: (targetNodeId: string, targetAnchor: NodeAnchor, e: React.MouseEvent) => void;
  onOpenDoc?: (node: DiagramNode) => void;
  onUpdateLabel?: (nodeId: string, newLabel: string) => void;
  onUpdateDescription?: (nodeId: string, newDescription: string) => void;
  onUpdateNodeContent?: (
    nodeId: string,
    updates: {
      label?: string;
      description?: string;
      style?: Partial<DiagramNode['style']>;
      data?: Record<string, any>;
    }
  ) => void;
  onAttachImageFile?: (file: File, targetNodeId: string) => void;
  onNodeContextMenu?: (nodeId: string, e: React.MouseEvent) => void;
  onOpenChildDiagramModal?: (node: DiagramNode) => void;
  onNavigateChildDiagram?: (filename: string) => void;
  onOpenImageLightbox?: (image: NodeImageAttachment, allImages?: NodeImageAttachment[]) => void;
  isReadOnly?: boolean;
  showAggregationBadges?: boolean;
  showHoverTooltips?: boolean;
  nodeIndex?: number;
}

export const NodeRenderer: React.FC<NodeRendererProps> = ({
  node,
  isSelected,
  isDragging,
  collaborators,
  isDeemphasized = false,
  isConnectingActive = false,
  connectingSourceNodeId = null,
  connectingSourceY = null,
  zoom = 1,
  onMouseEnterNode,
  onMouseLeaveNode,
  onNodeMouseDown,
  onStartResize,
  onDrillDown,
  onStartConnection,
  onCompleteConnection,
  onOpenDoc,
  onUpdateLabel,
  onUpdateDescription,
  onUpdateNodeContent,
  onAttachImageFile,
  onNodeContextMenu,
  onOpenChildDiagramModal,
  onNavigateChildDiagram,
  onOpenImageLightbox,
  isReadOnly,
  showAggregationBadges = true,
  showHoverTooltips = true,
  nodeIndex = 0,
}) => {
  const [isEditingLabel, setIsEditingLabel] = React.useState(false);
  const [editedLabel, setEditedLabel] = React.useState(node.label);
  const [isHovered, setIsHovered] = React.useState(false);
  const [isEditingDescription, setIsEditingDescription] = React.useState(false);
  const [editedDescription, setEditedDescription] = React.useState(node.documentation?.description || '');
  const [isEditingStickyNote, setIsEditingStickyNote] = React.useState(false);
  const [editedStickyTitle, setEditedStickyTitle] = React.useState(node.label || '');
  const [editedStickyBody, setEditedStickyBody] = React.useState(
    node.documentation?.description || node.data?.notes || node.data?.description || ''
  );
  const [isAwaitingImagePaste, setIsAwaitingImagePaste] = React.useState(false);
  const [imagePasteNotice, setImagePasteNotice] = React.useState<string | null>(null);
  const [speechState, setSpeechState] = React.useState<ActiveSpeechState>(() => speechManager.getState());
  const [mouseEntryPos, setMouseEntryPos] = React.useState<{ x: number; y: number } | null>(null);
  const hoverLeaveTimerRef = React.useRef<number | null>(null);
  const popupRef = React.useRef<HTMLDivElement | null>(null);
  const descriptionTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const stickyNoteContainerRef = React.useRef<HTMLDivElement | null>(null);
  const stickyBodyTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const imageNodeFileInputRef = React.useRef<HTMLInputElement | null>(null);
  const imagePasteTrapRef = React.useRef<HTMLTextAreaElement | null>(null);

  React.useEffect(() => {
    return speechManager.subscribe(setSpeechState);
  }, []);

  const isSpeakingThisNode = speechState.isSpeaking && speechState.nodeId === node.id;

  const clearHoverLeaveTimer = React.useCallback(() => {
    if (hoverLeaveTimerRef.current !== null) {
      window.clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    return () => clearHoverLeaveTimer();
  }, [clearHoverLeaveTimer]);

  React.useEffect(() => {
    if (!isEditingDescription) {
      setEditedDescription(node.documentation?.description || '');
    }
  }, [node.documentation?.description, isEditingDescription]);

  const handleToggleSpeech = React.useCallback(
    (e?: React.MouseEvent) => {
      if (e) {
        e.stopPropagation();
      }
      clearHoverLeaveTimer();

      if (isSpeakingThisNode) {
        stopSpeaking();
        return;
      }

      const textToRead = isEditingDescription
        ? editedDescription
        : node.documentation?.description || node.data?.notes || node.data?.description || '';

      speakNodeDescription(node.id, node.label, textToRead);
    },
    [
      isSpeakingThisNode,
      isEditingDescription,
      editedDescription,
      node.documentation?.description,
      node.data?.notes,
      node.data?.description,
      node.id,
      node.label,
      clearHoverLeaveTimer,
    ]
  );

  const handleStartEditDescription = React.useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (isReadOnly || !onUpdateDescription) return;
      clearHoverLeaveTimer();
      setEditedDescription(node.documentation?.description || '');
      setIsEditingDescription(true);
      setIsHovered(true);
      window.requestAnimationFrame(() => {
        const el = descriptionTextareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    },
    [isReadOnly, onUpdateDescription, node.documentation?.description, clearHoverLeaveTimer]
  );

  const handleSaveDescription = React.useCallback(() => {
    const current = node.documentation?.description || '';
    if (editedDescription !== current) {
      onUpdateDescription?.(node.id, editedDescription);
    }
    setIsEditingDescription(false);
  }, [editedDescription, node.documentation?.description, node.id, onUpdateDescription]);

  const handleCancelDescription = React.useCallback(() => {
    setEditedDescription(node.documentation?.description || '');
    setIsEditingDescription(false);
  }, [node.documentation?.description]);

  React.useEffect(() => {
    if (!isEditingStickyNote) {
      setEditedStickyTitle(node.label || '');
      setEditedStickyBody(
        node.documentation?.description ?? node.data?.notes ?? node.data?.description ?? ''
      );
    }
  }, [node.label, node.documentation?.description, node.data?.notes, node.data?.description, isEditingStickyNote]);

  const handleStartEditStickyNote = React.useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (isReadOnly || node.type !== 'sticky-note') return;
      clearHoverLeaveTimer();
      setIsHovered(false);
      setEditedStickyTitle(node.label || '');
      setEditedStickyBody(
        node.documentation?.description ?? node.data?.notes ?? node.data?.description ?? ''
      );
      setIsEditingStickyNote(true);
      window.requestAnimationFrame(() => {
        const el = stickyBodyTextareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    },
    [isReadOnly, node.type, node.label, node.documentation?.description, node.data?.notes, node.data?.description, clearHoverLeaveTimer]
  );

  const handleSaveStickyNote = React.useCallback(() => {
    const nextTitle = editedStickyTitle.trim() || node.label || 'Note';
    const currentBody =
      node.documentation?.description ?? node.data?.notes ?? node.data?.description ?? '';
    const titleChanged = nextTitle !== node.label;
    const bodyChanged = editedStickyBody !== currentBody;

    if (titleChanged || bodyChanged) {
      if (onUpdateNodeContent) {
        onUpdateNodeContent(node.id, {
          ...(titleChanged ? { label: nextTitle } : {}),
          ...(bodyChanged ? { description: editedStickyBody } : {}),
        });
      } else {
        if (bodyChanged) onUpdateDescription?.(node.id, editedStickyBody);
        else if (titleChanged) onUpdateLabel?.(node.id, nextTitle);
      }
    }
    setShowStickyTableMenu(false);
    setIsEditingStickyNote(false);
  }, [
    editedStickyTitle,
    editedStickyBody,
    node.id,
    node.label,
    node.documentation?.description,
    node.data?.notes,
    node.data?.description,
    onUpdateNodeContent,
    onUpdateDescription,
    onUpdateLabel,
  ]);

  const handleCancelStickyNote = React.useCallback(() => {
    setEditedStickyTitle(node.label || '');
    setEditedStickyBody(
      node.documentation?.description ?? node.data?.notes ?? node.data?.description ?? ''
    );
    setShowStickyTableMenu(false);
    setIsEditingStickyNote(false);
  }, [node.label, node.documentation?.description, node.data?.notes, node.data?.description]);

  const handleApplyStickyWordColor = React.useCallback(
    (colorKey: string | null) => {
      const el = stickyBodyTextareaRef.current;
      const selStart = el?.selectionStart ?? editedStickyBody.length;
      const selEnd = el?.selectionEnd ?? editedStickyBody.length;
      const { nextText, nextSelStart, nextSelEnd } = applyWordColorToText(
        editedStickyBody,
        selStart,
        selEnd,
        colorKey
      );
      setEditedStickyBody(nextText);
      window.requestAnimationFrame(() => {
        const target = stickyBodyTextareaRef.current;
        if (target) {
          target.focus();
          target.setSelectionRange(nextSelStart, nextSelEnd);
        }
      });
    },
    [editedStickyBody]
  );

  const [showStickyFontMenu, setShowStickyFontMenu] = React.useState(false);
  const stickyFontMenuRef = React.useRef<HTMLDivElement | null>(null);
  const [showStickyTableMenu, setShowStickyTableMenu] = React.useState(false);
  const stickyTableMenuRef = React.useRef<HTMLDivElement | null>(null);

  const handleUpdateStickyFontStyle = React.useCallback(
    (updates: {
      fontPreset?: StickyFontFamilyId;
      fontSizePreset?: StickyFontSizeId;
      isBold?: boolean;
      isItalic?: boolean;
    }) => {
      if (isReadOnly || node.type !== 'sticky-note' || !onUpdateNodeContent) return;
      const targetFamily = updates.fontPreset !== undefined ? getStickyFontFamily(updates.fontPreset) : undefined;
      const targetSize = updates.fontSizePreset !== undefined ? getStickyFontSize(updates.fontSizePreset) : undefined;

      const nextStyle = {
        ...(targetFamily ? { fontFamily: targetFamily.cssFamily } : {}),
        ...(targetSize ? { fontSize: targetSize.baseSizePx } : {}),
        ...(updates.isBold !== undefined ? { fontWeight: updates.isBold ? 'bold' : 'normal' } : {}),
        ...(updates.isItalic !== undefined ? { fontStyle: updates.isItalic ? 'italic' : 'normal' } : {}),
      };

      const nextData = {
        ...(updates.fontPreset !== undefined ? { fontPreset: updates.fontPreset } : {}),
        ...(updates.fontSizePreset !== undefined ? { fontSizePreset: updates.fontSizePreset } : {}),
        ...(updates.isBold !== undefined ? { isBold: updates.isBold } : {}),
        ...(updates.isItalic !== undefined ? { isItalic: updates.isItalic } : {}),
      };

      onUpdateNodeContent(node.id, {
        style: nextStyle,
        data: nextData,
      });
    },
    [isReadOnly, node.type, node.id, onUpdateNodeContent]
  );

  React.useEffect(() => {
    if (!showStickyFontMenu) return;
    const handleOutsideStickyFontMenu = (ev: MouseEvent) => {
      if (stickyFontMenuRef.current && !stickyFontMenuRef.current.contains(ev.target as Node)) {
        setShowStickyFontMenu(false);
      }
    };
    window.addEventListener('mousedown', handleOutsideStickyFontMenu);
    return () => window.removeEventListener('mousedown', handleOutsideStickyFontMenu);
  }, [showStickyFontMenu]);

  React.useEffect(() => {
    if (!showStickyTableMenu) return;
    const handleOutsideStickyTableMenu = (ev: MouseEvent) => {
      if (stickyTableMenuRef.current && !stickyTableMenuRef.current.contains(ev.target as Node)) {
        setShowStickyTableMenu(false);
      }
    };
    window.addEventListener('mousedown', handleOutsideStickyTableMenu);
    return () => window.removeEventListener('mousedown', handleOutsideStickyTableMenu);
  }, [showStickyTableMenu]);

  React.useEffect(() => {
    if (!isEditingStickyNote) return;
    const handleOutsideStickyMouseDown = (ev: MouseEvent) => {
      // Don't close if interacting with the table menu
      if (stickyTableMenuRef.current && stickyTableMenuRef.current.contains(ev.target as Node)) {
        return;
      }
      if (stickyNoteContainerRef.current && !stickyNoteContainerRef.current.contains(ev.target as Node)) {
        setShowStickyTableMenu(false);
        handleSaveStickyNote();
      }
    };
    window.addEventListener('mousedown', handleOutsideStickyMouseDown);
    return () => window.removeEventListener('mousedown', handleOutsideStickyMouseDown);
  }, [isEditingStickyNote, handleSaveStickyNote]);

  const handleTriggerImageNodePaste = React.useCallback(
    async (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (isReadOnly || !onAttachImageFile) return;
      setImagePasteNotice(null);
      const res = await readImageFileFromNavigatorClipboard();
      if (res.status === 'ok' && res.file) {
        setIsAwaitingImagePaste(false);
        onAttachImageFile(res.file, node.id);
        return;
      }
      if (res.status === 'no-image') {
        setImagePasteNotice('No image found in clipboard');
        window.setTimeout(() => setImagePasteNotice(null), 2500);
        return;
      }
      // Browser blocked async clipboard.read(): focus inline paste trap for instant Ctrl+V
      setIsAwaitingImagePaste(true);
      window.requestAnimationFrame(() => {
        imagePasteTrapRef.current?.focus();
      });
    },
    [isReadOnly, onAttachImageFile, node.id]
  );

  React.useEffect(() => {
    if (!isAwaitingImagePaste) return;
    const timer = window.setTimeout(() => setIsAwaitingImagePaste(false), 12000);
    return () => window.clearTimeout(timer);
  }, [isAwaitingImagePaste]);

  React.useEffect(() => {
    if (!isEditingDescription) return;
    const handleOutsideMouseDown = (ev: MouseEvent) => {
      if (popupRef.current && !popupRef.current.contains(ev.target as Node)) {
        handleSaveDescription();
        setIsHovered(false);
        onMouseLeaveNode?.(node.id);
      }
    };
    window.addEventListener('mousedown', handleOutsideMouseDown);
    return () => window.removeEventListener('mousedown', handleOutsideMouseDown);
  }, [isEditingDescription, handleSaveDescription, node.id, onMouseLeaveNode]);

  const [scriptBadgeTick, setScriptBadgeTick] = React.useState(0);

  React.useEffect(() => {
    const desc = node.documentation?.description;
    if (!showAggregationBadges || !desc || !desc.includes('@')) return;
    return scriptEvaluationService.subscribe(() => {
      setScriptBadgeTick(t => t + 1);
    });
  }, [showAggregationBadges, node.documentation?.description]);

  // Parse special instruction tags (@type name: value) on this node
  const nodeAggregationItems = React.useMemo(() => {
    if (!showAggregationBadges || !node.documentation?.description) return [];
    const wsId = workspaceService.getActiveWorkspace()?.id || 'workspace1';
    return parseAggregationLines(
      node.documentation.description,
      {
        nodeId: node.id,
        nodeLabel: node.label,
        pageId: '',
        pageTitle: '',
        diagramFilename: '',
        diagramTitle: '',
      },
      wsId
    );
  }, [showAggregationBadges, node.documentation?.description, node.id, node.label, scriptBadgeTick]);
  const [seqHoverY, setSeqHoverY] = React.useState<number | null>(null);
  const [selectedActivationId, setSelectedActivationId] = React.useState<string | null>(null);
  const [draggingActivation, setDraggingActivation] = React.useState<{
    barId: string;
    mode: 'move' | 'top' | 'bottom';
    startClientY: number;
    origStartY: number;
    origEndY: number;
  } | null>(null);

  const nodeLatestRef = React.useRef(node);
  nodeLatestRef.current = node;

  React.useEffect(() => {
    if (!isSelected) {
      setSelectedActivationId(null);
    }
  }, [isSelected]);

  React.useEffect(() => {
    if (!draggingActivation || isReadOnly || !onUpdateNodeContent) return;

    const handleMouseMove = (ev: MouseEvent) => {
      const currentNode = nodeLatestRef.current;
      const { minY, maxY } = getSequenceLifelineBounds(currentNode);
      const rawDy = (ev.clientY - draggingActivation.startClientY) / (zoom || 1);
      const dy = Math.round(rawDy / 5) * 5;
      const minLen = 24;

      let nextStart = draggingActivation.origStartY;
      let nextEnd = draggingActivation.origEndY;

      if (draggingActivation.mode === 'move') {
        const len = draggingActivation.origEndY - draggingActivation.origStartY;
        nextStart = Math.max(minY, Math.min(maxY - len, draggingActivation.origStartY + dy));
        nextEnd = nextStart + len;
      } else if (draggingActivation.mode === 'top') {
        nextStart = Math.max(
          minY,
          Math.min(draggingActivation.origEndY - minLen, draggingActivation.origStartY + dy)
        );
      } else {
        nextEnd = Math.min(
          maxY,
          Math.max(draggingActivation.origStartY + minLen, draggingActivation.origEndY + dy)
        );
      }

      const list: SequenceActivationBar[] = Array.isArray(currentNode.data?.activations)
        ? currentNode.data.activations
        : [];
      const nextList = list.map(b =>
        b.id === draggingActivation.barId
          ? { ...b, startY: Math.round(nextStart), endY: Math.round(nextEnd) }
          : b
      );
      onUpdateNodeContent(currentNode.id, { data: { activations: nextList } });
    };

    const handleMouseUp = () => {
      setDraggingActivation(null);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [draggingActivation, isReadOnly, onUpdateNodeContent, zoom]);

  const handleAddSequenceActivation = React.useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (isReadOnly || node.type !== 'uml-sequence-lifeline' || !onUpdateNodeContent) return;
      const { minY, maxY } = getSequenceLifelineBounds(node);
      const existing: SequenceActivationBar[] = Array.isArray(node.data?.activations)
        ? node.data.activations
        : [];
      const sorted = [...existing].sort((a, b) => a.endY - b.endY);
      const lastEnd = sorted.length > 0 ? sorted[sorted.length - 1].endY + 24 : minY + 22;
      const startY = Math.min(Math.max(minY + 12, lastEnd), Math.max(minY + 12, maxY - 56));
      const endY = Math.min(maxY - 6, startY + 76);
      const newBar: SequenceActivationBar = {
        id: `act-${Date.now()}`,
        startY: Math.round(startY),
        endY: Math.round(Math.max(startY + 28, endY)),
        fill: '#99f6e4',
        stroke: '#64748b',
      };
      onUpdateNodeContent(node.id, { data: { activations: [...existing, newBar] } });
      setSelectedActivationId(newBar.id);
    },
    [isReadOnly, node, onUpdateNodeContent]
  );

  const [showChildQuickMenu, setShowChildQuickMenu] = React.useState(false);
  const activeCollaborator = collaborators.find(c => c.selectedNodeId === node.id);

  // Render 12 perimeter anchor handles OR dynamic vertical rail for UML Sequence Lifelines
  const renderAnchors = () => {
    if (isReadOnly) return null;

    if (isSequenceVerticalNode(node)) {
      const { minY, maxY } = getSequenceLifelineBounds(node);
      const railHeight = Math.max(20, maxY - minY);
      const isSourceNode = isConnectingActive && connectingSourceNodeId === node.id;
      const matchedLevelY =
        isConnectingActive && connectingSourceY !== null && connectingSourceY !== undefined
          ? clampSequenceYOffset(node, connectingSourceY - node.y)
          : null;
      const isLevelInBounds =
        connectingSourceY !== null &&
        connectingSourceY !== undefined &&
        connectingSourceY >= node.y + minY - 12 &&
        connectingSourceY <= node.y + maxY + 12;

      const computeSnappedY = (e: React.MouseEvent<HTMLDivElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
        const rawRelY = minY + Math.max(0, Math.min(1, ratio)) * railHeight;
        if (
          isConnectingActive &&
          connectingSourceY !== null &&
          connectingSourceY !== undefined &&
          Math.abs(node.y + rawRelY - connectingSourceY) <= 16
        ) {
          return clampSequenceYOffset(node, connectingSourceY - node.y);
        }
        return clampSequenceYOffset(node, Math.round(rawRelY / 10) * 10);
      };

      const dotY = seqHoverY ?? (isConnectingActive && isLevelInBounds ? matchedLevelY : null);
      const isHorizontalMatch =
        dotY !== null &&
        connectingSourceY !== null &&
        connectingSourceY !== undefined &&
        Math.abs(node.y + dotY - connectingSourceY) <= 2;

      return (
        <div
          data-node-id={node.id}
          style={{
            left: '50%',
            top: `${minY}px`,
            height: `${railHeight}px`,
            width: '28px',
            transform: 'translateX(-50%)',
          }}
          className={`absolute cursor-crosshair pointer-events-auto ${
            isConnectingActive ? 'z-35' : 'z-15'
          }`}
          onMouseMove={e => {
            setSeqHoverY(computeSnappedY(e));
          }}
          onMouseLeave={() => setSeqHoverY(null)}
          onMouseDown={e => {
            e.stopPropagation();
            const y = computeSnappedY(e);
            onStartConnection?.(node.id, `seq:${Math.round(y)}`, e);
          }}
          onMouseUp={e => {
            if (isConnectingActive) {
              e.stopPropagation();
              const y = computeSnappedY(e);
              onCompleteConnection?.(node.id, `seq:${Math.round(y)}`, e);
            }
          }}
          onClick={e => {
            if (isConnectingActive) {
              e.stopPropagation();
              const y = computeSnappedY(e);
              onCompleteConnection?.(node.id, `seq:${Math.round(y)}`, e);
            }
          }}
          title={
            isConnectingActive
              ? isSourceNode
                ? 'Click lower on this lifeline to create a self-message'
                : 'Click at any height on this lifeline to connect a horizontal message'
              : 'Drag from any point on this lifeline to draw a message'
          }
        >
          {dotY !== null && (
            <div
              style={{
                left: '50%',
                top: `${dotY - minY}px`,
                transform: 'translate(-50%, -50%)',
              }}
              className={`absolute w-3.5 h-3.5 rounded-full border-2 pointer-events-none transition-transform ${
                isHorizontalMatch
                  ? 'bg-emerald-400 border-white ring-4 ring-emerald-400/40 scale-125'
                  : isConnectingActive
                  ? 'bg-emerald-400 border-white ring-3 ring-emerald-400/30 scale-115'
                  : 'bg-sky-500 border-white shadow-md scale-110'
              }`}
            />
          )}
        </div>
      );
    }

    const isSourceNode = isConnectingActive && connectingSourceNodeId === node.id;
    const isTargetCandidate = isConnectingActive && connectingSourceNodeId !== node.id;
    const isDoubled = isNodeDoubledAnchors(node);
    const anchorDefs = getNodeAnchorDefinitions(node);

    return (
      <>
        {anchorDefs.map(def => {
          const relCoords = getNodeAnchorRelativeCoords(node, def.id);
          return (
            <div
              key={def.id}
              data-anchor-id={def.id}
              data-node-id={node.id}
              style={{
                left: `${relCoords.x}px`,
                top: `${relCoords.y}px`,
                transform: 'translate(-50%, -50%)',
              }}
              className={`absolute flex items-center justify-center z-30 cursor-crosshair pointer-events-auto group/anchor ${
                isDoubled ? 'w-5 h-5' : 'w-7 h-7'
              }`}
              onMouseDown={e => {
                e.stopPropagation();
                onStartConnection?.(node.id, def.id, e);
              }}
              onMouseUp={e => {
                if (isConnectingActive) {
                  e.stopPropagation();
                  onCompleteConnection?.(node.id, def.id, e);
                }
              }}
              onClick={e => {
                if (isConnectingActive) {
                  e.stopPropagation();
                  onCompleteConnection?.(node.id, def.id, e);
                }
              }}
              title={
                isTargetCandidate
                  ? `Stick connection to ${def.label}`
                  : `Connect from ${def.label}`
              }
            >
              {/* Visible anchor point circle with enlarged hover effect */}
              <div
                className={`rounded-full border-2 transition-all ${
                  isDoubled ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'
                } ${
                  isTargetCandidate
                    ? 'opacity-100 bg-emerald-400 border-white dark:border-slate-900 scale-140 ring-4 ring-emerald-400/40 animate-pulse'
                    : isSourceNode
                    ? 'opacity-90 bg-blue-600 border-white scale-110'
                    : 'opacity-0 group-hover:opacity-100 group-hover/anchor:opacity-100 bg-sky-500 hover:bg-emerald-400 border-white dark:border-slate-900 shadow-md group-hover/anchor:scale-130'
                }`}
              />
            </div>
          );
        })}
      </>
    );
  };

  // Node Content based on type
  const renderNodeBody = () => {
    // Dedicated Image Node Renderer: Displays the node as a smaller version of the image with label and expand button
    if (
      node.type === 'image' ||
      node.type === 'image-attachment' ||
      (node.images && node.images.length > 0 && (node.id.startsWith('node-img-') || node.data?.displayAsImagePreview || node.data?.isImageNode))
    ) {
      const primaryImage = node.images && node.images.length > 0 ? node.images[0] : null;
      const fill = node.style?.fill || '#0f172a';
      const stroke = node.style?.stroke || '#38bdf8';
      const strokeWidth = node.style?.strokeWidth ?? 2;
      const rounded = node.style?.rounded !== undefined ? `${node.style.rounded}px` : '10px';
      const textColor = node.style?.textColor || '#f8fafc';

      return (
        <div
          className="flex flex-col h-full w-full shadow-2xl transition-all overflow-hidden group/imgcard relative focus:outline-none"
          style={{
            backgroundColor: fill,
            borderColor: stroke,
            borderWidth: `${strokeWidth}px`,
            borderStyle: node.style?.strokeDasharray ? 'dashed' : 'solid',
            borderRadius: rounded,
            color: textColor,
          }}
          onDragOver={e => {
            if (!isReadOnly && onAttachImageFile && Array.from(e.dataTransfer.types).includes('Files')) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onDrop={e => {
            if (isReadOnly || !onAttachImageFile) return;
            const file = extractImageFileFromDataTransfer(e.dataTransfer);
            if (file) {
              e.preventDefault();
              e.stopPropagation();
              onAttachImageFile(file, node.id);
            }
          }}
        >
          {/* Hidden file input for direct upload into this Image node */}
          <input
            ref={imageNodeFileInputRef}
            type="file"
            accept="image/*,.png,.jpg,.jpeg,.webp,.svg,.gif"
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0];
              if (file && onAttachImageFile) {
                onAttachImageFile(file, node.id);
                e.target.value = '';
              }
            }}
          />

          {/* Hidden paste trap activated when browser blocks navigator.clipboard.read() */}
          {isAwaitingImagePaste && (
            <textarea
              ref={imagePasteTrapRef}
              aria-label="Paste image from clipboard"
              data-image-paste-trap="true"
              value=""
              onChange={() => {}}
              onMouseDown={e => e.stopPropagation()}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setIsAwaitingImagePaste(false);
                }
              }}
              onPaste={e => {
                const file = extractImageFileFromDataTransfer(e.clipboardData);
                e.preventDefault();
                e.stopPropagation();
                setIsAwaitingImagePaste(false);
                if (file && onAttachImageFile) {
                  onAttachImageFile(file, node.id);
                } else {
                  setImagePasteNotice('Clipboard does not contain an image');
                  window.setTimeout(() => setImagePasteNotice(null), 2500);
                }
              }}
              onBlur={() => setIsAwaitingImagePaste(false)}
              className="sr-only"
            />
          )}

          {/* Main Miniature Image Area */}
          <div className="flex-1 w-full min-h-0 relative bg-slate-950/80 overflow-hidden flex items-center justify-center">
            {primaryImage?.url ? (
              <>
                <img
                  src={primaryImage.url}
                  alt={primaryImage.title || node.label}
                  className="w-full h-full object-contain pointer-events-none select-none transition-transform duration-200 group-hover/imgcard:scale-105"
                  loading="lazy"
                />
                {/* Subtle dark gradient overlay at top/bottom for readability */}
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-transparent pointer-events-none" />

                {/* Top-right action buttons: Paste / Expand */}
                <div className="absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover/imgcard:opacity-100 transition-all pointer-events-auto">
                  {!isReadOnly && onAttachImageFile && (
                    <button
                      type="button"
                      onClick={handleTriggerImageNodePaste}
                      className="p-1 rounded-md bg-slate-900/85 hover:bg-emerald-600 text-white shadow-lg backdrop-blur-sm cursor-pointer transition-colors"
                      title="Paste image from clipboard into this node"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5 text-white" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      onOpenImageLightbox?.(primaryImage, node.images);
                    }}
                    className="p-1 rounded-md bg-slate-900/85 hover:bg-sky-600 text-white shadow-lg backdrop-blur-sm cursor-pointer transition-colors"
                    title="Click to view full size image"
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-white" />
                  </button>
                </div>

                {/* Multi-image count pill if more than 1 image */}
                {node.images && node.images.length > 1 && (
                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-slate-900/85 text-[8px] font-mono font-bold text-sky-300 border border-sky-500/40 shadow backdrop-blur-sm pointer-events-none">
                    1/{node.images.length}
                  </span>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center p-2 text-center gap-1.5 w-full">
                <ImageIcon className="w-6 h-6 text-sky-400/70" />
                {!isReadOnly && onAttachImageFile ? (
                  <>
                    <div className="flex items-center justify-center gap-1 pointer-events-auto">
                      <button
                        type="button"
                        onClick={handleTriggerImageNodePaste}
                        className="px-2 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[9.5px] font-semibold flex items-center gap-1 shadow-sm cursor-pointer transition-colors"
                        title="Paste screenshot or copied image from clipboard"
                      >
                        <ClipboardPaste className="w-3 h-3" />
                        <span>Paste</span>
                      </button>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          imageNodeFileInputRef.current?.click();
                        }}
                        className="px-1.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[9.5px] font-medium flex items-center gap-1 border border-slate-700 cursor-pointer transition-colors"
                        title="Choose an image file from disk"
                      >
                        <Upload className="w-2.5 h-2.5" />
                        <span>File</span>
                      </button>
                    </div>
                    <span className="text-[8.5px] font-mono text-slate-400 leading-tight px-1">
                      {isAwaitingImagePaste
                        ? 'Press Ctrl+V now to paste'
                        : imagePasteNotice || 'or select & press Ctrl+V'}
                    </span>
                  </>
                ) : (
                  <span className="text-[10px] font-mono text-slate-400">No image attached</span>
                )}
              </div>
            )}

            {primaryImage?.url && (isAwaitingImagePaste || imagePasteNotice) && (
              <div className="absolute inset-x-1.5 bottom-1.5 px-2 py-1 rounded bg-slate-950/95 border border-sky-500/60 text-[9px] font-mono text-sky-200 text-center shadow-lg pointer-events-none">
                {isAwaitingImagePaste ? 'Press Ctrl+V now to paste' : imagePasteNotice}
              </div>
            )}
          </div>

          {/* Bottom Title / Caption Bar */}
          <div className="px-2 py-1 bg-slate-950/95 border-t border-slate-800/80 flex items-center justify-between shrink-0 gap-1 min-w-0">
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <ImageIcon className="w-3 h-3 text-sky-400 shrink-0" />
              <span className="text-[10px] font-medium text-slate-200 truncate select-none leading-tight">
                {node.label}
              </span>
            </div>
            {primaryImage?.size && (
              <span className="text-[8px] font-mono text-slate-400 shrink-0">
                {(primaryImage.size / 1024).toFixed(0)}K
              </span>
            )}
          </div>
        </div>
      );
    }

    switch (node.type) {
      // 1. ERD Entity Table
      case 'erd-entity': {
        const fields = node.data?.fields || [];
        const fill = node.style?.fill || 'rgba(15, 23, 42, 0.95)';
        const stroke = node.style?.stroke || '#0284c7';
        return (
          <div
            className="flex flex-col h-full border-2 rounded-md shadow-xl overflow-hidden text-xs"
            style={{ backgroundColor: fill, borderColor: stroke }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-3 py-1.5 bg-sky-950/80 border-b border-sky-500/40 text-sky-300 font-semibold tracking-wide">
              <div className="flex items-center gap-1.5 truncate">
                <Table className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="truncate">{node.data?.tableName || node.label}</span>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-[10px] text-sky-400/80 font-mono">TABLE</span>
                <span className="text-[9px] px-1 py-0.2 rounded bg-sky-900/60 text-sky-300 font-mono">
                  {fields.length} cols
                </span>
              </div>
            </div>
            {/* Fields list */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 p-1">
              {fields.length === 0 ? (
                <div className="p-2 text-center text-[10px] text-slate-500 italic">
                  No columns defined. Select node to add schema in Inspector.
                </div>
              ) : (
                fields.map((f: any, idx: number) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-2 py-1 hover:bg-slate-800/60 font-mono text-[11px] rounded transition-colors group/col"
                  >
                    <div className="flex items-center gap-1.5 truncate">
                      {f.isPk && (
                        <span className="px-1 py-0.2 bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[9px] font-bold rounded">
                          PK
                        </span>
                      )}
                      {f.isFk && (
                        <span className="px-1 py-0.2 bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[9px] font-bold rounded">
                          FK
                        </span>
                      )}
                      {f.isUnique && (
                        <span className="px-1 py-0.2 bg-teal-500/20 text-teal-300 border border-teal-500/30 text-[9px] font-bold rounded">
                          UQ
                        </span>
                      )}
                      <span className="text-slate-200 truncate">{f.name}</span>
                    </div>
                    <div className="flex items-center gap-1 text-[10px] text-slate-400 shrink-0 ml-2">
                      <span>{f.type}</span>
                      {f.isNullable && <span className="text-slate-500 text-[8px] italic">null</span>}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        );
      }

      // 2. BPMN Event (Start, Intermediate, End)
      case 'bpmn-event': {
        const eventType = node.data?.eventType || 'start';
        const isEnd = eventType === 'end';
        const defaultFill = isEnd ? '#ef4444' : '#10b981';
        const defaultStroke = isEnd ? '#b91c1c' : '#059669';
        const fill = node.style?.fill || defaultFill;
        const stroke = node.style?.stroke || defaultStroke;

        return (
          <div
            className="flex flex-col items-center justify-center h-full rounded-full shadow-lg text-white font-medium p-2 text-center transition-all"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: isEnd ? '4px' : '2px',
            }}
          >
            <span className="text-[11px] leading-tight px-1 font-semibold truncate max-w-[90%]">
              {node.label}
            </span>
          </div>
        );
      }

      // 3. BPMN Task / Sub-Process
      case 'bpmn-task': {
        const isSubprocess = node.data?.taskType === 'subprocess' || !!node.drilldownPageId;
        const defaultFill = isSubprocess ? 'rgba(88, 28, 135, 0.85)' : 'rgba(15, 23, 42, 0.95)';
        const defaultStroke = isSubprocess ? '#a855f7' : '#3b82f6';
        const fill = node.style?.fill || defaultFill;
        const stroke = node.style?.stroke || defaultStroke;

        return (
          <div
            className="flex flex-col justify-between h-full p-2.5 rounded-lg shadow-xl text-left border-2 transition-all"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderStyle: isSubprocess ? 'dashed' : 'solid',
            }}
          >
            <div className="flex items-start justify-between gap-1">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center gap-1">
                {isSubprocess ? <Layers className="w-3 h-3 text-purple-400" /> : <Cpu className="w-3 h-3 text-blue-400" />}
                {node.data?.taskType || 'Task'}
              </span>
              {node.drilldownPageId && (
                <button
                  onClick={e => {
                    e.stopPropagation();
                    if (node.drilldownPageId) onDrillDown?.(node.drilldownPageId);
                  }}
                  className="flex items-center gap-0.5 px-1.5 py-0.5 bg-purple-500/30 hover:bg-purple-500 text-purple-200 hover:text-white rounded text-[10px] font-semibold transition-all cursor-pointer shadow-sm"
                  title="Drill down into sub-process diagram"
                >
                  <ArrowUpRight className="w-3 h-3" />
                  Drill-down
                </button>
              )}
            </div>

            <div className="font-medium text-xs text-slate-100 leading-snug line-clamp-2 my-1">
              {node.label}
            </div>

            <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-700/50">
              <span>{node.data?.duration || 'Standard SLA'}</span>
              {isSubprocess && <span className="font-mono text-purple-300 font-bold">[ + ]</span>}
            </div>
          </div>
        );
      }

      // 4. True Geometric Diamond Rhombus (ERD Relationship, Flow Decision, BPMN Gateway)
      case 'bpmn-gateway':
      case 'flow-decision':
      case 'erd-relation': {
        const isBPMN = node.type === 'bpmn-gateway';
        const fill = node.style?.fill || (isBPMN ? '#f59e0b' : 'rgba(30, 41, 59, 0.95)');
        const stroke = node.style?.stroke || (isBPMN ? '#d97706' : '#0ea5e9');
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';

        // Half-dimensions for geometric rhombus:
        // Top: (w/2, pad)
        // Right: (w - pad, h/2)
        // Bottom: (w/2, h - pad)
        // Left: (pad, h/2)
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const points = `${w / 2},${pad} ${w - pad},${h / 2} ${w / 2},${h - pad} ${pad},${h / 2}`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <polygon
                points={points}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeDasharray={node.style?.strokeDasharray}
                strokeLinejoin="round"
              />
            </svg>
            <div className="relative z-10 text-center px-4 max-w-[80%] flex flex-col items-center justify-center pointer-events-none select-none">
              <span
                className="font-semibold text-xs leading-tight line-clamp-2"
                style={{ color: textColor }}
              >
                {node.label}
              </span>
              {node.data?.relationshipType && (
                <span className="text-[9px] font-mono opacity-80 mt-0.5 px-1.5 py-0.2 bg-black/40 rounded text-cyan-200">
                  {node.data.relationshipType}
                </span>
              )}
            </div>
          </div>
        );
      }

      // Cloud Storage Bucket Shape (AWS S3, Google Cloud Storage, Azure Blob)
      case 'cloud-bucket': {
        const fill = node.style?.fill || 'rgba(15, 23, 42, 0.95)';
        const stroke = node.style?.stroke || '#0284c7';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#38bdf8';
        const w = node.width;
        const h = node.height;

        return (
          <div className="relative w-full h-full flex flex-col items-center justify-between p-2 overflow-visible">
            {/* SVG Bucket graphic */}
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-lg"
              viewBox={`0 0 ${w} ${h}`}
            >
              {/* Arched bucket handle */}
              <path
                d={`M ${w * 0.25} ${h * 0.28} C ${w * 0.25} ${h * 0.04}, ${w * 0.75} ${h * 0.04}, ${w * 0.75} ${h * 0.28}`}
                fill="none"
                stroke={stroke}
                strokeWidth={Math.max(strokeWidth - 0.5, 1.5)}
                strokeDasharray="3 2"
              />
              {/* Bucket Body (tapered cylinder) */}
              <path
                d={`M ${w * 0.12} ${h * 0.3} 
                   C ${w * 0.12} ${h * 0.4}, ${w * 0.18} ${h * 0.85}, ${w * 0.22} ${h * 0.92}
                   C ${w * 0.35} ${h * 0.98}, ${w * 0.65} ${h * 0.98}, ${w * 0.78} ${h * 0.92}
                   C ${w * 0.82} ${h * 0.85}, ${w * 0.88} ${h * 0.4}, ${w * 0.88} ${h * 0.3} Z`}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
              {/* Bucket Rim (Top Ellipse) */}
              <ellipse
                cx={w / 2}
                cy={h * 0.3}
                rx={w * 0.38}
                ry={h * 0.11}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
              />
              {/* Inner Rim depth */}
              <ellipse
                cx={w / 2}
                cy={h * 0.3}
                rx={w * 0.32}
                ry={h * 0.07}
                fill="rgba(0, 0, 0, 0.3)"
              />
              {/* Horizontal decorative bucket ring */}
              <path
                d={`M ${w * 0.16} ${h * 0.58} C ${w * 0.32} ${h * 0.66}, ${w * 0.68} ${h * 0.66}, ${w * 0.84} ${h * 0.58}`}
                fill="none"
                stroke={stroke}
                strokeWidth={1}
                opacity={0.6}
              />
            </svg>

            {/* Bucket Content & Label */}
            <div className="relative z-10 w-full h-full flex flex-col items-center justify-center pt-5 px-2 text-center pointer-events-none select-none">
              <div className="flex items-center gap-1 text-[10px] font-mono font-bold text-sky-400 bg-black/40 px-1.5 py-0.5 rounded border border-sky-500/30 mb-1">
                <Database className="w-3 h-3" />
                <span>{node.data?.storageClass || 'BUCKET'}</span>
              </div>
              <span
                className="text-xs font-bold leading-tight line-clamp-2 max-w-[90%]"
                style={{ color: textColor }}
              >
                {node.label}
              </span>
              {node.data?.region && (
                <span className="text-[9px] font-mono text-slate-400 mt-0.5 truncate max-w-[85%]">
                  {node.data.region}
                </span>
              )}
            </div>
          </div>
        );
      }

      // 5. Swimlane Pool / Container
      case 'swimlane-pool': {
        const lanes: string[] = node.data?.lanes || ['Default Lane'];
        return (
          <div className="flex flex-col h-full border-2 border-blue-500/60 bg-slate-900/40 rounded-lg shadow-sm overflow-hidden pointer-events-auto">
            {/* Pool Header */}
            <div className="flex items-center justify-between px-3 py-1.5 bg-blue-950/70 border-b border-blue-500/40 text-blue-300 font-semibold text-xs tracking-wider">
              <span className="flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-blue-400" />
                {node.label}
              </span>
              <span className="text-[10px] text-blue-400/80 font-mono">POOL CONTAINER</span>
            </div>
            {/* Lanes Visual Breakdown */}
            <div className="flex-1 flex flex-col divide-y divide-blue-500/20">
              {lanes.map((lane, i) => (
                <div key={i} className="flex-1 p-2 bg-slate-950/20 relative">
                  <span className="text-[11px] font-mono uppercase text-slate-400 bg-slate-900/80 px-2 py-0.5 rounded border border-slate-800">
                    {lane}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      }

      // 6. Generic Nested Group Container
      case 'group-container': {
        return (
          <div className="flex flex-col h-full border-2 border-dashed border-slate-500/70 bg-slate-900/30 rounded-lg p-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-300 pb-1 border-b border-slate-700/40">
              <span>{node.label}</span>
              <span className="text-[10px] font-mono text-slate-400">NESTED GROUP</span>
            </div>
          </div>
        );
      }

      // 7. UML Class
      case 'uml-class': {
        const attrs = node.data?.attributes || [];
        const methods = node.data?.methods || [];
        const defaultFill = 'rgba(15, 23, 42, 0.95)';
        const defaultStroke = '#06b6d4';
        const fill = node.style?.fill || defaultFill;
        const stroke = node.style?.stroke || defaultStroke;

        return (
          <div
            className="flex flex-col h-full rounded-md shadow-xl overflow-hidden text-xs transition-colors"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: `${node.style?.strokeWidth ?? 2}px`,
              borderStyle: 'solid',
            }}
          >
            <div className="px-3 py-1.5 bg-black/40 border-b border-white/10 text-center">
              {node.data?.stereotype && (
                <div className="text-[10px] text-cyan-400 font-mono">«{node.data.stereotype}»</div>
              )}
              <div className="font-bold text-white truncate">{node.label}</div>
            </div>
            {/* Attributes */}
            <div className="px-2.5 py-1.5 border-b border-white/10 font-mono text-[11px] text-slate-300 divide-y divide-white/5 max-h-[80px] overflow-y-auto">
              {attrs.map((a: string, i: number) => (
                <div key={i} className="py-0.5 truncate">{a}</div>
              ))}
            </div>
            {/* Methods */}
            <div className="flex-1 px-2.5 py-1.5 font-mono text-[11px] text-slate-300 divide-y divide-white/5 overflow-y-auto">
              {methods.map((m: string, i: number) => (
                <div key={i} className="py-0.5 text-cyan-200 truncate">{m}</div>
              ))}
            </div>
          </div>
        );
      }

      // 7b. UML Sequence Lifeline (Participant Header + Dashed Vertical Lifeline + Interactive Activation Bars)
      case 'uml-sequence-lifeline': {
        const { headerHeight, minY, maxY } = getSequenceLifelineBounds(node);
        const headerFill = node.style?.fill || '#ffffff';
        const strokeColor = node.style?.stroke || '#6366f1';
        const lifelineColor = node.data?.lifelineColor || strokeColor;
        const textColor = node.style?.textColor || '#0f172a';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const rounded = node.style?.rounded !== undefined ? `${node.style.rounded}px` : '4px';
        const participantKind = node.data?.participantKind || 'system';
        const stereotype = node.data?.stereotype;
        const barWidth = Number(node.data?.activationWidth) || 16;
        const activations: SequenceActivationBar[] = Array.isArray(node.data?.activations)
          ? node.data.activations
          : [];
        const lineHeightPx = Math.max(20, node.height - headerHeight);

        return (
          <div className="relative w-full h-full pointer-events-none select-none">
            {/* Participant Header Box */}
            <div
              style={{
                height: `${headerHeight}px`,
                backgroundColor: headerFill,
                borderColor: strokeColor,
                borderWidth: `${strokeWidth}px`,
                borderStyle: 'solid',
                borderRadius: rounded,
                color: textColor,
              }}
              className={`relative w-full flex flex-col items-center justify-center px-2 py-1 shadow-sm pointer-events-auto transition-shadow ${
                isSelected ? 'ring-2 ring-blue-500 ring-offset-1 ring-offset-transparent shadow-lg' : ''
              }`}
            >
              {stereotype && (
                <span className="text-[9px] font-mono opacity-75 leading-none mb-0.5">
                  «{stereotype}»
                </span>
              )}
              <div className="flex items-center justify-center gap-1 max-w-full">
                {participantKind === 'actor' && (
                  <User className="w-3.5 h-3.5 shrink-0 opacity-80" />
                )}
                {participantKind === 'database' && (
                  <Database className="w-3.5 h-3.5 shrink-0 opacity-80" />
                )}
                <span className="text-xs font-bold leading-tight text-center whitespace-pre-line break-words line-clamp-3">
                  {node.label}
                </span>
              </div>

              {/* Quick + Bar shortcut on selected lifeline */}
              {isSelected && !isReadOnly && (
                <button
                  type="button"
                  onMouseDown={e => e.stopPropagation()}
                  onClick={handleAddSequenceActivation}
                  className="absolute -bottom-2.5 right-1 px-1.5 py-0.5 rounded bg-teal-600 hover:bg-teal-500 text-white text-[9px] font-semibold shadow-md border border-white/40 cursor-pointer flex items-center gap-0.5 z-40 transition-transform hover:scale-105"
                  title="Add an Activation Bar on this lifeline"
                >
                  <Plus className="w-2.5 h-2.5" />
                  <span>Bar</span>
                </button>
              )}
            </div>

            {/* Vertical Dashed Lifeline Center Track */}
            <div
              style={{
                top: `${headerHeight}px`,
                height: `${lineHeightPx}px`,
                left: '50%',
                width: '20px',
                transform: 'translateX(-50%)',
              }}
              className="absolute pointer-events-auto flex justify-center"
            >
              <svg
                width="4"
                height="100%"
                className="overflow-visible pointer-events-none"
              >
                <line
                  x1="2"
                  y1="0"
                  x2="2"
                  y2={lineHeightPx}
                  stroke={lifelineColor}
                  strokeWidth={2}
                  strokeDasharray="6 5"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            {/* Activation Bars (Execution Specifications) */}
            {activations.map(bar => {
              const clampedStart = Math.max(minY - 2, Math.min(maxY - 20, bar.startY));
              const clampedEnd = Math.min(maxY, Math.max(clampedStart + 20, bar.endY));
              const barH = clampedEnd - clampedStart;
              const isBarSelected = selectedActivationId === bar.id;
              const barFill = bar.fill || '#99f6e4';
              const barStroke = bar.stroke || '#64748b';

              return (
                <div
                  key={bar.id}
                  style={{
                    left: '50%',
                    top: `${clampedStart}px`,
                    width: `${barWidth}px`,
                    height: `${barH}px`,
                    transform: 'translateX(-50%)',
                    backgroundColor: barFill,
                    borderColor: isBarSelected ? '#0284c7' : barStroke,
                    borderWidth: isBarSelected ? '2px' : '1.5px',
                    borderStyle: 'solid',
                  }}
                  className={`absolute rounded-[2px] shadow-xs transition-shadow ${
                    isConnectingActive
                      ? 'pointer-events-none z-10'
                      : `pointer-events-auto ${!isReadOnly ? 'cursor-ns-resize' : ''}`
                  } ${isBarSelected ? 'ring-2 ring-sky-400/50 z-25' : 'z-20'}`}
                  onMouseDown={e => {
                    if (isReadOnly) return;
                    e.stopPropagation();
                    if (!isSelected) {
                      onNodeMouseDown?.(node.id, e);
                    }
                    setSelectedActivationId(bar.id);
                    setDraggingActivation({
                      barId: bar.id,
                      mode: 'move',
                      startClientY: e.clientY,
                      origStartY: clampedStart,
                      origEndY: clampedEnd,
                    });
                  }}
                  onClick={e => {
                    e.stopPropagation();
                    setSelectedActivationId(bar.id);
                  }}
                  title="Activation Bar — Drag to move vertically, drag top/bottom edges to resize"
                >
                  {!isReadOnly && (
                    <>
                      {/* Top edge resize handle */}
                      <div
                        className="absolute -top-1 left-0 right-0 h-2.5 cursor-ns-resize flex items-center justify-center"
                        onMouseDown={e => {
                          e.stopPropagation();
                          setSelectedActivationId(bar.id);
                          setDraggingActivation({
                            barId: bar.id,
                            mode: 'top',
                            startClientY: e.clientY,
                            origStartY: clampedStart,
                            origEndY: clampedEnd,
                          });
                        }}
                        title="Drag top edge to resize activation"
                      >
                        <div className={`w-2.5 h-1 rounded-full ${isBarSelected ? 'bg-sky-500' : 'bg-transparent hover:bg-sky-400'}`} />
                      </div>

                      {/* Bottom edge resize handle */}
                      <div
                        className="absolute -bottom-1 left-0 right-0 h-2.5 cursor-ns-resize flex items-center justify-center"
                        onMouseDown={e => {
                          e.stopPropagation();
                          setSelectedActivationId(bar.id);
                          setDraggingActivation({
                            barId: bar.id,
                            mode: 'bottom',
                            startClientY: e.clientY,
                            origStartY: clampedStart,
                            origEndY: clampedEnd,
                          });
                        }}
                        title="Drag bottom edge to resize activation"
                      >
                        <div className={`w-2.5 h-1 rounded-full ${isBarSelected ? 'bg-sky-500' : 'bg-transparent hover:bg-sky-400'}`} />
                      </div>

                      {/* Quick Bar Actions when this activation bar is selected */}
                      {isSelected && isBarSelected && (
                        <div
                          className="absolute left-full ml-1.5 top-0 flex items-center gap-0.5 bg-slate-900/95 border border-slate-700 rounded-md p-0.5 shadow-lg z-40"
                          onMouseDown={e => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              const nextFill = barFill === '#ffffff' ? '#99f6e4' : '#ffffff';
                              const nextList = activations.map(b =>
                                b.id === bar.id ? { ...b, fill: nextFill } : b
                              );
                              onUpdateNodeContent?.(node.id, { data: { activations: nextList } });
                            }}
                            className="w-3.5 h-3.5 rounded-sm border border-white/50 cursor-pointer"
                            style={{ backgroundColor: barFill === '#ffffff' ? '#99f6e4' : '#ffffff' }}
                            title="Toggle White / Mint Teal activation bar fill"
                          />
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              const nextList = activations.filter(b => b.id !== bar.id);
                              onUpdateNodeContent?.(node.id, { data: { activations: nextList } });
                              setSelectedActivationId(null);
                            }}
                            className="p-0.5 text-rose-400 hover:text-rose-200 cursor-pointer"
                            title="Remove activation bar"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        );
      }

      // 7c. Standalone UML Sequence Activation Bar
      case 'uml-sequence-activation': {
        const fill = node.style?.fill || '#99f6e4';
        const stroke = node.style?.stroke || '#64748b';
        const strokeWidth = node.style?.strokeWidth ?? 1.5;
        return (
          <div
            className="w-full h-full rounded-[2px] shadow-xs pointer-events-auto"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              borderStyle: 'solid',
            }}
          />
        );
      }

      // 7d. UML Sequence Combined Fragment (alt / opt / loop / par / break)
      case 'uml-sequence-fragment': {
        const fill = node.style?.fill || 'rgba(148, 163, 184, 0.06)';
        const stroke = node.style?.stroke || '#64748b';
        const textColor = node.style?.textColor || '#1e293b';
        const operator = node.data?.operator || 'alt';
        const guard = node.data?.guard || node.label || 'condition';
        const hasElse = Boolean(node.data?.hasElse);
        const elseGuard = node.data?.elseGuard || 'else';
        const elseRatio = Math.min(0.85, Math.max(0.25, Number(node.data?.elseRatio) || 0.55));

        return (
          <div
            className={`relative w-full h-full rounded-[4px] pointer-events-none ${
              isSelected ? 'ring-2 ring-blue-400/70' : ''
            }`}
            style={{
              backgroundColor: fill,
              border: `1.5px solid ${stroke}`,
            }}
          >
            {/* Top-left Operator Pentagon Tab (draggable/selectable handle) */}
            <div className="flex items-center gap-2 pointer-events-auto">
              <div
                className="px-2.5 py-1 text-[11px] font-bold tracking-wide shadow-xs"
                style={{
                  backgroundColor: stroke,
                  color: '#ffffff',
                  clipPath: 'polygon(0 0, 100% 0, 100% 65%, calc(100% - 9px) 100%, 0 100%)',
                  paddingRight: '14px',
                }}
              >
                {operator}
              </div>
              {guard && (
                <span
                  className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/75"
                  style={{ color: textColor }}
                >
                  [{guard}]
                </span>
              )}
            </div>

            {/* Optional [else] Compartment Divider */}
            {hasElse && (
              <div
                style={{
                  top: `${elseRatio * 100}%`,
                  borderTop: `1.5px dashed ${stroke}`,
                }}
                className="absolute left-0 right-0 pointer-events-none"
              >
                <span
                  className="inline-block ml-2 mt-0.5 text-[10px] font-medium px-1.5 py-0.2 rounded bg-white/80 dark:bg-slate-900/75"
                  style={{ color: textColor }}
                >
                  [{elseGuard}]
                </span>
              </div>
            )}
          </div>
        );
      }

      // 8. DFD Process (Round bubble)
      case 'dfd-process': {
        const fill = node.style?.fill || 'rgba(3, 105, 161, 0.85)';
        const stroke = node.style?.stroke || '#38bdf8';
        return (
          <div
            className="flex flex-col items-center justify-center h-full rounded-full text-sky-100 p-3 shadow-xl text-center transition-colors"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: `${node.style?.strokeWidth ?? 2}px`,
            }}
          >
            <span className="text-[10px] font-mono text-sky-300 font-bold">{node.data?.processNumber || '1.0'}</span>
            <span className="text-xs font-semibold leading-tight mt-1 line-clamp-3">{node.label}</span>
          </div>
        );
      }

      // 9. DFD Store (Yourdon Open Box)
      case 'dfd-store': {
        const fill = node.style?.fill || 'rgba(30, 41, 59, 0.9)';
        const stroke = node.style?.stroke || '#fbbf24';
        return (
          <div
            className="flex items-center justify-start h-full px-3 shadow-lg transition-colors"
            style={{
              backgroundColor: fill,
              borderTopColor: stroke,
              borderBottomColor: stroke,
              borderTopWidth: '2px',
              borderBottomWidth: '2px',
            }}
          >
            <span className="font-mono text-xs font-bold text-amber-400 mr-2 border-r border-amber-500/40 pr-2">
              {node.data?.storeId || 'D1'}
            </span>
            <span className="text-xs font-medium text-slate-200 truncate">{node.label}</span>
          </div>
        );
      }

      // 10. DFD External Entity
      case 'dfd-entity': {
        const fill = node.style?.fill || 'rgba(51, 65, 85, 0.9)';
        const stroke = node.style?.stroke || '#94a3b8';
        return (
          <div
            className="flex items-center justify-center h-full rounded p-2 text-center shadow-lg transition-colors"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: '2px',
            }}
          >
            <span className="text-xs font-semibold text-slate-200">{node.label}</span>
          </div>
        );
      }

      // 11. IDEF0 Box
      case 'idef0-box': {
        const fill = node.style?.fill || 'rgba(30, 41, 59, 0.95)';
        const stroke = node.style?.stroke || '#3b82f6';
        return (
          <div
            className="flex flex-col justify-between h-full rounded p-3 text-left shadow-xl transition-colors"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: '2px',
            }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-blue-400 font-mono">{node.data?.boxNumber || 'A0'}</span>
              <span className="text-[9px] font-mono text-slate-400">IDEF0 FUNCTION</span>
            </div>
            <div className="text-xs font-semibold text-slate-100 my-auto text-center px-1">
              {node.label}
            </div>
            <div className="text-[9px] text-slate-400 flex justify-between border-t border-slate-800 pt-1">
              <span>I/C</span>
              <span>O/M</span>
            </div>
          </div>
        );
      }

      // 12. CEQA Phase Box
      case 'ceqa-phase':
      case 'ceqa-review':
      case 'ceqa-eir': {
        return (
          <div className="flex flex-col justify-between h-full bg-slate-900/95 border-2 border-emerald-500/90 rounded-lg p-2.5 shadow-xl text-left">
            <div className="flex items-center justify-between text-[10px]">
              <span className="px-1.5 py-0.5 bg-emerald-500/20 text-emerald-300 font-bold rounded font-mono">
                {node.data?.phaseNumber || 'CEQA'}
              </span>
              <span className="text-slate-400 font-mono text-[9px] truncate max-w-[100px]">
                {node.data?.statute || 'CEQA § 15000'}
              </span>
            </div>
            <div className="text-xs font-semibold text-slate-100 my-1 line-clamp-2">
              {node.label}
            </div>
            <div className="flex items-center gap-1 text-[10px] text-amber-300 font-mono pt-1 border-t border-slate-800">
              <Clock className="w-3 h-3 shrink-0" />
              <span className="truncate">{node.data?.deadline || 'Statutory review'}</span>
            </div>
          </div>
        );
      }

      // 13. SIPOC Card
      case 'sipoc-card': {
        const items = node.data?.items || [];
        return (
          <div className="flex flex-col h-full bg-slate-900/95 border-2 border-amber-500/80 rounded-lg shadow-xl overflow-hidden text-xs">
            <div className="px-2.5 py-1.5 bg-amber-950/80 border-b border-amber-500/40 font-bold text-amber-300 text-center tracking-wider">
              {node.label}
            </div>
            <div className="flex-1 p-2 space-y-1.5 overflow-y-auto">
              {items.map((item: string, idx: number) => (
                <div key={idx} className="p-1.5 bg-slate-800/80 rounded border border-slate-700/60 text-[11px] text-slate-200">
                  {item}
                </div>
              ))}
            </div>
          </div>
        );
      }

      // 14. PERT Activity Node (6-Quadrant)
      case 'pert-activity': {
        const isCritical = node.data?.isCritical;
        return (
          <div
            className={`flex flex-col h-full bg-slate-900 border-2 rounded-md shadow-2xl overflow-hidden text-xs ${
              isCritical ? 'border-rose-500 ring-2 ring-rose-500/30' : 'border-blue-500'
            }`}
          >
            {/* Top row: ES | Duration | EF */}
            <div className="grid grid-cols-3 text-center border-b border-slate-800 bg-slate-950 text-[10px] font-mono py-0.5">
              <div className="border-r border-slate-800 text-sky-400" title="Early Start (ES)">ES: {node.data?.es ?? 0}</div>
              <div className="border-r border-slate-800 font-bold text-slate-200" title="Duration (D)">D: {node.data?.duration ?? 0}d</div>
              <div className="text-emerald-400" title="Early Finish (EF)">EF: {node.data?.ef ?? 0}</div>
            </div>
            {/* Center label */}
            <div className="flex-1 flex flex-col justify-center px-2 py-1 text-center">
              <span className="text-[11px] font-semibold text-slate-100 leading-tight line-clamp-2">
                {node.label}
              </span>
              {isCritical && (
                <span className="text-[9px] uppercase font-bold text-rose-400 tracking-wider mt-0.5">
                  ★ Critical Path
                </span>
              )}
            </div>
            {/* Bottom row: LS | Slack | LF */}
            <div className="grid grid-cols-3 text-center border-t border-slate-800 bg-slate-950 text-[10px] font-mono py-0.5">
              <div className="border-r border-slate-800 text-sky-400" title="Late Start (LS)">LS: {node.data?.ls ?? 0}</div>
              <div className={`border-r border-slate-800 font-bold ${node.data?.slack === 0 ? 'text-rose-400' : 'text-amber-400'}`} title="Slack Buffer">
                S: {node.data?.slack ?? 0}
              </div>
              <div className="text-emerald-400" title="Late Finish (LF)">LF: {node.data?.lf ?? 0}</div>
            </div>
          </div>
        );
      }

      // 15. Gantt Task / Milestone Node
      case 'gantt-task': {
        const progress = Math.min(100, Math.max(0, Number(node.data?.progress ?? 0)));
        const isMilestone = !!node.data?.isMilestone;
        const status = node.data?.status || (progress === 100 ? 'completed' : progress > 0 ? 'in-progress' : 'not-started');
        const fill = node.style?.fill || 'rgba(15, 23, 42, 0.95)';
        const stroke = node.style?.stroke || (isMilestone ? '#f59e0b' : '#10b981');
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, 'rgba(15, 23, 42, 0.95)');

        const statusColors: Record<string, { bg: string; text: string; border: string }> = {
          completed: { bg: 'bg-emerald-500/20', text: 'text-emerald-300', border: 'border-emerald-500/30' },
          'in-progress': { bg: 'bg-sky-500/20', text: 'text-sky-300', border: 'border-sky-500/30' },
          blocked: { bg: 'bg-rose-500/20', text: 'text-rose-300', border: 'border-rose-500/30' },
          'on-hold': { bg: 'bg-amber-500/20', text: 'text-amber-300', border: 'border-amber-500/30' },
          'not-started': { bg: 'bg-slate-700/30', text: 'text-slate-400', border: 'border-slate-600/30' },
        };
        const sColor = statusColors[status] || statusColors['in-progress'];

        return (
          <div
            className="flex flex-col justify-between h-full p-2.5 rounded-lg shadow-xl text-left border-2 transition-all relative overflow-hidden"
            style={{
              ...bgStyle,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
            }}
          >
            {/* Header: Title and Milestone / Status */}
            <div className="flex items-start justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                {isMilestone ? (
                  <Milestone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <Calendar className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                )}
                <span className="font-bold text-xs truncate text-slate-100">
                  {node.label}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <span className={`text-[9px] font-mono px-1.5 py-0.2 rounded border font-semibold uppercase ${sColor.bg} ${sColor.text} ${sColor.border}`}>
                  {status}
                </span>
                <span className="font-mono text-xs font-bold text-emerald-400">
                  {progress}%
                </span>
              </div>
            </div>

            {/* Progress Track & Bar */}
            <div className="my-1.5">
              <div className="w-full bg-slate-950/80 border border-slate-700/60 h-2.5 rounded-full overflow-hidden p-0.5 shadow-inner">
                <div
                  className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full rounded-full transition-all duration-300 shadow-sm"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>

            {/* Footer Metadata */}
            <div className="flex items-center justify-between text-[9px] text-slate-400 font-mono pt-1 border-t border-slate-700/40">
              <span className="truncate max-w-[110px]">
                {node.data?.startDate ? `${node.data.startDate}` : 'Start'}
                {node.data?.endDate ? ` → ${node.data.endDate}` : ''}
              </span>
              <span className="text-slate-300 font-medium truncate max-w-[90px] text-right">
                {node.data?.assignee || 'Unassigned'}
              </span>
            </div>
          </div>
        );
      }

      // 16. Sticky Note (Excel-style dog-eared annotation note with customizable colors)
      case 'sticky-note': {
        const defaultColorMap: Record<string, { fill: string; stroke: string; text: string }> = {
          yellow: { fill: '#fef08a', stroke: '#eab308', text: '#713f12' },
          pink: { fill: '#fce7f3', stroke: '#f472b6', text: '#831843' },
          green: { fill: '#dcfce7', stroke: '#4ade80', text: '#14532d' },
          blue: { fill: '#e0f2fe', stroke: '#38bdf8', text: '#0c4a6e' },
          purple: { fill: '#f3e8ff', stroke: '#c084fc', text: '#581c87' },
          orange: { fill: '#ffedd5', stroke: '#fb923c', text: '#7c2d12' },
        };
        const colorKey = (node.data?.color || 'yellow').toLowerCase();
        const fallback = defaultColorMap[colorKey] || defaultColorMap.yellow;
        const fill = node.style?.fill || fallback.fill;
        const stroke = node.style?.stroke || fallback.stroke;
        const textColor = node.style?.textColor || fallback.text;
        const darkerFold = getDarkerShade(fill, 0.22);

        const docsText = node.documentation?.description?.trim() || '';
        const dataNotes = (node.data?.notes || node.data?.description || '').trim();
        const attachedNotes = node.stickyNotes && node.stickyNotes.length > 0
          ? node.stickyNotes.map(n => n.text).filter(Boolean).join('\n')
          : '';
        const combinedDocsNotes = [docsText, dataNotes, attachedNotes].filter(Boolean).join('\n\n');
        const fontConfig = resolveStickyFont(node.style, node.data);

        return (
          <div
            ref={stickyNoteContainerRef}
            className="relative flex flex-col justify-between h-full p-2.5 text-xs shadow-md select-none group/sticky overflow-hidden"
            style={{
              backgroundColor: fill,
              color: textColor,
              border: `1px solid ${stroke}`,
              borderRadius: '2px',
              clipPath: 'polygon(0 0, calc(100% - 16px) 0, 100% 16px, 100% 100%, 0 100%)',
              fontFamily: fontConfig.cssFamily,
            }}
          >
            {/* Excel-style folded dog-ear flap in top-right corner */}
            <div
              className="absolute top-0 right-0 w-4 h-4 pointer-events-none"
              style={{
                clipPath: 'polygon(0 0, 0 100%, 100% 100%)',
                backgroundColor: darkerFold,
                borderBottom: `1px solid ${stroke}`,
                borderLeft: `1px solid ${stroke}`,
                boxShadow: '-1px 1px 3px rgba(0,0,0,0.18)',
              }}
            />

            <div
              className="flex items-center justify-between pb-1 border-b text-[10px] pr-4 opacity-85 font-medium gap-1"
              style={{ borderColor: `${stroke}50` }}
            >
              <div className="flex items-center gap-1 truncate min-w-0">
                <StickyIcon className="w-3 h-3 shrink-0" />
                <span className="truncate">{node.data?.author || 'Note'}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {!isReadOnly && !isEditingStickyNote && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        setShowStickyFontMenu(v => !v);
                      }}
                      className={`p-0.5 rounded transition-opacity cursor-pointer ${
                        isSelected ? 'opacity-90' : 'opacity-0 group-hover/sticky:opacity-90'
                      } hover:bg-black/10 flex items-center gap-0.5`}
                      title={`Font: ${fontConfig.fontFamilyName} (${fontConfig.sizeId.toUpperCase()}). Click to change font style.`}
                    >
                      <Type className="w-2.5 h-2.5" />
                      <span className="text-[8.5px] font-semibold opacity-80" style={{ fontFamily: fontConfig.cssFamily }}>
                        {fontConfig.fontFamilyName === 'Handwriting' ? 'Hand' : fontConfig.fontFamilyName}
                      </span>
                    </button>
                    {showStickyFontMenu && (
                      <div
                        ref={stickyFontMenuRef}
                        className="absolute right-0 top-full mt-1 z-50 p-2 bg-slate-900/98 border border-slate-700 rounded-lg shadow-2xl text-slate-100 flex flex-col gap-1.5 min-w-[170px] backdrop-blur-md cursor-default select-none animate-in fade-in zoom-in-95 duration-100"
                        onClick={e => e.stopPropagation()}
                        onMouseDown={e => e.stopPropagation()}
                      >
                        <div className="text-[9px] uppercase font-mono font-bold text-amber-400 pb-1 border-b border-slate-800 flex items-center justify-between">
                          <span>Font Style</span>
                          <span className="text-slate-400 font-normal">{fontConfig.sizeId.toUpperCase()}</span>
                        </div>
                        <div className="flex flex-col gap-0.5">
                          {STICKY_FONT_FAMILIES.map(fam => (
                            <button
                              key={fam.id}
                              type="button"
                              onClick={() => {
                                handleUpdateStickyFontStyle({ fontPreset: fam.id });
                                setShowStickyFontMenu(false);
                              }}
                              className={`px-2 py-1 rounded text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                                fontConfig.familyId === fam.id
                                  ? 'bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30'
                                  : 'hover:bg-slate-800 text-slate-200'
                              }`}
                            >
                              <span style={{ fontFamily: fam.cssFamily }}>{fam.name}</span>
                              {fontConfig.familyId === fam.id && <Check className="w-3 h-3 text-amber-400" />}
                            </button>
                          ))}
                        </div>
                        <div className="pt-1 border-t border-slate-800 flex items-center justify-between gap-1 text-[9px] font-mono">
                          <span className="text-slate-400">Size:</span>
                          <div className="flex items-center gap-0.5">
                            {STICKY_FONT_SIZES.map(s => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => handleUpdateStickyFontStyle({ fontSizePreset: s.id })}
                                className={`px-1.5 py-0.5 rounded font-bold cursor-pointer transition-colors ${
                                  fontConfig.sizeId === s.id
                                    ? 'bg-amber-500 text-slate-950'
                                    : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                                }`}
                                title={s.title}
                              >
                                {s.label}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-0.5 ml-1">
                            <button
                              type="button"
                              onClick={() => handleUpdateStickyFontStyle({ isBold: !fontConfig.isBold })}
                              className={`px-1.5 py-0.5 rounded font-bold cursor-pointer transition-colors ${
                                fontConfig.isBold ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                              }`}
                              title="Toggle Bold"
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUpdateStickyFontStyle({ isItalic: !fontConfig.isItalic })}
                              className={`px-1.5 py-0.5 rounded italic cursor-pointer transition-colors ${
                                fontConfig.isItalic ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                              }`}
                              title="Toggle Italic"
                            >
                              I
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {!isReadOnly && !isEditingStickyNote && (
                  <>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        handleStartEditStickyNote();
                        setShowStickyTableMenu(true);
                      }}
                      className={`p-0.5 rounded transition-opacity cursor-pointer ${
                        isSelected ? 'opacity-90' : 'opacity-0 group-hover/sticky:opacity-90'
                      } hover:bg-black/10`}
                      title="Insert or format tables in sticky note"
                    >
                      <Table className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleStartEditStickyNote}
                      className={`p-0.5 rounded transition-opacity cursor-pointer ${
                        isSelected ? 'opacity-90' : 'opacity-0 group-hover/sticky:opacity-90'
                      } hover:bg-black/10`}
                      title="Edit note directly inside sticky note"
                    >
                      <Pencil className="w-2.5 h-2.5" />
                    </button>
                  </>
                )}
                {node.documentation?.status && (
                  <span className="text-[9px] uppercase font-mono opacity-70">
                    {node.documentation.status}
                  </span>
                )}
              </div>
            </div>

            {isEditingStickyNote ? (
              <div
                className="flex-1 flex flex-col pt-1 gap-1 min-h-0 cursor-default select-text"
                onMouseDown={e => e.stopPropagation()}
                onClick={e => e.stopPropagation()}
                onDoubleClick={e => e.stopPropagation()}
                onWheel={e => e.stopPropagation()}
              >
                <input
                  type="text"
                  value={editedStickyTitle}
                  onChange={e => setEditedStickyTitle(e.target.value)}
                  onKeyDown={e => {
                    e.stopPropagation();
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveStickyNote();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      handleCancelStickyNote();
                    }
                  }}
                  placeholder="Note title..."
                  className="w-full bg-black/5 rounded px-1.5 py-0.5 font-bold leading-snug focus:outline-none focus:ring-1 focus:ring-black/25 border-b"
                  style={{
                    color: textColor,
                    borderColor: `${stroke}60`,
                    fontFamily: fontConfig.cssFamily,
                    fontSize: `${fontConfig.titleFontSizePx}px`,
                    fontWeight: fontConfig.isBold ? 'bold' : '600',
                    fontStyle: fontConfig.isItalic ? 'italic' : 'normal',
                  }}
                />
                <div className="flex items-center flex-wrap gap-1 px-0.5 py-0.5 shrink-0">
                  {/* Font Family Selector in Inline Toolbar */}
                  <select
                    value={fontConfig.familyId}
                    onChange={e => handleUpdateStickyFontStyle({ fontPreset: e.target.value as StickyFontFamilyId })}
                    onMouseDown={e => e.stopPropagation()}
                    className="bg-black/10 hover:bg-black/15 text-[9px] font-medium rounded px-1 py-0.5 cursor-pointer focus:outline-none border border-black/15 max-w-[85px] truncate"
                    style={{ fontFamily: fontConfig.cssFamily }}
                    title="Change sticky note font style"
                  >
                    {STICKY_FONT_FAMILIES.map(f => (
                      <option key={f.id} value={f.id} style={{ fontFamily: f.cssFamily }}>
                        {f.name}
                      </option>
                    ))}
                  </select>

                  {/* Font Size Presets */}
                  <div className="flex items-center gap-0.5 bg-black/10 rounded p-0.5 border border-black/15">
                    {STICKY_FONT_SIZES.map(s => (
                      <button
                        key={s.id}
                        type="button"
                        onMouseDown={e => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onClick={() => handleUpdateStickyFontStyle({ fontSizePreset: s.id })}
                        className={`w-3.5 h-3.5 rounded text-[7.5px] font-mono font-bold flex items-center justify-center cursor-pointer transition-colors ${
                          fontConfig.sizeId === s.id ? 'bg-black/40 text-white' : 'opacity-65 hover:opacity-100'
                        }`}
                        title={`Size: ${s.title}`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>

                  {/* Bold & Italic */}
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={() => handleUpdateStickyFontStyle({ isBold: !fontConfig.isBold })}
                      className={`w-3.5 h-3.5 rounded text-[8px] font-bold flex items-center justify-center cursor-pointer transition-colors border ${
                        fontConfig.isBold ? 'bg-black/40 text-white border-black/50' : 'bg-black/10 border-black/15 opacity-65 hover:opacity-100'
                      }`}
                      title="Bold"
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={() => handleUpdateStickyFontStyle({ isItalic: !fontConfig.isItalic })}
                      className={`w-3.5 h-3.5 rounded text-[8px] italic flex items-center justify-center cursor-pointer transition-colors border ${
                        fontConfig.isItalic ? 'bg-black/40 text-white border-black/50' : 'bg-black/10 border-black/15 opacity-65 hover:opacity-100'
                      }`}
                      title="Italic"
                    >
                      I
                    </button>
                  </div>

                  {/* Table Formatter & Insert Menu */}
                  <div className="relative">
                    <button
                      type="button"
                      onMouseDown={e => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={e => {
                        e.stopPropagation();
                        setShowStickyTableMenu(v => !v);
                      }}
                      className={`px-1.5 py-0.5 rounded text-[8.5px] font-semibold flex items-center gap-1 cursor-pointer transition-colors border ${
                        showStickyTableMenu
                          ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-xs'
                          : 'bg-black/10 hover:bg-black/20 border-black/15 text-inherit'
                      }`}
                      title="Insert or format markdown tables in sticky note"
                    >
                      <Table className="w-2.5 h-2.5" />
                      <span>Table</span>
                    </button>
                    {showStickyTableMenu && (
                      <div
                        ref={stickyTableMenuRef}
                        className="absolute left-0 top-full mt-1.5 z-50 animate-in fade-in zoom-in-95 duration-100"
                        onClick={e => e.stopPropagation()}
                        onMouseDown={e => e.stopPropagation()}
                      >
                        <StickyTableTools
                          currentText={editedStickyBody}
                          cursorStart={stickyBodyTextareaRef.current?.selectionStart ?? editedStickyBody.length}
                          cursorEnd={stickyBodyTextareaRef.current?.selectionEnd ?? editedStickyBody.length}
                          onUpdateText={(nextText, newCursorPos) => {
                            setEditedStickyBody(nextText);
                            if (newCursorPos !== undefined) {
                              window.requestAnimationFrame(() => {
                                const el = stickyBodyTextareaRef.current;
                                if (el) {
                                  el.focus();
                                  el.setSelectionRange(newCursorPos, newCursorPos);
                                }
                              });
                            }
                          }}
                          onClose={() => setShowStickyTableMenu(false)}
                          isDark={true}
                        />
                      </div>
                    )}
                  </div>

                  {/* Word color swatches */}
                  <div className="flex items-center gap-0.5 ml-auto">
                    {WORD_COLOR_PALETTE.map(swatch => (
                      <button
                        key={swatch.key}
                        type="button"
                        onMouseDown={e => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onClick={e => {
                          e.stopPropagation();
                          handleApplyStickyWordColor(swatch.key);
                        }}
                        className="w-3.5 h-3.5 rounded-full border border-black/30 hover:scale-115 transition-transform cursor-pointer shadow-2xs shrink-0"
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
                      onClick={e => {
                        e.stopPropagation();
                        handleApplyStickyWordColor(null);
                      }}
                      className="px-1 py-0.5 rounded bg-black/10 hover:bg-black/20 text-[8.5px] font-medium flex items-center gap-0.5 cursor-pointer transition-colors shrink-0"
                      title="Clear color from selected word"
                    >
                      <Eraser className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
                <textarea
                  ref={stickyBodyTextareaRef}
                  value={editedStickyBody}
                  onChange={e => setEditedStickyBody(e.target.value)}
                  onKeyDown={e => {
                    e.stopPropagation();
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveStickyNote();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      handleCancelStickyNote();
                    }
                  }}
                  placeholder="Write sticky note text..."
                  className="flex-1 w-full min-h-[48px] bg-black/5 rounded p-1.5 resize-none focus:outline-none focus:ring-1 focus:ring-black/25"
                  style={{
                    color: textColor,
                    fontFamily: fontConfig.cssFamily,
                    fontSize: `${fontConfig.bodyFontSizePx}px`,
                    lineHeight: fontConfig.lineHeight,
                    fontWeight: fontConfig.isBold ? 'bold' : 'normal',
                    fontStyle: fontConfig.isItalic ? 'italic' : 'normal',
                  }}
                />
                <div className="flex items-center justify-between gap-1 pt-0.5 shrink-0">
                  {node.width >= 180 ? (
                    <span className="text-[8.5px] font-mono opacity-65 truncate">Ctrl+Enter</span>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        handleCancelStickyNote();
                      }}
                      className="px-1.5 py-0.5 rounded bg-black/10 hover:bg-black/20 text-[9.5px] font-medium cursor-pointer transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        handleSaveStickyNote();
                      }}
                      className="px-2 py-0.5 rounded bg-black/25 hover:bg-black/35 text-[9.5px] font-bold flex items-center gap-0.5 cursor-pointer transition-colors"
                    >
                      <Check className="w-2.5 h-2.5" />
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              /* Note Content: Title + Docs & Notes */
              <div
                className="flex-1 py-1 leading-relaxed overflow-y-auto space-y-1"
                style={{ fontFamily: fontConfig.cssFamily }}
              >
                {node.label && (
                  <div
                    className="pb-0.5 border-b"
                    style={{
                      borderColor: `${stroke}35`,
                      fontSize: `${fontConfig.titleFontSizePx}px`,
                      fontWeight: fontConfig.isBold ? 'bold' : '600',
                      fontStyle: fontConfig.isItalic ? 'italic' : 'normal',
                      lineHeight: '1.25',
                    }}
                  >
                    {node.label}
                  </div>
                )}
                {combinedDocsNotes ? (
                  <div
                    className="whitespace-pre-wrap opacity-95"
                    style={{
                      fontSize: `${fontConfig.bodyFontSizePx}px`,
                      lineHeight: fontConfig.lineHeight,
                      fontWeight: fontConfig.isBold ? 'bold' : 'normal',
                      fontStyle: fontConfig.isItalic ? 'italic' : 'normal',
                    }}
                  >
                    {renderStickyNoteContent(combinedDocsNotes, {
                      fontConfig,
                      strokeColor: stroke,
                      textColor,
                      variant: 'sticky',
                    })}
                  </div>
                ) : !node.label ? (
                  <div className="text-[10px] italic opacity-60">
                    Empty note. Double-click or click Edit to add text.
                  </div>
                ) : null}
              </div>
            )}
          </div>
        );
      }

      // 17. Cloud Storage Bucket Shape (AWS S3, Google Cloud Storage, Azure Blob)
      case 'cloud-bucket': {
        const w = node.width;
        const h = node.height;
        const stroke = node.style?.stroke || '#06b6d4';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#e0f2fe';

        const topY = Math.max(16, h * 0.25);
        const rx = w * 0.38;
        const ry = Math.min(14, h * 0.10);
        const leftX = w * 0.5 - rx;
        const rightX = w * 0.5 + rx;
        const bottomY = h * 0.88;
        const botRx = rx * 0.72;
        const botLeftX = w * 0.5 - botRx;
        const botRightX = w * 0.5 + botRx;
        const botRy = ry * 0.8;

        const bodyPath = `M ${leftX} ${topY} L ${botLeftX} ${bottomY} A ${botRx} ${botRy} 0 0 0 ${botRightX} ${bottomY} L ${rightX} ${topY} Z`;
        const handlePath = `M ${leftX + 4} ${topY} C ${leftX} ${topY * 0.15}, ${rightX} ${topY * 0.15}, ${rightX - 4} ${topY}`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-lg"
              viewBox={`0 0 ${w} ${h}`}
            >
              <defs>
                <linearGradient id={`bucket-grad-${node.id}`} x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#0891b2" stopOpacity="0.85" />
                  <stop offset="100%" stopColor="#0e7490" stopOpacity="0.95" />
                </linearGradient>
              </defs>

              {/* Bucket Handle */}
              <path
                d={handlePath}
                fill="none"
                stroke={stroke}
                strokeWidth={Math.max(1.5, strokeWidth)}
                strokeLinecap="round"
                className="opacity-75"
              />

              {/* Bucket Body */}
              <path
                d={bodyPath}
                fill={node.style?.fill || `url(#bucket-grad-${node.id})`}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />

              {/* Top Rim Ellipse */}
              <ellipse
                cx={w * 0.5}
                cy={topY}
                rx={rx}
                ry={ry}
                fill="#164e63"
                stroke={stroke}
                strokeWidth={strokeWidth}
              />

              {/* Handle Rivets */}
              <circle cx={leftX + 3} cy={topY} r={3} fill={stroke} />
              <circle cx={rightX - 3} cy={topY} r={3} fill={stroke} />
            </svg>

            {/* Bucket Info Overlay */}
            <div
              className="relative z-10 flex flex-col items-center justify-center text-center px-3 pointer-events-none select-none max-w-[85%]"
              style={{ marginTop: `${topY * 0.45}px` }}
            >
              <span
                className="font-bold text-xs leading-tight line-clamp-1 tracking-tight"
                style={{ color: textColor }}
              >
                {node.label}
              </span>
              <span className="text-[10px] text-cyan-200/90 font-mono mt-0.5 truncate max-w-full">
                {node.data?.bucketName || 'gs://cloud-bucket'}
              </span>
              <span className="text-[9px] text-cyan-300/70 font-sans uppercase tracking-wider mt-0.5">
                {node.data?.storageClass || 'Cloud Storage'}
              </span>
            </div>
          </div>
        );
      }

      // 18. UML Actor (Standard Stick Man figure)
      case 'uml-actor':
      case 'actor': {
        const fill = node.style?.fill || '#0284c7';
        const stroke = node.style?.stroke || '#38bdf8';
        const strokeWidth = node.style?.strokeWidth ?? 2.5;
        const textColor = node.style?.textColor || '#ffffff';
        const w = node.width;
        const h = node.height;

        // Stick figure geometry calculations
        const headRadius = Math.max(12, Math.min(w * 0.16, h * 0.13, 18));
        const headCx = w / 2;
        const headCy = Math.max(headRadius + 5, h * 0.15);

        const torsoTop = headCy + headRadius;
        const torsoBottom = headCy + headRadius + Math.max(18, h * 0.28);
        const armY = torsoTop + (torsoBottom - torsoTop) * 0.35;
        const armSpan = Math.max(18, Math.min(w * 0.34, 34));

        const legBottom = Math.min(h - 26, torsoBottom + Math.max(20, h * 0.28));
        const legSpan = Math.max(16, Math.min(w * 0.28, 30));
        const darkerShade = getDarkerShade(fill, 0.4);

        return (
          <div className="relative w-full h-full flex flex-col items-center justify-between p-1 overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <defs>
                <linearGradient id={`actor-grad-${node.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={fill} />
                  <stop offset="100%" stopColor={darkerShade} />
                </linearGradient>
              </defs>
              {/* Head Circle */}
              <circle
                cx={headCx}
                cy={headCy}
                r={headRadius}
                fill={node.style?.gradient ? `url(#actor-grad-${node.id})` : fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
              />
              {/* Torso */}
              <line
                x1={headCx}
                y1={torsoTop}
                x2={headCx}
                y2={torsoBottom}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
              />
              {/* Arms */}
              <line
                x1={headCx - armSpan}
                y1={armY}
                x2={headCx + armSpan}
                y2={armY}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
              />
              {/* Left Leg */}
              <line
                x1={headCx}
                y1={torsoBottom}
                x2={headCx - legSpan}
                y2={legBottom}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
              />
              {/* Right Leg */}
              <line
                x1={headCx}
                y1={torsoBottom}
                x2={headCx + legSpan}
                y2={legBottom}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
              />
            </svg>

            {/* Actor Label & Stereotype */}
            <div className="mt-auto w-full text-center px-1 z-10 pointer-events-none select-none pb-0.5">
              {node.data?.actorType && (
                <div className="text-[9px] font-mono text-cyan-300 opacity-90 truncate">
                  «{node.data.actorType}»
                </div>
              )}
              <span
                className="font-bold text-xs leading-tight line-clamp-2"
                style={{ color: textColor }}
              >
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 19. UML Use Case (Standard Oval / Ellipse)
      case 'uml-usecase': {
        const fill = node.style?.fill || 'rgba(30, 41, 59, 0.95)';
        const stroke = node.style?.stroke || '#06b6d4';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const w = node.width;
        const h = node.height;
        const darkerShade = getDarkerShade(fill, 0.35);

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <defs>
                <linearGradient id={`usecase-grad-${node.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={fill} />
                  <stop offset="100%" stopColor={darkerShade} />
                </linearGradient>
              </defs>
              <ellipse
                cx={w / 2}
                cy={h / 2}
                rx={(w - strokeWidth * 2) / 2}
                ry={(h - strokeWidth * 2) / 2}
                fill={node.style?.gradient ? `url(#usecase-grad-${node.id})` : fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeDasharray={node.style?.strokeDasharray}
              />
            </svg>
            <div className="relative z-10 text-center px-4 max-w-[85%] flex flex-col items-center justify-center pointer-events-none select-none">
              {node.data?.extensionPoint && (
                <span className="text-[9px] font-mono text-cyan-300 opacity-80 mb-0.5">
                  «extension: {node.data.extensionPoint}»
                </span>
              )}
              <span
                className="font-semibold text-xs leading-tight line-clamp-3"
                style={{ color: textColor }}
              >
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 20. Flowchart Terminator (Stadium / Capsule shape for Start & End)
      case 'flow-terminator': {
        const isStart = (node.label || '').toLowerCase().includes('start');
        const defaultFill = isStart ? 'rgba(5, 150, 105, 0.9)' : 'rgba(225, 29, 72, 0.9)';
        const defaultStroke = isStart ? '#34d399' : '#fb7185';
        const fill = node.style?.fill || defaultFill;
        const stroke = node.style?.stroke || defaultStroke;
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, defaultFill);

        return (
          <div
            className="flex flex-col items-center justify-center h-full px-4 rounded-full shadow-xl text-center transition-all border-2"
            style={{
              ...bgStyle,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              color: textColor,
            }}
          >
            <span className="text-xs font-bold uppercase tracking-wider truncate max-w-[90%]">
              {node.label}
            </span>
          </div>
        );
      }

      // 21. Flowchart Data / I-O (Standard Parallelogram)
      case 'flow-data': {
        const fill = node.style?.fill || 'rgba(30, 41, 59, 0.95)';
        const stroke = node.style?.stroke || '#0ea5e9';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const skew = Math.min(w * 0.18, 28);
        const points = `${skew + pad},${pad} ${w - pad},${pad} ${w - skew - pad},${h - pad} ${pad},${h - pad}`;
        const darkerShade = getDarkerShade(fill, 0.35);

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <defs>
                <linearGradient id={`data-grad-${node.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={fill} />
                  <stop offset="100%" stopColor={darkerShade} />
                </linearGradient>
              </defs>
              <polygon
                points={points}
                fill={node.style?.gradient ? `url(#data-grad-${node.id})` : fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeDasharray={node.style?.strokeDasharray}
                strokeLinejoin="round"
              />
            </svg>
            <div className="relative z-10 text-center px-6 max-w-[80%] flex flex-col items-center justify-center pointer-events-none select-none">
              {node.data?.ioType && (
                <span className="text-[9px] font-mono text-cyan-300 uppercase opacity-80 mb-0.5">
                  [{node.data.ioType}]
                </span>
              )}
              <span
                className="font-semibold text-xs leading-tight line-clamp-2"
                style={{ color: textColor }}
              >
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 22. Flowchart Document (Standard Wavy Bottom Edge)
      case 'flow-document': {
        const fill = node.style?.fill || 'rgba(30, 41, 59, 0.95)';
        const stroke = node.style?.stroke || '#f59e0b';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const waveH = Math.min(16, h * 0.18);
        const darkerShade = getDarkerShade(fill, 0.35);

        // Path: Top flat, right down, wavy bottom curve, left up
        const d = `M ${pad} ${pad} 
                   L ${w - pad} ${pad} 
                   L ${w - pad} ${h - waveH} 
                   C ${w * 0.75} ${h + waveH * 0.5}, ${w * 0.5} ${h - waveH * 1.5}, ${pad} ${h - waveH} 
                   Z`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <defs>
                <linearGradient id={`doc-grad-${node.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={fill} />
                  <stop offset="100%" stopColor={darkerShade} />
                </linearGradient>
              </defs>
              <path
                d={d}
                fill={node.style?.gradient ? `url(#doc-grad-${node.id})` : fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
            </svg>
            <div className="relative z-10 text-center px-4 max-w-[85%] pb-2 flex flex-col items-center justify-center pointer-events-none select-none">
              <span
                className="font-semibold text-xs leading-tight line-clamp-2"
                style={{ color: textColor }}
              >
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 22b. Flowchart Flowline (Arrow)
      case 'flow-arrow': {
        const fill = node.style?.fill || '#38bdf8';
        const stroke = node.style?.stroke || '#0ea5e9';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const w = node.width;
        const h = node.height;
        const cy = h / 2;
        const headW = Math.min(24, w * 0.28);
        const shaftHalfH = Math.max(3, Math.min(7, h * 0.14));
        const headHalfH = Math.max(10, Math.min(18, h * 0.42));
        const pad = 4;
        const bodyEnd = Math.max(pad + 10, w - headW - pad);
        const points = [
          `${pad},${cy - shaftHalfH}`,
          `${bodyEnd},${cy - shaftHalfH}`,
          `${bodyEnd},${cy - headHalfH}`,
          `${w - pad},${cy}`,
          `${bodyEnd},${cy + headHalfH}`,
          `${bodyEnd},${cy + shaftHalfH}`,
          `${pad},${cy + shaftHalfH}`,
        ].join(' ');

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <polygon
                points={points}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
            </svg>
            {node.label && (
              <div className="relative z-10 -translate-y-4 px-2 py-0.5 rounded bg-slate-950/75 text-[10px] font-semibold whitespace-nowrap pointer-events-none select-none" style={{ color: textColor }}>
                {node.label}
              </div>
            )}
          </div>
        );
      }

      // 22c. Flowchart Multiple Documents (Stacked Wavy-Bottom Sheets)
      case 'flow-multi-document': {
        const fill = node.style?.fill || 'rgba(30, 41, 59, 0.94)';
        const stroke = node.style?.stroke || '#94a3b8';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#f1f5f9';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const offset = 6;
        const docW = w - offset * 2 - pad * 2;
        const docH = h - offset * 2 - pad * 2;
        const waveH = Math.min(13, docH * 0.18);

        const makeDocPath = (ox: number, oy: number) =>
          `M ${ox} ${oy} L ${ox + docW} ${oy} L ${ox + docW} ${oy + docH - waveH} C ${ox + docW * 0.72} ${oy + docH + waveH * 0.45}, ${ox + docW * 0.38} ${oy + docH - waveH * 1.45}, ${ox} ${oy + docH - waveH} Z`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <path d={makeDocPath(pad + offset * 2, pad)} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" opacity={0.7} />
              <path d={makeDocPath(pad + offset, pad + offset)} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" opacity={0.85} />
              <path d={makeDocPath(pad, pad + offset * 2)} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
            </svg>
            <div className="relative z-10 text-center px-4 pt-2 pb-2 max-w-[82%] flex flex-col items-center justify-center pointer-events-none select-none">
              <span className="font-semibold text-xs leading-tight line-clamp-2" style={{ color: textColor }}>
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 22d. Flowchart On-Page Connector (Circle)
      case 'flow-connector': {
        const fill = node.style?.fill || 'rgba(15, 23, 42, 0.95)';
        const stroke = node.style?.stroke || '#38bdf8';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#e0f2fe';
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, 'rgba(15, 23, 42, 0.95)');

        return (
          <div
            className="flex items-center justify-center w-full h-full rounded-full shadow-lg border-2 text-center select-none"
            style={{
              ...bgStyle,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              color: textColor,
            }}
          >
            <span className="text-xs font-bold leading-tight truncate max-w-[80%]">
              {node.label}
            </span>
          </div>
        );
      }

      // 22e. Flowchart Off-Page Connector (Downward Home-Plate Pentagon)
      case 'flow-offpage-connector': {
        const fill = node.style?.fill || 'rgba(49, 46, 129, 0.9)';
        const stroke = node.style?.stroke || '#818cf8';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#eef2ff';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const shoulderY = h * 0.65;
        const points = `${pad},${pad} ${w - pad},${pad} ${w - pad},${shoulderY} ${w / 2},${h - pad} ${pad},${shoulderY}`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <polygon
                points={points}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
            </svg>
            <div className="relative z-10 text-center px-2 pb-3 max-w-[85%] pointer-events-none select-none">
              <span className="font-semibold text-xs leading-tight line-clamp-2" style={{ color: textColor }}>
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 22f. Flowchart Preparation (Hexagon)
      case 'flow-preparation': {
        const fill = node.style?.fill || 'rgba(88, 28, 135, 0.85)';
        const stroke = node.style?.stroke || '#c084fc';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#faf5ff';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const inset = Math.min(w * 0.16, 26);
        const points = `${inset},${pad} ${w - inset},${pad} ${w - pad},${h / 2} ${w - inset},${h - pad} ${inset},${h - pad} ${pad},${h / 2}`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <polygon
                points={points}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
            </svg>
            <div className="relative z-10 text-center px-5 max-w-[80%] pointer-events-none select-none">
              <span className="font-semibold text-xs leading-tight line-clamp-2" style={{ color: textColor }}>
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 22g. Flowchart Manual Input (Slanted-Top Trapezoid)
      case 'flow-manual-input': {
        const fill = node.style?.fill || 'rgba(15, 118, 110, 0.85)';
        const stroke = node.style?.stroke || '#2dd4bf';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#f0fdfa';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const topLeftY = Math.min(h * 0.34, 24);
        const points = `${pad},${topLeftY} ${w - pad},${pad} ${w - pad},${h - pad} ${pad},${h - pad}`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <polygon
                points={points}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
            </svg>
            <div className="relative z-10 text-center px-3 pt-2 max-w-[88%] pointer-events-none select-none">
              <span className="font-semibold text-xs leading-tight line-clamp-2" style={{ color: textColor }}>
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 22h. Flowchart Database (3D Cylinder)
      case 'flow-database': {
        const fill = node.style?.fill || 'rgba(15, 23, 42, 0.95)';
        const stroke = node.style?.stroke || '#38bdf8';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#e0f2fe';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const rx = (w - pad * 2) / 2;
        const ry = Math.min(14, h * 0.16);
        const cx = w / 2;
        const topY = pad + ry;
        const botY = h - pad - ry;
        const bodyPath = `M ${pad} ${topY} L ${pad} ${botY} A ${rx} ${ry} 0 0 0 ${w - pad} ${botY} L ${w - pad} ${topY} Z`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <path d={bodyPath} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
              <ellipse cx={cx} cy={topY} rx={rx} ry={ry} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
            </svg>
            <div className="relative z-10 text-center px-3 pt-4 max-w-[88%] pointer-events-none select-none">
              <span className="font-semibold text-xs leading-tight line-clamp-2" style={{ color: textColor }}>
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 22i. Flowchart Delay (Flat Left, Curved Right "D" Shape)
      case 'flow-delay': {
        const fill = node.style?.fill || 'rgba(146, 64, 14, 0.85)';
        const stroke = node.style?.stroke || '#fbbf24';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#fef3c7';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const r = (h - pad * 2) / 2;
        const arcStartX = Math.max(pad + 20, w - pad - r);
        const d = `M ${pad} ${pad} L ${arcStartX} ${pad} A ${r} ${r} 0 0 1 ${arcStartX} ${h - pad} L ${pad} ${h - pad} Z`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <path d={d} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
            </svg>
            <div className="relative z-10 text-center px-4 pr-6 max-w-[85%] pointer-events-none select-none">
              <span className="font-semibold text-xs leading-tight line-clamp-2" style={{ color: textColor }}>
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 22j. Flowchart Merge / Summing Junction (Inverted Triangle)
      case 'flow-merge': {
        const fill = node.style?.fill || 'rgba(30, 41, 59, 0.95)';
        const stroke = node.style?.stroke || '#a78bfa';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#f5f3ff';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const points = `${pad},${pad} ${w - pad},${pad} ${w / 2},${h - pad}`;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <polygon
                points={points}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
            </svg>
            <div className="relative z-10 text-center px-3 pb-4 max-w-[80%] pointer-events-none select-none">
              <span className="font-semibold text-[11px] leading-tight line-clamp-2" style={{ color: textColor }}>
                {node.label}
              </span>
            </div>
          </div>
        );
      }

      // 23. C4 Architecture Person (True Simon Brown Head + Rounded Torso Silhouette)
      case 'c4-person': {
        const isExternal = Boolean(node.data?.isExternal);
        const fill = node.style?.fill || (isExternal ? '#52525b' : '#08427b');
        const stroke = node.style?.stroke || (isExternal ? '#a1a1aa' : '#38bdf8');
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const w = Math.max(120, node.width || 170);
        const h = Math.max(110, node.height || 155);
        const headR = Math.min(26, Math.max(16, Math.round(h * 0.175)));
        const headCx = w / 2;
        const headCy = headR + strokeWidth + 2;
        const torsoTop = headCy + headR - 4;
        const pad = Math.max(strokeWidth, 2);
        const rawLines = (node.label || 'User').split('\n').map(s => s.trim()).filter(Boolean);
        const titleLine = rawLines[0] || 'User';
        const fallbackRole = rawLines.length > 1 ? rawLines.slice(1).join(' ') : '';
        const roleText =
          node.data?.role ||
          node.data?.description ||
          fallbackRole ||
          (isExternal ? 'External user or actor' : 'Primary system user');

        return (
          <div className="relative w-full h-full flex flex-col items-center justify-end overflow-visible select-none">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-lg"
              viewBox={`0 0 ${w} ${h}`}
            >
              {/* Torso / Shoulders */}
              <rect
                x={pad}
                y={torsoTop}
                width={w - pad * 2}
                height={Math.max(40, h - torsoTop - pad)}
                rx={24}
                ry={24}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
              />
              {/* Head */}
              <circle
                cx={headCx}
                cy={headCy}
                r={headR}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
              />
            </svg>
            <div
              className="relative z-10 w-full flex flex-col items-center justify-center text-center px-3 pb-2.5 pointer-events-none"
              style={{
                height: `${Math.max(40, h - torsoTop - pad)}px`,
                color: textColor,
              }}
            >
              <span className="text-[9px] font-mono tracking-wide opacity-80">
                {isExternal ? '[External Person]' : '[Person]'}
              </span>
              <div className="font-bold text-xs leading-tight line-clamp-2 mt-0.5">
                {titleLine}
              </div>
              {roleText && (
                <div className="text-[10px] leading-snug opacity-80 line-clamp-2 mt-1">
                  {roleText}
                </div>
              )}
            </div>
          </div>
        );
      }

      // 23b. C4 Software System (Level 1 Context)
      case 'c4-system': {
        const isExternal = Boolean(node.data?.isExternal);
        const fill = node.style?.fill || (isExternal ? '#475569' : '#1168bd');
        const stroke = node.style?.stroke || (isExternal ? '#94a3b8' : '#60a5fa');
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const rounded = node.style?.rounded !== undefined ? `${node.style.rounded}px` : '10px';
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, fill);
        const rawLines = (node.label || 'Software System').split('\n').map(s => s.trim()).filter(Boolean);
        const titleLine = rawLines[0] || 'Software System';
        const descText =
          node.data?.description ||
          (rawLines.length > 1 ? rawLines.slice(1).join(' ') : '') ||
          node.documentation?.description ||
          '';

        return (
          <div
            className="flex flex-col justify-between h-full p-2.5 shadow-xl border-2 text-center transition-all overflow-hidden"
            style={{
              ...bgStyle,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              borderRadius: rounded,
              color: textColor,
            }}
          >
            <div className="flex items-center justify-between gap-1 text-[9px] font-mono opacity-90">
              <span className="truncate font-semibold">
                {isExternal ? '[External System]' : '[L1 · Software System]'}
              </span>
              {(() => {
                const c4Children = getNodeChildDiagrams(node);
                const hasTarget = Boolean(node.drilldownPageId) || c4Children.length > 0;
                if (!hasTarget) return null;
                return (
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      if (node.drilldownPageId) {
                        onDrillDown?.(node.drilldownPageId);
                      } else if (c4Children.length > 0) {
                        onNavigateChildDiagram?.(c4Children[0].filename);
                      }
                    }}
                    className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/25 hover:bg-black/45 text-white text-[9px] font-semibold cursor-pointer shrink-0 transition-colors"
                    title="Drill down into Level 2 Containers"
                  >
                    <ArrowUpRight className="w-2.5 h-2.5" />
                    <span>L2</span>
                  </button>
                );
              })()}
            </div>
            <div className="font-bold text-xs leading-snug line-clamp-2 px-1">
              {titleLine}
            </div>
            <div className="text-[10px] leading-snug opacity-85 line-clamp-2 border-t border-white/15 pt-1">
              {descText || (isExternal ? 'External dependency' : 'Primary system scope')}
            </div>
          </div>
        );
      }

      // 23c. C4 Container (Level 2 Container: Web App, API, CLI, Worker)
      case 'c4-container': {
        const fill = node.style?.fill || '#1d4ed8';
        const stroke = node.style?.stroke || '#60a5fa';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#eff6ff';
        const rounded = node.style?.rounded !== undefined ? `${node.style.rounded}px` : '8px';
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, '#1d4ed8');
        const tech = node.data?.technology || 'Python Runtime';
        const descText = node.data?.description || node.documentation?.description || '';

        return (
          <div
            className="flex flex-col justify-between h-full shadow-xl border-2 text-center transition-all overflow-hidden"
            style={{
              ...bgStyle,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              borderRadius: rounded,
              color: textColor,
            }}
          >
            <div className="px-2.5 py-1 bg-black/25 border-b border-white/15 flex items-center justify-between gap-1 text-[9px] font-mono">
              <span className="truncate font-semibold opacity-90">
                L2 · Container: {tech}
              </span>
              {(() => {
                const c4Children = getNodeChildDiagrams(node);
                const hasTarget = Boolean(node.drilldownPageId) || c4Children.length > 0;
                if (!hasTarget) return null;
                return (
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      if (node.drilldownPageId) {
                        onDrillDown?.(node.drilldownPageId);
                      } else if (c4Children.length > 0) {
                        onNavigateChildDiagram?.(c4Children[0].filename);
                      }
                    }}
                    className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/30 hover:bg-sky-500 text-white text-[9px] font-semibold cursor-pointer shrink-0 transition-colors"
                    title="Drill down into Level 3 Components"
                  >
                    <ArrowUpRight className="w-2.5 h-2.5" />
                    <span>L3</span>
                  </button>
                );
              })()}
            </div>
            <div className="px-2.5 py-1 flex-1 flex flex-col justify-center">
              <div className="font-bold text-xs leading-snug line-clamp-2">
                {node.label}
              </div>
              {node.data?.filePath && (
                <div className="text-[9px] font-mono opacity-75 truncate mt-0.5">
                  {node.data.filePath}
                </div>
              )}
            </div>
            {descText && (
              <div className="px-2.5 pb-1.5 text-[10px] leading-snug opacity-85 line-clamp-2">
                {descText}
              </div>
            )}
          </div>
        );
      }

      // 23d. C4 Database Store (Level 2 Cylinder)
      case 'c4-database': {
        const fill = node.style?.fill || '#1e3a8a';
        const stroke = node.style?.stroke || '#38bdf8';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#e0f2fe';
        const w = Math.max(120, node.width || 185);
        const h = Math.max(90, node.height || 125);
        const pad = Math.max(strokeWidth, 2);
        const rx = (w - pad * 2) / 2;
        const ry = Math.min(15, h * 0.15);
        const cx = w / 2;
        const topY = pad + ry;
        const botY = h - pad - ry;
        const bodyPath = `M ${pad} ${topY} L ${pad} ${botY} A ${rx} ${ry} 0 0 0 ${w - pad} ${botY} L ${w - pad} ${topY} Z`;
        const tech = node.data?.technology || 'Database';
        const descText = node.data?.description || node.documentation?.description || '';

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <path d={bodyPath} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
              <ellipse cx={cx} cy={topY} rx={rx} ry={ry} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
            </svg>
            <div
              className="relative z-10 text-center px-3 pt-5 pb-2 max-w-[92%] pointer-events-none select-none flex flex-col items-center justify-center"
              style={{ color: textColor }}
            >
              <span className="text-[9px] font-mono opacity-80 truncate max-w-full">
                L2 · {tech}
              </span>
              <span className="font-bold text-xs leading-tight line-clamp-2 mt-0.5">
                {node.label}
              </span>
              {descText && (
                <span className="text-[9.5px] opacity-80 line-clamp-2 mt-1 leading-snug">
                  {descText}
                </span>
              )}
            </div>
          </div>
        );
      }

      // 23e. C4 Message Queue / Event Bus (Level 2 Horizontal Cylinder)
      case 'c4-queue': {
        const fill = node.style?.fill || '#0f766e';
        const stroke = node.style?.stroke || '#2dd4bf';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#f0fdfa';
        const w = Math.max(130, node.width || 205);
        const h = Math.max(76, node.height || 105);
        const pad = Math.max(strokeWidth, 2);
        const rx = Math.min(16, w * 0.12);
        const ry = (h - pad * 2) / 2;
        const cy = h / 2;
        const leftX = pad + rx;
        const rightX = w - pad - rx;
        const pipePath = `M ${leftX} ${pad} L ${rightX} ${pad} A ${rx} ${ry} 0 0 1 ${rightX} ${h - pad} L ${leftX} ${h - pad} Z`;
        const tech = node.data?.technology || 'Message Queue';

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-md"
              viewBox={`0 0 ${w} ${h}`}
            >
              <path d={pipePath} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
              <ellipse cx={leftX} cy={cy} rx={rx} ry={ry} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
            </svg>
            <div
              className="relative z-10 text-center pl-6 pr-5 max-w-[88%] pointer-events-none select-none flex flex-col items-center justify-center"
              style={{ color: textColor }}
            >
              <span className="text-[9px] font-mono opacity-80 truncate max-w-full">
                L2 · {tech}
              </span>
              <span className="font-bold text-xs leading-tight line-clamp-2 mt-0.5">
                {node.label}
              </span>
              {node.data?.description && (
                <span className="text-[9.5px] opacity-80 line-clamp-1 mt-0.5">
                  {node.data.description}
                </span>
              )}
            </div>
          </div>
        );
      }

      // 23f. C4 Component (Level 3 Component with UML/C4 Left Port Notches)
      case 'c4-component': {
        const fill = node.style?.fill || '#0e7490';
        const stroke = node.style?.stroke || '#67e8f9';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ecfeff';
        const rounded = node.style?.rounded !== undefined ? `${node.style.rounded}px` : '8px';
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, '#0e7490');
        const tech = node.data?.technology || 'Python Module';
        const filePath = node.data?.filePath;
        const descText = node.data?.description || node.documentation?.description || '';

        return (
          <div className="relative w-full h-full pl-2.5 overflow-visible select-none">
            {/* Two signature C4 / UML component port tabs on the left edge */}
            <div
              className="absolute left-0 top-[22%] w-4 h-3 rounded-xs border-2 z-20"
              style={{ backgroundColor: fill, borderColor: stroke }}
            />
            <div
              className="absolute left-0 top-[58%] w-4 h-3 rounded-xs border-2 z-20"
              style={{ backgroundColor: fill, borderColor: stroke }}
            />
            <div
              className="flex flex-col justify-between h-full pl-3.5 pr-2.5 py-2 shadow-xl border-2 text-left transition-all overflow-hidden"
              style={{
                ...bgStyle,
                borderColor: stroke,
                borderWidth: `${strokeWidth}px`,
                borderRadius: rounded,
                color: textColor,
              }}
            >
              <div className="flex items-center justify-between gap-1 text-[9px] font-mono opacity-90">
                <span className="truncate font-semibold">
                  L3 · {tech}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {node.data?.pythonCode && (
                    <span className="text-[8.5px] px-1 rounded bg-black/25 font-mono">
                      .py
                    </span>
                  )}
                  {(() => {
                    const c4Children = getNodeChildDiagrams(node);
                    const hasTarget = Boolean(node.drilldownPageId) || c4Children.length > 0;
                    if (!hasTarget) return null;
                    return (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          if (node.drilldownPageId) {
                            onDrillDown?.(node.drilldownPageId);
                          } else if (c4Children.length > 0) {
                            onNavigateChildDiagram?.(c4Children[0].filename);
                          }
                        }}
                        className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/25 hover:bg-black/45 text-white text-[9px] font-semibold cursor-pointer transition-colors"
                        title="Drill down into Level 4 Code"
                      >
                        <ArrowUpRight className="w-2.5 h-2.5" />
                        <span>L4</span>
                      </button>
                    );
                  })()}
                </div>
              </div>
              <div className="font-bold text-xs leading-snug line-clamp-1">
                {node.label}
              </div>
              {filePath && (
                <div className="text-[9.5px] font-mono opacity-80 truncate">
                  {filePath}
                </div>
              )}
              {descText && (
                <div className="text-[9.5px] opacity-85 line-clamp-2 leading-snug border-t border-white/15 pt-1">
                  {descText}
                </div>
              )}
            </div>
          </div>
        );
      }

      // 23g. C4 Code Element (Level 4 Code Module / Classes & Functions)
      case 'c4-code': {
        const fill = node.style?.fill || '#0f172a';
        const stroke = node.style?.stroke || '#7dd3fc';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#e0f2fe';
        const rounded = node.style?.rounded !== undefined ? `${node.style.rounded}px` : '8px';
        const symbols: string[] = Array.isArray(node.data?.symbols) ? node.data.symbols : [];
        const filePath = node.data?.filePath || 'module.py';

        return (
          <div
            className="flex flex-col h-full shadow-xl border-2 text-left transition-all overflow-hidden"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              borderRadius: rounded,
              color: textColor,
            }}
          >
            <div className="px-2.5 py-1 bg-sky-950/80 border-b border-sky-400/25 flex items-center justify-between gap-1 text-[9px] font-mono">
              <span className="truncate font-semibold text-sky-300">L4 · {filePath}</span>
              <span className="opacity-75 shrink-0">Python</span>
            </div>
            <div className="px-2.5 py-1.5 border-b border-white/10">
              <div className="font-bold text-xs truncate">{node.label}</div>
            </div>
            <div className="flex-1 px-2.5 py-1.5 font-mono text-[10px] space-y-0.5 overflow-y-auto opacity-90">
              {symbols.length > 0 ? (
                symbols.slice(0, 6).map((sym, idx) => (
                  <div key={idx} className="truncate text-sky-200">{sym}</div>
                ))
              ) : (
                <div className="text-[10px] opacity-75 line-clamp-3">
                  {node.data?.description || node.documentation?.description || 'Code-level implementation module'}
                </div>
              )}
            </div>
          </div>
        );
      }

      // 23h. C4 System / Container Boundary (Dashed Grouping Scope)
      case 'c4-boundary': {
        const stroke = node.style?.stroke || '#64748b';
        const fill = node.style?.fill || 'rgba(15, 23, 42, 0.22)';
        const textColor = node.style?.textColor || '#cbd5e1';
        const boundaryKind = node.data?.boundaryKind || 'Software System';

        return (
          <div
            className="flex flex-col justify-between h-full rounded-xl p-3 pointer-events-auto"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: '2px',
              borderStyle: 'dashed',
              color: textColor,
            }}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>{node.label}</span>
              <span className="text-[10px] font-mono opacity-75">[{boundaryKind}]</span>
            </div>
          </div>
        );
      }

      // 24. Mindmap Oval Node (Geometric Ellipse / Oval for Mind Maps, default 80x45)
      case 'mindmap-oval': {
        const fill = node.style?.fill || 'rgba(217, 70, 239, 0.85)';
        const stroke = node.style?.stroke || '#f0abfc';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, 'rgba(217, 70, 239, 0.85)');

        return (
          <div
            className="flex flex-col items-center justify-center h-full p-1 px-1.5 shadow-xl text-center transition-all border select-none overflow-hidden"
            style={{
              ...bgStyle,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              borderStyle: node.style?.strokeDasharray ? 'dashed' : 'solid',
              borderRadius: '50%',
              color: textColor,
            }}
          >
            <span className="text-[10px] font-semibold leading-tight line-clamp-2 select-none px-0.5 break-words max-w-full">
              {node.label}
            </span>
            {node.data?.level !== undefined && node.height >= 55 && (
              <span className="text-[8px] font-mono opacity-80 mt-0.5">
                Lvl {node.data.level}
              </span>
            )}
          </div>
        );
      }

      // 25. Fishbone (Ishikawa) Head (Guitar-pick / rounded shield facing right)
      case 'fishbone-head': {
        const fill = node.style?.fill || '#f97316';
        const stroke = node.style?.stroke || '#9a3412';
        const strokeWidth = node.style?.strokeWidth ?? 3;
        const textColor = node.style?.textColor || '#1c1917';
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const gradId = `fb-head-grad-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        // Rounded triangular / guitar-pick fish head facing right with vertical left edge
        const headPath = `
          M ${pad + 14} ${pad + 2}
          Q ${pad} ${pad + 2}, ${pad} ${pad + 18}
          L ${pad} ${h - pad - 18}
          Q ${pad} ${h - pad - 2}, ${pad + 14} ${h - pad - 2}
          C ${w * 0.42} ${h - pad + 2}, ${w * 0.94} ${h * 0.72}, ${w - pad} ${h * 0.54}
          Q ${w + 1} ${h / 2}, ${w - pad} ${h * 0.46}
          C ${w * 0.94} ${h * 0.28}, ${w * 0.42} ${pad - 2}, ${pad + 14} ${pad + 2}
          Z
        `;

        const lines = (node.label || '').split('\n').map(l => l.trim()).filter(Boolean);
        const hasPrefix = lines.length > 1 && lines[0].endsWith(':');
        const subtitle = hasPrefix ? lines[0] : '';
        const headline = hasPrefix ? lines.slice(1).join('\n') : node.label;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-xl"
              viewBox={`0 0 ${w} ${h}`}
            >
              <defs>
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fdba74" />
                  <stop offset="48%" stopColor={fill} />
                  <stop offset="100%" stopColor="#ea580c" />
                </linearGradient>
              </defs>
              <path
                d={headPath}
                fill={`url(#${gradId})`}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
              {/* Subtle inner highlight curve */}
              <path
                d={`M ${pad + 16} ${pad + 9} C ${w * 0.42} ${pad + 6}, ${w * 0.76} ${h * 0.26}, ${w * 0.88} ${h * 0.42}`}
                fill="none"
                stroke="#fff7ed"
                strokeWidth={2}
                strokeOpacity={0.45}
                strokeLinecap="round"
              />
            </svg>
            <div className="relative z-10 flex flex-col items-center justify-center text-center pl-4 pr-7 pointer-events-none select-none max-w-full">
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center mb-1.5 shadow-sm border"
                style={{
                  backgroundColor: 'rgba(154, 52, 18, 0.14)',
                  borderColor: stroke,
                  color: stroke,
                }}
              >
                <Target className="w-4 h-4" />
              </div>
              {subtitle && (
                <span
                  className="text-[11px] font-semibold leading-tight opacity-85 mb-0.5"
                  style={{ color: textColor }}
                >
                  {subtitle}
                </span>
              )}
              <span
                className="text-sm font-extrabold leading-tight whitespace-pre-line line-clamp-3"
                style={{ color: textColor }}
              >
                {headline}
              </span>
            </div>
          </div>
        );
      }

      // 25b. Fishbone (Ishikawa) Organic Curved Tail Fin (far-left spine anchor)
      case 'fishbone-tail': {
        const fill = node.style?.fill || '#4db6c6';
        const stroke = node.style?.stroke || '#155e75';
        const strokeWidth = node.style?.strokeWidth ?? 2.5;
        const w = node.width;
        const h = node.height;
        const pad = Math.max(strokeWidth, 2);
        const gradId = `fb-tail-grad-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        const tailPath = `
          M ${pad + 4} ${pad + 6}
          C ${w * 0.36} ${h * 0.14}, ${w * 0.62} ${h * 0.44}, ${w - 1} ${h * 0.485}
          L ${w - 1} ${h * 0.515}
          C ${w * 0.62} ${h * 0.56}, ${w * 0.36} ${h * 0.86}, ${pad + 4} ${h - pad - 6}
          C ${w * 0.18} ${h * 0.72}, ${w * 0.28} ${h * 0.58}, ${w * 0.32} ${h * 0.5}
          C ${w * 0.28} ${h * 0.42}, ${w * 0.18} ${h * 0.28}, ${pad + 4} ${pad + 6}
          Z
        `;

        return (
          <div className="relative w-full h-full flex items-center justify-center overflow-visible">
            <svg
              className="absolute inset-0 w-full h-full overflow-visible pointer-events-none drop-shadow-lg"
              viewBox={`0 0 ${w} ${h}`}
            >
              <defs>
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="50%">
                  <stop offset="0%" stopColor="#7dd3d0" />
                  <stop offset="55%" stopColor={fill} />
                  <stop offset="100%" stopColor="#0e7490" />
                </linearGradient>
              </defs>
              <path
                d={tailPath}
                fill={`url(#${gradId})`}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
              />
              {/* Delicate fin ray lines */}
              <path
                d={`
                  M ${w * 0.22} ${h * 0.22} Q ${w * 0.48} ${h * 0.38} ${w * 0.86} ${h * 0.49}
                  M ${w * 0.3} ${h * 0.38} Q ${w * 0.54} ${h * 0.45} ${w * 0.86} ${h * 0.495}
                  M ${w * 0.22} ${h * 0.78} Q ${w * 0.48} ${h * 0.62} ${w * 0.86} ${h * 0.51}
                  M ${w * 0.3} ${h * 0.62} Q ${w * 0.54} ${h * 0.55} ${w * 0.86} ${h * 0.505}
                `}
                fill="none"
                stroke={stroke}
                strokeWidth={1.1}
                strokeOpacity={0.4}
                strokeLinecap="round"
              />
            </svg>
          </div>
        );
      }

      // 25c. Fishbone (Ishikawa) Category Rib Banner with Circular Icon Emblem
      case 'fishbone-category': {
        const fill = node.style?.fill || '#8ecae6';
        const stroke = node.style?.stroke || '#0369a1';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#0f172a';
        const badgeFill = node.data?.badgeFill || fill;
        const iconName: string | undefined = node.data?.icon;

        const renderCategoryIcon = () => {
          const props = { className: 'w-4 h-4', style: { color: textColor } };
          switch (iconName) {
            case 'settings': return <Settings {...props} />;
            case 'headphones': return <Headphones {...props} />;
            case 'handshake': return <Handshake {...props} />;
            case 'tag': return <Tag {...props} />;
            case 'trophy': return <Trophy {...props} />;
            case 'heart': return <Heart {...props} />;
            case 'users': return <Users {...props} />;
            case 'cpu': return <Cpu {...props} />;
            case 'database': return <Database {...props} />;
            case 'git-fork': return <GitFork {...props} />;
            case 'clock': return <Clock {...props} />;
            default: return <GitFork {...props} />;
          }
        };

        return (
          <div
            className="relative flex items-center h-full px-2 py-1 shadow-lg transition-all overflow-hidden gap-2"
            style={{
              backgroundColor: fill,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              borderStyle: 'solid',
              borderRadius: node.style?.rounded !== undefined ? `${node.style.rounded}px` : '12px',
              color: textColor,
            }}
          >
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 border shadow-xs"
              style={{
                backgroundColor: badgeFill,
                borderColor: stroke,
              }}
            >
              {renderCategoryIcon()}
            </div>
            <span className="text-[11px] font-extrabold uppercase tracking-wide leading-tight line-clamp-2 select-none flex-1 text-center pr-1 whitespace-pre-line">
              {node.label}
            </span>
          </div>
        );
      }

      // 25d. Fishbone (Ishikawa) Horizontal Cause Capsule Pill
      case 'fishbone-cause': {
        const stroke = node.style?.stroke || '#0369a1';
        const textColor = node.style?.textColor || '#0f172a';
        const fill = node.style?.fill || '#bae6fd';
        const iconName: string | undefined = node.data?.icon;

        const renderCauseIcon = () => {
          const props = { className: 'w-3.5 h-3.5 shrink-0', style: { color: stroke } };
          switch (iconName) {
            case 'clock': return <Clock {...props} />;
            case 'bug': return <Bug {...props} />;
            case 'puzzle': return <Puzzle {...props} />;
            case 'gauge': return <Gauge {...props} />;
            case 'headphones': return <Headphones {...props} />;
            case 'alert-circle': return <AlertCircle {...props} />;
            case 'user-check': return <UserCheck {...props} />;
            case 'trending-up': return <TrendingUp {...props} />;
            case 'refresh-cw': return <RefreshCw {...props} />;
            case 'help-circle': return <HelpCircle {...props} />;
            case 'coins': return <Coins {...props} />;
            case 'tag': return <Tag {...props} />;
            case 'dollar-sign': return <DollarSign {...props} />;
            case 'sparkles': return <Sparkles {...props} />;
            case 'percent': return <Percent {...props} />;
            case 'smartphone': return <Smartphone {...props} />;
            case 'megaphone': return <Megaphone {...props} />;
            case 'message-square': return <MessageSquare {...props} />;
            case 'gift': return <Gift {...props} />;
            case 'mail': return <Mail {...props} />;
            case 'file-text': return <FileText {...props} />;
            default:
              return (
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: stroke }}
                />
              );
          }
        };

        return (
          <div
            className="relative flex items-center h-full px-2.5 gap-1.5 shadow-sm transition-all"
            style={{
              backgroundColor: fill,
              border: `${node.style?.strokeWidth ?? 1.5}px solid ${stroke}`,
              borderRadius: node.style?.rounded !== undefined ? `${node.style.rounded}px` : '9999px',
              color: textColor,
            }}
          >
            {renderCauseIcon()}
            <span className="text-[11px] font-semibold leading-tight line-clamp-1 select-none flex-1 text-center pr-1">
              {node.label}
            </span>
          </div>
        );
      }

      // 25e. Fishbone (Ishikawa) Spine / Rib Junction Joint (clean flush joint)
      case 'fishbone-junction': {
        const fill = node.style?.fill || '#0284c7';
        const stroke = node.style?.stroke || 'transparent';
        const dotSize = Math.max(6, Math.min(node.width, node.height));
        return (
          <div className="w-full h-full flex items-center justify-center pointer-events-none">
            <div
              className="rounded-full transition-transform group-hover:scale-150"
              style={{
                width: `${dotSize}px`,
                height: `${dotSize}px`,
                backgroundColor: fill,
                border: stroke && stroke !== 'transparent' ? `1.5px solid ${stroke}` : 'none',
              }}
            />
          </div>
        );
      }

      // 26. Mindmap Node & Standard Flowchart Process Box
      case 'mindmap-node':
      case 'flow-process':
      case 'vsm-step': {
        const isMindmap = node.type === 'mindmap-node' || node.style?.rounded === 9999;
        const defaultFill = isMindmap ? 'rgba(139, 92, 246, 0.85)' : 'rgba(30, 41, 59, 0.95)';
        const defaultStroke = isMindmap ? '#c084fc' : '#3b82f6';
        const fill = node.style?.fill || defaultFill;
        const stroke = node.style?.stroke || defaultStroke;
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const rounded = node.style?.rounded !== undefined ? `${node.style.rounded}px` : (isMindmap ? '9999px' : '8px');
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, defaultFill);

        return (
          <div
            className="flex flex-col items-center justify-center h-full p-2.5 shadow-xl text-center transition-all border-2"
            style={{
              ...bgStyle,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              borderStyle: node.style?.strokeDasharray ? 'dashed' : 'solid',
              borderRadius: rounded,
              color: textColor,
            }}
          >
            <span className="text-xs font-semibold leading-snug line-clamp-3 select-none">
              {node.label}
            </span>
            {node.data?.cycleTime && (
              <span className="text-[9px] font-mono opacity-80 mt-1">
                C/T: {node.data.cycleTime} | Uptime: {node.data.uptime || '98%'}
              </span>
            )}
          </div>
        );
      }

      // Default Node Renderer (Honors all custom colors, fill, stroke, gradient, and rounded attributes)
      default: {
        const fill = node.style?.fill || 'rgba(30, 41, 59, 0.95)';
        const stroke = node.style?.stroke || '#3b82f6';
        const strokeWidth = node.style?.strokeWidth ?? 2;
        const textColor = node.style?.textColor || '#ffffff';
        const rounded = node.style?.rounded !== undefined ? `${node.style.rounded}px` : '8px';
        const bgStyle = getNodeBackgroundStyle(fill, node.style?.gradient, 'rgba(30, 41, 59, 0.95)');

        return (
          <div
            className="flex items-center justify-center h-full p-2.5 shadow-xl text-center transition-all border-2"
            style={{
              ...bgStyle,
              borderColor: stroke,
              borderWidth: `${strokeWidth}px`,
              borderStyle: node.style?.strokeDasharray ? 'dashed' : 'solid',
              borderRadius: rounded,
              color: textColor,
            }}
          >
            <span className="text-xs font-semibold leading-snug line-clamp-3 select-none">
              {node.label}
            </span>
          </div>
        );
      }
    }
  };

  const handleSaveLabel = () => {
    if (editedLabel.trim() && editedLabel !== node.label) {
      onUpdateLabel?.(node.id, editedLabel.trim());
    }
    setIsEditingLabel(false);
  };

  return (
    <div
      id={`node-${node.id}`}
      style={{
        left: `${node.x}px`,
        top: `${node.y}px`,
        width: `${node.width}px`,
        height: `${node.height}px`,
        touchAction: 'none',
        zIndex: isEditingDescription
          ? 1000
          : node.type === 'uml-sequence-fragment'
          ? isSelected
            ? 8
            : 4
          : node.type === 'uml-sequence-lifeline'
          ? isSelected
            ? 18
            : 12
          : isHovered
          ? 900
          : isSelected
          ? 500 + nodeIndex
          : isDeemphasized
          ? 0
          : node.isGroup
          ? 2 + nodeIndex
          : 20 + nodeIndex,
        opacity: isDeemphasized ? 0.22 : 1,
        filter: isDeemphasized ? 'grayscale(45%)' : 'none',
        transition: 'opacity 0.2s ease, filter 0.2s ease, box-shadow 0.2s ease',
      }}
      className={`absolute group select-none ${
        node.type === 'uml-sequence-lifeline' || node.type === 'uml-sequence-fragment'
          ? 'pointer-events-none'
          : 'pointer-events-auto'
      } ${
        isSelected && node.type !== 'uml-sequence-lifeline' && node.type !== 'uml-sequence-fragment'
          ? node.type === 'fishbone-junction'
            ? 'ring-2 ring-blue-400 rounded-full shadow-lg'
            : 'ring-2 ring-blue-400 ring-offset-2 ring-offset-slate-950 shadow-xl'
          : ''
      } ${isDragging ? 'cursor-grabbing opacity-90' : 'cursor-grab'}`}
      onMouseEnter={e => {
        clearHoverLeaveTimer();
        const rect = e.currentTarget.getBoundingClientRect();
        setMouseEntryPos({
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
        setIsHovered(true);
        onMouseEnterNode?.(node.id);
      }}
      onMouseLeave={() => {
        if (isEditingDescription) return;
        clearHoverLeaveTimer();
        hoverLeaveTimerRef.current = window.setTimeout(() => {
          setIsHovered(false);
          setMouseEntryPos(null);
          onMouseLeaveNode?.(node.id);
        }, 160);
      }}
      onMouseDown={e => {
        if (
          (e.target as HTMLElement).closest('button') ||
          (e.target as HTMLElement).closest('.cursor-crosshair') ||
          (e.target as HTMLElement).tagName === 'INPUT' ||
          (e.target as HTMLElement).tagName === 'TEXTAREA'
        ) {
          return;
        }
        e.stopPropagation();
        onNodeMouseDown?.(node.id, e);
      }}
      onDoubleClick={e => {
        e.stopPropagation();
        const isImageCard =
          node.type === 'image' ||
          node.type === 'image-attachment' ||
          Boolean(node.data?.displayAsImagePreview) ||
          Boolean(node.data?.isImageNode) ||
          node.id.startsWith('node-img-');

        if (isImageCard && node.images && node.images.length > 0 && node.images[0]?.url && onOpenImageLightbox) {
          clearHoverLeaveTimer();
          setIsHovered(false);
          onOpenImageLightbox(node.images[0], node.images);
          return;
        }

        if (!isReadOnly) {
          if (node.type === 'sticky-note') {
            handleStartEditStickyNote();
          } else {
            setIsEditingLabel(true);
            setEditedLabel(node.label);
          }
        }
      }}
      onContextMenu={e => {
        e.preventDefault();
        e.stopPropagation();
        onNodeContextMenu?.(node.id, e);
      }}
    >
      {/* 12 Perimeter Connection Anchor Handles */}
      {renderAnchors()}

      {/* Render Node Body */}
      {renderNodeBody()}

      {/* Child Diagram / Sub-Diagram Navigation Badge (Supports Multiple Children per Node) */}
      {(() => {
        const childDiagrams = getNodeChildDiagrams(node);
        const showAddChildButton = isSelected && !isReadOnly;

        if (childDiagrams.length === 0 && !showAddChildButton) {
          return null;
        }

        return (
          <div className="absolute top-full mt-2.5 right-1 z-30 flex flex-col items-end gap-1 pointer-events-none">
            {childDiagrams.length === 1 && (() => {
              const single = childDiagrams[0];
              return (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    onMouseLeaveNode?.(node.id);
                    setIsHovered(false);
                    setMouseEntryPos(null);
                    onNavigateChildDiagram?.(single.filename);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-600 hover:bg-purple-500 text-white text-[9px] font-bold shadow-lg shadow-purple-900/50 border border-purple-300/40 cursor-pointer transition-all hover:scale-105 pointer-events-auto group"
                  title={`Click to open child diagram: ${single.title || single.filename} (${(single.diagramType || 'diagram').toUpperCase()})`}
                >
                  <ExternalLink className="w-2.5 h-2.5 text-purple-200" />
                  <span className="truncate max-w-[130px]">
                    {single.title || single.filename.replace('.json', '')}
                  </span>
                  {single.diagramType && (
                    <span className="text-[8px] opacity-80 uppercase font-mono px-1 py-0.2 rounded bg-purple-800/60">
                      {single.diagramType}
                    </span>
                  )}
                  <span className="text-purple-200 font-bold group-hover:translate-x-0.5 transition-transform">→</span>
                </button>
              );
            })()}

            {childDiagrams.length > 1 && (
              <div className="relative pointer-events-auto">
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setShowChildQuickMenu(prev => !prev);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-700 hover:bg-purple-600 text-white text-[9px] font-bold shadow-lg shadow-purple-950/60 border border-purple-300/50 cursor-pointer transition-all hover:scale-105"
                  title="Click to view all child diagrams attached to this node"
                >
                  <FolderTree className="w-2.5 h-2.5 text-purple-200" />
                  <span>{childDiagrams.length} Child Diagrams</span>
                  <ChevronDown className={`w-2.5 h-2.5 transition-transform ${showChildQuickMenu ? 'rotate-180' : ''}`} />
                </button>

                {showChildQuickMenu && (
                  <div
                    className="absolute right-0 bottom-full mb-1 w-60 rounded-xl bg-slate-900/95 border border-purple-500/40 shadow-2xl p-1.5 text-xs z-50 backdrop-blur-md animate-in fade-in"
                    onClick={e => e.stopPropagation()}
                    onMouseLeave={() => setShowChildQuickMenu(false)}
                  >
                    <div className="px-2 py-1 text-[10px] font-mono uppercase text-purple-300 border-b border-slate-800 flex items-center justify-between">
                      <span>Navigate to Child Diagram</span>
                      <span className="font-bold">{childDiagrams.length}</span>
                    </div>
                    <div className="max-h-48 overflow-y-auto py-1 space-y-0.5">
                      {childDiagrams.map((child, idx) => (
                        <button
                          key={child.id || child.filename || idx}
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setShowChildQuickMenu(false);
                            onMouseLeaveNode?.(node.id);
                            setIsHovered(false);
                            setMouseEntryPos(null);
                            onNavigateChildDiagram?.(child.filename);
                          }}
                          className="w-full text-left px-2 py-1.5 rounded-md hover:bg-purple-900/40 text-slate-200 hover:text-white flex items-center justify-between gap-1 transition-colors cursor-pointer"
                        >
                          <div className="truncate min-w-0 font-medium">
                            {child.title || child.filename}
                          </div>
                          {child.diagramType && (
                            <span className="text-[8px] uppercase font-mono px-1 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 shrink-0">
                              {child.diagramType}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                    {!isReadOnly && (
                      <div className="pt-1 mt-1 border-t border-slate-800">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setShowChildQuickMenu(false);
                            onOpenChildDiagramModal?.(node);
                          }}
                          className="w-full text-left px-2 py-1 rounded text-purple-400 hover:text-purple-300 hover:bg-purple-950/40 flex items-center gap-1.5 text-[10px] font-semibold cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>+ Add Another Child Diagram</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {showAddChildButton && (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  onOpenChildDiagramModal?.(node);
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900/90 hover:bg-purple-600 text-purple-300 hover:text-white text-[9px] font-semibold shadow-md border border-purple-500/40 cursor-pointer transition-all hover:scale-105 pointer-events-auto"
                title={
                  childDiagrams.length > 0
                    ? 'Create or link another child diagram JSON for this node'
                    : 'Create or link a dedicated child diagram JSON for this node'
                }
              >
                <Plus className="w-2.5 h-2.5" />
                <span>+ Child Diagram</span>
              </button>
            )}
          </div>
        );
      })()}

      {/* Attached Images on Node (Miniature thumbnail icon reflecting actual contents; click expands to full size) */}
      {node.images &&
        node.images.length > 0 &&
        !(
          node.type === 'image' ||
          node.type === 'image-attachment' ||
          node.id.startsWith('node-img-') ||
          node.data?.displayAsImagePreview ||
          node.data?.isImageNode
        ) && (
        <div
          className={`absolute -top-3 ${
            node.type === 'sticky-note' ? 'right-2' : 'left-1.5'
          } flex items-center gap-1 z-30 pointer-events-auto`}
          style={{ transform: 'translateY(-50%)' }}
          onClick={e => e.stopPropagation()}
        >
          {node.images.slice(0, 3).map((img, idx) => (
            <button
              key={img.id || idx}
              type="button"
              onClick={e => {
                e.stopPropagation();
                onOpenImageLightbox?.(img, node.images);
              }}
              className="relative p-0.5 rounded-lg bg-slate-900/95 hover:bg-slate-800 border-2 border-white dark:border-slate-800 shadow-xl ring-1 ring-sky-500/60 hover:ring-sky-400 hover:scale-125 transition-all cursor-pointer group/nodeimg overflow-hidden"
              title={`Attached Image: "${img.title || img.filename}" • Click to expand full size`}
            >
              <img
                src={img.url}
                alt={img.title || img.filename}
                className="w-6 h-6 rounded-md object-cover"
                loading="lazy"
              />
              <div className="absolute inset-0 bg-sky-950/40 opacity-0 group-hover/nodeimg:opacity-100 flex items-center justify-center transition-opacity rounded-md">
                <Maximize2 className="w-3 h-3 text-white drop-shadow" />
              </div>
              {idx === 2 && node.images!.length > 3 && (
                <span className="absolute -bottom-1 -right-1 px-1 rounded-full bg-sky-600 text-white text-[8px] font-mono font-bold shadow">
                  +{node.images!.length - 3}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* External URL Link Badges on Node (Stacked vertically with zero airgap and brought close to node) */}
      {node.links && node.links.length > 0 && (
        <div
          className={`absolute ${
            node.type === 'sticky-note' ? '-top-0.5 left-2 items-start' : '-top-0.5 right-1 items-end'
          } flex flex-col z-30 pointer-events-auto`}
          style={{ transform: 'translateY(-100%)' }}
        >
          {node.links.map((link, idx) => {
            const isFileLink = isWorkspaceExampleUrl(link.url);
            const roundingClass =
              node.links!.length === 1
                ? 'rounded-md'
                : idx === 0
                ? 'rounded-t-md rounded-b-none'
                : idx === node.links!.length - 1
                ? 'rounded-b-md rounded-t-none'
                : 'rounded-none';
            if (isFileLink) {
              return (
                <button
                  key={link.id || idx}
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    e.preventDefault();
                    openExampleFilePreview(link.url, link.label);
                  }}
                  title={`Open companion file: "${link.label}"`}
                  className={`px-2 py-0.5 bg-emerald-600/95 hover:bg-emerald-500 text-white text-[9px] font-mono font-medium flex items-center gap-1 shadow-md border border-emerald-400/50 cursor-pointer transition-all hover:scale-105 whitespace-nowrap ${
                    idx > 0 ? '-mt-px' : ''
                  } ${roundingClass}`}
                >
                  <FileCode2 className="w-2.5 h-2.5 shrink-0" />
                  <span className="max-w-[140px] truncate">{link.label}</span>
                </button>
              );
            }
            return (
              <a
                key={link.id || idx}
                href={resolveLinkHref(link.url)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                title={`Open link: "${link.label}" (${link.url}) in new tab`}
                className={`px-2 py-0.5 bg-blue-600/95 hover:bg-blue-500 text-white text-[9px] font-sans font-medium flex items-center gap-1 shadow-md border border-blue-400/40 cursor-pointer transition-all hover:scale-105 whitespace-nowrap ${
                  idx > 0 ? '-mt-px' : ''
                } ${roundingClass}`}
              >
                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                <span className="max-w-[120px] truncate">{link.label}</span>
              </a>
            );
          })}
        </div>
      )}

      {/* Aggregation Value Badges on Node (Can be toggled via tickboxes control) */}
      {showAggregationBadges && nodeAggregationItems.length > 0 && (
        <div
          className="absolute -bottom-3 left-2 flex flex-wrap items-center gap-1 z-30 pointer-events-auto"
          style={{ maxWidth: `${Math.max(node.width, 160)}px` }}
        >
          {nodeAggregationItems.map((item, idx) => (
            <span
              key={idx}
              className={`px-1.5 py-0.5 rounded-md text-[8.5px] font-mono font-bold shadow-md border flex items-center gap-1 transition-transform hover:scale-105 ${
                item.type === 'number'
                  ? 'bg-emerald-950/95 text-emerald-300 border-emerald-600/70 shadow-emerald-950/40'
                  : item.type === 'date'
                  ? 'bg-amber-950/95 text-amber-300 border-amber-600/70 shadow-amber-950/40'
                  : 'bg-sky-950/95 text-sky-300 border-sky-600/70 shadow-sky-950/40'
              }`}
              title={
                item.isScriptEvaluated && item.scriptFormatted
                  ? `@${item.type} ${item.displayName}: ${item.scriptFormatted} (${item.value})`
                  : `@${item.type} ${item.displayName}: ${item.value}`
              }
            >
              {item.type === 'number' && <Hash className="w-2.5 h-2.5 shrink-0 text-emerald-400" />}
              {item.type === 'date' && <Calendar className="w-2.5 h-2.5 shrink-0 text-amber-400" />}
              {item.type === 'text' && <FileText className="w-2.5 h-2.5 shrink-0 text-sky-400" />}
              <span className="truncate max-w-[110px]">
                {item.displayName}: {item.isScriptEvaluated && item.scriptFormatted ? item.scriptFormatted : item.value}
              </span>
            </span>
          ))}
        </div>
      )}

      {/* Human-Friendly Hover Description Tooltip with Direct Inline Editing */}
      {showHoverTooltips &&
        !isEditingStickyNote &&
        ((isHovered && !isDragging) || isEditingDescription) &&
        (isEditingDescription ||
          node.documentation?.description ||
          (node.stickyNotes && node.stickyNotes.length > 0) ||
          (node.links && node.links.length > 0) ||
          (node.images && node.images.length > 0)) && (
          <div
            ref={popupRef}
            className="absolute z-50 flex flex-col max-w-md w-max min-w-[280px] p-3 bg-slate-900/98 border border-slate-700/90 rounded-xl shadow-2xl text-[11px] text-slate-200 pointer-events-auto backdrop-blur-md animate-in fade-in zoom-in-95 duration-150 cursor-default select-text"
            style={{
              left: `${node.width / 2}px`,
              top: `-16px`,
              transform: 'translate(-50%, -100%)',
            }}
            onMouseEnter={clearHoverLeaveTimer}
            onMouseDown={e => e.stopPropagation()}
            onDoubleClick={e => e.stopPropagation()}
            onWheel={e => e.stopPropagation()}
          >
            {/* Invisible hover bridge above the top resize/anchor handles */}
            <div className="absolute -bottom-2.5 left-0 right-0 h-2.5 pointer-events-auto" />

            <div className="flex items-center justify-between gap-2 font-mono text-[9px] text-sky-400 border-b border-slate-800 pb-1.5 mb-1.5">
              <span className="font-bold truncate max-w-[150px]">{node.label}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                {/* Speaker icon / read aloud button */}
                {isSpeechSupported() && (
                  <button
                    type="button"
                    onClick={handleToggleSpeech}
                    className={`px-1.5 py-0.5 rounded border text-[9px] flex items-center gap-1 transition-all cursor-pointer ${
                      isSpeakingThisNode
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 animate-pulse shadow-xs shadow-emerald-500/30'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                    title={isSpeakingThisNode ? 'Reading description aloud... Click to stop' : 'Read description aloud (continues even when mouse leaves)'}
                  >
                    {isSpeakingThisNode ? (
                      <>
                        <VolumeX className="w-2.5 h-2.5 text-emerald-400" />
                        <span className="font-sans font-semibold">Stop</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-2.5 h-2.5 text-slate-300 hover:text-emerald-400" />
                        <span className="font-sans">Read</span>
                      </>
                    )}
                  </button>
                )}

                {!isReadOnly && onUpdateDescription && !isEditingDescription && (
                  <button
                    type="button"
                    onClick={handleStartEditDescription}
                    className="px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/30 border border-sky-500/30 text-sky-300 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                    title="Edit description directly on popup"
                  >
                    <Pencil className="w-2.5 h-2.5" />
                    <span>Edit</span>
                  </button>
                )}
                <span className="uppercase px-1.5 py-0.5 bg-slate-800 rounded text-slate-300 font-semibold">{node.type}</span>
              </div>
            </div>

            {/* Speaking active banner */}
            {isSpeakingThisNode && (
              <div className="flex items-center justify-between gap-1.5 px-2 py-1 mb-2 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] animate-in fade-in duration-100">
                <div className="flex items-center gap-1.5 min-w-0 truncate">
                  <Volume2 className="w-3 h-3 text-emerald-400 animate-bounce shrink-0" />
                  <span className="font-medium truncate">
                    {speechState.isLoading ? 'Preparing voice...' : 'Reading description aloud...'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleToggleSpeech}
                  className="text-[9px] font-semibold text-emerald-300 hover:text-white underline cursor-pointer shrink-0"
                >
                  Stop
                </button>
              </div>
            )}

            {isEditingDescription ? (
              <div className="space-y-2 min-w-[290px] w-[340px] max-w-[400px]">
                <textarea
                  ref={descriptionTextareaRef}
                  rows={5}
                  value={editedDescription}
                  onChange={e => setEditedDescription(e.target.value)}
                  onKeyDown={e => {
                    e.stopPropagation();
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveDescription();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      handleCancelDescription();
                    }
                  }}
                  placeholder="Enter description, notes, or @type name: value..."
                  className="w-full rounded-lg border border-sky-500/60 bg-slate-950 p-2 text-[11px] text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500/40 resize-y min-h-[90px] max-h-72"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9px] font-mono text-slate-400">
                    Ctrl+Enter to save · Esc to cancel
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        handleCancelDescription();
                      }}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <X className="w-3 h-3" />
                      <span>Cancel</span>
                    </button>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        handleSaveDescription();
                      }}
                      className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-colors shadow-sm"
                    >
                      <Check className="w-3 h-3" />
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : node.documentation?.description ? (
              <div
                onClick={e => {
                  if (!isReadOnly && onUpdateDescription) {
                    handleStartEditDescription(e);
                  }
                }}
                title={!isReadOnly && onUpdateDescription ? 'Click to edit description' : undefined}
                className={`text-slate-300 leading-relaxed whitespace-pre-wrap break-words max-h-72 overflow-y-auto pr-1 ${
                  !isReadOnly && onUpdateDescription
                    ? 'rounded-md px-1.5 py-1 -mx-1.5 -my-1 hover:bg-slate-800/70 transition-colors cursor-text'
                    : ''
                }`}
              >
                {renderStickyNoteContent(node.documentation.description, {
                  fontConfig: resolveStickyFont(undefined, undefined),
                  strokeColor: '#38bdf8',
                  textColor: '#cbd5e1',
                  isDark: true,
                  variant: 'dark',
                })}
              </div>
            ) : !isReadOnly && onUpdateDescription ? (
              <button
                type="button"
                onClick={handleStartEditDescription}
                className="text-left text-[11px] italic text-slate-400 hover:text-sky-300 py-1 px-1.5 -mx-1.5 rounded hover:bg-slate-800/60 transition-colors cursor-pointer"
              >
                + Add description...
              </button>
            ) : null}

          {/* Tags */}
          {node.documentation?.tags && node.documentation.tags.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {node.documentation.tags.map((t, idx) => (
                <span key={idx} className="px-1.5 py-0.5 bg-blue-500/15 border border-blue-500/30 text-blue-300 rounded text-[9px] font-mono">
                  #{t}
                </span>
              ))}
            </div>
          )}

          {/* External Links & Companion Example Files inside tooltip */}
          {node.links && node.links.length > 0 && (
            <div className="mt-2 pt-2 border-t border-slate-800 space-y-1">
              <span className="text-[9px] uppercase font-mono text-slate-400 block font-semibold">
                {node.links.some(l => isWorkspaceExampleUrl(l.url))
                  ? `Links & Files (${node.links.length})`
                  : `External Links (${node.links.length})`}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {node.links.map(link => {
                  if (isWorkspaceExampleUrl(link.url)) {
                    return (
                      <button
                        key={link.id}
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          e.preventDefault();
                          openExampleFilePreview(link.url, link.label);
                        }}
                        className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 hover:text-emerald-100 text-[10px] font-mono flex items-center gap-1 cursor-pointer transition-colors"
                        title={`View or download ${link.label}`}
                      >
                        <FileCode2 className="w-2.5 h-2.5" />
                        <span>{link.label}</span>
                      </button>
                    );
                  }
                  return (
                    <a
                      key={link.id}
                      href={resolveLinkHref(link.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={e => e.stopPropagation()}
                      className="px-2 py-0.5 rounded bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/40 text-blue-300 hover:text-blue-100 text-[10px] font-sans flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <ExternalLink className="w-2.5 h-2.5" />
                      <span>{link.label}</span>
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {/* Sticky Notes */}
          {node.stickyNotes && node.stickyNotes.length > 0 && (
            <div className="mt-2 pt-1.5 border-t border-slate-800 text-[10px] text-amber-300 font-mono flex items-center gap-1">
              <span>★ {node.stickyNotes.length} sticky note{node.stickyNotes.length === 1 ? '' : 's'}</span>
            </div>
          )}

          {/* Attached Images in hover tooltip */}
          {node.images && node.images.length > 0 && (
            <div className="mt-2 pt-2 border-t border-slate-800 space-y-1.5">
              <span className="text-[9px] uppercase font-mono text-slate-400 flex items-center gap-1 font-semibold">
                <ImageIcon className="w-3 h-3 text-sky-400" />
                Attached Images ({node.images.length}) • Click to expand
              </span>
              <div className="flex flex-wrap gap-1.5">
                {node.images.map((img, idx) => (
                  <button
                    key={img.id || idx}
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      onOpenImageLightbox?.(img, node.images);
                    }}
                    className="relative group/tipimg rounded-lg overflow-hidden border border-slate-700 hover:border-sky-400 cursor-pointer transition-all hover:scale-105"
                    title={`View ${img.title || img.filename} full size`}
                  >
                    <img
                      src={img.url}
                      alt={img.title || img.filename}
                      className="w-12 h-12 object-cover"
                    />
                    <div className="absolute inset-0 bg-sky-950/40 opacity-0 group-hover/tipimg:opacity-100 flex items-center justify-center transition-opacity">
                      <Maximize2 className="w-3.5 h-3.5 text-white" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Pointer tip pointing towards top of node */}
          <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-[1px] border-4 border-transparent border-t-slate-700" />
        </div>
      )}

      {/* Interactive Resize Handles (Corner & Edge handles rendered when node is selected) */}
      {isSelected && !isReadOnly && node.type !== 'fishbone-junction' && (
        node.type === 'uml-sequence-lifeline' ? (
          <>
            {/* Lifeline Header Width & Bottom Length Handles */}
            <div
              className="absolute -left-1 w-2 h-4 bg-white border border-blue-500 rounded-full shadow-md cursor-ew-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
              style={{ top: `${Math.round(getSequenceLifelineBounds(node).headerHeight / 2)}px`, transform: 'translateY(-50%)' }}
              onMouseDown={e => {
                e.stopPropagation();
                onStartResize?.(node.id, 'w', e);
              }}
              title="Resize participant header width"
            />
            <div
              className="absolute -right-1 w-2 h-4 bg-white border border-blue-500 rounded-full shadow-md cursor-ew-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
              style={{ top: `${Math.round(getSequenceLifelineBounds(node).headerHeight / 2)}px`, transform: 'translateY(-50%)' }}
              onMouseDown={e => {
                e.stopPropagation();
                onStartResize?.(node.id, 'e', e);
              }}
              title="Resize participant header width"
            />
            <div
              className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-5 h-2.5 bg-white border-2 border-blue-600 rounded-full shadow-md cursor-ns-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
              onMouseDown={e => {
                e.stopPropagation();
                onStartResize?.(node.id, 's', e);
              }}
              title="Drag to extend or shorten lifeline"
            />
          </>
        ) : (
        <>
          {/* Corner Handles */}
          <div
            className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-blue-600 rounded-sm shadow-md cursor-nwse-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
            onMouseDown={e => {
              e.stopPropagation();
              onStartResize?.(node.id, 'nw', e);
            }}
            title="Drag corner to resize"
          />
          <div
            className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-blue-600 rounded-sm shadow-md cursor-nesw-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
            onMouseDown={e => {
              e.stopPropagation();
              onStartResize?.(node.id, 'ne', e);
            }}
            title="Drag corner to resize"
          />
          <div
            className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-blue-600 rounded-sm shadow-md cursor-nesw-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
            onMouseDown={e => {
              e.stopPropagation();
              onStartResize?.(node.id, 'sw', e);
            }}
            title="Drag corner to resize"
          />
          <div
            className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-blue-600 rounded-sm shadow-md cursor-nwse-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
            onMouseDown={e => {
              e.stopPropagation();
              onStartResize?.(node.id, 'se', e);
            }}
            title="Drag corner to resize"
          />

          {/* Edge Handles */}
          <div
            className="absolute -top-1 left-1/2 -translate-x-1/2 w-4 h-2 bg-white border border-blue-500 rounded-full shadow-md cursor-ns-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
            onMouseDown={e => {
              e.stopPropagation();
              onStartResize?.(node.id, 'n', e);
            }}
            title="Resize height"
          />
          <div
            className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-4 h-2 bg-white border border-blue-500 rounded-full shadow-md cursor-ns-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
            onMouseDown={e => {
              e.stopPropagation();
              onStartResize?.(node.id, 's', e);
            }}
            title="Resize height"
          />
          <div
            className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-4 bg-white border border-blue-500 rounded-full shadow-md cursor-ew-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
            onMouseDown={e => {
              e.stopPropagation();
              onStartResize?.(node.id, 'w', e);
            }}
            title="Resize width"
          />
          <div
            className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-4 bg-white border border-blue-500 rounded-full shadow-md cursor-ew-resize z-40 pointer-events-auto hover:scale-125 transition-transform"
            onMouseDown={e => {
              e.stopPropagation();
              onStartResize?.(node.id, 'e', e);
            }}
            title="Resize width"
          />
        </>
        )
      )}

      {/* Inline Label Editor (on Double Click) */}
      {isEditingLabel && (
        <div
          className={
            node.type === 'uml-sequence-lifeline'
              ? 'absolute top-0 left-0 right-0 bg-slate-900/95 rounded border-2 border-blue-400 flex items-center justify-center p-1.5 z-50 shadow-2xl pointer-events-auto'
              : 'absolute inset-0 bg-slate-900/90 rounded border-2 border-blue-400 flex items-center justify-center p-2 z-50 shadow-2xl pointer-events-auto'
          }
          style={
            node.type === 'uml-sequence-lifeline'
              ? { height: `${Math.max(54, getSequenceLifelineBounds(node).headerHeight)}px` }
              : undefined
          }
          onClick={e => e.stopPropagation()}
          onMouseDown={e => e.stopPropagation()}
        >
          {node.type === 'uml-sequence-lifeline' ? (
            <textarea
              rows={2}
              value={editedLabel}
              onChange={e => setEditedLabel(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSaveLabel();
                }
                if (e.key === 'Escape') setIsEditingLabel(false);
              }}
              onBlur={handleSaveLabel}
              autoFocus
              className="w-full h-full bg-slate-950 text-white text-xs px-1.5 py-1 rounded border border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-400 text-center resize-none leading-tight"
            />
          ) : (
            <input
              type="text"
              value={editedLabel}
              onChange={e => setEditedLabel(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') handleSaveLabel();
                if (e.key === 'Escape') setIsEditingLabel(false);
              }}
              onBlur={handleSaveLabel}
              autoFocus
              className="w-full bg-slate-950 text-white text-xs px-2 py-1 rounded border border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-400 text-center"
            />
          )}
        </div>
      )}
    </div>
  );
};
