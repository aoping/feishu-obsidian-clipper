# 飞书剪藏 for Obsidian（Feishu Clipper）

> 参考 [Obsidian Web Clipper](https://obsidian.md/clipper) 的交互与能力，把**飞书 / Lark 文档的全部内容**一键转换为 Markdown，并直接存入你的 **Obsidian 仓库目录**。

一个 Chrome / Edge（Manifest V3）浏览器扩展。和官方 Web Clipper 一样在本地完成转换与落盘，但**内容获取改为调用飞书开放平台 OpenAPI**（`docx/v1/documents/{id}/blocks`），直接拿到官方区块 JSON 再转 Markdown —— 不再依赖前端 DOM 抓取，规避了虚拟滚动漏内容、类名变动失效等问题。

🔗 **在线演示（转换引擎实拍）**：左侧为 OpenAPI 返回的区块 JSON → 右侧实时生成 Obsidian Markdown。

---

## ✨ 功能特性（对标 Web Clipper）

| Web Clipper 能力 | 本扩展对应实现 |
| --- | --- |
| 一键剪藏当前页 | 弹窗 / 右键菜单 / 快捷键 `Alt+Shift+O` 剪藏当前飞书文档 |
| 正文 → Markdown | 飞书**区块 JSON** 逐一映射：标题 H1–H9 / 段落 / 有序·无序列表 / 待办 / 引用容器 / 高亮 Callout / 代码块 / 表格 / 分割线 / 行内·块级公式 / 图片 / 文件 |
| 模板与变量 | `{{title}} {{url}} {{author}} {{date}} {{datetime}} {{docId}} {{docType}}` 等 |
| YAML Frontmatter 属性 | 可自定义属性键值（tags / aliases 自动转 YAML 列表） |
| 保存到指定 vault / 文件夹 | 文件夹与文件名模板，支持多级目录 |
| 存入 Obsidian | ① **直接写入目录**（File System Access）② `obsidian://` 协议 ③ 下载兜底 |
| 隐私本地化 | 转换与落盘全程在浏览器内完成，仅向飞书官方 OpenAPI 取数 |
| 图片处理 | 通过 `drive/v1/medias/{token}/download` 拉取图片到附件文件夹，并在正文以 **Obsidian Wiki 链接 `![[name.png]]`** 内嵌（最稳，跨子目录可渲染） |
| 画板/图表转图片 | **画板（含新版流程图/时序图/UML，block_type 43）** 经 `board/v1/whiteboards/{token}/download_as_image` 导出为 PNG 并内嵌（需 `board:whiteboard:node:read`）；旧版 diagram(21)/电子表格(30)/多维表格(18)/ISV(28)/小组件(40) 无可导出 token，保留占位提示并计入「不可转换」统计 |
| 完整性 | 递归遍历全部嵌套块（表格/分栏/引用容器/**同步块 49·50**/议程 44-47），分页 `page_size=500` 拉全；不支持转换的块会在「自检」与抓取结果中列出，避免静默丢内容 |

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

其他说明：
- Obsidian 按文件名在整个仓库内定位附件，因此**无论笔记在哪一级子目录都能正确渲染**（修复了「图片在附件夹但 md 里不显示」的问题）。
- 文件名自带飞书 token 后缀，天然唯一、不会串图。
- 若偏好标准 Markdown 相对链接，可在设置页把「图片嵌入格式」切换为 `![](attachments/name.png)`。
- 需勾选设置/弹窗中的「下载图片到附件文件夹」（默认开启），图片字节才会随剪藏一起获取。

---

## 🏗️ 架构

```
feishu-obsidian-clipper/
├── manifest.json                      # MV3 清单（host_permissions 含 open.feishu.cn；无 content_scripts）
├── src/
│   ├── background/service-worker.js   # 后台：快捷键/右键菜单 + 执行 OpenAPI 取数与转换
│   ├── popup/                         # Web Clipper 风格弹窗（预览 / 属性 / 保存）
│   ├── options/                       # 设置页（OpenAPI 鉴权 / 模板 / frontmatter / 保存方式）
│   └── lib/
│       ├── feishu-api.js             # 飞书 OpenAPI 客户端：鉴权 / 分页 / wiki 解析 / 媒体下载 / 画板导出
│       ├── blocks-to-md.js           # 核心：飞书区块 JSON → Markdown（无需 DOM）
│       ├── vault.js                  # File System Access + IndexedDB 句柄 + 附件落盘(writeAttachments) + obsidian:// + 下载
│       └── template.js               # 设置存储 + 模板/frontmatter 渲染
├── demo/                             # 在线演示页（内嵌真实转换引擎 blocks-to-md.js）
└── test/                             # Node 单元测试（22/22 通过）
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

测试加载扩展中**真实的 `blocks-to-md.js`**，对覆盖全部区块类型的 Feishu 区块 JSON fixture 断言（标题/行内格式/嵌套列表/待办/引用容器/Callout/代码语言/分割线/图片内嵌(wikilink + markdown 两种格式)/画板(block_type 43)导出图片/表格/行内·块级公式/紧凑列表/**同步块递归渲染**/**不可转换块统计**）。当前 **22/22 通过**，纯 Node 运行、无需 jsdom。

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
