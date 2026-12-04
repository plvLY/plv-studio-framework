import type { EngineeringCategory, EngineeringIndex, EngineeringItem } from './contracts';

/** 由内容变更记录派生出的动态条目。 */
export interface DerivedEngineeringUpdate {
  id: string;
  date: string;
  /** 所属内容的标题。 */
  title: string;
  /** 本次变更说明。 */
  summary: string;
  category: EngineeringItem['category'];
  href: string;
  /** 内容的第一条记录为新增，之后为修订。 */
  type: 'created' | 'revised';
}

export function engineeringItemsOf(
  items: readonly EngineeringItem[],
  category: EngineeringItem['category'],
): EngineeringItem[] {
  return items.filter((item) => item.category === category);
}

/** 按 order 升序排列内容，保证列表序号与数据顺序一致。 */
export function sortByOrder(items: readonly EngineeringItem[]): EngineeringItem[] {
  return [...items].sort(
    (left, right) => left.order - right.order || left.id.localeCompare(right.id),
  );
}

/**
 * 取分类内的首页精选内容：order 升序的前 limit 篇。
 *
 * 精选不逐篇标记，由分类的 featuredLimit 与 order 共同决定，
 * 新增内容只需给 order，不必额外决定「是否进首页精选」。
 */
export function selectHighlights(
  items: readonly EngineeringItem[],
  limit: number,
): EngineeringItem[] {
  return sortByOrder(items).slice(0, limit);
}

/**
 * 跨分类轮转取样：每个分类先各取一条，再回到第一个分类继续。
 *
 * 用于首页「工程预览」这类需要代表多个分类的场景——
 * 直接对全量内容排序取前几条，会把结果全压在 order 最靠前的分类上，
 * 让读者误以为整个工程模块只有那一类内容。
 */
export function selectAcrossCategories(
  items: readonly EngineeringItem[],
  categories: readonly EngineeringItem['category'][],
  limit: number,
): EngineeringItem[] {
  const pools = categories.map((category) => sortByOrder(engineeringItemsOf(items, category)));
  const picked: EngineeringItem[] = [];

  for (let round = 0; picked.length < limit; round += 1) {
    let advanced = false;

    for (const pool of pools) {
      const item = pool[round];

      if (!item) {
        continue;
      }

      advanced = true;
      picked.push(item);

      if (picked.length >= limit) {
        break;
      }
    }

    if (!advanced) {
      break;
    }
  }

  return picked;
}

/** 统计各分类的内容总数，供目录条显示规模。 */
export function countByCategory(
  items: readonly EngineeringItem[],
): Record<string, number> {
  return items.reduce<Record<string, number>>((counts, item) => {
    counts[item.category] = (counts[item.category] ?? 0) + 1;

    return counts;
  }, {});
}

/**
 * 由内容自带的变更记录派生动态流。
 *
 * 动态不再是独立维护的数据文件，而是内容的函数：
 * 每篇内容的每条变更记录展开成一条动态，链接指向内容本身。
 * 站点自身的开发事件不属于工程内容，不在这里出现。
 */
export function deriveEngineeringUpdates(
  items: readonly EngineeringItem[],
): DerivedEngineeringUpdate[] {
  const rows: Array<{
    update: DerivedEngineeringUpdate;
    order: number;
    index: number;
  }> = [];

  items.forEach((item) => {
    item.changes.forEach((change, index) => {
      rows.push({
        order: item.order,
        index,
        update: {
          id: `${item.id}-${change.date}-${index}`,
          date: change.date,
          title: item.title,
          summary: change.note,
          category: item.category,
          href: `/engineering/${item.category}/${item.id}/`,
          type: index === 0 ? 'created' : 'revised',
        },
      });
    });
  });

  // 日期倒序；同一天按内容 order 与记录先后排序，保证多次构建结果一致。
  rows.sort(
    (left, right) =>
      right.update.date.localeCompare(left.update.date) ||
      left.order - right.order ||
      left.index - right.index,
  );

  return rows.map((row) => row.update);
}

/**
 * 按内容去重：同一篇内容只保留最近的一条记录。
 *
 * 用于首页这类需要「最近改了什么」的场景——
 * 一篇文档连续改了三次时，全量流里会有三条，首页只该露一次。
 */
export function dedupeByContent(
  updates: readonly DerivedEngineeringUpdate[],
): DerivedEngineeringUpdate[] {
  const seen = new Set<string>();

  return updates.filter((update) => {
    if (seen.has(update.href)) {
      return false;
    }

    seen.add(update.href);

    return true;
  });
}

export function findEngineeringCategory(
  index: EngineeringIndex | null | undefined,
  id: string,
): EngineeringCategory | undefined {
  return index?.categories.find((category) => category.id === id);
}

/**
 * 去掉正文开头与详情页标题重复的一级标题。
 *
 * 工程正文以 `# 标题` 开头，而详情页页头已经输出了同名 h1 与摘要；
 * 不处理会出现两个 h1，且首屏把同一句话读两遍。标题不一致时保留原正文。
 */
export function stripLeadingTitle(body: string, title: string): string {
  const match = /^#\s+(.+?)\s*(?:\r?\n)+/.exec(body);

  if (!match) {
    return body;
  }

  if (match[1].trim() !== title.trim()) {
    return body;
  }

  return body.slice(match[0].length);
}
