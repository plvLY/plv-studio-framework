import matter from 'gray-matter';
import type { z } from 'zod';
import {
  DataContractError,
  documentMdSchema,
  SCHEMA_VERSION,
  engineeringContentMdSchema,
  engineeringIndexMdSchema,
  engineeringIndexSchema,
  expandProjectStages,
  parseContract,
  profileSchema,
  projectMdSchema,
  projectSchema,
  projectsIndexMdSchema,
  skillsSchema,
  validateBundle,
  type ChangelogEntry,
  type DocumentChange,
  type DocumentMeta,
  type EngineeringIndex,
  type EngineeringItem,
  type Profile,
  type Project,
  type ProjectChangelog,
  type ProjectsIndex,
  type ProjectMd,
  type Skills,
} from './contracts';
import { deriveEngineeringUpdates, type DerivedEngineeringUpdate } from './engineering';
import { deriveProjectStatus } from './project-status';
import { parseDevProgress } from './dev-progress';

/** 单请求超时时间（毫秒）。 */
const FETCH_TIMEOUT_MS = 10_000;
/** 重试间隔：失败后共重试 2 次。 */
const RETRY_DELAYS_MS = [500, 1500] as const;
/** 构建期同时进行的最大请求数。 */
const MAX_CONCURRENCY = 6;

/** 标记可选资源不存在（404），与解析后的数据区分。 */
const MISSING = Symbol('missing');
type Missing = typeof MISSING;

/** 数据加载层错误：与 DataContractError 一样携带文件、字段路径与规则编号。 */
export class DataSourceError extends Error {
  readonly file: string;
  readonly fieldPath: string;
  readonly rule: string;

  constructor(file: string, fieldPath: string, rule: string, message: string) {
    super(message);
    this.name = 'DataSourceError';
    this.file = file;
    this.fieldPath = fieldPath;
    this.rule = rule;
  }
}

export interface LoadedDocument {
  /** 文档元信息，来自正文 Markdown 的 frontmatter 与文件名。 */
  meta: DocumentMeta;
  body: string;
}

export interface EngineeringData {
  index: EngineeringIndex;
  /** 由各篇内容的变更记录派生，不是独立维护的数据。 */
  updates: DerivedEngineeringUpdate[];
  /** 仅 published 内容，按分类内 order 升序。 */
  items: EngineeringItem[];
}

export interface SiteData {
  profile: Profile;
  index: ProjectsIndex;
  projects: Record<string, Project>;
  changelogs: Record<string, ProjectChangelog>;
  skills: Skills | null;
  /** 工程内容；数据仓库未提供 /engineering/index.md 清单时为 null。 */
  engineering: EngineeringData | null;
  /** 每个项目的公开文档，按 order 升序。 */
  documents: Record<string, LoadedDocument[]>;
  /** 不阻断构建的契约告警（V-14 ~ V-18）。 */
  warnings: string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

let resolvedBase: string | null = null;

/** 读取并校验 DATA_BASE；缺失或非法时直接抛错，禁止回退到默认线上地址。 */
function resolveDataBase(): string {
  if (resolvedBase) {
    return resolvedBase;
  }

  const raw = process.env.DATA_BASE?.trim();

  if (!raw) {
    throw new DataSourceError(
      '(env)',
      'DATA_BASE',
      'ENV-01',
      'DATA_BASE 未设置：构建或校验前必须指定数据站点基址，例如 DATA_BASE=http://localhost:4321。',
    );
  }

  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new DataSourceError('(env)', 'DATA_BASE', 'ENV-01', `DATA_BASE 不是合法地址：${raw}`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new DataSourceError(
      '(env)',
      'DATA_BASE',
      'ENV-01',
      `DATA_BASE 只支持 http / https，实际为：${url.protocol}`,
    );
  }

  resolvedBase = raw.replace(/\/+$/, '');
  return resolvedBase;
}

let activeRequests = 0;
const waitingRequests: Array<() => void> = [];

/** 全局请求并发控制，上限 MAX_CONCURRENCY。 */
async function withRequestSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeRequests < MAX_CONCURRENCY) {
    activeRequests += 1;
  } else {
    await new Promise<void>((resolve) => waitingRequests.push(resolve));
  }

  try {
    return await task();
  } finally {
    activeRequests -= 1;
    const next = waitingRequests.shift();

    if (next) {
      activeRequests += 1;
      next();
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 汇总 fetch 失败的根本原因：undici 把连接层错误挂在 error.cause 上。 */
function describeFetchCause(error: Error): string {
  const cause = (error as { cause?: unknown }).cause;

  if (cause instanceof Error) {
    return `${error.message}（${cause.message}）`;
  }

  return cause !== undefined ? `${error.message}（${String(cause)}）` : error.message;
}

/** 带 10s 超时与 2 次重试的 fetch；4xx（429 除外）不重试，原样返回。 */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (response.ok || (response.status < 500 && response.status !== 429)) {
        return response;
      }

      lastError = new Error(`HTTP ${response.status}`);
      await response.body?.cancel();
    } catch (error) {
      lastError = error;
    }

    const delay = RETRY_DELAYS_MS[attempt];

    if (delay !== undefined) {
      await sleep(delay);
    }
  }

  // 重试耗尽仍失败：带上目标地址与根本原因，避免只看到 "fetch failed"。
  const detail = lastError instanceof Error ? describeFetchCause(lastError) : String(lastError);
  throw new DataSourceError(url, '(root)', 'NET-01', `数据请求失败：${url}；${detail}`);
}

