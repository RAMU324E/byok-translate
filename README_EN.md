# BYOK Translate (`byok-translate`)

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="BYOK Translate" />
</p>

<p align="center">
  <strong>Open-source BYOK bilingual translation browser extension</strong><br/>
  Local RT-DETR Manga &amp; Local Manga Studio · Bilingual Web / arXiv / EPUB / PDF · Video Subtitles &amp; On-Demand Whisper ASR · Selection / Input
</p>

<p align="center">
  <a href="https://microsoftedge.microsoft.com/addons/detail/fgkeallddhfbbeieagfipgkamagbfgdb">🧩 Install on Edge Add-ons</a> ·
  <a href="https://addons.mozilla.org/addon/byok-translate/">🦊 Install on Firefox Add-ons</a> ·
  <a href="docs/QUICKSTART.md">📖 Quickstart Guide (ZH)</a> ·
  <a href="https://github.com/RAMU324E/byok-translate/releases">📦 Download Prebuilt Release ZIP</a> ·
  <a href="PRIVACY.md">🔒 Privacy Policy</a> ·
  <a href="LICENSE">📄 MIT License</a>
</p>

<p align="center">
  <img src="docs/images/manga-demo-showcase.jpg" alt="BYOK Translate Manga & Illustrated Page Vision Showcase (Japanese Manga · Pixiv Mixed Layout · Vertical Manhwa)" />
</p>

---

## Manga Translation Showcase

> Local ONNX Runtime Web (`RT-DETR v4-s INT8`) speech-bubble & borderless-text detection paired with BYOK multimodal translation, preserving original vertical/horizontal orientation, contour-aware erasure, and cross-page character memory.

### Example 1: Mixed Horizontal Location Box & Vertical Speech Bubbles
![Manga Translation Showcase 1](docs/images/demo-manga-compare.png)

### Example 2: High-Contrast Action Panel, Shout Bubbles & Narration Boxes
![Manga Translation Showcase 2](docs/images/demo-manga-compare-2.png)

---

## Other Scenarios at a Glance

| arXiv Bilingual Reading & One-Click HTML/PDF | GitHub Docs Bilingual (Code Blocks Preserved) |
| :---: | :---: |
| ![arXiv Bilingual](docs/images/demo-arxiv-bilingual.png) | ![GitHub Bilingual](docs/images/demo-github-bilingual.png) |

| YouTube Bilingual Subtitles & Bottom-Bar Quick Menu | Streaming Selection Dictionary (TTS + Examples) |
| :---: | :---: |
| ![YouTube Subtitles](docs/images/demo-youtube-subtitles.png) | ![Selection Dictionary](docs/images/demo-selection-dict.png) |

---

## Core Features

`byok-translate` (BYOK Translate) is built from scratch with TypeScript + Preact + Vite 8 + Manifest V3, supporting **Chrome, Edge, and Firefox (Desktop 140+ & Android 142+)**. All settings and API keys stay strictly inside your local browser storage — no accounts, no paywall popups, and no remote telemetry:

> **Testing Note**: End-to-end live browser and manga translation tests in this repository were run on **DeepSeek** (via `OpenAI Compatible`); **OpenAI Responses / Claude / Gemini** follow their latest official API specifications (including reasoning/thinking controls and cross-page prefix / ephemeral prompt caching) and are covered by automated protocol tests.

