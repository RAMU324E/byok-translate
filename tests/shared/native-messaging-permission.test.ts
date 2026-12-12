import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import pkg from "../../package.json";
import manifest from "../../src/manifest";
import { transformFirefoxManifest } from "../../vite.firefox.config";
import { DEFAULT_CONFIG } from "../../src/shared/config";

type MockChrome = {
  permissions?: {
    contains?: ReturnType<typeof vi.fn>;
    request?: ReturnType<typeof vi.fn>;
    onAdded?: {
      addListener: ReturnType<typeof vi.fn>;
      removeListener: ReturnType<typeof vi.fn>;
    };
    onRemoved?: {
      addListener: ReturnType<typeof vi.fn>;
      removeListener: ReturnType<typeof vi.fn>;
    };
  };
  runtime?: {
    lastError?: { message?: string };
    sendNativeMessage?: ReturnType<typeof vi.fn>;
    onConnect?: {
      addListener: ReturnType<typeof vi.fn>;
    };
  };
  storage?: {
    local?: {
      get: ReturnType<typeof vi.fn>;
      set: ReturnType<typeof vi.fn>;
      remove?: ReturnType<typeof vi.fn>;
    };
    session?: {
      get: ReturnType<typeof vi.fn>;
      set: ReturnType<typeof vi.fn>;
      remove: ReturnType<typeof vi.fn>;
    };
  };
};

const originalChrome = (globalThis as { chrome?: unknown }).chrome;

function setMockChrome(mock: MockChrome | undefined): void {
  (globalThis as { chrome?: unknown }).chrome = mock;
}

describe("optional nativeMessaging manifest configuration", () => {
  it("declares nativeMessaging in optional_permissions and not in permissions", () => {
    const raw = manifest as unknown as {
      version: string;
      permissions?: string[];
      optional_permissions?: string[];
    };
    expect(raw.version).toBe(pkg.version);
    expect(raw.permissions).not.toContain("nativeMessaging");
    expect(raw.optional_permissions).toEqual(["nativeMessaging"]);
  });

  it("preserves optional_permissions in Firefox manifest transform without mutating source", () => {
    const raw = manifest as unknown as {
      manifest_version: number;
      name: string;
      version: string;
      permissions?: string[];
      optional_permissions?: string[];
      background?: Record<string, unknown>;
      side_panel?: Record<string, unknown>;
    };
    const transformed = transformFirefoxManifest(raw) as unknown as {
      permissions?: string[];
      optional_permissions?: string[];
    };
    expect(transformed.permissions).not.toContain("nativeMessaging");
    expect(transformed.permissions).not.toContain("sidePanel");
    expect(transformed.permissions).not.toContain("offscreen");
    expect(transformed.optional_permissions).toEqual(["nativeMessaging"]);
    expect(transformed.optional_permissions).not.toBe(raw.optional_permissions);
  });
});

