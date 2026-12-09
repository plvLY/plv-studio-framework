import type {
  ChangelogEntry,
  DocumentMeta,
  Project,
  ProjectChangelog,
  StageKey,
} from './contracts';
import { stageNameOf } from './constants';
import { isApplicablePhase } from './project-status';

/** 按项目 slug 索引的公开文档元信息。 */
export type DocumentsBySlug = Record<string, readonly DocumentMeta[]>;

/**
 * 阶段进度：已完成的适用阶段数 / 全部适用阶段数。
 * skipped 与 not_applicable 不计入适用阶段；只有 completed 计入已完成。
 */
export function calcStageProgress(project: Project): number {
  const applicable = project.stages.filter(isApplicablePhase);

  if (applicable.length === 0) {
    return 0;
  }

  const completed = applicable.filter((stage) => stage.status === 'completed').length;

  return Math.round((completed / applicable.length) * 100);
}

export interface StageProgressInfo {
  /** 已完成的适用阶段数。 */
  completed: number;
  /** 全部适用阶段数。 */
  applicable: number;
  /** 阶段进度百分比。 */
  percent: number;
}

/** 阶段进度的结构化口径，供进度条与说明文案共用。 */
export function stageProgressOf(project: Project): StageProgressInfo {
  const applicable = project.stages.filter(isApplicablePhase);

  const completed = applicable.filter((stage) => stage.status === 'completed').length;

  return {
    completed,
    applicable: applicable.length,
    percent: calcStageProgress(project),
  };
}

export interface CurrentStage {
  id: StageKey;
  name: string;
  /** 阶段序号，从 1 开始。 */
  index: number;
}

/** 当前阶段：优先取进行中的阶段，否则取第一个未完成阶段。 */
export function deriveCurrentStage(project: Project): CurrentStage | null {
  const inProgress = project.stages.find((stage) => stage.status === 'in_progress');

  if (inProgress) {
    return {
      id: inProgress.id,
      name: stageNameOf(inProgress.id),
      index: project.stages.indexOf(inProgress) + 1,
    };
  }

  // 跳过与不适用阶段不作为当前阶段（与生命周期模型一致）。
  const pending = project.stages.find((stage) => stage.status === 'pending');

  if (pending) {
    return {
      id: pending.id,
      name: stageNameOf(pending.id),
      index: project.stages.indexOf(pending) + 1,
    };
  }

  const last = project.stages[project.stages.length - 1];

  return last
    ? { id: last.id, name: stageNameOf(last.id), index: project.stages.length }
    : null;
}

/**
 * 项目最近更新：取 project.updatedAt、最新动态日期、最新公开文档修订日期三者最大值。
 * 文档修订日期取 changes 末条（回退到 date），让「改正文 + 记一条 changes」能更新最近时间。
 * 首页、列表页、详情页、sitemap 共用同一口径。
 */
export function deriveRecentUpdate(
  project: Project,
  changelog: ProjectChangelog | null = null,
  documents: readonly DocumentMeta[] = [],
): string {
  let latest = project.updatedAt;

  changelog?.entries.forEach((entry) => {
    if (entry.date > latest) {
      latest = entry.date;
    }
  });

  documents.forEach((document) => {
    const revisedAt = document.changes?.at(-1)?.date ?? document.date;
    if (revisedAt > latest) {
      latest = revisedAt;
    }
  });

  return latest;
}

export interface Journey {
  /** 起点：项目开始时间与首个阶段开始时间中较早者。 */
  startDate: string;
  currentStage: CurrentStage | null;
  /** 终点：最近更新时间。 */
  recentUpdate: string;
}

/** 项目 0 → 1 历程：起始 → 当前阶段 → 最近更新。 */
export function deriveJourney(
  project: Project,
  changelog: ProjectChangelog | null = null,
  documents: readonly DocumentMeta[] = [],
): Journey {
  const firstStage = project.stages[0];
  const stageStart = firstStage?.startedAt ?? null;
  const startDate = stageStart && stageStart < project.startedAt ? stageStart : project.startedAt;

  return {
    startDate,
    currentStage: deriveCurrentStage(project),
    recentUpdate: deriveRecentUpdate(project, changelog, documents),
  };
}

export interface ProjectStats {
  /** 项目总数：纳入正式项目管理的公开项目数量。 */
  total: number;
  /** 开发中：developing 与 verifying。 */
  developing: number;
  /** 已交付：delivered、operating 与 iterating（已完成约定开发与交付内容）。 */
  delivered: number;
  /** 持续迭代：iterating（已交付后仍在维护或更新）。 */
  iterating: number;
  /** 已归档。 */
  archived: number;
}

