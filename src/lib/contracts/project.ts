import { z } from 'zod';
import {
  STAGE_KEYS,
  changelogTypeSchema,
  dateSchema,
  deliveryFormSchema,
  docIdSchema,
  imagePathSchema,
  linkSchema,
  nonEmptyString,
  nullableDateSchema,
  projectStatusSchema,
  projectTypeSchema,
  schemaVersionSchema,
  slugSchema,
  stageKeySchema,
  stageStatusSchema,
} from './common';
import { engineeringDomainIdSchema } from './engineering';

/**
 * 项目集合索引条目。
 *
 * 索引既是清单也是公开名单：列入的项目才会生成页面，不列入的不上线。
 * 数据仓的原始 JSON 对外可读，所以这里不提供「保密」语义。
 */
const projectIndexItemSchema = z.strictObject({
  slug: slugSchema,
  order: z.number().int().min(1),
});

export const projectsIndexSchema = z
  .strictObject({
    schemaVersion: schemaVersionSchema,
    projects: z.array(projectIndexItemSchema),
  })
  .superRefine((index, ctx) => {
    const slugs = new Set<string>();
    const orders = new Set<number>();

    index.projects.forEach((project, position) => {
      if (slugs.has(project.slug)) {
        ctx.addIssue({
          code: 'custom',
          path: ['projects', position, 'slug'],
          message: `项目 slug 重复：${project.slug}`,
        });
      }
      slugs.add(project.slug);

      if (orders.has(project.order)) {
        ctx.addIssue({
          code: 'custom',
          path: ['projects', position, 'order'],
          message: `项目 order 重复：${project.order}`,
        });
      }
      orders.add(project.order);
    });
  });

/** 项目概览：问题、方案、价值、目标用户、范围与验收标准。 */
const overviewSchema = z.strictObject({
  problem: nonEmptyString,
  solution: nonEmptyString,
  value: nonEmptyString,
  audience: nonEmptyString,
  scope: nonEmptyString,
  goals: z.array(nonEmptyString).min(1, '至少 1 个目标'),
  acceptance: z.array(nonEmptyString).min(1, '至少 1 条验收标准'),
});

/** 核心功能。 */
const featureSchema = z.strictObject({
  title: nonEmptyString,
  summary: nonEmptyString,
});

const decisionSchema = z.strictObject({
  title: nonEmptyString,
  choice: nonEmptyString,
  reason: nonEmptyString,
});

const mermaidDiagramSchema = z.strictObject({
  kind: z.literal('mermaid'),
  source: nonEmptyString,
});

const imageDiagramSchema = z.strictObject({
  kind: z.literal('image'),
  src: imagePathSchema,
  alt: nonEmptyString,
});

export const diagramSchema = z.discriminatedUnion('kind', [
  mermaidDiagramSchema,
  imageDiagramSchema,
]);

const architectureSchema = z.strictObject({
  summary: nonEmptyString,
  diagram: diagramSchema,
  decisions: z.array(decisionSchema).default([]),
});

/**
 * 项目阶段；数组必须恰好六段且顺序固定。
 *
 * 阶段名称由框架的 STAGES 常量按 id 提供，数据里不重复写一遍。
 */
export const projectStageSchema = z
  .strictObject({
    id: stageKeySchema,
    status: stageStatusSchema,
    /** 仅 skipped 阶段需要说明跳过原因；not_applicable 由判断得出，不必写原因。 */
    skipReason: z.string().optional(),
    startedAt: nullableDateSchema,
    completedAt: nullableDateSchema,
    summary: z.string().default(''),
  })
  .superRefine((stage, ctx) => {
    if (stage.status === 'skipped' && !stage.skipReason) {
      ctx.addIssue({
        code: 'custom',
        path: ['skipReason'],
        message: 'skipped 阶段必须写明 skipReason',
      });
    }

    if (stage.status === 'completed' && !stage.completedAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['completedAt'],
        message: 'completed 阶段必须填写 completedAt',
      });
    }

    if (stage.status === 'in_progress' && !stage.startedAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['startedAt'],
        message: 'in_progress 阶段必须填写 startedAt',
      });
    }

    if (stage.status === 'pending') {
      if (stage.startedAt) {
        ctx.addIssue({
          code: 'custom',
          path: ['startedAt'],
          message: 'pending 阶段不能填写 startedAt',
        });
      }

      if (stage.completedAt) {
        ctx.addIssue({
          code: 'custom',
          path: ['completedAt'],
          message: 'pending 阶段不能填写 completedAt',
        });
      }
    }

    if (stage.startedAt && stage.completedAt && stage.completedAt < stage.startedAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['completedAt'],
        message: 'completedAt 不能早于 startedAt',
      });
    }
  });

