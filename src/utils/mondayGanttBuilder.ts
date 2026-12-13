/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DiagramEdge, DiagramNode, DiagramPage } from '../types/diagram';

export interface MondayGroupColor {
  id: string;
  name: string;
  hex: string;
  lightBg: string;
}

export const MONDAY_GANTT_PALETTE: MondayGroupColor[] = [
  { id: 'blue', name: 'Cobalt Blue', hex: '#4088fc', lightBg: 'rgba(64, 136, 252, 0.14)' },
  { id: 'purple', name: 'Royal Purple', hex: '#9348e8', lightBg: 'rgba(147, 72, 232, 0.14)' },
  { id: 'emerald', name: 'Forest Green', hex: '#008652', lightBg: 'rgba(0, 134, 82, 0.14)' },
  { id: 'coral', name: 'Coral Red', hex: '#fd6473', lightBg: 'rgba(253, 100, 115, 0.14)' },
  { id: 'amber', name: 'Solar Amber', hex: '#f59e0b', lightBg: 'rgba(245, 158, 11, 0.14)' },
  { id: 'teal', name: 'Ocean Teal', hex: '#0ea5e9', lightBg: 'rgba(14, 165, 233, 0.14)' },
  { id: 'indigo', name: 'Deep Indigo', hex: '#6366f1', lightBg: 'rgba(99, 102, 241, 0.14)' },
  { id: 'rose', name: 'Magenta Rose', hex: '#ec4899', lightBg: 'rgba(236, 72, 153, 0.14)' },
];

export type MondayTaskStatus = 'done' | 'working' | 'stuck' | 'review' | 'not-started';

export const MONDAY_STATUS_META: Record<
  MondayTaskStatus,
  { label: string; color: string; bg: string; textDark: string; textLight: string }
> = {
  done: {
    label: 'Done',
    color: '#00c875',
    bg: 'rgba(0, 200, 117, 0.18)',
    textDark: '#6ee7b7',
    textLight: '#047857',
  },
  working: {
    label: 'Working on it',
    color: '#fdab3d',
    bg: 'rgba(253, 171, 61, 0.18)',
    textDark: '#fcd34d',
    textLight: '#b45309',
  },
  stuck: {
    label: 'Stuck',
    color: '#e2445c',
    bg: 'rgba(226, 68, 92, 0.18)',
    textDark: '#fda4af',
    textLight: '#be123c',
  },
  review: {
    label: 'In Review',
    color: '#a25ddc',
    bg: 'rgba(162, 93, 220, 0.18)',
    textDark: '#d8b4fe',
    textLight: '#7e22ce',
  },
  'not-started': {
    label: 'Not Started',
    color: '#94a3b8',
    bg: 'rgba(148, 163, 184, 0.16)',
    textDark: '#cbd5e1',
    textLight: '#475569',
  },
};

const MS_PER_DAY = 86_400_000;

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoToUtcMs(iso: string | undefined, fallbackIso?: string): number {
  const raw = (iso || fallbackIso || todayIso()).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (match) {
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    const dt = new Date(parsed);
    return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
  }
  const fallback = todayIso().split('-').map(Number);
  return Date.UTC(fallback[0], fallback[1] - 1, fallback[2]);
}

