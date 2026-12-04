import type { EngineeringCategory, EngineeringIndex, EngineeringItem } from './contracts';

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
 * 优先取 featured 内容；没有精选时回退到全部内容，并限制数量。
 * 精选项之间仍按 order 升序，避免出现顺序随数据数组漂移的情况。
 *
 * featured 是「首页各分区的展示口径」，分类页不受此限制：
 * 同一分类下精选与全量并存时，首页只露精选、分类页给全量。
 */
export function selectFeatured(
  items: readonly EngineeringItem[],
  limit: number,
): EngineeringItem[] {
  const featured = items.filter((item) => item.featured);
  const source = featured.length > 0 ? featured : [...items];

  return sortByOrder(source).slice(0, limit);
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
