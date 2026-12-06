/**
 * 新增工程内容脚手架：在数据仓库生成一篇工程文档，并在工程清单表格登记。
 *
 * 用法：
 *   npm run new:content -- <category> <slug> [--title "标题"] [--summary "一句话摘要"]
 *
 * category 取值：workflows / models / practices / standards
 * 数据仓库路径默认取同级目录 ../plv-studio-data-plv，可用环境变量 DATA_REPO 覆盖。
 *
 * 只写 Markdown：生成 `engineering/{category}/{slug}.md`（frontmatter 含 summary 与
 * 首条 changes），并在 `engineering/index.md` 表格插入 `分类/id` 行（同分类最后一行
 * 之后，行序即分类内展示顺序）。不读写任何 JSON。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DATA_REPO = resolve(process.env.DATA_REPO ?? '../plv-studio-data-plv');

const CATEGORIES = ['workflows', 'models', 'practices', 'standards'] as const;

interface Options {
  category: (typeof CATEGORIES)[number];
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

  const [category, slug] = positional;

  if (!category || !slug) {
    console.error('用法：npm run new:content -- <category> <slug> [--title "标题"]');
    return null;
  }

  if (!CATEGORIES.includes(category as (typeof CATEGORIES)[number])) {
    console.error(`category 取值必须是：${CATEGORIES.join(' / ')}`);
    return null;
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    console.error(`slug 只能使用小写字母、数字和连字符：${slug}`);
    return null;
  }

  return {
    category: category as (typeof CATEGORIES)[number],
    slug,
    title: flags.title ?? slug,
    summary: flags.summary ?? '（待填写：一句话摘要）',
  };
}

/** 工程清单表格行：| 顺序 | `分类/id` | 说明 |，与框架数据层的解析规则一致。 */
const ROW_PATTERN = /^\|\s*\d+\s*\|\s*`([a-z0-9-]+)\/([a-z0-9-]+)`\s*\|(.*)$/;

interface ManifestRow {
  category: string;
  id: string;
  note: string;
}

/** YAML 字符串值加引号，避免摘要里的冒号等字符破坏 frontmatter。 */
function yamlSafe(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * 把新内容登记进工程清单表格：插入到同分类最后一行之后（无同分类行则追加到
 * 表格末尾），并重排顺序列。表格数据行必须连续，否则返回 null。
 */
function insertManifestRow(
  content: string,
  category: string,
  id: string,
  note: string,
): { content: string; order: number } | null {
  const lines = content.split(/\r?\n/);
  const rows: Array<ManifestRow & { index: number }> = [];

  lines.forEach((line, index) => {
    const match = line.match(ROW_PATTERN);

    if (match?.[1] && match[2]) {
      rows.push({
        index,
        category: match[1],
        id: match[2],
        note: match[3]?.trim().replace(/^\|/, '').trim() ?? '',
      });
    }
  });

  if (rows.length === 0) {
    return null;
  }

  // 插入位置：行数组中同分类最后一项之后；无同分类行则追加到末尾。
  let insertAt = rows.length;

  for (let position = rows.length - 1; position >= 0; position -= 1) {
    if (rows[position]?.category === category) {
      insertAt = position + 1;
      break;
    }
  }

  const nextRows: ManifestRow[] = rows.map(({ category: rowCategory, id: rowId, note: rowNote }) => ({
    category: rowCategory,
    id: rowId,
    note: rowNote,
  }));
  nextRows.splice(insertAt, 0, { category, id, note });

  // 用重排后的数据行整体替换原表格的数据行区间（首行到末行）。
  const firstIndex = rows[0]?.index ?? 0;
  const lastIndex = rows[rows.length - 1]?.index ?? 0;
  const regenerated = nextRows.map(
    (row, position) => `| ${position + 1} | \`${row.category}/${row.id}\` | ${row.note} |`,
  );
  lines.splice(firstIndex, lastIndex - firstIndex + 1, ...regenerated);

  return { content: lines.join('\n'), order: insertAt + 1 };
}

const options = parseArgs(process.argv.slice(2));

if (!options) {
  process.exitCode = 1;
} else {
  const manifestFile = join(DATA_REPO, 'engineering', 'index.md');
  const bodyFile = join(DATA_REPO, 'engineering', options.category, `${options.slug}.md`);

  if (!existsSync(manifestFile)) {
    console.error(`未找到工程清单：${manifestFile}（可用环境变量 DATA_REPO 指定数据仓库路径）`);
    process.exitCode = 1;
  } else if (existsSync(bodyFile)) {
    console.error(`内容已存在，未做任何修改：${bodyFile}`);
    process.exitCode = 1;
  } else {
    const manifest = readFileSync(manifestFile, 'utf8');
    const existingIds = [...manifest.matchAll(new RegExp(ROW_PATTERN.source, 'gm'))]
      .map((match) => `${match[1]}/${match[2]}`);

    if (existingIds.includes(`${options.category}/${options.slug}`)) {
      console.error(`清单中已存在同 id 内容：${options.category}/${options.slug}`);
      process.exitCode = 1;
    } else {
      const updated = insertManifestRow(manifest, options.category, options.slug, options.title);

      if (!updated) {
        console.error('engineering/index.md 表格中没有找到任何内容条目，无法登记新内容');
        process.exitCode = 1;
      } else {
        const today = new Date().toISOString().slice(0, 10);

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
        console.log(
          `✔ 已在 engineering/index.md 登记：${options.category}/${options.slug}（分类内顺序 ${updated.order}）`,
        );
        console.log('');
        console.log('接下来需要补齐：');
        console.log('  1. 正文内容（一级标题即内容标题，正文结构自由组织）');
        console.log('  2. frontmatter 的 summary 与 changes[].note');
        console.log('  3. 流程类可补 steps、模型类可补 highlights（须与正文一致）');
        console.log('');
        console.log('完成后运行：npm run validate:data');
      }
    }
  }
}
