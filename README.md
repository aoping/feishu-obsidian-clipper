# 飞书剪藏 for Obsidian（Feishu Clipper）

> 参考 [Obsidian Web Clipper](https://obsidian.md/clipper) 的交互与能力，把**飞书 / Lark 文档的全部内容**一键转换为 Markdown，并直接存入你的 **Obsidian 仓库目录**。

一个 Chrome / Edge（Manifest V3）浏览器扩展。和官方 Web Clipper 一样**纯客户端**运行、数据不出本地，区别在于它针对**飞书文档**做了专门的区块解析，并支持用 **File System Access API 直接把 `.md` 写入 Obsidian 仓库文件夹**。

🔗 **在线演示（转换引擎实拍）**：部署地址见交付说明（左侧模拟飞书文档 → 右侧实时生成 Obsidian Markdown）。

---

## ✨ 功能特性（对标 Web Clipper）

| Web Clipper 能力 | 本扩展对应实现 |
| --- | --- |
| 一键剪藏当前页 | 弹窗 / 右键菜单 / 快捷键 `Alt+Shift+O` 剪藏当前飞书文档 |
| 正文 → Markdown | 飞书区块逐一映射：标题 / 段落 / 有序·无序列表 / 待办 / 引用 / 高亮 Callout / 代码块 / 表格 / 分割线 / 行内·块级公式 / 图片 / 文件 |
| 模板与变量 | `{{title}} {{url}} {{author}} {{date}} {{datetime}} {{docId}} {{docType}} {{breadcrumb}} {{domain}}` |
| YAML Frontmatter 属性 | 可自定义属性键值（tags / aliases 自动转 YAML 列表） |
| 保存到指定 vault / 文件夹 | 文件夹与文件名模板，支持多级目录 |
| 存入 Obsidian | ① **直接写入目录**（File System Access）② `obsidian://` 协议 ③ 下载兜底 |
| 隐私本地化 | 全程在浏览器内完成，无服务器、无上传 |
| 图片处理 | 可选下载图片到附件文件夹（携带飞书登录态抓取） |

### 针对飞书的增强
- **全文抓取**：飞书文档是虚拟滚动（长文只渲染可视区），扩展会**自动从顶到底滚动**，按区块稳定 id 去重 + 顺序累加，避免漏内容。
- **紧凑列表**：相邻列表项合并为同一个列表，嵌套层级用缩进保留。
- **代码语言识别**：从 `language-xxx` / `data-language` 推断围栏代码块语言。
- **优雅降级**：未识别的区块回退到通用 Turndown 转换，不会丢内容。

---

## 📦 安装（开发者模式加载）

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）。
2. 右上角打开「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本仓库的 **`feishu-obsidian-clipper/`** 目录（含 `manifest.json`）。
4. 固定扩展图标到工具栏。

> 浏览器要求：Chromium 内核（Chrome / Edge / Brave / Arc），并支持 File System Access API（直写目录模式）。Firefox/Safari 可使用 `obsidian://` 或下载模式。

---

## 🚀 使用

1. 打开任意飞书 / Lark 文档（`docx` / `wiki` / `doc`）。
2. 点击扩展图标，弹窗会识别当前文档。
3. **首次使用**：在弹窗或设置页点「选择 Obsidian 仓库目录」，授权一次后句柄会持久保存（IndexedDB），后续无需再选。
4. 点「抓取并预览」→ 页面自动滚动加载全文 → 预览生成的 Markdown。
5. 调整笔记名 / 文件夹 / 标签后，点「保存到 Obsidian」。

> 抓取期间请保持该标签页处于前台可见，以便虚拟列表正常渲染。

### 三种保存方式
- **直接写入目录（推荐）**：通过 File System Access API 把 `.md` 与图片附件直接写进你选择的仓库文件夹，真正「存放到 Obsidian 目录」。
- **`obsidian://` 协议**：调起 Obsidian 桌面端创建笔记（与官方 Web Clipper 一致，需安装 Obsidian 并填写 vault 名）。
- **下载**：导出 `.md` 到浏览器下载目录，再手动放入仓库。

---

## 🏗️ 架构

```
feishu-obsidian-clipper/
├── manifest.json                 # MV3 清单（content_scripts 匹配飞书域名）
├── src/
│   ├── background/service-worker.js   # 快捷键 / 右键菜单 → 打开弹窗
│   ├── content/
│   │   ├── feishu-to-md.js            # 核心：飞书区块 → Markdown（含 Turndown 自定义规则）
│   │   └── extractor.js               # 自动滚动抓取全文 + 元数据 + 消息通信
│   ├── popup/                         # Web Clipper 风格弹窗（预览 / 属性 / 保存）
│   ├── options/                       # 设置页（模板 / frontmatter / 保存方式）
│   └── lib/
│       ├── turndown.js / turndown-plugin-gfm.js   # HTML→MD（本地打包，不远程加载）
│       ├── vault.js                  # File System Access + IndexedDB 句柄 + obsidian:// + 下载
│       └── template.js               # 设置存储 + 模板/frontmatter 渲染
├── demo/                         # 在线演示页（内嵌真实转换引擎）
└── test/                         # Node + jsdom 单元测试（18/18 通过）
```

**数据流**：`popup` → 向当前标签页 `content script` 发 `clip` 消息 → `extractor` 自动滚动抓取所有区块 → `feishu-to-md` 转 Markdown → `popup` 套用模板/frontmatter → `vault` 写入 Obsidian 目录。

---

## 🧪 测试

```bash
cd feishu-obsidian-clipper
npm install jsdom@24        # 仅测试需要
node test/run-test.js
```

测试用 jsdom 加载**扩展中真实的转换引擎与 Turndown**，对一个覆盖全部区块类型的 Feishu 结构 fixture 断言（标题/格式/嵌套列表/待办/引用/Callout/代码/分割线/图片/GFM 表格/行内·块级公式/紧凑列表）。当前 **18/18 通过**。

---

## 🔧 适配说明（重要）

飞书前端 DOM 的类名可能随版本变化。所有飞书相关的选择器/类名判定都**集中在 `src/content/feishu-to-md.js` 顶部的 `FEISHU` 对象**与 `src/content/extractor.js` 顶部，方便统一调优：
- `scrollContainers` / `contentRoots`：滚动容器与内容根节点选择器；
- `blockSelector` / `idAttrs`：区块选择器与稳定 id 属性；
- `type`：各区块类型的类名片段。

若某种区块没被正确识别，对照真实文档的 DOM，把对应类名片段补进 `FEISHU.type` 即可，无需改动主逻辑。

---

## 🔒 隐私

- 不收集、不上传任何数据；所有抓取与转换都在你的浏览器本地完成。
- 仓库目录访问基于浏览器的 File System Access 授权，可随时在设置页「断开」。

## 📄 第三方

- [Turndown](https://github.com/mixmark-io/turndown) + turndown-plugin-gfm（MIT），已本地打包，符合 MV3「禁止远程代码」要求。
