# 网页 / 飞书剪藏 for Obsidian（Web & Feishu Clipper）

> 参考 [Obsidian Web Clipper](https://obsidian.md/clipper) 的交互与能力：**在浏览器中高亮显示并一键剪藏任意网页**，也能把**飞书 / Lark 文档的全部内容**转换为 Markdown，直接存入你的 **Obsidian 仓库目录**。

一个 Chrome / Edge（Manifest V3）浏览器扩展。两条剪藏链路并存：

- **网页剪藏（通用）**：内容脚本在页面内用「Readability-lite」算法提取正文，DOM→Markdown，支持**整页正文 / 仅高亮 / 当前选区**三种范围；并提供**网页高亮**功能——选中即高亮、按 URL 持久化、刷新后自动还原。
- **飞书剪藏**：内容获取改为调用飞书开放平台 OpenAPI（`docx/v1/documents/{id}/blocks`），直接拿到官方区块 JSON 再转 Markdown，规避虚拟滚动漏内容、类名变动失效等问题。

---

## ✨ 网页剪藏 & 高亮（新增，对标 Web Clipper 核心）

| Web Clipper 能力 | 本扩展对应实现 |
| --- | --- |
| **高亮显示网页** | 弹窗「开启高亮模式」/ 快捷键 `Alt+Shift+H` / 右键菜单。选中文本即高亮，页面底部浮动工具栏可换色（黄/绿/蓝/粉/橙）、复制高亮、清除；点击已有高亮可删除 |
| **高亮持久化** | 高亮按页面 URL 存入 `chrome.storage.local`，以「文本 + 上下文」锚定，刷新/重开后自动在原位还原 |
| **一键剪藏任意内容** | 点击扩展图标（或工具栏「剪藏整页/剪藏高亮」）即可保存；支持 **整页正文 / 仅高亮 / 当前选区** 三种范围 |
| 正文 → Markdown | 通用 DOM→Markdown：标题 / 段落 / 加粗·斜体·删除线·行内码 / 链接（自动转绝对地址）/ 图片 / 有序·无序·任务列表（含嵌套）/ 引用 / 代码块（识别语言）/ 表格 / 分割线 / 图注 |
| 正文提取 | Readability-lite：按语义标签（`article`/`main`/`[role=main]`）与文本密度·链接占比打分，剔除导航/侧栏/页脚/广告/评论等噪声 |
| 网页元数据 | 自动读取 `og:title` / `author` / `description` / `published_time` / `og:site_name` |
| 网页变量 | 在网页模板可用：`{{title}} {{url}} {{author}} {{description}} {{excerpt}} {{siteName}} {{published}} {{domain}} {{wordCount}} {{highlights}} {{highlightCount}} {{content}}` |
| 模板「适用页面」 | 每个模板可设 `通用 / 仅网页 / 仅飞书`，剪藏时按当前页面类型自动挑选；内置「网页剪藏」模板（`Clippings/{{date}}`） |

---

## ✨ 飞书剪藏（对标 Web Clipper）

| Web Clipper 能力 | 本扩展对应实现 |
| --- | --- |
| 一键剪藏当前页 | 弹窗 / 右键菜单 / 快捷键 `Alt+Shift+O` 剪藏当前飞书文档 |
| 正文 → Markdown | 飞书**区块 JSON** 逐一映射：标题 H1–H9 / 段落 / 有序·无序列表 / 待办 / 引用容器 / 高亮 Callout / 代码块 / 表格 / 分割线 / 行内·块级公式 / 图片 / 文件 |
| **多模板 + 触发器** | 可建任意多个模板；按 URL **触发器**（`/正则/` 或前缀/包含）自动选用对应模板，弹窗也可手动切换 |
| **变量** | `{{title}} {{url}} {{author}} {{description}} {{date}} {{datetime}} {{time}} {{today}} {{docId}} {{docType}} {{revision}} {{domain}} {{wordCount}} {{imageCount}} {{blockCount}} {{content}}` |
| **过滤器（Filters）** | 链式 `{{var\|filter:arg\|...}}`：大小写（upper/lower/title/camel/pascal/snake/kebab…）、字符串（trim/slice/truncate/replace/split/default/safe_name/strip_md/strip_tags…）、数字（round/number_format）、日期（date/date_modify）、数组（first/last/nth/join/map/list/table）、Markdown（blockquote/callout/wikilink/link/image/footnote）、数据（stringify/json/template） |
| **属性类型** | YAML Frontmatter 属性支持类型：`text / multitext(列表) / number / checkbox / date / datetime` |
| **Interpreter（AI）** | 提示变量 `{{"用一句话总结本文"}}`，经 OpenAI 兼容接口由模型基于全文生成结果填入模板（可自动或手动运行） |
| **模板导入/导出** | 设置页一键导出全部模板为 JSON，或导入他人模板 |
| 保存到指定 vault / 文件夹 | 每个模板独立的文件夹与文件名模板，支持多级目录与过滤器 |
| 存入 Obsidian | ① **直接写入目录**（File System Access）② `obsidian://` 协议 ③ 下载兜底 |
| 隐私本地化 | 转换与落盘全程在浏览器内完成，仅向飞书官方 OpenAPI（及你配置的 AI 接口）取数 |
| 图片处理 | 通过 `drive/v1/medias/{token}/download` 拉取图片到附件文件夹，并在正文以 **Obsidian Wiki 链接 `![[name.png]]`** 内嵌 |
| 画板/图表转图片 | **画板（含新版流程图/时序图/UML，block_type 43）** 经 `board/v1/whiteboards/{token}/download_as_image` 导出为 PNG 并内嵌 |
| 完整性 | 递归遍历全部嵌套块（表格/分栏/引用容器/**同步块 49·50**/议程 44-47），分页 `page_size=500` 拉全；不支持转换的块会在「自检」与抓取结果中列出 |

### 为什么用 OpenAPI 而不是 DOM 抓取
- **全文完整**：`listAllBlocks` 自动分页（`page_size=500`）拉取所有区块，不受虚拟滚动 / 可视区渲染限制。
- **结构稳定**：基于官方 `block_type` 枚举与 `text_run` 字段解析，飞书前端改版不影响结果。
- **wiki 自动解析**：`/wiki/` 链接先经 `wiki/v2/spaces/get_node` 解析为真实 `obj_token` 再取内容。
- **保真度高**：嵌套列表缩进、表格、公式、代码语言均来自结构化数据，无需猜测。

---

## 🔑 鉴权配置（首次必读）

OpenAPI 需要授权。打开扩展**设置页**，二选一填写：

1. **应用凭证（推荐，自建应用）**：填 `App ID` + `App Secret`，扩展后台自动换取 `tenant_access_token` 并缓存到期前复用。
2. **直接令牌**：填 `tenant_access_token` 或 `user_access_token`（适合临时/调试）。

> 需在[飞书开放平台](https://open.feishu.cn/)创建企业自建应用，开通以下权限并**发布版本**、且让应用对目标文档可见：
>
> | 用途 | 权限（scope） | 名称 |
> | --- | --- | --- |
> | 读文档信息 / 全部区块 | `docx:document:readonly` | 查看新版文档 |
> | 解析知识库链接 | `wiki:wiki:readonly` | 查看知识库 |
> | 下载内嵌图片/附件 | `docs:document.media:download`（或 `drive:drive` / `drive:drive:readonly`） | 下载云文档中的图片和附件 |
> | 导出画板/时序图为图片 | `board:whiteboard:node:read` | 查看画板节点 |
>
> `Base URL` 默认 `https://open.feishu.cn`，Lark 国际版改为 `https://open.larksuite.com`。**遇到任何问题，先点弹窗里的「自检」按钮**——它会逐项验证「读文档 / 列块 / 下图片 / 导画板」，并指出失败环节缺哪个权限。

---

## 📦 安装（开发者模式加载）

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）。
2. 右上角打开「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本仓库的 **`feishu-obsidian-clipper/`** 目录（含 `manifest.json`）。
4. 固定扩展图标到工具栏，并在设置页完成上面的鉴权配置。

> 浏览器要求：Chromium 内核（Chrome / Edge / Brave / Arc），并支持 File System Access API（直写目录模式）。Firefox/Safari 可使用 `obsidian://` 或下载模式。

---

## 🚀 使用

1. 打开任意飞书 / Lark 文档（`docx` / `wiki`）。
2. 点击扩展图标，弹窗会从 URL 识别 `docId` 与文档类型。
3. **首次使用**：在设置页填写鉴权信息，并点「选择 Obsidian 仓库目录」授权一次（句柄持久保存于 IndexedDB）。
4. 点「抓取并预览」→ 后台调用 OpenAPI 拉全文并转 Markdown → 预览结果。
5. 调整笔记名 / 文件夹 / 标签后，点「保存到 Obsidian」。

### 三种保存方式
- **直接写入目录（推荐）**：通过 File System Access API 把 `.md` 与图片附件直接写进你选择的仓库文件夹，真正「存放到 Obsidian 目录」。
- **`obsidian://` 协议**：调起 Obsidian 桌面端创建笔记；**若已连接仓库目录，附件图片会同时写入仓库的 `attachments/`**，保证笔记里的图片可渲染。
- **下载**：导出 `.md` 的同时，**逐张下载附件图片**，方便一并放进 Obsidian 目录。

### 图片内嵌与落盘（重要）
图片会通过 OpenAPI 下载，并以 **Obsidian Wiki 链接 `![[image-xx.png]]`** 内嵌进正文；**三种保存方式都会把附件图片放到 Obsidian 目录**：
- `fs` 直写模式：图片写入 `<笔记所在文件夹>/attachments/`（与笔记一同落盘）。
- `obsidian://` 模式：只要在弹窗里「选择仓库目录」授权过，图片就会写入同一 `attachments/`。
- 下载模式：`.md` 与每张图片一起下载到浏览器下载目录，手动放入仓库即可。

---

## 🧩 模板 · 过滤器 · AI 解释器（对标 Web Clipper）

### 多模板与触发器
在设置页「模板管理」可新建/复制/删除多个模板，每个模板有独立的文件夹、文件名、属性与正文模板。每个模板可配置**触发器**（每行一个）：
- `/正则/` —— 对完整 URL 做正则匹配，如 `/\/wiki\//`；
- 其他文本 —— URL **前缀或包含**匹配，如 `https://xxx.feishu.cn/docx/`。

剪藏时按模板顺序选用**第一个命中触发器**的模板；都不命中则用第一个**无触发器**的兜底模板。弹窗顶部也可手动切换模板。

### 变量与过滤器
模板任意位置可用 `{{变量}}`，并通过管道 `|` 链式套用过滤器：
```
{{title|upper}}                      → 标题转大写
{{title|safe_name}}                  → 去除文件名非法字符
{{date|date:"YYYY/MM/DD"}}           → 日期格式化
{{author|default:"未知作者"}}         → 取默认值
{{tags|split:","|map:"#${value}"|join:" "}}  → 拆分→逐项加#→拼接
{{content|truncate:200}}             → 截断正文
```
完整过滤器与变量见设置页「可用变量与过滤器」折叠区。

### 类型化属性（Frontmatter）
每个属性可指定类型，生成符合 Obsidian Properties 的 YAML：
- `text` 文本、`multitext` 列表（按逗号/换行拆成 YAML 列表）、`number` 数字、`checkbox` 布尔、`date` 日期、`datetime` 日期时间。

### Interpreter（AI 解释器）
在设置页启用并填写 **OpenAI 兼容接口**（Base URL / API Key / 模型）。模板中写**提示变量** `{{"用一句话总结这篇文档"}}`，剪藏后（自动或点弹窗「AI」按钮）由模型基于全文生成结果并填入。
> 自定义接口域名需在设置页点「授权 AI 接口域名访问」授权一次（浏览器 `optional_host_permissions` 要求），后台才能发起请求。

### 模板导入/导出
设置页可将全部模板导出为 JSON 备份/分享，或导入 JSON 追加到现有模板列表。

---

## 🏗️ 架构

```
feishu-obsidian-clipper/
├── manifest.json                      # MV3 清单（host_permissions 含 open.feishu.cn；optional_host_permissions 供 AI 接口授权）
├── src/
│   ├── background/service-worker.js   # 后台：快捷键/右键菜单 + OpenAPI 取数与转换 + Interpreter(AI) 调用
│   ├── popup/                         # Web Clipper 风格弹窗（模板选择 / 预览 / AI / 保存）
│   ├── options/                       # 设置页（鉴权 / 保存方式 / 多模板管理 / 属性类型 / 导入导出 / Interpreter）
│   └── lib/
│       ├── feishu-api.js             # 飞书 OpenAPI 客户端（classic，importScripts）
│       ├── blocks-to-md.js           # 核心：飞书区块 JSON → Markdown（classic，importScripts）
│       ├── filters.mjs              # 过滤器引擎（Web Clipper 风格 {{var|filter:arg}}）
│       ├── template.mjs            # 设置存储 + 多模板/触发器 + 变量/过滤器渲染 + 类型化 frontmatter
│       └── vault.mjs              # File System Access + IndexedDB 句柄 + 附件落盘 + obsidian:// + 下载
├── demo/                             # 在线演示页（内嵌真实转换引擎 blocks-to-md.js）
└── test/                             # Node 测试：run-test.js(区块转换) + filters-test.mjs + template-test.mjs（共 88/88 通过）
```

**数据流**：`popup` 发 `clip` 消息 → 后台 `feishu-api` 用凭证换 token、按 `docId` 分页 `listAllBlocks` 取全文（wiki 链接先解析）→ `blocks-to-md` 把区块 JSON 转 Markdown、收集图片 token 并经 `downloadMedia` 拉取 → `popup` 套用模板/frontmatter → `vault` 写入 Obsidian 目录。

### OpenAPI 端点
- `GET /open-apis/docx/v1/documents/{id}` — 文档元信息（标题等）
- `GET /open-apis/docx/v1/documents/{id}/blocks` — 全部区块（分页 `page_size`/`page_token`）
- `GET /open-apis/wiki/v2/spaces/get_node` — wiki 节点 → 真实 `obj_token`
- `GET /open-apis/drive/v1/medias/{token}/download` — 图片/文件字节
- `GET /open-apis/board/v1/whiteboards/{token}/download_as_image` — 画板/时序图导出为 PNG
- `POST /open-apis/auth/v3/tenant_access_token/internal` — 应用凭证换 token

---

## 🧪 测试

```bash
cd feishu-obsidian-clipper
node test/run-test.js
```

测试加载扩展中**真实的转换/模板/过滤器代码**，对覆盖全部区块类型的 Feishu 区块 JSON fixture 及模板系统断言：
- `run-test.js`：区块转换（标题/行内格式/嵌套列表/待办/引用容器/Callout/代码语言/分割线/图片(两种格式)/画板导出/表格/公式/同步块/不可转换统计）——**22/22**。
- `filters-test.mjs`：过滤器引擎（大小写/字符串/数字/日期/数组/Markdown/链式管道/带引号参数）——**43/43**。
- `template-test.mjs`：模板渲染、链式过滤器、类型化 frontmatter、URL 触发器选模板、提示变量收集、旧版设置迁移——**23/23**。

当前 **88/88 通过**，纯 Node 运行、无需 jsdom。

---

## 🩺 故障排查（先点弹窗「自检」）

「自检」会用当前文档逐项验证 **凭证 → 识别链接 → 解析 wiki → 读文档 → 列块 → 下载样例图片 → 导出样例画板**，并标出失败环节。常见三类问题与对策：

| 现象 | 根因 | 解决 |
| --- | --- | --- |
| **① 文档不完整** | 旧版 `doc` 文档（非 docx）不支持区块 API；或文档含大量电子表格/多维表格/思维笔记等不可转块 | 自检会显示「不可转换的块×N」；这些块只能在原文档查看，正文其余部分正常。**同步块/议程/分栏/表格已支持递归提取**，不再丢失 |
| **② 图片没下载到目录** | (a) 应用缺「下载云文档中的图片和附件」(`docs:document.media:download`) 权限 → 403；(b) **文档在知识库(wiki)中**：wiki 权限隔离，仅授权文档给个人不够，机器人本身不是知识空间成员 → 403；(c) `obsidian://`/「下载」模式但未连接仓库目录 | (a) 开通权限并**创建版本并发布**；(b) 把**本应用(机器人)加为该知识空间成员**（知识库设置→成员）或文档协作者，**或在设置里改用 `user_access_token`（你能看到的文档即可下载，最省事）**；扩展会自动按 普通→docx→wiki 三种路由重试；(c) 改用「直接写入目录」模式并连接仓库目录 |
| **③ 画板/时序图转图失败** | 应用缺 `board:whiteboard:node:read`（查看画板节点）权限，或应用对该画板无访问权限 | 开通该权限并发版；确认应用/用户对文档有读权限。新版流程图·时序图在飞书里是 **画板(43)**，本扩展会自动调画板导出接口 |

> 关键：**应用权限改动后必须「创建版本并发布」才生效**；并确保应用被加入到文档/知识库的可见范围（或使用对文档有权限的 `user_access_token`）。

---

## 🔧 适配说明

所有飞书结构判定集中在 `src/lib/blocks-to-md.js` 顶部的枚举：
- `T`：`block_type` 枚举（PAGE/TEXT/H1…/BULLET/ORDERED/CODE/QUOTE_CONTAINER/CALLOUT/TABLE/IMAGE…）。
- `LANG`：代码块 `language` 枚举 → Markdown 围栏语言。

若飞书新增区块类型，按官方枚举补进 `T` 与对应 `case` 即可，主逻辑无需改动。

---

## 🔒 隐私

- 不收集、不上传任何数据；仅向你配置的**飞书官方 OpenAPI 域名**取数，转换与落盘均在本地。
- 应用凭证 / 令牌仅保存在浏览器 `chrome.storage`；仓库目录访问基于 File System Access 授权，可随时在设置页「断开」。
