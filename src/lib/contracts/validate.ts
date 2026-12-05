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

/**
 * 站点专名：出现在工程正文中时，必须落在标题含「示例」的小节内。
 *
 * 工程模块的定位是「可复用的方法」而不是本站自述。
 * 示例本身当然要具体——读者需要知道这不是抽象描述——但它必须被明确标记为示例。
 */
const SITE_BRAND_NAMES = ['PLV Studio', 'PLV Site Monitor'] as const;

/** 本站数据契约的字段名与枚举值，不应出现在通用方法正文里。 */
const SITE_CONTRACT_TOKENS = [
  'not_applicable',
  'featuredLimit',
  'schemaVersion',
  'engineeringRefs',
  'applicable',
  'published',
  'draft',
  'archived',
  'featured',
  'changes',
] as const;

/**
 * 取舍标记块。
 *
 * 取舍内容写成挂在具体决策旁的引用块（`> **取舍**：……`），
 * 而不是集中放在文末——取舍紧贴它解释的那个决策，读者才看得出「这一点放弃了什么」。
 */
const TRADEOFF_BLOCK_PATTERN = />\s*\*\*取舍\*\*[：:](.+?)(?=\n\n|\n(?![ >\-*])|$)/gs;

/**
 * 取舍说明里表达「代价 / 放弃了什么」的措辞。
 *
 * 只收明确指向代价的词：
 * 「无法」「不再」这类词也常出现在问题描述里（问题无法复现），
 * 收进来会让没写代价的取舍块蒙混过关。
 */
const TRADEOFF_COST_PATTERN =
  /代价|成本|放弃|换不|不划算|不值得|局限|有代价|牺牲|换来的|多花|要付出|拖慢|变慢|占用|麻烦|受限|限制在|不如|反而/;

/** 把正文按标题切成小节，用于定位某个词属于哪一节。 */
function splitSections(body: string): { heading: string; content: string }[] {
  const sections: { heading: string; content: string }[] = [];
  const pattern = /^#{2,4}\s+(.+?)\s*$/gm;
  const matches = [...body.matchAll(pattern)];

  if (matches.length === 0) {
    return [{ heading: '', content: body }];
  }

  // 首个标题之前的内容归入导语小节（heading 为空）。
  sections.push({ heading: '', content: body.slice(0, matches[0].index ?? 0) });

  matches.forEach((match, position) => {
    const start = match.index ?? 0;
    const end = matches[position + 1]?.index ?? body.length;
    sections.push({ heading: match[1] ?? '', content: body.slice(start, end) });
  });

  return sections;
}

/**
 * 校验工程正文的通用性：
 *
 * - ENG-06：站点专名必须落在「示例」小节内，导语中出现直接报错
 * - ENG-07：本站数据契约的字段名与枚举值不得出现在方法正文里
 * - ENG-08：每篇至少一个取舍小节，且其中写明放弃了什么
 */
function validateEngineeringGenerality(file: string, body: string): void {
  const sections = splitSections(body);

  // ENG-06：站点专名只能出现在标题含「示例」的小节。
  for (const section of sections) {
    const mentions = SITE_BRAND_NAMES.filter((name) => section.content.includes(name));

    if (mentions.length === 0) {
      continue;
    }

    if (section.heading === '') {
      throw new DataContractError(
        file,
        '(导语)',
        'ENG-06',
        `${file} 的导语出现站点专名「${mentions.join('、')}」；工程内容应是通用方法，本站实例请放进标题含「示例」的小节`,
      );
    }

    if (!section.heading.includes('示例')) {
      throw new DataContractError(
        file,
        section.heading,
        'ENG-06',
        `${file} 的「${section.heading}」小节出现站点专名「${mentions.join('、')}」；本站实例请把该小节标题改为含「示例」二字`,
      );
    }
  }

  // ENG-07：本站数据契约的字段名与枚举值不属于通用方法。
  for (const section of sections) {
    // 示例小节允许出现本站细节——它的作用就是展示具体做法。
    if (section.heading.includes('示例')) {
      continue;
    }

    const hits = SITE_CONTRACT_TOKENS.filter((token) =>
      new RegExp(`\\b${token}\\b`).test(section.content),
    );

    if (hits.length > 0) {
      throw new DataContractError(
        file,
        section.heading || '(导语)',
        'ENG-07',
        `${file} 出现本站数据契约的字段或枚举「${hits.join('、')}」；方法正文只讲通用做法，本站契约请放到项目模块`,
      );
    }
  }

  // ENG-08：必须有取舍说明，且写明放弃了什么。
  const tradeoffs = [...body.matchAll(TRADEOFF_BLOCK_PATTERN)].map((match) => match[1] ?? '');

  if (tradeoffs.length === 0) {
    throw new DataContractError(
      file,
      '(结构)',
      'ENG-08',
      `${file} 缺少取舍说明；请在关键决策旁加一个「> **取舍**：……」引用块，写明为什么这样选、放弃了什么`,
    );
  }

  if (!tradeoffs.some((block) => TRADEOFF_COST_PATTERN.test(block))) {
    throw new DataContractError(
      file,
      '(取舍)',
      'ENG-08',
      `${file} 的取舍说明没有写明代价或放弃了什么；只写「为什么这样选」不够，还要写清楚这样选放弃了什么`,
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

  // ENG-06 / ENG-07 / ENG-08：通用性约束。
  validateEngineeringGenerality(file, body);
}
