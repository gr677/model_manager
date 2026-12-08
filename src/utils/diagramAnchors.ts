/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DiagramNode, SequenceActivationBar } from '../types/diagram';

export type DoubledNodeAnchor =
  | 'top-1'
  | 'top-2'
  | 'top-3'
  | 'top-4'
  | 'top-5'
  | 'top-6'
  | 'right-1'
  | 'right-2'
  | 'right-3'
  | 'right-4'
  | 'right-5'
  | 'right-6'
  | 'bottom-1'
  | 'bottom-2'
  | 'bottom-3'
  | 'bottom-4'
  | 'bottom-5'
  | 'bottom-6'
  | 'left-1'
  | 'left-2'
  | 'left-3'
  | 'left-4'
  | 'left-5'
  | 'left-6';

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
  | DoubledNodeAnchor
  | `seq:${number}`
  | `seq-left:${number}`
  | `seq-right:${number}`
  | string;

export interface NodeAnchorDef {
  id: NodeAnchor;
  label: string;
  side: 'top' | 'right' | 'bottom' | 'left';
  fraction: number; // 0..1 along side
  positionStyle: React.CSSProperties;
}

/**
 * 12 perimeter connection points: 3 on each face (25%, 50%, 75%).
 * Allows fine-grained, accurate connection points that avoid corner resize handles.
 */
