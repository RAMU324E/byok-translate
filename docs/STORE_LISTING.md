# Store Submission Pack — Firefox AMO, Microsoft Edge Add-ons & Chrome Web Store

Copy-paste-ready metadata, single-purpose statement, permission justifications, privacy practice answers, reviewer test guide, Firefox AMO source-review notes, and pre-submission compliance checklist for **BYOK Translate (`byok-translate`)**.

---

## 1. Store Metadata & Listing Copy

### Extension Name
- **English (`en`)**: `BYOK Translate`
- **简体中文 (`zh_CN`)**: `译 BYOK`

### Short Summary (Chrome Web Store limit: ≤ 132 characters)
- **English** *(117 chars)*:
  ```text
  Open-source BYOK bilingual translator for web pages, manga/images, videos, PDFs, and EPUBs with your own AI API keys.
  ```
- **简体中文** *(72 chars)*:
  ```text
  开源 BYOK 双语翻译扩展：支持网页、漫画/图片（本地 RT-DETR）、视频字幕、PDF 与 EPUB，自带 API Key，无账号无遥测。
  ```

### Suggested Store Categories & Links
- **Primary Category**: `Productivity` (CWS) / `Productivity` (Edge Add-ons)
- **Homepage / Website URL**: `https://github.com/RAMU324E/byok-translate`
- **Support URL**: `https://github.com/RAMU324E/byok-translate/issues`
- **Privacy Policy URL**: `https://github.com/RAMU324E/byok-translate/blob/main/PRIVACY.md`
- **Languages**: `English`, `Chinese (Simplified)`

### Search Terms / Keywords — Microsoft Edge Add-ons Partner Center (7 EN + 7 ZH)

Copy-paste directly into **Microsoft Edge Add-ons Partner Center → Store listings → Search terms** (maximum 7 terms per language, ≤ 30 characters per term, ≤ 21 single words total) once `v0.4.22` goes Live:

- **English (`en`, 7 terms — 14 words total)**:
  1. `bilingual translator`
  2. `PDF translator`
  3. `manga translator`
  4. `webpage translator`
  5. `subtitle translator`
  6. `EPUB translator`
  7. `AI translator`
  - *Quick comma-separated paste*: `bilingual translator, PDF translator, manga translator, webpage translator, subtitle translator, EPUB translator, AI translator`

- **简体中文 (`zh-CN`, 7 terms)**:
  1. `双语翻译`
  2. `PDF 翻译`
  3. `漫画翻译`
  4. `网页翻译`
  5. `视频字幕翻译`
  6. `EPUB 翻译`
  7. `BYOK AI`
  - *Quick comma-separated paste*: `双语翻译, PDF 翻译, 漫画翻译, 网页翻译, 视频字幕翻译, EPUB 翻译, BYOK AI`

### Detailed Store Description — English (Copy-Paste Ready)

