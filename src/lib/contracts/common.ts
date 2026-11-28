import { z } from 'zod';

/** 当前契约版本；项目模块使用 2.0，其余模块保持 1.0。 */
export const SCHEMA_VERSION = '2.0';

/** 同时接受 1.x 与 2.x，便于不同模块分批升级。 */
export const schemaVersionSchema = z
  .string()
  .regex(/^[12]\.\d+$/, '仅支持 1.x 或 2.x 契约版本');

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const slugSchema = z
  .string()
  .min(2, 'slug 至少 2 个字符')
  .max(32, 'slug 最多 32 个字符')
  .regex(SLUG_PATTERN, 'slug 只能使用小写字母、数字和连字符');

export const docIdSchema = z
  .string()
  .min(1, '文档 id 不能为空')
  .max(64, '文档 id 最多 64 个字符')
  .regex(SLUG_PATTERN, '文档 id 只能使用小写字母、数字和连字符');

export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, '日期无效');

export const nullableDateSchema = dateSchema.nullable();

export const datetimeSchema = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), '时间无效')
  .refine((value) => /(?:Z|[+-]\d{2}:\d{2})$/.test(value), '时间需包含时区');

export const nonEmptyString = z.string().min(1, '不能为空');

export const httpsUrlSchema = z.string().refine((value) => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}, '链接必须是合法的 https 地址');

export const socialUrlSchema = z.string().refine((value) => {
  if (value.startsWith('mailto:')) {
    return true;
  }

  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}, '链接必须使用 https 或 mailto');

export const imagePathSchema = z
  .string()
  .regex(/^\/images\/.+/, '图片路径需以 /images/ 开头');

/** 项目状态：单一当前状态，独立于项目阶段。 */
export const projectStatusSchema = z.enum([
  'planning',
  'developing',
  'validating',
  'delivered',
  'running',
  'iterating',
  'archived',
]);

/** 项目类型。 */
export const projectTypeSchema = z.enum(['web', 'agent', 'tool', 'software', 'other']);

/** 交付形态：项目最终以什么形式被使用。 */
export const deliveryFormSchema = z.enum([
  'web_deployment',
  'local_application',
  'agent_api',
  'software_package',
  'source_code',
  'other',
]);

/** 阶段状态：允许显式表达跳过与不适用。 */
export const stageStatusSchema = z.enum([
  'completed',
  'in_progress',
  'pending',
  'skipped',
  'not_applicable',
]);

/** 六段固定阶段，顺序不可变。 */
export const STAGE_KEYS = [
  'requirements',
  'design',
  'development',
  'testing',
  'delivery',
  'iteration',
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

export const stageKeySchema = z.enum(STAGE_KEYS);

export const STAGES: ReadonlyArray<{ id: StageKey; name: string }> = [
  { id: 'requirements', name: '需求分析' },
  { id: 'design', name: '方案设计' },
  { id: 'development', name: '开发实现' },
  { id: 'testing', name: '测试验证' },
  { id: 'delivery', name: '交付验收' },
  { id: 'iteration', name: '运行与迭代' },
];

export function stageNameOf(key: StageKey): string {
  return STAGES.find((stage) => stage.id === key)?.name ?? key;
}

export const linkTypeSchema = z.enum(['live', 'repo', 'doc', 'design', 'download']);

export const linkSchema = z.strictObject({
  type: linkTypeSchema,
  label: nonEmptyString,
  url: httpsUrlSchema,
});

/** 交付入口只要求 label + https 地址。 */
export const entryLinkSchema = z.strictObject({
  label: nonEmptyString,
  url: httpsUrlSchema,
});

export const visibilitySchema = z.enum(['public', 'private', 'unlisted']);

export const themeModeSchema = z.enum(['light', 'dark', 'system']);

export const evidenceTypeSchema = z.enum(['case', 'doc', 'repo', 'release']);

/** 项目动态类型。 */
export const changelogTypeSchema = z.enum([
  'project-start',
  'stage-completed',
  'feature-release',
  'version-update',
  'architecture-change',
  'delivery',
  'issue-resolved',
]);

export const SKILL_TAB_KEYS = ['backend', 'frontend', 'ai', 'engineering'] as const;

export type SkillTabKey = (typeof SKILL_TAB_KEYS)[number];

export const skillTabKeySchema = z.enum(SKILL_TAB_KEYS);

export type ProjectStatus = z.infer<typeof projectStatusSchema>;
export type ProjectType = z.infer<typeof projectTypeSchema>;
export type DeliveryForm = z.infer<typeof deliveryFormSchema>;
export type StageStatus = z.infer<typeof stageStatusSchema>;
export type LinkType = z.infer<typeof linkTypeSchema>;
export type Visibility = z.infer<typeof visibilitySchema>;
export type ThemeMode = z.infer<typeof themeModeSchema>;
export type ChangelogType = z.infer<typeof changelogTypeSchema>;
