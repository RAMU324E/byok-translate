import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { browserMock } = vi.hoisted(() => ({
  browserMock: {
    runtime: {
      getURL: vi.fn((path = "") => `chrome-extension://test-ext/${path}`),
    },
    permissions: {
      contains: vi.fn(async () => true),
      request: vi.fn(async () => true),
      onAdded: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { HostPermissionBanner } from "../../src/ui/shared/host-permissions";
import { setUiLocaleOverride } from "../../src/ui/shared/i18n";

describe("Firefox MV3 HostPermissionBanner", () => {
  beforeEach(() => {
    setUiLocaleOverride("zh-CN");
    browserMock.runtime.getURL.mockReset();
    browserMock.permissions.contains.mockReset();
    browserMock.permissions.request.mockReset();
    browserMock.permissions.onAdded.addListener.mockReset();
    browserMock.permissions.onRemoved.addListener.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders nothing and does not query permissions on Chrome", async () => {
    browserMock.runtime.getURL.mockReturnValue("chrome-extension://test-ext/");
    browserMock.permissions.contains.mockResolvedValue(false);

    const { container } = render(<HostPermissionBanner />);
    expect(container.innerHTML).toBe("");
    expect(browserMock.permissions.contains).not.toHaveBeenCalled();
  });

  it("prompts for <all_urls> on Firefox when missing, handles denial, and hides on grant", async () => {
    browserMock.runtime.getURL.mockReturnValue(
      "moz-extension://12345678-aaaa-bbbb-cccc-1234567890ab/",
    );
    browserMock.permissions.contains.mockResolvedValue(false);
    const onGranted = vi.fn();

    render(<HostPermissionBanner compact onGranted={onGranted} />);

    const grantBtn = await screen.findByRole("button", { name: "一键授权" });
    expect(browserMock.permissions.contains).toHaveBeenCalledWith({
      origins: ["<all_urls>"],
    });

    // Denied first -> shows error alert and keeps banner visible
    browserMock.permissions.request.mockResolvedValueOnce(false);
    fireEvent.click(grantBtn);
    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(onGranted).not.toHaveBeenCalled();

    // Granted second -> hides banner and invokes onGranted
    browserMock.permissions.request.mockResolvedValueOnce(true);
    fireEvent.click(grantBtn);
    await vi.waitFor(() => {
      expect(screen.queryByRole("button", { name: "一键授权" })).toBeNull();
      expect(onGranted).toHaveBeenCalledTimes(1);
    });
  });
});