export function formatUtcMsToIso(utcMs: number): string {
  const d = new Date(utcMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysIso(iso: string, deltaDays: number): string {
  return formatUtcMsToIso(parseIsoToUtcMs(iso) + deltaDays * MS_PER_DAY);
}

export function diffDaysIso(startIso: string, endIso: string): number {
  return Math.round((parseIsoToUtcMs(endIso) - parseIsoToUtcMs(startIso)) / MS_PER_DAY);
}

export function formatShortDate(iso: string): string {
  const ms = parseIsoToUtcMs(iso);
  const dt = new Date(ms);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

/**
 * Normalizes legacy/generic status strings into MondayTaskStatus.
 */
export function normalizeMondayStatus(raw?: string, progress?: number): MondayTaskStatus {
  const s = (raw || '').toLowerCase().trim();
  if (s === 'done' || s === 'completed' || s === 'complete') return 'done';
  if (s === 'working' || s === 'in-progress' || s === 'in progress') return 'working';
  if (s === 'stuck' || s === 'blocked' || s === 'overdue') return 'stuck';
  if (s === 'review' || s === 'in-review' || s === 'on-hold') return 'review';
  if (s === 'not-started' || s === 'todo' || s === 'planned') return 'not-started';
  if (typeof progress === 'number') {
    if (progress >= 100) return 'done';
    if (progress > 0) return 'working';
  }
  return 'not-started';
}

/**
 * Computes the Critical Path (zero-slack tasks and critical dependency edges)
 * using forward & backward CPM pass over Finish-to-Start edges.
 */
export function computeMondayCriticalPath(
  tasks: DiagramNode[],
  edges: DiagramEdge[]
): { criticalTaskIds: Set<string>; criticalEdgeIds: Set<string> } {
  const criticalTaskIds = new Set<string>();
  const criticalEdgeIds = new Set<string>();
  if (tasks.length === 0) return { criticalTaskIds, criticalEdgeIds };

  const taskMap = new Map<string, DiagramNode>();
  tasks.forEach(t => taskMap.set(t.id, t));

  const validEdges = edges.filter(e => taskMap.has(e.sourceNodeId) && taskMap.has(e.targetNodeId) && e.sourceNodeId !== e.targetNodeId);
  if (validEdges.length === 0) {
    // Without dependencies, the task ending latest defines the project end
    let maxEnd = -Infinity;
    tasks.forEach(t => {
      const endMs = parseIsoToUtcMs(t.data?.endDate, t.data?.startDate);
      if (endMs > maxEnd) maxEnd = endMs;
    });
    tasks.forEach(t => {
      const endMs = parseIsoToUtcMs(t.data?.endDate, t.data?.startDate);
      if (endMs === maxEnd) criticalTaskIds.add(t.id);
    });
    return { criticalTaskIds, criticalEdgeIds };
  }

  // Forward pass on day indices relative to earliest start
  const minProjectMs = Math.min(...tasks.map(t => parseIsoToUtcMs(t.data?.startDate)));
  const durationDays = new Map<string, number>();
  const es = new Map<string, number>();
  const ef = new Map<string, number>();

  tasks.forEach(t => {
    const startDay = Math.round((parseIsoToUtcMs(t.data?.startDate) - minProjectMs) / MS_PER_DAY);
    const isMilestone = Boolean(t.data?.isMilestone || t.type === 'gantt-milestone');
    const rawDur = isMilestone
      ? 0
      : Math.max(1, diffDaysIso(t.data?.startDate, t.data?.endDate || t.data?.startDate) + 1);
    durationDays.set(t.id, rawDur);
    es.set(t.id, startDay);
    ef.set(t.id, startDay + rawDur);
  });

  // Topological relaxation (handles cycles safely via bounded passes)
  for (let pass = 0; pass < tasks.length; pass++) {
    let changed = false;
    validEdges.forEach(e => {
      const predEf = ef.get(e.sourceNodeId) ?? 0;
      const succEs = es.get(e.targetNodeId) ?? 0;
      const succDur = durationDays.get(e.targetNodeId) ?? 1;
      if (predEf > succEs) {
        es.set(e.targetNodeId, predEf);
        ef.set(e.targetNodeId, predEf + succDur);
        changed = true;
      }
    });
    if (!changed) break;
  }

  const projectFinish = Math.max(...Array.from(ef.values()), 0);
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();

  tasks.forEach(t => {
    const dur = durationDays.get(t.id) ?? 1;
    lf.set(t.id, projectFinish);
    ls.set(t.id, projectFinish - dur);
  });

  for (let pass = 0; pass < tasks.length; pass++) {
    let changed = false;
    validEdges.forEach(e => {
      const succLs = ls.get(e.targetNodeId) ?? projectFinish;
      const predLf = lf.get(e.sourceNodeId) ?? projectFinish;
      const predDur = durationDays.get(e.sourceNodeId) ?? 1;
      if (succLs < predLf) {
        lf.set(e.sourceNodeId, succLs);
        ls.set(e.sourceNodeId, succLs - predDur);
        changed = true;
      }
    });
    if (!changed) break;
  }

  tasks.forEach(t => {
    const slack = (ls.get(t.id) ?? 0) - (es.get(t.id) ?? 0);
    if (slack <= 0) {
      criticalTaskIds.add(t.id);
    }
  });

  validEdges.forEach(e => {
    if (criticalTaskIds.has(e.sourceNodeId) && criticalTaskIds.has(e.targetNodeId)) {
      const predEf = ef.get(e.sourceNodeId) ?? 0;
      const succEs = es.get(e.targetNodeId) ?? 0;
      if (Math.abs(succEs - predEf) <= 1) {
        criticalEdgeIds.add(e.id);
      }
    }
  });

  return { criticalTaskIds, criticalEdgeIds };
}

/**
 * Auto-cascades successor tasks forward when a predecessor finishes on or after
 * a successor's start date, preserving each successor's duration.
 */
export function cascadeMondayDependentTasks(
  changedTaskId: string,
  nodes: DiagramNode[],
  edges: DiagramEdge[]
): DiagramNode[] {
  const cloneMap = new Map<string, DiagramNode>();
  nodes.forEach(n => cloneMap.set(n.id, JSON.parse(JSON.stringify(n))));

  const queue: string[] = [changedTaskId];
  const visited = new Set<string>();
  let guard = 0;

  while (queue.length > 0 && guard < 200) {
    guard++;
    const predId = queue.shift()!;
    if (visited.has(predId)) continue;
    visited.add(predId);

    const pred = cloneMap.get(predId);
    if (!pred) continue;
    const predEnd = pred.data?.endDate || pred.data?.startDate;
    if (!predEnd) continue;

    const outgoing = edges.filter(e => e.sourceNodeId === predId);
    outgoing.forEach(edge => {
      const succ = cloneMap.get(edge.targetNodeId);
      if (!succ) return;
      const succStart = succ.data?.startDate;
      if (!succStart) return;

      const minAllowedStart = addDaysIso(predEnd, 1);
      if (parseIsoToUtcMs(succStart) < parseIsoToUtcMs(minAllowedStart)) {
        const isMilestone = Boolean(succ.data?.isMilestone || succ.type === 'gantt-milestone');
        const durSpan = isMilestone
          ? 0
          : Math.max(0, diffDaysIso(succStart, succ.data?.endDate || succStart));
        succ.data = {
          ...(succ.data || {}),
          startDate: minAllowedStart,
          endDate: addDaysIso(minAllowedStart, durSpan),
          duration: durSpan + 1,
        };
        queue.push(succ.id);
      }
    });
  }

  return nodes.map(n => cloneMap.get(n.id) || n);
}

/**
 * Synchronizes canvas x/y/width/height coordinates for gantt-monday nodes
 * so print exports and generic node bounds remain clean and accurate.
 */
export function syncMondayGanttNodeCoords(nodes: DiagramNode[]): DiagramNode[] {
  const groups = nodes
    .filter(n => n.type === 'gantt-group')
    .sort((a, b) => Number(a.data?.order ?? 0) - Number(b.data?.order ?? 0));
  const tasks = nodes.filter(n => n.type === 'gantt-task' || n.type === 'gantt-milestone');

  if (tasks.length === 0) return nodes;

  const minMs = Math.min(...tasks.map(t => parseIsoToUtcMs(t.data?.startDate)));
  const pxPerDay = 42;
  const startX = 320;
  let currentY = 80;
  const coordMap = new Map<string, { x: number; y: number; width: number; height: number }>();

  const placeTasks = (groupTasks: DiagramNode[]) => {
    const sorted = [...groupTasks].sort(
      (a, b) => Number(a.data?.order ?? 0) - Number(b.data?.order ?? 0)
    );
    sorted.forEach(t => {
      const sMs = parseIsoToUtcMs(t.data?.startDate);
      const eMs = parseIsoToUtcMs(t.data?.endDate, t.data?.startDate);
      const offsetDays = Math.round((sMs - minMs) / MS_PER_DAY);
      const isMilestone = Boolean(t.data?.isMilestone || t.type === 'gantt-milestone');
      const durDays = isMilestone ? 1 : Math.max(1, Math.round((eMs - sMs) / MS_PER_DAY) + 1);
      coordMap.set(t.id, {
        x: startX + offsetDays * pxPerDay,
        y: currentY,
        width: isMilestone ? 34 : Math.max(40, durDays * pxPerDay),
        height: 36,
      });
      currentY += 48;
    });
  };

  groups.forEach(g => {
    const children = tasks.filter(t => t.parentId === g.id);
    const groupStartY = currentY;
    const minChildMs =
      children.length > 0
        ? Math.min(...children.map(c => parseIsoToUtcMs(c.data?.startDate)))
        : minMs;
    const maxChildMs =
      children.length > 0
        ? Math.max(...children.map(c => parseIsoToUtcMs(c.data?.endDate, c.data?.startDate)))
        : minMs + 5 * MS_PER_DAY;
    const offsetDays = Math.round((minChildMs - minMs) / MS_PER_DAY);
    const spanDays = Math.max(1, Math.round((maxChildMs - minChildMs) / MS_PER_DAY) + 1);

    coordMap.set(g.id, {
      x: startX + offsetDays * pxPerDay,
      y: groupStartY,
      width: spanDays * pxPerDay,
      height: 34,
    });
    currentY += 44;
    placeTasks(children);
    currentY += 10;
  });

  const orphanTasks = tasks.filter(t => !t.parentId || !groups.some(g => g.id === t.parentId));
  if (orphanTasks.length > 0) {
    placeTasks(orphanTasks);
  }

  return nodes.map(n => {
    const c = coordMap.get(n.id);
    return c ? { ...n, ...c } : n;
  });
}

/**
 * Generates an authentic Monday.com-style Gantt starter board (Planning, Execution, Launch)
 * with summary phase groups, task bars, a milestone diamond, and stepped dependency arrows.
 */
export function createMondayGanttExamplePage(options?: {
  pageId?: string;
  title?: string;
  parentId?: string;
  description?: string;
}): DiagramPage {
  const ts = Date.now();
  // Anchor Week 1 right before today so the Today marker sits nicely in Week 2
  const baseStart = addDaysIso(todayIso(), -8);

  const planningGroupId = `mg-grp-plan-${ts}`;
  const executionGroupId = `mg-grp-exec-${ts}`;
  const launchGroupId = `mg-grp-launch-${ts}`;

  const t1Id = `mg-task-scope-${ts}`;
  const t2Id = `mg-task-align-${ts}`;
  const m1Id = `mg-mile-plan-${ts}`;
  const t3Id = `mg-task-build-${ts}`;
  const t4Id = `mg-task-coord-${ts}`;
  const t5Id = `mg-task-qa-${ts}`;
  const t6Id = `mg-task-go-${ts}`;

  const rawNodes: DiagramNode[] = [
    // Group 1: Planning (Cobalt Blue)
    {
      id: planningGroupId,
      type: 'gantt-group',
      label: 'Planning',
      x: 320,
      y: 80,
      width: 480,
      height: 34,
      isGroup: true,
      collapsed: false,
      style: {
        fill: 'rgba(64, 136, 252, 0.14)',
        stroke: '#4088fc',
        strokeWidth: 2,
        textColor: '#93c5fd',
        rounded: 8,
      },
      data: {
        color: '#4088fc',
        order: 0,
      },
    },
    {
      id: t1Id,
      type: 'gantt-task',
      parentId: planningGroupId,
      label: 'Define scope and requirements',
      x: 320,
      y: 124,
      width: 210,
      height: 36,
      style: {
        fill: '#4088fc',
        stroke: '#4088fc',
        strokeWidth: 1.5,
        textColor: '#ffffff',
        rounded: 6,
      },
      data: {
        startDate: baseStart,
        endDate: addDaysIso(baseStart, 4),
        baselineStartDate: baseStart,
        baselineEndDate: addDaysIso(baseStart, 4),
        duration: 5,
        progress: 100,
        status: 'done',
        assignee: 'Sarah C.',
        priority: 'high',
        estimatedHours: 32,
        order: 0,
      },
    },
    {
      id: t2Id,
      type: 'gantt-task',
      parentId: planningGroupId,
      label: 'Align on timeline and resources',
      x: 530,
      y: 172,
      width: 210,
      height: 36,
      style: {
        fill: '#4088fc',
        stroke: '#4088fc',
        strokeWidth: 1.5,
        textColor: '#ffffff',
        rounded: 6,
      },
      data: {
        startDate: addDaysIso(baseStart, 5),
        endDate: addDaysIso(baseStart, 9),
        baselineStartDate: addDaysIso(baseStart, 5),
        baselineEndDate: addDaysIso(baseStart, 8),
        duration: 5,
        progress: 80,
        status: 'working',
        assignee: 'Alex M.',
        priority: 'high',
        estimatedHours: 24,
        order: 1,
      },
    },
    {
      id: m1Id,
      type: 'gantt-milestone',
      parentId: planningGroupId,
      label: 'Milestone - planning',
      x: 760,
      y: 220,
      width: 34,
      height: 36,
      style: {
        fill: '#4088fc',
        stroke: '#4088fc',
        strokeWidth: 2,
        textColor: '#ffffff',
        rounded: 4,
      },
      data: {
        startDate: addDaysIso(baseStart, 11),
        endDate: addDaysIso(baseStart, 11),
        baselineStartDate: addDaysIso(baseStart, 10),
        baselineEndDate: addDaysIso(baseStart, 10),
        duration: 1,
        progress: 100,
        isMilestone: true,
        status: 'done',
        assignee: 'Maya R.',
        priority: 'critical',
        estimatedHours: 4,
        order: 2,
      },
    },

    // Group 2: Execution (Royal Purple)
    {
      id: executionGroupId,
      type: 'gantt-group',
      label: 'Execution',
      x: 860,
      y: 278,
      width: 440,
      height: 34,
      isGroup: true,
      collapsed: false,
      style: {
        fill: 'rgba(147, 72, 232, 0.14)',
        stroke: '#9348e8',
        strokeWidth: 2,
        textColor: '#d8b4fe',
        rounded: 8,
      },
      data: {
        color: '#9348e8',
        order: 1,
      },
    },
    {
      id: t3Id,
      type: 'gantt-task',
      parentId: executionGroupId,
      label: 'Build deliverables',
      x: 860,
      y: 322,
      width: 210,
      height: 36,
      style: {
        fill: '#9348e8',
        stroke: '#9348e8',
        strokeWidth: 1.5,
        textColor: '#ffffff',
        rounded: 6,
      },
      data: {
        startDate: addDaysIso(baseStart, 13),
        endDate: addDaysIso(baseStart, 17),
        baselineStartDate: addDaysIso(baseStart, 12),
        baselineEndDate: addDaysIso(baseStart, 16),
        duration: 5,
        progress: 55,
        status: 'working',
        assignee: 'Devon K.',
        priority: 'critical',
        estimatedHours: 64,
        order: 0,
      },
    },
    {
      id: t4Id,
      type: 'gantt-task',
      parentId: executionGroupId,
      label: 'Coordinate cross-team work',
      x: 1070,
      y: 370,
      width: 210,
      height: 36,
      style: {
        fill: '#9348e8',
        stroke: '#9348e8',
        strokeWidth: 1.5,
        textColor: '#ffffff',
        rounded: 6,
      },
      data: {
        startDate: addDaysIso(baseStart, 17),
        endDate: addDaysIso(baseStart, 21),
        baselineStartDate: addDaysIso(baseStart, 17),
        baselineEndDate: addDaysIso(baseStart, 21),
        duration: 5,
        progress: 25,
        status: 'review',
        assignee: 'Priya S.',
        priority: 'medium',
        estimatedHours: 28,
        order: 1,
      },
    },

    // Group 3: Launch (Coral Group + Emerald Launch Bars)
    {
      id: launchGroupId,
      type: 'gantt-group',
      label: 'Launch',
      x: 1310,
      y: 428,
      width: 340,
      height: 34,
      isGroup: true,
      collapsed: false,
      style: {
        fill: 'rgba(253, 100, 115, 0.14)',
        stroke: '#fd6473',
        strokeWidth: 2,
        textColor: '#fda4af',
        rounded: 8,
      },
      data: {
        color: '#008652',
        dotColor: '#fd6473',
        order: 2,
      },
    },
    {
      id: t5Id,
      type: 'gantt-task',
      parentId: launchGroupId,
      label: 'QA sign-off & staging checks',
      x: 1310,
      y: 472,
      width: 170,
      height: 36,
      style: {
        fill: '#008652',
        stroke: '#008652',
        strokeWidth: 1.5,
        textColor: '#ffffff',
        rounded: 6,
      },
      data: {
        startDate: addDaysIso(baseStart, 23),
        endDate: addDaysIso(baseStart, 26),
        baselineStartDate: addDaysIso(baseStart, 23),
        baselineEndDate: addDaysIso(baseStart, 26),
        duration: 4,
        progress: 0,
        status: 'not-started',
        assignee: 'Jordan L.',
        priority: 'high',
        estimatedHours: 20,
        order: 0,
      },
    },
    {
      id: t6Id,
      type: 'gantt-task',
      parentId: launchGroupId,
      label: 'Production release & handoff',
      x: 1480,
      y: 520,
      width: 170,
      height: 36,
      style: {
        fill: '#008652',
        stroke: '#008652',
        strokeWidth: 1.5,
        textColor: '#ffffff',
        rounded: 6,
      },
      data: {
        startDate: addDaysIso(baseStart, 26),
        endDate: addDaysIso(baseStart, 29),
        baselineStartDate: addDaysIso(baseStart, 26),
        baselineEndDate: addDaysIso(baseStart, 29),
        duration: 4,
        progress: 0,
        status: 'not-started',
        assignee: 'Release Team',
        priority: 'critical',
        estimatedHours: 16,
        order: 1,
      },
    },
  ];

  const edges: DiagramEdge[] = [
    {
      id: `mg-edge-1-${ts}`,
      sourceNodeId: t1Id,
      targetNodeId: t2Id,
      sourceAnchor: 'right',
      targetAnchor: 'left',
      label: 'FS',
      type: 'orthogonal',
      lineStyle: 'solid',
      markerStart: 'none',
      markerEnd: 'arrow',
      color: '#64748b',
      strokeWidth: 1.75,
    },
    {
      id: `mg-edge-2-${ts}`,
      sourceNodeId: t2Id,
      targetNodeId: m1Id,
      sourceAnchor: 'right',
      targetAnchor: 'top',
      label: 'FS',
      type: 'orthogonal',
      lineStyle: 'solid',
      markerStart: 'none',
      markerEnd: 'arrow',
      color: '#64748b',
      strokeWidth: 1.75,
    },
    {
      id: `mg-edge-3-${ts}`,
      sourceNodeId: m1Id,
      targetNodeId: t3Id,
      sourceAnchor: 'right',
      targetAnchor: 'left',
      label: 'FS',
      type: 'orthogonal',
      lineStyle: 'solid',
      markerStart: 'none',
      markerEnd: 'arrow',
      color: '#64748b',
      strokeWidth: 1.75,
    },
    {
      id: `mg-edge-4-${ts}`,
      sourceNodeId: t3Id,
      targetNodeId: t4Id,
      sourceAnchor: 'right',
      targetAnchor: 'left',
      label: 'FS',
      type: 'orthogonal',
      lineStyle: 'solid',
      markerStart: 'none',
      markerEnd: 'arrow',
      color: '#64748b',
      strokeWidth: 1.75,
    },
    {
      id: `mg-edge-5-${ts}`,
      sourceNodeId: t4Id,
      targetNodeId: t5Id,
      sourceAnchor: 'right',
      targetAnchor: 'left',
      label: 'FS',
      type: 'orthogonal',
      lineStyle: 'solid',
      markerStart: 'none',
      markerEnd: 'arrow',
      color: '#64748b',
      strokeWidth: 1.75,
    },
    {
      id: `mg-edge-6-${ts}`,
      sourceNodeId: t5Id,
      targetNodeId: t6Id,
      sourceAnchor: 'right',
      targetAnchor: 'left',
      label: 'FS',
      type: 'orthogonal',
      lineStyle: 'solid',
      markerStart: 'none',
      markerEnd: 'arrow',
      color: '#64748b',
      strokeWidth: 1.75,
    },
  ];

  return {
    id: options?.pageId || `page-gantt-monday-${ts}`,
    title: options?.title || 'Project Roadmap (Monday Gantt)',
    diagramType: 'gantt-monday',
    parentId: options?.parentId,
    description:
      options?.description ||
      'Interactive Monday.com-style Gantt board with phase summary spans, drag-to-reschedule bars, milestone diamonds, stepped dependencies, critical path, and baseline comparison.',
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: syncMondayGanttNodeCoords(rawNodes),
    edges,
  };
}
