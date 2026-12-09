# PLV Studio Framework

PLV Studio 个人研发工作室的展示站点框架。基于 Astro 7 的纯静态站点：**构建期**从独立的数据仓库读取 Markdown / JSON，经 Zod 契约校验后预渲染全部页面，运行时不依赖后端。

- 数据仓库：`plv-studio-data-plv`（与框架仓库同级目录）
- 内容组织规范：`doc V2.1/PLV Studio V2.1 Engineering 内容组织与动态扩展规范.md`（`PLV-V2-ENG-STRUCT-001`）
- 线上地址：`https://plvstudio.pages.dev`（Cloudflare Pages）

## 技术栈

| 能力 | 方案 |
| --- | --- |
| 框架 / 输出 | Astro 7，`output: 'static'`，全站尾斜杠 `trailingSlash: 'always'` |
| 样式 | Tailwind CSS 4（`@tailwindcss/vite`）+ `src/styles/global.css` 中的设计 Token |
| 数据校验 | Zod 4（`src/lib/contracts`） |
| Markdown | `@astrojs/markdown-remark` + Shiki + `rehype-slug` + Mermaid 内联 SVG |
| 图片优化 | Astro 远程图片（`image.remotePatterns` 由 `DATA_BASE` 推导） |
| 运行时 | Node.js ≥ 22.23.4（见 `.nvmrc`） |

## 目录结构

```
plv-studio-framework/
├─ scripts/
│  ├─ validate-data.ts          # 只拉数据、跑契约校验，不构建
│  ├─ new-content.ts            # 新增工程内容脚手架（领域/二级/三级/slug）
│  └─ new-project.ts            # 新增项目脚手架
├─ public/
│  ├─ _headers                  # Cloudflare Pages 缓存与安全响应头
│  └─ favicon.png / logo.png / plv.png
├─ src/
│  ├─ components/
│  │  ├─ layout/                # SiteHeader、MobileNav、ThemeToggle、SiteFooter、SkipLink
│  │  ├─ projects/              # 项目列表与详情：卡片、阶段、进度、动态、文档卡
│  │  ├─ project/               # 首页与关于页复用：Hero、卡片、能力 Tabs、社交入口
│  │  ├─ engineering/           # 工程领域列表、内容列表/详情/更新、目录条、预览
│  │  ├─ docs/                  # MarkdownBody、DocToc、DocPager、DocumentCard
│  │  └─ ui/                    # Button、SectionHeading、PageHeader、进度条等基础组件
│  ├─ layouts/                  # BaseLayout / PageLayout / DocLayout
│  ├─ lib/
│  │  ├─ contracts/             # Zod Schema、错误类型、跨文件校验（V-xx / ENG-xx 规则）
│  │  ├─ data-source.ts         # 构建期数据拉取、缓存、并发控制、Markdown 派生与图片 HEAD 校验
│  │  ├─ derive.ts              # 阶段进度、当前阶段、项目统计与动态等派生口径
│  │  ├─ engineering.ts         # 工程领域筛选、精选、动态派生（href 只用领域 + id）
│  │  ├─ markdown.ts            # Markdown 渲染（Shiki + Mermaid + 标题锚点）
│  │  ├─ mermaid.ts             # Mermaid 渲染配置（与 markdown.ts 共用中性主题）
│  │  └─ constants.ts           # 导航、阶段与状态文案
│  ├─ pages/                    # 路由（见下表）
│  └─ styles/global.css         # 设计 Token、暗色主题、排版与无障碍基础样式
├─ astro.config.mjs             # 静态输出、站点地址、远程图片、DATA_BASE 构建守卫
├─ package.json
└─ tsconfig.json
```

## 快速开始

### 1. 启动数据服务

框架本身不含业务数据。先在同级数据仓库启动静态 HTTP 服务（默认 `4321`）：

```powershell
cd ../plv-studio-data-plv
python -m http.server 4321 --bind 127.0.0.1
```

没有 Python 时可用：`npx --yes serve . -l 4321`。

### 2. 安装依赖并启动开发服务

```powershell
# 在 plv-studio-framework 目录
npm install

$env:DATA_BASE = 'http://127.0.0.1:4321'
npm run dev -- --port 4320
```