```text
BYOK Translate is an open-source, Bring-Your-Own-Key (BYOK) bilingual translation extension built for reading web pages, technical documentation, academic papers, illustrated pages/comics, videos, PDFs, and EPUB ebooks.

All settings and API keys stay strictly inside your local browser storage. There are no accounts, no subscriptions, no developer servers, and no remote telemetry.

KEY FEATURES

1. Bilingual Web Page & Academic Paper Translation
- Translate main content (Alt+A) or the entire page (Alt+W) and switch instantly between bilingual and translation-only modes (Alt+T), with 14 adaptive translation themes (including Subtle underline) that look clean on both dark and light sites.
- Smart whole-page filtering skips compact view/age chips and repetitive short UI buttons by default (with an Options toggle when full UI button translation is needed on unfamiliar sites).
- Preserves code blocks, formulas, and page layouts with built-in site rules for technical documentation, forums, news sites, and academic papers (including one-click arXiv bilingual HTML/PDF reading).
- Includes streaming text selection translation with Google dictionary lookup (phonetics, definitions, bilingual examples, speech read-aloud), input box quick translation, and a native Side Panel / Firefox Sidebar for quick text translation and writing assistance.

2. Local On-Device Detection, Offline 2× Super-Resolution & Multimodal Image Translation
- Bundled ONNX Runtime Web (RT-DETR v4-s INT8 + 3 offline 2× super-resolution models, WebGPU/WASM) runs locally in your browser to detect speech bubbles, borderless text, and optionally upscale images independently from translation.
- Right-click any web image to translate, restore, or force re-translate (bypassing cache), or hold Alt (double-tap on touchscreens) to peek at the original image.
- Built-in Local Manga / Scanned PDF Studio: import local .cbz, .zip, scanned .pdf, or image folders, upscale 2× offline with zero API calls, edit translated bubbles locally, and export to .pdf, .cbz, or .zip.

3. Native Control-Bar Video Bilingual Subtitles & Local Subtitle Files
- Native bottom control-bar integration (zero video obstruction) on YouTube, Vimeo, Bilibili, Video.js, Twitch, Plyr, and JW Player, with a quick hover/click popover for Bilingual / Translation / Original switching, adaptive font sizing, and one-click bilingual .srt export (Alt+Shift+D).
- Supports WebVTT, SRT, ASS, TTML, JSON3, XML, and live meeting bilingual captions, plus lossless real-time subtitle offset tuning (Alt+[ / Alt+] / Alt+\).
- Native CC first, with optional on-demand local audio extraction helper (native-asr) for captionless videos using your own Whisper API key.

4. Local EPUB & PDF Bilingual Readers
- Built-in side-by-side bilingual PDF reader & spread exporter for both web and local PDFs: features a collapsible outline/TOC sidebar with citation jump links, smart scroll-following auto-translate, academic display-formula / algorithm / data-table layout protection, inline translation editing, side-by-side spread or translation-only PDF export, and a responsive stacked mobile view.
- Local EPUB bilingual translator parses and rebuilds .epub archives on-device (skipping DRM-protected files and preserving inline formatting and vertical layouts) and exports bilingual or translation-only .epub files.
- Persistent local reading sessions across PDF, EPUB, and local subtitle files: automatically resumes your last reading position and saves inline translation edits locally in IndexedDB.

5. Native BYOK Protocols & Zero-Key Fallback
- Works out of the box with zero-key Google and Microsoft translation services.
- Native support for OpenAI Compatible (/chat/completions), OpenAI Responses (/v1/responses), Anthropic Claude, Google Gemini, local self-hosted models (such as Ollama / LM Studio), and unlimited custom profiles.
- Local 30-day token usage and prompt cache hit-rate dashboard (Options → Cache / import and export).

PRIVACY FIRST
- Zero developer data collection, zero analytics, zero ad tracking.
- Requests are sent directly from your browser to the translation endpoint you configure, only when you trigger translation.
- Full source code and privacy policy: https://github.com/RAMU324E/byok-translate
```

### Detailed Store Description — 简体中文 (Copy-Paste Ready)