function request(path: string, init: RequestInit = {}): Promise<Response> {
  const url = `${resolveDataBase()}${path}`;
  return withRequestSlot(() => fetchWithRetry(url, init));
}

const jsonCache = new Map<string, Promise<unknown | Missing>>();
const textCache = new Map<string, Promise<string | Missing>>();
const headCache = new Map<string, Promise<void>>();

function fetchJsonRaw(path: string): Promise<unknown | Missing> {
  const cached = jsonCache.get(path);

  if (cached) {
    return cached;
  }

  const promise = (async () => {
    const response = await request(path);

    if (response.status === 404) {
      await response.body?.cancel();
      return MISSING;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new DataSourceError(path, '(root)', 'V-01', `${path} 请求失败：HTTP ${response.status}`);
    }

    try {
      return (await response.json()) as unknown;
    } catch (error) {
      throw new DataSourceError(path, '(root)', 'V-01', `${path} 不是合法 JSON：${errorMessage(error)}`);
    }
  })();

  jsonCache.set(path, promise);
  return promise;
}

async function loadJson<T>(path: string, schema: z.ZodType<T>, rule = 'V-02'): Promise<T> {
  const raw = await fetchJsonRaw(path);

  if (raw === MISSING) {
    throw new DataSourceError(path, '(root)', 'V-01', `${path} 不存在（404）`);
  }

  return parseContract(schema, raw, path, rule);
}

async function loadOptionalJson<T>(path: string, schema: z.ZodType<T>, rule = 'V-02'): Promise<T | null> {
  const raw = await fetchJsonRaw(path);

  if (raw === MISSING) {
    return null;
  }

  return parseContract(schema, raw, path, rule);
}

function fetchTextRaw(path: string): Promise<string | Missing> {
  const cached = textCache.get(path);

  if (cached) {
    return cached;
  }

  const promise = (async () => {
    const response = await request(path);

    if (response.status === 404) {
      await response.body?.cancel();
      return MISSING;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new DataSourceError(path, '(root)', 'V-10', `${path} 请求失败：HTTP ${response.status}`);
    }

    return response.text();
  })();

  textCache.set(path, promise);
  return promise;
}

/** 摘要派生标记；标记之前的正文作为列表摘要与 SEO 描述。 */
const SUMMARY_MARKER = '<!-- more -->';

/**
 * 归一化 frontmatter：gray-matter 会把 YAML 的裸日期解析成 Date，
 * 契约要求 YYYY-MM-DD 字符串。这里统一转回字符串，
 * 让作者可以直接写自然的 YAML，不必给日期加引号。
 */
function normalizeFrontmatter(input: unknown): Record<string, unknown> {
  const convert = (value: unknown): unknown => {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime())
        ? value.toISOString()
        : value.toISOString().slice(0, 10);
    }

    if (Array.isArray(value)) {
      return value.map(convert);
    }

    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, convert(item)]),
      );
    }

    return value;
  };

  const normalized = convert(input) as Record<string, unknown>;

  // schemaVersion 在 YAML 里写成 1.0 / 2.0 会被解析为数字，契约要求字符串。
  if (typeof normalized.schemaVersion === 'number') {
    normalized.schemaVersion = String(normalized.schemaVersion);
  }

  return normalized;
}

