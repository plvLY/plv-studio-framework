/**
 * 数据契约校验：构建期数据链路在本地的一次完整演练。
 *
 * 一键运行（无需先手动起服务）：
 *   npm run validate:data
 *
 * - 未设 DATA_BASE 时，脚本在数据仓目录起一个临时静态服务（随机空闲端口），
 *   设好 DATA_BASE 后执行校验，结束自动关闭，不留后台进程。
 *   数据仓路径默认取同级目录 ../plv-studio-data-plv，可用环境变量 DATA_REPO 覆盖。
 * - 已设 DATA_BASE 时行为与 CI / Cloudflare 构建一致，直接使用该地址。
 */
import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { formatDataError, loadSiteData } from '../src/lib/data-source';

const DATA_REPO = resolve(process.env.DATA_REPO ?? '../plv-studio-data-plv');

/** 构建期 fetch 会用到的文件类型；其余按字节流返回。 */
const MIME_TYPES: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

/**
 * 起一个只读静态文件服务，覆盖构建期 fetch 的请求面（GET / HEAD）。
 * 端口传 0 由系统分配空闲端口，避免与手动浏览数据的服务冲突。
 */
function startStaticServer(root: string): Promise<Server> {
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const filePath = normalize(join(root, decodeURIComponent(url.pathname)));
      const insideRoot = filePath === root || filePath.startsWith(root + sep);

      const isReadRequest = request.method === 'GET' || request.method === 'HEAD';

      if (!insideRoot || !isReadRequest) {
        response.writeHead(request.method === 'GET' || request.method === 'HEAD' ? 404 : 405);
        response.end();

        return;
      }

      const body = await readFile(filePath);

      response.writeHead(200, { 'Content-Type': MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream' });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });

  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => resolvePromise(server));
  });
}

async function runValidation(): Promise<void> {
  try {
    const data = await loadSiteData();

    data.warnings.forEach((warning) => {
      console.warn(`[warn] ${warning}`);
    });

    const documentCount = Object.values(data.documents).reduce(
      (total, documents) => total + documents.length,
      0,
    );

    const changelogCount = Object.values(data.changelogs).reduce(
      (total, changelog) => total + changelog.entries.length,
      0,
    );

    console.log(
      `✔ 数据校验通过：${data.index.projects.length} 个项目 / ${documentCount} 篇公开文档 / ${changelogCount} 条项目动态 / ${
        data.skills?.tabs.length ?? 0
      } 个能力标签页 / ${data.engineering?.items.length ?? 0} 篇工程内容`,
    );
  } catch (error) {
    console.error(formatDataError(error));
    process.exitCode = 1;
  }
}

/** 探测 DATA_BASE 是否可达：任何 HTTP 响应都算可达，只有网络层失败才算不可达。 */
async function probeDataBase(base: string): Promise<boolean> {
  try {
    await fetch(`${base.replace(/\/+$/, '')}/profile.json`, {
      signal: AbortSignal.timeout(3000),
    });

    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  if (process.env.DATA_BASE) {
    const base = process.env.DATA_BASE;

    if (!(await probeDataBase(base))) {
      console.error(`✗ DATA_BASE=${base} 无法访问。`);
      console.error(
        '  若这是旧会话遗留的环境变量（数据服务已关闭），请运行 Remove-Item Env:DATA_BASE 后重试，validate:data 会自动启动临时数据服务。',
      );
      process.exitCode = 1;

      return;
    }

    await runValidation();

    return;
  }

  if (!existsSync(DATA_REPO)) {
    console.error(
      `未找到数据仓库：${DATA_REPO}；请用环境变量 DATA_REPO 指定数据仓路径，或设置 DATA_BASE 直接指向数据站点。`,
    );
    process.exitCode = 1;

    return;
  }

  const server = await startStaticServer(DATA_REPO);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  // env.d.ts 将 DATA_BASE 声明为只读，运行时赋值走 Object.assign。
  Object.assign(process.env, { DATA_BASE: `http://127.0.0.1:${port}` });

  try {
    await runValidation();
  } finally {
    // fetch 的 keep-alive 连接会拖住进程退出，这里强制回收全部连接。
    server.close();
    server.closeAllConnections();
  }
}

await main();
