/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { DiagramEdge, DiagramNode, DiagramPage } from '../../types/diagram';
import { getNodeAnchorCoords } from '../../utils/diagramAnchors';
import {
  buildOrthogonalVertices,
  getPathMidpointLabelPos,
  Point,
  verticesToSvgPath,
} from '../../utils/edgeRouting';
import { calculatePageBoundingBox } from '../../utils/workspacePrintData';
import { stripWordColorMarkup } from '../../utils/coloredText';
import { renderStickyNoteContent } from '../../utils/stickyTableParser';
import { resolveStickyFont } from '../../utils/stickyNoteFonts';

interface PrintableDiagramSvgProps {
  page: DiagramPage;
  colorTheme?: 'light' | 'theme';
  className?: string;
  style?: React.CSSProperties;
}

export const PrintableDiagramSvg: React.FC<PrintableDiagramSvgProps> = ({
  page,
  colorTheme = 'light',
  className = '',
  style = {},
}) => {
  const isLight = colorTheme === 'light';
  const nodes = page.nodes || [];
  const edges = page.edges || [];

  const bbox = React.useMemo(() => calculatePageBoundingBox(page, 48), [page]);
  const nodeMap = React.useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);

  // Color palette for high-contrast crisp printing
  const colors = {
    bg: isLight ? '#ffffff' : '#0f172a',
    gridDot: isLight ? 'rgba(100, 116, 139, 0.22)' : 'rgba(148, 163, 184, 0.15)',
    edgeStroke: isLight ? '#334155' : '#94a3b8',
    edgeLabelBg: isLight ? '#f8fafc' : '#1e293b',
    edgeLabelBorder: isLight ? '#cbd5e1' : '#475569',
    edgeLabelText: isLight ? '#0f172a' : '#f1f5f9',
    nodeBorder: isLight ? '#475569' : '#334155',
    nodeFill: isLight ? '#ffffff' : '#1e293b',
    nodeText: isLight ? '#0f172a' : '#f8fafc',
    nodeSubtext: isLight ? '#475569' : '#94a3b8',
    headerFill: isLight ? '#f1f5f9' : '#0f172a',
    headerBorder: isLight ? '#cbd5e1' : '#334155',
    headerText: isLight ? '#0f172a' : '#38bdf8',
  };

  if (nodes.length === 0) {
    return (
      <div
        className={`w-full aspect-16/10 flex flex-col items-center justify-center p-8 border rounded-xl ${
          isLight ? 'bg-slate-50 border-slate-200 text-slate-500' : 'bg-slate-900 border-slate-800 text-slate-400'
        } ${className}`}
        style={style}
      >
        <p className="text-sm font-medium">No diagram elements on this page</p>
        <span className="text-xs opacity-70 mt-1">Add nodes or select a different diagram page</span>
      </div>
    );
  }

  return (
    <svg
      viewBox={`${bbox.minX} ${bbox.minY} ${bbox.width} ${bbox.height}`}
      className={`w-full h-auto max-h-[700px] select-none ${className}`}
      style={{
        backgroundColor: colors.bg,
        shapeRendering: 'geometricPrecision',
        textRendering: 'geometricPrecision',
        ...style,
      }}
    >
      <defs>
        {/* Subtle dot grid for technical paper feel */}
        <pattern id={`print-grid-${page.id}`} width="32" height="32" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill={colors.gridDot} />
        </pattern>

        {/* Standard Arrow Marker */}
        <marker
          id={`arrow-${page.id}`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerUnits="userSpaceOnUse"
          markerWidth="10"
          markerHeight="10"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={colors.edgeStroke} />
        </marker>

        {/* Open Arrow Marker */}
        <marker
          id={`open-arrow-${page.id}`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerUnits="userSpaceOnUse"
          markerWidth="10"
          markerHeight="10"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 8 5 L 0 8.5" fill="none" stroke={colors.edgeStroke} strokeWidth="1.6" />
        </marker>

        {/* Diamond Marker */}
        <marker
          id={`diamond-${page.id}`}
          viewBox="0 0 12 12"
          refX="6"
          refY="6"
          markerUnits="userSpaceOnUse"
          markerWidth="12"
          markerHeight="12"
          orient="auto"
        >
          <polygon points="6,1 11,6 6,11 1,6" fill={colors.bg} stroke={colors.edgeStroke} strokeWidth="1.5" />
        </marker>
      </defs>

      {/* Grid Canvas Background */}
      <rect
        x={bbox.minX}
        y={bbox.minY}
        width={bbox.width}
        height={bbox.height}
        fill={`url(#print-grid-${page.id})`}
      />

      {/* RENDER EDGES */}
      <g className="edges-layer">
        {edges.map(edge => {
          const source = nodeMap.get(edge.sourceNodeId);
          const target = nodeMap.get(edge.targetNodeId);
          if (!source || !target) return null;

          const start = getNodeAnchorCoords(source, edge.sourceAnchor, target);
          const end = getNodeAnchorCoords(target, edge.targetAnchor, source);

          let points: Point[] = [];
          if (edge.type === 'straight') {
            points = [start, ...(edge.waypoints || []), end];
          } else {
            points = buildOrthogonalVertices(
              start,
              end,
              edge.sourceAnchor,
              edge.targetAnchor,
              edge.midOffset,
              edge.waypoints
            );
          }

          const pathD = verticesToSvgPath(points);
          const midPos = getPathMidpointLabelPos(points);
          const strokeColor = edge.color || colors.edgeStroke;
          const strokeWidth = edge.strokeWidth || 1.8;

          return (
            <g key={edge.id} className="edge-group">
              <path
                d={pathD}
                fill="none"
                stroke={strokeColor}
                strokeWidth={strokeWidth}
                strokeDasharray={
                  edge.lineStyle === 'dashed'
                    ? '6,4'
                    : edge.lineStyle === 'dotted'
                    ? '2,3'
                    : undefined
                }
                markerEnd={
                  edge.markerEnd === 'arrow'
                    ? `url(#arrow-${page.id})`
                    : edge.markerEnd === 'open-arrow'
                    ? `url(#open-arrow-${page.id})`
                    : edge.markerEnd === 'diamond'
                    ? `url(#diamond-${page.id})`
                    : undefined
                }
                markerStart={
                  edge.markerStart === 'arrow'
                    ? `url(#arrow-${page.id})`
                    : edge.markerStart === 'diamond'
                    ? `url(#diamond-${page.id})`
                    : undefined
                }
              />
              {edge.label && edge.label.trim() && (
                <g transform={`translate(${midPos.x}, ${midPos.y})`}>
                  <rect
                    x={-((edge.label.length * 6.5) / 2 + 6)}
                    y={-10}
                    width={edge.label.length * 6.5 + 12}
                    height={18}
                    rx={4}
                    fill={colors.edgeLabelBg}
                    stroke={colors.edgeLabelBorder}
                    strokeWidth={1}
                  />
                  <text
                    x={0}
                    y={3}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontFamily="sans-serif"
                    fontWeight="600"
                    fill={colors.edgeLabelText}
                  >
                    {edge.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </g>

      {/* RENDER NODES */}
      <g className="nodes-layer">
        {nodes.map(node => (
          <PrintableNodeElement key={node.id} node={node} isLight={isLight} colors={colors} />
        ))}
      </g>
    </svg>
  );
};

interface PrintableNodeElementProps {
  node: DiagramNode;
  isLight: boolean;
  colors: Record<string, string>;
}

const PrintableNodeElement: React.FC<PrintableNodeElementProps> = ({ node, isLight, colors }) => {
  const { x, y, width: w, height: h, type, label, style = {}, data = {} } = node;

  const strokeColor = style.stroke || (isLight ? '#334155' : '#475569');
  const strokeWidth = style.strokeWidth || 1.8;
  const fillColor = style.fill || colors.nodeFill;
  const textColor = style.textColor || colors.nodeText;
  const cleanLabel = stripWordColorMarkup(label || 'Node');

  // 1. Sticky Note
  if (type === 'sticky-note') {
    const noteColor = (node.data?.color || 'yellow') as 'yellow' | 'pink' | 'green' | 'blue' | 'purple';
    const notePalette: Record<string, { bg: string; border: string; text: string }> = {
      yellow: { bg: '#fef08a', border: '#eab308', text: '#713f12' },
      pink: { bg: '#fbcfe8', border: '#ec4899', text: '#831843' },
      green: { bg: '#bbf7d0', border: '#22c55e', text: '#14532d' },
      blue: { bg: '#bae6fd', border: '#0ea5e9', text: '#0c4a6e' },
      purple: { bg: '#e9d5ff', border: '#a855f7', text: '#581c87' },
    };
    const np = notePalette[noteColor] || notePalette.yellow;
    const bodyText =
      node.documentation?.description ||
      node.data?.notes ||
      node.data?.description ||
      '';
    const cleanBody = stripWordColorMarkup(bodyText);

    return (
      <g transform={`translate(${x}, ${y})`}>
        {/* Note shadow & card with folded dog-ear corner */}
        <polygon
          points={`0,0 ${w - 16},0 ${w},16 ${w},${h} 0,${h}`}
          fill={np.bg}
          stroke={np.border}
          strokeWidth="1.5"
        />
        <polygon
          points={`${w - 16},0 ${w - 16},16 ${w},16`}
          fill="rgba(0,0,0,0.12)"
          stroke={np.border}
          strokeWidth="1"
        />
        <text
          x={12}
          y={20}
          fontSize="11"
          fontWeight="bold"
          fontFamily="sans-serif"
          fill={np.text}
        >
          {cleanLabel.slice(0, 30)}
        </text>
        {bodyText && (
          <foreignObject x={10} y={28} width={w - 20} height={h - 35}>
            <div
              style={{
                fontSize: '10px',
                lineHeight: 1.35,
                color: np.text,
                fontFamily: resolveStickyFont(node.style, node.data).cssFamily,
                overflow: 'hidden',
                maxHeight: `${h - 38}px`,
                wordBreak: 'break-word',
              }}
            >
              {renderStickyNoteContent(bodyText, {
                fontConfig: resolveStickyFont(node.style, node.data),
                strokeColor: np.border,
                textColor: np.text,
                variant: 'sticky',
              })}
            </div>
          </foreignObject>
        )}
      </g>
    );
  }

  // 2. ERD Entity / Relational Table
  if (type === 'erd-entity' || type === 'table') {
    const fields: Array<{ name: string; type?: string; isPk?: boolean; isFk?: boolean }> =
      data.fields || [];
    const headerH = 28;

    return (
      <g transform={`translate(${x}, ${y})`}>
        {/* Table outline */}
        <rect
          x={0}
          y={0}
          width={w}
          height={h}
          rx={6}
          fill={isLight ? '#ffffff' : '#1e293b'}
          stroke={isLight ? '#0284c7' : '#38bdf8'}
          strokeWidth="1.8"
        />
        {/* Header bar */}
        <rect
          x={0}
          y={0}
          width={w}
          height={headerH}
          rx={6}
          fill={isLight ? '#e0f2fe' : '#0369a1'}
        />
        <rect
          x={0}
          y={headerH - 4}
          width={w}
          height={4}
          fill={isLight ? '#e0f2fe' : '#0369a1'}
        />
        <line
          x1={0}
          y1={headerH}
          x2={w}
          y2={headerH}
          stroke={isLight ? '#0284c7' : '#38bdf8'}
          strokeWidth="1.5"
        />
        <text
          x={w / 2}
          y={18}
          textAnchor="middle"
          fontSize="11"
          fontWeight="bold"
          fontFamily="monospace"
          fill={isLight ? '#0369a1' : '#ffffff'}
        >
          {cleanLabel}
        </text>

        {/* Table fields */}
        {fields.slice(0, 7).map((f, i) => {
          const rowY = headerH + 16 + i * 18;
          return (
            <g key={i}>
              {f.isPk && (
                <text
                  x={10}
                  y={rowY}
                  fontSize="8.5"
                  fontWeight="bold"
                  fontFamily="monospace"
                  fill="#f59e0b"
                >
                  PK
                </text>
              )}
              {f.isFk && !f.isPk && (
                <text
                  x={10}
                  y={rowY}
                  fontSize="8.5"
                  fontWeight="bold"
                  fontFamily="monospace"
                  fill="#0ea5e9"
                >
                  FK
                </text>
              )}
              <text
                x={f.isPk || f.isFk ? 28 : 12}
                y={rowY}
                fontSize="9.5"
                fontFamily="monospace"
                fontWeight={f.isPk ? 'bold' : 'normal'}
                fill={isLight ? '#0f172a' : '#f8fafc'}
              >
                {f.name}
              </text>
              {f.type && (
                <text
                  x={w - 10}
                  y={rowY}
                  textAnchor="end"
                  fontSize="8.5"
                  fontFamily="monospace"
                  fill={isLight ? '#64748b' : '#94a3b8'}
                >
                  {f.type}
                </text>
              )}
            </g>
          );
        })}
      </g>
    );
  }

  // 3. Diamond (BPMN Gateway, Flowchart Decision, ERD Relation)
  if (type === 'flow-decision' || type === 'bpmn-gateway' || type === 'erd-relation') {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <polygon
          points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`}
          fill={fillColor}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
        />
        <text
          x={w / 2}
          y={h / 2 + 4}
          textAnchor="middle"
          fontSize="10"
          fontWeight="bold"
          fontFamily="sans-serif"
          fill={textColor}
        >
          {cleanLabel.slice(0, 24)}
        </text>
      </g>
    );
  }

  // 4. Circle / Ellipse (BPMN Event, Flowchart Terminator, UML Use Case)
  if (
    type === 'bpmn-event' ||
    type === 'flow-connector' ||
    type === 'uml-usecase' ||
    type === 'mindmap-oval'
  ) {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <ellipse
          cx={w / 2}
          cy={h / 2}
          rx={w / 2 - 2}
          ry={h / 2 - 2}
          fill={fillColor}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
        />
        <text
          x={w / 2}
          y={h / 2 + 4}
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="bold"
          fontFamily="sans-serif"
          fill={textColor}
        >
          {cleanLabel.slice(0, 26)}
        </text>
      </g>
    );
  }

  // 5. Cylinder / Database
  if (type === 'cylinder' || type === 'database' || type === 'c4-database') {
    const rx = w / 2 - 2;
    const ry = Math.min(h * 0.16, 16);
    return (
      <g transform={`translate(${x}, ${y})`}>
        <path
          d={`M 2 ${ry} L 2 ${h - ry} A ${rx} ${ry} 0 0 0 ${w - 2} ${h - ry} L ${w - 2} ${ry} A ${rx} ${ry} 0 0 0 2 ${ry} Z`}
          fill={fillColor}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
        />
        <ellipse
          cx={w / 2}
          cy={ry}
          rx={rx}
          ry={ry}
          fill={isLight ? '#f1f5f9' : '#334155'}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
        />
        <text
          x={w / 2}
          y={h / 2 + ry / 2 + 3}
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="bold"
          fontFamily="sans-serif"
          fill={textColor}
        >
          {cleanLabel.slice(0, 24)}
        </text>
      </g>
    );
  }

  // 6. UML Sequence Lifeline / Actor
  if (type === 'uml-sequence-actor' || type === 'sequence-actor') {
    const headH = Math.min(46, h * 0.22);
    const midX = w / 2;
    const actBars: Array<{ id: string; startY: number; endY: number }> =
      data.activationBars || [];

    return (
      <g transform={`translate(${x}, ${y})`}>
        {/* Lifeline vertical dashed center wire */}
        <line
          x1={midX}
          y1={headH}
          x2={midX}
          y2={h}
          stroke={isLight ? '#64748b' : '#94a3b8'}
          strokeWidth="1.8"
          strokeDasharray="5,4"
        />

        {/* Actor head box */}
        <rect
          x={4}
          y={2}
          width={w - 8}
          height={headH}
          rx={4}
          fill={isLight ? '#e0f2fe' : '#0369a1'}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
        />
        <text
          x={midX}
          y={headH / 2 + 5}
          textAnchor="middle"
          fontSize="10"
          fontWeight="bold"
          fontFamily="sans-serif"
          fill={isLight ? '#0369a1' : '#ffffff'}
        >
          {cleanLabel.slice(0, 18)}
        </text>

        {/* Activation bars along lifeline */}
        {actBars.map((bar, i) => {
          const barW = 14;
          const barH = Math.max(bar.endY - bar.startY, 16);
          return (
            <rect
              key={bar.id || i}
              x={midX - barW / 2}
              y={bar.startY}
              width={barW}
              height={barH}
              rx={2}
              fill={isLight ? '#93c5fd' : '#2563eb'}
              stroke={isLight ? '#1d4ed8' : '#60a5fa'}
              strokeWidth="1.2"
            />
          );
        })}
      </g>
    );
  }

  // 7. General Purpose / C4 / Flowchart Process Node (Clean Rounded Box)
  const isC4 = type.startsWith('c4-');
  const rx = style.rounded ?? 6;
  const desc = node.documentation?.description || node.data?.description || '';

  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* Node box */}
      <rect
        x={0}
        y={0}
        width={w}
        height={h}
        rx={rx}
        fill={fillColor}
        stroke={strokeColor}
        strokeWidth={strokeWidth}
      />

      {/* C4 technology tag / type badge */}
      {isC4 && (
        <text
          x={w / 2}
          y={16}
          textAnchor="middle"
          fontSize="8"
          fontFamily="sans-serif"
          fontWeight="bold"
          letterSpacing="0.05em"
          fill={isLight ? '#0284c7' : '#38bdf8'}
        >
          [{type.toUpperCase().replace('C4-', '')}]
        </text>
      )}

      {/* Primary Label */}
      <text
        x={w / 2}
        y={desc ? (isC4 ? 30 : h * 0.4) : (isC4 ? 36 : h / 2 + 4)}
        textAnchor="middle"
        fontSize="11"
        fontWeight="bold"
        fontFamily="sans-serif"
        fill={textColor}
      >
        {cleanLabel.slice(0, 28)}
      </text>

      {/* Secondary Description or Subtitle */}
      {desc && (
        <foreignObject x={8} y={isC4 ? 36 : h * 0.44} width={w - 16} height={h * 0.5}>
          <div
            style={{
              fontSize: '8.5px',
              lineHeight: 1.25,
              color: colors.nodeSubtext,
              fontFamily: 'sans-serif',
              textAlign: 'center',
              overflow: 'hidden',
              maxHeight: `${h * 0.5}px`,
              wordBreak: 'break-word',
            }}
          >
            {stripWordColorMarkup(desc).slice(0, 90)}
          </div>
        </foreignObject>
      )}
    </g>
  );
};
