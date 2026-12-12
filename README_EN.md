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

| YouTube Bilingual Subtitles & On-Demand AI Sub | Streaming Selection Dictionary (TTS + Examples) |
| :---: | :---: |
| ![YouTube Subtitles](docs/images/demo-youtube-subtitles.png) | ![Selection Dictionary](docs/images/demo-selection-dict.png) |

---

## Core Features

`byok-translate` (BYOK Translate) is built from scratch with TypeScript + Preact + Vite 8 + Manifest V3. All settings and API keys stay strictly inside your local browser storage — no accounts, no paywall popups, and no remote telemetry:

> **Testing Note**: End-to-end live browser and manga translation tests in this repository were run on **DeepSeek** (via `OpenAI Compatible`); **OpenAI Responses / Claude / Gemini** follow their latest official API specifications (including reasoning/thinking controls and cross-page prefix / ephemeral prompt caching) and are covered by automated protocol tests.

- **Local RT-DETR v4-s INT8 + 3-Tier Local 2× Super-Resolution + Multimodal Manga & Image Visual Translation**:
  - Local ONNX Runtime Web (WebGPU / WASM) detects speech bubbles and borderless floating text with 1:1.45 overlapping sliding-window slicing for long vertical webtoons, and bundles **3 offline 2× line-preserving upscalers** (`ArtCNN C4F32` fast/text-safe, `Waifu2x upconv_7` classic denoise, `2xHFA2k LUDVAE SPAN` compressed color) that run concurrently with vision API calls, toggle directly from the floating dock / Options / Studio, auto-skip already-HD and ultra-tall webtoons, and lock grayscale on B&W pages.
  - Vision translation supports **OpenAI Compatible / OpenAI Responses / Claude / Gemini**, featuring cross-page character memory, manga glossaries, dominant-color quantization, contour-aware bubble erasure, and 4-edge bilinear blending for borderless text.
  - Built-in support for **429 manga sites and 145 site selector rules** with cover-grid, hero-carousel, detail-page, and backdrop filtering, series-scoped auto-follow, and local page-level same-language circuit breaking; press the edge `M` button or `Alt+M` to batch-translate a whole chapter concurrently (default 10x concurrency, auto-throttled to 4x on long vertical strips), background lookahead for single-page readers & Comic Looms virtual scrolling, one-click **PDF / ZIP chapter export** from the floating quick menu (preserving wordless pages in original page order), and 403/401 hotlink self-healing via dynamic session DNR `Referer` rules.
  - Right-click any image for **Translate / Restore image** or **Force re-translate image**, or toggle **Bypass cache** in the interactive picker to re-run already-translated pages cleanly from the pristine original image without ghosting; hold `Alt` (double-tap on touchscreens) to peek at the original.
  - Built-in **Local Manga / Scanned PDF Studio** (accessible from Popup → More or Options → Manga): import `.cbz`, `.zip`, scanned `.pdf`, images, or folders; toggle original/translated view, force re-translate single pages, run **Upscale 2× Only (zero API calls)**, **edit bubbles & re-render locally with zero API calls** (text, orientation, font scale on 2× HD base), and export complete `.pdf` / `.cbz` / `.zip` volumes.
  - Includes **one-click 30-minute dual-cache purge** (accessible from both Popup and Options) and a **sanitized Debug Log Center** (optional local rotating `debug.log` via Native Host).
- **Big-3 Native Protocols + Unlimited Custom Endpoints (BYOK)**:
  - Streamlined provider setup with native support for **OpenAI Compatible (`/chat/completions`)**, **OpenAI Responses (`/v1/responses`)**, **Claude (Anthropic)**, and **Gemini (Google)**, plus zero-key **Google / Microsoft** fallback translators.
  - Add unlimited `+ Custom Provider` entries with selectable protocol types — connect DeepSeek, OpenRouter, Groq, Ollama, or any compatible proxy in seconds.
  - Built-in `reasoningEffort` control (`default / none / minimal / low / medium / high / max`) for reasoning models.
- **Warm Paper & Warm Charcoal Dual Themes + Full Bilingual UI Toggle**:
  - Low-glare light and dark themes (Light / Dark / System) paired with a minimal two-tone extension icon, edge-docked floating dock, and clean top-level context menus.
  - Native Chrome `_locales` support plus a **one-click `中 / EN` toggle** in the Options header that switches Popup, all 9 Options tabs, Side Panel, Local Manga Studio, EPUB Translator, PDF reader, Subtitle File translator, and page overlays cleanly.