/**
 * 项目概览统计：总数、开发中、已交付、持续迭代。
 * 每个项目只有一个当前主状态；「持续迭代」是「已交付」的子集。
 */
export function deriveProjectStats(projects: readonly Project[]): ProjectStats {
  const stats: ProjectStats = {
    total: 0,
    developing: 0,
    delivered: 0,
    iterating: 0,
    archived: 0,
  };

  projects.forEach((project) => {
    if (project.status === 'archived') {
      stats.archived += 1;
      return;
    }

    stats.total += 1;

    if (isActiveProjectStatus(project)) {
      stats.developing += 1;
      return;
    }

    if (
      project.status === 'delivered' ||
      project.status === 'operating' ||
      project.status === 'iterating'
    ) {
      stats.delivered += 1;
    }

    if (project.status === 'iterating') {
      stats.iterating += 1;
    }
  });

  return stats;
}

/**
 * 展示状态：暂缓项目覆盖生命周期派生状态，统一显示 paused。
 * 卡片、徽章、筛选共用这一口径，避免各处分别判断 project.paused。
 */
export function displayStatusOf(project: Project): Project['status'] | 'paused' {
  return project.paused ? 'paused' : project.status;
}

/**
 * 是否属于「在研」侧：规划中、开发中、验证中都算尚未交付的项目。
 * 暂缓项目不算在研；卡片、统计与筛选共用这一口径。
 */
export function isActiveProjectStatus(project: Project): boolean {
  if (project.paused) {
    return false;
  }

  return (
    project.status === 'planning' ||
    project.status === 'developing' ||
    project.status === 'verifying'
  );
}

/** 项目状态所属的筛选分组；暂缓项目单独成组。 */
export type ProjectFilterGroup = 'developing' | 'delivered' | 'iterating' | 'archived' | 'paused';

/**
 * 项目展示状态所属的筛选分组。
 * 传入展示状态（displayStatusOf 的结果），保证筛选与卡片显示一致。
 */
export function filterGroupsOf(status: string): ProjectFilterGroup[] {
  if (status === 'archived') {
    return ['archived'];
  }

  if (status === 'paused') {
    return ['paused'];
  }

  if (status === 'planning' || status === 'developing' || status === 'verifying') {
    return ['developing'];
  }

  if (status === 'iterating') {
    return ['delivered', 'iterating'];
  }

  return ['delivered'];
}

export interface ActiveProject {
  project: Project;
  journey: Journey;
}

/** 在研项目：规划中、开发中、验证中，按最近更新时间倒序。 */
export function deriveActiveProjects(
  projects: readonly Project[],
  changelogs: Record<string, ProjectChangelog> = {},
  documentsBySlug: DocumentsBySlug = {},
): ActiveProject[] {
  return projects
    .filter((project) => isActiveProjectStatus(project))
    .map((project) => ({
      project,
      journey: deriveJourney(
        project,
        changelogs[project.slug] ?? null,
        documentsBySlug[project.slug] ?? [],
      ),
    }))
    .sort((left, right) => right.journey.recentUpdate.localeCompare(left.journey.recentUpdate));
}

export interface ProjectUpdate {
  date: string;
  title: string;
  note: string;
  type: ChangelogEntry['type'];
  version?: string;
  slug: string;
  projectTitle: string;
}

/** 项目动态：跨项目聚合 changelog，按日期倒序。 */
export function deriveProjectUpdates(
  changelogs: Record<string, ProjectChangelog>,
  projects: Record<string, Project>,
  limit?: number,
): ProjectUpdate[] {
  const updates: ProjectUpdate[] = [];

  Object.entries(changelogs).forEach(([slug, changelog]) => {
    const project = projects[slug];

    if (!project) {
      return;
    }

    changelog.entries.forEach((entry) => {
      updates.push({
        date: entry.date,
        title: entry.title,
        note: entry.note,
        type: entry.type,
        version: entry.version ?? undefined,
        slug,
        projectTitle: project.title,
      });
    });
  });

  updates.sort((left, right) => right.date.localeCompare(left.date));

  return typeof limit === 'number' ? updates.slice(0, limit) : updates;
}

/** 首页精选：项目级 featured 标记命中的项目，最多 3 个。 */
export function deriveFeatured(projects: readonly Project[]): Project[] {
  return projects.filter((project) => project.featured).slice(0, 3);
}
