import { z } from 'zod';
import { dateSchema, docIdSchema, nonEmptyString, schemaVersionSchema } from './common';

/** 拥有分类列表页与详情页的四类内容。 */
export const ENGINEERING_CONTENT_CATEGORIES = ['workflows', 'models', 'practices', 'standards'] as const;

export const engineeringContentCategorySchema = z.enum(ENGINEERING_CONTENT_CATEGORIES);

export const engineeringStatusSchema = z.enum(['draft', 'published', 'archived']);

const engineeringHrefSchema = z
  .string()
  .regex(/^\/engineering(?:\/[a-z0-9-]+)*\/$/, '工程链接必须是以 /engineering/ 开头的站内路径');

/** 工程首页的分类卡片（数量与文案由数据驱动）。 */
const categorySchema = z.strictObject({
  id: z
    .string()
    .min(2, '分类 id 至少 2 个字符')
    .max(32, '分类 id 最多 32 个字符')
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '分类 id 只能使用小写字母、数字和连字符'),
  name: nonEmptyString,
  nameEn: nonEmptyString,
  summary: nonEmptyString,
  href: engineeringHrefSchema,
  order: z.number().int().min(1),
  /**
   * 该分类在首页分区展示的条数。
   *
   * 精选不再逐篇标记，而是取分类内 order 升序的前 N 篇：
   * 新增内容只需决定 order，无需额外决定「是否进首页精选」。
   */
  featuredLimit: z.number().int().min(1).max(10).default(2),
});

/**
 * 流程类内容的一个步骤。
 *
 * 只保留标题：步骤说明写在正文里，索引不再重复维护一份摘要。
 */
const stepSchema = z.strictObject({
  title: nonEmptyString,
});

/**
 * 一条内容变更记录。
 *
 * 变更记录是动态流的唯一来源：页面上的「变更记录」由内容自带的 changes 派生，
 * 不再单独维护一份动态文件。
 */
const changeSchema = z.strictObject({
  date: dateSchema,
  note: nonEmptyString,
});

const itemSchema = z
  .strictObject({
    id: docIdSchema,
    title: nonEmptyString,
    category: engineeringContentCategorySchema,
    summary: nonEmptyString,
    path: z
      .string()
      .regex(/^(?:[a-z0-9-]+\/)+[a-z0-9-]+\.md$/, '内容路径应为 {category}/{file}.md'),
    status: engineeringStatusSchema,
    order: z.number().int().min(1),
    /** 适用范围标签，说明该内容约束或服务于什么范围。 */
    scope: z.string().optional(),
    /** 流程类内容的步骤，用于首页时间线预览。 */
    steps: z.array(stepSchema).default([]),
    /** 模型类内容的结构要点，用于卡片内的结构示意。 */
    highlights: z.array(nonEmptyString).default([]),
    /**
     * 内容变更记录，按日期升序。
     *
     * 只改内容不新增记录，就不算一次发布级变更：
     * 动态流不出现该次修订，内容最近更新时间也不变。
     */
    changes: z.array(changeSchema).min(1, '至少记录一条变更'),
  })
  .superRefine((item, ctx) => {
    if (!item.path.startsWith(`${item.category}/`)) {
      ctx.addIssue({
        code: 'custom',
        path: ['path'],
        message: `内容路径必须位于 ${item.category}/ 目录下`,
      });
    }

    item.changes.forEach((change, position) => {
      const previous = item.changes[position - 1];

      if (previous && change.date < previous.date) {
        ctx.addIssue({
          code: 'custom',
          path: ['changes', position, 'date'],
          message: '变更记录必须按日期升序排列',
        });
      }
    });
  })
  .transform((item) => ({
    ...item,
    /**
     * 最近更新时间由最后一条变更记录推导。
     *
     * 不在数据中手填，避免「改了正文忘了改日期」造成两份日期不一致。
     */
    updatedAt: item.changes[item.changes.length - 1].date,
  }));

export const engineeringIndexSchema = z
  .strictObject({
    schemaVersion: schemaVersionSchema,
    /** 工程体系简介，用于首页 Engineering Preview。 */
    intro: z.string().optional(),
    categories: z.array(categorySchema).min(1, '至少 1 个分类'),
    items: z.array(itemSchema).default([]),
  })
  .superRefine((index, ctx) => {
    const categoryIds = new Set<string>();
    const categoryOrders = new Set<number>();

    index.categories.forEach((category, position) => {
      if (categoryIds.has(category.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['categories', position, 'id'],
          message: `分类 id 重复：${category.id}`,
        });
      }
      categoryIds.add(category.id);

      if (categoryOrders.has(category.order)) {
        ctx.addIssue({
          code: 'custom',
          path: ['categories', position, 'order'],
          message: `分类卡片 order 重复：${category.order}`,
        });
      }
      categoryOrders.add(category.order);
    });

    ENGINEERING_CONTENT_CATEGORIES.forEach((categoryId) => {
      if (!categoryIds.has(categoryId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['categories'],
          message: `缺少内容分类：${categoryId}`,
        });
      }
    });

    const ids = new Set<string>();
    const paths = new Set<string>();
    const orderByCategory = new Map<string, Set<number>>();

    index.items.forEach((item, position) => {
      if (ids.has(item.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', position, 'id'],
          message: `内容 id 重复：${item.id}`,
        });
      }
      ids.add(item.id);

      if (paths.has(item.path)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', position, 'path'],
          message: `内容路径重复：${item.path}`,
        });
      }
      paths.add(item.path);

      const orders = orderByCategory.get(item.category) ?? new Set<number>();

      if (orders.has(item.order)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', position, 'order'],
          message: `${item.category} 分类内 order 重复：${item.order}`,
        });
      }

      orders.add(item.order);
      orderByCategory.set(item.category, orders);
    });
  });

export type EngineeringCategory = z.infer<typeof categorySchema>;
export type EngineeringChange = z.infer<typeof changeSchema>;
export type EngineeringItem = z.infer<typeof itemSchema>;
export type EngineeringIndex = z.infer<typeof engineeringIndexSchema>;
export type EngineeringStatus = z.infer<typeof engineeringStatusSchema>;

/* -------------------------------------------------------------------------- */
/* Markdown 事实源契约                                                         */
/* -------------------------------------------------------------------------- */

/**
 * 工程清单 `engineering/index.md` 的 frontmatter。
 *
 * 只承载分类配置与体系简介；具体内容由正文表格登记（`分类/id` 行），
 * 表格解析在数据层完成，登记即发布。
 */
export const engineeringIndexMdSchema = z.strictObject({
  schemaVersion: schemaVersionSchema,
  intro: z.string().optional(),
  categories: z.array(categorySchema).min(1, '至少 1 个分类'),
});
export type EngineeringIndexMd = z.infer<typeof engineeringIndexMdSchema>;

/**
 * 工程内容 `engineering/{category}/{id}.md` 的 frontmatter。
 *
 * 元数据随文档走：id 取文件名、category 取目录名、title 取正文 h1、
 * order 取清单行序，均不在 frontmatter 重复。
 * `changes` 是动态流的唯一来源，至少一条。
 */
export const engineeringContentMdSchema = z.strictObject({
  summary: z.string().optional(),
  scope: z.string().optional(),
  /** 流程类内容的步骤标题；说明写在正文里。 */
  steps: z.array(z.string().min(1)).default([]),
  /** 模型类内容的结构要点；构建期校验必须出现在正文中。 */
  highlights: z.array(nonEmptyString).default([]),
  changes: z.array(changeSchema).min(1, '至少记录一条变更'),
});
export type EngineeringContentMd = z.infer<typeof engineeringContentMdSchema>;
