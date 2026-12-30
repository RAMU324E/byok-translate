import { afterEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
const browserMock = vi.hoisted(() => ({
  storage: {
    local: {
      get: vi.fn(async (key: string) => ({ [key]: storage.values[key] })),
      set: vi.fn(async (patch: Record<string, unknown>) => {
        Object.assign(storage.values, patch);
      }),
    },
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import {
  installEditableTranslations,
  TranslationOverrideStore,
} from "../../src/content/controller/editable";

afterEach(() => {
  storage.values = {};
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe("editable translations", () => {
  it.each(["marker", "highlight"])("repairs %s paint after select-all replacement on save and cancel", (theme) => {
    document.body.innerHTML =
      `<p data-imt-id="p1">Source<font data-imt="target" class="imt-target imt-block imt-theme-${theme}"><span class="imt-target-inner" data-imt="inner">Original</span></font></p>`;
    const save = vi.fn();
    const dispose = installEditableTranslations(document, { enabled: true, save });
    const target = document.querySelector<HTMLElement>('[data-imt="target"]')!;
    try {
      for (const cancel of [true, false]) {
        target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        target.textContent = "Edited";
        target.dispatchEvent(cancel
          ? new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
          : new FocusEvent("focusout", { bubbles: true }));
        expect(target.childNodes).toHaveLength(1);
        const inner = target.querySelector(':scope > .imt-target-inner[data-imt="inner"]');
        expect(inner?.textContent).toBe(cancel ? "Original" : "Edited");
      }
      expect(save).toHaveBeenCalledExactlyOnceWith("p1", "Edited");
    } finally {
      dispose();
    }
  });

  it("edits on double click and saves the paragraph override", async () => {
    document.body.innerHTML =
      '<p data-imt-id="p1">Source<font data-imt="target">Old</font></p>';
    const save = vi.fn();
    const dispose = installEditableTranslations(document, { enabled: true, save });
    const target = document.querySelector<HTMLElement>('[data-imt="target"]')!;
    target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(target.contentEditable).toBe("true");
    target.textContent = "Edited";
    target.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    expect(save).toHaveBeenCalledWith("p1", "Edited");
    expect(target.hasAttribute("contenteditable")).toBe(false);
    dispose();
  });

  it("preserves .imt-target-inner wrapper when cancelling inline edit with Escape", () => {
    document.body.innerHTML =
      '<p data-imt-id="p1">Source<font data-imt="target" class="imt-target imt-theme-marker"><span class="imt-target-inner" data-imt="inner">Original</span></font></p>';
    const save = vi.fn();
    const dispose = installEditableTranslations(document, { enabled: true, save });
    const target = document.querySelector<HTMLElement>('[data-imt="target"]')!;
    const inner = target.querySelector<HTMLElement>('[data-imt="inner"]')!;
    inner.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    inner.textContent = "Draft";
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(save).not.toHaveBeenCalled();
    expect(target.querySelector(':scope > [data-imt="inner"]')).toBe(inner);
    expect(inner.textContent).toBe("Original");
    dispose();
  });

  it("stores overrides in separate per-site maps and reads them on reload", async () => {
    await new TranslationOverrideStore("docs.example").set("p1", "文档");
    await new TranslationOverrideStore("shop.example").set("p1", "商店");
    expect(await new TranslationOverrideStore("docs.example").get("p1")).toBe("文档");
    expect(await new TranslationOverrideStore("shop.example").get("p1")).toBe("商店");
  });
});
