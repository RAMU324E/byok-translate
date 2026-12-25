# 译 BYOK (`byok-translate`)

<p align="center">
  <strong>简体中文</strong> · <a href="README_EN.md">English</a>
</p>

<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="译 BYOK" />
</p>

<p align="center">
  <strong>开源 BYOK 双语翻译浏览器扩展</strong><br/>
  本地 RT-DETR 漫画/图片与本地漫画工作台 · 网页 / arXiv / EPUB / PDF 双语 · 视频双语字幕 &amp; 按需 Whisper ASR · 划词 / 输入框
</p>

<p align="center">
  <a href="https://microsoftedge.microsoft.com/addons/detail/fgkeallddhfbbeieagfipgkamagbfgdb">🧩 Edge 商店安装</a> ·
  <a href="https://addons.mozilla.org/addon/byok-translate/">🦊 Firefox 商店安装</a> ·
  <a href="docs/QUICKSTART.md">📖 快速上手教程</a> ·
  <a href="https://github.com/RAMU324E/byok-translate/releases">📦 下载免构建 Release ZIP</a> ·
  <a href="PRIVACY.md">🔒 隐私政策</a> ·
  <a href="LICENSE">📄 MIT License</a>
</p>

<p align="center">
  <img src="docs/images/manga-demo-showcase.jpg" alt="译 BYOK 漫画与彩色图文视觉精翻效果全景（日漫竖排 · Pixiv 图文混排 · 韩漫条漫）" />
</p>

---

## 漫画翻译效果对比

> 本地 ONNX Runtime Web（`RT-DETR v4-s INT8`）气泡与无框字检出 + BYOK 多模态模型翻译，保持原图横排/竖排方向、轮廓感知擦除与跨页角色记忆。

### 示例一：横竖混排地名框与多气泡竖排
![漫画翻译对比 - 示例一](docs/images/demo-manga-compare.png)

### 示例二：高反差战斗分镜、呐喊气泡与旁白框
![漫画翻译对比 - 示例二](docs/images/demo-manga-compare-2.png)

---

## 其他场景效果一览

| arXiv 论文双语 & 一键 HTML/PDF 入口 | GitHub 技术文档双语（保留代码块） |
| :---: | :---: |
| ![arXiv 双语效果](docs/images/demo-arxiv-bilingual.png) | ![GitHub 双语效果](docs/images/demo-github-bilingual.png) |

| YouTube 双语字幕 & 底栏快捷菜单 | 流式划词词典（音标 + 双语例句 + 朗读） |
| :---: | :---: |
| ![YouTube 双语字幕](docs/images/demo-youtube-subtitles.png) | ![流式划词词典](docs/images/demo-selection-dict.png) |

---

## 核心特性

`byok-translate`（译 BYOK）以纯 TypeScript + Preact + Vite 8 + MV3 净室架构构建，完整支持 **Chrome / Edge / Firefox（桌面 140+ & 安卓 142+）**，所有配置与 API 密钥仅保存在本地浏览器，无账号体系、无会员弹窗、无远程遥测：

> **实测说明**：本仓库的浏览器端到端与漫画翻译实测均基于 **DeepSeek**（`OpenAI 兼容` 协议）完成；**OpenAI Responses / Claude / Gemini** 按各厂商最新官方 API 规范实现（含推理/思考强度控制与跨页前缀 / Ephemeral 提示词缓存），并由自动化协议单测覆盖。

