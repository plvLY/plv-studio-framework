/**
 * 新增工程内容脚手架：在数据仓库生成一篇工程文档，并在工程清单表格登记。
 *
 * 用法：
 *   npm run new:content -- <domain> <topic> <slug> [--title "标题"] [--summary "一句话摘要"]
 *
 * domain 取值：product-project / software-design / ai-agent / quality-delivery
 * topic 为二级领域英文 slug（可再追加三级 slug，用 / 分隔，最多两级）。
 * 数据仓库路径默认取同级目录 ../plv-studio-data-plv，可用环境变量 DATA_REPO 覆盖。
 *
 * 领域合法性从 engineering/index.md 的 domains 读取，不写死数组；
 * 表格允许 0 行，脚本会在表头后插入第一条登记。
 * 只写 Markdown：生成 `engineering/{domain}/{topic}/[subtopic]/{slug}.md`
 * （frontmatter 含 summary 与首条 changes），并在 `engineering/index.md` 表格登记。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const DATA_REPO = resolve(process.env.DATA_REPO ?? '../plv-studio-data-plv');

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface Options {
  domain: string;
  /** 路径中间段，长度 1~2（二级 + 可选三级）。 */
  topics: string[];
  slug: string;
  title: string;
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

  const [domain, topicPath, slug] = positional;

  if (!domain || !topicPath || !slug) {
    console.error('用法：npm run new:content -- <domain> <topic[/subtopic]> <slug> [--title "标题"]');
    return null;
  }

  if (!SLUG_PATTERN.test(domain)) {
    console.error(`domain 只能使用小写字母、数字和连字符：${domain}`);
    return null;
  }

  const topics = topicPath.split('/');

  if (topics.length < 1 || topics.length > 2 || topics.some((topic) => !SLUG_PATTERN.test(topic))) {
    console.error(`topic 应为 1~2 段英文 slug（用 / 分隔）：${topicPath}`);
    return null;
  }

  if (!SLUG_PATTERN.test(slug)) {
    console.error(`slug 只能使用小写字母、数字和连字符：${slug}`);
    return null;
  }

  return {
    domain,
    topics,
    slug,
    title: flags.title ?? slug,
    summary: flags.summary ?? '（待填写：一句话摘要）',
  };
}

