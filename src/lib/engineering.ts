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
 */
export function selectFeatured(
  items: readonly EngineeringItem[],
  limit: number,
): EngineeringItem[] {
  const featured = items.filter((item) => item.featured);
  const source = featured.length > 0 ? featured : [...items];

  return sortByOrder(source).slice(0, limit);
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