/**
 * 解析 Markdown：返回 frontmatter 原始数据、去掉 frontmatter 的正文与 h1 标题。
 * frontmatter 的字段校验交给调用方的契约解析。
 */
function parseMarkdown(
  raw: string,
  path: string,
): { data: Record<string, unknown>; body: string; heading: string | null } {
  let data: Record<string, unknown> = {};
  let body = raw;

  if (raw.startsWith('---')) {
    try {
      const parsed = matter(raw);
      data = normalizeFrontmatter(parsed.data as Record<string, unknown>);
      body = parsed.content;
    } catch (error) {
      throw new DataSourceError(
        path,
        '(frontmatter)',
        'V-20',
        `frontmatter 解析失败：${errorMessage(error)}`,
      );
    }
  }

  const headingMatch = body.match(/^#\s+(.+?)\s*$/m);

  return { data, body, heading: headingMatch?.[1] ?? null };
}

/** 剥离 frontmatter，只保留正文（供工程内容沿用）。 */
function stripFrontmatter(raw: string): string {
  return parseMarkdown(raw, '(markdown)').body;
}

/**
 * 从正文派生摘要：取第一个非空段落，截断到 60 字。
 * 有摘要标记时只取标记之前的内容。
 */
function deriveSummary(body: string): string {
  const scoped = body.includes(SUMMARY_MARKER)
    ? body.slice(0, body.indexOf(SUMMARY_MARKER))
    : body;

  const paragraphs = scoped
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0 && !paragraph.startsWith('#'));

  const first = paragraphs[0] ?? '';
  const plain = first.replace(/[*_`>\[\]]/g, '').replace(/\s+/g, ' ').trim();
  return plain.length > 60 ? `${plain.slice(0, 60)}…` : plain;
}

/** 把 md frontmatter 的动态条目转为对外的 changelog 条目。 */
function deriveChangelogEntries(entries: ProjectMd['changelog']): ChangelogEntry[] {
  return entries
    .map((entry, index) => ({ entry, id: `${entry.date}-${index + 1}`, order: index }))
    // 日期倒序；同一天按书写顺序倒序，后写的动态排在前面。
    .sort(
      (left, right) =>
        right.entry.date.localeCompare(left.entry.date) || right.order - left.order,
    )
    .map(({ entry, id }) => ({
      id,
      date: entry.date,
      title: entry.title,
      type: entry.type,
      note: entry.note,
      version: entry.version ?? null,
    }));
}

/**
 * 从项目清单 md 的正文表格解析 slug 列表。
 * 表格中反引号包裹的第一列即 slug，顺序即展示顺序。
 */
function parseProjectSlugs(body: string, path: string): ProjectsIndex {
  const slugs: string[] = [];

  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^\|\s*\d+\s*\|\s*`([a-z0-9-]+)`\s*\|/);
    if (match?.[1]) {
      slugs.push(match[1]);
    }
  }

  if (slugs.length === 0) {
    throw new DataSourceError(path, 'projects', 'V-21', '项目清单表格中没有找到任何项目 slug');
  }

  if (new Set(slugs).size !== slugs.length) {
    throw new DataSourceError(path, 'projects', 'V-21', '项目清单中存在重复 slug');
  }

  return {
    schemaVersion: '1.0',
    projects: slugs.map((slug, index) => ({ slug, order: index + 1 })),
  };
}

/** 工程清单表格行：`领域/二级/[三级]/id` 即一条内容，同领域内的行序即 order。 */
interface EngineeringRow {
  /** 完整路径（不含 .md），如 `software-design/architecture/standards/content` */
  path: string;
  /** 一级领域 id（路径首段） */
  domain: string;
  /** 二级 / 三级领域（路径中间段），仅用于展示 */
  topics: string[];
  /** 内容 id（路径末段） */
  id: string;
}

/**
 * 从工程清单 md 的正文表格解析内容名单。
 *
 * 反引号包裹的 2~4 段英文 slug 路径是唯一解析目标，行序即展示顺序。
 * 表格允许 0 行：此时工程模块只有领域骨架，页面显示友好空状态。
 */
function parseEngineeringRows(body: string, path: string): EngineeringRow[] {
  const rows: EngineeringRow[] = [];

  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^\|\s*\d+\s*\|\s*`([a-z0-9-]+(?:\/[a-z0-9-]+){1,3})`\s*\|/);
    if (match?.[1]) {
      const segments = match[1].split('/');
      rows.push({
        path: match[1],
        domain: segments[0] ?? '',
        topics: segments.slice(1, -1),
        id: segments[segments.length - 1] ?? '',
      });
    }
  }

  const seen = new Set<string>();

  rows.forEach((row, position) => {
    if (seen.has(row.path)) {
      throw new DataSourceError(path, `items.${position}`, 'V-21', `工程清单中存在重复条目：${row.path}`);
    }

    seen.add(row.path);
  });

  return rows;
}

/**
 * 读取工程清单与各篇内容 md，派生出工程数据。
 *
 * 清单 frontmatter 提供领域配置与简介，正文表格登记发布名单（允许 0 行）；
 * 每篇内容的元数据来自其自身 frontmatter，title 取正文 h1，
 * order 取同领域内的清单行序，最后经 engineeringIndexSchema 统一校验。
 */
async function loadEngineeringData(raw: string): Promise<EngineeringData> {
  const path = '/engineering/index.md';
  const parsed = parseMarkdown(raw, path);
  const manifest = parseContract(engineeringIndexMdSchema, parsed.data, path, 'V-20');
  const rows = parseEngineeringRows(parsed.body, path);

  // 同领域内按行序编号；编号在首个 await 之前完成，不受并发影响。
  const counters = new Map<string, number>();

  const loaded = await Promise.all(
    rows.map(async (row) => {
      const order = (counters.get(row.domain) ?? 0) + 1;
      counters.set(row.domain, order);

      const filePath = `/engineering/${row.path}.md`;
      const rawDoc = await fetchTextRaw(filePath);

      if (rawDoc === MISSING) {
        throw new DataSourceError(
          filePath,
          'file',
          'ENG-02',
          `${filePath} 不存在（404）；请检查 engineering/index.md 的登记与文件路径是否一致`,
        );
      }

      const parsedDoc = parseMarkdown(rawDoc, filePath);
      const meta = parseContract(engineeringContentMdSchema, parsedDoc.data, filePath, 'V-20');

      return {
        item: {
          id: row.id,
          title: parsedDoc.heading ?? row.id,
          domain: row.domain,
          summary: meta.summary ?? deriveSummary(parsedDoc.body),
          path: `${row.path}.md`,
          status: 'published' as const,
          order,
          scope: meta.scope,
          topics: row.topics,
          changes: meta.changes,
        },
        body: parsedDoc.body,
      };
    }),
  );

  // 清单 + 内容组装后走完整工程契约校验（领域齐全、id / order 唯一、变更升序等）。
  const index = parseContract(
    engineeringIndexSchema,
    {
      schemaVersion: manifest.schemaVersion,
      intro: manifest.intro,
      domains: manifest.domains,
      items: loaded.map((entry) => entry.item),
    },
    path,
    'V-02',
  );

  // 工程正文结构自由：只校验清单与 frontmatter，不校验正文格式。
  return {
    index,
    // 动态由内容自带的变更记录派生，不再单独维护动态文件。
    updates: deriveEngineeringUpdates(index.items.filter((item) => item.status === 'published')),
    items: index.items
      .filter((item) => item.status === 'published')
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id)),
  };
}

/** 读取并解析单篇项目文档 md，派生出文档元信息。 */
async function loadDocumentMarkdown(
  slug: string,
  id: string,
  fallbackDate: string,
): Promise<LoadedDocument> {
  const path = `/projects/${slug}/documents/${id}.md`;
  const raw = await fetchTextRaw(path);

  if (raw === MISSING) {
    throw new DataSourceError(path, 'file', 'V-10', `${path} 不存在（404）`);
  }

  const parsed = parseMarkdown(raw, path);
  const meta = parseContract(documentMdSchema, parsed.data, path, 'V-20');
  const changes: DocumentChange[] = meta.changes ?? [{ date: fallbackDate, note: '首次发布' }];
  // 文档卡片日期缺省取首条变更日期，与数据仓 README 的约定保持一致。
  const date = meta.date ?? changes[0]?.date ?? fallbackDate;
  const summary = meta.summary ?? deriveSummary(parsed.body);

  // 摘要标记只用于派生 summary，不进入正文渲染。
  const body = parsed.body.replace(SUMMARY_MARKER, '').trim();

  return {
    meta: {
      id,
      title: parsed.heading ?? id,
      stage: meta.stage,
      date,
      summary,
      file: path,
      order: meta.order ?? 0,
      changes,
      progressSource: meta.progressSource,
      progressPhases: meta.progressPhases,
    },
    body,
  };
}

/** 对图片路径发起 HEAD 校验，404 即报错（V-11）。 */
async function checkImage(path: string, file: string, fieldPath: string): Promise<void> {
  const cached = headCache.get(path);

  if (cached) {
    return cached;
  }

  const promise = (async () => {
    const response = await request(path, { method: 'HEAD' });

    if (!response.ok) {
      await response.body?.cancel();
      throw new DataSourceError(
        file,
        fieldPath,
        'V-11',
        `${file} 引用的图片 ${path} 不存在或不可访问（HTTP ${response.status}）`,
      );
    }

    await response.body?.cancel();
  })();

  headCache.set(path, promise);
  return promise;
}

async function loadSiteDataInternal(): Promise<SiteData> {
  resolveDataBase();

  const [profile, indexMdRaw, skills, engineeringIndexRaw] = await Promise.all([
    loadJson('/profile.json', profileSchema),
    fetchTextRaw('/projects/index.md'),
    loadOptionalJson('/skills.json', skillsSchema),
    fetchTextRaw('/engineering/index.md'),
  ]);

  if (indexMdRaw === MISSING) {
    throw new DataSourceError('/projects/index.md', '(root)', 'V-01', '项目清单 /projects/index.md 不存在（404）');
  }

  const indexMd = parseMarkdown(indexMdRaw, '/projects/index.md');
  parseContract(projectsIndexMdSchema, indexMd.data, '/projects/index.md', 'V-20');
  const index = parseProjectSlugs(indexMd.body, '/projects/index.md');

  const engineering: EngineeringData | null =
    engineeringIndexRaw === MISSING ? null : await loadEngineeringData(engineeringIndexRaw);

  const projects: Record<string, Project> = {};
  const changelogs: Record<string, ProjectChangelog> = {};

  await Promise.all(
    index.projects.map(async (item) => {
      const path = `/projects/${item.slug}/index.md`;
      const raw = await fetchTextRaw(path);

      if (raw === MISSING) {
        throw new DataSourceError(path, '(root)', 'V-01', `${path} 不存在（404）`);
      }

      const parsed = parseMarkdown(raw, path);
      const md = parseContract(projectMdSchema, parsed.data, path, 'V-20');
      const {
        changelog: mdChangelog,
        documents: docIds,
        archived,
        paused,
        pausedAt,
        pauseReason,
        stages: writtenStages,
        ...rest
      } = md;

      // stages 允许增量书写：按 id 合并出顺序固定的完整六段。
      const stages = expandProjectStages(writtenStages);

      // updatedAt 由项目动态的最新日期派生，不再手填；
      // 文档的 changes 末条日期在 deriveRecentUpdate 中合并，页面显示的最近更新更完整。
      const latestChangelog = mdChangelog.map((entry) => entry.date).sort().at(-1);
      const updatedAt = latestChangelog ?? md.startedAt;

      // 项目状态由生命周期派生，作者不写；archived 是管理属性，优先级最高。
      // paused 不参与状态派生，只作为管理属性带入，由展示层覆盖为「暂缓」。
      const status = deriveProjectStatus(stages, archived);

      // 派生字段：slug 取目录名，title 取正文 h1，其余展示字段由数据层补默认值。
      // overview / features / architecture / delivery 已移到正文，页面不再消费这些字段。
      const title = parsed.heading ?? item.slug;
      const derived = {
        schemaVersion: SCHEMA_VERSION,
        status,
        paused,
        pausedAt,
        pauseReason,
        slug: item.slug,
        title,
        summary: rest.summary,
        description: rest.summary,
        coverAlt: `${title} 封面`,
        code: item.slug.toUpperCase(),
        tags: [] as string[],
        preview: 'auto' as const,
        overview: {
          problem: rest.summary,
          solution: rest.summary,
          value: rest.summary,
          audience: rest.summary,
          scope: rest.summary,
          goals: [rest.summary],
          acceptance: [rest.summary],
        },
        features: [{ title, summary: rest.summary }],
        architecture: {
          summary: rest.summary,
          diagram: { kind: 'mermaid' as const, source: 'flowchart LR\n  A[项目] --> B[正文]' },
          decisions: [] as Array<{ title: string; choice: string; reason: string }>,
        },
        delivery: { form: 'other' as const, summary: rest.summary },
      };

      // documents 在 md 里是 id 数组，先转成占位元信息占位，
      // 等文档 md 加载完成后回填真实 title / date / summary。
      const placeholders = docIds.map((id) => ({
        id,
        title: id,
        stage: 'requirements' as const,
        date: md.startedAt,
        file: `/projects/${item.slug}/documents/${id}.md`,
      }));

      const project: Project = parseContract(
        projectSchema,
        { ...rest, stages, ...derived, updatedAt, documents: placeholders },
        path,
        'V-20',
      );
      projects[item.slug] = project;

      const entries = deriveChangelogEntries(mdChangelog);
      if (entries.length > 0) {
        const changelog: ProjectChangelog = {
          schemaVersion: '2.0',
          updatedAt,
          entries,
        };
        changelogs[item.slug] = changelog;
      }
    }),
  );

  const warnings = validateBundle({
    profile,
    index,
    projects,
    changelogs,
    engineering: engineering?.index ?? null,
  });

  // 工程内容在 loadEngineeringData 阶段已按清单读取并校验文件存在（ENG-02）；
  // 正文结构自由，此处不再做格式校验。

  const documents: Record<string, LoadedDocument[]> = {};

  await Promise.all(
    index.projects.map(async (item) => {
      const project = projects[item.slug];

      if (!project) {
        return;
      }

      // 文档 id 来自项目事实 md 的 documents[]；未列入的不生成页面。
      const ids = project.documents.map((meta) => meta.id);
      const loaded = await Promise.all(
        ids.map((id) => loadDocumentMarkdown(item.slug, id, project.startedAt)),
      );

      // 按 frontmatter 的 order 排序，缺省用清单顺序。
      loaded.forEach((document, position) => {
        if (document.meta.order === 0) {
          document.meta.order = position + 1;
        }
      });
      loaded.sort((a, b) => (a.meta.order ?? 0) - (b.meta.order ?? 0));

      // 把派生后的元信息回填到项目对象，供列表页与站点地图使用。
      project.documents = loaded.map((document) => document.meta);

      // 开发进度来自显式标记的开发计划文档；没有数据源时保持 null，页面隐藏进度条。
      const progressDocument = loaded.find(
        (document) =>
          document.meta.progressSource === true && document.meta.stage === 'development',
      );

      if (progressDocument) {
        project.developmentProgress =
          parseDevProgress(progressDocument.body, progressDocument.meta.progressPhases) ?? null;
      }

      documents[item.slug] = loaded;
    }),
  );

  const imageChecks: Array<Promise<void>> = [
    checkImage(profile.seo.ogImage, 'profile.json', 'seo.ogImage'),
  ];

  if (profile.author.avatar) {
    imageChecks.push(checkImage(profile.author.avatar, 'profile.json', 'author.avatar'));
  }

  index.projects.forEach((item) => {
    const project = projects[item.slug];

    if (!project) {
      return;
    }

    imageChecks.push(checkImage(project.cover, `projects/${item.slug}/index.md`, 'cover'));
  });

  await Promise.all(imageChecks);

  return { profile, index, projects, changelogs, skills, engineering, documents, warnings };
}

let siteDataPromise: Promise<SiteData> | null = null;

/**
 * 加载并校验整站数据，构建期模块级缓存。
 * 同一次构建内重复调用只拉取一次；失败后清空缓存以便下一次重新尝试。
 */
export function loadSiteData(): Promise<SiteData> {
  if (!siteDataPromise) {
    siteDataPromise = loadSiteDataInternal().catch((error: unknown) => {
      siteDataPromise = null;
      throw error;
    });
  }

  return siteDataPromise;
}

export async function getProfile(): Promise<Profile> {
  return (await loadSiteData()).profile;
}

/** 把数据仓库内的相对路径转换为可访问的绝对地址；已是 http(s) 的原样返回。 */
export function getDataUrl(path: string): string {
  if (/^https?:\/\//.test(path)) {
    return path;
  }

  return `${resolveDataBase()}${path.startsWith('/') ? path : `/${path}`}`;
}

/** 上线项目的 slug 列表（按索引顺序）。索引即公开名单。 */
export async function getProjectSlugs(): Promise<string[]> {
  const data = await loadSiteData();

  return data.index.projects.map((item) => item.slug);
}

export async function getProject(slug: string): Promise<Project> {
  const data = await loadSiteData();
  const project = data.projects[slug];

  if (!project) {
    throw new DataSourceError(
      'projects/index.md',
      'projects',
      'V-04',
      `项目 ${slug} 未在 projects/index.md 中登记`,
    );
  }

  return project;
}

export async function getProjects(): Promise<Project[]> {
  const data = await loadSiteData();

  return data.index.projects
    .map((item) => data.projects[item.slug])
    .filter((project): project is Project => Boolean(project));
}

export async function getProjectChangelog(slug: string): Promise<ProjectChangelog | null> {
  const data = await loadSiteData();
  return data.changelogs[slug] ?? null;
}

export async function getSkills(): Promise<Skills | null> {
  return (await loadSiteData()).skills;
}

export async function getEngineering(): Promise<EngineeringData | null> {
  return (await loadSiteData()).engineering;
}

/** 返回指定工程内容的元信息与 Markdown 正文；只允许读取 published 内容。 */
export async function getEngineeringDocument(
  domain: string,
  id: string,
): Promise<{ item: EngineeringItem; body: string }> {
  const engineering = await getEngineering();
  const item = engineering?.items.find(
    (candidate) => candidate.domain === domain && candidate.id === id,
  );

  if (!item) {
    throw new DataSourceError(
      `/engineering/${domain}/${id}`,
      'id',
      'ENG-01',
      `工程内容 ${domain}/${id} 不存在或不是 published 状态`,
    );
  }

  const path = `/engineering/${item.path}`;
  const raw = await fetchTextRaw(path);

  if (raw === MISSING) {
    throw new DataSourceError(path, 'path', 'ENG-02', `${path} 不存在（404）`);
  }

  return { item, body: stripFrontmatter(raw) };
}

/** 返回指定项目的公开文档索引（已按 order 升序）。 */
export async function getDocumentIndex(slug: string): Promise<DocumentMeta[]> {
  const data = await loadSiteData();
  const documents = data.documents[slug];

  if (!documents) {
    throw new DataSourceError(`projects/${slug}/index.md`, 'slug', 'V-04', `项目 ${slug} 不存在`);
  }

  return documents.map((document) => document.meta);
}

/** 返回项目事实文件的 Markdown 正文，供项目详情页渲染。 */
export async function getProjectBody(slug: string): Promise<string> {
  const path = `/projects/${slug}/index.md`;
  const raw = await fetchTextRaw(path);

  if (raw === MISSING) {
    throw new DataSourceError(path, 'file', 'V-10', `${path} 不存在（404）`);
  }

  return parseMarkdown(raw, path).body.trim();
}

/** 返回公开文档的元信息与 Markdown 正文。 */
export async function getDocument(
  slug: string,
  docId: string,
): Promise<{ meta: DocumentMeta; body: string }> {
  const documents = await getDocumentIndex(slug);
  const meta = documents.find((document) => document.id === docId);

  if (!meta) {
    throw new DataSourceError(
      `projects/${slug}/index.md`,
      `documents.${docId}`,
      'V-05',
      `项目 ${slug} 不存在公开文档 ${docId}`,
    );
  }

  const raw = await fetchTextRaw(meta.file);

  if (raw === MISSING) {
    throw new DataSourceError(meta.file, 'file', 'V-10', `${meta.file} 不存在（404）`);
  }

  return { meta, body: stripFrontmatter(raw).replace(SUMMARY_MARKER, '').trim() };
}

export function formatDataError(error: unknown): string {
  if (error instanceof DataSourceError || error instanceof DataContractError) {
    return `[${error.rule}] ${error.file} → ${error.fieldPath}：${error.message}`;
  }

  return error instanceof Error ? error.message : String(error);
}