- **本地 RT-DETR v4-s INT8 + 独立三档 2× 本地超分 + 多模态漫画 / 图片翻译**：
  - 在 **设置 → 漫画 / 图片 → 本地 CPU 线程数** 选择自动、1、2 或 4 线程。自动模式会标出当前设备的选择。气泡检测框按图片内容在本机缓存，最多 200 页。
  - 本地 ONNX Runtime Web（WebGPU / WASM）检出气泡与无框嵌字，支持长条漫 1:1.45 重叠滑窗切片；内置 **3 档离线 2× 保线条超分模型**（`轻量` `ArtCNN C4F32` / `去噪` `Waifu2x upconv_7` / `彩漫` `2xHFA2k LUDVAE SPAN`，WebGPU 加速并自动回退 WASM，无需外部服务或额外下载），**与漫画翻译完全解耦**——可单独对中文漫画执行超分或在跨话阅读中独立开关，可在悬浮球快捷菜单、可选 `2×` 快捷按钮、Popup、设置页与工作台随时切换，对超大图和超长条漫设内存保护上限并保留黑白漫灰度；
  - 识图支持 **OpenAI 兼容 / OpenAI Responses / Claude / Gemini**，内置跨页角色记忆、漫画术语表、主色分析、轮廓感知纯色擦除与无框浮空字四边边缘融合擦除；
  - 内置 **434 个漫画站点与 145 组站点专用选择器**，强化首页封面网格、Hero 轮播、作品详情页与固定背景图防护；支持 **Suwayomi 等无缝多话连滑瀑布流**、**中段起翻视口优先抢槽**、**跨章 `< 100ms` 无闪烁即刻响应与按当前章节独立计数角标**、**按作品隔离的自动续翻** 与 **整页同语种（含繁体中文 → 简体中文）自动熔断跳过**以节省额度；支持贴边 `M` 按钮或 `Alt+M` 整章并发预加载（默认 10 并发，超长条漫自动降权至 4 路防限流）、单页翻页站后台预读与漫画织机虚拟滚动兼容、悬浮球一键 **导出整话译图 PDF / ZIP**（含章节无字页按原页序打包）与 403/401 防盗链 Referer 动态自愈；
  - 支持任意网页图片右键 **「翻译图片 / 还原图片」** 与 **「强制重翻此图（跳过缓存）」**，或在点选翻译条开启 **「跳过缓存」** 强制重翻已译图（保留原始底图不叠影并覆写缓存）；悬停按住 `Alt`（移动端双击）瞬切原图对比；
  - 内置 **本地漫画 / 扫描版 PDF 汉化工作台**（Popup「更多」或设置页漫画选项卡直达）：支持导入 `.cbz` / `.zip` / 扫描版 `.pdf` / 多图与文件夹，支持原图/译图切换、单页强制重翻、**仅 2× 超分（零 API 消耗）**、**零 API 本地气泡精修嵌字**（调整译文、横竖排与字号缩放即时重绘，完整保留 2× 高清底图）以及整本导出 `.pdf` / `.cbz` / `.zip`；
  - 支持 **一键清除最近 30 分钟双端缓存**（Popup 底部与设置页均可触发）与 **自动脱敏调试日志中心**（可选通过 Native Host 写入本地 `debug.log`，2MB 自动轮转）。
- **三大厂四种原生协议 + 无限自定义接口（BYOK）**：
  - 精简无冗余服务入口：原生支持 **OpenAI 兼容（`/chat/completions`）**、**OpenAI Responses 推理格式（`/v1/responses`）**、**Claude (Anthropic)**、**Gemini (Google)**，以及免 Key 的 **Google / 微软翻译**；
  - 支持无限 `+ 新建自定义配置`（可选协议类型），DeepSeek / OpenRouter / Groq / Ollama / 任意中转站直接填写即可；
  - 内置 `reasoningEffort` 翻译思考强度控制（`default / none / minimal / low / medium / high / max`）。
- **赤陶暖纸 / 暖炭双主题、自定义外观 & 全界面中英一键切换**：
  - 低眩光暖纸浅色与暖炭深色主题（浅色 / 深色 / 跟随系统），内置 **14 款深浅自适应译文主题**（含实线下划线与跟随文字色半透明中性线的 **「柔和下划线」**），支持 **自定义译文字体**、**全局悬浮球显隐开关**，以及可选的移动端悬浮条 **`···` 菜单按钮**（免长按展开）与漫画页 **`2×` 超分快捷按钮**；
  - 完整接入 Chrome 原生 `_locales`（默认简体中文，英文浏览器自动切英文），并在设置页顶部提供 **一键 `中 / EN` 切换**（覆盖 Popup、设置全 9 页、侧边栏、本地漫画工作台、EPUB 翻译器、PDF 阅读器、本地字幕工具页与页面浮层）。
