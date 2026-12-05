/**
 * 项目状态派生：生命周期是研发进度的唯一来源，项目状态是构建期计算结果。
 *
 * 作者不在 frontmatter 写 status；归档由管理属性 archived 表达。
 * 本模块是状态判断的唯一实现，页面与统计统一消费 deriveProjectStatus。
 */
import { STAGE_KEYS, type ProjectStage, type ProjectStatus, type StageKey } from './contracts';

/** 阶段是否计入有效阶段：跳过与不适用不参与进度与当前阶段判定。 */
export function isApplicablePhase(phase: ProjectStage): boolean {
  return phase.status !== 'skipped' && phase.status !== 'not_applicable';
}

/** 阶段是否已完成。 */
export function isCompletedPhase(phase: ProjectStage): boolean {
  return phase.status === 'completed';
}

/**
 * 当前有效阶段：
 * 1. 唯一的 in_progress 阶段；
 * 2. 无进行中阶段时，取最后一个 completed 之后的首个有效待执行阶段；
 * 3. 全部适用阶段完成 → iteration；
 * 4. 多个 in_progress → 数据异常。
 */
export function deriveCurrentPhase(phases: readonly ProjectStage[]): ProjectStage | null {
  const active = phases.filter((phase) => phase.status === 'in_progress');

  if (active.length > 1) {
    throw new Error(
      `生命周期数据异常：存在 ${active.length} 个 in_progress 阶段（${active
        .map((phase) => phase.id)
        .join('、')}）`,
    );
  }

  if (active.length === 1) {
    return active[0] ?? null;
  }

  let lastCompletedIndex = -1;
  phases.forEach((phase, index) => {
    if (isCompletedPhase(phase)) {
      lastCompletedIndex = index;
    }
  });

  const next = phases.slice(lastCompletedIndex + 1).find(isApplicablePhase);

  return next ?? phases.find((phase) => phase.id === 'iteration') ?? null;
}

/**
 * 项目状态派生。
 *
 * 优先级：archived > 阶段映射。
 * A1 决策：delivery in_progress 归入 developing——交付未完成前整体仍在开发中。
 * iteration 阶段区分运行与迭代，不引入额外 runtime.mode 字段。
 */
export function deriveProjectStatus(
  phases: readonly ProjectStage[],
  archived = false,
): ProjectStatus {
  if (archived) {
    return 'archived';
  }

  const current = deriveCurrentPhase(phases);

  if (!current) {
    return 'planning';
  }

  if (current.status === 'in_progress') {
    switch (current.id) {
      case 'requirements':
      case 'design':
        return 'planning';
      case 'development':
      case 'delivery':
        return 'developing';
      case 'testing':
        return 'verifying';
      case 'iteration':
        return 'iterating';
    }
  }

  const delivery = phases.find((phase) => phase.id === 'delivery');
  const iteration = phases.find((phase) => phase.id === 'iteration');

  if (delivery?.status === 'completed' && iteration?.status !== 'in_progress') {
    return iteration?.status === 'completed' ? 'operating' : 'delivered';
  }

  if (iteration?.status === 'in_progress') {
    return 'iterating';
  }

  if (iteration?.status === 'completed') {
    return 'operating';
  }

  const index = STAGE_KEYS.indexOf(current.id as StageKey);

  return index >= 0 && index <= 1 ? 'planning' : 'developing';
}