describe("byok-debug nativeMessaging runtime guard", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    setMockChrome(originalChrome as MockChrome | undefined);
    vi.restoreAllMocks();
  });

  it("returns permission error and never calls sendNativeMessage when permission is not granted", async () => {
    const contains = vi.fn().mockResolvedValue(false);
    const sendNativeMessage = vi.fn();
    setMockChrome({
      permissions: { contains },
      runtime: { sendNativeMessage },
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({ byok_debug_file_sink_enabled: true }),
          set: vi.fn().mockResolvedValue(undefined),
        },
        session: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined),
          remove: vi.fn().mockResolvedValue(undefined),
        },
      },
    });

    const debug = await import("../../src/shared/byok-debug");
    const probe = await debug.probeByokFileSink();
    expect(probe).toEqual({
      ok: false,
      error: "nativeMessaging permission not granted",
    });
    expect(contains).toHaveBeenCalledWith({ permissions: ["nativeMessaging"] });
    expect(sendNativeMessage).not.toHaveBeenCalled();

    const toggleRes = await debug.setByokFileSink(true);
    expect(toggleRes.ok).toBe(false);
    expect(toggleRes.fileSinkEnabled).toBe(false);
    expect(toggleRes.error).toBe("nativeMessaging permission not granted");
    expect(sendNativeMessage).not.toHaveBeenCalled();

    await debug.clearByokLogs();
    expect(sendNativeMessage).not.toHaveBeenCalled();
  });

  it("calls sendNativeMessage normally when nativeMessaging permission is granted", async () => {
    const contains = vi.fn().mockResolvedValue(true);
    const sendNativeMessage = vi.fn(
      (
        _host: string,
        _msg: unknown,
        cb?: (resp: unknown) => void,
      ) => {
        cb?.({ ok: true, logPath: "C:\\temp\\debug.log" });
      },
    );
    setMockChrome({
      permissions: { contains },
      runtime: { sendNativeMessage },
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined),
        },
        session: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined),
          remove: vi.fn().mockResolvedValue(undefined),
        },
      },
    });

    const debug = await import("../../src/shared/byok-debug");
    const res = await debug.setByokFileSink(true);
    expect(res).toEqual({
      ok: true,
      fileSinkEnabled: true,
      logPath: "C:\\temp\\debug.log",
      error: undefined,
    });
    expect(sendNativeMessage).toHaveBeenCalledWith(
      debug.BYOK_NATIVE_HOST_NAME,
      { action: "debug_log_info" },
      expect.any(Function),
    );
  });

  it("handles missing or throwing chrome.permissions gracefully without uncaught errors", async () => {
    setMockChrome({
      permissions: {
        contains: vi.fn().mockRejectedValue(new Error("unsupported")),
      },
      runtime: {},
    });

    const debug = await import("../../src/shared/byok-debug");
    const probe = await debug.probeByokFileSink();
    expect(probe).toEqual({
      ok: false,
      error: "nativeMessaging unavailable",
    });
  });

  it("distinguishes transient vs unsupported permissions.request() rejections", async () => {
    const request = vi.fn();
    setMockChrome({
      permissions: { request },
      runtime: {},
    });

    const debug = await import("../../src/shared/byok-debug");

    request.mockRejectedValueOnce(
      new Error("This function must be called during a user gesture"),
    );
    const transient = await debug.requestNativeMessagingPermission();
    expect(transient).toEqual({
      granted: false,
      supported: true,
      error: "This function must be called during a user gesture",
    });

    request.mockRejectedValueOnce(
      new Error("Optional permissions cannot contain nativeMessaging"),
    );
    const unsupported = await debug.requestNativeMessagingPermission();
    expect(unsupported).toEqual({
      granted: false,
      supported: false,
      error: "Optional permissions cannot contain nativeMessaging",
    });
  });

  it("subscribes to permissions.onAdded / onRemoved and cleans up listeners", async () => {
    let addedListener: ((p: { permissions?: string[] }) => void) | undefined;
    let removedListener: ((p: { permissions?: string[] }) => void) | undefined;
    const onAdded = {
      addListener: vi.fn((cb: (p: { permissions?: string[] }) => void) => {
        addedListener = cb;
      }),
      removeListener: vi.fn(),
    };
    const onRemoved = {
      addListener: vi.fn((cb: (p: { permissions?: string[] }) => void) => {
        removedListener = cb;
      }),
      removeListener: vi.fn(),
    };
    setMockChrome({
      permissions: { onAdded, onRemoved },
      runtime: {},
    });

    const debug = await import("../../src/shared/byok-debug");
    const events: boolean[] = [];
    const unsubscribe = debug.subscribeNativeMessagingPermission((granted) =>
      events.push(granted),
    );

    expect(onAdded.addListener).toHaveBeenCalledOnce();
    expect(onRemoved.addListener).toHaveBeenCalledOnce();

    // Unrelated permissions are ignored
    addedListener?.({ permissions: ["tabs"] });
    removedListener?.({ permissions: ["storage"] });
    expect(events).toEqual([]);

    // nativeMessaging events are forwarded
    addedListener?.({ permissions: ["nativeMessaging"] });
    removedListener?.({ permissions: ["nativeMessaging"] });
    expect(events).toEqual([true, false]);

    unsubscribe();
    expect(onAdded.removeListener).toHaveBeenCalledWith(addedListener);
    expect(onRemoved.removeListener).toHaveBeenCalledWith(removedListener);

    // No-op when events API is unavailable
    setMockChrome({ permissions: {}, runtime: {} });
    const noop = debug.subscribeNativeMessagingPermission(() => {});
    expect(() => noop()).not.toThrow();
  });
});

