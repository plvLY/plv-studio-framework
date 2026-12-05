/**
 * 新增项目脚手架：在数据仓库生成一个 Markdown 项目骨架。
 *
 * 只做两件事：写 projects/{slug}/index.md（按项目事实字段契约）与 documents/ 空目录，
 * 并在 projects/index.md 的表格里登记一行。不生成任何 JSON——项目级 JSON 已废弃。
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

/** YAML 双引号字符串：避免标题或摘要里的冒号、引号破坏 frontmatter。 */
function yamlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** 按精简的项目事实字段契约生成 index.md；正文自由组织，阶段固定六段且均为 pending。 */
function buildProjectMarkdown(options: Options, today: string): string {
  const stages = STAGE_IDS.map(
    (id) => `  - id: ${id}
    status: pending
    startedAt: null
    completedAt: null
    summary: ""`,
  ).join('\n');

  return `---
summary: ${yamlString(options.summary)}
type: ${options.type}
archived: false
featured: false
techStack:
  - ${yamlString('（待填写：至少一项技术）')}
owner: ${yamlString('（待填写）')}
startedAt: ${today}
releasedAt: null
cover: /images/projects/${options.slug}/cover.png
stages:
${stages}
links: []
engineeringRefs: []
documents: []
changelog: []
---
# ${options.title}

${options.summary}

## 概览

（待填写：解决了什么问题、用什么方式解决、对谁有什么用、包含什么不包含什么）

## 核心功能

- （待填写：核心功能，一句话说明）

## 架构决策

（待填写：架构说明与关键取舍，可放 Mermaid 代码块画图）
`;
}

/** 在 projects/index.md 的表格末尾追加一行；表格即上线名单。 */
function appendToProjectList(indexFile: string, slug: string, title: string): void {
  const raw = readFileSync(indexFile, 'utf8');
  const lines = raw.split('\n');

  let order = 1;
  let insertAt = -1;

  lines.forEach((line, position) => {
    if (/^\|\s*\d+\s*\|/.test(line)) {
      insertAt = position + 1;
      order += 1;
    }
  });

  if (insertAt < 0) {
    const separator = lines.findIndex((line) => /^\|\s*:?-+/.test(line));
    insertAt = separator >= 0 ? separator + 1 : lines.length;
  }

  lines.splice(insertAt, 0, `| ${order} | \`${slug}\` | ${title} |`);
  writeFileSync(indexFile, lines.join('\n'), 'utf8');
}

const options = parseArgs(process.argv.slice(2));

if (!options) {
  process.exitCode = 1;
} else {
  const projectDir = join(DATA_REPO, 'projects', options.slug);
  const projectFile = join(projectDir, 'index.md');
  const indexFile = join(DATA_REPO, 'projects', 'index.md');

  if (!existsSync(indexFile)) {
    console.error(`找不到项目清单：${indexFile}`);
    process.exitCode = 1;
  } else if (existsSync(projectFile)) {
    console.error(`项目已存在，未做任何修改：${projectFile}`);
    process.exitCode = 1;
  } else {
    const today = new Date().toISOString().slice(0, 10);

    mkdirSync(join(projectDir, 'documents'), { recursive: true });
    writeFileSync(projectFile, buildProjectMarkdown(options, today), 'utf8');
    appendToProjectList(indexFile, options.slug, options.title);

    console.log(`✔ 已生成项目骨架：${projectDir}`);
    console.log('');
    console.log('接下来需要补齐：');
    console.log(`  1. projects/${options.slug}/index.md 的 frontmatter 与正文中所有「（待填写）」`);
    console.log(`  2. images/projects/${options.slug}/cover.png（封面）`);
    console.log(`  3. projects/${options.slug}/documents/ 下写文档（每篇必填 stage，note 手写，正文结构自由）`);
    console.log('  4. projects/index.md 已登记一行；列入清单即上线，删除即下线');
    console.log('  5. 阶段名称与顺序由框架内置，无需填写');
    console.log('');
    console.log('完成后运行：npm run validate:data（需先启动数据服务）');
  }
}
