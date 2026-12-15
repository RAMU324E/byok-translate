# 隐私政策 / Privacy Policy

**最后更新日期 / Last Updated**: 2026-12-15  
**适用扩展 / Extension**: 译 BYOK (`byok-translate` / BYOK Translate)  
**开源仓库 / Repository**: https://github.com/RAMU324E/byok-translate

> 本文档同时提供 **简体中文** 与 **English** 版本，适用于 Firefox Add-ons (AMO)、Microsoft Edge Add-ons、Chrome Web Store 及自行加载的浏览器版本。  
> This document is provided in both **Simplified Chinese** and **English** for Firefox Add-ons (AMO), Microsoft Edge Add-ons, Chrome Web Store, and sideloaded builds.

---

## 中文版（简体中文）

### 1. 概述与核心原则

**译 BYOK（`byok-translate`）** 是一款开源的自带密钥（BYOK, Bring Your Own Key）浏览器双语翻译扩展，用于翻译网页、图片/漫画、视频字幕、PDF 与 EPUB 文档。

- **开发者零数据收集**：开发者不运营任何后台服务器，不设账号体系，不收集、不存储、不传输、不出售、也不向任何第三方共享用户的个人数据、浏览记录、API 密钥或翻译内容。
- **无遥测与广告追踪**：扩展内不包含任何第三方统计 SDK（如 Google Analytics）、错误上报服务、广告脚本或跨站追踪器。

### 2. 仅保存在本地浏览器的数据

扩展运行所需的全部状态均严格保存在用户本地浏览器存储空间（`chrome.storage.local`、本地临时会话存储 `chrome.storage.session` 与本地 `IndexedDB`）中，**不使用**云端同步存储（`chrome.storage.sync`）：

- **用户配置与凭证（`chrome.storage.local`）**：用户自行填写的翻译服务 API Key、接口地址（Base URL）、模型名称、目标语言、界面主题、站点规则、漫画站点白名单、术语表及偏好设置。为降低暴露风险，配置同步至普通网页内容脚本前会自动脱敏移除 API Key。
- **跨页角色记忆（仅内存驻留，不落盘）**：漫画翻译过程中的跨页角色记忆（`chapterMemories`）仅暂存于本地 Offscreen Document（Chrome/Edge）或后台事件页（Firefox）的易失性内存中（最多保留 6 个章节、10 分钟 TTL），绝不写入 `chrome.storage.local` 或持久化存储。
- **本地翻译与识别缓存（`IndexedDB`）**：网页译文缓存、图片/漫画译图缓存、视频本地 ASR 转录缓存（`imt_byok_asr_cache`，LRU 保留最近 100 条），仅用于避免重复调用 API 与加速浏览。
- **本地 BYOK 用量统计（`chrome.storage.local`）**：在 `byokUsageStatsV1` 中仅记录最近 30 天的本地请求次数、输入/输出 Token 数、Prompt Cache 命中数与本地缓存命中数（按服务与场景汇总），不记录具体文本内容，且永不上传。
- **本地脱敏调试日志（`chrome.storage.session` / 可选本地文件）**：扩展在本地临时会话存储（`chrome.storage.session`）中维护最多 200 条自动脱敏（过滤 API Key 等敏感字段）的环形调试日志缓冲区，随浏览器退出或用户手动清除而销毁；仅当用户主动开启日志落盘并授予可选 `nativeMessaging` 权限后，才会通过本地 Native Host 写入本地 `debug.log`。

### 3. 用户主动触发的第三方翻译与 AI 请求（BYOK）

扩展仅在**用户主动触发翻译操作**（例如点击翻译按钮、快捷键、右键菜单、视频 AI 字幕按钮，或用户为特定网站显式启用自动翻译）时，由用户浏览器**直接**向用户所选定的第三方翻译或 AI 接口发起网络请求：

- **传输内容**：仅限当次翻译所需的最小数据——网页可见文本片段、选中文本、输入框文本、视频字幕轨道、本地 EPUB/PDF 提取文本，或经本地模型裁切后的漫画/图片区域图像。
- **接收方**：完全由用户在设置中指定，包括但不限于 OpenAI、Anthropic (Claude)、Google (Gemini / Google 翻译)、Microsoft (微软翻译)、DeepSeek、Groq、用户自托管的本地模型服务（如 Ollama / LM Studio）或用户自行填写的自定义兼容接口。
- **隐私约束**：上述直连请求不受本扩展开发者中转或留存，其数据处理规则受对应第三方服务商自身的隐私政策约束。

### 4. 本地端侧处理（图像检测与文档解析）