- **Local RT-DETR v4-s INT8 + Decoupled 3-Tier Local 2× Super-Resolution + Multimodal Manga & Image Translation**:
  - Choose **Auto, 1, 2 or 4** under **Options → Manga / Image → Local CPU threads**. Auto displays the device’s selected thread count. The local cache reuses text detections for up to 200 pages by image content.
  - Local ONNX Runtime Web (WebGPU / WASM) detects speech bubbles and borderless floating text with 1:1.45 overlapping sliding-window slicing for long vertical webtoons. Bundles **3 offline 2× line-preserving upscalers** (`Fast` `ArtCNN C4F32`, `Clean` `Waifu2x upconv_7`, `Color` `2xHFA2k LUDVAE SPAN`; WebGPU-accelerated with automatic WASM fallback, zero external server or downloads) that are **completely decoupled from manga translation** — upscale Chinese/same-language manga standalone or toggle independently across chapters from the floating dock, optional `2×` quick button, Popup, Options, or Studio, with size limits for very large images and grayscale preservation for B&W pages.
  - Vision translation supports **OpenAI Compatible / OpenAI Responses / Claude / Gemini**, featuring cross-page character memory, manga glossaries, dominant-color quantization, contour-aware bubble erasure, and 4-edge bilinear blending for borderless text.
  - Built-in support for **434 manga sites and 145 site selector rules** with hardened cover-grid, hero-carousel, detail-page, and backdrop guards; supports **Suwayomi-style continuous multi-chapter waterfall scrolling**, **viewport-first mid-chapter scheduling**, **instant `< 100ms` flicker-free cross-chapter pickup & chapter-scoped progress badges**, **series-scoped auto-follow**, and **automatic same-language circuit breaking** (including Traditional Chinese) to save API quota; press the edge `M` button or `Alt+M` to batch-translate a whole chapter concurrently (default 10x concurrency, auto-throttled to 4x on long vertical strips), background lookahead for single-page readers & Comic Looms virtual scrolling, one-click **PDF / ZIP chapter export** from the floating quick menu (preserving wordless pages in original page order), and 403/401 hotlink self-healing via dynamic session DNR `Referer` rules.
  - Right-click any image for **Translate / Restore image** or **Force re-translate image (bypass cache)**, or toggle **Bypass cache** in the interactive picker to re-run already-translated pages cleanly from the pristine original image without ghosting; hold `Alt` (double-tap on touchscreens) to peek at the original.
  - Built-in **Local Manga / Scanned PDF Studio** (accessible from Popup → More or Options → Manga / Image): import `.cbz`, `.zip`, scanned `.pdf`, images, or folders; toggle original/translated view, force re-translate single pages, run **Upscale 2× Only (zero API calls)**, **edit bubbles & re-render locally with zero API calls** (text, orientation, font scale on 2× HD base), and export complete `.pdf` / `.cbz` / `.zip` volumes.
  - Includes **one-click 30-minute dual-cache purge** (accessible from both Popup and Options) and a **sanitized Debug Log Center** (optional local rotating `debug.log` via Native Host).
- **Big-3 Native Protocols + Unlimited Custom Endpoints (BYOK)**:
  - Streamlined provider setup with native support for **OpenAI Compatible (`/chat/completions`)**, **OpenAI Responses (`/v1/responses`)**, **Claude (Anthropic)**, and **Gemini (Google)**, plus zero-key **Google / Microsoft** fallback translators.
  - Add unlimited `+ Add custom profile` entries with selectable protocol types — connect DeepSeek, OpenRouter, Groq, Ollama, or any compatible proxy in seconds.
  - Built-in `reasoningEffort` control (`default / none / minimal / low / medium / high / max`) for reasoning models.
- **Warm Paper & Warm Charcoal Dual Themes, Customization & Full Bilingual UI Toggle**:
  - Low-glare light and dark themes (Light / Dark / System), **14 adaptive translation themes** (including solid underline and a neutral translucent **Subtle underline** following page text color), **custom translation font family**, a **global floating button visibility toggle**, and optional dock **`···` menu** (tap-to-open on mobile) and **`2×` upscale quick-action buttons**.
  - Native Chrome `_locales` support plus a **one-click `中 / EN` toggle** in the Options header that switches Popup, all 9 Options tabs, Side Panel, Local Manga Studio, EPUB Translator, PDF reader, Subtitle File translator, and page overlays cleanly.