/** 交付信息；对外链接统一由 links[] 承载。 */
const deliverySchema = z.strictObject({
  form: deliveryFormSchema,
  summary: nonEmptyString,
  version: z.string().min(1).optional(),
});

/** 关联工程内容。 */
const engineeringRefSchema = z.strictObject({
  domain: engineeringDomainIdSchema,
  id: docIdSchema,
});

/** 开发计划阶段权重配置；缺省时按阶段等权。 */
export const progressPhaseSchema = z.strictObject({
  id: z.string().regex(/^[PSM]\d+$/, '阶段 id 应为 P0 / S0 / M1 等形式'),
  weight: z.number().positive(),
});

/** 单个开发阶段的进度统计。 */
export const devPhaseProgressSchema = z.strictObject({
  id: z.string(),
  total: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  percent: z.number().min(0).max(100),
});

/** 由开发计划文档派生的整体进度。 */
export const devProgressSchema = z.strictObject({
  percent: z.number().min(0).max(100),
  phases: z.array(devPhaseProgressSchema),
});

export type ProgressPhaseConfig = z.infer<typeof progressPhaseSchema>;
export type DevPhaseProgress = z.infer<typeof devPhaseProgressSchema>;
export type DevProgress = z.infer<typeof devProgressSchema>;

/** 项目文档 Markdown 的单条变更记录；note 由作者手写。 */
export const documentChangeSchema = z.strictObject({
  date: dateSchema,
  note: nonEmptyString,
});

/**
 * 项目文档元信息。
 *
 * id 与正文文件名同源，展示顺序即数组顺序，不再单独维护 order。
 * 数组本身就是公开文档名单：列入的文档会生成页面，不列入的不上线。
 */
const projectDocumentMetaSchema = z.strictObject({
  id: docIdSchema,
  title: nonEmptyString,
  stage: stageKeySchema,
  date: dateSchema,
  summary: z.string().optional(),
  file: z
    .string()
    .regex(
      /^\/projects\/[a-z0-9-]+\/documents\/[a-z0-9-]+\.md$/,
      '文档路径格式应为 /projects/{slug}/documents/{doc-id}.md',
    ),
  /** 文档展示顺序；缺省为 0，由数据层按 frontmatter 或文件名补全。 */
  order: z.number().int().min(0).optional(),
  /** 文档变更记录；来自正文 frontmatter 的 changes。 */
  changes: z.array(documentChangeSchema).optional(),
  /** 该文档是否为开发进度数据源；缺省 false。 */
  progressSource: z.boolean().optional(),
  /** 计入进度的开发阶段及权重；缺省时按出现的阶段等权。 */
  progressPhases: z.array(progressPhaseSchema).optional(),
});

