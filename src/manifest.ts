import { defineManifest } from "@crxjs/vite-plugin";

// CRXJS does not yet type these MV3 keys. Isolate extension pages so the
// offscreen ONNX runtime can share WASM memory with its worker threads.
const isolation = {
  cross_origin_opener_policy: { value: "same-origin" },
  cross_origin_embedder_policy: { value: "require-corp" },
} as const;

export default defineManifest({
  manifest_version: 3,
  default_locale: "zh_CN",
  name: "__MSG_extName__",
  description: "__MSG_extDesc__",
  version: "0.4.10",
  ...isolation,
  icons: {
    "16": "icons/icon-16.png",
    "32": "icons/icon-32.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png",
  },
  permissions: [
    "storage",
    "alarms",
    "activeTab",
    "contextMenus",
    "scripting",
    "tabs",
    "webNavigation",
    "webRequest",
    "sidePanel",
    "declarativeNetRequest",
    "offscreen",
  ],
  optional_permissions: ["nativeMessaging"],
  declarative_net_request: {
    rule_resources: [
      {
        id: "byok_anti_hotlink",
        enabled: true,
        path: "dnr-rules.json",
      },
    ],
  },
  content_security_policy: {
    extension_pages:
      "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
  },
  host_permissions: ["<all_urls>"],
  background: {
    service_worker: "src/background/worker.ts",
    type: "module",
  },
  content_scripts: [
    {
      matches: ["<all_urls>"],
      js: ["src/content/index.ts"],
      run_at: "document_start",
      all_frames: true,
      match_about_blank: true,
      match_origin_as_fallback: true,
    } as {
      matches: string[];
      js: string[];
      run_at: "document_start";
      all_frames: boolean;
      match_about_blank: boolean;
    },
  ],
  web_accessible_resources: [
    {
      resources: [
        "src/pdf/index.html",
        "icons/*",
      ],
      matches: ["<all_urls>"],
    },
  ],
  commands: {
    toggleTranslatePage: {
      suggested_key: { default: "Alt+A" },
      description: "__MSG_cmdToggleTranslatePage__",
    },
    toggleTranslateTheWholePage: {
      suggested_key: { default: "Alt+W" },
      description: "__MSG_cmdToggleTranslateWholePage__",
    },
    toggleOnlyTranslation: {
      suggested_key: { default: "Alt+T" },
      description: "__MSG_cmdToggleOnlyTranslation__",
    },
    toggleMangaChapter: {
      suggested_key: { default: "Alt+M" },
      description: "__MSG_cmdToggleMangaChapter__",
    },
    translateInputBox: {
      description: "__MSG_cmdTranslateInputBox__",
    },
    toggleSidePanel: {
      description: "__MSG_cmdToggleSidePanel__",
    },
    toggleMouseHoverTranslateDirectly: {
      description: "__MSG_cmdToggleHoverDirect__",
    },
    openAiWritingModal: {
      description: "__MSG_cmdOpenAiWriting__",
    },
  },
  side_panel: {
    default_path: "src/ui/sidepanel/index.html",
  },
  options_page: "options.html",
  action: {
    default_popup: "popup.html",
    default_icon: {
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
    },
  },
});
