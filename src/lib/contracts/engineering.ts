import { z } from 'zod';
import { dateSchema, docIdSchema, nonEmptyString, schemaVersionSchema } from './common';

/**
 * 冻结的四个一级领域 id。
 *
 * 仅用于契约校验（清单必须恰好登记这四个领域），
 * 不用于路由生成与页面渲染——那些一律来自数据仓库的 domains 配置。
 */
export const ENGINEERING_DOMAIN_IDS = [
  'product-project',
  'software-design',
  'ai-agent',
  'quality-delivery',
] as const;

export const engineeringDomainIdSchema = z.enum(ENGINEERING_DOMAIN_IDS);

export const engineeringStatusSchema = z.enum(['draft', 'published', 'archived']);

const engineeringHrefSchema = z
  .string()
  .regex(/^\/engineering(?:\/[a-z0-9-]+)*\/$/, '工程链接必须是以 /engineering/ 开头的站内路径');

/** 领域 id 采用英文 slug（不含数字前缀），顺序由 order 字段承担。 */
const domainIdSchema = z
  .string()
  .min(2, '领域 id 至少 2 个字符')
  .max(32, '领域 id 最多 32 个字符')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '领域 id 只能使用小写字母、数字和连字符');

/** 工程首页的领域卡片（数量与文案由数据驱动）。 */
const domainSchema = z.strictObject({
  id: domainIdSchema,
  /** 两位零填充字符串，例如 "01"；排序使用 localeCompare。 */
  order: z.string().regex(/^\d{2}$/, '领域 order 必须是两位数字字符串'),
  nameZh: nonEmptyString,
  nameEn: nonEmptyString,
  summary: nonEmptyString,
  href: engineeringHrefSchema,
  /**
   * 该领域在首页分区展示的条数。
   * 取领域内 order 升序的前 N 篇，新增内容只需决定 order。
   */
  featuredLimit: z.number().int().min(1).max(10).default(2),
});

/** 一条内容变更记录：动态流的唯一来源。 */
const changeSchema = z.strictObject({
  date: dateSchema,
  note: nonEmptyString,
});

const itemSchema = z
  .strictObject({
    id: docIdSchema,
    title: nonEmptyString,
    domain: engineeringDomainIdSchema,
    summary: nonEmptyString,
    /** 2~4 段：{domain}/{topic}/[subtopic]/{id}.md */
    path: z
      .string()
      .regex(
        /^(?:[a-z0-9-]+\/){1,3}[a-z0-9-]+\.md$/,
        '内容路径应为 2~4 段英文 slug：{domain}/{topic}/[subtopic]/{id}.md',
      ),
    status: engineeringStatusSchema,
    /** 内容条目的顺序来自清单行序，是数字；与领域的字符串 order 是两套口径。 */
    order: z.number().int().min(1),
    /** 适用范围标签。 */
    scope: z.string().optional(),
    /** 二级 / 三级领域，由路径中间段派生，仅用于展示，不进入 URL。 */
    topics: z.array(z.string()).default([]),
    changes: z.array(changeSchema).min(1, '至少记录一条变更'),
  })
  .superRefine((item, ctx) => {
    const segments = item.path.replace(/\.md$/, '').split('/');

    if (segments[0] !== item.domain) {
      ctx.addIssue({
        code: 'custom',
        path: ['path'],
        message: `内容路径必须以 ${item.domain}/ 开头`,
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
    /** 最近更新时间由最后一条变更记录推导，不在数据中手填。 */
    updatedAt: item.changes[item.changes.length - 1].date,
  }));

export const engineeringIndexSchema = z
  .strictObject({
    schemaVersion: schemaVersionSchema,
    intro: z.string().optional(),
    domains: z.array(domainSchema).min(1, '至少 1 个领域'),
    items: z.array(itemSchema).default([]),
  })
  .superRefine((index, ctx) => {
    const domainIds = new Set<string>();
    const domainOrders = new Set<string>();

    index.domains.forEach((domain, position) => {
      if (domainIds.has(domain.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['domains', position, 'id'],
          message: `领域 id 重复：${domain.id}`,
        });
      }
      domainIds.add(domain.id);

      if (domainOrders.has(domain.order)) {
        ctx.addIssue({
          code: 'custom',
          path: ['domains', position, 'order'],
          message: `领域 order 重复：${domain.order}`,
        });
      }
      domainOrders.add(domain.order);
    });

    if (index.domains.length !== ENGINEERING_DOMAIN_IDS.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['domains'],
        message: `必须恰好登记 ${ENGINEERING_DOMAIN_IDS.length} 个领域`,
      });
    }

    ENGINEERING_DOMAIN_IDS.forEach((domainId) => {
      if (!domainIds.has(domainId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['domains'],
          message: `缺少领域：${domainId}`,
        });
      }
    });

    const ids = new Set<string>();
    const paths = new Set<string>();
    const orderByDomain = new Map<string, Set<number>>();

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

      const orders = orderByDomain.get(item.domain) ?? new Set<number>();

      if (orders.has(item.order)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', position, 'order'],
          message: `${item.domain} 领域内 order 重复：${item.order}`,
        });
      }

      orders.add(item.order);
      orderByDomain.set(item.domain, orders);
    });
  });

export type EngineeringDomain = z.infer<typeof domainSchema>;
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
 * 只承载领域配置与体系简介；具体内容由正文表格登记（`领域/二级/[三级]/id` 行），
 * 表格允许 0 行——此时工程模块只有领域骨架，页面显示友好空状态。
 */
export const engineeringIndexMdSchema = z.strictObject({
  schemaVersion: schemaVersionSchema,
  intro: z.string().optional(),
  domains: z.array(domainSchema).min(1, '至少 1 个领域'),
});
export type EngineeringIndexMd = z.infer<typeof engineeringIndexMdSchema>;

/**
 * 工程内容 `engineering/{domain}/{topic}/[subtopic]/{id}.md` 的 frontmatter。
 *
 * id 取文件名末段、domain 取首段、topics 取中间段、title 取正文 h1、
 * order 取清单行序，均不在 frontmatter 重复。
 */
export const engineeringContentMdSchema = z.strictObject({
  summary: z.string().optional(),
  scope: z.string().optional(),
  changes: z.array(changeSchema).min(1, '至少记录一条变更'),
});
export type EngineeringContentMd = z.infer<typeof engineeringContentMdSchema>;