- **Video Subtitles, Live Meeting Captions & On-Demand Whisper ASR**:
  - Early `document_start` injection with automatic initial-CC capture on YouTube and built-in adapters for **200 video subtitle sites** (YouTube, Netflix, Disney+, Twitch, Crunchyroll, Coursera, Udemy, and more), plus **live meeting bilingual captions** (Google Meet, Zoom, Microsoft Teams, etc.), supporting WebVTT / SRT / ASS / TTML / JSON3 / XML.
  - Displays a floating **AI Sub** button on foreign captionless HTML5 `<video>` and embedded iframe players to wake the zero-daemon local `native-asr` helper (`ffmpeg` / `yt-dlp` + Groq/OpenAI Whisper) strictly on demand — automatically suppressed on domestic Chinese video sites and any site marked **Never translate**.
  - Lossless real-time subtitle offset tuning (`Alt+[` / `Alt+]` / `Alt+\`) without re-calling the LLM, and one-key bilingual `.srt` export (`Alt+Shift+D`, UTF-8 BOM).
- **Complete Reading & Productivity Suite**:
  - **659 built-in web site adaptation rules** (Reddit, X, GitHub, BBC, Bluesky, GitLab, AO3, Hacker News, etc.) and 7 **Smart Auto** domain prompt presets.
  - **Local EPUB Bilingual Ebook Translator**: parses and rebuilds `.epub` archives locally, skips EPUB 3 `nav` TOCs, rejects DRM-encrypted books, preserves inline formatting and Japanese `vertical-rl` layouts, and exports valid **bilingual** or **translation-only** `.epub` files.
  - **arXiv Paper Helper** for one-click bilingual abstract, HTML, and PDF reading with inline math preservation; built-in bilingual PDF reader & local `.srt`/`.vtt`/`.ass` file translator.
  - **BYOK Token Usage & Prompt Cache Dashboard**: track Today / 7d / 30d API requests, input/output tokens, Prompt Cache hit rate, and local cache hits broken down by provider and scene (web / manga / EPUB) under `Options → Data & Cache`.
  - **Streaming selection translation & dictionary** (bilingual example sentences, native Web Speech read-aloud, copy feedback), **auto bidirectional input box translation** (triple-space or `//zh <text>` + Enter, unobtrusive with floating bar off by default), side panel AI chat, and AI writing assistant.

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

### 1. Install the Extension (Desktop Chrome / Edge & Android Phone / Tablet)

**Desktop (Chrome / Edge)**:
1. Download `byok-translate-v0.3.3.zip` from [Releases](https://github.com/RAMU324E/byok-translate/releases) and extract it to a permanent folder.
2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder.

**Android Phones & Tablets (Responsive Touch UI)**:
- **Microsoft Edge Canary (Recommended)**: Download `byok-translate-v0.3.3.crx` from [Releases](https://github.com/RAMU324E/byok-translate/releases) → open `Settings → About Microsoft Edge` and tap the version number repeatedly to unlock **Developer options** → open `Developer options → Extension install by crx` and select the `.crx` file.
- **Mises / Lemur Browser**: Load `byok-translate-v0.3.3.zip` or `.crx` directly from the browser's extensions page.
- Touch tips: Tap the edge dock to translate, **long-press the edge dock** for the quick menu, **double-tap** any translated manga image to toggle the original, and tap **Text** in the popup to open quick translation in a mobile tab. Mobile manga concurrency is automatically capped (3 on phones, 5 on tablets) to prevent OOM kills.

Or build from source (requires Node.js 20+ and pnpm via `corepack`):

```bash
git clone https://github.com/RAMU324E/byok-translate.git
cd byok-translate
corepack pnpm install
corepack pnpm pack:release   # builds dist/ plus POSIX .zip and signed .crx
```

Load the generated `dist/` directory as an unpacked extension in Chrome or Edge.

### 2. Configure Your API Key

1. Click the **`译 BYOK`** toolbar icon → gear icon → **Services**.
2. Choose a protocol (**OpenAI Compatible** for DeepSeek / OpenRouter / proxies, or **OpenAI Responses / Claude / Gemini** / custom profiles), toggle **Enabled**, and enter your **API Key**, **Base URL**, and **Model**.
3. Pick a multimodal vision model to share one setup across both web and manga; `reasoningEffort` defaults to `medium` (switch to `low` or `none` for faster speed); web concurrency and RPS can be tuned under **Advanced settings**.
4. Click **Test connection**, then click **Set as default web service** / **Set as manga vision**.

### 3. Everyday Usage (Web / Manga / Video)

- **Web**: Click the floating dock button or press `Alt+A` (main content) / `Alt+W` (full page), `Alt+T` for bilingual / translation-only; select text for streaming dictionary lookup, or triple-space / `//zh <text>` + Enter inside input boxes.
- **Manga & Images**: Open a manga chapter and click **`M`** (or press `Alt+M`) for concurrent chapter translation, and export translated chapters to PDF / ZIP from the floating quick menu; right-click any web image for **Translate / Restore image** or **Force re-translate image** (or enable **Bypass cache** in the picker); hold `Alt` while hovering to peek at the original; use **Clear 30m cache** in Popup to retry; add custom manga domains under **Options → Manga / Image**.
- **Local Manga / Scanned PDF / EPUB**: Open **More** at the bottom-left of Popup to launch **Local Manga / Scanned PDF Studio** (with zero-API bubble editing & `.pdf`/`.cbz` export), **Translate Local EPUB**, **Translate Local PDF**, or **Translate Subtitles**.
- **Video Subtitles**: Automatic bilingual subtitles on 200+ sites (YouTube, Netflix, etc.); for captionless foreign videos on Windows, run `native-asr/install-native-host.bat` once, enter a Groq / OpenAI Whisper key under **Options → Video subtitles**, and click **AI Sub** on the video (`Alt+[` / `Alt+]` to adjust timing, `Alt+Shift+D` to export `.srt`).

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

---

## Configuration Overview

- **Languages, Theme, Presets & Styles**: `Options → General` (use the top-right `中 / EN` button to switch UI language anytime)
- **AI API Keys, Protocols, Web Concurrency & RPS**: `Options → Services` (OpenAI Compatible / OpenAI Responses / Claude / Gemini / Custom Providers; tune concurrency and RPS under Advanced settings)
- **Manga Fonts, Concurrency, Site Rules, 30-Min Cache Purge & Debug Logs**: `Options → Manga / Image`
- **Video Subtitles & Whisper ASR**: `Options → Video subtitles`
- **Selection, Input Box, PDF, EPUB & Side Panel**: `Options → Interactions & Tools`
- **Token Usage, Prompt Cache Stats & Config Import/Export**: `Options → Data & Cache`
- **Local Audio Extraction for Captionless Videos**: Run `native-asr/install-native-host.bat`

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