describe("asr-service nativeMessaging runtime guard", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    setMockChrome(originalChrome as MockChrome | undefined);
    vi.restoreAllMocks();
  });

  it("rejects with actionable Options guidance and skips sendNativeMessage when permission is missing", async () => {
    const contains = vi.fn().mockResolvedValue(false);
    const sendNativeMessage = vi.fn();
    let onConnectCb: ((port: unknown) => void) | undefined;
    setMockChrome({
      permissions: { contains },
      runtime: {
        sendNativeMessage,
        onConnect: {
          addListener: vi.fn((cb: (port: unknown) => void) => {
            onConnectCb = cb;
          }),
        },
      },
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({
            config: {
              ...structuredClone(DEFAULT_CONFIG),
              subtitle: {
                ...DEFAULT_CONFIG.subtitle,
                asrApiKey: "gsk_test_key",
              },
            },
          }),
          set: vi.fn().mockResolvedValue(undefined),
        },
        session: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined),
          remove: vi.fn().mockResolvedValue(undefined),
        },
      },
    });

    const configMod = await import("../../src/shared/config");
    vi.spyOn(configMod, "loadConfig").mockResolvedValue({
      ...structuredClone(DEFAULT_CONFIG),
      subtitle: {
        ...DEFAULT_CONFIG.subtitle,
        asrApiKey: "gsk_test_key",
      },
    });

    const asr = await import("../../src/background/asr-service");
    await expect(
      asr.sendNativeAsrRequest({ url: "https://example.com/video" }),
    ).rejects.toThrow(/设置 → 视频字幕|Options → Video Subtitles/);
    expect(sendNativeMessage).not.toHaveBeenCalled();

    // Also verify port handler posts the clear error back to the content script
    asr.registerAsrBackgroundHandlers();
    expect(onConnectCb).toBeDefined();
    let onMessageCb: ((msg: unknown) => void) | undefined;
    const posted: unknown[] = [];
    onConnectCb!({
      name: "byok-asr-req",
      postMessage: (payload: unknown) => posted.push(payload),
      disconnect: vi.fn(),
      onMessage: {
        addListener: (cb: (msg: unknown) => void) => {
          onMessageCb = cb;
        },
      },
      onDisconnect: { addListener: vi.fn() },
    });
    onMessageCb!({ url: "https://example.com/video", force: true });
    await vi.waitFor(() => expect(posted.length).toBe(1));
    expect(posted[0]).toEqual({
      ok: false,
      error: expect.stringMatching(/设置 → 视频字幕|Options → Video Subtitles/),
    });
    expect(sendNativeMessage).not.toHaveBeenCalled();
  });

  it("invokes sendNativeMessage and returns response when permission is granted", async () => {
    const contains = vi.fn().mockResolvedValue(true);
    const sendNativeMessage = vi.fn(
      (
        _host: string,
        _payload: unknown,
        cb?: (resp: unknown) => void,
      ) => {
        cb?.({
          ok: true,
          subtitleItems: [{ start: 0, end: 2, text: "Hello" }],
        });
      },
    );
    setMockChrome({
      permissions: { contains },
      runtime: { sendNativeMessage },
    });

    const asr = await import("../../src/background/asr-service");
    const res = await asr.sendNativeAsrRequest({
      url: "https://example.com/video",
    });
    expect(res).toEqual({
      ok: true,
      subtitleItems: [{ start: 0, end: 2, text: "Hello" }],
    });
    expect(sendNativeMessage).toHaveBeenCalledOnce();
  });
});