> Astro 开发服务默认端口也是 `4321`，会与数据服务冲突，因此显式改用 `4320`。
> 打开 <http://localhost:4320/>。

### 3. 常用命令

| 命令 | 说明 | 需要 `DATA_BASE` |
| --- | --- | --- |
| `npm run dev` | 开发服务器，支持热更新 | 是（页面渲染时） |
| `npm run check` | `astro check` 类型与模板检查 | 否 |
| `npm run validate:data` | 只拉取并校验数据，输出项目/文档/动态/能力/工程内容数量 | 否（脚本自动起临时数据服务） |
| `npm run build` | 预渲染全部页面到 `dist/` | 是（缺失直接失败） |
| `npm run preview` | 本地预览构建产物 | 否（读取 `dist/`） |
| `npm run new:content` | 生成工程内容骨架并登记清单 | 否（直接写数据仓文件） |
| `npm run new:project` | 生成项目骨架 | 否（直接写数据仓文件） |

PowerShell 下为命令单独注入环境变量：

```powershell
$env:DATA_BASE = 'http://127.0.0.1:4321'
npm run build
npm run preview -- --port 4322
```

## 环境变量

| 变量 | 必填 | 默认值 | 用途 |
| --- | --- | --- | --- |
| `DATA_BASE` | 构建时必填 | 无 | 数据仓库基址，如 `http://127.0.0.1:4321` 或线上数据站点地址；框架不会回退到线上默认值 |
| `DATA_REPO` | 否 | `../plv-studio-data-plv` | 脚手架与 `validate:data` 使用的本地数据仓路径 |
| `SITE_URL` | 否 | `https://plvstudio.pages.dev` | 写入 Astro `site`；站点级 sitemap 以 `profile.json` 的 `seo.siteUrl` 为准 |

`astro.config.mjs` 注册了构建守卫：`npm run build` 时缺少 `DATA_BASE` 会直接抛错；同时会从 `DATA_BASE` 推导 Astro 远程图片的 `remotePatterns`。

## 路由

| 路由 | 页面 |
| --- | --- |
| `/` | 首页：Hero、工作室概览、精选项目、工程预览、近期动态（纯展示，无区块跳转） |
| `/projects/` | 项目列表：项目概览、在研项目（规划中/开发中/验证中）、全部项目（筛选与排序） |
| `/projects/[slug]/` | 项目详情：正文、阶段历程、项目动态（倒序）、设计文档；侧栏目录 + 项目事实 |
| `/projects/[slug]/docs/[docId]/` | 公开设计文档 |
| `/engineering/` | 工程首页：领域目录条 + 四个领域分区 + 最近更新 |
| `/engineering/[domain]/` | 工程领域页：按二级领域分组的内容列表（无内容时显示友好空状态） |
| `/engineering/[domain]/[id]/` | 工程详情：Markdown 正文、本页目录与同类内容 |
| `/engineering/updates/` | 工程更新记录（由内容的 `changes` 派生） |
| `/about/` | 关于：简介、研发推进流程（双层结构）、技术主线、能力证据、社交与代码仓库 |
| `/404.html` | 404 页 |
| `/sitemap.xml`、`/robots.txt` | 构建期生成 |

## 数据约定

框架只读取数据，不写入数据（脚手架除外）。Markdown 是唯一事实源，数据仓结构：

```
profile.json                       品牌、作者、Hero、SEO、社交入口
projects/index.md                  项目清单（正文表格即上线名单）
projects/{slug}/index.md           项目事实（frontmatter + 正文）
projects/{slug}/documents/*.md     设计文档正文（文件名即文档 id）
skills.json                        能力与证据（可选）
engineering/index.md               工程清单：frontmatter 写领域配置，正文表格即发布名单
engineering/{domain}/{topic}/*.md  工程内容正文（二级/三级目录按需建立，初始可为空）
images/                            头像、OG 图、项目封面
```

