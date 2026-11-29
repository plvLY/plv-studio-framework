import { z } from 'zod';
import {
  STAGE_KEYS,
  changelogTypeSchema,
  dateSchema,
  deliveryFormSchema,
  docIdSchema,
  entryLinkSchema,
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
  visibilitySchema,
} from './common';
import { engineeringContentCategorySchema } from './engineering';

/** 项目集合索引条目。 */
const projectIndexItemSchema = z.strictObject({
  id: nonEmptyString,
  slug: slugSchema,
  title: nonEmptyString,
  summary: nonEmptyString,
  type: projectTypeSchema,
  status: projectStatusSchema,
  featured: z.boolean(),
  visibility: visibilitySchema,
  order: z.number().int().min(1),
  updatedAt: dateSchema,
});

export const projectsIndexSchema = z
  .strictObject({
    schemaVersion: schemaVersionSchema,
    projects: z.array(projectIndexItemSchema),
  })
  .superRefine((index, ctx) => {
    const ids = new Set<string>();
    const slugs = new Set<string>();
    const orders = new Set<number>();

    index.projects.forEach((project, position) => {
      if (ids.has(project.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['projects', position, 'id'],
          message: `项目 id 重复：${project.id}`,
        });
      }
      ids.add(project.id);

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

/** 项目概览：背景、问题、方案、价值、目标用户、范围与验收标准。 */
const overviewSchema = z.strictObject({
  background: nonEmptyString,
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

/** 项目阶段；数组必须恰好六段且顺序固定。 */
export const projectStageSchema = z
  .strictObject({
    id: stageKeySchema,
    name: nonEmptyString,
    status: stageStatusSchema,
    applicable: z.boolean(),
    startedAt: nullableDateSchema,
    completedAt: nullableDateSchema,
    summary: z.string().default(''),
  })
  .superRefine((stage, ctx) => {
    if (!stage.applicable && stage.status !== 'skipped' && stage.status !== 'not_applicable') {
      ctx.addIssue({
        code: 'custom',
        path: ['status'],
        message: 'applicable 为 false 时状态只能是 skipped 或 not_applicable',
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

/** 交付信息。 */
const deliverySchema = z.strictObject({
  form: deliveryFormSchema,
  summary: nonEmptyString,
  version: z.string().min(1).optional(),
  entries: z.array(entryLinkSchema).default([]),
});

/** 关联工程内容。 */
const engineeringRefSchema = z.strictObject({
  category: engineeringContentCategorySchema,
  id: docIdSchema,
});

/** 项目文档元信息。 */
const projectDocumentMetaSchema = z.strictObject({
  id: docIdSchema,
  title: nonEmptyString,
  stage: stageKeySchema,
  order: z.number().int().min(1),
  date: dateSchema,
  summary: z.string().optional(),
  file: z
    .string()
    .regex(
      /^\/projects\/[a-z0-9-]+\/documents\/[a-z0-9-]+\.md$/,
      '文档路径格式应为 /projects/{slug}/documents/{doc-id}.md',
    ),
  visibility: visibilitySchema,
});

export const projectSchema = z
  .strictObject({
    schemaVersion: schemaVersionSchema,
    id: nonEmptyString,
    slug: slugSchema,
    title: nonEmptyString,
    subtitle: z.string().optional(),
    /** 项目编号，用于卡片与档案展示；缺省时回退到 slug 大写。 */
    code: z.string().optional(),
    summary: nonEmptyString,
    description: nonEmptyString,
    type: projectTypeSchema,
    status: projectStatusSchema,
    visibility: visibilitySchema,
    featured: z.boolean(),
    order: z.number().int().min(1),
    techStack: z.array(nonEmptyString).min(1, '至少 1 项技术'),
    tags: z.array(nonEmptyString).default([]),
    owner: nonEmptyString,
    maintainer: nonEmptyString,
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
    const orders = new Set<number>();

    project.documents.forEach((document, index) => {
      if (ids.has(document.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['documents', index, 'id'],
          message: `文档 id 重复：${document.id}`,
        });
      }
      ids.add(document.id);

      if (orders.has(document.order)) {
        ctx.addIssue({
          code: 'custom',
          path: ['documents', index, 'order'],
          message: `文档 order 重复：${document.order}`,
        });
      }
      orders.add(document.order);

      if (!document.file.startsWith(`/projects/${project.slug}/documents/`)) {
        ctx.addIssue({
          code: 'custom',
          path: ['documents', index, 'file'],
          message: '文档路径必须位于当前项目的 documents 目录下',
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
