import matter from 'gray-matter';
import type { z } from 'zod';
import {
  DataContractError,
  engineeringIndexSchema,
  engineeringUpdatesSchema,
  parseContract,
  profileSchema,
  projectChangelogSchema,
  projectSchema,
  projectsIndexSchema,
  skillsSchema,
  validateBundle,
  validateEngineeringDocument,
  type DocumentMeta,
  type EngineeringIndex,
  type EngineeringItem,
  type EngineeringUpdate,
  type Profile,
  type Project,
  type ProjectChangelog,
  type ProjectsIndex,
  type Skills,
} from './contracts';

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
  /** 文档元信息，全部来自 projects/{slug}/project.json，不依赖 Markdown 头部。 */
  meta: DocumentMeta;
  body: string;
}

export interface EngineeringData {
  index: EngineeringIndex;
  updates: EngineeringUpdate[];
  /** 仅 published 内容，按分类内 order 升序。 */
  items: EngineeringItem[];
}

export interface SiteData {
  profile: Profile;
  index: ProjectsIndex;
  projects: Record<string, Project>;
  changelogs: Record<string, ProjectChangelog>;
  skills: Skills | null;
  /** 工程内容；数据仓库未提供 /engineering/index.json 时为 null。 */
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

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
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

/**
 * 剥离文档可能自带的 frontmatter，只保留正文。
 * 文档内容不做任何格式校验：缺少头部或头部不合规都照常渲染。
 */
function stripFrontmatter(raw: string): string {
  if (!raw.startsWith('---')) {
    return raw;
  }

  try {
    return matter(raw).content;
  } catch {
    return raw;
  }
}

async function loadDocument(meta: DocumentMeta): Promise<LoadedDocument> {
  const raw = await fetchTextRaw(meta.file);

  if (raw === MISSING) {
    throw new DataSourceError(meta.file, 'file', 'V-10', `${meta.file} 不存在（404）`);
  }

  return { meta, body: stripFrontmatter(raw) };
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

  const [profile, index, skills, engineeringIndex, engineeringUpdates] = await Promise.all([
    loadJson('/profile.json', profileSchema),
    loadJson('/projects/index.json', projectsIndexSchema),
    loadOptionalJson('/skills.json', skillsSchema),
    loadOptionalJson('/engineering/index.json', engineeringIndexSchema),
    loadOptionalJson('/engineering/updates/index.json', engineeringUpdatesSchema),
  ]);

  const engineering: EngineeringData | null = engineeringIndex
    ? {
        index: engineeringIndex,
        updates: [...(engineeringUpdates?.updates ?? [])].sort(
          // 日期倒序；同日期保持数据文件中的先后顺序。
          // 不能用 id 兜底排序：id 与新旧无关，会让最新一条动态排到中间去。
          (left, right) => right.date.localeCompare(left.date),
        ),
        items: engineeringIndex.items
          .filter((item) => item.status === 'published')
          .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id)),
      }
    : null;

  const projects: Record<string, Project> = {};
  const changelogs: Record<string, ProjectChangelog> = {};

  await Promise.all(
    index.projects.map(async (item) => {
      const [project, changelog] = await Promise.all([
        loadJson(`/projects/${item.slug}/project.json`, projectSchema),
        loadOptionalJson(`/projects/${item.slug}/changelog.json`, projectChangelogSchema),
      ]);

      projects[item.slug] = project;

      if (changelog) {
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
    engineeringUpdates,
  });

  // 工程正文也纳入 validate:data，避免只有构建详情页时才发现缺文或坏链。
  if (engineering) {
    await Promise.all(
      engineering.items.map(async (item) => {
        const path = `/engineering/${item.path}`;
        const raw = await fetchTextRaw(path);

        if (raw === MISSING) {
          throw new DataSourceError(path, 'path', 'ENG-02', `${path} 不存在（404）`);
        }

        validateEngineeringDocument(engineering.index, item, stripFrontmatter(raw));
      }),
    );
  }

  const documents: Record<string, LoadedDocument[]> = {};

  await Promise.all(
    index.projects.map(async (item) => {
      const project = projects[item.slug];

      if (!project) {
        return;
      }

      // private 文档不请求正文，也不参与索引与路由。
      const visible = project.documents
        .filter((meta) => meta.visibility === 'public')
        .sort((left, right) => left.order - right.order);

      const loaded = await Promise.all(visible.map((meta) => loadDocument(meta)));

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

    imageChecks.push(checkImage(project.cover, `projects/${item.slug}/project.json`, 'cover'));

    if (project.architecture.diagram.kind === 'image') {
      imageChecks.push(
        checkImage(
          project.architecture.diagram.src,
          `projects/${item.slug}/project.json`,
          'architecture.diagram.src',
        ),
      );
    }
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

/** 公开项目的 slug 列表（按索引顺序）；private 与 unlisted 不进入公开列表。 */
export async function getProjectSlugs(): Promise<string[]> {
  const data = await loadSiteData();

  return data.index.projects
    .filter((item) => item.visibility === 'public')
    .map((item) => item.slug);
}

export async function getProject(slug: string): Promise<Project> {
  const data = await loadSiteData();
  const project = data.projects[slug];

  if (!project) {
    throw new DataSourceError(
      'projects/index.json',
      'projects',
      'V-04',
      `项目 ${slug} 未在 projects/index.json 中登记`,
    );
  }

  return project;
}

export async function getProjects(): Promise<Project[]> {
  const data = await loadSiteData();

  return data.index.projects
    .filter((item) => item.visibility === 'public')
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
  category: string,
  id: string,
): Promise<{ item: EngineeringItem; body: string }> {
  const engineering = await getEngineering();
  const item = engineering?.items.find(
    (candidate) => candidate.category === category && candidate.id === id,
  );

  if (!item) {
    throw new DataSourceError(
      `/engineering/${category}/${id}`,
      'id',
      'ENG-01',
      `工程内容 ${category}/${id} 不存在或不是 published 状态`,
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
    throw new DataSourceError(`projects/${slug}/project.json`, 'slug', 'V-04', `项目 ${slug} 不存在`);
  }

  return documents.map((document) => document.meta);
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
      `projects/${slug}/project.json`,
      `documents.${docId}`,
      'V-05',
      `项目 ${slug} 不存在公开文档 ${docId}`,
    );
  }

  const raw = await fetchTextRaw(meta.file);

  if (raw === MISSING) {
    throw new DataSourceError(meta.file, 'file', 'V-10', `${meta.file} 不存在（404）`);
  }

  return { meta, body: stripFrontmatter(raw) };
}

export function formatDataError(error: unknown): string {
  if (error instanceof DataSourceError || error instanceof DataContractError) {
    return `[${error.rule}] ${error.file} → ${error.fieldPath}：${error.message}`;
  }

  return error instanceof Error ? error.message : String(error);
}