export const projectSchema = z
  .strictObject({
    schemaVersion: schemaVersionSchema,
    slug: slugSchema,
    title: nonEmptyString,
    subtitle: z.string().optional(),
    /** 项目编号，用于卡片与档案展示；缺省时回退到 slug 大写。 */
    code: z.string().optional(),
    summary: nonEmptyString,
    description: nonEmptyString,
    type: projectTypeSchema,
    status: projectStatusSchema,
    /** 运行期管理属性：由 md 的 paused 原样带入，供卡片/筛选覆盖展示。 */
    paused: z.boolean().default(false),
    pausedAt: dateSchema.optional(),
    pauseReason: z.string().min(1).optional(),
    featured: z.boolean(),
    techStack: z.array(nonEmptyString).min(1, '至少 1 项技术'),
    tags: z.array(nonEmptyString).default([]),
    owner: nonEmptyString,
    /** 维护者；缺省时与 owner 相同，页面不重复渲染同一行。 */
    maintainer: z.string().optional(),
    startedAt: dateSchema,
    releasedAt: nullableDateSchema,
    updatedAt: dateSchema,
    cover: imagePathSchema,
    coverAlt: nonEmptyString,
    /** 卡片预览：auto 用 cover；generic 用通用图示，不展示项目封面。 */
    preview: z.enum(['auto', 'generic']).default('auto'),
    overview: overviewSchema,
    features: z.array(featureSchema).min(1, '至少 1 个核心功能'),
    architecture: architectureSchema,
    stages: z.array(projectStageSchema).length(6, '阶段必须恰好 6 段'),
    delivery: deliverySchema,
    links: z.array(linkSchema).default([]),
    engineeringRefs: z.array(engineeringRefSchema).default([]),
    documents: z.array(projectDocumentMetaSchema).default([]),
    /** 由开发计划文档派生；无数据源时为 null。 */
    developmentProgress: devProgressSchema.nullable().optional(),
  })
  .superRefine((project, ctx) => {
    if (project.updatedAt < project.startedAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['updatedAt'],
        message: 'updatedAt 不能早于 startedAt',
      });
    }

    if (project.releasedAt && project.releasedAt < project.startedAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['releasedAt'],
        message: 'releasedAt 不能早于 startedAt',
      });
    }

    project.stages.forEach((stage, index) => {
      if (stage.id !== STAGE_KEYS[index]) {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'id'],
          message: `第 ${index + 1} 段的 id 应为 ${STAGE_KEYS[index]}`,
        });
      }
    });

    const inProgressCount = project.stages.filter(
      (stage) => stage.status === 'in_progress',
    ).length;

    if (inProgressCount > 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['stages'],
        message: 'in_progress 阶段至多一个',
      });
    }

    const ids = new Set<string>();

    project.documents.forEach((document, index) => {
      if (ids.has(document.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['documents', index, 'id'],
          message: `文档 id 重复：${document.id}`,
        });
      }
      ids.add(document.id);

      if (!document.file.startsWith(`/projects/${project.slug}/documents/`)) {
        ctx.addIssue({
          code: 'custom',
          path: ['documents', index, 'file'],
          message: '文档路径必须位于当前项目的 documents 目录下',
        });
      }

      // 文档 id 与文件名同源，避免同一篇文档有两个名字
      if (!document.file.endsWith(`/${document.id}.md`)) {
        ctx.addIssue({
          code: 'custom',
          path: ['documents', index, 'file'],
          message: `文档 id 与文件名不一致：${document.id}`,
        });
      }
    });
  });

/** 项目动态条目。 */
export const changelogEntrySchema = z.strictObject({
  id: nonEmptyString,
  date: dateSchema,
  title: nonEmptyString,
  type: changelogTypeSchema,
  note: nonEmptyString,
  version: z.string().min(1).nullable().optional(),
});

export const projectChangelogSchema = z
  .strictObject({
    schemaVersion: schemaVersionSchema,
    updatedAt: dateSchema,
    entries: z.array(changelogEntrySchema).default([]),
  })
  .refine((data) => new Set(data.entries.map((entry) => entry.id)).size === data.entries.length, {
    message: '项目动态 id 不能重复',
    path: ['entries'],
  });

export type ProjectsIndex = z.infer<typeof projectsIndexSchema>;
export type ProjectIndexItem = z.infer<typeof projectIndexItemSchema>;
export type Project = z.infer<typeof projectSchema>;
export type ProjectStage = z.infer<typeof projectStageSchema>;
export type ProjectFeature = z.infer<typeof featureSchema>;
export type ProjectOverview = z.infer<typeof overviewSchema>;
export type ProjectDelivery = z.infer<typeof deliverySchema>;
export type EngineeringRef = z.infer<typeof engineeringRefSchema>;
export type ProjectDocumentMeta = z.infer<typeof projectDocumentMetaSchema>;
/** 兼容旧引用名；stage 已由数字改为阶段 id。 */
export type DocumentMeta = ProjectDocumentMeta;
export type Diagram = z.infer<typeof diagramSchema>;
export type ProjectChangelog = z.infer<typeof projectChangelogSchema>;
export type ChangelogEntry = z.infer<typeof changelogEntrySchema>;

/* -------------------------------------------------------------------------- */
/* Markdown 事实源契约                                                         */
/* -------------------------------------------------------------------------- */

/**
 * 项目清单 `projects/index.md` 的 frontmatter。
 *
 * 清单文件只声明契约版本；具体项目由正文表格列出，表格解析在数据层完成。
 */
export const projectsIndexMdSchema = z.strictObject({
  schemaVersion: schemaVersionSchema,
});
export type ProjectsIndexMd = z.infer<typeof projectsIndexMdSchema>;

/**
 * 项目文档 `projects/{slug}/documents/{id}.md` 的 frontmatter。
 *
 * `stage` 是唯一必填语义字段；date / summary / changes 可按模板省略，
 * 数据层会按约定补出缺省值。
 */
export const documentMdSchema = z.strictObject({
  stage: stageKeySchema,
  date: dateSchema.optional(),
  order: z.number().int().min(1).optional(),
  summary: z.string().optional(),
  changes: z.array(documentChangeSchema).min(1, '至少一条变更记录').optional(),
  progressSource: z.boolean().optional(),
  progressPhases: z.array(progressPhaseSchema).optional(),
});
export type DocumentMd = z.infer<typeof documentMdSchema>;
export type DocumentChange = z.infer<typeof documentChangeSchema>;