- `schemaVersion`：项目事实 `2.0`，其余清单 Markdown 与 JSON 为 `1.0`。
- `slug` 与文档 id 只能使用小写字母、数字、连字符。
- 项目状态由六段 `stages[]` 派生，数据里不写 `status`；阶段增量登记，未写的段由框架补齐。
- 管理属性 `archived`（归档）与 `paused`（暂缓）与生命周期分离：`paused: true` 展示为「暂缓」，移出在研区、单独成筛选档，恢复时删除即可，阶段与日期保留；两者不能同时为 true。
- 项目动态只由 `index.md` frontmatter 的 `changelog[]` 生成，按日期倒序展示；文档 `changes[]` 只派生更新时间与 sitemap `lastmod`，不生成动态条目。
- 工程领域固定四个：`product-project` / `software-design` / `ai-agent` / `quality-delivery`，配置在 `engineering/index.md` 的 `domains[]`，`order` 为两位字符串。
- 工程清单表格路径格式 `领域/二级领域/[三级目录]/内容id`（2~4 段英文 slug），允许 0 行；二级/三级不进入 URL，详情页链接固定为 `/engineering/{domain}/{id}/`。
- 工程内容仅登记在清单表格中才生成页面；`steps` / `highlights` 已废弃，统一普通列表渲染。
- 构建期校验覆盖：清单与项目双向一致、契约字段/枚举/唯一性、关联工程存在、工程领域卡片链接可达、封面/头像图片可达（HEAD 请求）。
- 工程内容**只校验清单与 frontmatter**，不校验正文格式（标题层级、取舍标记、站点专名、正文链接一律不检查）；正文结构完全自由。
- 数据拉取内置 6 路并发、10 秒超时、2 次重试与模块级缓存；失败信息统一输出「文件 / 字段 / 规则编号 / 原因」。

## 设计与主题

设计 Token 集中在 `src/styles/global.css`：

- **色彩**：Swiss 风格红黑白灰；品牌砖红，暗色主题自动切换，只覆盖语义变量，不复制组件样式。
- **字体**：正文无衬线；标题使用衬线栈；页面中的英文与数字由 `BaseLayout` 脚本自动包裹为 `.u-mono` 等宽字体。
- **布局**：容器 1280px，间距 4px 基准，圆角 2/4/8/12px，卡片细边框、不使用默认阴影。
- **主题**：`ThemeScript` 在首屏前恢复主题，支持 浅色 / 深色 / 跟随系统，并同步 `meta[name="theme-color"]`。
- **无障碍与动效**：Focus-visible 轮廓、SkipLink、移动菜单焦点陷阱、`prefers-reduced-motion` 全量降级、首页区块渐显。

修改视觉时优先调整 Token 与基础组件，不要在页面里写死颜色或间距。

## 部署

框架按 Cloudflare Pages 静态站点部署：

| 配置项 | 值 |
| --- | --- |
| 构建命令 | `npm run build` |
| 输出目录 | `dist` |
| 环境变量 | `DATA_BASE`（线上数据站点地址）、`SITE_URL`（正式域名） |
| 缓存 / 安全头 | `public/_headers` 原样复制到产物 |

数据仓库 push 后由 Cloudflare Pages 数据项目自动部署，并通过 Deploy Hook 触发框架重新构建，约 1 ~ 2 分钟生效。

## 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| `DATA_BASE 未设置` | 注入 `DATA_BASE` 后重试；构建守卫不会回退到线上地址 |
| `ECONNREFUSED` / 请求超时 | 数据服务未启动或端口不一致，确认 `http://127.0.0.1:4321/profile.json` 可访问 |
| 文档 404 | 检查项目 `index.md` 的 `documents[]` 与 `documents/{doc-id}.md` 是否对应 |
| 工程领域页 404 | 检查 `engineering/index.md` 的 `domains[]` 是否恰好登记四个冻结 id |
| 工程详情 404 | 检查清单表格是否登记该路径、对应 md 文件是否存在 |
| 图片校验失败（V-11） | 数据仓中引用的封面/头像路径不存在 |
| `npm run dev` 端口被占用 | 数据服务占用 4321，改用 `-- --port 4320` |
| 页面路径 404 | 全站强制尾斜杠，站内链接需以 `/` 结尾 |

## 质量基线

提交前建议依次执行：

```powershell
npm run check
npm run validate:data
$env:DATA_BASE = 'http://127.0.0.1:4321'
npm run build
```

要求：`check` 0 error / 0 warning；数据校验通过；全部页面构建成功（页面数量随数据仓库中的项目、公开文档与工程内容变化）。
