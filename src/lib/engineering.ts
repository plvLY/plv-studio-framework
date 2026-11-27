import type { EngineeringCategory, EngineeringIndex, EngineeringItem } from './contracts';

export function engineeringItemsOf(
  items: readonly EngineeringItem[],
  category: EngineeringItem['category'],
): EngineeringItem[] {
  return items.filter((item) => item.category === category);
}

/** 优先取 featured 内容；没有精选时回退到当前顺序，并限制数量。 */
export function selectFeatured(
  items: readonly EngineeringItem[],
  limit: number,
): EngineeringItem[] {
  const featured = items.filter((item) => item.featured);
  return (featured.length > 0 ? featured : [...items]).slice(0, limit);
}

export function findEngineeringCategory(
  index: EngineeringIndex | null | undefined,
  id: string,
): EngineeringCategory | undefined {
  return index?.categories.find((category) => category.id === id);
}
