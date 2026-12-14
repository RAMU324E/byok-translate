// @vitest-environment-options { "url": "https://x.com/home" }
import { afterEach, expect, it } from "vitest";

import {
  removeAll,
  renderTranslation,
  updateRenderedStyles,
} from "../../src/content/render/inject";

afterEach(() => {
  removeAll(document);
  document.body.replaceChildren();
});

it("keeps default tweet translations at full contrast across languages and style changes", () => {
  document.body.innerHTML =
    '<div data-testid="tweetText"><span>ダーリン💕</span></div>' +
    '<div data-testid="tweetText">A longer English post on the timeline.</div>' +
    '<div data-testid="UserDescription">自己紹介</div>';
  const targets = [...document.body.children].map((container, i) => {
    const fragment = document.createDocumentFragment();
    fragment.append(["亲爱的", "时间线上一条长英文推文。", "自我介绍"][i]!);
    return renderTranslation(
      {
        id: String(i),
        container,
        nodes: [...container.childNodes],
        text: container.textContent ?? "",
        placeholders: new Map(),
      },
      fragment,
      {
        mode: "dual", theme: "none", wrapperTag: "font", prefix: "smart",
        sourceLang: i === 1 ? "en" : "ja", lang: "zh-CN",
      },
    );
  });
  for (const target of targets.slice(0, 2)) {
    expect(target.classList.contains("imt-theme-none")).toBe(true);
    expect(target.style.getPropertyValue("--imt-target-font-size")).toBe("");
  }
  expect(targets[2]!.classList.contains("imt-theme-weakening")).toBe(true);

  updateRenderedStyles(document, {
    theme: "weakening", style: { fontSize: 19, color: "#123456" },
  });
  const short = targets[0]!;
  expect(short.classList.contains("imt-theme-weakening")).toBe(true);
  expect(short.style.getPropertyValue("--imt-target-font-size")).toBe("19px");
  expect(short.style.getPropertyValue("--imt-target-color")).toBe("#123456");
  updateRenderedStyles(document, { theme: "none" });
  expect(short.classList.contains("imt-theme-none")).toBe(true);
  expect(short.style.getPropertyValue("--imt-target-font-size")).toBe("");
});
