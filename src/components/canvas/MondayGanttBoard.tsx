/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  ChevronDown,
  Plus,
  Trash2,
  Diamond,
  Calendar,
  Flag,
  Search,
  Maximize2,
  Link2,
  Unlink,
  Zap,
  Flame,
  History,
  Palette,
  Edit3,
  Layers,
  Check,
  X,
  User,
  SlidersHorizontal,
  ArrowRight,
  FolderTree,
} from 'lucide-react';
import {
  AppTheme,
  DiagramEdge,
  DiagramNode,
  DiagramPage,
  UserRole,
  getNodeChildDiagrams,
} from '../../types/diagram';
import { THEMES } from '../../utils/themeConfig';
import {
  MONDAY_GANTT_PALETTE,
  MONDAY_STATUS_META,
  MondayTaskStatus,
  addDaysIso,
  cascadeMondayDependentTasks,
  computeMondayCriticalPath,
  diffDaysIso,
  formatShortDate,
  formatUtcMsToIso,
  normalizeMondayStatus,
  parseIsoToUtcMs,
  syncMondayGanttNodeCoords,
  todayIso,
} from '../../utils/mondayGanttBuilder';

type TimelineScale = 'day' | 'week' | 'month' | 'quarter';
type ColorByMode = 'group' | 'status';

interface MondayGanttBoardProps {
  page: DiagramPage;
  userRole: UserRole;
  theme: AppTheme;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onUpdatePageNodesAndEdges: (nodes: DiagramNode[], edges: DiagramEdge[]) => void;
  onInspectNode?: (nodeId: string) => void;
  onOpenChildDiagramModal?: (node: DiagramNode) => void;
  onNavigateChildDiagram?: (filename: string) => void;
}

interface FlattenedRow {
  kind: 'group' | 'task';
  id: string;
  node: DiagramNode;
  groupNode?: DiagramNode;
  groupColor: string;
  dotColor: string;
  rowIndex: number;
}

const MS_PER_DAY = 86_400_000;
const ROW_HEIGHT = 44;
const HEADER_HEIGHT = 56;

const PX_PER_DAY_BY_SCALE: Record<TimelineScale, number> = {
  day: 46,
  week: 28,
  month: 12,
  quarter: 5,
};

function buildSteppedGanttPath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  isTargetMilestone: boolean
): { path: string; arrowX: number; arrowY: number; arrowAngle: number } {
  const r = 6;
  const dy = ty - sy;
  const absDy = Math.abs(dy);
  const dirY = dy >= 0 ? 1 : -1;

  // Special clean top-entry into a milestone diamond when target aligns directly below source end
  if (isTargetMilestone && tx >= sx - 6 && tx <= sx + 32 && dy > 20) {
    const targetTopX = tx + 9; // diamond center X when tx is left-edge of 18px diamond
    const targetTopY = ty - 11;
    const cornerX = targetTopX;
    if (Math.abs(cornerX - sx) < 4) {
      return {
        path: `M ${sx} ${sy} L ${targetTopX} ${targetTopY}`,
        arrowX: targetTopX,
        arrowY: targetTopY,
        arrowAngle: 90,
      };
    }
    const rUse = Math.min(r, Math.abs(cornerX - sx) / 2, (targetTopY - sy) / 2);
    const dirX = cornerX >= sx ? 1 : -1;
    const path = [
      `M ${sx} ${sy}`,
      `L ${cornerX - dirX * rUse} ${sy}`,
      `Q ${cornerX} ${sy} ${cornerX} ${sy + rUse}`,
      `L ${cornerX} ${targetTopY}`,
    ].join(' ');
    return { path, arrowX: targetTopX, arrowY: targetTopY, arrowAngle: 90 };
  }

  // Case A: Sufficient horizontal clearance -> smooth stepped Z-jog
  if (tx - sx >= 24) {
    const midX = sx + Math.min(20, (tx - sx) / 2);
    if (absDy < 2) {
      return {
        path: `M ${sx} ${sy} L ${tx} ${ty}`,
        arrowX: tx,
        arrowY: ty,
        arrowAngle: 0,
      };
    }
    const rUse = Math.min(r, absDy / 2, (midX - sx) / 2, (tx - midX) / 2);
    const path = [
      `M ${sx} ${sy}`,
      `L ${midX - rUse} ${sy}`,
      `Q ${midX} ${sy} ${midX} ${sy + dirY * rUse}`,
      `L ${midX} ${ty - dirY * rUse}`,
      `Q ${midX} ${ty} ${midX + rUse} ${ty}`,
      `L ${tx} ${ty}`,
    ].join(' ');
    return { path, arrowX: tx, arrowY: ty, arrowAngle: 0 };
  }

  // Case B: Monday.com signature S-jog when target starts right after or overlaps source end
  const exitOffset = 14;
  const entryOffset = 14;
  const x1 = sx + exitOffset;
  const x2 = tx - entryOffset;
  const midY = absDy >= 16 ? sy + dy / 2 : sy + (dy >= 0 ? 22 : -22);
  const firstDirY = midY >= sy ? 1 : -1;
  const secondDirY = ty >= midY ? 1 : -1;
  const r1 = Math.min(r, exitOffset / 2, Math.abs(midY - sy) / 2);
  const r2 = Math.min(r, Math.abs(x1 - x2) / 2, Math.abs(midY - sy) / 2, Math.abs(ty - midY) / 2);
  const r3 = Math.min(r, entryOffset / 2, Math.abs(ty - midY) / 2);

  const path = [
    `M ${sx} ${sy}`,
    `L ${x1 - r1} ${sy}`,
    `Q ${x1} ${sy} ${x1} ${sy + firstDirY * r1}`,
    `L ${x1} ${midY - firstDirY * r2}`,
    `Q ${x1} ${midY} ${x1 - r2} ${midY}`,
    `L ${x2 + r2} ${midY}`,
    `Q ${x2} ${midY} ${x2} ${midY + secondDirY * r2}`,
    `L ${x2} ${ty - secondDirY * r3}`,
    `Q ${x2} ${ty} ${x2 + r3} ${ty}`,
    `L ${tx} ${ty}`,
  ].join(' ');

  return { path, arrowX: tx, arrowY: ty, arrowAngle: 0 };
}