/** 从清单 frontmatter 读取领域 id 列表。 */
function readDomains(manifest: string): string[] | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(manifest);
  if (!match) {
    return null;
  }

  const domainIds: string[] = [];
  let inDomains = false;

  for (const line of match[1].split(/\r?\n/)) {
    if (/^domains\s*:/.test(line)) {
      inDomains = true;
      continue;
    }

    if (inDomains && /^\S/.test(line)) {
      break;
    }

    const idMatch = inDomains ? line.match(/^\s*-\s*id\s*:\s*(.+?)\s*$/) : null;
    if (idMatch?.[1]) {
      domainIds.push(idMatch[1].replace(/^["']|["']$/g, ''));
    }
  }

  return domainIds.length > 0 ? domainIds : null;
}

/** 工程清单表格行：| 顺序 | `领域/二级/[三级]/id` | 说明 | */
const ROW_PATTERN = /^\|\s*\d+\s*\|\s*`([a-z0-9-]+(?:\/[a-z0-9-]+){1,3})`\s*\|(.*)$/;

interface ManifestRow {
  path: string;
  note: string;
}

/** YAML 字符串值加引号，避免摘要里的冒号等字符破坏 frontmatter。 */
function yamlSafe(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * 把新内容登记进工程清单表格。
 * 插入位置：同领域（且同 topic 路径）最后一行之后；没有则追加到末尾。
 * 表格 0 行时在表头之后插入第一条。
 */
function insertManifestRow(
  content: string,
  fullPath: string,
  note: string,
): { content: string; order: number } | null {
  const lines = content.split(/\r?\n/);
  const rows: Array<ManifestRow & { index: number }> = [];

  lines.forEach((line, index) => {
    const match = line.match(ROW_PATTERN);
    if (match?.[1]) {
      rows.push({ path: match[1], index, note: match[3]?.trim().replace(/^\|/, '').trim() ?? '' });
    }
  });

  const newSegments = fullPath.split('/');
  const newDomain = newSegments[0];
  const newPrefix = newSegments.slice(0, -1).join('/');

  // 找表头分隔行（| :---: | ... |）之后的插入位置。
  let insertAt = -1;

  for (let position = rows.length - 1; position >= 0; position -= 1) {
    const segments = rows[position]?.path.split('/') ?? [];
    if (segments[0] === newDomain && segments.slice(0, -1).join('/') === newPrefix) {
      insertAt = position + 1;
      break;
    }
  }

  const nextRows: ManifestRow[] = rows.map(({ path, note: rowNote }) => ({ path, note: rowNote }));
  const row = { path: fullPath, note };

  if (insertAt === -1) {
    nextRows.push(row);
  } else {
    nextRows.splice(insertAt, 0, row);
  }

  const regenerated = nextRows.map(
    (entry, position) => `| ${position + 1} | \`${entry.path}\` | ${entry.note} |`,
  );

  if (rows.length > 0) {
    const firstIndex = rows[0]?.index ?? 0;
    const lastIndex = rows[rows.length - 1]?.index ?? 0;
    lines.splice(firstIndex, lastIndex - firstIndex + 1, ...regenerated);

    return { content: lines.join('\n'), order: Math.max(1, insertAt) + 1 };
  }

  // 表格 0 行：在分隔行之后插入第一条。
  const separatorIndex = lines.findIndex((line) => /^\|\s*:?-+:?\s*\|/.test(line));
  if (separatorIndex === -1) {
    return null;
  }

  lines.splice(separatorIndex + 1, 0, ...regenerated);

  return { content: lines.join('\n'), order: 1 };
}

const options = parseArgs(process.argv.slice(2));

if (!options) {
  process.exitCode = 1;
} else {
  const manifestFile = join(DATA_REPO, 'engineering', 'index.md');
  const fullPath = [options.domain, ...options.topics, options.slug].join('/');
  const bodyFile = join(DATA_REPO, 'engineering', `${fullPath}.md`);

  if (!existsSync(manifestFile)) {
    console.error(`未找到工程清单：${manifestFile}（可用环境变量 DATA_REPO 指定数据仓库路径）`);
    process.exitCode = 1;
  } else if (existsSync(bodyFile)) {
    console.error(`内容已存在，未做任何修改：${bodyFile}`);
    process.exitCode = 1;
  } else {
    const manifest = readFileSync(manifestFile, 'utf8');
    const domains = readDomains(manifest);

    if (!domains) {
      console.error('engineering/index.md 的 frontmatter 中没有找到 domains 配置');
      process.exitCode = 1;
    } else if (!domains.includes(options.domain)) {
      console.error(`domain 取值必须是：${domains.join(' / ')}`);
      process.exitCode = 1;
    } else {
      const existingIds = [...manifest.matchAll(new RegExp(ROW_PATTERN.source, 'gm'))].map(
        (match) => match[1],
      );

      if (existingIds.includes(fullPath)) {
        console.error(`清单中已存在同路径内容：${fullPath}`);
        process.exitCode = 1;
      } else {
        const updated = insertManifestRow(manifest, fullPath, options.title);

        if (!updated) {
          console.error('engineering/index.md 中没有找到表格分隔行，无法登记新内容');
          process.exitCode = 1;
        } else {
          const today = new Date().toISOString().slice(0, 10);
          mkdirSync(dirname(bodyFile), { recursive: true });

          writeFileSync(manifestFile, `${updated.content.replace(/\n*$/, '\n')}`, 'utf8');
          writeFileSync(
            bodyFile,
            [
              '---',
              `summary: ${yamlSafe(options.summary)}`,
              'changes:',
              `  - date: ${today}`,
              '    note: 首次发布。',
              '---',
              `# ${options.title}`,
              '',
              '（待填写：正文开场，说明这篇内容解决什么问题）',
              '',
              '## 小节标题',
              '',
              '（待填写）',
              '',
            ].join('\n'),
            'utf8',
          );

          console.log(`✔ 已生成工程内容骨架：${bodyFile}`);
          console.log(`✔ 已在 engineering/index.md 登记：${fullPath}（领域内顺序 ${updated.order}）`);
          console.log('');
          console.log('接下来需要补齐：');
          console.log('  1. 正文内容（一级标题即内容标题，正文结构自由组织）');
          console.log('  2. frontmatter 的 summary 与 changes[].note');
          console.log('');
          console.log('完成后运行：npm run validate:data');
        }
      }
    }
  }
}
