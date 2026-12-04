/**
 * 新增工程内容脚手架：在数据仓库生成一篇工程文档与其索引条目。
 *
 * 用法：
 *   npm run new:content -- <category> <slug> [--title "标题"] [--summary "一句话摘要"]
 *
 * category 取值：workflows / models / practices / standards
 * 数据仓库路径默认取同级目录 ../plv-studio-data-plv，可用环境变量 DATA_REPO 覆盖。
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

const options = parseArgs(process.argv.slice(2));

if (!options) {
  process.exitCode = 1;
} else {
  const indexFile = join(DATA_REPO, 'engineering', 'index.json');
  const bodyFile = join(DATA_REPO, 'engineering', options.category, `${options.slug}.md`);

  if (existsSync(bodyFile)) {
    console.error(`内容已存在，未做任何修改：${bodyFile}`);
    process.exitCode = 1;
  } else {
    const index = JSON.parse(readFileSync(indexFile, 'utf8'));
    const today = new Date().toISOString().slice(0, 10);

    if (index.items.some((item: { id: string }) => item.id === options.slug)) {
      console.error(`索引中已存在同 id 内容：${options.slug}`);
      process.exitCode = 1;
    } else {
      const order =
        index.items.filter((item: { category: string }) => item.category === options.category).length + 1;

      index.items.push({
        id: options.slug,
        title: options.title,
        category: options.category,
        summary: options.summary,
        path: `${options.category}/${options.slug}.md`,
        status: 'published',
        order,
        changes: [{ date: today, note: '首次发布。' }],
      });

      writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
      writeFileSync(
        bodyFile,
        `# ${options.title}\n\n（待填写：正文开场，说明这篇内容解决什么问题）\n\n## 小节标题\n\n（待填写）\n`,
        'utf8',
      );

      console.log(`✔ 已生成工程内容骨架：${bodyFile}`);
      console.log('');
      console.log('接下来需要补齐：');
      console.log('  1. 正文内容（一级标题必须与索引 title 一致）');
      console.log(`  2. engineering/index.json 中的 summary 与 changes[].note`);
      console.log(`  3. 分类内展示顺序由 order 决定，当前为 ${order}`);
      console.log('');
      console.log('完成后运行：npm run validate:data');
    }
  }
}