/** 项目事实 Markdown 中的动态条目；不含 id，由数据层按日期与序号生成。 */
export const projectChangelogMdEntrySchema = z.strictObject({
  date: dateSchema,
  title: nonEmptyString,
  type: changelogTypeSchema,
  note: nonEmptyString,
  version: z.string().min(1).optional(),
});

/**
 * 项目事实 `projects/{slug}/index.md` 的 frontmatter。
 *
 * 只保留作者必须手写的机器字段：类型、日期、封面、阶段与名单。
 * 其余字段由数据层派生：
 * - slug 取目录名，title 取正文 h1，schemaVersion 用当前常量；
 * - status 从六段生命周期推导，作者不写；archived 是管理属性，缺省 false；
 * - overview / features / architecture / delivery 由正文承载，页面直接渲染正文；
 * - subtitle / code / maintainer / tags / preview / coverAlt 均可省略。
 *
 * 这样 frontmatter 不再重复正文内容，作者只写一处。
 */
export const projectMdSchema = z
  .strictObject({
    type: projectTypeSchema,
    /** 归档标记：管理属性，与生命周期分离；缺省 false。 */
    archived: z.boolean().default(false),
    /**
     * 暂缓标记：管理属性，与生命周期分离；缺省 false。
     * 暂时阻断、转去开发其他项目时置 true，阶段与日期全部保留，恢复时删除即可。
     */
    paused: z.boolean().default(false),
    /** 暂缓起始日期；paused 为 true 时建议填写。 */
    pausedAt: dateSchema.optional(),
    /** 暂缓原因，写给读者看。 */
    pauseReason: z.string().min(1).optional(),
    featured: z.boolean(),
    techStack: z.array(nonEmptyString).min(1, '至少 1 项技术'),
    summary: nonEmptyString,
    owner: nonEmptyString,
    startedAt: dateSchema,
    releasedAt: nullableDateSchema,
    cover: imagePathSchema,
    /** 增量书写：只登记有动作的阶段，未写的段由 expandProjectStages 按 pending 补齐。 */
    stages: z.array(projectStageSchema).default([]),
    links: z.array(linkSchema).default([]),
    engineeringRefs: z.array(engineeringRefSchema).default([]),
    documents: z.array(docIdSchema).default([]),
    changelog: z.array(projectChangelogMdEntrySchema).default([]),
  })
  .superRefine((project, ctx) => {
    if (project.archived && project.paused) {
      ctx.addIssue({
        code: 'custom',
        path: ['paused'],
        message: 'archived 与 paused 不能同时为 true：已归档项目无需暂缓标记',
      });
    }

    if (project.releasedAt && project.releasedAt < project.startedAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['releasedAt'],
        message: 'releasedAt 不能早于 startedAt',
      });
    }

    const writtenStageIds = new Set<string>();

    project.stages.forEach((stage, index) => {
      if (writtenStageIds.has(stage.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['stages', index, 'id'],
          message: `阶段 id 重复：${stage.id}`,
        });
      }

      writtenStageIds.add(stage.id);
    });

    const inProgressCount = project.stages.filter(
      (stage) => stage.status === 'in_progress',
    ).length;

    if (inProgressCount > 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['stages'],
        message: 'in_progress 阶段至多一个',
      });
    }

    const docIds = new Set<string>();
    project.documents.forEach((id, index) => {
      if (docIds.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['documents', index],
          message: `文档 id 重复：${id}`,
        });
      }
      docIds.add(id);
    });
  });
export type ProjectMd = z.infer<typeof projectMdSchema>;
export type ProjectChangelogMdEntry = z.infer<typeof projectChangelogMdEntrySchema>;

/**
 * 把增量书写的阶段合并为顺序固定的完整六段。
 *
 * 作者只登记有动作的阶段，也可以整体省略；未写的段按
 * `{ id, status: pending, 日期 null, summary 空 }` 补齐，顺序由
 * STAGE_KEYS 决定，与书写顺序无关。合并结果满足内部六段契约。
 */
export function expandProjectStages(stages: ProjectMd['stages']): ProjectStage[] {
  const written = new Map(stages.map((stage) => [stage.id, stage] as const));

  return STAGE_KEYS.map(
    (id) =>
      written.get(id) ?? {
        id,
        status: 'pending' as const,
        startedAt: null,
        completedAt: null,
        summary: '',
      },
  );
}
