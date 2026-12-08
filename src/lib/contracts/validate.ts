import { DataContractError } from './errors';
import type { EngineeringIndex } from './engineering';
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

  // ENG-03：工程领域卡片只能链接到有效页面或已发布内容。
  // 动态由内容派生，链接指向内容自身，不需要额外校验。
  if (bundle.engineering) {
    const routes = publicEngineeringRoutes(bundle.engineering);

    bundle.engineering.domains.forEach((domain, position) => {
      validateEngineeringHref(
        domain.href,
        'engineering/index.md',
        `domains.${position}.href`,
        routes,
      );
    });
  }

  // V-04：清单与项目事实双向一一对应（两者都由 md 派生）
  indexSlugs.forEach((slug) => {
    if (!bundle.projects[slug]) {
      throw new DataContractError(
        'projects/index.md',
        `projects.${slug}`,
        'V-04',
        `项目 ${slug} 缺少 projects/${slug}/index.md`,
      );
    }
  });

  projectSlugs.forEach((slug) => {
    const project = bundle.projects[slug];

    if (!indexSlugs.includes(slug)) {
      throw new DataContractError(
        'projects/index.md',
        'projects',
        'V-04',
        `projects/${slug}/index.md 未登记在 projects/index.md`,
      );
    }

    if (!project || project.slug !== slug) {
      throw new DataContractError(
        `projects/${slug}/index.md`,
        'slug',
        'V-03',
        `projects/${slug}/index.md 的 slug 必须与目录名一致`,
      );
    }
  });

  // V-05：动态文件与项目集合一致
  Object.keys(bundle.changelogs).forEach((slug) => {
    if (!indexSlugs.includes(slug)) {
      throw new DataContractError(
        'projects/index.md',
        `projects.${slug}`,
        'V-05',
        `项目动态 ${slug} 不在 projects/index.md 中`,
      );
    }
  });

  // V-14 / V-17：精选项目数量。
  // 精选标记只存在于项目事实（清单已瘦身为名单），这里直接看详情对象。
  const featuredProjects = Object.values(bundle.projects).filter((project) => project.featured);

  if (featuredProjects.length > 3) {
    warnings.push('V-17 projects: 精选项目超过 3 个，仅展示前 3 个');
  }

  bundle.index.projects.forEach((item) => {
    const project = bundle.projects[item.slug];

    if (!project) {
      return;
    }

    // V-16：派生状态为交付类时必须写实际交付日期
    const deliveryStates = ['delivered', 'operating', 'iterating'];
    if (deliveryStates.includes(project.status) && !project.releasedAt) {
      warnings.push(
        `V-16 projects/${item.slug}/index.md: 派生状态=${project.status} 但 releasedAt 为 null`,
      );
    }

    // V-15：已开始阶段必须写明结论
    project.stages.forEach((stage) => {
      if (stage.status === 'in_progress' && stage.summary.trim() === '') {
        warnings.push(
          `V-15 projects/${item.slug}/index.md: 阶段 ${stage.id} 已开始但 summary 为空`,
        );
      }
    });

    // V-19：关联工程必须存在于工程索引
    if (bundle.engineering) {
      project.engineeringRefs.forEach((ref, position) => {
        const exists = bundle.engineering?.items.some(
          (item) =>
            item.domain === ref.domain && item.id === ref.id && item.status === 'published',
        );

        if (!exists) {
          throw new DataContractError(
            `projects/${item.slug}/index.md`,
            `engineeringRefs.${position}`,
            'V-19',
            `关联工程 ${ref.domain}/${ref.id} 不存在或不是 published 状态`,
          );
        }
      });
    }
  });

  return warnings;
}

/** 当前可公开访问的工程页面；领域配置与正文链接共用这一口径。 */
function publicEngineeringRoutes(index: EngineeringIndex): Set<string> {
  const routes = new Set<string>(['/engineering/', '/engineering/updates/']);

  index.domains.forEach((domain) => {
    routes.add(domain.href);
  });

  index.items.forEach((item) => {
    if (item.status === 'published') {
      routes.add(`/engineering/${item.domain}/${item.id}/`);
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