export const NODE_ANCHOR_DEFINITIONS: NodeAnchorDef[] = [
  // Top face (3 points)
  {
    id: 'top-left',
    label: 'Top Left (25%)',
    side: 'top',
    fraction: 0.25,
    positionStyle: { top: '0%', left: '25%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'top',
    label: 'Top Center (50%)',
    side: 'top',
    fraction: 0.5,
    positionStyle: { top: '0%', left: '50%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'top-right',
    label: 'Top Right (75%)',
    side: 'top',
    fraction: 0.75,
    positionStyle: { top: '0%', left: '75%', transform: 'translate(-50%, -50%)' },
  },

  // Right face (3 points)
  {
    id: 'right-top',
    label: 'Right Top (25%)',
    side: 'right',
    fraction: 0.25,
    positionStyle: { top: '25%', left: '100%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'right',
    label: 'Right Center (50%)',
    side: 'right',
    fraction: 0.5,
    positionStyle: { top: '50%', left: '100%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'right-bottom',
    label: 'Right Bottom (75%)',
    side: 'right',
    fraction: 0.75,
    positionStyle: { top: '75%', left: '100%', transform: 'translate(-50%, -50%)' },
  },

  // Bottom face (3 points)
  {
    id: 'bottom-right',
    label: 'Bottom Right (75%)',
    side: 'bottom',
    fraction: 0.75,
    positionStyle: { top: '100%', left: '75%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'bottom',
    label: 'Bottom Center (50%)',
    side: 'bottom',
    fraction: 0.5,
    positionStyle: { top: '100%', left: '50%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'bottom-left',
    label: 'Bottom Left (25%)',
    side: 'bottom',
    fraction: 0.25,
    positionStyle: { top: '100%', left: '25%', transform: 'translate(-50%, -50%)' },
  },

  // Left face (3 points)
  {
    id: 'left-bottom',
    label: 'Left Bottom (75%)',
    side: 'left',
    fraction: 0.75,
    positionStyle: { top: '75%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'left',
    label: 'Left Center (50%)',
    side: 'left',
    fraction: 0.5,
    positionStyle: { top: '50%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'left-top',
    label: 'Left Top (25%)',
    side: 'left',
    fraction: 0.25,
    positionStyle: { top: '25%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
];

/**
 * 24 perimeter connection points: 6 on each face (15%, 30%, 45%, 55%, 70%, 85%).
 * Doubles the connection point density to eliminate overlapping connectors and cleanly route parallel links.
 */
export const DOUBLED_NODE_ANCHOR_DEFINITIONS: NodeAnchorDef[] = [
  // Top face (6 points)
  {
    id: 'top-1',
    label: 'Top 1 (15%)',
    side: 'top',
    fraction: 0.15,
    positionStyle: { top: '0%', left: '15%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'top-2',
    label: 'Top 2 (30%)',
    side: 'top',
    fraction: 0.3,
    positionStyle: { top: '0%', left: '30%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'top-3',
    label: 'Top 3 (45%)',
    side: 'top',
    fraction: 0.45,
    positionStyle: { top: '0%', left: '45%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'top-4',
    label: 'Top 4 (55%)',
    side: 'top',
    fraction: 0.55,
    positionStyle: { top: '0%', left: '55%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'top-5',
    label: 'Top 5 (70%)',
    side: 'top',
    fraction: 0.7,
    positionStyle: { top: '0%', left: '70%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'top-6',
    label: 'Top 6 (85%)',
    side: 'top',
    fraction: 0.85,
    positionStyle: { top: '0%', left: '85%', transform: 'translate(-50%, -50%)' },
  },

  // Right face (6 points)
  {
    id: 'right-1',
    label: 'Right 1 (15%)',
    side: 'right',
    fraction: 0.15,
    positionStyle: { top: '15%', left: '100%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'right-2',
    label: 'Right 2 (30%)',
    side: 'right',
    fraction: 0.3,
    positionStyle: { top: '30%', left: '100%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'right-3',
    label: 'Right 3 (45%)',
    side: 'right',
    fraction: 0.45,
    positionStyle: { top: '45%', left: '100%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'right-4',
    label: 'Right 4 (55%)',
    side: 'right',
    fraction: 0.55,
    positionStyle: { top: '55%', left: '100%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'right-5',
    label: 'Right 5 (70%)',
    side: 'right',
    fraction: 0.7,
    positionStyle: { top: '70%', left: '100%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'right-6',
    label: 'Right 6 (85%)',
    side: 'right',
    fraction: 0.85,
    positionStyle: { top: '85%', left: '100%', transform: 'translate(-50%, -50%)' },
  },

  // Bottom face (6 points)
  {
    id: 'bottom-1',
    label: 'Bottom 1 (15%)',
    side: 'bottom',
    fraction: 0.15,
    positionStyle: { top: '100%', left: '15%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'bottom-2',
    label: 'Bottom 2 (30%)',
    side: 'bottom',
    fraction: 0.3,
    positionStyle: { top: '100%', left: '30%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'bottom-3',
    label: 'Bottom 3 (45%)',
    side: 'bottom',
    fraction: 0.45,
    positionStyle: { top: '100%', left: '45%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'bottom-4',
    label: 'Bottom 4 (55%)',
    side: 'bottom',
    fraction: 0.55,
    positionStyle: { top: '100%', left: '55%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'bottom-5',
    label: 'Bottom 5 (70%)',
    side: 'bottom',
    fraction: 0.7,
    positionStyle: { top: '100%', left: '70%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'bottom-6',
    label: 'Bottom 6 (85%)',
    side: 'bottom',
    fraction: 0.85,
    positionStyle: { top: '100%', left: '85%', transform: 'translate(-50%, -50%)' },
  },

  // Left face (6 points)
  {
    id: 'left-1',
    label: 'Left 1 (15%)',
    side: 'left',
    fraction: 0.15,
    positionStyle: { top: '15%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'left-2',
    label: 'Left 2 (30%)',
    side: 'left',
    fraction: 0.3,
    positionStyle: { top: '30%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'left-3',
    label: 'Left 3 (45%)',
    side: 'left',
    fraction: 0.45,
    positionStyle: { top: '45%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'left-4',
    label: 'Left 4 (55%)',
    side: 'left',
    fraction: 0.55,
    positionStyle: { top: '55%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'left-5',
    label: 'Left 5 (70%)',
    side: 'left',
    fraction: 0.7,
    positionStyle: { top: '70%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
  {
    id: 'left-6',
    label: 'Left 6 (85%)',
    side: 'left',
    fraction: 0.85,
    positionStyle: { top: '85%', left: '0%', transform: 'translate(-50%, -50%)' },
  },
];

/** Combined definitions for lookup purposes */
export const ALL_ANCHOR_DEFINITIONS: NodeAnchorDef[] = [
  ...NODE_ANCHOR_DEFINITIONS,
  ...DOUBLED_NODE_ANCHOR_DEFINITIONS,
];

/**
 * Returns whether a node has doubled connection points enabled.
 */
export function isNodeDoubledAnchors(node?: DiagramNode | null): boolean {
  if (!node) return false;
  return node.data?.anchorDensity === 'doubled';
}

/**
 * Gets the active anchor definitions for a given node, respecting its density mode.
 */
export function getNodeAnchorDefinitions(node?: DiagramNode | null): NodeAnchorDef[] {
  if (!node) return NODE_ANCHOR_DEFINITIONS;
  if (node.type === 'fishbone-junction') {
    return NODE_ANCHOR_DEFINITIONS.filter(
      d => d.id === 'top' || d.id === 'right' || d.id === 'bottom' || d.id === 'left'
    );
  }
  if (isNodeDoubledAnchors(node)) {
    return DOUBLED_NODE_ANCHOR_DEFINITIONS;
  }
  return NODE_ANCHOR_DEFINITIONS;
}

export function isSequenceVerticalNode(node?: DiagramNode | null): boolean {
  return Boolean(
    node && (node.type === 'uml-sequence-lifeline' || node.type === 'uml-sequence-activation')
  );
}

export function parseSequenceAnchor(
  anchor?: string
): { side: 'auto' | 'left' | 'right'; yOffset: number } | null {
  if (!anchor) return null;
  if (anchor.startsWith('seq:')) {
    const val = Number(anchor.slice(4));
    return Number.isFinite(val) ? { side: 'auto', yOffset: val } : null;
  }
  if (anchor.startsWith('seq-left:')) {
    const val = Number(anchor.slice(9));
    return Number.isFinite(val) ? { side: 'left', yOffset: val } : null;
  }
  if (anchor.startsWith('seq-right:')) {
    const val = Number(anchor.slice(10));
    return Number.isFinite(val) ? { side: 'right', yOffset: val } : null;
  }
  return null;
}

export function getSequenceLifelineBounds(node: DiagramNode): {
  headerHeight: number;
  minY: number;
  maxY: number;
} {
  if (node.type === 'uml-sequence-activation') {
    const minY = 4;
    const maxY = Math.max(minY + 8, node.height - 4);
    return { headerHeight: 0, minY, maxY };
  }
  const headerHeight = Math.min(Math.max(Number(node.data?.headerHeight) || 52, 36), Math.max(48, node.height - 24));
  const minY = headerHeight + 8;
  const maxY = Math.max(minY + 12, node.height - 8);
  return { headerHeight, minY, maxY };
}

export function clampSequenceYOffset(node: DiagramNode, yOffset: number): number {
  const { minY, maxY } = getSequenceLifelineBounds(node);
  return Math.max(minY, Math.min(maxY, yOffset));
}

export function getSequenceActivationHalfWidth(node: DiagramNode, yOffset: number): number {
  if (node.type === 'uml-sequence-activation') {
    return node.width * 0.5;
  }
  if (node.type !== 'uml-sequence-lifeline') return 0;
  const activations = node.data?.activations as SequenceActivationBar[] | undefined;
  if (!Array.isArray(activations) || activations.length === 0) return 0;
  const barWidth = Number(node.data?.activationWidth) || 16;
  const half = barWidth * 0.5;
  const hit = activations.some(bar => yOffset >= bar.startY - 2 && yOffset <= bar.endY + 2);
  return hit ? half : 0;
}

function resolveSequenceAnchorSide(
  node: DiagramNode,
  parsedSide: 'auto' | 'left' | 'right',
  towards?: { x: number; y: number } | DiagramNode
): 'left' | 'right' {
  if (parsedSide !== 'auto') return parsedSide;
  if (!towards) return 'right';
  if ('id' in towards && towards.id === node.id) return 'right';
  const nodeCx = node.x + node.width * 0.5;
  const towardsCx = 'width' in towards ? towards.x + towards.width * 0.5 : towards.x;
  return towardsCx < nodeCx ? 'left' : 'right';
}

export function getAnchorSideAndFraction(
  anchorId: string
): { side: 'top' | 'right' | 'bottom' | 'left'; fraction: number } | null {
  const match = ALL_ANCHOR_DEFINITIONS.find(d => d.id === anchorId);
  if (match) {
    return { side: match.side, fraction: match.fraction };
  }
  return null;
}

/**
 * Returns exact coordinates relative to the node's top-left (0,0),
 * adhering to the geometric perimeter of the node's shape (ellipse, diamond, parallelogram, capsule, rectangle, or sequence lifeline).
 */
export function getNodeAnchorRelativeCoords(
  node: DiagramNode,
  anchor?: string,
  towards?: { x: number; y: number } | DiagramNode
): { x: number; y: number } {
  const w = node.width;
  const h = node.height;
  const anchorId = (anchor || 'center') as NodeAnchor | 'center';

  // 0. Dynamic vertical UML Sequence Lifeline / Activation anchor (seq:<yOffset>)
  const seqAnchor = parseSequenceAnchor(anchor);
  if (seqAnchor && isSequenceVerticalNode(node)) {
    const clampedY = clampSequenceYOffset(node, seqAnchor.yOffset);
    const halfW = getSequenceActivationHalfWidth(node, clampedY);
    const side = resolveSequenceAnchorSide(node, seqAnchor.side, towards);
    return {
      x: w * 0.5 + (side === 'left' ? -halfW : halfW),
      y: clampedY,
    };
  }

  // Fallback for legacy/perimeter anchors on a sequence lifeline if left/right is used
  if (isSequenceVerticalNode(node) && (anchorId === 'left' || anchorId === 'right')) {
    const { minY, maxY } = getSequenceLifelineBounds(node);
    const midY = (minY + maxY) * 0.5;
    const halfW = getSequenceActivationHalfWidth(node, midY);
    return {
      x: w * 0.5 + (anchorId === 'left' ? -halfW : halfW),
      y: midY,
    };
  }

  // 1. True Ellipse / Oval / Circle
  // Used by mindmap-oval, uml-usecase, bpmn-event, dfd-process, or nodes explicitly marked oval
  const isOval =
    node.type === 'mindmap-oval' ||
    node.type === 'uml-usecase' ||
    node.type === 'bpmn-event' ||
    node.type === 'dfd-process' ||
    node.type === 'flow-connector' ||
    node.data?.shape === 'oval';

  if (isOval) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = w * 0.5;
    const ry = h * 0.5;

    // Standard parametric angles for 12 clock-like points:
    switch (anchorId) {
      case 'top':
        return { x: cx, y: 0 };
      case 'top-right':
        return { x: cx + rx * 0.5, y: cy - ry * 0.866025 };
      case 'right-top':
        return { x: cx + rx * 0.866025, y: cy - ry * 0.5 };
      case 'right':
        return { x: w, y: cy };
      case 'right-bottom':
        return { x: cx + rx * 0.866025, y: cy + ry * 0.5 };
      case 'bottom-right':
        return { x: cx + rx * 0.5, y: cy + ry * 0.866025 };
      case 'bottom':
        return { x: cx, y: h };
      case 'bottom-left':
        return { x: cx - rx * 0.5, y: cy + ry * 0.866025 };
      case 'left-bottom':
        return { x: cx - rx * 0.866025, y: cy + ry * 0.5 };
      case 'left':
        return { x: 0, y: cy };
      case 'left-top':
        return { x: cx - rx * 0.866025, y: cy - ry * 0.5 };
      case 'top-left':
        return { x: cx - rx * 0.5, y: cy - ry * 0.866025 };
    }

    // Doubled or custom fraction projection onto ellipse perimeter
    const sf = getAnchorSideAndFraction(anchorId);
    if (sf) {
      if (sf.side === 'top' || sf.side === 'bottom') {
        const x = w * sf.fraction;
        const dx = Math.min(1, Math.max(-1, (x - cx) / (rx || 1)));
        const dy = Math.sqrt(Math.max(0, 1 - dx * dx));
        const y = sf.side === 'top' ? cy - ry * dy : cy + ry * dy;
        return { x, y };
      } else {
        const y = h * sf.fraction;
        const dy = Math.min(1, Math.max(-1, (y - cy) / (ry || 1)));
        const dx = Math.sqrt(Math.max(0, 1 - dy * dy));
        const x = sf.side === 'left' ? cx - rx * dx : cx + rx * dx;
        return { x, y };
      }
    }

    return { x: cx, y: cy };
  }

  // 1b. Inverted Triangle (Flowchart Merge / Summing Junction)
  if (node.type === 'flow-merge') {
    switch (anchorId) {
      case 'top-left':
        return { x: w * 0.25, y: 0 };
      case 'top':
        return { x: w * 0.5, y: 0 };
      case 'top-right':
        return { x: w * 0.75, y: 0 };
      case 'right-top':
        return { x: w * 0.875, y: h * 0.25 };
      case 'right':
        return { x: w * 0.75, y: h * 0.5 };
      case 'right-bottom':
        return { x: w * 0.625, y: h * 0.75 };
      case 'bottom-right':
      case 'bottom':
      case 'bottom-left':
        return { x: w * 0.5, y: h };
      case 'left-bottom':
        return { x: w * 0.375, y: h * 0.75 };
      case 'left':
        return { x: w * 0.25, y: h * 0.5 };
      case 'left-top':
        return { x: w * 0.125, y: h * 0.25 };
    }

    const sf = getAnchorSideAndFraction(anchorId);
    if (sf) {
      if (sf.side === 'top') return { x: w * sf.fraction, y: 0 };
      if (sf.side === 'bottom') return { x: w * 0.5, y: h };
      if (sf.side === 'left') return { x: (w * 0.5) * sf.fraction, y: h * sf.fraction };
      if (sf.side === 'right') return { x: w - (w * 0.5) * sf.fraction, y: h * sf.fraction };
    }

    return { x: w * 0.5, y: h * 0.5 };
  }

  // 1c. Hexagon (Flowchart Preparation)
  if (node.type === 'flow-preparation') {
    const inset = Math.min(w * 0.16, 26);
    switch (anchorId) {
      case 'top-left':
        return { x: inset + (w - 2 * inset) * 0.25, y: 0 };
      case 'top':
        return { x: w * 0.5, y: 0 };
      case 'top-right':
        return { x: inset + (w - 2 * inset) * 0.75, y: 0 };
      case 'right-top':
        return { x: w - inset * 0.5, y: h * 0.25 };
      case 'right':
        return { x: w, y: h * 0.5 };
      case 'right-bottom':
        return { x: w - inset * 0.5, y: h * 0.75 };
      case 'bottom-right':
        return { x: inset + (w - 2 * inset) * 0.75, y: h };
      case 'bottom':
        return { x: w * 0.5, y: h };
      case 'bottom-left':
        return { x: inset + (w - 2 * inset) * 0.25, y: h };
      case 'left-bottom':
        return { x: inset * 0.5, y: h * 0.75 };
      case 'left':
        return { x: 0, y: h * 0.5 };
      case 'left-top':
        return { x: inset * 0.5, y: h * 0.25 };
    }

    const sf = getAnchorSideAndFraction(anchorId);
    if (sf) {
      if (sf.side === 'top') return { x: inset + (w - 2 * inset) * sf.fraction, y: 0 };
      if (sf.side === 'bottom') return { x: inset + (w - 2 * inset) * sf.fraction, y: h };
      if (sf.side === 'left') {
        const factor = sf.fraction <= 0.5 ? sf.fraction * 2 : (1 - sf.fraction) * 2;
        return { x: inset * factor, y: h * sf.fraction };
      }
      if (sf.side === 'right') {
        const factor = sf.fraction <= 0.5 ? sf.fraction * 2 : (1 - sf.fraction) * 2;
        return { x: w - inset * factor, y: h * sf.fraction };
      }
    }

    return { x: w * 0.5, y: h * 0.5 };
  }

  // 2. True Diamond / Rhombus
  // Used by BPMN Gateway, Flowchart Decision, ERD Relationship
  const isDiamond =
    node.type === 'bpmn-gateway' ||
    node.type === 'flow-decision' ||
    node.type === 'erd-relation';

  if (isDiamond) {
    const cx = w * 0.5;
    const cy = h * 0.5;

    switch (anchorId) {
      case 'top':
        return { x: cx, y: 0 };
      case 'top-right':
        return { x: w * 0.675, y: h * 0.175 };
      case 'right-top':
        return { x: w * 0.85, y: h * 0.35 };
      case 'right':
        return { x: w, y: cy };
      case 'right-bottom':
        return { x: w * 0.85, y: h * 0.65 };
      case 'bottom-right':
        return { x: w * 0.675, y: h * 0.825 };
      case 'bottom':
        return { x: cx, y: h };
      case 'bottom-left':
        return { x: w * 0.325, y: h * 0.825 };
      case 'left-bottom':
        return { x: w * 0.15, y: h * 0.65 };
      case 'left':
        return { x: 0, y: cy };
      case 'left-top':
        return { x: w * 0.15, y: h * 0.35 };
      case 'top-left':
        return { x: w * 0.325, y: h * 0.175 };
    }

    const sf = getAnchorSideAndFraction(anchorId);
    if (sf) {
      if (sf.side === 'top') {
        return {
          x: w * sf.fraction,
          y: sf.fraction <= 0.5 ? h * (0.5 - sf.fraction) : h * (sf.fraction - 0.5),
        };
      }
      if (sf.side === 'bottom') {
        return {
          x: w * sf.fraction,
          y: sf.fraction <= 0.5 ? h * (0.5 + sf.fraction) : h * (1.5 - sf.fraction),
        };
      }
      if (sf.side === 'left') {
        return {
          x: sf.fraction <= 0.5 ? w * (0.5 - sf.fraction) : w * (sf.fraction - 0.5),
          y: h * sf.fraction,
        };
      }
      if (sf.side === 'right') {
        return {
          x: sf.fraction <= 0.5 ? w * (0.5 + sf.fraction) : w * (1.5 - sf.fraction),
          y: h * sf.fraction,
        };
      }
    }

    return { x: cx, y: cy };
  }

  // 3. Parallelogram (Flowchart Data I/O)
  const isParallelogram = node.type === 'flow-data';
  if (isParallelogram) {
    const skew = Math.min(w * 0.18, 28);
    const topW = w - skew;
    const botW = w - skew;

    switch (anchorId) {
      case 'top-left':
        return { x: skew + topW * 0.25, y: 0 };
      case 'top':
        return { x: skew + topW * 0.5, y: 0 };
      case 'top-right':
        return { x: skew + topW * 0.75, y: 0 };
      case 'right-top':
        return { x: w - skew * 0.75, y: h * 0.25 };
      case 'right':
        return { x: w - skew * 0.5, y: h * 0.5 };
      case 'right-bottom':
        return { x: w - skew * 0.25, y: h * 0.75 };
      case 'bottom-right':
        return { x: botW * 0.75, y: h };
      case 'bottom':
        return { x: botW * 0.5, y: h };
      case 'bottom-left':
        return { x: botW * 0.25, y: h };
      case 'left-bottom':
        return { x: skew * 0.25, y: h * 0.75 };
      case 'left':
        return { x: skew * 0.5, y: h * 0.5 };
      case 'left-top':
        return { x: skew * 0.75, y: h * 0.25 };
    }

    const sf = getAnchorSideAndFraction(anchorId);
    if (sf) {
      if (sf.side === 'top') return { x: skew + topW * sf.fraction, y: 0 };
      if (sf.side === 'bottom') return { x: botW * sf.fraction, y: h };
      if (sf.side === 'left') return { x: skew * (1 - sf.fraction), y: h * sf.fraction };
      if (sf.side === 'right') return { x: w - skew * (1 - sf.fraction), y: h * sf.fraction };
    }

    return { x: w * 0.5, y: h * 0.5 };
  }

  // 4. Stadium / Capsule (Flowchart Terminator or fully rounded mindmap node)
  const isCapsule = node.type === 'flow-terminator';
  if (isCapsule && w > h) {
    const r = h * 0.5;
    const curveOffset = r * 0.293; // r * (1 - 1/sqrt(2))

    switch (anchorId) {
      case 'top-left':
        return { x: Math.max(r, w * 0.25), y: 0 };
      case 'top':
        return { x: w * 0.5, y: 0 };
      case 'top-right':
        return { x: Math.min(w - r, w * 0.75), y: 0 };
      case 'right-top':
        return { x: w - curveOffset, y: curveOffset };
      case 'right':
        return { x: w, y: h * 0.5 };
      case 'right-bottom':
        return { x: w - curveOffset, y: h - curveOffset };
      case 'bottom-right':
        return { x: Math.min(w - r, w * 0.75), y: h };
      case 'bottom':
        return { x: w * 0.5, y: h };
      case 'bottom-left':
        return { x: Math.max(r, w * 0.25), y: h };
      case 'left-bottom':
        return { x: curveOffset, y: h - curveOffset };
      case 'left':
        return { x: 0, y: h * 0.5 };
      case 'left-top':
        return { x: curveOffset, y: curveOffset };
    }

    const sf = getAnchorSideAndFraction(anchorId);
    if (sf) {
      if (sf.side === 'top') return { x: Math.max(r, Math.min(w - r, w * sf.fraction)), y: 0 };
      if (sf.side === 'bottom') return { x: Math.max(r, Math.min(w - r, w * sf.fraction)), y: h };
      if (sf.side === 'left') {
        const dy = (h * sf.fraction - r) / (r || 1);
        const dx = Math.sqrt(Math.max(0, 1 - dy * dy));
        return { x: r - r * dx, y: h * sf.fraction };
      }
      if (sf.side === 'right') {
        const dy = (h * sf.fraction - r) / (r || 1);
        const dx = Math.sqrt(Math.max(0, 1 - dy * dy));
        return { x: (w - r) + r * dx, y: h * sf.fraction };
      }
    }

    return { x: w * 0.5, y: h * 0.5 };
  }

  // 5. Standard Rectangle Box (ERD Entity, BPMN Task, UML Class, Flow Process, Sticky Note, etc.)
  switch (anchorId) {
    // Top side
    case 'top-left':
      return { x: w * 0.25, y: 0 };
    case 'top':
      return { x: w * 0.5, y: 0 };
    case 'top-right':
      return { x: w * 0.75, y: 0 };

    // Right side
    case 'right-top':
      return { x: w, y: h * 0.25 };
    case 'right':
      return { x: w, y: h * 0.5 };
    case 'right-bottom':
      return { x: w, y: h * 0.75 };

    // Bottom side
    case 'bottom-right':
      return { x: w * 0.75, y: h };
    case 'bottom':
      return { x: w * 0.5, y: h };
    case 'bottom-left':
      return { x: w * 0.25, y: h };

    // Left side
    case 'left-bottom':
      return { x: 0, y: h * 0.75 };
    case 'left':
      return { x: 0, y: h * 0.5 };
    case 'left-top':
      return { x: 0, y: h * 0.25 };
  }

  // Doubled or custom fraction anchor for rectangle
  const sf = getAnchorSideAndFraction(anchorId);
  if (sf) {
    switch (sf.side) {
      case 'top':
        return { x: w * sf.fraction, y: 0 };
      case 'right':
        return { x: w, y: h * sf.fraction };
      case 'bottom':
        return { x: w * sf.fraction, y: h };
      case 'left':
        return { x: 0, y: h * sf.fraction };
    }
  }

  return { x: w * 0.5, y: h * 0.5 };
}

/**
 * Returns exact canvas coordinates for a given anchor point on a node.
 */
export function getNodeAnchorCoords(
  node: DiagramNode,
  anchor?: string,
  towards?: { x: number; y: number } | DiagramNode
): { x: number; y: number } {
  const rel = getNodeAnchorRelativeCoords(node, anchor, towards);
  return {
    x: node.x + rel.x,
    y: node.y + rel.y,
  };
}

/**
 * Given a point in canvas space (e.g. mouse release position), find the closest
 * connection anchor on the target node.
 */
export function getClosestAnchor(
  node: DiagramNode,
  px: number,
  py: number,
  preferY?: number
): NodeAnchor {
  if (isSequenceVerticalNode(node)) {
    const usePreferY = preferY !== undefined && Math.abs(py - preferY) <= 16;
    const targetCanvasY = usePreferY ? preferY! : py;
    const rawRelY = targetCanvasY - node.y;
    const snappedRelY = usePreferY ? rawRelY : Math.round(rawRelY / 10) * 10;
    const clampedY = clampSequenceYOffset(node, snappedRelY);
    return `seq:${Math.round(clampedY)}`;
  }

  const defs = getNodeAnchorDefinitions(node);
  let closest: NodeAnchor = defs[0]?.id || 'top';
  let minDistance = Infinity;

  for (const def of defs) {
    const coords = getNodeAnchorCoords(node, def.id);
    const dist = Math.hypot(coords.x - px, coords.y - py);
    if (dist < minDistance) {
      minDistance = dist;
      closest = def.id;
    }
  }

  return closest;
}

/**
 * Checks if an anchor exits/enters horizontally (left/right) or vertically (top/bottom)
 */
export function isAnchorHorizontal(anchor?: string): boolean {
  if (!anchor) return true;
  if (anchor.startsWith('seq')) return true;
  return anchor.startsWith('right') || anchor.startsWith('left');
}

/**
 * Friendly label for an anchor ID
 */
export function getAnchorLabel(anchor?: string): string {
  const parsed = parseSequenceAnchor(anchor);
  if (parsed) {
    return `Timeline y+${Math.round(parsed.yOffset)}px`;
  }
  const match = ALL_ANCHOR_DEFINITIONS.find(a => a.id === anchor);
  return match ? match.label : (anchor || 'Center');
}