- 漫画/图片气泡与文字区域检测及可选 2× 本地超分采用打包在扩展内的 **ONNX Runtime Web（`RT-DETR v4-s INT8` 与超分模型，WebGPU/WASM）**，在本地浏览器 Offscreen Document（Chrome/Edge）或后台事件页（Firefox）中完全离线执行。
- 本地漫画工作台（`.cbz` / `.zip` / 扫描 `.pdf` / 图片）、本地 EPUB 翻译器、本地 PDF 阅读器与本地字幕文件解析与打包均在用户设备本地完成，原文件不会上传至开发者服务器；仅在用户执行翻译时将待译文本或图像片段发送至用户配置的 BYOK 接口。

### 5. 可选权限：本地原生消息（`nativeMessaging`）

`nativeMessaging` 为**可选权限**，安装扩展时不会申请，仅当用户在设置页主动点击授权并自行安装本仓库提供的本地 `native-asr` 辅助宿主（`com.immersive.byok.asr`）后才会启用，且严格限定于两项本地功能：

1. **按需无字幕视频音频抽取**：仅在用户点击外语无字幕视频上的「AI 字幕」按钮时，调用本地 `ffmpeg` / `yt-dlp` 抽取音频并发送至用户配置的 Whisper 语音识别接口（无常驻后台进程）。
2. **可选本地脱敏调试日志落盘**：仅在用户手动开启时将脱敏日志写入本地轮转文件 `debug.log`（2 MB 上限）。

### 6. 可选远程规则订阅

默认情况下扩展仅使用内置的本地站点适配规则。如果用户在配置中**主动添加并启用**远程规则订阅地址（仅支持 HTTPS 或 `localhost`）：

- 扩展会通过不携带凭证（`credentials: "omit"`）的请求获取**纯 JSON 格式**的站点选择器规则（单次响应上限 1 MB，每 24 小时按需刷新并缓存于 `chrome.storage.local`）。
- 远程规则加载器会严格校验数据结构、移除 `injectedCss` / `additionalInjectedCss` 与 `style` 属性并拦截高危正则，**绝不下载或执行任何远程代码**。

### 7. 用户控制与数据删除

用户随时对所有本地数据拥有完全控制权：

- 在扩展弹窗或 `设置 → 缓存 / 导入导出` / `设置 → 漫画 / 图片` 中一键清除最近 30 分钟缓存、清空全部翻译/图片缓存、重置 Token 用量统计或清除调试日志。
- 在 `设置 → 缓存 / 导入导出` 中导出或导入本地配置。
- 在浏览器扩展管理页随时撤销可选权限（如 `nativeMessaging`）或卸载扩展，浏览器将彻底删除扩展存储的全部本地数据。

### 8. 政策变更与联系方式

如扩展功能调整涉及本隐私政策更新，将在本仓库 `PRIVACY.md` 中同步更新并标明最新日期。  
如有隐私合规疑问或反馈，请通过 GitHub Issues 联系维护者：  
https://github.com/RAMU324E/byok-translate/issues

---

## English Version

### 1. Overview & Core Principles

**BYOK Translate (`byok-translate`)** is an open-source, Bring-Your-Own-Key (BYOK) bilingual translation browser extension for web pages, manga/images, video subtitles, PDFs, and EPUB ebooks.

- **Zero Developer Data Collection**: The developer operates no backend servers, requires no user accounts, and does not collect, store, transmit, sell, or share any personal data, browsing history, API keys, or translated content.
- **No Analytics, Telemetry, or Ad Tracking**: The extension contains no third-party analytics SDKs, crash-reporting trackers, advertising scripts, or cross-site tracking mechanisms.

### 2. Local-Only Browser Storage

All extension state is stored strictly inside your local browser (`chrome.storage.local`, local ephemeral `chrome.storage.session`, and local `IndexedDB`). The extension does **not** use `chrome.storage.sync`:

- **Settings & Credentials (`chrome.storage.local`)**: User-supplied API keys, provider base URLs, model names, language preferences, theme, site rules, manga domain allowlists, glossaries, and UI preferences. API keys are redacted before configuration updates are relayed to ordinary webpage content scripts.
- **Cross-Page Character Memory (Volatile In-Memory Only)**: Cross-page character memory used during manga translation (`chapterMemories`) is held strictly in volatile memory inside the local Offscreen Document (Chrome/Edge) or local background Event Page (Firefox) (maximum 6 chapters, 10-minute TTL) and is never persisted to `chrome.storage.local` or disk.
- **Local Caches (`IndexedDB`)**: Web translation cache, translated manga/image cache, and local video ASR transcript cache (`imt_byok_asr_cache`, LRU cap of 100 videos), used solely to avoid redundant API calls and speed up rendering.
- **Local BYOK Usage Statistics (`chrome.storage.local`)**: Rolling 30-day aggregate counters stored under `byokUsageStatsV1` (request counts, input/output tokens, prompt cache hits, and local cache hits by provider and scene). No translated text is stored in usage stats, and stats are never uploaded.
- **Redacted Debug Logs (`chrome.storage.session` / Optional Local File)**: A local ephemeral ring buffer of up to 200 automatically redacted diagnostic entries (with API keys and sensitive fields stripped) is kept in `chrome.storage.session` and cleared on browser exit or manual clear. Writing logs to disk (`debug.log` via Native Host) occurs **only** when the user explicitly enables it and grants the optional `nativeMessaging` permission.

### 3. User-Initiated Third-Party Translation & AI Requests (BYOK)

Data is sent over the network **only when you explicitly initiate a translation action** (such as clicking Translate, using a keyboard shortcut, selecting a context-menu action, clicking the video AI Sub button, or enabling auto-translation for a specific site). Requests are sent **directly from your browser** to the translation or AI endpoint you configured:

- **Transmitted Payload**: Strictly limited to the content needed for the requested translation—visible webpage text segments, selected text, input box text, subtitle tracks, extracted text from local EPUB/PDF files, or cropped manga/image regions.
- **Recipient**: Determined solely by your configuration, including OpenAI, Anthropic (Claude), Google (Gemini / Google Translate), Microsoft (Microsoft Translator), DeepSeek, Groq, self-hosted local models (e.g., Ollama / LM Studio), or a custom OpenAI/Anthropic/Gemini-compatible endpoint you specify.
- **Third-Party Policies**: Because requests go directly from your browser to your chosen provider without passing through any developer server, processing of those requests is governed by the privacy policy of the provider you choose.

### 4. On-Device Processing (Image Detection & Local Files)

- Speech-bubble / text-region detection and optional offline 2× super-resolution for manga/images run entirely on-device inside an MV3 Offscreen Document (Chrome/Edge) or local background Event Page (Firefox) using bundled **ONNX Runtime Web (`RT-DETR v4-s INT8` and upscaler models, WebGPU/WASM)**.
- Local Manga / Scanned PDF Studio (`.cbz`, `.zip`, scanned `.pdf`, images), Local EPUB Translator, Local PDF Reader, and Local Subtitle File Translator parse and rebuild files entirely inside your browser. Original files are never uploaded to any developer server; only extracted text or cropped image regions are sent to your configured BYOK endpoint when you run translation.

### 5. Optional Permission: Native Messaging (`nativeMessaging`)

`nativeMessaging` is an **optional permission**. It is not requested at installation and is only requested if you voluntarily install the local `native-asr` companion host (`com.immersive.byok.asr`) and explicitly click to grant permission in Options. When granted, it is used strictly for:

1. **On-Demand Captionless Video Audio Extraction**: Invoking local `ffmpeg` / `yt-dlp` only when you click the **AI Sub** button on a captionless foreign video (no persistent background daemon), sending the extracted audio to your configured Whisper API endpoint.
2. **Optional Local Rotating Debug Log**: Writing locally redacted diagnostic entries to a local `debug.log` file (2 MB rotation) only when explicitly enabled by the user.

### 6. Optional Remote Rule Subscriptions

By default, the extension relies exclusively on bundled local site-adaptation rules. If you manually configure and enable a remote rule subscription URL (HTTPS or `localhost` only):

- The extension fetches **plain JSON rule data only** (`credentials: "omit"`, 1 MB maximum response size, refreshed at most once every 24 hours and cached in `chrome.storage.local`).
- Every fetched rule is schema-validated, stripped of `injectedCss` / `additionalInjectedCss` / `style` attributes, and checked against catastrophic regex backtracking. **No remote executable code is ever downloaded or executed.**

### 7. User Control & Data Deletion

You retain complete control over all locally stored data at any time:

- Clear the last 30 minutes of caches, purge all translation/image caches, reset token usage statistics, or clear debug logs directly from the Popup or `Options → Cache / import and export` / `Options → Manga / Image`.
- Export or import local settings under `Options → Cache / import and export`.
- Revoke optional permissions (such as `nativeMessaging`) or uninstall the extension via your browser's extension settings to permanently remove all locally stored extension data.

### 8. Changes & Contact

Updates to this Privacy Policy will be published in `PRIVACY.md` in the public repository with an updated effective date.  
For privacy questions or compliance inquiries, please open an issue at:  
https://github.com/RAMU324E/byok-translate/issues
