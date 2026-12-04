import { DataContractError } from './errors';
import {
  ENGINEERING_CONTENT_CATEGORIES,
  type EngineeringIndex,
  type EngineeringItem,
} from './engineering';
import type { Profile } from './profile';
import type { Project, ProjectChangelog, ProjectsIndex } from './project';

export interface DataBundle {
  profile: Profile;
  index: ProjectsIndex;
  projects: Record<string, Project>;
  changelogs: Record<string, ProjectChangelog>;
  engineering: EngineeringIndex | null;
}

/**
 * 跨文件校验：项目索引、详情、动态、精选与关联工程的引用完整性。
 * 返回 warn 列表；error 直接抛出。
 */
export function validateBundle(bundle: DataBundle): string[] {
  const warnings: string[] = [];
  const indexSlugs = bundle.index.projects.map((project) => project.slug);
  const projectSlugs = Object.keys(bundle.projects);

  // ENG-03：工程分类卡片只能链接到有效页面或已发布内容。
  // 动态由内容派生，链接指向内容自身，不需要额外校验。
  if (bundle.engineering) {
    const routes = publicEngineeringRoutes(bundle.engineering);

    bundle.engineering.categories.forEach((category, position) => {
      validateEngineeringHref(
        category.href,
        'engineering/index.json',
        `categories.${position}.href`,
        routes,
      );
    });
  }

  // V-04：索引与 project.json 双向一一对应
  indexSlugs.forEach((slug) => {
    if (!bundle.projects[slug]) {
      throw new DataContractError(
        'projects/index.json',
        `projects.${slug}`,
        'V-04',
        `项目 ${slug} 缺少 projects/${slug}/project.json`,
      );
    }
  });

  projectSlugs.forEach((slug) => {
    const project = bundle.projects[slug];

    if (!indexSlugs.includes(slug)) {
      throw new DataContractError(
        'projects/index.json',
        'projects',
        'V-04',
        `projects/${slug}/project.json 未登记在 projects/index.json`,
      );
    }

    if (!project || project.slug !== slug) {
      throw new DataContractError(
        `projects/${slug}/project.json`,
        'slug',
        'V-03',
        `projects/${slug}/project.json 的 slug 必须与目录名一致`,
      );
    }
  });

  // V-05：动态文件与项目集合一致
  Object.keys(bundle.changelogs).forEach((slug) => {
    if (!indexSlugs.includes(slug)) {
      throw new DataContractError(
        'projects/index.json',
        `projects.${slug}`,
        'V-05',
        `项目动态 ${slug} 不在 projects/index.json 中`,
      );
    }
  });

  // V-14 / V-17：精选项目数量。
  // 精选标记只存在于 project.json（索引已瘦身为清单），这里直接看详情对象。
  const featuredProjects = Object.values(bundle.projects).filter((project) => project.featured);

  if (featuredProjects.length > 3) {
    warnings.push('V-17 projects: 精选项目超过 3 个，仅展示前 3 个');
  }

  bundle.index.projects.forEach((item) => {
    const project = bundle.projects[item.slug];

    if (!project) {
      return;
    }

    // V-16：已交付与运行中的项目必须有交付日期
    if ((project.status === 'delivered' || project.status === 'running') && !project.releasedAt) {
      warnings.push(
        `V-16 projects/${item.slug}/project.json: status=${project.status} 但 releasedAt 为 null`,
      );
    }

    // V-15：已开始阶段必须写明结论
    project.stages.forEach((stage) => {
      if (stage.status === 'in_progress' && stage.summary.trim() === '') {
        warnings.push(
          `V-15 projects/${item.slug}/project.json: 阶段 ${stage.id} 已开始但 summary 为空`,
        );
      }
    });

    // V-19：关联工程必须存在于工程索引
    if (bundle.engineering) {
      project.engineeringRefs.forEach((ref, position) => {
        const exists = bundle.engineering?.items.some(
          (item) =>
            item.category === ref.category && item.id === ref.id && item.status === 'published',
        );

        if (!exists) {
          throw new DataContractError(
            `projects/${item.slug}/project.json`,
            `engineeringRefs.${position}`,
            'V-19',
            `关联工程 ${ref.category}/${ref.id} 不存在或不是 published 状态`,
          );
        }
      });
    }
  });

  return warnings;
}

/** 当前可公开访问的工程页面；分类卡片与正文链接共用这一口径。 */
function publicEngineeringRoutes(index: EngineeringIndex): Set<string> {
  const routes = new Set<string>(['/engineering/', '/engineering/updates/']);

  ENGINEERING_CONTENT_CATEGORIES.forEach((category) => {
    routes.add(`/engineering/${category}/`);
  });

  index.items.forEach((item) => {
    if (item.status === 'published') {
      routes.add(`/engineering/${item.category}/${item.id}/`);
    }
  });

  return routes;
}

function validateEngineeringHref(
  href: string,
  file: string,
  fieldPath: string,
  routes: ReadonlySet<string>,
): void {
  if (!routes.has(href)) {
    throw new DataContractError(
      file,
      fieldPath,
      'ENG-03',
      `工程链接 ${href} 不存在、目标未发布或缺少末尾斜杠`,
    );
  }
}

/** 校验已发布工程正文的标题与站内工程链接。 */
export function validateEngineeringDocument(
  index: EngineeringIndex,
  item: EngineeringItem,
  body: string,
): void {
  const topLevelHeadings = [...body.matchAll(/^#\s+(.+?)\s*$/gm)];
  const file = `/engineering/${item.path}`;

  if (topLevelHeadings.length !== 1 || topLevelHeadings[0]?.[1] !== item.title) {
    throw new DataContractError(
      file,
      'title',
      'ENG-04',
      `${file} 必须包含一个与索引 title 一致的一级标题：${item.title}`,
    );
  }

  const routes = publicEngineeringRoutes(index);
  const linkPattern = /\[[^\]]*\]\((\/engineering(?:\/[^)\s]*)?)\)/g;

  for (const match of body.matchAll(linkPattern)) {
    const href = match[1]?.split('#')[0];

    if (href) {
      validateEngineeringHref(href, file, '(markdown)', routes);
    }
  }

  // ENG-05：结构要点必须能在正文里找到。
  // highlights 是正文表格的手工副本，两处不同步会让卡片展示过期要点。
  for (const [position, highlight] of item.highlights.entries()) {
    if (!body.includes(highlight)) {
      throw new DataContractError(
        file,
        `highlights.${position}`,
        'ENG-05',
        `${file} 的结构要点「${highlight}」在正文中不存在，请同步正文表格或移除该要点`,
      );
    }
  }
}