- **Native Bottom-Bar Video Subtitles, Live Meeting Captions & On-Demand Whisper ASR**:
  - **Native Bottom Control Bar Integration (Zero Video Obstruction)**: Embedded directly into YouTube, X/Twitter, Vimeo, Bilibili, Video.js (Udemy / Coursera), Twitch, Plyr, and JW Player bottom control bars; generic HTML5 `<video>` uses an auto-hiding bottom-right edge pill that only appears on pointer movement. Built-in adapters cover **200 video subtitle sites** (YouTube, Netflix, Disney+, Twitch, Crunchyroll, Coursera, Udemy, etc.) plus **live meeting bilingual captions** (Google Meet, Zoom, Microsoft Teams, etc.), supporting WebVTT / SRT / ASS / TTML / JSON3 / XML.
  - **Adaptive subtitle size**: Both lines scale with the player by default, using 1280 × 720 as the reference size. Turn this off under **Options → Video subtitles → Subtitle appearance** to keep a fixed font size.
  - **Quick Popover Menu & Layout Controls**: Hover, right-click, or long-press the bottom-bar subtitle icon to switch **Bilingual** / **Translation** / **Original** live, adjust the base font size (`10–72px`), toggle subtitles, export bilingual `.srt`, or force Whisper ASR; supports configurable line width & vertical height, short-cue sentence merging, automatic lift above player controls, and mobile touch dragging.
  - **Native CC First, Whisper ASR Fallback**: Single click toggles active subtitles; when off, probes and enables existing native CC first before falling back to local `yt-dlp` + Whisper ASR (`Shift+Click` or the popover menu forces ASR; the local `native-asr` helper launches strictly on demand with zero background daemon).
  - **Reversible Native Caption Hiding & Playback Guards**: Automatically suppresses native player captions while active to prevent double subtitles (restored on disable), skips same-language tracks (including Traditional → Simplified Chinese), protects active sessions across YouTube mid-roll ads, supports HLS incremental live streams, and renders the first translated cue immediately.
  - **Shortcuts**: `Alt+Shift+S` (toggle visibility), `Alt+[` / `Alt+]` / `Alt+\` (lossless real-time offset without re-calling the LLM), `Alt+Shift+D` (export UTF-8 BOM bilingual `.srt`).
- **Webpage Translation Engine, Glossaries & Reading Suite**:
  - **661 built-in web site adaptation rules** (Reddit, X, GitHub, BBC, Bluesky, GitLab, AO3, Hacker News, etc.) and 7 **Smart Auto** domain prompt presets; features additive rule merging, open Shadow DOM & same-origin iframe traversal, CLD3 language detection, AI batch recursive bisection, streaming anti-jitter & duplicate guard, smart whole-page skipping of compact view/age chips and repetitive short UI buttons (with an optional **Translate buttons & controls in whole-page mode** toggle in Options), and an optional **AI Context Enhancement** toggle (`AI page pre-analysis & dynamic glossary`).
  - **Immersive Translate Glossary Import**: Import JSON / CSV glossaries exported from Immersive Translate under `Options → Glossary`.
  - **Local EPUB & Subtitle Translators with Reading Memory & Inline Editing**: parses and rebuilds `.epub` archives locally (skipping EPUB 3 `nav` TOCs, rejecting DRM books, preserving inline tags and Japanese `vertical-rl` layouts) and translates local `.srt`/`.vtt`/`.ass` subtitle files (preserving multi-line ASS override tags). Backed by a dedicated IndexedDB reading session store (physically isolated from translation cache clearing) for **1-click Recent Reading resume** and **dual-layer inline revision editing** preserved across service switches and re-translation.
  - **Side-by-Side PDF Bilingual Reader & arXiv Paper Helper**: Built-in web and local **side-by-side PDF bilingual reader** with automatic vector obstacle protection for standalone Display Math, `Algorithm` pseudocode, and 3-line Booktabs data tables, viewport-first auto-follow scheduling, collapsible outline drawer & internal link jumping, double-click inline translation editing, zero-extra-API bilingual spread or translation-only PDF export, stacked mobile layout down to `350px`, and scanned-PDF guidance to Manga Studio; plus arXiv helper for one-click bilingual abstract, HTML, and PDF reading.
  - **BYOK Token Usage & Prompt Cache Dashboard**: track Today / 7d / 30d API requests, input/output tokens, Prompt Cache hit rate, and local cache hits broken down by provider and scene (web / manga / EPUB) under `Options → Cache / import and export`.
  - **Streaming Selection Translation & Google Dictionary Mode** (Google phonetics/definitions/examples dictionary mode plus streaming AI explanations, bilingual example sentences, native Web Speech read-aloud, and copy feedback), **auto bidirectional input box translation** (supports standard inputs and `contenteditable` editors via triple-space or `//zh <text>` + Enter, floating bar off by default), side panel AI chat, and AI writing assistant.

---

## UI Screenshots

| Basic Options (Warm Paper Light · `中 / EN`) | Manga / Image Options (Warm Charcoal Dark) |
| :---: | :---: |
| ![Options Basic Light](docs/images/options-basic-light.png) | ![Options Manga Dark](docs/images/options-manga-dark.png) |

| Popup (Light) | Popup (Dark) |
| :---: | :---: |
| ![Popup Light](docs/images/popup-light.png) | ![Popup Dark](docs/images/popup-dark.png) |

### Android Live Preview (Edge Canary + `.crx`)

| Live Manga Translation on Android (Local RT-DETR + DeepSeek) | Mobile Bottom-Sheet Popup |
| :---: | :---: |
| <img src="docs/images/demo-mobile-manga.png" width="300" alt="Live manga translation on Android Edge Canary" /> | <img src="docs/images/demo-mobile-popup.png" width="300" alt="Mobile bottom-sheet popup on Android" /> |

---

## Quickstart

> Full guide (Chinese): **[docs/QUICKSTART.md](docs/QUICKSTART.md)**