- **原生底栏视频双语字幕、实时会议字幕 + 按需 Whisper ASR**：
  - **原生底部控制栏集成（零遮挡画面）**：直接嵌入 YouTube、X/Twitter、Vimeo、B 站、Video.js（Udemy / Coursera）、Twitch、Plyr 与 JW Player 底部控制栏；通用 HTML5 `<video>` 使用仅在鼠标移动时浮现的右下边缘自动隐藏药丸；内置 **200 个视频站字幕适配器**（YouTube / Netflix / Disney+ / Twitch / Crunchyroll / Coursera / Udemy / 巴哈姆特动画疯等）及实时会议双语字幕（Google Meet / Zoom / Teams 等），完整兼容 WebVTT / SRT / ASS / TTML / JSON3 / XML；
  - **字幕字号自适应**：原文和译文默认随播放器大小同步缩放。以 1280 × 720 播放器为基准，可在「设置 → 视频字幕 → 字幕外观细节」关闭自适应，恢复固定字号。
  - **底栏快捷悬浮菜单与排版控制**：悬停、右键或长按底栏字幕图标，即可实时切换 `双语` / `仅译文` / `仅原文`、调节基础字号（`10–72px`）、开关字幕、导出双语 `.srt` 或强制启动 Whisper ASR；支持自定义字幕行宽与垂直高度、短字幕合并整句、自动抬起避让播放器控制栏与移动端触屏拖拽；
  - **原生 CC 优先、Whisper ASR 兜底**：单击开关当前字幕；关闭状态下优先探测并开启原生 CC，无原生字幕时自动回退至本地 `yt-dlp` + Whisper ASR（按住 `Shift` 单击或在快捷菜单中可强制启用 ASR；本地 `native-asr` 仅按需拉起，0 常驻后台进程）；
  - **可逆隐藏原生字幕与播放期保护**：双语/译文字幕激活时自动隐藏播放器原生字幕避免双层重影（关闭后恢复），自动跳过同语种音轨（含繁体中文 → 简体中文），保护 YouTube 插播广告期间的字幕会话，支持 HLS 增量直播流并实现首句译文即时渲染；
  - **快捷键**：`Alt+Shift+S`（字幕显隐切换）、`Alt+[` / `Alt+]` / `Alt+\`（无损实时调轴，不重调 LLM）、`Alt+Shift+D`（导出 UTF-8 BOM 双语 `.srt`）。
- **网页翻译引擎、术语表与阅读生产力套件**：
  - 内置 **661 条网页站点适配规则**（Reddit / X / GitHub / BBC / Bluesky / GitLab / AO3 / Hacker News 等）与 7 套 **智能自动切换** 专家预设；支持增量规则合并、开放 Shadow DOM 与同源 iframe 遍历、CLD3 语种检测、AI 批量递归二分防截断、流式防抖动与防重复译文保护，整页模式自动跳过紧凑计数/时间芯片与重复短交互按钮（可在设置页按需开启「整页模式下翻译按钮与操作控件」），并提供可选的 **AI 上下文预分析与动态术语** 开关；
  - **术语表与沉浸式翻译导入**：`设置 → 术语表` 支持导入沉浸式翻译导出的 JSON / CSV 术语表；
  - **本地 EPUB 双语电子书与字幕翻译器（支持最近阅读与内联精修）**：纯本地解析与回包，自动跳过 EPUB 3 导航目录并拦截 DRM 加密书，保留行内格式与日文竖排，支持导出 **双语对照** 与 **仅译文** `.epub`；本地 `.srt`/`.vtt`/`.ass` 字幕文件翻译完整保留 ASS 跨行特效标签；三端文档阅读器共用独立 IndexedDB 阅读记忆库（与网页翻译缓存物理隔离），支持 **「最近阅读」一键续读** 与 **双层内联译文精修**（切换服务或重译不覆盖人工校订）；
  - **PDF 双语阅读器与 arXiv 论文助手**：内置在线与本地 **PDF 左右双页并排对照阅读器**（自动保护独立行间数学公式、`Algorithm` 伪代码体与三线表矢量线条不被擦除，支持视口优先自动跟随调度、可折叠书签目录与页内引用链接跳转、双击内联译文精修、零额外 API 双语对开/单页译文 PDF 导出、窄屏 `350px` 自适应堆叠与纯扫描 PDF 一键跳漫画工作台引导）；arXiv 摘要页一键打开双语 HTML / PDF 并保留公式；
  - **BYOK Token 用量与 Prompt 缓存统计面板**：在 `设置 → 缓存 / 导入导出` 按今日 / 近 7 天 / 近 30 天查看各协议与网页 / 漫画 / EPUB 场景的输入输出 Token、Prompt Cache 命中率与本地缓存命中；
  - **流式划词翻译与 Google 词典模式**（支持 Google 音标/释义/例句词典模式与 AI 1–3 秒首字流式输出 + 原语种双语例句 + 原生语音朗读 + 复制反馈）、**输入框自动中↔英互译**（支持普通输入框及 `contenteditable` 富文本区域，连按三空格或 `//zh 文本` 回车触发，默认关闭常驻浮条防打扰）、侧边栏 AI 对话与 AI 写作。

