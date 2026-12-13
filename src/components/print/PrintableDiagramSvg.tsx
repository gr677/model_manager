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
import {
  diffDaysIso,
  formatShortDate,
  formatUtcMsToIso,
  parseIsoToUtcMs,
  todayIso,
} from '../../utils/mondayGanttBuilder';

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

  if (page.diagramType === 'gantt-monday') {
    const groups = nodes
      .filter(n => n.type === 'gantt-group')
      .sort((a, b) => Number(a.data?.order ?? 0) - Number(b.data?.order ?? 0));
    const tasks = nodes.filter(n => n.type === 'gantt-task' || n.type === 'gantt-milestone');

    const rows: Array<{ kind: 'group' | 'task'; node: DiagramNode; color: string; dotColor: string }> = [];
    groups.forEach(g => {
      const gColor = g.data?.color || g.style?.stroke || '#4088fc';
      const dColor = g.data?.dotColor || gColor;
      rows.push({ kind: 'group', node: g, color: gColor, dotColor: dColor });
      if (!g.collapsed) {
        tasks
          .filter(t => t.parentId === g.id)
          .sort((a, b) => Number(a.data?.order ?? 0) - Number(b.data?.order ?? 0))
          .forEach(t => rows.push({ kind: 'task', node: t, color: gColor, dotColor: dColor }));
      }
    });
    tasks
      .filter(t => !t.parentId || !groups.some(g => g.id === t.parentId))
      .forEach(t => rows.push({ kind: 'task', node: t, color: t.style?.fill || '#4088fc', dotColor: '#4088fc' }));

    const today = todayIso();
    const minMs = tasks.length > 0 ? Math.min(...tasks.map(t => parseIsoToUtcMs(t.data?.startDate, today))) : parseIsoToUtcMs(today);
    const maxMs = tasks.length > 0 ? Math.max(...tasks.map(t => parseIsoToUtcMs(t.data?.endDate, t.data?.startDate || today))) : minMs + 28 * 86400000;
    const startIso = formatUtcMsToIso(minMs - 2 * 86400000);
    const totalDays = Math.max(21, diffDaysIso(startIso, formatUtcMsToIso(maxMs)) + 5);

    const leftColW = 260;
    const timelineW = 740;
    const svgW = leftColW + timelineW;
    const headerH = 44;
    const rowH = 36;
    const svgH = Math.max(240, headerH + rows.length * rowH + 16);
    const pxPerDay = timelineW / totalDays;

    const geom = new Map<string, { leftX: number; rightX: number; centerY: number; isMilestone: boolean }>();
    rows.forEach((r, idx) => {
      if (r.kind !== 'task') return;
      const s = r.node.data?.startDate || today;
      const isM = Boolean(r.node.data?.isMilestone || r.node.type === 'gantt-milestone');
      const e = isM ? s : r.node.data?.endDate || s;
      const offset = diffDaysIso(startIso, s);
      const dur = isM ? 1 : Math.max(1, diffDaysIso(s, e) + 1);
      const cy = headerH + idx * rowH + rowH / 2;
      if (isM) {
        const cx = leftColW + (offset + 0.5) * pxPerDay;
        geom.set(r.node.id, { leftX: cx - 8, rightX: cx + 8, centerY: cy, isMilestone: true });
      } else {
        const lx = leftColW + offset * pxPerDay + 2;
        const bw = Math.max(14, dur * pxPerDay - 4);
        geom.set(r.node.id, { leftX: lx, rightX: lx + bw, centerY: cy, isMilestone: false });
      }
    });

    const weekCount = Math.ceil(totalDays / 7);

    return (
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className={`w-full h-auto max-h-[700px] select-none ${className}`}
        style={{ backgroundColor: colors.bg, shapeRendering: 'geometricPrecision', ...style }}
      >
        <defs>
          <marker
            id={`mg-print-arrow-${page.id}`}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={colors.edgeStroke} />
          </marker>
        </defs>

        {/* Header */}
        <rect x={0} y={0} width={svgW} height={headerH} fill={colors.headerFill} />
        <line x1={0} y1={headerH} x2={svgW} y2={headerH} stroke={colors.headerBorder} strokeWidth="1" />
        <line x1={leftColW} y1={0} x2={leftColW} y2={svgH} stroke={colors.headerBorder} strokeWidth="1.2" />
        <text x={14} y={27} fontSize="13" fontWeight="700" fontFamily="sans-serif" fill={colors.nodeText}>
          {`${formatShortDate(startIso)} – ${formatShortDate(formatUtcMsToIso(maxMs))}`}
        </text>

        {/* Week Columns */}
        {Array.from({ length: weekCount }).map((_, wIdx) => {
          const x = leftColW + wIdx * 7 * pxPerDay;
          return (
            <g key={`wk-${wIdx}`}>
              <line x1={x} y1={0} x2={x} y2={svgH} stroke={colors.headerBorder} strokeWidth="0.8" />
              <text x={x + 8} y={26} fontSize="10.5" fontWeight="600" fontFamily="sans-serif" fill={colors.nodeSubtext}>
                {`Week ${wIdx + 1}`}
              </text>
            </g>
          );
        })}

        {/* Rows */}
        {rows.map((r, idx) => {
          const y = headerH + idx * rowH;
          const cy = y + rowH / 2;
          if (r.kind === 'group') {
            const kids = tasks.filter(t => t.parentId === r.node.id);
            const gMin = kids.length > 0 ? Math.min(...kids.map(k => parseIsoToUtcMs(k.data?.startDate, today))) : minMs;
            const gMax = kids.length > 0 ? Math.max(...kids.map(k => parseIsoToUtcMs(k.data?.endDate, k.data?.startDate || today))) : gMin + 4 * 86400000;
            const gx = leftColW + diffDaysIso(startIso, formatUtcMsToIso(gMin)) * pxPerDay + 2;
            const gw = Math.max(16, (diffDaysIso(formatUtcMsToIso(gMin), formatUtcMsToIso(gMax)) + 1) * pxPerDay - 4);
            return (
              <g key={`print-row-${r.node.id}`}>
                <line x1={0} y1={y + rowH} x2={svgW} y2={y + rowH} stroke={colors.headerBorder} strokeWidth="0.7" />
                <circle cx={18} cy={cy} r={4.5} fill={r.dotColor} />
                <text x={30} y={cy + 4} fontSize="12" fontWeight="700" fontFamily="sans-serif" fill={colors.nodeText}>
                  {stripWordColorMarkup(r.node.label).slice(0, 28)}
                </text>
                {kids.length > 0 && (
                  <rect x={gx} y={cy - 1.5} width={gw} height={3} rx={1.5} fill={r.color} />
                )}
              </g>
            );
          }

          const g = geom.get(r.node.id);
          const barColor = r.node.style?.fill || r.color;
          return (
            <g key={`print-row-${r.node.id}`}>
              <line x1={0} y1={y + rowH} x2={svgW} y2={y + rowH} stroke={colors.headerBorder} strokeWidth="0.6" />
              <text x={28} y={cy + 4} fontSize="11" fontFamily="sans-serif" fill={colors.nodeText}>
                {stripWordColorMarkup(r.node.label).slice(0, 32)}
              </text>
              {g && g.isMilestone && (
                <rect
                  x={(g.leftX + g.rightX) / 2 - 7}
                  y={cy - 7}
                  width={14}
                  height={14}
                  rx={2}
                  transform={`rotate(45 ${(g.leftX + g.rightX) / 2} ${cy})`}
                  fill={barColor}
                />
              )}
              {g && !g.isMilestone && (
                <rect
                  x={g.leftX}
                  y={cy - 9}
                  width={Math.max(12, g.rightX - g.leftX)}
                  height={18}
                  rx={4}
                  fill={barColor}
                />
              )}
            </g>
          );
        })}

        {/* Dependency Arrows */}
        {edges.map(edge => {
          const s = geom.get(edge.sourceNodeId);
          const t = geom.get(edge.targetNodeId);
          if (!s || !t) return null;
          const sx = s.rightX;
          const sy = s.centerY;
          const tx = t.leftX;
          const ty = t.centerY;
          let dPath = '';
          if (tx - sx >= 18) {
            const mx = sx + Math.min(14, (tx - sx) / 2);
            dPath = `M ${sx} ${sy} L ${mx} ${sy} L ${mx} ${ty} L ${tx} ${ty}`;
          } else {
            const my = sy + (ty - sy) / 2;
            dPath = `M ${sx} ${sy} L ${sx + 10} ${sy} L ${sx + 10} ${my} L ${tx - 10} ${my} L ${tx - 10} ${ty} L ${tx} ${ty}`;
          }
          return (
            <path
              key={`print-edge-${edge.id}`}
              d={dPath}
              fill="none"
              stroke={colors.edgeStroke}
              strokeWidth="1.2"
              markerEnd={`url(#mg-print-arrow-${page.id})`}
            />
          );
        })}
      </svg>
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