export const MondayGanttBoard: React.FC<MondayGanttBoardProps> = ({
  page,
  userRole,
  theme,
  selectedNodeId,
  selectedEdgeId,
  onSelectNode,
  onSelectEdge,
  onUpdatePageNodesAndEdges,
  onInspectNode,
  onOpenChildDiagramModal,
  onNavigateChildDiagram,
}) => {
  const themeDef = THEMES[theme] || THEMES.dark;
  const isDark = themeDef.isDark;
  const isReadOnly = userRole === 'viewer';

  const [scale, setScale] = useState<TimelineScale>('week');
  const [colorBy, setColorBy] = useState<ColorByMode>('group');
  const [autoSchedule, setAutoSchedule] = useState<boolean>(true);
  const [showCriticalPath, setShowCriticalPath] = useState<boolean>(false);
  const [showBaseline, setShowBaseline] = useState<boolean>(false);
  const [showColumns, setShowColumns] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [leftPaneWidth, setLeftPaneWidth] = useState<number>(380);

  // Inline editing & popovers
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string>('');
  const [addingTaskGroupId, setAddingTaskGroupId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState<string>('');
  const [colorPickerGroupId, setColorPickerGroupId] = useState<string | null>(null);
  const [quickEditTaskId, setQuickEditTaskId] = useState<string | null>(null);

  // Dragging bars / resizing / milestones
  const [dragState, setDragState] = useState<{
    taskId: string;
    mode: 'move' | 'resize-left' | 'resize-right';
    startX: number;
    origStart: string;
    origEnd: string;
    deltaDays: number;
  } | null>(null);

  // Dragging dependency connector between bars
  const [linkingState, setLinkingState] = useState<{
    sourceId: string;
    startX: number;
    startY: number;
    currX: number;
    currY: number;
    hoveredTargetId: string | null;
  } | null>(null);

  // Resizing split pane
  const [isResizingSplit, setIsResizingSplit] = useState(false);

  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const timelineContentRef = useRef<HTMLDivElement>(null);
  const isSyncingScrollRef = useRef(false);

  const pxPerDay = PX_PER_DAY_BY_SCALE[scale];

  // Extract groups and tasks cleanly from page.nodes
  const { groups, tasksByGroup, orphanTasks, allTasks } = useMemo(() => {
    const allNodes = page.nodes || [];
    const grps = allNodes
      .filter(n => n.type === 'gantt-group')
      .sort((a, b) => Number(a.data?.order ?? 0) - Number(b.data?.order ?? 0));
    const tsks = allNodes.filter(n => n.type === 'gantt-task' || n.type === 'gantt-milestone');

    const map = new Map<string, DiagramNode[]>();
    grps.forEach(g => map.set(g.id, []));
    const orphans: DiagramNode[] = [];

    tsks.forEach(t => {
      if (t.parentId && map.has(t.parentId)) {
        map.get(t.parentId)!.push(t);
      } else {
        orphans.push(t);
      }
    });

    map.forEach((arr, key) => {
      map.set(
        key,
        [...arr].sort((a, b) => Number(a.data?.order ?? 0) - Number(b.data?.order ?? 0))
      );
    });

    return {
      groups: grps,
      tasksByGroup: map,
      orphanTasks: orphans.sort((a, b) => Number(a.data?.order ?? 0) - Number(b.data?.order ?? 0)),
      allTasks: tsks,
    };
  }, [page.nodes]);

  // Filter tasks based on search and status
  const matchesTaskFilter = useCallback(
    (task: DiagramNode) => {
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const labelMatch = (task.label || '').toLowerCase().includes(q);
        const ownerMatch = String(task.data?.assignee || '').toLowerCase().includes(q);
        if (!labelMatch && !ownerMatch) return false;
      }
      if (statusFilter !== 'all') {
        const st = normalizeMondayStatus(task.data?.status, task.data?.progress);
        if (st !== statusFilter) return false;
      }
      return true;
    },
    [searchQuery, statusFilter]
  );

  // Build synchronized row list for both left & right panes
  const rows: FlattenedRow[] = useMemo(() => {
    const list: FlattenedRow[] = [];
    let idx = 0;

    groups.forEach((grp, gIdx) => {
      const groupColor =
        grp.data?.color ||
        grp.style?.stroke ||
        MONDAY_GANTT_PALETTE[gIdx % MONDAY_GANTT_PALETTE.length].hex;
      const dotColor = grp.data?.dotColor || grp.style?.stroke || groupColor;
      const children = (tasksByGroup.get(grp.id) || []).filter(matchesTaskFilter);

      // Hide group only when actively filtering and zero tasks match
      const isFiltering = Boolean(searchQuery.trim()) || statusFilter !== 'all';
      if (isFiltering && children.length === 0) return;

      list.push({
        kind: 'group',
        id: grp.id,
        node: grp,
        groupColor,
        dotColor,
        rowIndex: idx++,
      });

      if (!grp.collapsed) {
        children.forEach(t => {
          list.push({
            kind: 'task',
            id: t.id,
            node: t,
            groupNode: grp,
            groupColor,
            dotColor,
            rowIndex: idx++,
          });
        });
      }
    });

    const filteredOrphans = orphanTasks.filter(matchesTaskFilter);
    filteredOrphans.forEach(t => {
      const fallbackColor = t.style?.fill || t.style?.stroke || '#4088fc';
      list.push({
        kind: 'task',
        id: t.id,
        node: t,
        groupColor: fallbackColor,
        dotColor: fallbackColor,
        rowIndex: idx++,
      });
    });

    return list;
  }, [groups, tasksByGroup, orphanTasks, matchesTaskFilter, searchQuery, statusFilter]);

  // Calculate timeline date window
  const { timelineStartIso, totalDays, projectStartIso, projectEndIso } = useMemo(() => {
    const today = todayIso();
    const datesMs: number[] = [parseIsoToUtcMs(today)];

    allTasks.forEach(t => {
      if (t.data?.startDate) datesMs.push(parseIsoToUtcMs(t.data.startDate));
      if (t.data?.endDate) datesMs.push(parseIsoToUtcMs(t.data.endDate));
      if (showBaseline && t.data?.baselineStartDate) datesMs.push(parseIsoToUtcMs(t.data.baselineStartDate));
      if (showBaseline && t.data?.baselineEndDate) datesMs.push(parseIsoToUtcMs(t.data.baselineEndDate));
    });

    const minMs = Math.min(...datesMs);
    const maxMs = Math.max(...datesMs);

    const padBefore = scale === 'day' ? 5 : scale === 'week' ? 7 : 14;
    const padAfter = scale === 'day' ? 14 : scale === 'week' ? 21 : 45;

    const startIso = formatUtcMsToIso(minMs - padBefore * MS_PER_DAY);
    const endIso = formatUtcMsToIso(maxMs + padAfter * MS_PER_DAY);
    const days = Math.max(35, diffDaysIso(startIso, endIso) + 1);

    const taskOnlyStarts = allTasks.map(t => parseIsoToUtcMs(t.data?.startDate, today));
    const taskOnlyEnds = allTasks.map(t => parseIsoToUtcMs(t.data?.endDate, t.data?.startDate || today));
    const pStart = allTasks.length > 0 ? formatUtcMsToIso(Math.min(...taskOnlyStarts)) : today;
    const pEnd = allTasks.length > 0 ? formatUtcMsToIso(Math.max(...taskOnlyEnds)) : addDaysIso(today, 14);

    return {
      timelineStartIso: startIso,
      totalDays: days,
      projectStartIso: pStart,
      projectEndIso: pEnd,
    };
  }, [allTasks, scale, showBaseline]);

  const timelineWidth = totalDays * pxPerDay;
  const bodyHeight = Math.max(360, rows.length * ROW_HEIGHT + 44);

  // Critical path computation
  const { criticalTaskIds, criticalEdgeIds } = useMemo(() => {
    if (!showCriticalPath) {
      return { criticalTaskIds: new Set<string>(), criticalEdgeIds: new Set<string>() };
    }
    return computeMondayCriticalPath(allTasks, page.edges || []);
  }, [showCriticalPath, allTasks, page.edges]);

  // Date -> X coordinate helper
  const dateToX = useCallback(
    (iso: string) => diffDaysIso(timelineStartIso, iso) * pxPerDay,
    [timelineStartIso, pxPerDay]
  );

  // Effective preview dates when dragging a bar
  const getTaskEffectiveDates = useCallback(
    (task: DiagramNode): { start: string; end: string; isMilestone: boolean } => {
      const isMilestone = Boolean(task.data?.isMilestone || task.type === 'gantt-milestone');
      let start = task.data?.startDate || todayIso();
      let end = isMilestone ? start : task.data?.endDate || start;

      if (dragState && dragState.taskId === task.id) {
        if (dragState.mode === 'move') {
          start = addDaysIso(dragState.origStart, dragState.deltaDays);
          end = isMilestone ? start : addDaysIso(dragState.origEnd, dragState.deltaDays);
        } else if (dragState.mode === 'resize-left' && !isMilestone) {
          const candidate = addDaysIso(dragState.origStart, dragState.deltaDays);
          start = parseIsoToUtcMs(candidate) <= parseIsoToUtcMs(dragState.origEnd) ? candidate : dragState.origEnd;
          end = dragState.origEnd;
        } else if (dragState.mode === 'resize-right' && !isMilestone) {
          const candidate = addDaysIso(dragState.origEnd, dragState.deltaDays);
          start = dragState.origStart;
          end = parseIsoToUtcMs(candidate) >= parseIsoToUtcMs(dragState.origStart) ? candidate : dragState.origStart;
        }
      }
      return { start, end, isMilestone };
    },
    [dragState]
  );

  // Build timeline header ticks
  const timelineColumns = useMemo(() => {
    const startMs = parseIsoToUtcMs(timelineStartIso);
    const cols: Array<{
      x: number;
      width: number;
      label: string;
      subLabel?: string;
      isMonthStart?: boolean;
      monthLabel?: string;
    }> = [];

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    if (scale === 'day') {
      for (let d = 0; d < totalDays; d++) {
        const dt = new Date(startMs + d * MS_PER_DAY);
        const dayNum = dt.getUTCDate();
        const isFirst = d === 0 || dayNum === 1;
        cols.push({
          x: d * pxPerDay,
          width: pxPerDay,
          label: `${weekdays[dt.getUTCDay()]} ${dayNum}`,
          isMonthStart: isFirst,
          monthLabel: isFirst ? `${months[dt.getUTCMonth()]} ${dt.getUTCFullYear()}` : undefined,
        });
      }
    } else if (scale === 'week') {
      let weekNum = 1;
      for (let d = 0; d < totalDays; d += 7) {
        const spanDays = Math.min(7, totalDays - d);
        const dt = new Date(startMs + d * MS_PER_DAY);
        const prevDt = d > 0 ? new Date(startMs + (d - 7) * MS_PER_DAY) : null;
        const isMonthChange = !prevDt || prevDt.getUTCMonth() !== dt.getUTCMonth();
        cols.push({
          x: d * pxPerDay,
          width: spanDays * pxPerDay,
          label: `Week ${weekNum}`,
          subLabel: `${months[dt.getUTCMonth()]} ${dt.getUTCDate()}`,
          isMonthStart: isMonthChange,
          monthLabel: isMonthChange ? `${months[dt.getUTCMonth()]} ${dt.getUTCFullYear()}` : undefined,
        });
        weekNum++;
      }
    } else if (scale === 'month') {
      let d = 0;
      while (d < totalDays) {
        const dt = new Date(startMs + d * MS_PER_DAY);
        const year = dt.getUTCFullYear();
        const month = dt.getUTCMonth();
        const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
        const remainingInMonth = daysInMonth - dt.getUTCDate() + 1;
        const span = Math.min(remainingInMonth, totalDays - d);
        cols.push({
          x: d * pxPerDay,
          width: span * pxPerDay,
          label: `${months[month]} ${year}`,
          isMonthStart: true,
        });
        d += span;
      }
    } else {
      // Quarter
      let d = 0;
      while (d < totalDays) {
        const dt = new Date(startMs + d * MS_PER_DAY);
        const q = Math.floor(dt.getUTCMonth() / 3) + 1;
        const qEndMonth = q * 3;
        const qEndMs = Date.UTC(dt.getUTCFullYear(), qEndMonth, 1);
        const daysUntilQEnd = Math.max(1, Math.round((qEndMs - dt.getTime()) / MS_PER_DAY));
        const span = Math.min(daysUntilQEnd, totalDays - d);
        cols.push({
          x: d * pxPerDay,
          width: span * pxPerDay,
          label: `Q${q} ${dt.getUTCFullYear()}`,
          isMonthStart: true,
        });
        d += span;
      }
    }

    return cols;
  }, [timelineStartIso, totalDays, scale, pxPerDay]);

  // Synchronized vertical scroll between left and right panes
  const handleLeftScroll = () => {
    if (isSyncingScrollRef.current) return;
    if (leftScrollRef.current && rightScrollRef.current) {
      isSyncingScrollRef.current = true;
      rightScrollRef.current.scrollTop = leftScrollRef.current.scrollTop;
      requestAnimationFrame(() => {
        isSyncingScrollRef.current = false;
      });
    }
  };

  const handleRightScroll = () => {
    if (isSyncingScrollRef.current) return;
    if (leftScrollRef.current && rightScrollRef.current) {
      isSyncingScrollRef.current = true;
      leftScrollRef.current.scrollTop = rightScrollRef.current.scrollTop;
      requestAnimationFrame(() => {
        isSyncingScrollRef.current = false;
      });
    }
  };

  // Scroll to Today on initial mount
  const scrollToToday = useCallback(() => {
    if (!rightScrollRef.current) return;
    const todayX = dateToX(todayIso());
    const viewW = rightScrollRef.current.clientWidth;
    rightScrollRef.current.scrollTo({
      left: Math.max(0, todayX - viewW * 0.35),
      behavior: 'smooth',
    });
  }, [dateToX]);

  const scrollToProjectStart = useCallback(() => {
    if (!rightScrollRef.current) return;
    const startX = dateToX(projectStartIso);
    rightScrollRef.current.scrollTo({
      left: Math.max(0, startX - 48),
      behavior: 'smooth',
    });
  }, [dateToX, projectStartIso]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (rightScrollRef.current) {
        const startX = dateToX(projectStartIso);
        rightScrollRef.current.scrollLeft = Math.max(0, startX - 40);
      }
    }, 50);
    return () => clearTimeout(timer);
    // Only on page switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  // Global mouse handlers for dragging bars, dependency links, and split-pane resizer
  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: MouseEvent) => {
      const dx = e.clientX - dragState.startX;
      const deltaDays = Math.round(dx / pxPerDay);
      if (deltaDays !== dragState.deltaDays) {
        setDragState(prev => (prev ? { ...prev, deltaDays } : null));
      }
    };

    const onUp = () => {
      if (dragState.deltaDays !== 0) {
        const target = page.nodes.find(n => n.id === dragState.taskId);
        if (target) {
          const { start, end, isMilestone } = getTaskEffectiveDates(target);
          const duration = isMilestone ? 1 : Math.max(1, diffDaysIso(start, end) + 1);
          let nextNodes = page.nodes.map(n =>
            n.id === target.id
              ? {
                  ...n,
                  data: {
                    ...(n.data || {}),
                    startDate: start,
                    endDate: end,
                    duration,
                  },
                }
              : n
          );
          if (autoSchedule) {
            nextNodes = cascadeMondayDependentTasks(target.id, nextNodes, page.edges || []);
          }
          onUpdatePageNodesAndEdges(syncMondayGanttNodeCoords(nextNodes), page.edges || []);
        }
      }
      setDragState(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragState, pxPerDay, page.nodes, page.edges, autoSchedule, getTaskEffectiveDates, onUpdatePageNodesAndEdges]);

  // Linking drag handlers
  useEffect(() => {
    if (!linkingState) return;

    const onMove = (e: MouseEvent) => {
      const rect = timelineContentRef.current?.getBoundingClientRect();
      if (!rect) return;
      const currX = e.clientX - rect.left;
      const currY = e.clientY - rect.top;
      setLinkingState(prev => (prev ? { ...prev, currX, currY } : null));
    };

    const onUp = () => {
      if (
        linkingState.hoveredTargetId &&
        linkingState.hoveredTargetId !== linkingState.sourceId
      ) {
        const exists = (page.edges || []).some(
          e =>
            e.sourceNodeId === linkingState.sourceId &&
            e.targetNodeId === linkingState.hoveredTargetId
        );
        if (!exists) {
          const newEdge: DiagramEdge = {
            id: `mg-edge-${Date.now()}`,
            sourceNodeId: linkingState.sourceId,
            targetNodeId: linkingState.hoveredTargetId,
            sourceAnchor: 'right',
            targetAnchor: 'left',
            label: 'FS',
            type: 'orthogonal',
            lineStyle: 'solid',
            markerStart: 'none',
            markerEnd: 'arrow',
            color: '#64748b',
            strokeWidth: 1.75,
          };
          let nextNodes = page.nodes;
          const nextEdges = [...(page.edges || []), newEdge];
          if (autoSchedule) {
            nextNodes = cascadeMondayDependentTasks(linkingState.sourceId, nextNodes, nextEdges);
          }
          onUpdatePageNodesAndEdges(syncMondayGanttNodeCoords(nextNodes), nextEdges);
          onSelectEdge(newEdge.id);
        }
      }
      setLinkingState(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [linkingState, page.edges, page.nodes, autoSchedule, onUpdatePageNodesAndEdges, onSelectEdge]);

  // Split pane resize drag
  useEffect(() => {
    if (!isResizingSplit) return;
    const onMove = (e: MouseEvent) => {
      const containerLeft = leftScrollRef.current?.getBoundingClientRect().left ?? 260;
      const nextWidth = Math.min(580, Math.max(230, e.clientX - containerLeft));
      setLeftPaneWidth(nextWidth);
    };
    const onUp = () => setIsResizingSplit(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isResizingSplit]);

  // Mutations
  const handleToggleCollapseGroup = (groupId: string) => {
    const nextNodes = page.nodes.map(n =>
      n.id === groupId ? { ...n, collapsed: !n.collapsed } : n
    );
    onUpdatePageNodesAndEdges(nextNodes, page.edges || []);
  };

  const handleRenameNode = (nodeId: string, newLabel: string) => {
    const trimmed = newLabel.trim();
    if (!trimmed) {
      setEditingNodeId(null);
      return;
    }
    const nextNodes = page.nodes.map(n => (n.id === nodeId ? { ...n, label: trimmed } : n));
    onUpdatePageNodesAndEdges(nextNodes, page.edges || []);
    setEditingNodeId(null);
  };

  const handleChangeGroupColor = (groupId: string, hex: string) => {
    const nextNodes = page.nodes.map(n => {
      if (n.id === groupId) {
        return {
          ...n,
          style: { ...n.style, stroke: hex },
          data: { ...(n.data || {}), color: hex, dotColor: hex },
        };
      }
      if (n.parentId === groupId) {
        return {
          ...n,
          style: { ...n.style, fill: hex, stroke: hex },
        };
      }
      return n;
    });
    onUpdatePageNodesAndEdges(nextNodes, page.edges || []);
    setColorPickerGroupId(null);
  };

  const handleAddGroup = () => {
    if (isReadOnly) return;
    const paletteItem = MONDAY_GANTT_PALETTE[groups.length % MONDAY_GANTT_PALETTE.length];
    const groupId = `mg-grp-${Date.now()}`;
    const taskStart = allTasks.length > 0 ? addDaysIso(projectEndIso, 1) : todayIso();
    const taskEnd = addDaysIso(taskStart, 4);

    const newGroup: DiagramNode = {
      id: groupId,
      type: 'gantt-group',
      label: `Phase ${groups.length + 1}`,
      x: 320,
      y: 80,
      width: 300,
      height: 34,
      isGroup: true,
      collapsed: false,
      style: {
        fill: paletteItem.lightBg,
        stroke: paletteItem.hex,
        strokeWidth: 2,
        rounded: 8,
      },
      data: {
        color: paletteItem.hex,
        dotColor: paletteItem.hex,
        order: groups.length,
      },
    };

    const starterTask: DiagramNode = {
      id: `mg-task-${Date.now() + 1}`,
      type: 'gantt-task',
      parentId: groupId,
      label: 'New deliverable',
      x: 320,
      y: 124,
      width: 200,
      height: 36,
      style: {
        fill: paletteItem.hex,
        stroke: paletteItem.hex,
        strokeWidth: 1.5,
        textColor: '#ffffff',
        rounded: 6,
      },
      data: {
        startDate: taskStart,
        endDate: taskEnd,
        duration: 5,
        progress: 0,
        status: 'not-started',
        assignee: 'Unassigned',
        priority: 'medium',
        order: 0,
      },
    };

    const nextNodes = syncMondayGanttNodeCoords([...page.nodes, newGroup, starterTask]);
    onUpdatePageNodesAndEdges(nextNodes, page.edges || []);
    onSelectNode(groupId);
  };

  const handleAddTaskToGroup = (groupId: string, labelText?: string, asMilestone = false) => {
    if (isReadOnly) return;
    const grp = groups.find(g => g.id === groupId);
    const groupColor = grp?.data?.color || grp?.style?.stroke || '#4088fc';
    const existing = tasksByGroup.get(groupId) || [];
    const lastTask = existing[existing.length - 1];
    const start = lastTask
      ? addDaysIso(lastTask.data?.endDate || lastTask.data?.startDate || todayIso(), 1)
      : allTasks.length > 0
      ? projectStartIso
      : todayIso();
    const end = asMilestone ? start : addDaysIso(start, 4);

    const newTask: DiagramNode = {
      id: `mg-${asMilestone ? 'mile' : 'task'}-${Date.now()}`,
      type: asMilestone ? 'gantt-milestone' : 'gantt-task',
      parentId: groupId,
      label: (labelText || '').trim() || (asMilestone ? 'New milestone' : 'New task'),
      x: 320,
      y: 120,
      width: asMilestone ? 34 : 200,
      height: 36,
      style: {
        fill: groupColor,
        stroke: groupColor,
        strokeWidth: 1.5,
        textColor: '#ffffff',
        rounded: asMilestone ? 4 : 6,
      },
      data: {
        startDate: start,
        endDate: end,
        duration: asMilestone ? 1 : 5,
        progress: 0,
        isMilestone: asMilestone,
        status: 'not-started',
        assignee: 'Unassigned',
        priority: 'medium',
        order: existing.length,
      },
    };

    const nextNodes = syncMondayGanttNodeCoords(
      page.nodes.map(n => (n.id === groupId ? { ...n, collapsed: false } : n)).concat(newTask)
    );
    onUpdatePageNodesAndEdges(nextNodes, page.edges || []);
    onSelectNode(newTask.id);
    setAddingTaskGroupId(null);
    setNewTaskTitle('');
  };

  const handleDeleteTaskOrGroup = (nodeId: string) => {
    if (isReadOnly) return;
    const target = page.nodes.find(n => n.id === nodeId);
    if (!target) return;

    const removedIds = new Set<string>([nodeId]);
    if (target.type === 'gantt-group') {
      page.nodes.forEach(n => {
        if (n.parentId === nodeId) removedIds.add(n.id);
      });
    }

    const nextNodes = syncMondayGanttNodeCoords(page.nodes.filter(n => !removedIds.has(n.id)));
    const nextEdges = (page.edges || []).filter(
      e => !removedIds.has(e.sourceNodeId) && !removedIds.has(e.targetNodeId)
    );
    onUpdatePageNodesAndEdges(nextNodes, nextEdges);
    if (selectedNodeId && removedIds.has(selectedNodeId)) {
      onSelectNode(null);
    }
    if (quickEditTaskId && removedIds.has(quickEditTaskId)) {
      setQuickEditTaskId(null);
    }
  };

  const handleToggleMilestone = (taskId: string) => {
    if (isReadOnly) return;
    const nextNodes = page.nodes.map(n => {
      if (n.id !== taskId) return n;
      const isNowMilestone = !(n.data?.isMilestone || n.type === 'gantt-milestone');
      const start = n.data?.startDate || todayIso();
      return {
        ...n,
        type: isNowMilestone ? 'gantt-milestone' : 'gantt-task',
        data: {
          ...(n.data || {}),
          isMilestone: isNowMilestone,
          endDate: isNowMilestone ? start : addDaysIso(start, 3),
          duration: isNowMilestone ? 1 : 4,
        },
      };
    });
    onUpdatePageNodesAndEdges(syncMondayGanttNodeCoords(nextNodes), page.edges || []);
  };

  const handleUpdateTaskFields = (
    taskId: string,
    updates: {
      label?: string;
      startDate?: string;
      endDate?: string;
      progress?: number;
      status?: MondayTaskStatus;
      assignee?: string;
      color?: string;
      isMilestone?: boolean;
    }
  ) => {
    let nextNodes = page.nodes.map(n => {
      if (n.id !== taskId) return n;
      const isMilestone =
        updates.isMilestone !== undefined
          ? updates.isMilestone
          : Boolean(n.data?.isMilestone || n.type === 'gantt-milestone');
      const startDate = updates.startDate ?? n.data?.startDate ?? todayIso();
      let endDate = updates.endDate ?? n.data?.endDate ?? startDate;
      if (isMilestone) {
        endDate = startDate;
      } else if (parseIsoToUtcMs(endDate) < parseIsoToUtcMs(startDate)) {
        endDate = startDate;
      }
      const duration = isMilestone ? 1 : Math.max(1, diffDaysIso(startDate, endDate) + 1);
      const progress = updates.progress !== undefined ? updates.progress : Number(n.data?.progress ?? 0);
      const status =
        updates.status !== undefined
          ? updates.status
          : normalizeMondayStatus(n.data?.status, progress);

      return {
        ...n,
        type: isMilestone ? 'gantt-milestone' : 'gantt-task',
        ...(updates.label !== undefined ? { label: updates.label } : {}),
        ...(updates.color
          ? { style: { ...n.style, fill: updates.color, stroke: updates.color } }
          : {}),
        data: {
          ...(n.data || {}),
          startDate,
          endDate,
          duration,
          progress,
          status,
          isMilestone,
          ...(updates.assignee !== undefined ? { assignee: updates.assignee } : {}),
        },
      };
    });

    if (autoSchedule && (updates.startDate || updates.endDate)) {
      nextNodes = cascadeMondayDependentTasks(taskId, nextNodes, page.edges || []);
    }
    onUpdatePageNodesAndEdges(syncMondayGanttNodeCoords(nextNodes), page.edges || []);
  };

  const handleCaptureBaseline = () => {
    if (isReadOnly) return;
    const nextNodes = page.nodes.map(n => {
      if (n.type !== 'gantt-task' && n.type !== 'gantt-milestone') return n;
      return {
        ...n,
        data: {
          ...(n.data || {}),
          baselineStartDate: n.data?.startDate || todayIso(),
          baselineEndDate: n.data?.endDate || n.data?.startDate || todayIso(),
        },
      };
    });
    onUpdatePageNodesAndEdges(nextNodes, page.edges || []);
    setShowBaseline(true);
  };

  const handleDeleteEdge = (edgeId: string) => {
    if (isReadOnly) return;
    const nextEdges = (page.edges || []).filter(e => e.id !== edgeId);
    onUpdatePageNodesAndEdges(page.nodes, nextEdges);
    if (selectedEdgeId === edgeId) onSelectEdge(null);
  };

  // Row lookup map for SVG dependency arrows
  const rowGeometryMap = useMemo(() => {
    const map = new Map<
      string,
      {
        rowIndex: number;
        leftX: number;
        rightX: number;
        centerY: number;
        isMilestone: boolean;
      }
    >();

    rows.forEach(r => {
      if (r.kind !== 'task') return;
      const { start, end, isMilestone } = getTaskEffectiveDates(r.node);
      const startX = dateToX(start);
      const centerY = r.rowIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
      if (isMilestone) {
        const cx = startX + pxPerDay / 2;
        map.set(r.id, {
          rowIndex: r.rowIndex,
          leftX: cx - 10,
          rightX: cx + 10,
          centerY,
          isMilestone: true,
        });
      } else {
        const durDays = Math.max(1, diffDaysIso(start, end) + 1);
        const barW = Math.max(18, durDays * pxPerDay - 4);
        map.set(r.id, {
          rowIndex: r.rowIndex,
          leftX: startX + 2,
          rightX: startX + 2 + barW,
          centerY,
          isMilestone: false,
        });
      }
    });

    return map;
  }, [rows, getTaskEffectiveDates, dateToX, pxPerDay]);

  const todayX = dateToX(todayIso()) + pxPerDay / 2;
  const headerRangeTitle = useMemo(() => {
    if (allTasks.length === 0) return 'Timeline';
    const weeks = Math.max(1, Math.ceil((diffDaysIso(projectStartIso, projectEndIso) + 1) / 7));
    if (scale === 'week') {
      return `Week 1–${weeks} · ${formatShortDate(projectStartIso)} – ${formatShortDate(projectEndIso)}`;
    }
    return `${formatShortDate(projectStartIso)} – ${formatShortDate(projectEndIso)}`;
  }, [allTasks.length, projectStartIso, projectEndIso, scale]);

  const quickEditTask = quickEditTaskId
    ? page.nodes.find(n => n.id === quickEditTaskId) || null
    : null;

  // Color tokens aligned with active theme
  const surfaceBg = isDark ? 'bg-slate-950' : 'bg-white';
  const toolbarBg = isDark ? 'bg-slate-900/95 border-slate-800' : 'bg-slate-50/95 border-slate-200';
  const gridBorder = isDark ? 'border-slate-800/80' : 'border-slate-200/90';
  const verticalLineColor = isDark ? 'rgba(51, 65, 85, 0.45)' : 'rgba(203, 213, 225, 0.75)';
  const rowLineColor = isDark ? 'rgba(30, 41, 59, 0.7)' : 'rgba(226, 232, 240, 0.85)';

  return (
    <div
      className={`flex-1 flex flex-col overflow-hidden relative select-none ${surfaceBg} ${
        isDark ? 'text-slate-100' : 'text-slate-900'
      }`}
      style={{ fontFamily: "'Plus Jakarta Sans', 'DM Sans', system-ui, sans-serif" }}
    >
      {/* Top Interactive Controls Bar */}
      <div
        className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${toolbarBg}`}
      >
        <div className="flex items-center gap-2 flex-wrap">
          {/* Scale Segmented Control */}
          <div
            className={`flex items-center p-0.5 rounded-lg border ${
              isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-200/70 border-slate-300/80'
            }`}
          >
            {(['day', 'week', 'month', 'quarter'] as TimelineScale[]).map(s => (
              <button
                key={s}
                type="button"
                onClick={() => setScale(s)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  scale === s
                    ? isDark
                      ? 'bg-slate-800 text-white shadow-xs'
                      : 'bg-white text-slate-900 shadow-xs'
                    : isDark
                    ? 'text-slate-400 hover:text-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={scrollToToday}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isDark
                ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
            }`}
            title="Jump timeline view to Today"
          >
            <Calendar className="w-3.5 h-3.5 text-rose-500" />
            <span>Today</span>
          </button>

          <button
            type="button"
            onClick={scrollToProjectStart}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isDark
                ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
            }`}
            title="Scroll to start of project"
          >
            <Maximize2 className="w-3.5 h-3.5 text-sky-500" />
            <span>Fit Start</span>
          </button>

          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Filter tasks or owner..."
              className={`pl-8 pr-2.5 py-1 rounded-lg border text-xs w-40 focus:outline-none focus:ring-1 focus:ring-blue-500 ${
                isDark
                  ? 'bg-slate-950 border-slate-800 text-slate-200 placeholder:text-slate-500'
                  : 'bg-white border-slate-300 text-slate-800 placeholder:text-slate-400'
              }`}
            />
          </div>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className={`px-2.5 py-1 rounded-lg border text-xs font-medium focus:outline-none cursor-pointer ${
              isDark
                ? 'bg-slate-950 border-slate-800 text-slate-200'
                : 'bg-white border-slate-300 text-slate-800'
            }`}
            title="Filter by task status"
          >
            <option value="all">All Statuses</option>
            <option value="working">Working on it</option>
            <option value="done">Done</option>
            <option value="review">In Review</option>
            <option value="stuck">Stuck</option>
            <option value="not-started">Not Started</option>
          </select>
        </div>

        {/* Smart Scheduling & Analysis Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setColorBy(c => (c === 'group' ? 'status' : 'group'))}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isDark
                ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
            }`}
            title="Switch bar coloring between Phase Group and Task Status"
          >
            <Palette className="w-3.5 h-3.5 text-purple-400" />
            <span>Color: {colorBy === 'group' ? 'Group' : 'Status'}</span>
          </button>

          <button
            type="button"
            onClick={() => setAutoSchedule(v => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              autoSchedule
                ? isDark
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                  : 'bg-sky-50 border-sky-300 text-sky-700'
                : isDark
                ? 'bg-slate-900 border-slate-700 text-slate-400'
                : 'bg-white border-slate-300 text-slate-500'
            }`}
            title="Automatically push overlapping successor tasks when a predecessor shifts"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Auto-Schedule</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCriticalPath(v => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              showCriticalPath
                ? isDark
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  : 'bg-rose-50 border-rose-300 text-rose-700'
                : isDark
                ? 'bg-slate-900 border-slate-700 text-slate-300'
                : 'bg-white border-slate-300 text-slate-700'
            }`}
            title="Highlight zero-slack critical path tasks & dependencies"
          >
            <Flame className="w-3.5 h-3.5 text-rose-500" />
            <span>Critical Path</span>
          </button>

          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setShowBaseline(v => !v)}
              className={`px-2.5 py-1.5 rounded-l-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showBaseline
                  ? isDark
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-amber-50 border-amber-300 text-amber-800'
                  : isDark
                  ? 'bg-slate-900 border-slate-700 text-slate-300'
                  : 'bg-white border-slate-300 text-slate-700'
              }`}
              title="Compare current schedule against saved baseline dates"
            >
              <History className="w-3.5 h-3.5 text-amber-500" />
              <span>Baseline</span>
            </button>
            {!isReadOnly && (
              <button
                type="button"
                onClick={handleCaptureBaseline}
                className={`px-2 py-1.5 rounded-r-lg border border-l-0 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isDark
                    ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300'
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
                }`}
                title="Snapshot current task dates as the project baseline"
              >
                Set
              </button>
            )}
          </div>

          {!isReadOnly && (
            <button
              type="button"
              onClick={handleAddGroup}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Group</span>
            </button>
          )}
        </div>
      </div>

      {/* Selected Dependency Action Banner */}
      {selectedEdgeId && (
        <div
          className={`px-4 py-1.5 border-b flex items-center justify-between text-xs ${
            isDark
              ? 'bg-slate-900 border-slate-800 text-slate-200'
              : 'bg-blue-50/80 border-blue-200 text-slate-800'
          }`}
        >
          <div className="flex items-center gap-2">
            <Link2 className="w-3.5 h-3.5 text-blue-500" />
            <span>
              {(() => {
                const edge = (page.edges || []).find(e => e.id === selectedEdgeId);
                if (!edge) return 'Dependency selected';
                const src = page.nodes.find(n => n.id === edge.sourceNodeId)?.label || 'Task';
                const tgt = page.nodes.find(n => n.id === edge.targetNodeId)?.label || 'Task';
                return (
                  <>
                    Dependency: <strong>{src}</strong> <ArrowRight className="w-3 h-3 inline mx-1" />{' '}
                    <strong>{tgt}</strong>
                  </>
                );
              })()}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => handleDeleteEdge(selectedEdgeId)}
                className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <Unlink className="w-3 h-3" />
                <span>Remove Link</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSelectEdge(null)}
              className="p-1 rounded hover:bg-slate-700/30 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Split-Pane Monday Gantt Viewport */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* LEFT PANE: Group & Task Tree */}
        <div
          className={`flex flex-col shrink-0 border-r ${gridBorder}`}
          style={{ width: `${leftPaneWidth}px` }}
        >
          {/* Left Header */}
          <div
            className={`px-3.5 border-b flex items-center justify-between shrink-0 ${gridBorder} ${
              isDark ? 'bg-slate-900/60' : 'bg-white'
            }`}
            style={{ height: `${HEADER_HEIGHT}px` }}
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight truncate">{headerRangeTitle}</div>
            </div>
            <button
              type="button"
              onClick={() => setShowColumns(v => !v)}
              className={`p-1.5 rounded-md border text-xs cursor-pointer transition-colors shrink-0 ${
                isDark
                  ? 'border-slate-800 hover:bg-slate-800 text-slate-400 hover:text-slate-200'
                  : 'border-slate-200 hover:bg-slate-100 text-slate-500 hover:text-slate-800'
              }`}
              title={showColumns ? 'Compact task names only' : 'Show Owner & Status columns'}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Left Rows Body */}
          <div
            ref={leftScrollRef}
            onScroll={handleLeftScroll}
            className="flex-1 overflow-y-auto overflow-x-hidden"
          >
            <div style={{ minHeight: `${bodyHeight}px` }}>
              {rows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  <p className="mb-3">No matching tasks or groups.</p>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={handleAddGroup}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium cursor-pointer"
                    >
                      + Create First Group
                    </button>
                  )}
                </div>
              ) : (
                rows.map(row => {
                  const isSelected = selectedNodeId === row.id;
                  const isEditingThis = editingNodeId === row.id;

                  if (row.kind === 'group') {
                    const grp = row.node;
                    const childCount = (tasksByGroup.get(grp.id) || []).length;
                    return (
                      <div
                        key={grp.id}
                        onClick={() => {
                          onSelectNode(grp.id);
                          onSelectEdge(null);
                        }}
                        className={`group px-3 flex items-center justify-between gap-2 border-b transition-colors cursor-pointer relative ${
                          isSelected
                            ? isDark
                              ? 'bg-slate-800/70'
                              : 'bg-blue-50/70'
                            : isDark
                            ? 'hover:bg-slate-900/80'
                            : 'hover:bg-slate-50'
                        }`}
                        style={{
                          height: `${ROW_HEIGHT}px`,
                          borderColor: rowLineColor,
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              handleToggleCollapseGroup(grp.id);
                            }}
                            className="p-0.5 rounded hover:bg-slate-700/30 cursor-pointer shrink-0"
                            title={grp.collapsed ? 'Expand group' : 'Collapse group'}
                          >
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform ${
                                grp.collapsed ? '-rotate-90' : ''
                              } ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
                            />
                          </button>
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: row.dotColor }}
                          />
                          {isEditingThis ? (
                            <input
                              type="text"
                              autoFocus
                              value={editingText}
                              onClick={e => e.stopPropagation()}
                              onChange={e => setEditingText(e.target.value)}
                              onBlur={() => handleRenameNode(grp.id, editingText)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') handleRenameNode(grp.id, editingText);
                                if (e.key === 'Escape') setEditingNodeId(null);
                              }}
                              className={`w-full px-1.5 py-0.5 rounded text-sm font-semibold border focus:outline-none ${
                                isDark
                                  ? 'bg-slate-950 border-blue-500 text-white'
                                  : 'bg-white border-blue-500 text-slate-900'
                              }`}
                            />
                          ) : (
                            <span
                              onDoubleClick={e => {
                                if (isReadOnly) return;
                                e.stopPropagation();
                                setEditingNodeId(grp.id);
                                setEditingText(grp.label);
                              }}
                              className="text-sm font-semibold truncate"
                              title="Double-click to rename phase group"
                            >
                              {grp.label}
                            </span>
                          )}
                          <span
                            className={`text-[11px] tabular-nums shrink-0 ${
                              isDark ? 'text-slate-500' : 'text-slate-400'
                            }`}
                          >
                            {childCount}
                          </span>
                        </div>

                        {!isReadOnly && (
                          <div
                            className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                            onClick={e => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setColorPickerGroupId(prev => (prev === grp.id ? null : grp.id))
                              }
                              className="p-1 rounded hover:bg-slate-700/30 cursor-pointer"
                              title="Change phase color"
                            >
                              <Palette className="w-3.5 h-3.5 text-slate-400" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAddingTaskGroupId(grp.id);
                                setNewTaskTitle('');
                              }}
                              className="p-1 rounded hover:bg-blue-500/20 text-blue-500 cursor-pointer"
                              title="Add task to phase"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAddTaskToGroup(grp.id, 'Phase Milestone', true)}
                              className="p-1 rounded hover:bg-purple-500/20 text-purple-400 cursor-pointer"
                              title="Add milestone diamond"
                            >
                              <Diamond className="w-3 h-3" />
                            </button>
                            {groups.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteTaskOrGroup(grp.id)}
                                className="p-1 rounded hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                                title="Delete group and its tasks"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {/* Group Color Palette Popover */}
                        {colorPickerGroupId === grp.id && (
                          <div
                            onClick={e => e.stopPropagation()}
                            className={`absolute right-2 top-10 z-30 p-2 rounded-xl border shadow-xl flex items-center gap-1.5 ${
                              isDark
                                ? 'bg-slate-900 border-slate-700'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            {MONDAY_GANTT_PALETTE.map(c => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => handleChangeGroupColor(grp.id, c.hex)}
                                className="w-5 h-5 rounded-full cursor-pointer border border-white/20 hover:scale-110 transition-transform"
                                style={{ backgroundColor: c.hex }}
                                title={c.name}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  }

                  // Task or Milestone Row
                  const task = row.node;
                  const isMilestone = Boolean(task.data?.isMilestone || task.type === 'gantt-milestone');
                  const status = normalizeMondayStatus(task.data?.status, task.data?.progress);
                  const statusMeta = MONDAY_STATUS_META[status];
                  const childDiagrams = getNodeChildDiagrams(task);

                  return (
                    <div
                      key={task.id}
                      onClick={() => {
                        onSelectNode(task.id);
                        onSelectEdge(null);
                      }}
                      className={`group pl-7 pr-2.5 flex items-center justify-between gap-2 border-b transition-colors cursor-pointer ${
                        isSelected
                          ? isDark
                            ? 'bg-blue-500/15'
                            : 'bg-blue-50'
                          : isDark
                          ? 'hover:bg-slate-900/60'
                          : 'hover:bg-slate-50/90'
                      }`}
                      style={{
                        height: `${ROW_HEIGHT}px`,
                        borderColor: rowLineColor,
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {isMilestone && (
                          <span
                            className="w-2.5 h-2.5 rotate-45 rounded-[2px] shrink-0"
                            style={{ backgroundColor: row.groupColor }}
                            title="Milestone"
                          />
                        )}
                        {isEditingThis ? (
                          <input
                            type="text"
                            autoFocus
                            value={editingText}
                            onClick={e => e.stopPropagation()}
                            onChange={e => setEditingText(e.target.value)}
                            onBlur={() => handleRenameNode(task.id, editingText)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') handleRenameNode(task.id, editingText);
                              if (e.key === 'Escape') setEditingNodeId(null);
                            }}
                            className={`w-full px-1.5 py-0.5 rounded text-xs border focus:outline-none ${
                              isDark
                                ? 'bg-slate-950 border-blue-500 text-white'
                                : 'bg-white border-blue-500 text-slate-900'
                            }`}
                          />
                        ) : (
                          <span
                            onDoubleClick={e => {
                              if (isReadOnly) return;
                              e.stopPropagation();
                              setEditingNodeId(task.id);
                              setEditingText(task.label);
                            }}
                            className={`text-[13px] truncate ${
                              isDark ? 'text-slate-200' : 'text-slate-700'
                            }`}
                            title={`${task.label} (Double-click to rename)`}
                          >
                            {task.label}
                          </span>
                        )}
                      </div>

                      {/* Optional Compact Owner & Status Readout */}
                      {showColumns && !isEditingThis && (
                        <div className="flex items-center gap-2 shrink-0 text-[11px]">
                          {task.data?.assignee && task.data.assignee !== 'Unassigned' && (
                            <span
                              className={`hidden sm:inline truncate max-w-[68px] ${
                                isDark ? 'text-slate-400' : 'text-slate-500'
                              }`}
                              title={`Owner: ${task.data.assignee}`}
                            >
                              {task.data.assignee}
                            </span>
                          )}
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: statusMeta.color }}
                            title={`Status: ${statusMeta.label}`}
                          />
                        </div>
                      )}

                      {/* Child Diagram Drilldown indicator */}
                      {childDiagrams.length > 0 && onNavigateChildDiagram && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onNavigateChildDiagram(childDiagrams[0].filename);
                          }}
                          className="p-1 rounded text-purple-400 hover:bg-purple-500/20 cursor-pointer shrink-0"
                          title={`Open child diagram: ${childDiagrams[0].title}`}
                        >
                          <FolderTree className="w-3 h-3" />
                        </button>
                      )}

                      {/* Row Hover Quick Actions */}
                      {!isReadOnly && (
                        <div
                          className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                          onClick={e => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => setQuickEditTaskId(task.id)}
                            className="p-1 rounded hover:bg-slate-700/30 text-slate-400 hover:text-blue-400 cursor-pointer"
                            title="Edit task dates, progress & owner"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleMilestone(task.id)}
                            className={`p-1 rounded hover:bg-slate-700/30 cursor-pointer ${
                              isMilestone ? 'text-amber-400' : 'text-slate-400 hover:text-amber-400'
                            }`}
                            title={isMilestone ? 'Convert back to Task Bar' : 'Convert to Milestone Diamond'}
                          >
                            <Diamond className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteTaskOrGroup(task.id)}
                            className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 cursor-pointer"
                            title="Delete task"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {/* Quick Inline New Task Input when "+ Add task" clicked on a group */}
              {addingTaskGroupId && (
                <div
                  className={`px-4 py-2 border-b flex items-center gap-2 ${
                    isDark ? 'bg-slate-900 border-slate-800' : 'bg-blue-50/70 border-blue-200'
                  }`}
                >
                  <input
                    type="text"
                    autoFocus
                    placeholder="Enter task name & press Enter..."
                    value={newTaskTitle}
                    onChange={e => setNewTaskTitle(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && newTaskTitle.trim()) {
                        handleAddTaskToGroup(addingTaskGroupId, newTaskTitle, false);
                      }
                      if (e.key === 'Escape') {
                        setAddingTaskGroupId(null);
                      }
                    }}
                    className={`flex-1 px-2 py-1 rounded text-xs border focus:outline-none ${
                      isDark
                        ? 'bg-slate-950 border-blue-500 text-white'
                        : 'bg-white border-blue-500 text-slate-900'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newTaskTitle.trim()) {
                        handleAddTaskToGroup(addingTaskGroupId, newTaskTitle, false);
                      }
                    }}
                    className="p-1 rounded bg-blue-600 text-white cursor-pointer"
                    title="Add task"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddingTaskGroupId(null)}
                    className="p-1 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Draggable Split-Pane Divider */}
        <div
          onMouseDown={() => setIsResizingSplit(true)}
          className={`w-1 cursor-col-resize shrink-0 transition-colors ${
            isResizingSplit
              ? 'bg-blue-500'
              : isDark
              ? 'bg-slate-800 hover:bg-blue-500/70'
              : 'bg-slate-200 hover:bg-blue-400'
          }`}
          title="Drag to resize left task pane"
        />

        {/* RIGHT PANE: Scrollable Calendar Timeline & Dependency Graph */}
        <div
          ref={rightScrollRef}
          onScroll={handleRightScroll}
          className="flex-1 overflow-auto relative"
        >
          <div style={{ width: `${timelineWidth}px`, minWidth: '100%' }}>
            {/* Sticky Timeline Header */}
            <div
              className={`sticky top-0 z-20 border-b flex flex-col ${gridBorder} ${
                isDark ? 'bg-slate-900' : 'bg-white'
              }`}
              style={{ height: `${HEADER_HEIGHT}px`, width: `${timelineWidth}px` }}
            >
              <div className="relative flex-1 flex items-center">
                {timelineColumns.map((col, i) => (
                  <div
                    key={i}
                    className="absolute top-0 bottom-0 flex flex-col justify-center px-2.5 border-r"
                    style={{
                      left: `${col.x}px`,
                      width: `${col.width}px`,
                      borderColor: verticalLineColor,
                    }}
                  >
                    {col.monthLabel && (
                      <span
                        className={`text-[10px] font-semibold leading-tight ${
                          isDark ? 'text-slate-400' : 'text-slate-500'
                        }`}
                      >
                        {col.monthLabel}
                      </span>
                    )}
                    <div className="flex items-baseline gap-1.5">
                      <span
                        className={`text-xs font-medium tabular-nums ${
                          isDark ? 'text-slate-200' : 'text-slate-700'
                        }`}
                      >
                        {col.label}
                      </span>
                      {col.subLabel && (
                        <span
                          className={`text-[10px] tabular-nums ${
                            isDark ? 'text-slate-500' : 'text-slate-400'
                          }`}
                        >
                          {col.subLabel}
                        </span>
                      )}
                    </div>
                  </div>
                ))}

                {/* Today Marker Header Pill */}
                {todayX >= 0 && todayX <= timelineWidth && (
                  <div
                    className="absolute bottom-0 -translate-x-1/2 z-30 flex flex-col items-center pointer-events-none"
                    style={{ left: `${todayX}px` }}
                  >
                    <span className="px-1.5 py-0.5 rounded-t bg-rose-500 text-white text-[9px] font-semibold tracking-wide">
                      Today
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Timeline Grid & Bars Body */}
            <div
              ref={timelineContentRef}
              className="relative"
              style={{ height: `${bodyHeight}px`, width: `${timelineWidth}px` }}
            >
              {/* Vertical Calendar Column Lines */}
              {timelineColumns.map((col, i) => (
                <div
                  key={`vline-${i}`}
                  className="absolute top-0 bottom-0 pointer-events-none"
                  style={{
                    left: `${col.x + col.width}px`,
                    width: '1px',
                    backgroundColor: verticalLineColor,
                  }}
                />
              ))}

              {/* Horizontal Row Lines */}
              {rows.map(row => (
                <div
                  key={`hline-${row.id}`}
                  className="absolute left-0 right-0 pointer-events-none"
                  style={{
                    top: `${row.rowIndex * ROW_HEIGHT}px`,
                    height: `${ROW_HEIGHT}px`,
                    borderBottom: `1px solid ${rowLineColor}`,
                  }}
                />
              ))}

              {/* Vertical Today Indicator Line */}
              {todayX >= 0 && todayX <= timelineWidth && (
                <div
                  className="absolute top-0 bottom-0 w-[1.5px] bg-rose-500/75 pointer-events-none z-10"
                  style={{ left: `${todayX}px` }}
                >
                  <div className="w-2 h-2 rounded-full bg-rose-500 -ml-[3.25px] -mt-1" />
                </div>
              )}

              {/* SVG Layer: Stepped Orthogonal Dependency Arrows */}
              <svg
                className="absolute inset-0 pointer-events-none z-10"
                width={timelineWidth}
                height={bodyHeight}
              >
                <defs>
                  <marker
                    id="mg-arrow-default"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto"
                  >
                    <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={isDark ? '#94a3b8' : '#64748b'} />
                  </marker>
                  <marker
                    id="mg-arrow-selected"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#3b82f6" />
                  </marker>
                  <marker
                    id="mg-arrow-critical"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#f43f5e" />
                  </marker>
                </defs>

                {(page.edges || []).map(edge => {
                  const src = rowGeometryMap.get(edge.sourceNodeId);
                  const tgt = rowGeometryMap.get(edge.targetNodeId);
                  if (!src || !tgt) return null;

                  const { path } = buildSteppedGanttPath(
                    src.rightX,
                    src.centerY,
                    tgt.leftX,
                    tgt.centerY,
                    tgt.isMilestone
                  );
                  const isEdgeSelected = selectedEdgeId === edge.id;
                  const isEdgeCritical = showCriticalPath && criticalEdgeIds.has(edge.id);

                  const stroke = isEdgeSelected
                    ? '#3b82f6'
                    : isEdgeCritical
                    ? '#f43f5e'
                    : isDark
                    ? '#94a3b8'
                    : '#64748b';
                  const markerId = isEdgeSelected
                    ? 'url(#mg-arrow-selected)'
                    : isEdgeCritical
                    ? 'url(#mg-arrow-critical)'
                    : 'url(#mg-arrow-default)';

                  return (
                    <g key={edge.id} className="pointer-events-auto cursor-pointer">
                      <path
                        d={path}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={12}
                        onClick={e => {
                          e.stopPropagation();
                          onSelectEdge(edge.id);
                          onSelectNode(null);
                        }}
                      />
                      <path
                        d={path}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isEdgeSelected || isEdgeCritical ? 2.25 : 1.5}
                        markerEnd={markerId}
                        onClick={e => {
                          e.stopPropagation();
                          onSelectEdge(edge.id);
                          onSelectNode(null);
                        }}
                      />
                    </g>
                  );
                })}

                {/* Live Dependency Linking Preview Line */}
                {linkingState && (
                  <path
                    d={`M ${linkingState.startX} ${linkingState.startY} L ${linkingState.currX} ${linkingState.currY}`}
                    fill="none"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    markerEnd="url(#mg-arrow-selected)"
                  />
                )}
              </svg>

              {/* Group Summary Lines & Task Bars / Milestone Diamonds */}
              {rows.map(row => {
                const topY = row.rowIndex * ROW_HEIGHT;

                // 1. Group Summary Span Line (Monday.com signature thin line spanning min start -> max end)
                if (row.kind === 'group') {
                  const groupChildren = tasksByGroup.get(row.id) || [];
                  if (groupChildren.length === 0) return null;

                  const effectiveBounds = groupChildren.map(c => getTaskEffectiveDates(c));
                  const minStartMs = Math.min(...effectiveBounds.map(b => parseIsoToUtcMs(b.start)));
                  const maxEndMs = Math.max(...effectiveBounds.map(b => parseIsoToUtcMs(b.end)));
                  const minIso = formatUtcMsToIso(minStartMs);
                  const maxIso = formatUtcMsToIso(maxEndMs);

                  const leftX = dateToX(minIso) + 2;
                  const spanDays = Math.max(1, diffDaysIso(minIso, maxIso) + 1);
                  const barWidth = Math.max(24, spanDays * pxPerDay - 4);

                  return (
                    <div
                      key={`grp-summary-${row.id}`}
                      className="absolute flex items-center pointer-events-none"
                      style={{
                        top: `${topY}px`,
                        left: `${leftX}px`,
                        width: `${barWidth}px`,
                        height: `${ROW_HEIGHT}px`,
                      }}
                    >
                      <div
                        className="w-full h-[3.5px] rounded-full transition-all"
                        style={{ backgroundColor: row.groupColor }}
                      />
                    </div>
                  );
                }

                // 2. Task Bar or Milestone Diamond
                const task = row.node;
                const { start, end, isMilestone } = getTaskEffectiveDates(task);
                const progress = Math.min(100, Math.max(0, Number(task.data?.progress ?? 0)));
                const status = normalizeMondayStatus(task.data?.status, progress);
                const statusMeta = MONDAY_STATUS_META[status];
                const barColor =
                  colorBy === 'status'
                    ? statusMeta.color
                    : task.style?.fill || row.groupColor || '#4088fc';

                const isSelected = selectedNodeId === task.id;
                const isCritical = showCriticalPath && criticalTaskIds.has(task.id);
                const isDraggingThis = dragState?.taskId === task.id;
                const isHoveredTarget = linkingState?.hoveredTargetId === task.id;

                const startX = dateToX(start);
                const durDays = isMilestone ? 1 : Math.max(1, diffDaysIso(start, end) + 1);
                const barWidth = Math.max(20, durDays * pxPerDay - 4);

                // Baseline comparison coordinates
                const hasBaseline =
                  showBaseline && task.data?.baselineStartDate && task.data?.baselineEndDate;
                const baseStartX = hasBaseline ? dateToX(task.data.baselineStartDate) + 2 : 0;
                const baseDur = hasBaseline
                  ? Math.max(
                      1,
                      diffDaysIso(task.data.baselineStartDate, task.data.baselineEndDate) + 1
                    )
                  : 1;
                const baseWidth = Math.max(16, baseDur * pxPerDay - 4);
                const slipDays = hasBaseline
                  ? diffDaysIso(task.data.baselineEndDate, end)
                  : 0;

                if (isMilestone) {
                  const centerX = startX + pxPerDay / 2;
                  return (
                    <div
                      key={`bar-${task.id}`}
                      onMouseEnter={() => {
                        if (linkingState && linkingState.sourceId !== task.id) {
                          setLinkingState(prev =>
                            prev ? { ...prev, hoveredTargetId: task.id } : null
                          );
                        }
                      }}
                      onMouseLeave={() => {
                        if (linkingState?.hoveredTargetId === task.id) {
                          setLinkingState(prev =>
                            prev ? { ...prev, hoveredTargetId: null } : null
                          );
                        }
                      }}
                      className="group absolute z-20 flex items-center justify-center"
                      style={{
                        top: `${topY}px`,
                        left: `${centerX - 18}px`,
                        width: '36px',
                        height: `${ROW_HEIGHT}px`,
                      }}
                    >
                      <div
                        onMouseDown={e => {
                          if (isReadOnly) return;
                          e.stopPropagation();
                          onSelectNode(task.id);
                          onSelectEdge(null);
                          setDragState({
                            taskId: task.id,
                            mode: 'move',
                            startX: e.clientX,
                            origStart: start,
                            origEnd: end,
                            deltaDays: 0,
                          });
                        }}
                        onDoubleClick={e => {
                          e.stopPropagation();
                          setQuickEditTaskId(task.id);
                        }}
                        className={`w-[19px] h-[19px] rotate-45 rounded-[3.5px] cursor-grab active:cursor-grabbing shadow-sm transition-transform ${
                          isSelected ? 'ring-2 ring-white ring-offset-2 ring-offset-slate-900 scale-110' : ''
                        } ${isCritical ? 'ring-2 ring-rose-500' : ''} ${
                          isHoveredTarget ? 'ring-2 ring-blue-400 scale-125' : ''
                        }`}
                        style={{ backgroundColor: barColor }}
                        title={`${task.label} (${formatShortDate(start)})`}
                      />

                      {/* Right connector dot to draw dependency */}
                      {!isReadOnly && (
                        <button
                          type="button"
                          onMouseDown={e => {
                            e.stopPropagation();
                            const rect = timelineContentRef.current?.getBoundingClientRect();
                            if (!rect) return;
                            setLinkingState({
                              sourceId: task.id,
                              startX: centerX + 10,
                              startY: topY + ROW_HEIGHT / 2,
                              currX: e.clientX - rect.left,
                              currY: e.clientY - rect.top,
                              hoveredTargetId: null,
                            });
                          }}
                          className="absolute right-0 w-3 h-3 rounded-full bg-white border-2 border-blue-500 opacity-0 group-hover:opacity-100 hover:scale-125 transition-all cursor-crosshair shadow-xs"
                          title="Drag to another task to create dependency"
                        />
                      )}

                      {isDraggingThis && (
                        <div className="absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-mono whitespace-nowrap shadow-lg border border-slate-700 z-40">
                          {formatShortDate(start)}
                        </div>
                      )}
                    </div>
                  );
                }

                // Task Bar
                return (
                  <React.Fragment key={`bar-${task.id}`}>
                    {/* Optional Baseline Ghost Bar */}
                    {hasBaseline && (
                      <div
                        className="absolute rounded-full pointer-events-none z-10 flex items-center"
                        style={{
                          top: `${topY + ROW_HEIGHT - 8}px`,
                          left: `${baseStartX}px`,
                          width: `${baseWidth}px`,
                          height: '4px',
                          backgroundColor: isDark
                            ? 'rgba(148, 163, 184, 0.4)'
                            : 'rgba(100, 116, 139, 0.35)',
                        }}
                        title={`Baseline: ${formatShortDate(task.data.baselineStartDate)} – ${formatShortDate(
                          task.data.baselineEndDate
                        )}`}
                      >
                        {slipDays > 0 && (
                          <span className="ml-full pl-1 text-[9px] font-mono text-rose-500 font-semibold whitespace-nowrap">
                            +{slipDays}d
                          </span>
                        )}
                      </div>
                    )}

                    <div
                      onMouseEnter={() => {
                        if (linkingState && linkingState.sourceId !== task.id) {
                          setLinkingState(prev =>
                            prev ? { ...prev, hoveredTargetId: task.id } : null
                          );
                        }
                      }}
                      onMouseLeave={() => {
                        if (linkingState?.hoveredTargetId === task.id) {
                          setLinkingState(prev =>
                            prev ? { ...prev, hoveredTargetId: null } : null
                          );
                        }
                      }}
                      className="group absolute z-20 flex items-center"
                      style={{
                        top: `${topY + 9}px`,
                        left: `${startX + 2}px`,
                        width: `${barWidth}px`,
                        height: `${ROW_HEIGHT - 18}px`,
                      }}
                    >
                      {/* Main Bar Body */}
                      <div
                        onMouseDown={e => {
                          if (isReadOnly) return;
                          e.stopPropagation();
                          onSelectNode(task.id);
                          onSelectEdge(null);
                          setDragState({
                            taskId: task.id,
                            mode: 'move',
                            startX: e.clientX,
                            origStart: start,
                            origEnd: end,
                            deltaDays: 0,
                          });
                        }}
                        onDoubleClick={e => {
                          e.stopPropagation();
                          setQuickEditTaskId(task.id);
                        }}
                        className={`relative w-full h-full rounded-[6px] overflow-hidden cursor-grab active:cursor-grabbing flex items-center px-2 shadow-xs transition-shadow ${
                          isSelected
                            ? 'ring-2 ring-blue-400 shadow-md'
                            : isHoveredTarget
                            ? 'ring-2 ring-blue-400'
                            : ''
                        } ${isCritical ? 'ring-2 ring-rose-500 shadow-rose-500/30' : ''}`}
                        style={{ backgroundColor: barColor }}
                        title={`${task.label} · ${formatShortDate(start)} – ${formatShortDate(
                          end
                        )} (${durDays}d, ${progress}%)`}
                      >
                        {/* Subtle Progress Fill Overlay */}
                        {progress > 0 && progress < 100 && (
                          <div
                            className="absolute inset-y-0 left-0 bg-black/20 pointer-events-none"
                            style={{ width: `${progress}%` }}
                          />
                        )}

                        {barWidth > 90 && (
                          <span className="relative z-10 text-[11px] font-medium text-white truncate drop-shadow-xs">
                            {task.label}
                          </span>
                        )}
                      </div>

                      {/* Left Resize Handle */}
                      {!isReadOnly && (
                        <div
                          onMouseDown={e => {
                            e.stopPropagation();
                            onSelectNode(task.id);
                            setDragState({
                              taskId: task.id,
                              mode: 'resize-left',
                              startX: e.clientX,
                              origStart: start,
                              origEnd: end,
                              deltaDays: 0,
                            });
                          }}
                          className="absolute left-0 inset-y-0 w-2 cursor-ew-resize opacity-0 group-hover:opacity-100 bg-white/30 rounded-l-[6px]"
                          title="Drag to adjust start date"
                        />
                      )}

                      {/* Right Resize Handle */}
                      {!isReadOnly && (
                        <div
                          onMouseDown={e => {
                            e.stopPropagation();
                            onSelectNode(task.id);
                            setDragState({
                              taskId: task.id,
                              mode: 'resize-right',
                              startX: e.clientX,
                              origStart: start,
                              origEnd: end,
                              deltaDays: 0,
                            });
                          }}
                          className="absolute right-0 inset-y-0 w-2 cursor-ew-resize opacity-0 group-hover:opacity-100 bg-white/30 rounded-r-[6px]"
                          title="Drag to adjust end date"
                        />
                      )}

                      {/* Right Connector Handle for Creating Dependencies */}
                      {!isReadOnly && (
                        <button
                          type="button"
                          onMouseDown={e => {
                            e.stopPropagation();
                            const rect = timelineContentRef.current?.getBoundingClientRect();
                            if (!rect) return;
                            setLinkingState({
                              sourceId: task.id,
                              startX: startX + 2 + barWidth,
                              startY: topY + ROW_HEIGHT / 2,
                              currX: e.clientX - rect.left,
                              currY: e.clientY - rect.top,
                              hoveredTargetId: null,
                            });
                          }}
                          className="absolute -right-2.5 w-3 h-3 rounded-full bg-white border-2 border-blue-500 opacity-0 group-hover:opacity-100 hover:scale-125 transition-all cursor-crosshair shadow-xs z-30"
                          title="Drag to another task to link dependency"
                        />
                      )}

                      {/* Live Drag Date Readout Tooltip */}
                      {isDraggingThis && (
                        <div className="absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-mono tabular-nums whitespace-nowrap shadow-lg border border-slate-700 z-40">
                          {formatShortDate(start)} → {formatShortDate(end)} ({durDays}d)
                        </div>
                      )}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Quick Inline Task Editor Modal/Popover (on Double-Click or Edit button) */}
      {quickEditTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
          onClick={() => setQuickEditTaskId(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className={`w-full max-w-md rounded-xl border shadow-2xl p-4 space-y-3 ${
              isDark
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-center justify-between border-b pb-2.5 border-slate-700/30">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-500" />
                <h3 className="text-sm font-semibold">Edit Timeline Item</h3>
              </div>
              <button
                type="button"
                onClick={() => setQuickEditTaskId(null)}
                className="p-1 rounded hover:bg-slate-700/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Task Title
                </label>
                <input
                  type="text"
                  value={quickEditTask.label}
                  onChange={e => handleUpdateTaskFields(quickEditTask.id, { label: e.target.value })}
                  className={`w-full px-2.5 py-1.5 rounded-lg border focus:outline-none focus:ring-1 focus:ring-blue-500 ${
                    isDark
                      ? 'bg-slate-950 border-slate-700 text-white'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={quickEditTask.data?.startDate || todayIso()}
                    onChange={e =>
                      handleUpdateTaskFields(quickEditTask.id, { startDate: e.target.value })
                    }
                    className={`w-full px-2.5 py-1.5 rounded-lg border font-mono tabular-nums focus:outline-none ${
                      isDark
                        ? 'bg-slate-950 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    End Date
                  </label>
                  <input
                    type="date"
                    disabled={Boolean(
                      quickEditTask.data?.isMilestone || quickEditTask.type === 'gantt-milestone'
                    )}
                    value={
                      quickEditTask.data?.endDate || quickEditTask.data?.startDate || todayIso()
                    }
                    onChange={e =>
                      handleUpdateTaskFields(quickEditTask.id, { endDate: e.target.value })
                    }
                    className={`w-full px-2.5 py-1.5 rounded-lg border font-mono tabular-nums focus:outline-none disabled:opacity-50 ${
                      isDark
                        ? 'bg-slate-950 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Status
                  </label>
                  <select
                    value={normalizeMondayStatus(
                      quickEditTask.data?.status,
                      quickEditTask.data?.progress
                    )}
                    onChange={e =>
                      handleUpdateTaskFields(quickEditTask.id, {
                        status: e.target.value as MondayTaskStatus,
                      })
                    }
                    className={`w-full px-2.5 py-1.5 rounded-lg border focus:outline-none ${
                      isDark
                        ? 'bg-slate-950 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  >
                    <option value="not-started">Not Started</option>
                    <option value="working">Working on it</option>
                    <option value="review">In Review</option>
                    <option value="stuck">Stuck</option>
                    <option value="done">Done</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Owner
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={quickEditTask.data?.assignee || ''}
                      onChange={e =>
                        handleUpdateTaskFields(quickEditTask.id, { assignee: e.target.value })
                      }
                      placeholder="Owner name"
                      className={`w-full pl-8 pr-2.5 py-1.5 rounded-lg border focus:outline-none ${
                        isDark
                          ? 'bg-slate-950 border-slate-700 text-white'
                          : 'bg-slate-50 border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-slate-400 font-medium">Completion Progress</span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-500">
                    {Number(quickEditTask.data?.progress ?? 0)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Number(quickEditTask.data?.progress ?? 0)}
                  onChange={e =>
                    handleUpdateTaskFields(quickEditTask.id, { progress: Number(e.target.value) })
                  }
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(
                      quickEditTask.data?.isMilestone || quickEditTask.type === 'gantt-milestone'
                    )}
                    onChange={e =>
                      handleUpdateTaskFields(quickEditTask.id, { isMilestone: e.target.checked })
                    }
                    className="rounded accent-blue-500"
                  />
                  <span className="font-medium flex items-center gap-1">
                    <Flag className="w-3.5 h-3.5 text-amber-500" />
                    Display as Milestone Diamond
                  </span>
                </label>

                <div className="flex items-center gap-1">
                  {MONDAY_GANTT_PALETTE.slice(0, 5).map(c => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleUpdateTaskFields(quickEditTask.id, { color: c.hex })}
                      className="w-4 h-4 rounded-full cursor-pointer border border-white/20"
                      style={{ backgroundColor: c.hex }}
                      title={c.name}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-700/30">
                <div className="flex items-center gap-1.5">
                  {onInspectNode && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetId = quickEditTask.id;
                        setQuickEditTaskId(null);
                        onInspectNode(targetId);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                        isDark
                          ? 'border-slate-700 hover:bg-slate-800 text-sky-300'
                          : 'border-slate-300 hover:bg-slate-100 text-sky-700'
                      }`}
                      title="Open full OmniMind Inspector (Notes, Sticky Notes, Images & Docs)"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Inspector</span>
                    </button>
                  )}
                  {onOpenChildDiagramModal && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = quickEditTask;
                        setQuickEditTaskId(null);
                        onOpenChildDiagramModal(target);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                        isDark
                          ? 'border-slate-700 hover:bg-slate-800 text-purple-300'
                          : 'border-slate-300 hover:bg-slate-100 text-purple-700'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Sub-Diagrams</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setQuickEditTaskId(null)}
                  className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