---

## 界面预览

| 基本设置（暖纸浅色 · `中 / EN` 切换） | 漫画 / 图片设置（暖炭深色） |
| :---: | :---: |
| ![Options Basic Light](docs/images/options-basic-light.png) | ![Options Manga Dark](docs/images/options-manga-dark.png) |

| 弹窗（浅色） | 弹窗（深色） |
| :---: | :---: |
| ![Popup Light](docs/images/popup-light.png) | ![Popup Dark](docs/images/popup-dark.png) |

### 安卓手机实机预览（Edge Canary + `.crx`）

| 手机实机漫画翻译（本地 RT-DETR + DeepSeek） | 手机端底部控制弹窗 |
| :---: | :---: |
| <img src="docs/images/demo-mobile-manga.png" width="300" alt="安卓手机实机漫画翻译效果" /> | <img src="docs/images/demo-mobile-popup.png" width="300" alt="安卓手机端底部弹窗抽屉" /> |

---

## 快速开始

> 完整图文版见 **[docs/QUICKSTART.md](docs/QUICKSTART.md)**。

### 1. 安装扩展（桌面 Chrome / Edge / Firefox & 安卓手机 / 平板）

**桌面端（Edge / Firefox / Chrome）**：
1. **Microsoft Edge（推荐，商店一键安装）**：直接前往 [Microsoft Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/fgkeallddhfbbeieagfipgkamagbfgdb) 点击 **获取** 一键安装，支持商店自动更新。
2. **Firefox（桌面 140+ / 安卓 142+）**：直接前往 [Firefox 附加组件商店（AMO）](https://addons.mozilla.org/addon/byok-translate/) 一键安装（支持自动更新；Releases 也同步提供 `byok-translate-v0.5.0-firefox.xpi`）。首次安装后请在 Popup / 设置页顶部引导条或扩展权限页授予站点访问权限。
3. **Chrome（或 Edge 离线加载）**：前往 [Releases](https://github.com/RAMU324E/byok-translate/releases) 下载 `byok-translate-v0.5.0.zip` 并解压到本地固定目录（之后不要删除该目录），打开 `chrome://extensions`（或 `edge://extensions`）开启右上角 **开发者模式** → **加载已解压的扩展程序** 选择该目录即可。

**安卓手机 / 平板（通用触屏适配）**：
- **Firefox 安卓版（商店一键安装）**：在手机 Firefox 浏览器中打开 [Firefox 附加组件商店](https://addons.mozilla.org/addon/byok-translate/) 点击添加即可，支持商店自动更新；首次安装后在扩展权限页开启网站访问权限。
- **Edge Canary（推荐）**：从 [Releases](https://github.com/RAMU324E/byok-translate/releases) 下载 `byok-translate-v0.5.0.crx` → 打开 Edge Canary 的 `设置 → 关于 Microsoft Edge` 连点版本号解锁 **开发人员选项** → 进入 `开发人员选项 → Extension install by crx` 选中 `.crx` 文件点确认即可。
- **Mises / Lemur 等支持扩展的安卓浏览器**：直接在扩展管理页选择 `byok-translate-v0.5.0.zip` 或 `.crx` 离线加载。
- 触屏操作：单击悬浮球翻译、**长按悬浮球**展开快捷菜单（也可在 `设置 → 基本` 开启悬浮条底部 **`···` 菜单按钮** 与 **`2×` 超分快捷按钮**）、已翻漫画图**双击**切换原图对比、弹窗点 **文本** 自动在新标签页打开文本快译；手机/平板运行时会自动收敛漫画并发（手机上限 3、平板上限 5）防爆内存，且可从电脑端导出配置 JSON 一键导入。

如需从源码构建（Node.js 20+ / pnpm）：

```bash
git clone https://github.com/RAMU324E/byok-translate.git
cd byok-translate
corepack pnpm install
corepack pnpm pack:release   # 独立构建到 dist-release/ 并生成 .zip 与签名 .crx
corepack pnpm pack:firefox   # 独立构建到 dist-firefox/ 并生成 .xpi 与 AMO 源码包
```

构建产物输出至 `dist/`，在浏览器加载该目录即可。

#### 如何覆盖更新（不丢配置）

> **请勿卸载旧版本**——直接覆盖更新即可保留全部 API Key、术语表、站点规则与本地缓存。

- **Microsoft Edge（商店版） / Firefox（桌面与安卓）**：通过 [Microsoft Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/fgkeallddhfbbeieagfipgkamagbfgdb) 或 [Firefox 附加组件商店](https://addons.mozilla.org/addon/byok-translate/) 安装的版本会自动接收更新并保留所有本地配置。
- **桌面端 Chrome / 离线解压版（`.zip`）**：将新版 `byok-translate-v0.5.0.zip` 直接解压覆盖到**原先加载的同一个目录**，再打开 `chrome://extensions`（或 `edge://extensions`）点击扩展卡片上的 **重新加载（`↻`）** 按钮即可。如需更换目录，请先在 **设置 → 缓存 / 导入导出** 中导出配置 JSON 备份。
- **安卓 Edge Canary（`.crx`）**：各版本 Release 使用同一把固定签名私钥，无需卸载旧版，直接下载新版 `byok-translate-v0.5.0.crx` 并通过 `开发人员选项 → Extension install by crx` 覆盖安装即可。

### 2. 配置自己的 API Key

1. 点击工具栏 **`译 BYOK`** 图标 → 右上角齿轮 → 左侧 **翻译服务**。
2. 选择协议（DeepSeek / OpenRouter / 中转站直接选 **OpenAI 兼容**，也支持 **OpenAI Responses / Claude / Gemini** 或新建自定义配置），打开 **启用** 开关，填入 **API Key**、**接口地址** 和 **模型名**。
3. 选支持视觉的多模态模型可同时用于网页和漫画；**翻译思考强度** 默认推荐 `medium`，追求速度可选 `low` 或 `none`；网页并发数与 RPS 可在卡片下方 **高级参数** 中调整。
4. 点 **测试连接** 通过后，点 **设为默认网页服务** / **设为漫画视觉模型** 即可。

### 3. 日常使用（网页 / 漫画 / 视频）

- **网页双语**：点右侧悬浮球或按 `Alt+A`（主内容）/ `Alt+W`（整页），按 `Alt+T` 切换双语 / 仅译文；选中文字可流式查词翻译，普通输入框及 `contenteditable` 区域连按三空格或 `//zh 文本` 回车可自动中↔英互译；可在 `设置 → 术语表` 导入沉浸式翻译 JSON / CSV 术语表。
- **漫画 / 图片与 2× 超分**：打开漫画章节页点右侧 **`M`** 按钮或按 `Alt+M` 整章并发翻译，**离线 3 档 2× 超分**（`轻量` / `去噪` / `彩漫`）与翻译完全解耦，可单独为中文漫画开启或在悬浮球菜单 / `2×` 快捷按钮 / Popup 随手切换；支持导出整话译图 PDF / ZIP；任意网页图片 **右键 → 翻译图片 / 还原图片** 或 **强制重翻此图（跳过缓存）**（或在点选翻译条开启 **跳过缓存**）；悬停按住 `Alt` 瞬切原图；翻错了可在 Popup 底部点 **清30分缓存** 重翻；自建或小众漫画站可在 **设置 → 漫画 / 图片 → 站点白名单** 每行填域名（支持 `*.example.com`、`:port`、`/path/*` 与 `-排除规则`）。
- **本地漫画 / 扫描 PDF / EPUB**：点击 Popup 左下角 **更多**，即可打开 **本地漫画 / 扫描 PDF 工作台**（支持仅 2× 超分、本地 0 API 气泡精修与导出 `.pdf`/`.cbz`）、**翻译本地 EPUB**、**翻译本地 PDF** 与 **翻译字幕文件**。
- **视频字幕**：在 YouTube / Vimeo / B 站 / Video.js（Udemy / Coursera）/ Twitch / Plyr / JW Player 底部控制栏（通用 HTML5 `<video>` 为右下边缘自动隐藏药丸）直接单击字幕图标开关双语字幕（原生 CC 优先，无原生字幕时回退本地 `yt-dlp` + Whisper ASR；`Shift+单击` 强制 ASR）；悬停、右键或长按底栏图标展开快捷菜单，实时切换 `双语` / `仅译文` / `仅原文`、调节基础字号（`10–72px`）、导出双语 `.srt` 或强制 Whisper ASR。无字幕外语视频可选从 GitHub 源码仓库的 `native-asr/` 目录运行 `native-asr/install-native-host.bat` 并在 **设置 → 视频字幕** 填入 Groq / OpenAI Whisper Key。

---

## 默认快捷键

精简后的 8 条中文快捷键（均可在 `chrome://extensions/shortcuts` 自定义）：

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt+A` | 翻译 / 还原当前页面 |
| `Alt+W` | 翻译 / 还原整个页面 |
| `Alt+T` | 切换双语 / 仅译文 |
| `Alt+M` | 翻译 / 还原当前漫画章节 |
| *（按需自定义）* | 翻译当前输入框 / 打开侧边栏翻译 / 切换鼠标悬停直接翻译 / 打开 AI 写作助手 |

视频播放器页内快捷键：

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt+Shift+S` | 切换视频字幕显隐 |
| `Alt+[` / `Alt+]` / `Alt+\` | 字幕时间轴微调（±0.5s）/ 重置偏移 |
| `Alt+Shift+D` | 导出当前视频双语 `.srt` 字幕（UTF-8 BOM） |

---

## 常用配置入口

详细图文教程请阅读 **[快速上手教程（docs/QUICKSTART.md）](docs/QUICKSTART.md)**：

- **语言、主题、自定义字体、悬浮球（显隐 / `···` / `2×`）、AI 上下文预分析与专家预设**：`设置 → 基本`（右上角可一键 `中 / EN` 切换界面语言）
- **配置 AI API Key、协议、网页并发与 RPS**：`设置 → 翻译服务`（OpenAI 兼容 / OpenAI Responses / Claude / Gemini / 自定义配置，高级参数内可调并发与 RPS）
- **漫画字体、独立 2× 本地超分、并发、站点白名单、30 分钟清缓存、调试日志**：`设置 → 漫画 / 图片`
- **视频字幕样式 & Whisper ASR 配置**：`设置 → 视频字幕`
- **术语表与沉浸式翻译 JSON / CSV 导入**：`设置 → 术语表`
- **划词、输入框、PDF、EPUB 与侧边栏**：`设置 → 交互与工具`
- **Token 用量、Prompt 缓存命中与配置导入导出**：`设置 → 缓存 / 导入导出`
- **无字幕视频本地音频抽取注册**：双击运行 GitHub 源码仓库中的 `native-asr/install-native-host.bat`（不在免构建 Release `.zip` 内）

---

## 开发与验证

```bash
corepack pnpm typecheck   # TypeScript 严格类型检查
corepack pnpm test        # 全套 Vitest 单元测试
corepack pnpm build       # Vite 8 + CRXJS 生产构建
```

---

## 开源协议与致谢

- 本项目以 **[MIT License](LICENSE)** 开源发布，仅作非盈利技术学习与个人阅读辅助工具。
- 感谢开源基础架构 [open-immersive-translate](https://github.com/ymcwiki/open-immersive-translate) (MIT)、[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 及开源漫画文本检测模型社区。