```text
译 BYOK（BYOK Translate）是一款开源的自带密钥（Bring Your Own Key）双语翻译浏览器扩展，覆盖网页阅读、技术文档、学术论文、图文/漫画、视频字幕、PDF 与 EPUB 电子书翻译场景。

所有配置与 API 密钥仅保存在本地浏览器，无账号体系、无会员订阅、无开发者中转服务器、无远程遥测。

核心功能

1. 网页与学术论文双语翻译
- 一键翻译页面主内容（Alt+A）或整页（Alt+W），随时切换双语对照 / 仅译文（Alt+T），提供 14 款深浅网页自适应译文主题（含跟随文字色的柔和下划线）。
- 整页模式默认智能跳过计数/时间芯片与重复短操作按钮，并在设置页提供可选控件翻译开关。
- 内置海量站点适配规则，保留代码块与数学公式排版，支持 arXiv 论文一键双语 HTML / PDF 阅读。
- 支持流式划词翻译与 Google 词典查词（音标、释义、双语例句与朗读）、输入框中英互译，以及浏览器原生侧边栏快译与写作辅助。

2. 本地端侧检出 + 离线 2× 超分 + 多模态图文 / 漫画翻译
- 内置本地 ONNX Runtime Web（RT-DETR v4-s INT8 文本检测 + 3 档离线 2× 保线条超分模型，WebGPU/WASM 离线运行），超分与翻译完全解耦，结合用户自配多模态视觉模型完成译文嵌字，保留原图横竖排布局。
- 支持任意网页图片右键「翻译 / 还原图片」与「强制重翻此图」，悬停按住 Alt（触屏双击）瞬切原图对比。
- 内置本地漫画 / 扫描版 PDF 工作台：支持导入本地 .cbz / .zip / 扫描 .pdf / 图片文件夹，支持仅 2× 超分、零 API 本地气泡精修嵌字与整本导出 .pdf / .cbz / .zip。

3. 原生底栏视频双语字幕与本地字幕翻译
- 原生嵌入 YouTube、Vimeo、B 站、Video.js、Twitch 等播放器底栏（零遮挡画面），悬停/右键可实时切双语/仅译文/仅原文、自适应调字号与一键导出双语 .srt（Alt+Shift+D）。
- 兼容 WebVTT / SRT / ASS / TTML / JSON3 / XML 与实时会议字幕，支持无损实时调轴（Alt+[ / Alt+] / Alt+\）。
- 优先开启原生 CC，支持本地字幕文件翻译，并可选配合本地 native-asr 辅助工具与自备 Whisper API Key 为无字幕视频按需生成双语字幕。

4. 本地 EPUB 与 PDF 双语阅读
- 内置在线与本地左右双页并排 PDF 双语阅读器与对开导出器：支持可折叠目录大纲（TOC）侧栏与引用跳转、跟随滚动的智能自动翻译、学术独立公式 / 伪代码 / 三线数据表排版保护、译文行内手动精修校订、导出双页对开或单页译文 PDF，以及移动端窄屏自适应上下对照视图。
- 本地 EPUB 双语电子书翻译器在浏览器端纯本地解析与回包（跳过 DRM 加密文件，保留行内格式与竖排样式），支持导出双语对照或仅译文 .epub。
- 跨 PDF、EPUB 与本地字幕文件的本地阅读断点恢复：基于本地 IndexedDB 自动记住上次阅读页码/章节与行内校订译文。

5. 多协议 BYOK 与免 Key 开箱即用
- 默认内置免 Key 的 Google / 微软翻译，安装即可使用。
- 原生支持 OpenAI 兼容（/chat/completions）、OpenAI Responses（/v1/responses）、Claude (Anthropic)、Gemini (Google)、本地 Ollama / LM Studio 及无限自定义接口配置。
- 内置本地 30 天 Token 用量与 Prompt 缓存命中率统计面板（设置 → 缓存 / 导入导出）。

隐私保护
- 开发者零数据收集、无遥测统计、无广告追踪。
- 仅在用户主动触发翻译时，由浏览器直连用户自行配置的翻译接口。
- 完整开源代码与隐私政策：https://github.com/RAMU324E/byok-translate
```

---

## 2. Single-Purpose Statement (Chrome Web Store Mandatory Field)

- **English (Copy-Paste into CWS "Single purpose description")**:
  ```text
  All-in-one BYOK bilingual translation for web pages, manga/images, videos, PDFs, and EPUBs using user-supplied translation or AI API endpoints.
  ```
- **简体中文（Edge Add-ons 备注参考）**:
  ```text
  使用用户自备翻译或 AI 接口，提供一体化的网页、漫画/图片、视频字幕、PDF 与 EPUB 双语翻译功能。
  ```

---

## 3. Exact Permission Justification Table (CWS & Edge Add-ons)

Copy-paste the **Justification (EN)** directly into the Chrome Web Store **Privacy Practices → Permission justifications** fields or the Edge Add-ons **Notes for certification**.