### 1. Install the Extension (Desktop Chrome / Edge / Firefox & Android Phone / Tablet)

**Desktop (Edge / Firefox / Chrome)**:
1. **Microsoft Edge (One-Click Store Install)**: Install directly from [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/fgkeallddhfbbeieagfipgkamagbfgdb) with automatic updates.
2. **Firefox (Desktop 140+ / Android 142+)**: Install directly from [Firefox Add-ons (AMO)](https://addons.mozilla.org/addon/byok-translate/) with automatic updates (`byok-translate-v0.5.0-firefox.xpi` is also attached in Releases). After installing on Firefox MV3, grant site access from the prompt banner in Popup/Options or the extension's Permissions tab.
3. **Chrome (or Edge Unpacked)**: Download `byok-translate-v0.5.0.zip` from [Releases](https://github.com/RAMU324E/byok-translate/releases), extract it to a permanent folder, open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, and click **Load unpacked** to select the folder.

**Android Phones & Tablets (Responsive Touch UI)**:
- **Firefox for Android (One-Click Store Install)**: Open [Firefox Add-ons (AMO)](https://addons.mozilla.org/addon/byok-translate/) in Firefox for Android and tap **Add to Firefox** (updates automatically; grant site access under the extension's Permissions tab after install).
- **Microsoft Edge Canary (Recommended)**: Download `byok-translate-v0.5.0.crx` from [Releases](https://github.com/RAMU324E/byok-translate/releases) → open `Settings → About Microsoft Edge` and tap the version number repeatedly to unlock **Developer options** → open `Developer options → Extension install by crx` and select the `.crx` file.
- **Mises / Lemur Browser**: Load `byok-translate-v0.5.0.zip` or `.crx` directly from the browser's extensions page.
- Touch tips: Tap the edge dock to translate, **long-press the edge dock** for the quick menu (or enable the tap-to-open **`···` menu button** and **`2×` upscale quick button** under `Options → General`), **double-tap** any translated manga image to toggle the original, and tap **Text** in the popup to open quick translation in a mobile tab. Mobile manga concurrency is automatically capped (3 on phones, 5 on tablets) to prevent OOM kills.

Or build from source (requires Node.js 20+ and pnpm via `corepack`):

```bash
git clone https://github.com/RAMU324E/byok-translate.git
cd byok-translate
corepack pnpm install
corepack pnpm pack:release   # builds in dist-release/ and creates a POSIX .zip and signed .crx
corepack pnpm pack:firefox   # builds in dist-firefox/ and creates .xpi + AMO source archive
```

Load the generated `dist/` directory as an unpacked extension in Chrome or Edge.

#### How to Upgrade (Keep Settings & API Keys)

> **Do NOT uninstall the old version** — overwriting preserves all API keys, glossaries, site rules, and local caches.

- **Microsoft Edge (Store) / Firefox (Desktop & Android)**: Extensions installed from [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/fgkeallddhfbbeieagfipgkamagbfgdb) or [Firefox Add-ons (AMO)](https://addons.mozilla.org/addon/byok-translate/) update automatically while keeping all local settings.
- **Desktop Chrome / Unpacked (`.zip`)**: Extract the new `byok-translate-v0.5.0.zip` directly over the **same folder** you previously loaded, then open `chrome://extensions` (or `edge://extensions`) and click the **Reload (`↻`)** button on the extension card. If you need to move folders, export a config JSON backup first under **Options → Cache / import and export**.
- **Android Edge Canary (`.crx`)**: Releases share a stable signing key, so download the new `byok-translate-v0.5.0.crx` and install it via `Developer options → Extension install by crx` directly over the existing installation without uninstalling.

### 2. Configure Your API Key

1. Click the **BYOK Translate** toolbar icon → gear icon → **Services**.
2. Choose a protocol (**OpenAI Compatible** for DeepSeek / OpenRouter / proxies, or **OpenAI Responses / Claude / Gemini** / custom profiles), toggle **Enabled**, and enter your **API Key**, **Base URL**, and **Model**.
3. Pick a multimodal vision model to share one setup across both web and manga; `reasoningEffort` defaults to `medium` (switch to `low` or `none` for faster speed); web concurrency and RPS can be tuned under **Advanced settings**.
4. Click **Test connection**, then click **Set as default web service** / **Set as manga vision**.

### 3. Everyday Usage (Web / Manga / Video)

- **Web**: Click the floating dock button or press `Alt+A` (main content) / `Alt+W` (full page), `Alt+T` for bilingual / translation-only; select text for streaming dictionary lookup, or triple-space / `//zh <text>` + Enter inside standard inputs and `contenteditable` editors; import Immersive Translate JSON / CSV glossaries under `Options → Glossary`.
- **Manga, Images & 2× Upscale**: Open a manga chapter and click **`M`** (or press `Alt+M`) for concurrent chapter translation; **3-tier offline 2× super-resolution** (`Fast` / `Clean` / `Color`) is fully decoupled from translation so you can upscale Chinese manga standalone or toggle independently via the dock menu, `2×` quick button, or Popup. Export translated chapters to PDF / ZIP from the dock menu; right-click any web image for **Translate / Restore image** or **Force re-translate image (bypass cache)** (or enable **Bypass cache** in the picker); hold `Alt` while hovering to peek at the original; use **Clear 30m cache** in Popup to retry; add custom manga domains under **Options → Manga / Image**.
- **Local Manga / Scanned PDF / EPUB**: Open **More** at the bottom-left of Popup to launch **Local Manga / Scanned PDF Studio** (with Upscale 2× Only, zero-API bubble editing & `.pdf`/`.cbz` export), **Translate Local EPUB**, **Translate Local PDF**, or **Translate subtitle file**.
- **Video Subtitles**: Click the subtitle icon embedded in the bottom control bar of YouTube, Vimeo, Bilibili, Video.js (Udemy / Coursera), Twitch, Plyr, or JW Player (or the auto-hiding bottom-right pill on generic HTML5 `<video>`) to toggle subtitles — probes native CC first and falls back to local `yt-dlp` + Whisper ASR (`Shift+Click` forces ASR). Hover, right-click, or long-press the icon to switch **Bilingual** / **Translation** / **Original**, adjust the base font size (`10–72px`), export bilingual `.srt`, or force ASR. For captionless foreign videos on Windows, run `native-asr/install-native-host.bat` from the GitHub source repository (`native-asr/` folder) once and enter a Groq / OpenAI Whisper key under **Options → Video subtitles**.

---

## Keyboard Shortcuts

8 streamlined shortcuts (all customizable at `chrome://extensions/shortcuts`):

| Shortcut | Action |
| :--- | :--- |
| `Alt+A` | Toggle page translation |
| `Alt+W` | Toggle whole-page translation |
| `Alt+T` | Toggle bilingual / translation-only |
| `Alt+M` | Toggle manga chapter translation |
| *(Unbound)* | Translate active input box / Open translation side panel / Toggle direct hover translation / Open AI writing assistant |

In-page video player shortcuts:

| Shortcut | Action |
| :--- | :--- |
| `Alt+Shift+S` | Toggle video subtitle visibility |
| `Alt+[` / `Alt+]` / `Alt+\` | Adjust subtitle timing (±0.5s) / Reset offset |
| `Alt+Shift+D` | Export current bilingual `.srt` subtitles (UTF-8 BOM) |

---

## Configuration Overview

- **Languages, Theme, Custom Font, Floating Dock (`···` / `2×`), AI Context Enhancement & Presets**: `Options → General` (use the top-right `中 / EN` button to switch UI language anytime)
- **AI API Keys, Protocols, Web Concurrency & RPS**: `Options → Services` (OpenAI Compatible / OpenAI Responses / Claude / Gemini / Custom profiles; tune concurrency and RPS under Advanced settings)
- **Manga Fonts, Decoupled 2× Super-Resolution, Concurrency, Site Rules, 30-Min Cache Purge & Debug Logs**: `Options → Manga / Image`
- **Video Subtitles & Whisper ASR**: `Options → Video subtitles`
- **Glossary & Immersive Translate JSON / CSV Import**: `Options → Glossary`
- **Selection, Input Box, PDF, EPUB & Side Panel**: `Options → Interactions & Tools`
- **Token Usage, Prompt Cache Stats & Config Import/Export**: `Options → Cache / import and export`
- **Local Audio Extraction for Captionless Videos**: Run `native-asr/install-native-host.bat` from the GitHub source repository (`native-asr/` folder; not bundled inside the prebuilt release `.zip`)

---

## Development & Verification

```bash
corepack pnpm typecheck   # Strict TypeScript check
corepack pnpm test        # Vitest unit test suite
corepack pnpm build       # Vite 8 + CRXJS production build
```

---

## License & Acknowledgments

- Released under the **[MIT License](LICENSE)** for non-commercial technical learning and personal reading assistance.
- Thanks to the open-source MIT browser translation ecosystem, [ONNX Runtime Web](https://github.com/microsoft/onnxruntime), and the open-source manga text detection model community.
