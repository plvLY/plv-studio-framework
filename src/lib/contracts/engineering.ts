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
  /** 横跨两列的重点卡片。 */
  wide: z.boolean().optional(),
});

const stepSchema = z.strictObject({
  title: nonEmptyString,
  summary: z.string().optional(),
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
    /**
     * 是否为首页精选。
     *
     * 精选集是首页各分区的展示口径，分类页仍展示该分类的全部内容，
     * 两者分工由此字段保证：同一分类下既有精选也有非精选时，
     * 首页只露精选、分类页给全量。
     */
    featured: z.boolean().default(false),
    order: z.number().int().min(1),
    updatedAt: dateSchema,
    /** 适用范围标签，说明该内容约束或服务于什么范围。 */
    scope: z.string().optional(),
    /** 流程类内容的步骤，用于首页时间线预览。 */
    steps: z.array(stepSchema).default([]),
    /** 模型类内容的结构要点，用于卡片内的结构示意。 */
    highlights: z.array(nonEmptyString).default([]),
  })
  .superRefine((item, ctx) => {
    if (!item.path.startsWith(`${item.category}/`)) {
      ctx.addIssue({
        code: 'custom',
        path: ['path'],
        message: `内容路径必须位于 ${item.category}/ 目录下`,
      });
    }
  });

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
    const featuredByCategory = new Map<string, number>();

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

      if (item.featured) {
        featuredByCategory.set(item.category, (featuredByCategory.get(item.category) ?? 0) + 1);
      }
    });

    // 精选集是首页分区的唯一展示口径：某分类若一篇精选都没有，
    // 首页会退化成全量展示，与分类页完全重合。
    ENGINEERING_CONTENT_CATEGORIES.forEach((categoryId) => {
      const total = index.items.filter((item) => item.category === categoryId).length;

      if (total > 0 && !featuredByCategory.get(categoryId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items'],
          message: `分类 ${categoryId} 没有任何精选内容，首页分区会退化为全量展示`,
        });
      }
    });
  });

const updateSchema = z.strictObject({
  id: docIdSchema,
  title: nonEmptyString,
  summary: nonEmptyString,
  date: dateSchema,
  category: engineeringContentCategorySchema,
  /** 对应内容入口；不填则只展示动态本身。 */
  href: engineeringHrefSchema.optional(),
});

export const engineeringUpdatesSchema = z
  .strictObject({
    schemaVersion: schemaVersionSchema,
    updates: z.array(updateSchema).default([]),
  })
  .refine((data) => new Set(data.updates.map((update) => update.id)).size === data.updates.length, {
    message: '工程动态 id 不能重复',
    path: ['updates'],
  });

export type EngineeringCategory = z.infer<typeof categorySchema>;
export type EngineeringItem = z.infer<typeof itemSchema>;
export type EngineeringIndex = z.infer<typeof engineeringIndexSchema>;
export type EngineeringUpdate = z.infer<typeof updateSchema>;
export type EngineeringUpdates = z.infer<typeof engineeringUpdatesSchema>;
export type EngineeringStatus = z.infer<typeof engineeringStatusSchema>;