| Permission | Scope | Justification (EN — Copy-Paste Ready) | 权限用途说明（中文对照） |
| :--- | :--- | :--- | :--- |
| `storage` | Required | Stores user settings, BYOK API keys, custom endpoints, site adaptation rules, glossaries, local rolling 30-day token usage counters, and cached optional JSON rule feeds strictly in `chrome.storage.local`, plus an ephemeral local ring buffer (up to 200 redacted debug log entries) in `chrome.storage.session` (no cloud sync, no developer servers). | 仅在 `chrome.storage.local` 本地保存用户配置、API 密钥、站点规则、术语表、30 天本地用量统计与可选远程规则缓存，并在 `chrome.storage.session` 临时保存最多 200 条脱敏调试日志（无云同步、无开发者服务器）。 |
| `alarms` | Required | Schedules a daily background alarm (`imt:remote-rules`) to check for user-configured plain JSON site-rule subscriptions; it performs zero network requests unless the user has manually added and enabled a remote rule URL. | 按 24 小时周期调度后台闹钟（`imt:remote-rules`）检查用户是否配置了远程 JSON 规则订阅；除非用户手动添加并启用了远程规则 URL，否则不会发起任何网络请求。 |
| `activeTab` | Required | Accesses the currently active tab on explicit user action (clicking the toolbar popup, floating dock, context menu, or keyboard shortcuts) to translate the active page, selection, input box, or images. | 在用户点击图标、菜单或快捷键时访问当前活动标签页以执行翻译与还原。 |
| `contextMenus` | Required | Registers 4 right-click context menu items: Translate page / Show original (`page`, `imt-translate-page`), Translate selected text (`selection`, `imt-translate-selection`), Translate / Restore image (`image`, `byok-translate-image`), and Force re-translate image (bypass cache) (`image`, `byok_force_retranslate_manga_image`). | 注册 4 项右键菜单：翻译网页 / 显示原文（`imt-translate-page`）、翻译选中文本（`imt-translate-selection`）、翻译 / 还原图片（`byok-translate-image`）与强制重翻此图（跳过缓存，`byok_force_retranslate_manga_image`）。 |
| `scripting` | Required | Injects the translation content script on demand into tabs that were already open before the extension was installed, updated, or reloaded so user-triggered translation works immediately without requiring a page refresh. | 按需向安装/更新扩展前已打开的标签页补注入内容脚本，避免用户必须刷新页面才能翻译。 |
| `tabs` | Required | Queries the active tab to route popup/shortcut/context-menu commands, cleans up per-tab translation state when tabs close (`tabs.onRemoved`), redirects intercepted PDF tabs to the built-in bilingual PDF reader when enabled, and opens local extension tool pages (Options, Local Manga Studio, Local EPUB/PDF/Subtitle translators, or Side Panel fallback tab on browsers without Side Panel support). | 查询当前标签页路由命令、标签关闭时清理状态、按需打开内置 PDF 阅读器与本地工具页（漫画工作台/EPUB/PDF/字幕及移动端侧边栏回退页）。 |
| `webNavigation` | Required | Listens to `onCommitted` and `onHistoryStateUpdated` on the top frame to reset translation badges on full navigations and notify the content script of Single-Page Application (SPA) route changes so auto-translation rules and subtitle/image observers stay synchronized. | 监听顶层页面跳转与 SPA 路由变化，及时重置角标并同步自动翻译及字幕/图片观察器状态。 |
| `webRequest` | Required | Uses a read-only `webRequest.onHeadersReceived` listener on `main_frame` responses to detect `Content-Type: application/pdf` (including extensionless PDF URLs such as academic paper links) only when the user enables automatic bilingual PDF viewer interception. Does not block or modify general web requests. | 仅在用户开启自动 PDF 双语阅读拦截时，只读检测主文档 `application/pdf` 响应头（兼容无 `.pdf` 后缀的论文链接），不修改普通网页流量。 |
| `sidePanel` | Required | Opens and manages the browser's native Side Panel (`src/ui/sidepanel/index.html`) for quick text translation, AI chat, and writing assistance alongside the active web page. | 打开并管理浏览器原生侧边栏，提供对照快译、AI 对话与写作辅助。 |
| `declarativeNetRequest` | Required | Applies (1) bundled static anti-hotlink `Referer` rules (`public/dnr-rules.json`, IDs `9001–9028`) plus dynamic extension-initiated session-only `Referer` rules (IDs `9501–9530`, scoped to `initiatorDomains: [extId]`) so cross-origin web images the user explicitly translates can be fetched without HTTP 401/403 hotlink rejections, and (2) extension-initiated session-only `Origin` header rules for local self-hosted LLM servers on ports `:11434` / `:1234` (e.g., Ollama / LM Studio) so local AI endpoints work without CORS errors. | 用于两项用途：(1) 内置静态防盗链 `Referer` 规则（`public/dnr-rules.json`，ID `9001–9028`）与仅限扩展自身发起（`initiatorDomains: [extId]`）的会话级动态 `Referer` 规则（ID `9501–9530`），用于用户主动翻译跨域图片时避免 401/403 拒访；(2) 仅针对扩展自身发起的本地 LLM（`:11434` / `:1234` 端口）请求修正 `Origin` 头以解决本地 CORS 拦截。 |
| `offscreen` | Required | Creates a single-instance MV3 Offscreen Document (reasons: `DOM_PARSER`, `BLOBS`; automatically closed after 3 minutes idle) to execute the bundled local ONNX Runtime Web (`RT-DETR v4-s INT8` WASM) text-region detector and HTML5 Canvas image typesetting, which require DOM/Canvas APIs unavailable in MV3 Service Workers. | 创建单实例 MV3 Offscreen 文档（空闲 3 分钟自动关闭），用于运行内置本地 ONNX Runtime Web WASM 文本检测与 Canvas 译图排版渲染。 |
| `<all_urls>` | Host Permission | Required so users can translate arbitrary web pages, images, subtitles, and PDFs on any website they choose to visit, and so the background service worker can send direct client-side translation requests to any user-configured BYOK API endpoint (official providers, self-hosted Ollama, or custom compatible endpoints) without CORS failures. | 允许用户在任意浏览的网站上执行网页/图片/字幕/PDF 翻译，并允许后台直连用户自配的任意 BYOK 翻译或本地模型接口。 |
| `nativeMessaging` | **Optional Permission** *(requested only on explicit user click in Options)* | Optional and never requested at install time. Requested only when the user voluntarily installs the local `native-asr` host (`com.immersive.byok.asr`) and clicks to grant permission in Options, strictly for: (1) on-demand local audio extraction via `ffmpeg`/`yt-dlp` when the user clicks "AI Sub" on a captionless video, or (2) optionally writing redacted local diagnostic logs to a rotating `debug.log` file. | **可选权限**（安装时不申请，仅在设置页由用户主动点击授权后启用），仅用于连接用户自行安装的本地 `native-asr` 宿主执行按需无字幕视频音频抽取或可选本地脱敏日志轮转。 |

