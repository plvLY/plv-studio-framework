/**
 * 新增项目脚手架：在数据仓库生成一个合规的项目骨架。
 *
 * 用法：
 *   npm run new:project -- <slug> --title "项目名称" [--type web] [--summary "一句话简介"]
 *
 * 数据仓库路径默认取同级目录 ../plv-studio-data-plv，可用环境变量 DATA_REPO 覆盖。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DATA_REPO = resolve(process.env.DATA_REPO ?? '../plv-studio-data-plv');

const STAGE_IDS = [
  'requirements',
  'design',
  'development',
  'testing',
  'delivery',
  'iteration',
] as const;

const PROJECT_TYPES = ['web', 'agent', 'tool', 'software', 'other'] as const;

interface Options {
  slug: string;
  title: string;
  type: (typeof PROJECT_TYPES)[number];
  summary: string;
}

function parseArgs(argv: string[]): Options | null {
  const positional: string[] = [];
  const flags: Record<string, string> = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (token?.startsWith('--')) {
      const key = token.slice(2);
      const value = argv[index + 1];

      if (!value || value.startsWith('--')) {
        console.error(`参数 --${key} 缺少取值`);
        return null;
      }

      flags[key] = value;
      index += 1;
    } else if (token) {
      positional.push(token);
    }
  }

  const slug = positional[0];

  if (!slug) {
    console.error('用法：npm run new:project -- <slug> --title "项目名称" [--type web]');
    return null;
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    console.error(`slug 只能使用小写字母、数字和连字符：${slug}`);
    return null;
  }

  const type = (flags.type ?? 'web') as (typeof PROJECT_TYPES)[number];

  if (!PROJECT_TYPES.includes(type)) {
    console.error(`type 取值必须是：${PROJECT_TYPES.join(' / ')}`);
    return null;
  }

  return {
    slug,
    title: flags.title ?? slug,
    type,
    summary: flags.summary ?? '（待填写：一句话简介）',
  };
}

const options = parseArgs(process.argv.slice(2));

if (!options) {
  process.exitCode = 1;
} else {
  const projectDir = join(DATA_REPO, 'projects', options.slug);
  const projectFile = join(projectDir, 'project.json');
  const changelogFile = join(projectDir, 'changelog.json');
  const indexFile = join(DATA_REPO, 'projects', 'index.json');

  if (existsSync(projectFile)) {
    console.error(`项目已存在，未做任何修改：${projectFile}`);
    process.exitCode = 1;
  } else {
    const today = new Date().toISOString().slice(0, 10);

    const project = {
      schemaVersion: '2.0',
      slug: options.slug,
      title: options.title,
      summary: options.summary,
      description: '（待填写：项目说明，页面详情与 SEO 描述会用到）',
      type: options.type,
      status: 'planning',
      featured: false,
      techStack: ['（待填写：至少一项技术）'],
      tags: [],
      owner: '（待填写）',
      startedAt: today,
      releasedAt: null,
      updatedAt: today,
      cover: `/images/projects/${options.slug}/cover.png`,
      coverAlt: `（待填写：${options.title} 封面描述）`,
      overview: {
        problem: '（待填写：解决的问题）',
        solution: '（待填写：解决方案）',
        value: '（待填写：核心价值）',
        audience: '（待填写：目标用户）',
        scope: '（待填写：项目范围）',
        goals: ['（待填写：至少一条项目目标）'],
        acceptance: ['（待填写：至少一条验收标准）'],
      },
      features: [{ title: '（待填写：核心功能）', summary: '（待填写：功能说明）' }],
      architecture: {
        summary: '（待填写：架构说明）',
        diagram: {
          kind: 'mermaid',
          source: 'flowchart LR\n  A[入口] --> B[处理] --> C[输出]',
        },
        decisions: [{ title: '（待填写：决策）', choice: '（待填写）', reason: '（待填写）' }],
      },
      stages: STAGE_IDS.map((id) => ({
        id,
        status: 'pending',
        applicable: true,
        startedAt: null,
        completedAt: null,
        summary: '',
      })),
      delivery: {
        form: 'other',
        summary: '（待填写：交付说明）',
      },
      links: [],
      engineeringRefs: [],
      documents: [],
    };

    mkdirSync(join(projectDir, 'documents'), { recursive: true });
    writeFileSync(projectFile, `${JSON.stringify(project, null, 2)}\n`, 'utf8');
    writeFileSync(
      changelogFile,
      `${JSON.stringify({ schemaVersion: '2.0', updatedAt: today, entries: [] }, null, 2)}\n`,
      'utf8',
    );

    const index = JSON.parse(readFileSync(indexFile, 'utf8'));
    const maxOrder = index.projects.reduce((max: number, item: { order: number }) => Math.max(max, item.order), 0);
    index.projects.push({ slug: options.slug, order: maxOrder + 1 });
    writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`, 'utf8');

    console.log(`✔ 已生成项目骨架：${projectDir}`);
    console.log('');
    console.log('接下来需要补齐：');
    console.log(`  1. projects/${options.slug}/project.json 中所有「（待填写）」`);
    console.log(`  2. images/projects/${options.slug}/cover.png（封面，缺了数据校验会失败）`);
    console.log('  3. projects/index.json 中的条目已自动登记（slug / order），列入即上线');
    console.log('  4. 阶段名称与顺序由框架内置，无需填写');
    console.log('');
    console.log('完成后运行：npm run validate:data');
  }
}
