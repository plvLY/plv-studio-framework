import type { DevProgress, DevPhaseProgress, ProgressPhaseConfig } from './contracts';

/**
 * 从开发计划 Markdown 中派生开发进度。
 *
 * 设计约束：
 * - 没有开发计划文档、没有任务表、没有状态列时都返回 null，不抛异常。
 * - in_progress 不计入完成数，与阶段进度口径一致。
 * - 阶段权重来自文档 frontmatter；缺省时按出现的阶段等权。
 */

const TASK_ROW = /^\|\s*([PSM]\d+-\d+)\s*\|/;
const TASK_PHASE = /^([PSM]\d+)-/;

type TaskStatus = 'pending' | 'in_progress' | 'completed';

interface ParsedTask {
  id: string;
  phase: string;
  status: TaskStatus;
}

interface PhaseStat extends DevPhaseProgress {
  weight: number;
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function normalizeStatus(raw: string): TaskStatus {
  const value = raw.trim().toLowerCase();

  if (!value) {
    return 'pending';
  }

  if (/completed|done|完成|已完/.test(value)) {
    return 'completed';
  }

  if (/in[_-]?progress|doing|进行中|进行/.test(value)) {
    return 'in_progress';
  }

  return 'pending';
}

/**
 * 解析开发计划文档正文，返回可展示的开发进度。
 * 任何不满足条件的情况都安静降级为 null，由调用方决定是否隐藏进度条。
 */
export function parseDevProgress(
  body: string,
  phases?: ProgressPhaseConfig[],
): DevProgress | null {
  const lines = body.split(/\r?\n/);
  const tasks = new Map<string, ParsedTask>();
  let statusIndex = -1;

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed.startsWith('|')) {
      continue;
    }

    // 表头：定位「状态」列；老文档没有该列时状态按 pending 处理。
    if (/^\|\s*(?:任务ID|编号)\s*\|/.test(trimmed)) {
      const cells = splitRow(trimmed);
      statusIndex = cells.findIndex((cell) => /状态/.test(cell));
      continue;
    }

    const match = trimmed.match(TASK_ROW);
    if (!match) {
      continue;
    }

    const id = match[1] ?? '';
    const phase = id.match(TASK_PHASE)?.[1] ?? 'OTHER';
    const cells = splitRow(trimmed);
    const status = statusIndex >= 0 ? normalizeStatus(cells[statusIndex] ?? '') : 'pending';

    // 任务 ID 在文档中可能重复出现于说明文字，按首次出现计数。
    if (!tasks.has(id)) {
      tasks.set(id, { id, phase, status });
    }
  }

  if (tasks.size === 0) {
    return null;
  }

  const foundPhases = [...new Set([...tasks.values()].map((task) => task.phase))];
  const selected: PhaseStat[] = (phases && phases.length > 0
    ? phases
    : foundPhases.map((id) => ({ id, weight: 1 }))
  )
    .map((config: ProgressPhaseConfig) => {
      const inPhase = [...tasks.values()].filter((task) => task.phase === config.id);
      const total = inPhase.length;
      const completed = inPhase.filter((task) => task.status === 'completed').length;

      return {
        id: config.id,
        total,
        completed,
        percent: total > 0 ? Math.round((completed / total) * 100) : 0,
        weight: config.weight,
      };
    })
    .filter((phase) => phase.total > 0);

  if (selected.length === 0) {
    return null;
  }

  const totalWeight = selected.reduce((sum, phase) => sum + phase.weight, 0);
  const weighted = selected.reduce(
    (sum, phase) => sum + phase.percent * phase.weight,
    0,
  );

  return {
    percent: Math.round(weighted / totalWeight),
    phases: selected.map((phase) => ({
      id: phase.id,
      total: phase.total,
      completed: phase.completed,
      percent: phase.percent,
    })),
  };
}
