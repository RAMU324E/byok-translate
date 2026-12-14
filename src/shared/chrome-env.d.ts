/* Minimal ambient declarations for MV3 chrome.* APIs not covered by webextension-polyfill. */
declare const __TARGET_BROWSER__: "chrome" | "firefox";

declare namespace chrome {
  namespace runtime {
    const lastError: { message?: string } | undefined;
    function getURL(path: string): string;
    function sendMessage(message: unknown): Promise<unknown>;
    function sendNativeMessage(
      application: string,
      message: unknown,
      responseCallback?: (response: unknown) => void,
    ): void;
    function connect(connectInfo?: { name?: string }): {
      name: string;
      postMessage(message: unknown): void;
      disconnect(): void;
      onMessage: { addListener(cb: (msg: unknown) => void): void };
      onDisconnect: { addListener(cb: () => void): void };
    };
    const onConnect: {
      addListener(
        cb: (port: {
          name: string;
          postMessage(message: unknown): void;
          disconnect(): void;
          onMessage: { addListener(cb: (msg: unknown) => void): void };
          onDisconnect: { addListener(cb: () => void): void };
        }) => void,
      ): void;
    };
    const onMessage: {
      addListener(
        cb: (
          message: unknown,
          sender: { tab?: { id?: number; url?: string } },
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void;
      removeListener(
        cb: (
          message: unknown,
          sender: { tab?: { id?: number; url?: string } },
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void;
    };
  }

  namespace offscreen {
    type Reason = string;
    function closeDocument(): Promise<void>;
    function createDocument(parameters: {
      url: string;
      reasons: Reason[];
      justification: string;
    }): Promise<void>;
  }

  namespace declarativeNetRequest {
    const RuleActionType: { MODIFY_HEADERS: string };
    const HeaderOperation: { SET: string };
    const ResourceType: {
      XMLHTTPREQUEST: string;
      IMAGE: string;
      OTHER: string;
    };
    function updateSessionRules(options: {
      removeRuleIds?: number[];
      addRules?: unknown[];
    }): Promise<void>;
  }

  namespace contextMenus {
    function create(
      createProperties: {
        id: string;
        title: string;
        contexts: string[];
      },
      callback?: () => void,
    ): void;
    function remove(menuItemId: string, callback?: () => void): void;
    const onClicked: {
      addListener(
        cb: (
          info: { menuItemId: string | number; srcUrl?: string },
          tab?: { id?: number; url?: string },
        ) => void,
      ): void;
    };
  }

  namespace storage {
    const session: {
      get(keys?: string | string[] | Record<string, unknown>): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    };
    const local: {
      get(keys?: string | string[] | Record<string, unknown>): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    };
  }
}
