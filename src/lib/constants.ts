import type {
  ChangelogType,
  DeliveryForm,
  LinkType,
  ProjectStatus,
  ProjectType,
  StageStatus,
} from './contracts';

// 六段阶段与阶段名称以契约为唯一来源，避免页面各自维护。
export { STAGES, STAGE_KEYS, stageNameOf } from './contracts';
export type { StageKey } from './contracts';

/** 项目状态展示文案；状态由生命周期派生，paused 是管理属性覆盖展示。 */
export const PROJECT_STATUS_LABELS: Record<ProjectStatus | 'paused', string> = {
  planning: '规划中',
  developing: '开发中',
  verifying: '验证中',
  delivered: '已交付',
  operating: '运行中',
  iterating: '持续迭代',
  archived: '已归档',
  /** 暂缓：管理属性 paused 覆盖展示，不是生命周期派生状态。 */
  paused: '暂缓',
};

/** 项目类型展示文案。 */
export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  web: 'Web 应用',
  agent: 'Agent',
  tool: '工具',
  software: '软件',
  other: '其他',
};

/** 交付形态展示文案。 */
export const DELIVERY_FORM_LABELS: Record<DeliveryForm, string> = {
  web_deployment: 'Web 部署应用',
  local_application: '本地运行软件',
  agent_api: 'Agent / API 服务',
  software_package: '软件包',
  source_code: '源代码',
  other: '其他交付方式',
};

/** 阶段状态展示文案。 */
export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  completed: '已完成',
  in_progress: '进行中',
  pending: '待开始',
  skipped: '已跳过',
  not_applicable: '不适用',
};

/** 项目动态类型展示文案。 */
export const CHANGELOG_TYPE_LABELS: Record<ChangelogType, string> = {
  'project-start': '项目启动',
  'stage-completed': '阶段完成',
  'feature-release': '核心功能发布',
  'version-update': '版本更新',
  'architecture-change': '技术架构调整',
  delivery: '项目交付',
  'issue-resolved': '重要问题解决',
};

/** 外部链接类型展示文案。 */
export const LINK_TYPE_LABELS: Record<LinkType, string> = {
  live: '线上地址',
  repo: '源码仓库',
  doc: '文档',
  design: '设计稿',
  download: '下载',
};

export interface SiteNavItem {
  href: string;
  label: string;
}

/** 全站主导航，Header / Footer / MobileNav 共用。 */
export const SITE_NAV_ITEMS: readonly SiteNavItem[] = [
  { href: '/', label: '首页' },
  { href: '/projects/', label: '项目' },
  { href: '/engineering/', label: '工程' },
  { href: '/about/', label: '关于' },
];

/** 判断导航项是否为当前页；/projects/{slug}/ 归属 Projects。 */
export function isNavItemActive(href: string, pathname: string): boolean {
  if (href === '/') {
    return pathname === '/';
  }

  return pathname === href || pathname.startsWith(href);
}