---

## 4. Chrome Web Store "Privacy Practices" Form Answers

### 4.1 Are you using remote code?
- **Answer**: **No, I am not using remote code.**
- **Supporting Explanation (if prompted)**:
  ```text
  All JavaScript, HTML, CSS, ONNX Runtime Web WASM binaries, and the RT-DETR v4-s INT8 detection model are bundled inside the extension package and executed locally under CSP "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';". Optional user-configured remote rule subscriptions fetch plain JSON selector data only (1 MB cap, credentials omitted, schema-validated with CSS/style fields stripped) and never load or execute remote code.
  ```

### 4.2 Data Usage Disclosures (Honest BYOK Guidance)

Chrome Web Store defines "data collection" broadly to include transmitting webpage content off the user's device, even when sent directly to a user-configured third-party API. To pass review cleanly without misrepresentation:

- **Developer collection**: **None** (no developer backend, no analytics, no telemetry).
- **Recommended CWS Data Usage Checkboxes**:
  - `[x]` **Website content** *(e.g., text, images, sounds, videos, or hyperlinks)* — **Recommended to declare transparently** because, when the user triggers translation, visible webpage text, subtitle tracks, or cropped image regions are sent directly from the user's browser to the user-selected translation/AI endpoint (Google, Microsoft, OpenAI, Anthropic, Gemini, or user-specified custom endpoint).
  - `[ ]` Personally identifiable information — **Unchecked**
  - `[ ]` Health information — **Unchecked**
  - `[ ]` Financial and payment information — **Unchecked**
  - `[ ]` Authentication information — **Unchecked** *(User BYOK API keys are stored strictly in `chrome.storage.local` and sent only in authorization headers directly to the user's chosen API provider—never collected by the developer.)*
  - `[ ]` Personal communications — **Unchecked**
  - `[ ]` Location — **Unchecked**
  - `[ ]` Web history — **Unchecked**
  - `[ ]` User activity — **Unchecked**
- **Mandatory Limited Use Certifications (Check all 3)**:
  - `[x]` I do not sell or transfer user data to third parties, outside of the approved use cases.
  - `[x]` I do not use or transfer user data for purposes that are unrelated to the item's single purpose.
  - `[x]` I do not use or transfer user data to determine creditworthiness or for lending purposes.
- **Privacy Policy URL**:
  ```text
  https://github.com/RAMU324E/byok-translate/blob/main/PRIVACY.md
  ```

---

## 5. Reviewer Test Guide (No Paid API Key Required)

Copy-paste into **Chrome Web Store → Testing instructions** or **Edge Add-ons → Notes for certification**:

```text
No paid API key or account is required to test the core features of BYOK Translate. Zero-key Google and Microsoft translation services are built in out of the box.

1. Bilingual Web Page Translation (Zero-Key):
   - Open any public English or Chinese article (e.g., https://en.wikipedia.org/wiki/Translation or https://arxiv.org/).
   - Click the "BYOK Translate" toolbar icon and click "Translate Page" (or press Alt+A).
   - Verify bilingual paragraphs appear cleanly below the original text.
   - Press Alt+T (or toggle display mode in the popup) to switch between bilingual and translation-only mode, then press Alt+A to restore the original page.

2. Selection Translation & Side Panel (Zero-Key):
   - Highlight a word or sentence on any webpage and use the floating selection popup or right-click → "Translate selected text".
   - Click the "BYOK Translate" toolbar icon → click the "Text" / Side Panel button in the popup (or "More → Open side panel") to verify quick text translation in the native browser Side Panel.

3. Local Document & Manga Studio Tools (No External Account Needed):
   - Click the toolbar icon → click "More" at the bottom-left of the popup.
   - Open "Local EPUB Translator", "Local PDF Reader", "Local Subtitle Translator", or "Local Manga / Scanned PDF Studio" to verify local file loading and UI workflows.
   - In Local Manga Studio, import any local image/CBZ/PDF to verify on-device preview and zero-API bubble editing/export UI.

4. Settings, Language Toggle & Local Usage Dashboard:
   - Open Extension Options (toolbar popup → gear icon).
   - Click the "中 / EN" toggle in the top header to verify instant bilingual UI switching.
   - Open "Options → Services" to inspect BYOK provider configuration (OpenAI Compatible, OpenAI Responses, Claude, Gemini, Custom Providers, and zero-key Google/Microsoft).
   - Open "Options → Cache / import and export" to verify the local 30-day usage dashboard, cache purge / usage stats reset controls, and settings export/import.

5. Optional `nativeMessaging` Permission:
   - `nativeMessaging` is declared under `optional_permissions` and is NOT requested during installation or standard translation. It is only prompted if a user explicitly clicks to authorize the optional local native-asr helper under Options.
```

---

## 6. Pre-Submission Asset & Compliance Checklist

### 6.1 Store Visual Assets & Copyright Safety
- [ ] **Store Icon**: `128×128` PNG (`public/icons/icon-128.png`) — transparent/clean edges, matches manifest icon.
- [ ] **Screenshots (`1280×800` PNG/JPEG, 2–5 images)**:
  - **CRITICAL COPYRIGHT & POLICY WARNING**: Do **NOT** use screenshots containing copyrighted commercial manga/anime pages, scanlation/aggregator domains, brand logos you do not own, or any adult/NSFW websites! Both Chrome Web Store and Microsoft Edge Add-ons actively reject listings for third-party copyright infringement or adult content in store assets.
  - **Safe screenshot subjects**:
    1. Bilingual web article on Wikipedia / GitHub open-source README / arXiv open-access paper (`1280×800`).
    2. Original, self-drawn, or public-domain / CC0 comic panel demonstrating before/after local RT-DETR bubble translation (`1280×800`).
    3. Clean Options page (`Options → Services` or `Options → General` showing Warm Paper / Warm Charcoal themes and `中 / EN` toggle) + Popup (`1280×800`).
    4. Local EPUB Bilingual Translator or Local Manga Studio with public-domain / synthetic sample artwork (`1280×800`).
    5. Local 30-day Token Usage & Prompt Cache dashboard (`Options → Cache / import and export`, `1280×800`).
- [x] **Promo Tiles**:
  - Small promo tile: `440×280` PNG (`docs/images/store/promo-small-440x280.png`, required by CWS & Edge).
  - Large / Marquee promo tile: `1400×560` PNG (`docs/images/store/promo-large-1400x560.png`, Edge large promotional tile & CWS marquee).

### 6.2 Technical & Policy Pre-Flight
- [ ] Verify `PRIVACY.md` is committed and live on the `main` branch at `https://github.com/RAMU324E/byok-translate/blob/main/PRIVACY.md` before submitting.
- [ ] Verify `manifest.json` in the release ZIP has `manifest_version: 3`, `"nativeMessaging"` under `optional_permissions` (not `permissions`), and zero unused permissions.
- [ ] Verify build ZIP uses POSIX `/` paths and excludes `.git`, `node_modules`, source maps (if unwanted), and local test artifacts.
- [ ] Confirm `_locales/en/messages.json` and `_locales/zh_CN/messages.json` match the store listing names and summaries (`extDesc` ≤ 132 chars).
- [ ] Verify there are no references to copyrighted titles, scanlation sites, or adult domains in the store description, screenshots, or promotional copy.

### 6.3 Platform Comparison: Firefox AMO vs. Microsoft Edge Add-ons vs. Chrome Web Store

| Item | Firefox Add-ons (AMO) | Microsoft Edge Add-ons | Chrome Web Store |
| :--- | :--- | :--- | :--- |
| **Developer Registration Fee** | **`$0` (Free)** | **`$0` (Free)** | **`$5` one-time fee** |
| **Desktop Compatibility** | Firefox 140+ (Windows / macOS / Linux) | Microsoft Edge (Windows / macOS / Linux) | Google Chrome & Chromium browsers |
| **Android Mobile Benefit** | **Unlocks official install & automatic updates in Firefox for Android (142+)** | **Unlocks official Extension ID install & automatic updates in Microsoft Edge for Android** (no manual `.crx` sideloading required once approved) | Desktop Chrome Web Store only (Android Chrome does not support extensions) |
| **Upload Artifacts** | `byok-translate-v<ver>-firefox.xpi` + `byok-translate-v<ver>-firefox-source.zip` | `byok-translate-v<ver>.zip` | `byok-translate-v<ver>.zip` |
| **Review Strictness & Speed** | Automated `web-ext lint` + human source-build verification (2–7 business days for first listed submission; self-distributed signing usually minutes) | Generally faster review; checks manifest permissions, privacy policy, and screenshot compliance | Stricter manual review for `<all_urls>`, `webRequest`, `declarativeNetRequest`, and `offscreen`; expects clear Single-Purpose & permission justifications |
| **Recommended Submission Order** | **1st (Free, artifacts & source archive already generated)** | **2nd (Free, immediate Android Edge benefit)** | **3rd (After verifying all CWS justifications, screenshots, and `PRIVACY.md` URL)** |

---

## 7. Firefox AMO & Automated Store Submission Pack (Copy-Paste Ready)

### 7.1 AMO Submission Settings & CLI Release Workflow (`v0.4.22+`)
- **Submission Portal**: `https://addons.mozilla.org/developers/addon/submit/agreement`
- **Distribution Channel**:
  - **On this site (Listed)**: Recommended — publishes to AMO for Desktop Firefox (`>= 140.0`) and Firefox for Android (`>= 142.0`).
  - **On your own (Unlisted / Self-distributed)**: Optional — obtains an official Mozilla signature for direct `.xpi` distribution on GitHub Releases.
- **Add-on ID (declared in manifest)**: `byok-translate@ramu324e.github.io`
- **Compatible Platforms**: Check both **Firefox** (`140.0+`) and **Firefox for Android** (`142.0+`).
- **Extension File to Upload**: `byok-translate-v<version>-firefox.xpi` (e.g., `byok-translate-v0.4.22-firefox.xpi`, built via `corepack pnpm pack:firefox`)
- **Do you need to submit source code?**: **Yes** (bundled with Vite 8 / TypeScript / Preact)
- **Source Code Archive to Upload**: `byok-translate-v<version>-firefox-source.zip` (e.g., `byok-translate-v0.4.22-firefox-source.zip`, generated automatically alongside the `.xpi` by `corepack pnpm pack:firefox`, with `AMO_BUILD_INSTRUCTIONS.md` included at archive root).
- **Automated Store Publishing Scripts (`v0.4.22+`)**:
  - **Firefox AMO**: Run `npm run publish:firefox` (or `corepack pnpm publish:firefox`) to package and submit `byok-translate-v<version>-firefox.xpi` together with `byok-translate-v<version>-firefox-source.zip` and reviewer notes via the AMO API.
  - **Microsoft Edge Add-ons**: Run `npm run publish:edge` (or `corepack pnpm publish:edge`) to upload `byok-translate-v<version>.zip` and publish to Microsoft Edge Add-ons Partner Center (note: Edge Partner Center blocks draft edits while an earlier submission is still `In review`; wait until the active submission goes `Live` before updating store search terms or promo tiles).
- **License**: `MIT`
- **Categories**: `Language Support` / `Productivity`
- **Privacy Policy**: Paste `PRIVACY.md` (or link `https://github.com/RAMU324E/byok-translate/blob/main/PRIVACY.md`) and declare **Website content** is sent directly from the user's browser to the user's chosen translation/AI endpoint only upon explicit user translation action; developer collects zero data.

### 7.2 Notes to Reviewer (Copy-Paste into AMO "Notes to Reviewer")

```text
Thank you for reviewing BYOK Translate (byok-translate@ramu324e.github.io).

1. Reproducible Build from Source Archive
The attached source archive (byok-translate-v<version>-firefox-source.zip, e.g., byok-translate-v0.4.22-firefox-source.zip) contains AMO_BUILD_INSTRUCTIONS.md at the root.
Environment: Node.js 20.x or 22.x (LTS), pnpm 10.33.0 (via `corepack enable`).
Build commands:
  corepack enable
  pnpm install --frozen-lockfile
  pnpm build:firefox
  node scripts/pack-firefox.mjs
Output: dist-firefox/ and byok-translate-v<version>-firefox.xpi (e.g., byok-translate-v0.4.22-firefox.xpi).

2. Notes on Static Scanner Warnings (`web-ext lint` = 0 errors)
`pnpm lint:firefox` passes with 0 errors. All remaining warnings in bundled assets come strictly from unmodified upstream dependencies:
- `pdfjs-dist` (PDF.js worker dynamic font/import helpers) used exclusively for the local bilingual PDF reader/exporter.
- `onnxruntime-web` (WASM/WebGPU runtime loader) used exclusively for local offline manga text detection (RT-DETR v4-s INT8) and offline 2x image super-resolution.
All ONNX models (`public/models/*.onnx`) and WASM binaries (`public/wasm/*.wasm`, `*.mjs`) are bundled offline inside the extension package. No remote executable code is fetched or evaluated, and all production extension DOM code uses structured DOM builders with zero `innerHTML` usage.

3. Firefox MV3 Architecture & Host Permissions
- Content scripts are bundled as a standalone classic IIFE (`assets/content.iife.js`) to remain compatible with strict CSP/Trusted Types pages (such as YouTube).
- Manga detection/upscaling/rendering runs locally inside the Firefox background Event Page (no `offscreen` permission is declared in Firefox).
- Side panel uses Firefox's native `sidebar_action`.
- Because Firefox MV3 treats `<all_urls>` host permissions as user-granted, Popup and Options include a one-click host-permission prompt banner when site access has not yet been granted.

4. Zero-Key Testing Instructions
No account or paid API key is required:
1) Install the XPI and grant `<all_urls>` host permission via the extension banner or Add-ons Manager → Permissions tab.
2) Open any English or Chinese article (e.g., https://en.wikipedia.org/wiki/Translation), click the toolbar icon → "Translate Page" (or press Alt+A) to verify bilingual rendering using built-in zero-key Google/Microsoft services.
3) Press Alt+T to switch between bilingual and translation-only modes, or open Options → Basic to test instant `中 / EN` UI switching, 14 translation themes (including Subtle underline), and the whole-page UI controls toggle.
4) Open Popup → More to verify Local EPUB Translator, Local PDF Reader, Local Subtitle Translator, and Local Manga Studio.
```
