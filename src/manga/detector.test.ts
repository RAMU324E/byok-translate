// @vitest-environment node
import { describe, expect, it } from "vitest";
import { recoverAlignedRows, type DetectedBox } from "./detector";

function box(bounding: DetectedBox["bounding"], probability = 0.9, label = 2): DetectedBox {
  return { bounding, probability, label, area: bounding[2] * bounding[3] };
}

const anchors = [box([108, 883, 486, 96]), box([267, 1219, 790, 54])];
const heading = box([111, 1128, 495, 73], 0.1712);
const caption = box([259, 1316, 761, 52], 0.2974);

// The 1280 × 1920 page is resized to three 640 × 640 planes for detection.
function recover(kept: DetectedBox[], rows: DetectedBox[], pattern = "text") {
  const plane = 640 * 640;
  const rgb = new Float32Array(3 * plane).fill(1);
  for (const { bounding: [x, y, w, h] } of rows) {
    const height = Math.round(h / 3);
    for (let dy = 0; dy < height; dy++) {
      const middle = dy >= height / 4 && dy < (height * 3) / 4;
      for (let dx = 0; dx < Math.round(w / 2); dx++) {
        const ink =
          (pattern === "text" && middle && (dx + (dy >> 2)) % 9 < 3) ||
          (pattern === "grid" && (dx % 48 === 0 || dy % 16 === 0)) ||
          (pattern === "stripes" && dx % 9 < 3);
        if (!ink) continue;
        const i = (Math.round(y / 3) + dy) * 640 + Math.round(x / 2) + dx;
        rgb[i] = rgb[plane + i] = rgb[2 * plane + i] = 0;
      }
    }
  }
  return recoverAlignedRows(kept, rows, 1280, 1920, rgb);
}

describe("recoverAlignedRows", () => {
  it("keeps original detections and recovers each aligned row once at its original score", () => {
    const duplicate = box(caption.bounding, 0.2);
    expect(recover(anchors, [duplicate, heading, caption])).toEqual([
      ...anchors,
      { ...caption, recoveredRow: true, rowAnchor: 1 },
      { ...heading, recoveredRow: true, rowAnchor: 0 },
    ]);
  });

  it.each(["blank", "grid", "stripes"])("rejects %s despite matching geometry", (pattern) => {
    expect(recover(anchors, [heading], pattern)).toEqual(anchors);
  });

  it("rejects displaced rows and rows covering an existing bubble", () => {
    const kept = [...anchors, box([485, 1135, 80, 46], 0.95, 1)];
    expect(recover(kept, [heading, box([350, 1316, 761, 52], 0.27)])).toEqual(kept);
  });

  it("does not expand a page already containing 11 boxes", () => {
    const bubbles = Array.from({ length: 9 }, (_, i) => box([20 + i * 110, 120, 80, 90], 0.85, 1));
    const kept = [...anchors, ...bubbles];
    expect(recover(kept, [heading, caption])).toEqual(kept);
  });
});
