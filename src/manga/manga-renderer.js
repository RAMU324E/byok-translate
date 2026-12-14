/**
 * ============================================================================
 * BYOK Translate — 漫画气泡 Canvas 竖排/横排排版与轮廓感知渲染引擎
 * 文件路径: src-clean/byok/manga-renderer.js
 * 运行环境: Content Script (网页隔离世界，在 content_main.js 前加载)
 * ============================================================================
 *
 * 【核心职责】
 * 1. 字体质感与自定义：
 *    - 默认优先思源黑体可变字体 ("Noto Sans SC" / "Source Han Sans SC") 与中黑字重 (550)；
 *    - 支持预设漫画圆体（幼圆）、思源宋体、微软雅黑及用户自定义本机字体名；
 *    - 支持全局字号缩放倍率 (mangaFontScale: 0.75 ~ 1.4)。
 * 2. 整页级统筹 (renderPageBoxes)：
 *    - 同页日漫方向共识：纯日漫竖排页上略方的多列气泡统一竖排；
 *    - 整页中位字号归一化：收束同页普通台词字号波动，消除忽大忽小；
 *    - 浅色气泡安全借白（仅 bgLum >= 180 启用，防止黑底气泡误扩进黑色分镜）；
 *    - 气泡内部高对比度字色采样，保留真彩色字并避免灰影污染黑字。
 * 3. 竖排专业排版：
 *    - 中英文引号/括号自动映射直书字形；
 *    - 2~3 位短缩写/两位数走纵中横，长英文词（如 Vtuber）及 3+ 位数字顺时针 90° 整体排布并留呼吸空隙；
 * 4. 轮廓感知擦除：
 *    - 纯色气泡边缘保护 Flood-Fill，贴合椭圆/云朵/尖刺轮廓擦除原文不破黑边；
 * 5. 原图对比：
 *    - 光标悬停在已翻漫画上按住 Alt 键瞬切原图对比，松开或失焦立即恢复译图。
 */

(function (global) {
  "use strict";

  const FONT_PRESETS = {
    default:
      '"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
    round:
      '"YouYuan", "STYuanti-SC-Regular", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
    rounded:
      '"YouYuan", "STYuanti-SC-Regular", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
    serif:
      '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif',
    yahei:
      '"Microsoft YaHei", "Microsoft YaHei UI", "PingFang SC", sans-serif',
  };
  const DEFAULT_FONT_WEIGHT = 550;
  const MIN_FONT_SIZE = 12;
  const HARD_MIN_FONT_SIZE = 8;
  const MAX_FONT_SIZE = 256;
  const FONT_STEP = 2;
  const H_PADDING = 4;
  const V_PADDING = 4;

  const VERTICAL_BRACKET_MAP = {
    "「": "﹁",
    "」": "﹂",
    "『": "﹃",
    "』": "﹄",
    "“": "﹁",
    "”": "﹂",
    "‘": "﹃",
    "’": "﹄",
    "（": "︵",
    "）": "︶",
    "(": "︵",
    ")": "︶",
    "【": "︻",
    "】": "︼",
    "《": "︽",
    "》": "︾",
    "〈": "︿",
    "〉": "﹀",
    "〔": "︹",
    "〕": "︺",
    "〖": "︗",
    "〗": "︘",
    "[": "﹇",
    "]": "﹈",
    "｛": "︷",
    "｝": "︸",
  };

  const KINSOKU_START_RE = /^[，。！？、：；'"”’）》」』】〉〕〗｝︶﹂﹄︼︾﹀︺︘﹈︸,.!?:;"')}\]>—―─━–‒−－ーｰ︱︲…⋯︙⋮～~〜〰]/;
  const HANGING_PUNCT_RE = /^[，。、,.]$/;
  const SENTENCE_END_RE = /^[。！？!?]/;
  const DASH_RE = /^[—―─━–‒−－ーｰ︱︲\-]$/;
  const ELLIPSIS_RE = /^[…⋯︙⋮]$/;
  const ROTATE_90_RE = /^[～~〜〰:;]$/;

  function resolveFontFamily(fontPref, customFont) {
    if (fontPref === "custom") {
      const clean = String(customFont || "")
        .replace(/["';{}<>\\]+/g, "")
        .trim();
      if (clean) return `"${clean}", ${FONT_PRESETS.default}`;
    }
    if (fontPref && FONT_PRESETS[fontPref]) {
      return FONT_PRESETS[fontPref];
    }
    return FONT_PRESETS.default;
  }

  function clampFontScale(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return 1;
    return Math.max(0.75, Math.min(1.4, n));
  }

  function isCJK(ch) {
    return /[\u4E00-\u9FFF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]/.test(ch);
  }

  function hasJapaneseKana(str) {
    return /[\u3040-\u30FF]/.test(String(str || ""));
  }

  function isTateChuYokoToken(tk) {
    if (!tk || tk.length < 2) return false;
    if (/^[!?！？]{2}$/.test(tk)) return true;
    if (/^\d{1,2}[%+]$/.test(tk) || /^\d{2}$/.test(tk)) return true;
    if (/^[A-Z]{2,3}$/.test(tk)) return true;
    return false;
  }

  function isSidewaysVerticalToken(tk) {
    if (!tk || tk.length < 2 || isTateChuYokoToken(tk)) return false;
    return /^[A-Za-z][A-Za-z0-9'_-]*$/.test(tk) || /^\d{3,}[%+]?$/.test(tk);
  }

  /** 计算单个竖排 token 占用的垂直格数（旋转英文词带上下呼吸空隙） */
  function getVerticalTokenUnits(tk, sz, ctx, fontFamily = FONT_PRESETS.default) {
    if (!isSidewaysVerticalToken(tk)) return 1;
    const charStep = Math.max(1, sz * 1.06);
    const sideSz = Math.max(10, Math.round(sz * 0.88));
    let textW = tk.length * sideSz * 0.56;
    if (ctx && typeof ctx.measureText === "function") {
      try {
        ctx.font = `${DEFAULT_FONT_WEIGHT} ${sideSz}px ${fontFamily}`;
        const m = ctx.measureText(tk);
        if (m && m.width > 0) textW = m.width;
      } catch (_) {}
    }
    return Math.max(1.2, (textW + sz * 0.42) / charStep);
  }

  function tokenizeHorizontal(text) {
    const tokens = [];
    let word = "";
    for (const ch of text) {
      if (isCJK(ch)) {
        if (word) {
          tokens.push(word);
          word = "";
        }
        tokens.push(ch);
      } else if (ch === " ") {
        if (word) {
          tokens.push(word);
          word = "";
        }
      } else {
        word += ch;
      }
    }
    if (word) tokens.push(word);
    return tokens;
  }

  function parseRgbColor(colorStr) {
    if (!colorStr) return [255, 255, 255];
    const s = String(colorStr).trim();
    const m = s.match(/rgba?\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (m) {
      return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
    }
    const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return [
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16),
      ];
    }
    return [255, 255, 255];
  }

  function rgbLuminance(r, g, b) {
    return (r * 299 + g * 587 + b * 114) / 1000;
  }

  /**
   * 气泡内部高对比度字色采样：
   * 仅从框内中段区域筛选与底色明显不同的前景笔画像素，避免气泡灰影/网点把黑字染淡，
   * 同时保留真正的彩色漫画字（红/粉/蓝等高饱和前景）。
   */
  function refineInteriorTextColor(ctx, box, colors) {
    if (!colors || box.isExtra) return colors;
    if (!ctx || !ctx.canvas || typeof ctx.getImageData !== "function") return colors;
    const [x, y, w, h] = box.bounding;
    const cw = ctx.canvas.width || 0;
    const ch = ctx.canvas.height || 0;
    if (cw <= 0 || ch <= 0 || w < 10 || h < 10) return colors;

    const [pr, pg, pb] = parseRgbColor(colors.primary || "#ffffff");
    const bgLum = rgbLuminance(pr, pg, pb);
    const bgSat = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
    // 复杂背景：对彩色底纹横幅（如波点蓝底白字）以及浅白网格上的彩色标题（如「八房」）允许精修字色
    if (colors.isComplexBg && bgSat < 35 && bgLum < 200) return colors;
    const isNearWhiteBg = bgLum >= 200 && bgSat < 35;

    const sx = Math.max(0, Math.round(x + w * 0.1));
    const sy = Math.max(0, Math.round(y + h * 0.1));
    const sw = Math.max(4, Math.min(cw - sx, Math.round(w * 0.8)));
    const sh = Math.max(4, Math.min(ch - sy, Math.round(h * 0.8)));

    let data;
    try {
      data = ctx.getImageData(sx, sy, sw, sh).data;
    } catch (_) {
      return colors;
    }

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    const step = sw * sh > 25000 ? 8 : 4;

    for (let i = 0; i < data.length; i += step) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const diff = Math.abs(r - pr) + Math.abs(g - pg) + Math.abs(b - pb);
      if (diff < 110) continue;
      const lum = rgbLuminance(r, g, b);
      // 仅在纯白/近白底气泡上排除高亮杂点；彩色底横幅（如天蓝底白字）保留纯白字像素
      if (isNearWhiteBg && lum > 175) continue;
      if (bgLum < 80 && bgSat < 35 && lum < 120) continue;
      rSum += r;
      gSum += g;
      bSum += b;
      count++;
    }

    if (count < 8) {
      return Object.assign({}, colors, {
        secondary: bgLum >= 165 && bgSat < 45 ? "rgb(18,18,18)" : "rgb(255,255,255)",
      });
    }

    const ar = Math.round(rSum / count);
    const ag = Math.round(gSum / count);
    const ab = Math.round(bSum / count);
    const sat = Math.max(ar, ag, ab) - Math.min(ar, ag, ab);
    const fgLum = rgbLuminance(ar, ag, ab);

    // 保留高饱和彩色字；否则依据原字相对背景的明暗方向决定纯白字还是纯黑字
    let secondary;
    if (sat >= 42 && Math.abs(fgLum - bgLum) >= 65) {
      secondary = `rgb(${ar},${ag},${ab})`;
    } else if (fgLum > bgLum + 30) {
      secondary = "rgb(255,255,255)";
    } else {
      secondary = "rgb(18,18,18)";
    }
    return Object.assign({}, colors, { secondary });
  }

  /**
   * 计算轮廓感知的外部保护掩码（保留原 runComp / inOuterShell 边界保护，供擦除与连体双气泡拆分共用）
   */
  function computeBubbleProtectedMask(ctx, x, y, w, h, primaryColor) {
    if (!ctx || !ctx.canvas || typeof ctx.getImageData !== "function") return null;
    const cw = ctx.canvas.width || 0;
    const ch = ctx.canvas.height || 0;
    if (cw <= 0 || ch <= 0 || w < 6 || h < 6) return null;

    const pad = 3;
    const bx = Math.round(x);
    const by = Math.round(y);
    const bw = Math.round(w);
    const bh = Math.round(h);
    const rx = Math.max(0, bx - pad);
    const ry = Math.max(0, by - pad);
    const rw = Math.min(cw - rx, bx + bw + pad - rx);
    const rh = Math.min(ch - ry, by + bh + pad - ry);
    if (rw <= 4 || rh <= 4 || rw * rh > 650000) return null;

    let imgData;
    try {
      imgData = ctx.getImageData(rx, ry, rw, rh);
    } catch (_) {
      return null;
    }
    const data = imgData.data;
    const [pr, pg, pb] = parseRgbColor(primaryColor);
    const total = rw * rh;

    const isBg = new Uint8Array(total);
    const isInk = new Uint8Array(total);
    const bgLum = rgbLuminance(pr, pg, pb);
    for (let p = 0; p < total; p++) {
      const o = p * 4;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const diff = Math.abs(r - pr) + Math.abs(g - pg) + Math.abs(b - pb);
      if (diff <= 95) {
        isBg[p] = 1;
      } else {
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        const lum = rgbLuminance(r, g, b);
        // 白底黑字和黑底白字（含白描边）都要截断从外框连进来的笔画。
        if (sat < 35 && (bgLum >= 150 ? lum < 135 : lum > 120)) isInk[p] = 1;
      }
    }

    const visited = new Uint8Array(total);
    const protectedMask = new Uint8Array(total);
    const clippedGlyphMask = new Uint8Array(total);
    const queue = new Int32Array(total);
    const compBuf = new Int32Array(total);
    const inkDepth = new Uint8Array(total);

    const isPerimeter = (px, py) => px === 0 || py === 0 || px === rw - 1 || py === rh - 1;
    const halfW = Math.max(1, rw / 2);
    const halfH = Math.max(1, rh / 2);

    const isSolidCore = (idx) => {
      const x0 = idx % rw;
      const y0 = (idx - x0) / rw;
      if (x0 <= 0 || x0 >= rw - 1 || y0 <= 0 || y0 >= rh - 1) return true;
      return (
        !isBg[idx - 1] &&
        !isBg[idx + 1] &&
        !isBg[idx - rw] &&
        !isBg[idx + rw] &&
        !isBg[idx - rw - 1] &&
        !isBg[idx - rw + 1] &&
        !isBg[idx + rw - 1] &&
        !isBg[idx + rw + 1]
      );
    };

    const runComp = (startIdx) => {
      let head = 0;
      let tail = 0;
      let compLen = 0;
      let perimHits = 0;
      let inkCount = 0;
      let neutralCount = 0;
      let edgesMask = 0;
      let minX = rw;
      let maxX = 0;
      let minY = rh;
      let maxY = 0;
      visited[startIdx] = 1;
      inkDepth[startIdx] = isInk[startIdx] && !isSolidCore(startIdx) ? 1 : 0;
      queue[tail++] = startIdx;

      while (head < tail) {
        const cur = queue[head++];
        compBuf[compLen++] = cur;
        const cx = cur % rw;
        const cy = (cur - cx) / rw;
        const curD = inkDepth[cur];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        if (isInk[cur]) {
          inkCount++;
          neutralCount++;
        } else {
          const co = cur * 4;
          const cr = data[co];
          const cg = data[co + 1];
          const cb = data[co + 2];
          if (Math.max(cr, cg, cb) - Math.min(cr, cg, cb) < 35) {
            neutralCount++;
          }
        }
        if (cy === 0) edgesMask |= 1;
        if (cy === rh - 1) edgesMask |= 2;
        if (cx === 0) edgesMask |= 4;
        if (cx === rw - 1) edgesMask |= 8;
        if (isPerimeter(cx, cy)) perimHits++;

        const tryPush = (n) => {
          if (visited[n] || isBg[n]) return;
          if (isInk[n]) {
            const nx = n % rw;
            const ny = (n - nx) / rw;
            const dx = (nx - halfW) / halfW;
            const dy = (ny - halfH) / halfH;
            const r2 = dx * dx + dy * dy;
            // 外圈的弧形边框与实心角可连通，向内延伸的笔画只保护一层。
            if (r2 >= 0.75 || (r2 >= 0.55 && isSolidCore(n))) {
              inkDepth[n] = 0;
            } else {
              const nextD = curD + 1;
              if (nextD > 1) return;
              inkDepth[n] = nextD;
            }
          } else {
            inkDepth[n] = 0;
          }
          visited[n] = 1;
          queue[tail++] = n;
        };

        if (cx > 0) tryPush(cur - 1);
        if (cx + 1 < rw) tryPush(cur + 1);
        if (cy > 0) tryPush(cur - rw);
        if (cy + 1 < rh) tryPush(cur + rw);
      }

      const edgeCount =
        (edgesMask & 1 ? 1 : 0) +
        (edgesMask & 2 ? 1 : 0) +
        (edgesMask & 4 ? 1 : 0) +
        (edgesMask & 8 ? 1 : 0);
      const compW = maxX - minX + 1;
      const compH = maxY - minY + 1;
      // Small achromatic character glyphs clipped by a tight text box edge (touching only 1 edge)
      // must NOT be protected as speech-bubble contours; otherwise stray kanji survive un-erased.
      const isClippedTextGlyph =
        edgeCount === 1 &&
        inkCount >= 4 &&
        neutralCount >= compLen * 0.75 &&
        compW <= Math.min(72, Math.round(rw * 0.18)) &&
        compH <= Math.min(72, Math.round(rh * 0.18));

      if (isClippedTextGlyph) {
        for (let i = 0; i < compLen; i++) {
          clippedGlyphMask[compBuf[i]] = 1;
        }
      } else if (compLen >= 20 || perimHits >= 3) {
        for (let i = 0; i < compLen; i++) {
          protectedMask[compBuf[i]] = 1;
        }
      }
    };

    // Avoid seeding protected outer-contour BFS from edges clamped directly against the image seam
    // (e.g. sliced webtoon strips where text starts at y=0 or ends at y=ch-1), otherwise text strokes
    // touching the seam get mistakenly protected and left un-erased.
    const seedTop = !(ry === 0 && by <= 2);
    const seedBot = !(ry + rh >= ch && by + bh >= ch - 2);
    const seedLeft = !(rx === 0 && bx <= 2);
    const seedRight = !(rx + rw >= cw && bx + bw >= cw - 2);

    for (let px = 0; px < rw; px++) {
      if (seedTop && !visited[px] && !isBg[px]) runComp(px);
      const bot = (rh - 1) * rw + px;
      if (seedBot && !visited[bot] && !isBg[bot]) runComp(bot);
    }
    for (let py = 1; py < rh - 1; py++) {
      const l = py * rw;
      if (seedLeft && !visited[l] && !isBg[l]) runComp(l);
      const r = py * rw + (rw - 1);
      if (seedRight && !visited[r] && !isBg[r]) runComp(r);
    }

    const ix1 = Math.max(0, bx - 1 - rx);
    const iy1 = Math.max(0, by - 1 - ry);
    const ix2 = Math.min(rw, bx + bw + 1 - rx);
    const iy2 = Math.min(rh, by + bh + 1 - ry);
    return {
      imgData,
      data,
      rx,
      ry,
      rw,
      rh,
      ix1,
      iy1,
      ix2,
      iy2,
      pr,
      pg,
      pb,
      protectedMask,
      clippedGlyphMask,
      isBg,
    };
  }

  /**
   * 轮廓感知纯色气泡擦除：
   * 从外扩 3px 框四边非底色像素做连通域 BFS，保护气泡外部画面与弧形黑边，
   * 仅填充被黑边包裹的气泡内部白底与原文字区域。
   */
  function eraseSolidBubbleContourAware(ctx, x, y, w, h, primaryColor, maxProtectedRatio = 0.78, readCtx = ctx) {
    if (!ctx || typeof ctx.putImageData !== "function") return false;
    const sampleCtx = readCtx || ctx;
    const m = computeBubbleProtectedMask(sampleCtx, x, y, w, h, primaryColor);
    if (!m) return false;
    const {
      rx,
      ry,
      rw,
      rh,
      ix1,
      iy1,
      ix2,
      iy2,
      pr,
      pg,
      pb,
      protectedMask,
      clippedGlyphMask,
    } = m;

    let innerTotal = 0;
    let innerProtected = 0;
    for (let py = iy1; py < iy2; py++) {
      const rowOff = py * rw;
      for (let px = ix1; px < ix2; px++) {
        innerTotal++;
        if (protectedMask[rowOff + px]) innerProtected++;
      }
    }
    if (innerTotal === 0 || innerProtected / innerTotal > maxProtectedRatio) {
      return false;
    }

    let targetImgData = m.imgData;
    if (sampleCtx !== ctx && typeof ctx.getImageData === "function") {
      try {
        targetImgData = ctx.getImageData(rx, ry, rw, rh);
      } catch (_) {
        targetImgData = m.imgData;
      }
    }
    const data = targetImgData.data;

    for (let py = 0; py < rh; py++) {
      const rowOff = py * rw;
      const insideY = py >= iy1 && py < iy2;
      for (let px = 0; px < rw; px++) {
        const idx = rowOff + px;
        const inInner = insideY && px >= ix1 && px < ix2;
        if ((inInner && !protectedMask[idx]) || clippedGlyphMask[idx]) {
          const o = idx * 4;
          data[o] = pr;
          data[o + 1] = pg;
          data[o + 2] = pb;
          data[o + 3] = 255;
        }
      }
    }

    ctx.putImageData(targetImgData, rx, ry);
    return true;
  }

  /**
   * 按目标字数比例，优先在句末标点（。！？…）其次在停顿标点（，、；）处切分两段译文
   */
  function splitTextForDoubleBubble(text, topRatio, requirePunct = false) {
    const norm = String(text || "").trim();
    const chars = Array.from(norm);
    if (chars.length < 8) return null;
    const clampedRatio = Math.max(0.28, Math.min(0.72, topRatio));
    const target = Math.round(chars.length * clampedRatio);
    const minIdx = Math.max(3, Math.floor(chars.length * 0.22));
    const maxIdx = Math.min(chars.length - 3, Math.ceil(chars.length * 0.78));

    const strongRe = /[。！？!?…⋯]/;
    const softRe = /[，,、；;—―]/;

    const findBest = (re) => {
      let bestPos = -1;
      let bestDist = Infinity;
      for (let i = minIdx; i <= maxIdx; i++) {
        if (re.test(chars[i - 1])) {
          let end = i;
          while (end < chars.length - 2 && /[。！？!?…⋯，,、；;—―”’」』）)]/.test(chars[end])) {
            end++;
          }
          if (end >= chars.length - 2) continue;
          const dist = Math.abs(end - target);
          if (dist < bestDist) {
            bestDist = dist;
            bestPos = end;
          }
        }
      }
      return bestPos;
    };

    let splitAt = findBest(strongRe);
    if (splitAt < 0) splitAt = findBest(softRe);
    if (splitAt < 0) {
      if (requirePunct) return null;
      splitAt = Math.max(minIdx, Math.min(maxIdx, target));
    }

    const p1 = chars.slice(0, splitAt).join("").trim();
    const p2 = chars.slice(splitAt).join("").trim();
    if (p1.length < 3 || p2.length < 3) return null;
    return [p1, p2];
  }

  /**
   * 检测连体双气泡（斜错 8 字形 / 上下葫芦形）并拆分为两个贴合内部轮廓的子框 + 两段译文。
   * 仅对高挑浅色竖排纯气泡触发，普通单气泡不受任何影响。
   */
  function detectAndSplitDoubleBubble(ctx, box, text, colors, useVertical) {
    if (!useVertical || !box || box.isExtra || colors?.isComplexBg) return null;
    const [bx, by, bw, bh] = box.bounding;
    const cleanLen = String(text || "").replace(/\s+/g, "").length;
    // 排除普通单气泡与单列窄条标语，仅针对高挑多列连体双气泡兜底
    if (bw < 48 || bh < 148 || bh < bw * 1.6 || bh > bw * 5.5 || cleanLen < 15) return null;
    const primary = colors?.primary || "#ffffff";
    const [pr, pg, pb] = parseRgbColor(primary);
    if (rgbLuminance(pr, pg, pb) < 185) return null;

    const m = computeBubbleProtectedMask(ctx, bx, by, bw, bh, primary);
    if (!m) return null;
    const { data, rx, ry, rw, ix1, iy1, ix2, iy2, protectedMask } = m;
    const boxW = ix2 - ix1;
    const boxH = iy2 - iy1;
    if (boxW < 28 || boxH < 110) return null;

    const rowInk = new Int32Array(boxH);
    const inkMask = new Uint8Array(boxW * boxH);
    let totalInk = 0;
    let topInkSum = 0, topInkX = 0;
    let botInkSum = 0, botInkX = 0;
    const topCutoff = Math.floor(boxH * 0.45);
    const botStart = Math.floor(boxH * 0.55);

    for (let y = 0; y < boxH; y++) {
      const rowOff = (iy1 + y) * rw;
      for (let x = 0; x < boxW; x++) {
        const idx = rowOff + ix1 + x;
        if (protectedMask[idx]) continue;
        const o = idx * 4;
        const diff = Math.abs(data[o] - pr) + Math.abs(data[o + 1] - pg) + Math.abs(data[o + 2] - pb);
        if (diff >= 95) {
          inkMask[y * boxW + x] = 1;
          rowInk[y]++;
          totalInk++;
          if (y < topCutoff) {
            topInkSum++;
            topInkX += x;
          } else if (y >= botStart) {
            botInkSum++;
            botInkX += x;
          }
        }
      }
    }
    if (totalInk < 45 || topInkSum < 15 || botInkSum < 15) return null;

    const topCx = topInkX / topInkSum;
    const botCx = botInkX / botInkSum;
    const cxShiftRatio = Math.abs(topCx - botCx) / boxW;

    const midY0 = Math.floor(boxH * 0.28);
    const midY1 = Math.floor(boxH * 0.72);
    let maxRowInk = 0;
    for (let y = 0; y < boxH; y++) {
      if (rowInk[y] > maxRowInk) maxRowInk = rowInk[y];
    }
    const valleyThr = Math.max(1, Math.floor(maxRowInk * 0.14));
    let bestRunLen = 0;
    let bestRunStart = -1;
    let curRunStart = -1;
    for (let y = midY0; y <= midY1; y++) {
      if (rowInk[y] <= valleyThr) {
        if (curRunStart < 0) curRunStart = y;
        const len = y - curRunStart + 1;
        if (len > bestRunLen) {
          bestRunLen = len;
          bestRunStart = curRunStart;
        }
      } else {
        curRunStart = -1;
      }
    }

    const isDiagonalStagger = bw >= 68 && cxShiftRatio >= 0.30;
    const isStackedWaist = bestRunLen >= 10;
    if (!isDiagonalStagger && !isStackedWaist) return null;

    let splitY;
    if (isStackedWaist && bestRunStart >= 0) {
      splitY = bestRunStart + Math.floor(bestRunLen / 2);
    } else {
      let bestScore = Infinity;
      splitY = Math.floor(boxH * 0.5);
      for (let sy = Math.floor(boxH * 0.32); sy <= Math.floor(boxH * 0.68); sy++) {
        let wrongSide = 0;
        for (let y = 0; y < boxH; y++) {
          const nearTop = y < sy;
          for (let x = 0; x < boxW; x++) {
            if (!inkMask[y * boxW + x]) continue;
            const dTop = Math.abs(x - topCx);
            const dBot = Math.abs(x - botCx);
            if ((nearTop && dBot < dTop) || (!nearTop && dTop < dBot)) {
              wrongSide++;
            }
          }
        }
        const score = wrongSide + rowInk[sy] * 1.5;
        if (score < bestScore) {
          bestScore = score;
          splitY = sy;
        }
      }
    }

    const computeSubRect = (yStart, yEnd) => {
      let minY = yEnd, maxY = -1, cnt = 0;
      const colCnt = new Int32Array(boxW);
      for (let y = yStart; y < yEnd; y++) {
        for (let x = 0; x < boxW; x++) {
          if (inkMask[y * boxW + x]) {
            colCnt[x]++;
            cnt++;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (cnt < 15) return null;

      // 取核心高密度文字墨迹的最大连续水平团簇（跨距 > 8px 视作独立外弧黑边并剥离）
      let maxCol = 0;
      for (let x = 0; x < boxW; x++) {
        if (colCnt[x] > maxCol) maxCol = colCnt[x];
      }
      const denseThr = Math.max(4, Math.floor(maxCol * 0.25));
      let minX = boxW, maxX = -1;
      let bestClusterInk = -1;
      let curStart = -1, curEnd = -1, curInk = 0, gap = 0;
      const flushCluster = () => {
        if (curStart >= 0 && curInk > bestClusterInk) {
          bestClusterInk = curInk;
          minX = curStart;
          maxX = curEnd;
        }
        curStart = -1;
        curEnd = -1;
        curInk = 0;
        gap = 0;
      };
      for (let x = 0; x < boxW; x++) {
        if (colCnt[x] >= denseThr) {
          if (curStart < 0) curStart = x;
          curEnd = x;
          curInk += colCnt[x];
          gap = 0;
        } else if (curStart >= 0) {
          gap++;
          if (gap > 8) flushCluster();
        }
      }
      flushCluster();
      if (maxX <= minX || maxY <= minY) return null;

      // 在原图上沿 y∈[absMinY..absMaxY] 向左右纯白底色探测，遇任何黑边框立即停止
      const absMinX = rx + ix1 + minX;
      const absMaxX = rx + ix1 + maxX;
      const absMinY = Math.max(0, ry + iy1 + Math.max(yStart, minY));
      const absMaxY = Math.min((ctx.canvas.height || 1) - 1, ry + iy1 + Math.min(yEnd - 1, maxY));
      const cw = ctx.canvas.width || 0;
      const sampleY = absMinY + Math.floor((absMaxY - absMinY) * 0.12);
      const sampleH = Math.max(8, Math.floor((absMaxY - absMinY) * 0.76));

      const isPureBubbleCol = (absX) => {
        if (absX < 0 || absX >= cw) return false;
        try {
          const d = ctx.getImageData(absX, sampleY, 1, sampleH).data;
          let ok = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (Math.abs(d[i] - pr) + Math.abs(d[i + 1] - pg) + Math.abs(d[i + 2] - pb) <= 70) ok++;
          }
          return ok / sampleH >= 0.92;
        } catch (_) {
          return false;
        }
      };

      let leftEdge = absMinX;
      let freeL = 0;
      for (let k = 1; k <= 24; k++) {
        if (isPureBubbleCol(absMinX - k)) freeL = k;
        else break;
      }
      leftEdge = absMinX - Math.max(0, freeL - 4);

      let rightEdge = absMaxX;
      let freeR = 0;
      for (let k = 1; k <= 24; k++) {
        if (isPureBubbleCol(absMaxX + k)) freeR = k;
        else break;
      }
      rightEdge = absMaxX + Math.max(0, freeR - 4);

      const padY = 4;
      const sy = Math.max(ry + iy1 + yStart, absMinY - padY);
      const ey = Math.min(ry + iy1 + yEnd - 1, absMaxY + padY);
      const subW = rightEdge - leftEdge + 1;
      const subH = ey - sy + 1;
      if (subW < 22 || subH < 36) return null;
      return {
        rect: [leftEdge, sy, subW, subH],
        ink: cnt,
      };
    };

    const topSub = computeSubRect(0, splitY);
    const botSub = computeSubRect(splitY, boxH);
    if (!topSub || !botSub) return null;

    const topRatio = topSub.ink / Math.max(1, topSub.ink + botSub.ink);
    const parts = splitTextForDoubleBubble(text, topRatio, !isDiagonalStagger);
    if (!parts) return null;

    return {
      parts: [
        { text: parts[0], rect: topSub.rect },
        { text: parts[1], rect: botSub.rect },
      ],
    };
  }

  /**
   * 检测并排彩色竖条（如流程图并排红条白字中间夹窄白缝）并拆分为左右独立子框。
   * 严格要求竖排 + 文本恰好由空白分成两段 + 左右均为高饱和纯色柱 + 中部贯穿纯白竖缝，
   * 普通黑白/灰底漫画气泡（低饱和度）100% 跳过，零副作用。
   */
  function detectAndSplitColoredTwinBars(ctx, box, text, colors, useVertical) {
    if (!useVertical || !box || box.isExtra || !ctx || typeof ctx.getImageData !== "function") {
      return null;
    }
    const tokens = String(text || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length !== 2 || tokens[0].length < 2 || tokens[1].length < 2) {
      return null;
    }

    const [rawX, rawY, rawW, rawH] = box.bounding;
    const cw = ctx.canvas?.width || 0;
    const ch = ctx.canvas?.height || 0;
    const bx = Math.max(0, Math.round(rawX));
    const by = Math.max(0, Math.round(rawY));
    const bw = Math.min(cw - bx, Math.round(rawW));
    const bh = Math.min(ch - by, Math.round(rawH));
    if (bw < 56 || bh < 100 || bh < bw * 1.1 || bw * bh > 400000) return null;

    let data;
    try {
      data = ctx.getImageData(bx, by, bw, bh).data;
    } catch (_) {
      return null;
    }

    const whiteCol = new Int32Array(bw);
    const satCol = new Int32Array(bw);
    for (let y = 0; y < bh; y++) {
      const rowOff = y * bw;
      for (let x = 0; x < bw; x++) {
        const o = (rowOff + x) * 4;
        const r = data[o];
        const g = data[o + 1];
        const b = data[o + 2];
        if (r >= 225 && g >= 225 && b >= 225) {
          whiteCol[x]++;
        } else if (Math.max(r, g, b) - Math.min(r, g, b) >= 65) {
          satCol[x]++;
        }
      }
    }

    // 中部 28%~72% 区域寻找贯穿 >= 72% 高度的连续白缝
    const midL = Math.floor(bw * 0.28);
    const midR = Math.ceil(bw * 0.72);
    const slitThr = bh * 0.72;
    let bestStart = -1;
    let bestEnd = -1;
    let curStart = -1;
    for (let x = midL; x <= midR; x++) {
      if (whiteCol[x] >= slitThr) {
        if (curStart < 0) curStart = x;
        if (x - curStart > bestEnd - bestStart) {
          bestStart = curStart;
          bestEnd = x;
        }
      } else {
        curStart = -1;
      }
    }
    if (bestStart < 0 || bestEnd - bestStart + 1 < 3) return null;

    const analyzeBar = (x0, x1) => {
      const span = x1 - x0 + 1;
      if (span < 18) return null;
      const barColThr = bh * 0.55;
      let satCols = 0;
      let minX = x1;
      let maxX = x0;
      for (let x = x0; x <= x1; x++) {
        if (satCol[x] >= barColThr) {
          satCols++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      if (satCols < Math.max(14, span * 0.55)) return null;
      const barW = maxX - minX + 1;
      if (barW < 16) return null;

      let minY = bh;
      let maxY = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let satPx = 0;
      for (let y = 0; y < bh; y++) {
        const rowOff = y * bw;
        let rowSat = 0;
        for (let x = minX; x <= maxX; x++) {
          const o = (rowOff + x) * 4;
          const r = data[o];
          const g = data[o + 1];
          const b = data[o + 2];
          if (Math.max(r, g, b) - Math.min(r, g, b) >= 65) {
            rowSat++;
            rSum += r;
            gSum += g;
            bSum += b;
            satPx++;
          }
        }
        if (rowSat >= barW * 0.5) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      if (satPx < 80 || maxY - minY + 1 < bh * 0.55) return null;
      const ar = Math.round(rSum / satPx);
      const ag = Math.round(gSum / satPx);
      const ab = Math.round(bSum / satPx);
      const primary = `rgb(${ar},${ag},${ab})`;
      const secondary = rgbLuminance(ar, ag, ab) < 165 ? "rgb(255,255,255)" : "rgb(18,18,18)";
      return {
        rect: [bx + minX, by + minY, barW, maxY - minY + 1],
        colors: { primary, secondary, isComplexBg: false },
      };
    };

    const leftBar = analyzeBar(0, bestStart - 1);
    const rightBar = analyzeBar(bestEnd + 1, bw - 1);
    if (!leftBar || !rightBar) return null;

    const isRtlVertical = hasJapaneseKana(box.originalText);
    return {
      erasePerPart: true,
      parts: isRtlVertical
        ? [
            { rect: rightBar.rect, text: tokens[0], colors: rightBar.colors },
            { rect: leftBar.rect, text: tokens[1], colors: leftBar.colors },
          ]
        : [
            { rect: leftBar.rect, text: tokens[0], colors: leftBar.colors },
            { rect: rightBar.rect, text: tokens[1], colors: rightBar.colors },
          ],
    };
  }

  /**
   * 对 VLM 输出的 @EXTRA 框在邻域内做「同底色连通域内嵌笔画」像素吸附，
   * 修正视觉模型估算千分比坐标时的 ±20px 偏移（如徽章/标牌内文字居中对齐）。
   */
  function snapExtraBoxToInk(ctx, box, colors) {
    if (!box || !box.isExtra || !Array.isArray(box.bounding)) return box.bounding;
    if (!ctx || !ctx.canvas || typeof ctx.getImageData !== "function") return box.bounding;
    const cw = ctx.canvas.width || 0;
    const ch = ctx.canvas.height || 0;
    const [bx, by, bw, bh] = box.bounding.map((v) => Math.round(v));
    if (cw <= 0 || ch <= 0 || bw < 16 || bh < 16 || bw * bh > 180000) return box.bounding;

    const [pr, pg, pb] = parseRgbColor(colors?.primary || "#ffffff");
    const pad = Math.min(48, Math.round(Math.max(bw, bh) * 0.45));
    const sx0 = Math.max(0, bx - pad);
    const sy0 = Math.max(0, by - pad);
    const sx1 = Math.min(cw, bx + bw + pad);
    const sy1 = Math.min(ch, by + bh + pad);
    const sw = sx1 - sx0;
    const sh = sy1 - sy0;
    if (sw < 16 || sh < 16 || sw * sh > 320000) return box.bounding;

    let data;
    try {
      data = ctx.getImageData(sx0, sy0, sw, sh).data;
    } catch (_) {
      return box.bounding;
    }

    const total = sw * sh;
    const isBg = new Uint8Array(total);
    const isFg = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      const d = Math.abs(data[o] - pr) + Math.abs(data[o + 1] - pg) + Math.abs(data[o + 2] - pb);
      if (d <= 65) isBg[i] = 1;
      else if (d >= 95) isFg[i] = 1;
    }

    // 从搜索框四边对非底色像素做 BFS，排除徽章/底色块外部的页面背景；
    // 若搜索边紧贴图片物理接缝（如被切片截断在顶/底边的长条漫文字），不从该接缝边起算排外，
    // 避免把贴边文字误判成框外背景而裁掉未擦除。
    const outside = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    const tryPush = (idx) => {
      if (!isBg[idx] && !outside[idx]) {
        outside[idx] = 1;
        queue[tail++] = idx;
      }
    };
    const seedTop = !(sy0 === 0 && by <= 10);
    const seedBot = !(sy1 >= ch && by + bh >= ch - 10);
    const seedLeft = !(sx0 === 0 && bx <= 10);
    const seedRight = !(sx1 >= cw && bx + bw >= cw - 10);
    for (let x = 0; x < sw; x++) {
      if (seedTop) tryPush(x);
      if (seedBot) tryPush((sh - 1) * sw + x);
    }
    for (let y = 0; y < sh; y++) {
      if (seedLeft) tryPush(y * sw);
      if (seedRight) tryPush(y * sw + (sw - 1));
    }
    while (head < tail) {
      const idx = queue[head++];
      const x = idx % sw;
      const y = (idx - x) / sw;
      if (x > 0) tryPush(idx - 1);
      if (x + 1 < sw) tryPush(idx + 1);
      if (y > 0) tryPush(idx - sw);
      if (y + 1 < sh) tryPush(idx + sw);
    }

    let minX = sw, minY = sh, maxX = -1, maxY = -1, fgCount = 0;
    for (let y = 0; y < sh; y++) {
      const row = y * sw;
      for (let x = 0; x < sw; x++) {
        const i = row + x;
        if (isFg[i] && !outside[i]) {
          fgCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (fgCount < 24 || maxX <= minX || maxY <= minY) return box.bounding;

    const tw = maxX - minX + 1;
    const th = maxY - minY + 1;
    if (tw < 14 || th < 12 || tw > bw * 1.45 || th > bh * 1.45) return box.bounding;

    const inkPad = 6;
    const nx = Math.max(0, sx0 + minX - inkPad);
    const ny = Math.max(0, sy0 + minY - inkPad);
    const nw = Math.min(cw - nx, tw + inkPad * 2);
    const nh = Math.min(ch - ny, th + inkPad * 2);
    return [nx, ny, nw, nh];
  }

  /**
   * 判定是否为「画面/网点/线稿上的无框漂浮字」（如人物头发、网点、背景线或石墙上的无框台词）：
   * - 框内为白描边采样成近白，但框外 3px 环实际为较暗/纹理画面；或
   * - 无框自由文本 (label === 2) / 复杂灰度背景框，其框外 3px 环并非纯色平底（存在网点、线稿、明暗交界）。
   * 返回 { avgPerimLum } 以指示边缘融合擦除及对应的反差描边字色，否则返回 null。
   */
  function analyzeFloatingOutlineArtBox(ctx, box, colors) {
    if (!box || box.isExtra || !Array.isArray(box.bounding)) return null;
    if (box.label !== 2 && !colors?.isComplexBg) return null;
    if (!ctx || !ctx.canvas || typeof ctx.getImageData !== "function") return null;

    const [pr, pg, pb] = parseRgbColor(colors?.primary || "#ffffff");
    const bgLum = rgbLuminance(pr, pg, pb);
    const bgSat = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);

    const cw = ctx.canvas.width || 0;
    const ch = ctx.canvas.height || 0;
    const [x, y, w, h] = box.bounding.map((v) => Math.round(v));
    if (cw <= 0 || ch <= 0 || w < 18 || h < 18) return null;

    const ring = 3;
    const rx = Math.max(0, x - ring);
    const ry = Math.max(0, y - ring);
    const rw = Math.min(cw - rx, x + w + ring - rx);
    const rh = Math.min(ch - ry, y + h + ring - ry);
    if (rw <= ring * 2 || rh <= ring * 2) return null;

    let data;
    try {
      data = ctx.getImageData(rx, ry, rw, rh).data;
    } catch (_) {
      return null;
    }

    let total = 0;
    let primaryMatch = 0;
    let lumSum = 0;
    let satSum = 0;
    const lumBuckets = new Int32Array(9);

    const samplePx = (px, py) => {
      const o = (py * rw + px) * 4;
      const r = data[o], g = data[o + 1], b = data[o + 2];
      const lum = rgbLuminance(r, g, b);
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      total++;
      lumSum += lum;
      satSum += sat;
      const bIdx = Math.max(0, Math.min(8, Math.floor(lum / 32)));
      lumBuckets[bIdx]++;
      if (Math.abs(r - pr) + Math.abs(g - pg) + Math.abs(b - pb) <= 55) primaryMatch++;
    };
    for (let px = 0; px < rw; px += 2) {
      samplePx(px, 0);
      samplePx(px, rh - 1);
    }
    for (let py = 1; py < rh - 1; py += 2) {
      samplePx(0, py);
      samplePx(rw - 1, py);
    }
    if (total < 12) return null;

    let maxBucket = 0;
    for (let i = 0; i < lumBuckets.length; i++) {
      if (lumBuckets[i] > maxBucket) maxBucket = lumBuckets[i];
    }
    const avgPerimLum = lumSum / total;
    const avgPerimSat = satSum / total;
    const perimPrimaryRatio = primaryMatch / total;
    const perimUniformRatio = maxBucket / total;

    // 1. 经典白描边漂浮字（内白外暗/灰）
    if (bgLum >= 195 && bgSat < 35 && perimPrimaryRatio < 0.55 && avgPerimLum < bgLum - 18) {
      return { avgPerimLum };
    }
    // 2. 无框自由文本 (label === 2) 落在网点/线稿/头发等非纯色背景上（排除纯白/纯黑单色底与高饱和彩底横幅）
    // 黑底集中线只占外环极少数像素，仍可连到白描边；无框字用框外纹理重建整个框内。
    const darkWithRays = bgLum < 100 && bgSat < 35 && avgPerimLum < 70 &&
      lumBuckets.some((count, i) => i >= 4 && count > 0);
    if (box.label === 2 && avgPerimSat < 42 && (perimUniformRatio < 0.72 || darkWithRays)) {
      return { avgPerimLum };
    }
    // 3. 复杂灰度背景框（如无边框网点/斜线底纹），避免退化成生硬纯灰贴片
    if (colors?.isComplexBg && bgSat < 35 && avgPerimSat < 42 && perimUniformRatio < 0.65) {
      return { avgPerimLum };
    }
    return null;
  }

  /**
   * 频域分离的边缘纹理感知擦除：
   * - 低频层：利用框外环带明暗梯度（附异常亮/暗边抑制）平滑重建底层光影，消除跨边漂白；
   * - 高频层：从框外真实画面环带提取局部高频纹理残差（树叶/网点/颗粒），以镜像无缝反射回填，
   *   在 100% 擦净日文原笔画（零残影）的同时消除「平滑高斯模糊方块感」；
   * - 平底或渐变背景高频残差自然趋近于 0，零人工噪点；框外做柔和圆角羽化过渡。
   */
  function inpaintBoxBilinearEdge(ctx, x, y, w, h, readCtx = ctx) {
    const sampleCtx = readCtx || ctx;
    if (
      !ctx ||
      !ctx.canvas ||
      !sampleCtx ||
      typeof sampleCtx.getImageData !== "function" ||
      typeof ctx.putImageData !== "function"
    ) {
      return false;
    }
    const cw = ctx.canvas.width || 0;
    const ch = ctx.canvas.height || 0;
    const bx = Math.round(x), by = Math.round(y), bw = Math.round(w), bh = Math.round(h);
    const pad = 4;
    const stripDepth = Math.min(18, Math.max(8, Math.round(Math.min(bw, bh) * 0.2)));
    const rx = Math.max(0, bx - stripDepth);
    const ry = Math.max(0, by - stripDepth);
    const rw = Math.min(cw - rx, bx + bw + stripDepth - rx);
    const rh = Math.min(ch - ry, by + bh + stripDepth - ry);
    if (rw <= 8 || rh <= 8 || rw * rh > 900000) return false;

    let origImgData;
    let dstImgData;
    try {
      origImgData = sampleCtx.getImageData(rx, ry, rw, rh);
      dstImgData =
        sampleCtx === ctx ? origImgData : ctx.getImageData(rx, ry, rw, rh);
    } catch (_) {
      return false;
    }
    const src = new Uint8ClampedArray(origImgData.data);
    const dst = dstImgData.data;

    const ix1 = Math.max(0, bx - rx);
    const iy1 = Math.max(0, by - ry);
    const ix2 = Math.min(rw, bx + bw - rx);
    const iy2 = Math.min(rh, by + bh - ry);
    if (ix2 - ix1 < 4 || iy2 - iy1 < 4) return false;

    const availL = ix1;
    const availR = rw - ix2;
    const availT = iy1;
    const availB = rh - iy2;

    const clampCoord = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    const mirrorIdx = (dist, len) => {
      if (len <= 1) return 0;
      const period = (len - 1) * 2;
      const m = ((dist % period) + period) % period;
      return m < len ? m : period - m;
    };

    // Sample local 9px smoothed edge colors right outside the box (offset 2px past box edge)
    const getEdgeAvg = (px, py, horiz) => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let d = -4; d <= 4; d++) {
        const sx = clampCoord(horiz ? px + d : px, 0, rw - 1);
        const sy = clampCoord(horiz ? py : py + d, 0, rh - 1);
        const o = (sy * rw + sx) * 4;
        r += src[o];
        g += src[o + 1];
        b += src[o + 2];
        n++;
      }
      return [r / n, g / n, b / n];
    };

    const topSampleY = Math.max(0, iy1 - 2);
    const botSampleY = Math.min(rh - 1, iy2 + 1);
    const leftSampleX = Math.max(0, ix1 - 2);
    const rightSampleX = Math.min(rw - 1, ix2 + 1);

    const topEdge = Array.from({ length: rw }, (_, px) => getEdgeAvg(px, topSampleY, true));
    const botEdge = Array.from({ length: rw }, (_, px) => getEdgeAvg(px, botSampleY, true));
    const leftEdge = Array.from({ length: rh }, (_, py) => getEdgeAvg(leftSampleX, py, false));
    const rightEdge = Array.from({ length: rh }, (_, py) => getEdgeAvg(rightSampleX, py, false));

    // Compute local high-frequency residual strictly outside [ix1, ix2) x [iy1, iy2)
    // so text/halos touching the box edge never contaminate avgHf or mirrored texture.
    const computeOuterResidual = (sx, sy) => {
      const idx = sy * rw + sx;
      const o = idx * 4;
      let mr = 0, mg = 0, mb = 0, cnt = 0;
      for (let dy = -3; dy <= 3; dy += 2) {
        const yy = clampCoord(sy + dy, 0, rh - 1);
        for (let dx = -3; dx <= 3; dx += 2) {
          const xx = clampCoord(sx + dx, 0, rw - 1);
          if (xx >= ix1 && xx < ix2 && yy >= iy1 && yy < iy2) continue;
          const oo = (yy * rw + xx) * 4;
          mr += src[oo];
          mg += src[oo + 1];
          mb += src[oo + 2];
          cnt++;
        }
      }
      if (cnt === 0) return [0, 0, 0];
      return [
        Math.round(src[o] - mr / cnt),
        Math.round(src[o + 1] - mg / cnt),
        Math.round(src[o + 2] - mb / cnt),
      ];
    };

    // Measure outer ring high-frequency energy first (zero cache allocation when bg is smooth/solid)
    let hfEnergySum = 0;
    let hfSamples = 0;
    for (let px = ix1; px < ix2; px += 4) {
      if (availT >= 4) {
        const d = computeOuterResidual(px, topSampleY);
        hfEnergySum += Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]);
        hfSamples++;
      }
      if (availB >= 4) {
        const d = computeOuterResidual(px, botSampleY);
        hfEnergySum += Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]);
        hfSamples++;
      }
    }
    for (let py = iy1; py < iy2; py += 4) {
      if (availL >= 4) {
        const d = computeOuterResidual(leftSampleX, py);
        hfEnergySum += Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]);
        hfSamples++;
      }
      if (availR >= 4) {
        const d = computeOuterResidual(rightSampleX, py);
        hfEnergySum += Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]);
        hfSamples++;
      }
    }
    const avgHf = hfSamples > 0 ? hfEnergySum / (hfSamples * 3) : 0;
    // Only engage texture synthesis when surrounding art has genuine halftone/foliage grain
    const textureGain = avgHf < 8 ? 0 : Math.min(0.88, ((avgHf - 8) / 28) * 0.88);

    // Check if an outer strip is mostly a solid black/white panel border so we never mirror panel frames inward
    const isUsableTextureStrip = (isVertStrip, fixedCoord, start, end, avail) => {
      if (avail < 8 || end - start < 8) return false;
      let lumSum = 0;
      let darkCnt = 0;
      let whiteCnt = 0;
      let n = 0;
      for (let t = start; t < end; t += 3) {
        const sx = isVertStrip ? fixedCoord : t;
        const sy = isVertStrip ? t : fixedCoord;
        const o = (sy * rw + sx) * 4;
        const lum = rgbLuminance(src[o], src[o + 1], src[o + 2]);
        lumSum += lum;
        if (lum < 32) darkCnt++;
        else if (lum > 240) whiteCnt++;
        n++;
      }
      if (n < 3) return false;
      if (darkCnt / n >= 0.65 && lumSum / n < 55) return false;
      if (whiteCnt / n >= 0.92) return false;
      return true;
    };

    const useLeftStrip = textureGain > 0.02 && isUsableTextureStrip(true, leftSampleX, iy1, iy2, availL);
    const useRightStrip = textureGain > 0.02 && isUsableTextureStrip(true, rightSampleX, iy1, iy2, availR);
    const useTopStrip = textureGain > 0.02 && isUsableTextureStrip(false, topSampleY, ix1, ix2, availT);
    const useBotStrip = textureGain > 0.02 && isUsableTextureStrip(false, botSampleY, ix1, ix2, availB);
    const hasAnyTextureStrip = useLeftStrip || useRightStrip || useTopStrip || useBotStrip;

    // Lazy O(1) residual cache allocated ONLY when texture synthesis is actually active
    const detailCache = hasAnyTextureStrip ? new Int16Array(rw * rh * 3) : null;
    const detailDone = hasAnyTextureStrip ? new Uint8Array(rw * rh) : null;
    const getStripDetailOffset = (sx, sy) => {
      const idx = sy * rw + sx;
      const cOff = idx * 3;
      if (!detailDone[idx]) {
        const o = idx * 4;
        let mr = 0, mg = 0, mb = 0, cnt = 0;
        for (let dy = -3; dy <= 3; dy += 2) {
          const yy = clampCoord(sy + dy, 0, rh - 1);
          for (let dx = -3; dx <= 3; dx += 2) {
            const xx = clampCoord(sx + dx, 0, rw - 1);
            if (xx >= ix1 && xx < ix2 && yy >= iy1 && yy < iy2) continue;
            const oo = (yy * rw + xx) * 4;
            mr += src[oo];
            mg += src[oo + 1];
            mb += src[oo + 2];
            cnt++;
          }
        }
        if (cnt > 0) {
          detailCache[cOff] = Math.round(src[o] - mr / cnt);
          detailCache[cOff + 1] = Math.round(src[o + 1] - mg / cnt);
          detailCache[cOff + 2] = Math.round(src[o + 2] - mb / cnt);
        }
        detailDone[idx] = 1;
      }
      return cOff;
    };

    const fx1 = Math.max(0, ix1 - pad);
    const fy1 = Math.max(0, iy1 - pad);
    const fx2 = Math.min(rw, ix2 + pad);
    const fy2 = Math.min(rh, iy2 + pad);
    const spanW = Math.max(1, fx2 - fx1);
    const spanH = Math.max(1, fy2 - fy1);
    const maxL = Math.max(1, Math.min(availL - 3, stripDepth - 2));
    const maxR = Math.max(1, Math.min(availR - 3, stripDepth - 2));
    const maxT = Math.max(1, Math.min(availT - 3, stripDepth - 2));
    const maxB = Math.max(1, Math.min(availB - 3, stripDepth - 2));

    for (let py = fy1; py < fy2; py++) {
      const v = (py - fy1) / spanH;
      const le = leftEdge[py];
      const re = rightEdge[py];
      const dTop = py - iy1;
      const dBot = iy2 - 1 - py;
      const outY = py < iy1 ? iy1 - py : py >= iy2 ? py - iy2 + 1 : 0;

      for (let px = fx1; px < fx2; px++) {
        const u = (px - fx1) / spanW;
        const te = topEdge[px];
        const be = botEdge[px];
        const wx =
          availL === 0 && availR === 0
            ? 0
            : availL === 0
              ? 1 / ((1 - u) + 0.14)
              : availR === 0
                ? 1 / (u + 0.14)
                : 1 / (Math.min(u, 1 - u) + 0.14);
        const wy =
          availT === 0 && availB === 0
            ? 0
            : availT === 0
              ? 1 / ((1 - v) + 0.14)
              : availB === 0
                ? 1 / (v + 0.14)
                : 1 / (Math.min(v, 1 - v) + 0.14);
        const wSum = wx + wy;
        const uEff = availL === 0 ? 1 : availR === 0 ? 0 : u;
        const vEff = availT === 0 ? 1 : availB === 0 ? 0 : v;
        const hr = le[0] * (1 - uEff) + re[0] * uEff;
        const hg = le[1] * (1 - uEff) + re[1] * uEff;
        const hb = le[2] * (1 - uEff) + re[2] * uEff;
        const vr = te[0] * (1 - vEff) + be[0] * vEff;
        const vg = te[1] * (1 - vEff) + be[1] * vEff;
        const vb = te[2] * (1 - vEff) + be[2] * vEff;

        let nr = wSum > 0 ? (hr * wx + vr * wy) / wSum : (hr + vr) * 0.5;
        let ng = wSum > 0 ? (hg * wx + vg * wy) / wSum : (hg + vg) * 0.5;
        let nb = wSum > 0 ? (hb * wx + vb * wy) / wSum : (hb + vb) * 0.5;

        // Re-inject reflected high-frequency texture using zero-allocation scalar candidate tracking
        if (hasAnyTextureStrip) {
          let bestDist = 1e9, bestSx = 0, bestSy = 0;
          let secDist = 1e9, secSx = 0, secSy = 0;

          if (useLeftStrip) {
            const dist = px > ix1 ? px - ix1 : 0;
            const sx = clampCoord(ix1 - 2 - mirrorIdx(dist, maxL), 1, ix1 - 1);
            bestDist = dist; bestSx = sx; bestSy = py;
          }
          if (useRightStrip) {
            const dist = ix2 - 1 > px ? ix2 - 1 - px : 0;
            const sx = clampCoord(ix2 + 1 + mirrorIdx(dist, maxR), ix2, rw - 2);
            if (dist < bestDist) {
              secDist = bestDist; secSx = bestSx; secSy = bestSy;
              bestDist = dist; bestSx = sx; bestSy = py;
            } else if (dist < secDist) {
              secDist = dist; secSx = sx; secSy = py;
            }
          }
          if (useTopStrip) {
            const dist = dTop > 0 ? dTop : 0;
            const sy = clampCoord(iy1 - 2 - mirrorIdx(dist, maxT), 1, iy1 - 1);
            if (dist < bestDist) {
              secDist = bestDist; secSx = bestSx; secSy = bestSy;
              bestDist = dist; bestSx = px; bestSy = sy;
            } else if (dist < secDist) {
              secDist = dist; secSx = px; secSy = sy;
            }
          }
          if (useBotStrip) {
            const dist = dBot > 0 ? dBot : 0;
            const sy = clampCoord(iy2 + 1 + mirrorIdx(dist, maxB), iy2, rh - 2);
            if (dist < bestDist) {
              secDist = bestDist; secSx = bestSx; secSy = bestSy;
              bestDist = dist; bestSx = px; bestSy = sy;
            } else if (dist < secDist) {
              secDist = dist; secSx = px; secSy = sy;
            }
          }

          if (bestDist < 1e9) {
            const c1 = getStripDetailOffset(bestSx, bestSy);
            let dr = detailCache[c1];
            let dg = detailCache[c1 + 1];
            let db = detailCache[c1 + 2];
            if (secDist < 1e9 && secDist - bestDist < 8) {
              const t = 0.5 * (1 - (secDist - bestDist) / 8);
              const c2 = getStripDetailOffset(secSx, secSy);
              dr = dr * (1 - t) + detailCache[c2] * t;
              dg = dg * (1 - t) + detailCache[c2 + 1] * t;
              db = db * (1 - t) + detailCache[c2 + 2] * t;
            }
            nr = Math.max(0, Math.min(255, nr + dr * textureGain));
            ng = Math.max(0, Math.min(255, ng + dg * textureGain));
            nb = Math.max(0, Math.min(255, nb + db * textureGain));
          }
        }

        const outX = px < ix1 ? ix1 - px : px >= ix2 ? px - ix2 + 1 : 0;
        // 框内 100% 彻底擦除（绝不在四角残留原字）；框外用欧氏圆角距离做柔和羽化过渡
        const outDist = outX === 0 && outY === 0 ? 0 : Math.hypot(outX, outY);
        const blend = outDist <= 0 ? 1 : Math.max(0, 1 - outDist / (pad + 1));
        if (blend > 0) {
          const o = (py * rw + px) * 4;
          dst[o] = Math.round(dst[o] * (1 - blend) + nr * blend);
          dst[o + 1] = Math.round(dst[o + 1] * (1 - blend) + ng * blend);
          dst[o + 2] = Math.round(dst[o + 2] * (1 - blend) + nb * blend);
          dst[o + 3] = 255;
        }
      }
    }

    ctx.putImageData(dstImgData, rx, ry);
    return true;
  }

  // 白色方格纸上的横排列表：只延续框两侧都能看到的细线，避免沿网格保留原字。
  function sampleGridRow(ctx, box, colors) {
    const [x, y, w, h] = box.bounding;
    if (box.label !== 2 || box.orientation === "vertical" || w < 4 * h || w < ctx.canvas.width * 0.3 ||
        x < 2 || y < 2 || x + w + 2 > ctx.canvas.width || y + h + 2 > ctx.canvas.height ||
        Math.min(...parseRgbColor(colors.primary)) < 235) return null;
    const stride = w + 4;
    const { data } = ctx.getImageData(x - 2, y - 2, stride, h + 4);
    const profile = (length, start, step, offset) => {
      const lines = [];
      for (let i = 0; i < length; i++) {
        const a = (start + i * step) * 4;
        const b = a + offset * 4;
        const shade = Math.max(data[a], data[b]);
        if (shade < 225 && Math.abs(data[a] - data[b]) < 60) lines.push([i, shade]);
      }
      return lines;
    };
    const cols = profile(w, 2, 1, (h + 3) * stride);
    if (cols.length < 3 || cols.length > w * 0.08) return null;
    const gaps = cols.filter(([p], i) => i && p - cols[i - 1][0] > h * 0.3);
    if (gaps.length < 2) return null;
    const rows = profile(h, 2 * stride, stride, w + 3);
    if (rows.length > h * 0.12) return null;
    // 留出与正文有明显间隙的行首图标，以及从框左边伸进来的头像边缘。
    let prefix = 0, first = -1, last = -1;
    for (let dx = 0; dx < Math.min(w / 4, h * 1.4); dx++) {
      let ink = 0;
      for (let dy = 0; dy < h; dy++) {
        if (data[((dy + 2) * stride + dx + 2) * 4] < 82) ink++;
      }
      if (ink >= h * 0.06) {
        if (first < 0) first = dx;
        last = dx;
      } else if (last >= 0 && dx - last >= h * 0.18) {
        if ((first === 0 && last < h * 0.25) ||
            (first < h * 0.2 && last - first >= h * 0.55 && last <= h)) {
          prefix = Math.round((last + dx) / 2);
        }
        break;
      }
    }
    return { cols, rows, prefix };
  }

  function drawBoxBackground(ctx, box, colors, readCtx = ctx) {
    const sampleCtx = readCtx || ctx;
    const [x, y, w, h] = box.bounding;
    const floatingArt = analyzeFloatingOutlineArtBox(sampleCtx, box, colors);
    if (floatingArt) {
      if (inpaintBoxBilinearEdge(ctx, x, y, w, h, sampleCtx)) {
        return floatingArt.avgPerimLum < 70 ? "floating_halo_dark" : "floating_halo";
      }
    }
    const isComplex = !!(colors?.isComplexBg || box.isExtra);
    if (isComplex) {
      const bgCol = colors?.primary || "rgb(255,255,255)";
      const [pr, pg, pb] = parseRgbColor(bgCol);
      const bgLum = rgbLuminance(pr, pg, pb);
      const bgSat = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
      // 浅色/彩色纯底横幅及 @EXTRA 徽章使用高不透明度彻底遮盖原文，避免透出日文残影
      const alpha = box.isExtra || bgLum >= 200 || bgSat >= 30 ? 0.98 : 0.94;
      const rgbaBg = `rgba(${pr},${pg},${pb},${alpha})`;
      const padX = w < 24 ? 3 : 2;
      const padY = h < 24 ? 3 : 2;
      const rx = Math.max(0, x - padX);
      const ry = Math.max(0, y - padY);
      const rw = w + padX * 2;
      const rh = h + padY * 2;
      const rad = Math.min(8, rw / 4, rh / 4);

      ctx.fillStyle = rgbaBg;
      ctx.beginPath();
      ctx.moveTo(rx + rad, ry);
      ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rad);
      ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rad);
      ctx.arcTo(rx, ry + rh, rx, ry, rad);
      ctx.arcTo(rx, ry, rx + rw, ry, rad);
      ctx.closePath();
      ctx.fill();
    } else {
      const primary = colors?.primary || "#ffffff";
      const maxProt = box.label === 2 ? 0.35 : 0.78;
      if (!eraseSolidBubbleContourAware(ctx, x, y, w, h, primary, maxProt, sampleCtx)) {
        const outPad = w < 24 || h < 24 ? 2 : 1;
        const rx = Math.max(0, x - outPad);
        const ry = Math.max(0, y - outPad);
        const rw = w + outPad * 2;
        const rh = h + outPad * 2;
        const rad = Math.min(5, rw * 0.1, rh * 0.1);

        ctx.fillStyle = primary;
        ctx.beginPath();
        ctx.moveTo(rx + rad, ry);
        ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rad);
        ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rad);
        ctx.arcTo(rx, ry + rh, rx, ry, rad);
        ctx.arcTo(rx, ry, rx + rw, ry, rad);
        ctx.closePath();
        ctx.fill();
      }
    }
    return isComplex;
  }

  /**
   * 探测浅色纯白气泡外侧安全余量（严格限制 bgLum >= 180，避免黑底气泡误扩进黑色分镜）
   */
  function probeSafeBubbleTextRect(ctx, box, colors) {
    const [x, y, w, h] = box.bounding;
    const isComplex = !!(colors?.isComplexBg || box.isExtra || box.label === 2);
    if (isComplex || !ctx || !ctx.canvas || typeof ctx.getImageData !== "function") {
      return [x, y, w, h];
    }
    const cw = ctx.canvas.width || 0;
    const ch = ctx.canvas.height || 0;
    if (cw <= 0 || ch <= 0 || w <= 0 || h <= 0) return [x, y, w, h];

    const [pr, pg, pb] = parseRgbColor(colors?.primary || "#ffffff");
    if (rgbLuminance(pr, pg, pb) < 180) {
      return [x, y, w, h];
    }

    const maxExpandX = Math.min(28, Math.round(w * 0.55));
    const margin = Math.max(4, Math.round(Math.min(w, h) * 0.06));
    const sampleY = Math.max(0, Math.round(y + h * 0.08));
    const sampleH = Math.max(4, Math.min(ch - sampleY, Math.round(h * 0.84)));

    const isColPureBg = (px) => {
      if (px < 0 || px >= cw) return false;
      try {
        const d = ctx.getImageData(px, sampleY, 1, sampleH).data;
        let ok = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (Math.abs(d[i] - pr) + Math.abs(d[i + 1] - pg) + Math.abs(d[i + 2] - pb) <= 75) {
            ok++;
          }
        }
        return ok / sampleH >= 0.94;
      } catch (_) {
        return false;
      }
    };

    let freeL = 0;
    const bx = Math.round(x);
    for (let d = 1; d <= maxExpandX + margin; d++) {
      if (isColPureBg(bx - d)) freeL = d;
      else break;
    }
    let freeR = 0;
    const rx = Math.round(x + w);
    for (let d = 0; d < maxExpandX + margin; d++) {
      if (isColPureBg(rx + d)) freeR = d + 1;
      else break;
    }

    const addL = Math.max(0, Math.min(maxExpandX, freeL - margin));
    const addR = Math.max(0, Math.min(maxExpandX, freeR - margin));
    let outX = x - addL;
    let outY = y;
    let outW = w + addL + addR;
    let outH = h;

    // 针对黑底/粗边椭圆气泡：依据轮廓保护掩码探测安全内切矩形，防止四角文字贴边或溢出弧形黑框
    if (w >= 44 && h >= 54) {
      const m = computeBubbleProtectedMask(ctx, x, y, w, h, colors?.primary || "#ffffff");
      if (m) {
        const { rx: mRx, ry: mRy, rw: mRw, ix1, iy1, ix2, iy2, protectedMask } = m;
        const innerW = ix2 - ix1;
        const innerH = iy2 - iy1;
        if (innerW >= 32 && innerH >= 40) {
          let protCount = 0;
          for (let py = iy1; py < iy2; py++) {
            const rowOff = py * mRw;
            for (let px = ix1; px < ix2; px++) {
              if (protectedMask[rowOff + px]) protCount++;
            }
          }
          const protRatio = protCount / (innerW * innerH);
          // 仅当框内四角确实存在外轮廓/黑底（占比 5% ~ 55%）时收缩至安全内切区
          if (protRatio >= 0.05 && protRatio <= 0.55) {
            const yStart = iy1 + Math.floor(innerH * 0.14);
            const yEnd = iy2 - Math.floor(innerH * 0.14);
            const lefts = [];
            const rights = [];
            for (let py = yStart; py < yEnd; py++) {
              const rowOff = py * mRw;
              let l = -1, r = -1;
              for (let px = ix1; px < ix2; px++) {
                if (!protectedMask[rowOff + px]) {
                  l = px;
                  break;
                }
              }
              for (let px = ix2 - 1; px >= ix1; px--) {
                if (!protectedMask[rowOff + px]) {
                  r = px;
                  break;
                }
              }
              if (l >= 0 && r > l + 12) {
                lefts.push(l);
                rights.push(r);
              }
            }
            if (lefts.length >= 8) {
              lefts.sort((a, b) => a - b);
              rights.sort((a, b) => a - b);
              const safeL = lefts[Math.min(lefts.length - 1, Math.floor(lefts.length * 0.88))];
              const safeR = rights[Math.max(0, Math.floor(rights.length * 0.12))];
              const pad = Math.max(3, Math.round(Math.min(w, h) * 0.025));
              const insetX1 = mRx + safeL + pad;
              const insetX2 = mRx + safeR - pad;
              const insetW = insetX2 - insetX1;
              if (insetW >= w * 0.58 && insetW < outW) {
                outX = insetX1;
                outW = insetW;
              }
            }

            const xStart = ix1 + Math.floor(innerW * 0.2);
            const xEnd = ix2 - Math.floor(innerW * 0.2);
            const tops = [];
            const bottoms = [];
            for (let px = xStart; px < xEnd; px++) {
              let t = -1, b = -1;
              for (let py = iy1; py < iy2; py++) {
                if (!protectedMask[py * mRw + px]) {
                  t = py;
                  break;
                }
              }
              for (let py = iy2 - 1; py >= iy1; py--) {
                if (!protectedMask[py * mRw + px]) {
                  b = py;
                  break;
                }
              }
              if (t >= 0 && b > t + 14) {
                tops.push(t);
                bottoms.push(b);
              }
            }
            if (tops.length >= 6) {
              tops.sort((a, b) => a - b);
              bottoms.sort((a, b) => a - b);
              const safeT = tops[Math.min(tops.length - 1, Math.floor(tops.length * 0.88))];
              const safeB = bottoms[Math.max(0, Math.floor(bottoms.length * 0.12))];
              const padY = Math.max(3, Math.round(Math.min(w, h) * 0.025));
              const insetY1 = mRy + safeT + padY;
              const insetY2 = mRy + safeB - padY;
              const insetH = insetY2 - insetY1;
              if (insetH >= h * 0.62 && insetH < outH) {
                outY = insetY1;
                outH = insetH;
              }
            }
          }
        }
      }
    }

    return [outX, outY, outW, outH];
  }

  function breakTextIntoVerticalColumns(text, maxRows, sz = 16, ctx = null, fontFamily = FONT_PRESETS.default) {
    const norm = (text || "")
      .replace(/\.{3,}/g, "…")
      .replace(/[⸺⸻]/g, "——")
      .replace(/[—―─━–‒−－]{2,}/g, "——")
      .replace(/--+(?![A-Za-z0-9])/g, "——")
      .replace(/[—―─━]/g, "—")
      .replace(/([，。；：])\1+/g, "$1")
      .replace(/([！？!?])\1{2,}/g, "$1$1")
      .trim();

    const rawChars = Array.from(norm)
      .map((ch) => VERTICAL_BRACKET_MAP[ch] || ch)
      .filter((ch) => ch !== "\r" && ch !== "\n");

    const tokens = [];
    for (let i = 0; i < rawChars.length; i++) {
      const c1 = rawChars[i];
      if (c1 === " ") continue;

      if (/[A-Za-z]/.test(c1)) {
        let word = c1;
        while (i + 1 < rawChars.length && /[A-Za-z0-9'_-]/.test(rawChars[i + 1])) {
          i++;
          word += rawChars[i];
        }
        tokens.push(word);
        continue;
      }

      if (/\d/.test(c1)) {
        let num = c1;
        while (i + 1 < rawChars.length && /\d/.test(rawChars[i + 1])) {
          i++;
          num += rawChars[i];
        }
        if (i + 1 < rawChars.length && /[%+]/.test(rawChars[i + 1])) {
          i++;
          num += rawChars[i];
        }
        tokens.push(num);
        continue;
      }

      const c2 = rawChars[i + 1] || "";
      if (/[!?！？]/.test(c1) && /[!?！？]/.test(c2)) {
        tokens.push(c1 + c2);
        i++;
        continue;
      }

      tokens.push(c1);
    }

    // 分离禁止：连用破折号「——」与连用省略号「……」不可被拆分到两列首尾
    const isPairedPunct = (a, b) =>
      Boolean(a && b) &&
      ((DASH_RE.test(a) && DASH_RE.test(b)) || (ELLIPSIS_RE.test(a) && ELLIPSIS_RE.test(b)));

    const cols = [];
    let cur = [];
    let curUnits = 0;

    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i];
      const rem = tokens.length - 1 - i;
      const units = getVerticalTokenUnits(tk, sz, ctx, fontFamily);

      if (cur.length === 0 && cols.length > 0 && KINSOKU_START_RE.test(tk)) {
        const prev = cols[cols.length - 1];
        if (HANGING_PUNCT_RE.test(tk)) {
          prev.push(tk);
          continue;
        }
        const nextTk = tokens[i + 1] || "";
        const isPairStart = isPairedPunct(tk, nextTk);
        if (
          prev.length >= 2 &&
          !KINSOKU_START_RE.test(prev[prev.length - 1]) &&
          !(isPairStart && maxRows <= 2)
        ) {
          const moved = prev.pop();
          const movedUnits = getVerticalTokenUnits(moved, sz, ctx, fontFamily);
          cur.push(moved, tk);
          curUnits = movedUnits + units;
          if (curUnits >= maxRows && !isPairStart) {
            cols.push(cur);
            cur = [];
            curUnits = 0;
          }
          continue;
        }
      }

      if (cur.length > 0 && curUnits + units > maxRows) {
        // 避免把「——」或「……」拆在上一列末尾与下一列开头
        if (isPairedPunct(cur[cur.length - 1], tk)) {
          if (cur.length >= 2) {
            const firstHalf = cur.pop();
            const firstUnits = getVerticalTokenUnits(firstHalf, sz, ctx, fontFamily);
            cols.push(cur);
            cur = [firstHalf, tk];
            curUnits = firstUnits + units;
            if (curUnits >= maxRows) {
              cols.push(cur);
              cur = [];
              curUnits = 0;
            }
            continue;
          }
          cur.push(tk);
          cols.push(cur);
          cur = [];
          curUnits = 0;
          continue;
        }
        if (KINSOKU_START_RE.test(tk)) {
          if (HANGING_PUNCT_RE.test(tk)) {
            cur.push(tk);
            cols.push(cur);
            cur = [];
            curUnits = 0;
            continue;
          }
          if (cur.length >= 2 && !KINSOKU_START_RE.test(cur[cur.length - 1])) {
            const moved = cur.pop();
            const movedUnits = getVerticalTokenUnits(moved, sz, ctx, fontFamily);
            cols.push(cur);
            cur = [moved, tk];
            curUnits = movedUnits + units;
            if (curUnits >= maxRows && !isPairedPunct(tk, tokens[i + 1] || "")) {
              cols.push(cur);
              cur = [];
              curUnits = 0;
            }
            continue;
          }
        }
        cols.push(cur);
        cur = [tk];
        curUnits = units;
        if (curUnits >= maxRows && !isPairedPunct(tk, tokens[i + 1] || "")) {
          cols.push(cur);
          cur = [];
          curUnits = 0;
        }
        continue;
      }

      cur.push(tk);
      curUnits += units;

      if (SENTENCE_END_RE.test(tk) && curUnits >= Math.ceil(maxRows * 0.62) && rem >= 2) {
        cols.push(cur);
        cur = [];
        curUnits = 0;
      } else if (curUnits >= maxRows) {
        if (i + 1 < tokens.length && isPairedPunct(tk, tokens[i + 1])) {
          if (cur.length >= 2) {
            cur.pop();
            cols.push(cur);
            cur = [tk];
            curUnits = units;
          }
          continue;
        }
        if (i + 1 < tokens.length && HANGING_PUNCT_RE.test(tokens[i + 1])) {
          cur.push(tokens[++i]);
        }
        cols.push(cur);
        cur = [];
        curUnits = 0;
      }
    }
    if (cur.length) cols.push(cur);

    if (cols.length >= 2) {
      const last = cols[cols.length - 1];
      const prev = cols[cols.length - 2];
      const lastAllPunct = last.length > 0 && last.every((x) => KINSOKU_START_RE.test(x));
      if (lastAllPunct) {
        if (last.length === 1 || prev.length <= 2) {
          prev.push(...last);
          cols.pop();
        } else if (prev.length >= 2 && !KINSOKU_START_RE.test(prev[prev.length - 1])) {
          last.unshift(prev.pop());
        }
      } else if (last.length === 1 && prev.length >= 4 && !isSidewaysVerticalToken(last[0])) {
        const lastNonPunct = !KINSOKU_START_RE.test(prev[prev.length - 1]);
        if (lastNonPunct) {
          last.unshift(prev.pop());
        }
      } else if (
        cols.length === 2 &&
        prev.length >= 3 &&
        last.length === 1 &&
        !isSidewaysVerticalToken(last[0]) &&
        !KINSOKU_START_RE.test(prev[prev.length - 1])
      ) {
        last.unshift(prev.pop());
      }
    }

    return cols.length ? cols : [[""]];
  }

  function calcVerticalColumnUnits(col, sz, ctx, fontFamily = FONT_PRESETS.default) {
    let total = 0;
    for (let i = 0; i < col.length; i++) {
      const tk = col[i];
      if (i === col.length - 1 && col.length > 1 && HANGING_PUNCT_RE.test(tk)) {
        total += 0.45;
      } else {
        total += getVerticalTokenUnits(tk, sz, ctx, fontFamily);
      }
    }
    return Math.max(1, total);
  }

  function measureVerticalFit(
    ctx,
    text,
    bw,
    bh,
    maxSzCap = MAX_FONT_SIZE,
    fontFamily = FONT_PRESETS.default
  ) {
    const padH = bw < 72 ? 1 : H_PADDING;
    const padV = bh < 72 ? 1 : V_PADDING;
    const availW = Math.max(10, bw - padH * 2);
    const availH = Math.max(14, bh - padV * 2);

    const upper = Math.min(maxSzCap, MAX_FONT_SIZE, availW, availH);
    const colFactor = bw < 56 ? 1.04 : bw < 72 ? 1.08 : 1.14;
    const startSz = Math.min(HARD_MIN_FONT_SIZE, Math.max(7, Math.floor(availW * 0.85)));

    let bestSz = startSz;
    let bestCols = breakTextIntoVerticalColumns(
      text,
      Math.max(1, Math.floor(availH / (bestSz * 1.05))),
      bestSz,
      ctx,
      fontFamily
    );
    let foundFit = false;

    let singleColBestSz = 0;
    let singleColBestCols = null;

    for (let sz = HARD_MIN_FONT_SIZE; sz <= upper; sz += sz < MIN_FONT_SIZE ? 1 : FONT_STEP) {
      const charStep = sz * (sz < MIN_FONT_SIZE ? 1.03 : 1.06);
      const colStep = sz * colFactor;
      const maxRows = Math.max(1, Math.floor(availH / charStep));
      const cols = breakTextIntoVerticalColumns(text, maxRows, sz, ctx, fontFamily);
      const totalW = cols.length * colStep;
      const maxH = Math.max(
        ...cols.map((col) => calcVerticalColumnUnits(col, sz, ctx, fontFamily) * charStep)
      );

      if (totalW <= availW * 1.04 && maxH <= availH + sz * 0.2) {
        bestSz = sz;
        bestCols = cols;
        foundFit = true;
        if (cols.length === 1) {
          singleColBestSz = sz;
          singleColBestCols = cols;
        }
      } else if (foundFit && totalW > availW * 1.45) {
        break;
      }
    }

    // 窄高框或圆框内的短句/叹词（如「嘛……」「……！？」「师徒啊……」）：若单列字号足够清晰，优先单列居中避免生硬拆成 2 短列
    if (singleColBestCols && bestCols.length === 2) {
      const singleLen = singleColBestCols[0].length;
      const preferTallShort =
        bh >= bw * 1.1 &&
        singleLen <= 6 &&
        singleColBestSz >= Math.max(MIN_FONT_SIZE, Math.round(bestSz * 0.76));
      const preferUltraShort =
        bh >= bw * 0.85 &&
        singleLen <= 4 &&
        singleColBestSz >= Math.max(MIN_FONT_SIZE, Math.round(bestSz * 0.65));
      if (preferTallShort || preferUltraShort) {
        bestSz = singleColBestSz;
        bestCols = singleColBestCols;
      }
    }

    return { bestSz, bestCols, colFactor };
  }

  function renderVerticalText(ctx, text, box, colors, opts = null) {
    const [bx, by, bw, bh] = (opts && opts.textRect) || box.bounding;
    const maxSzCap = (opts && opts.maxFontSize) || MAX_FONT_SIZE;
    const fontFamily = (opts && opts.fontFamily) || FONT_PRESETS.default;
    const { bestSz, bestCols, colFactor } =
      opts && opts.precomputedFit
        ? opts.precomputedFit
        : measureVerticalFit(ctx, text, bw, bh, maxSzCap, fontFamily);

    const charStep = bestSz * (bestSz < MIN_FONT_SIZE ? 1.03 : 1.06);
    const colStep = bestSz * colFactor;
    const totalW = bestCols.length * colStep;
    const maxUnits = Math.max(
      ...bestCols.map((col) => calcVerticalColumnUnits(col, bestSz, ctx, fontFamily)),
      1
    );
    const blockH = maxUnits * charStep;
    const startRightX = bx + (bw + totalW) / 2 - colStep / 2;
    const topY = by + (bh - blockH) / 2 + charStep / 2;

    ctx.save();
    const isComplex =
      opts && opts.skipBgErase
        ? (opts.bgStyle !== undefined ? opts.bgStyle : false)
        : drawBoxBackground(ctx, box, colors, opts && opts.readCtx ? opts.readCtx : ctx);
    ctx.font = `${DEFAULT_FONT_WEIGHT} ${bestSz}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const isHaloLight = isComplex === "floating_halo";
    const isHaloDark = isComplex === "floating_halo_dark";
    const isHalo = isHaloLight || isHaloDark;
    const fgCol = isHaloDark
      ? "#ffffff"
      : isHaloLight
        ? "rgb(18,18,18)"
        : (colors?.secondary || "#000000");
    const bgStroke = isHaloDark
      ? "rgb(18,18,18)"
      : isHaloLight
        ? "#ffffff"
        : (colors?.primary || "#ffffff");
    const haloScale = isHalo ? 0.26 : 0.12;

    bestCols.forEach((col, colIdx) => {
      const cx = startRightX - colIdx * colStep;
      let rowCursor = 0;

      col.forEach((ch, rowIdx) => {
        const span = getVerticalTokenUnits(ch, bestSz, ctx, fontFamily);
        const cy = topY + rowCursor * charStep;
        ctx.save();

        if (DASH_RE.test(ch)) {
          const prevDash = rowIdx > 0 && DASH_RE.test(col[rowIdx - 1]);
          if (!prevDash) {
            let runLen = 1;
            while (rowIdx + runLen < col.length && DASH_RE.test(col[rowIdx + runLen])) {
              runLen++;
            }
            const yTop = cy - charStep * 0.44;
            const yBot = cy + (runLen - 1) * charStep + charStep * 0.44;
            ctx.beginPath();
            ctx.moveTo(cx, yTop);
            ctx.lineTo(cx, yBot);
            if (isComplex) {
              ctx.lineCap = "round";
              ctx.lineWidth = Math.max(3.5, bestSz * (isHalo ? 0.28 : 0.2));
              ctx.strokeStyle = bgStroke;
              ctx.stroke();
            }
            ctx.lineCap = "butt";
            ctx.lineWidth = Math.max(1.6, bestSz * 0.09);
            ctx.strokeStyle = fgCol;
            ctx.stroke();
          }
        } else if (ELLIPSIS_RE.test(ch)) {
          const rDot = Math.max(1.3, bestSz * 0.065);
          for (const dOff of [-charStep * 0.28, 0, charStep * 0.28]) {
            ctx.beginPath();
            ctx.arc(cx, cy + dOff, rDot, 0, Math.PI * 2);
            if (isComplex) {
              ctx.lineWidth = Math.max(2, bestSz * (isHalo ? 0.18 : 0.1));
              ctx.strokeStyle = bgStroke;
              ctx.stroke();
            }
            ctx.fillStyle = fgCol;
            ctx.fill();
          }
        } else if (ROTATE_90_RE.test(ch)) {
          ctx.translate(cx, cy);
          ctx.rotate(Math.PI / 2);
          if (isComplex) {
            ctx.lineJoin = "round";
            ctx.lineWidth = Math.max(2.5, bestSz * haloScale);
            ctx.strokeStyle = bgStroke;
            ctx.strokeText(ch, 0, 0);
          }
          ctx.fillStyle = fgCol;
          ctx.fillText(ch, 0, 0);
        } else if (isSidewaysVerticalToken(ch)) {
          const midY = topY + (rowCursor + (span - 1) / 2) * charStep;
          const sideSz = Math.max(10, Math.round(bestSz * 0.88));
          ctx.font = `${DEFAULT_FONT_WEIGHT} ${sideSz}px ${fontFamily}`;
          ctx.translate(cx, midY);
          ctx.rotate(Math.PI / 2);
          if (isComplex) {
            ctx.lineJoin = "round";
            ctx.lineWidth = Math.max(2.5, sideSz * haloScale);
            ctx.strokeStyle = bgStroke;
            ctx.strokeText(ch, 0, 0);
          }
          ctx.fillStyle = fgCol;
          ctx.fillText(ch, 0, 0);
        } else if (isTateChuYokoToken(ch)) {
          const scale = ch.length >= 3 ? 0.62 : 0.78;
          ctx.font = `600 ${Math.max(10, Math.round(bestSz * scale))}px ${fontFamily}`;
          if (isComplex) {
            ctx.lineJoin = "round";
            ctx.lineWidth = Math.max(2.5, bestSz * haloScale);
            ctx.strokeStyle = bgStroke;
            ctx.strokeText(ch, cx, cy);
          }
          ctx.fillStyle = fgCol;
          ctx.fillText(ch, cx, cy);
        } else {
          const dx = HANGING_PUNCT_RE.test(ch) ? cx + bestSz * 0.24 : cx;
          const dy = HANGING_PUNCT_RE.test(ch) ? cy - bestSz * 0.18 : cy;
          if (isComplex) {
            ctx.lineJoin = "round";
            ctx.lineWidth = Math.max(2.5, bestSz * haloScale);
            ctx.strokeStyle = bgStroke;
            ctx.strokeText(ch, dx, dy);
          }
          ctx.fillStyle = fgCol;
          ctx.fillText(ch, dx, dy);
        }

        ctx.restore();
        rowCursor += span;
      });
    });

    ctx.restore();
  }

  function breakTextIntoHorizontalLines(ctx, text, maxWidth) {
    const rawStr = String(text || "");
    if (rawStr.includes("\n")) {
      const out = [];
      for (const part of rawStr.split(/\r?\n/)) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        out.push(...breakTextIntoHorizontalLines(ctx, trimmed, maxWidth));
      }
      return out.length ? out : [rawStr.trim()];
    }
    const clean = rawStr
      .replace(/([，。；：])\1+/g, "$1")
      .replace(/([！？!?])\1{2,}/g, "$1$1")
      .trim();
    const tokens = tokenizeHorizontal(clean);
    let lines = [];
    let cur = "";
    let prevTk = "";

    tokens.forEach((tk) => {
      const needSpace = cur !== "" && !isCJK(prevTk) && !isCJK(tk);
      const nextStr = cur + (needSpace ? " " : "") + tk;
      prevTk = tk;
      if (ctx.measureText(nextStr).width > maxWidth && cur !== "") {
        lines.push(cur);
        cur = tk;
      } else {
        cur = nextStr;
      }
    });
    if (cur) lines.push(cur);

    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < lines.length - 1; i++) {
        while (lines[i + 1] && KINSOKU_START_RE.test(lines[i + 1])) {
          const punct = lines[i + 1][0];
          const prevLine = lines[i];
          const restNext = lines[i + 1].slice(1);
          const merged = prevLine + punct;
          if (ctx.measureText(merged).width <= maxWidth * 1.18 || prevLine.length <= 1) {
            lines[i] = merged;
            lines[i + 1] = restNext;
          } else {
            const lastChar = prevLine.slice(-1);
            lines[i] = prevLine.slice(0, -1);
            lines[i + 1] = lastChar + lines[i + 1];
            break;
          }
        }
      }
      lines = lines.filter((l) => l.length > 0);
    }

    return lines.length ? lines : [""];
  }

  function calculateInitialFontSize(text, bw, bh, maxSzCap = MAX_FONT_SIZE) {
    const area = bw * bh;
    const len = Math.max((text || "").length, 1);
    const sz = Math.sqrt(area / len) * 0.68;
    return Math.max(MIN_FONT_SIZE, Math.min(sz, maxSzCap, MAX_FONT_SIZE, bh / 2));
  }

  function measureHorizontalFit(
    ctx,
    text,
    bw,
    bh,
    maxSzCap = MAX_FONT_SIZE,
    fontFamily = FONT_PRESETS.default,
    lineHeightRatio = 1.22
  ) {
    const padH = Math.min(H_PADDING * 2, Math.max(2, Math.floor(bw * 0.08)));
    const padV = Math.min(V_PADDING * 2, Math.max(2, Math.floor(bh * 0.06)));
    const maxW = Math.max(12, bw - padH);
    const upperCap = Math.min(maxSzCap, MAX_FONT_SIZE);

    let sz = calculateInitialFontSize(text, bw, bh, upperCap);
    let bestSz = sz;
    ctx.font = `${DEFAULT_FONT_WEIGHT} ${sz}px ${fontFamily}`;
    let bestLines = breakTextIntoHorizontalLines(ctx, text, maxW);
    let foundFit = false;

    while (sz <= upperCap) {
      ctx.font = `${DEFAULT_FONT_WEIGHT} ${sz}px ${fontFamily}`;
      const lineH = sz * lineHeightRatio;
      const lines = breakTextIntoHorizontalLines(ctx, text, maxW);
      const m = ctx.measureText("M");
      const asc = m.actualBoundingBoxAscent || lineH * 0.75;
      const desc = m.actualBoundingBoxDescent || lineH * 0.2;
      const totalH = lines.length * lineH;
      const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
      if (totalH + padV > bh || maxLineW > maxW * 1.05 || asc + desc > bh) break;
      bestSz = sz;
      bestLines = lines;
      foundFit = true;
      if (sz >= upperCap) break;
      sz = Math.min(upperCap, sz + FONT_STEP);
    }

    ctx.font = `${DEFAULT_FONT_WEIGHT} ${bestSz}px ${fontFamily}`;
    const curTotalH = bestLines.length * bestSz * lineHeightRatio;
    const curMaxLineW = Math.max(...bestLines.map((l) => ctx.measureText(l).width), 0);
    if (!foundFit || bestLines.length === 0 || curTotalH > bh - padV || curMaxLineW > maxW * 1.05) {
      let downSz = Math.min(bestSz, upperCap);
      let shrunkFit = false;
      while (downSz >= HARD_MIN_FONT_SIZE) {
        ctx.font = `${DEFAULT_FONT_WEIGHT} ${downSz}px ${fontFamily}`;
        const lineH = downSz * Math.max(1.2, lineHeightRatio - 0.02);
        const lines = breakTextIntoHorizontalLines(ctx, text, maxW);
        const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 0);
        if (lines.length * lineH <= bh - padV && maxLineW <= maxW * 1.05) {
          bestSz = downSz;
          bestLines = lines;
          shrunkFit = true;
          break;
        }
        if (downSz <= HARD_MIN_FONT_SIZE) break;
        downSz = Math.max(
          HARD_MIN_FONT_SIZE,
          downSz - (downSz <= MIN_FONT_SIZE ? 1 : FONT_STEP)
        );
      }
      if (!shrunkFit) {
        bestSz = HARD_MIN_FONT_SIZE;
        ctx.font = `${DEFAULT_FONT_WEIGHT} ${bestSz}px ${fontFamily}`;
        bestLines = breakTextIntoHorizontalLines(ctx, text, maxW);
      }
    }

    return { bestSz: Math.min(bestSz, upperCap), bestLines };
  }

  function renderHorizontalText(ctx, text, box, colors, align = "center", isRtl = false, opts = null) {
    const [bx, by, bw, bh] = (opts && opts.textRect) || box.bounding;
    const maxSzCap = (opts && opts.maxFontSize) || MAX_FONT_SIZE;
    const fontFamily = (opts && opts.fontFamily) || FONT_PRESETS.default;
    const lineHeightRatio = (opts && opts.lineHeightRatio) || 1.22;
    const { bestSz, bestLines } = measureHorizontalFit(
      ctx,
      text,
      bw,
      bh,
      maxSzCap,
      fontFamily,
      lineHeightRatio
    );

    const lineH = bestSz * lineHeightRatio;
    ctx.save();
    const isComplex =
      opts && opts.skipBgErase
        ? (opts.bgStyle !== undefined ? opts.bgStyle : false)
        : drawBoxBackground(ctx, box, colors, opts && opts.readCtx ? opts.readCtx : ctx);
    ctx.font = `${DEFAULT_FONT_WEIGHT} ${bestSz}px ${fontFamily}`;
    const m = ctx.measureText("M");
    const asc = m.actualBoundingBoxAscent || lineH * 0.75;
    const desc = m.actualBoundingBoxDescent || lineH * 0.2;
    const lead = (lineH - (asc + desc)) / 2;
    const totalH = bestLines.length * lineH;
    const vAlign = (opts && opts.valign) || "middle";
    const startY =
      vAlign === "top"
        ? by + V_PADDING + lead + asc
        : by + (bh - totalH) / 2 + lead + asc;

    if (isRtl) align = "right";
    ctx.direction = isRtl ? "rtl" : "ltr";
    const isHaloLight = isComplex === "floating_halo";
    const isHaloDark = isComplex === "floating_halo_dark";
    const isHalo = isHaloLight || isHaloDark;
    const fgCol = isHaloDark
      ? "#ffffff"
      : isHaloLight
        ? "rgb(18,18,18)"
        : (colors?.secondary || "#000000");
    const bgStroke = isHaloDark
      ? "rgb(18,18,18)"
      : isHaloLight
        ? "#ffffff"
        : (colors?.primary || "#ffffff");
    const haloScale = isHalo ? 0.26 : 0.12;

    bestLines.forEach((line, idx) => {
      let xPos = bx + bw / 2;
      let textAlign = "center";
      if (align === "left") {
        xPos = bx + H_PADDING;
        textAlign = "left";
      } else if (align === "right") {
        xPos = bx + bw - H_PADDING;
        textAlign = "right";
      }
      ctx.textAlign = textAlign;
      const yPos = startY + idx * lineH;
      if (isComplex) {
        ctx.lineJoin = "round";
        ctx.lineWidth = Math.max(2.5, lineH * haloScale);
        ctx.strokeStyle = bgStroke;
        ctx.strokeText(line, Math.max(4, xPos), yPos);
      }
      ctx.fillStyle = fgCol;
      ctx.fillText(line, Math.max(4, xPos), yPos);
    });

    ctx.restore();
  }

  function isHorizontalOnlyScript(str) {
    if (!str) return false;
    const s = String(str).replace(/[\s\d\p{P}\p{S}]/gu, "");
    if (!s) return false;
    const kanaCount = (s.match(/[\u3040-\u30FF]/g) || []).length;
    if (kanaCount > 0) return false;
    const latinCount = (s.match(/\p{Script=Latin}/gu) || []).length;
    const hangulCount = (s.match(/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/g) || []).length;
    const cyrillicCount = (s.match(/\p{Script=Cyrillic}/gu) || []).length;
    return (latinCount + hangulCount + cyrillicCount) / s.length >= 0.45;
  }

  /**
   * 基于原图像素行列投影检测文字真实排版方向（在擦除原文前调用）。
   * - 横排多行正文/短信（如手机邮件）：行间存在连续水平留白通道，列间几乎无贯通竖白通道 -> "horizontal"
   * - 竖排多列对白（如日漫正圆气泡）：列间存在连续竖直留白通道，行间几乎无贯通横白通道 -> "vertical"
   * 仅在统计信号显著时返回方向，否则返回 "" 交由模型标注或宽高比策略处理。
   */
  function detectInkOrientation(ctx, box, colors) {
    try {
      if (!ctx || !ctx.canvas || typeof ctx.getImageData !== "function" || !box || !Array.isArray(box.bounding)) {
        return "";
      }
      const cw = ctx.canvas.width || 0;
      const ch = ctx.canvas.height || 0;
      const [bx, by, bw, bh] = box.bounding;
      if (bw < 36 || bh < 36) return "";

      const padX = Math.max(2, Math.min(12, Math.floor(bw * 0.08)));
      const padY = Math.max(2, Math.min(12, Math.floor(bh * 0.08)));
      const rx = Math.max(0, Math.round(bx + padX));
      const ry = Math.max(0, Math.round(by + padY));
      const rw = Math.min(cw - rx, Math.round(bw - padX * 2));
      const rh = Math.min(ch - ry, Math.round(bh - padY * 2));
      if (rw < 24 || rh < 24) return "";

      const data = ctx.getImageData(rx, ry, rw, rh).data;
      // Estimate background luminance from perimeter or sampled primary color
      let bgLuma = 240;
      if (colors && typeof colors.primary === "string") {
        const [pr, pg, pb] = parseRgbColor(colors.primary);
        bgLuma = rgbLuminance(pr, pg, pb);
      }

      const rowInk = new Float32Array(rh);
      const colInk = new Float32Array(rw);
      let ix0 = rw, ix1 = -1, iy0 = rh, iy1 = -1;
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) {
          const o = (y * rw + x) * 4;
          const lum = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
          if (Math.abs(lum - bgLuma) >= 44) {
            rowInk[y]++;
            colInk[x]++;
            if (x < ix0) ix0 = x;
            if (x > ix1) ix1 = x;
            if (y < iy0) iy0 = y;
            if (y > iy1) iy1 = y;
          }
        }
      }
      const inkW = ix1 - ix0 + 1;
      const inkH = iy1 - iy0 + 1;
      if (inkW < 20 || inkH < 20) return "";

      // Measure contiguous ink bands and white valleys inside the tight ink bbox
      const analyzeAxis = (arr, start, end, crossSpan) => {
        const thr = Math.max(1, crossSpan * 0.025);
        let bands = 0;
        let valleys = 0;
        let valleyLen = 0;
        let inBand = false;
        let bandRun = 0;
        let gapRun = 0;
        for (let i = start; i <= end; i++) {
          const hasInk = arr[i] > thr;
          if (hasInk) {
            if (!inBand) {
              if (bands > 0 && gapRun >= 2) {
                valleys++;
                valleyLen += gapRun;
              }
              inBand = true;
              bandRun = 1;
              gapRun = 0;
            } else {
              bandRun++;
            }
          } else {
            if (inBand) {
              if (bandRun >= 4) bands++;
              inBand = false;
              gapRun = 1;
              bandRun = 0;
            } else {
              gapRun++;
            }
          }
        }
        if (inBand && bandRun >= 4) bands++;
        return { bands, valleys, valleyRatio: valleyLen / Math.max(1, end - start + 1) };
      };

      const hAxis = analyzeAxis(rowInk, iy0, iy1, inkW);
      const vAxis = analyzeAxis(colInk, ix0, ix1, inkH);

      if (hAxis.bands >= 3 && vAxis.bands <= 1) return "horizontal";
      if (vAxis.bands >= 2 && hAxis.bands <= 1) return "vertical";
      if (hAxis.bands >= 2 && hAxis.bands >= vAxis.bands * 2 && hAxis.valleyRatio > vAxis.valleyRatio * 1.5) {
        return "horizontal";
      }
      if (vAxis.bands >= 2 && vAxis.bands >= hAxis.bands * 2 && vAxis.valleyRatio > hAxis.valleyRatio * 1.5) {
        return "vertical";
      }
      return "";
    } catch (_) {
      return "";
    }
  }

  /**
   * 清洗普通对白/旁白中误输出的分隔斜杠或 <br>，保留数字/日期/URL 中的合法斜杠（如 24/7、1/2）。
   */
  function sanitizeNormalDialogueText(text) {
    let s = String(text || "").trim();
    if (!s) return s;
    s = s.replace(/\s*<br\s*\/?>\s*/gi, (m, offset, str) => {
      const prev = str[offset - 1] || "";
      const next = str[offset + m.length] || "";
      const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af，。！？；：、…」』）】]/;
      return cjk.test(prev) || cjk.test(next) ? "" : " ";
    });
    // Strip accidental decorative " / " between CJK dialogue clauses (e.g. "本来 / 就是这么计划的呢")
    s = s.replace(
      /([\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af，。！？；：、…」』）】])\s*[/／]\s*([\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af「『（【])/g,
      "$1$2"
    );
    return s.trim();
  }

  function isMultiLineChatOrList(text, orig = "") {
    const t = String(text || "").trim();
    const o = String(orig || "").trim();
    if (!t) return false;
    // Explicit <br> list delimiter from upgraded VLM prompt
    if (/<br\s*\/?>/i.test(t) && t.split(/<br\s*\/?>/i).filter((s) => s.trim()).length >= 2) {
      return true;
    }
    const nlLines = t.split(/\r?\n/).filter((s) => s.trim());
    if (nlLines.length >= 3) return true;
    // Explicit bullet / numbered list markers (require actual list/bullet markers, never plain spaces)
    const bulletHits = (t.match(/(?:^|\s)[•●▪▫◆◇★☆‣⁃]\s*\S/g) || []).length;
    if (bulletHits >= 2) return true;
    if (nlLines.length >= 2) {
      const listLineHits = nlLines.filter((l) =>
        /^(?:[-*•●▪▫◆◇★☆・‣⁃]\s*\S|\d+[.、)）]\s*\S)/.test(l.trim())
      ).length;
      if (listLineHits >= 2) return true;
    }
    const colonCount = (t.match(/[:：]/g) || []).length + (o.match(/[:：]/g) || []).length;
    if (colonCount >= 4 && (t.includes("\n") || o.includes("\n") || /<br\s*\/?>/i.test(t))) return true;
    // Detect livestream chat / danmaku streams (e.g., repeated "www" / "草")
    const laughMatches = ((t + " " + o).match(/(?:w{2,}|ｗ{2,}|草{2,}|哈哈{2,})/gi) || []).length;
    if (laughMatches >= 3 && (t.length >= 16 || o.length >= 16)) return true;
    return false;
  }

  function formatChatListToLines(text) {
    const raw = String(text || "").trim();
    if (!raw) return raw;
    if (/<br\s*\/?>/i.test(raw)) {
      return raw
        .split(/\s*<br\s*\/?>\s*/i)
        .map((s) => s.trim())
        .filter(Boolean)
        .join("\n");
    }
    if (raw.split(/\r?\n/).filter((s) => s.trim()).length >= 3) {
      return raw;
    }
    // Space-joined chat stream: attach "www" laughs to preceding comment or keep standalone laughs on their own line, then split on spaces
    const normalized = raw
      .replace(/([^\s])\s+(w{2,}|ｗ{2,})(?=\s|$)/gi, "$1$2\n")
      .replace(/(w{2,}|ｗ{2,})\s+/gi, "$1\n")
      .replace(/([！？!?\u2014]{1,2})\s+/g, "$1\n");
    const rawLines = normalized
      .split(/\r?\n/)
      .flatMap((seg) => seg.split(/\s+/))
      .map((s) => s.trim())
      .filter(Boolean);
    const merged = [];
    for (const part of rawLines) {
      if (merged.length && /^[！!？?。，,、~～—\-]+$/.test(part)) {
        merged[merged.length - 1] += part;
      } else if (merged.length && /^(?:w{2,}|ｗ{2,})$/i.test(part) && part.length <= 4 && !/(?:w{2,}|ｗ{2,})$/i.test(merged[merged.length - 1])) {
        merged[merged.length - 1] += part;
      } else {
        merged.push(part);
      }
    }
    return merged.join("\n");
  }

  function decideBoxVertical(box, text, dir = "vertical", pageVerticalConsensus = false) {
    const [, , bw, bh] = box.bounding;
    const orig = box.originalText || "";
    if (dir === "horizontal") return false;
    if (isHorizontalOnlyScript(orig) || isHorizontalOnlyScript(text)) return false;

    // Priority 1: explicit VLM orientation tag ([H] / [V]) observed directly on zoomed crop
    if (box.orientation === "horizontal") return false;
    if (box.orientation === "vertical") return true;

    if (isMultiLineChatOrList(text, orig)) return false;

    // Priority 2: pixel-level ink projection orientation on original image
    if (box._pixelOrientation === "horizontal") return false;
    if (box._pixelOrientation === "vertical") return true;

    // Priority 3: geometric aspect-ratio heuristic
    if (dir === "vertical") {
      const ratioThreshold =
        pageVerticalConsensus && !box.isExtra && hasJapaneseKana(orig) ? 0.78 : 0.95;
      return bh >= bw * ratioThreshold;
    }
    if (dir === "auto") {
      return bh >= bw * (pageVerticalConsensus && hasJapaneseKana(orig) ? 0.82 : pageVerticalConsensus ? 0.95 : 1.15);
    }
    return false;
  }

  function isDegenerateSingleRowVertical(fit) {
    if (!fit || !Array.isArray(fit.bestCols) || fit.bestCols.length < 3) return false;
    return fit.bestCols.every((col) => Array.isArray(col) && col.length <= 1);
  }

  function renderBoxText(
    ctx,
    text,
    box,
    colors,
    align = "center",
    isRtl = false,
    dir = "vertical",
    opts = null
  ) {
    let useVertical =
      opts && typeof opts.useVertical === "boolean"
        ? opts.useVertical
        : decideBoxVertical(box, text, dir, false);
    let vFit = opts && opts.precomputedFit ? opts.precomputedFit : null;
    if (useVertical) {
      if (!vFit) {
        const [, , bw, bh] = (opts && opts.textRect) || box.bounding;
        const maxSzCap = (opts && opts.maxFontSize) || MAX_FONT_SIZE;
        const fontFamily = (opts && opts.fontFamily) || FONT_PRESETS.default;
        vFit = measureVerticalFit(ctx, text, bw, bh, maxSzCap, fontFamily);
      }
      if (isDegenerateSingleRowVertical(vFit)) useVertical = false;
    }
    if (useVertical) {
      const verticalOpts = vFit ? Object.assign({}, opts, { precomputedFit: vFit }) : opts;
      renderVerticalText(ctx, text, box, colors, verticalOpts);
    } else {
      renderHorizontalText(ctx, text, box, colors, align, isRtl, opts);
    }
  }

  /**
   * 整页气泡统筹渲染
   */
  /**
   * 防止相邻气泡的 textRect 借白扩边互相侵入或微重叠导致文字相撞。
   * 当两个相邻框在纵向上有明显交集且横向间距不足 gutter 时，按原始框中缝对称收敛。
   */
  function resolveAdjacentTextRectCollisions(entries) {
    if (!Array.isArray(entries) || entries.length < 2) return;
    const MIN_W = 18;
    const MIN_H = 18;
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const ei = entries[i];
        const ej = entries[j];
        const [iax, iay, iaw, iah] = ei.box.bounding;
        const [jax, jay, jaw, jah] = ej.box.bounding;
        const rawInterX = Math.max(0, Math.min(iax + iaw, jax + jaw) - Math.max(iax, jax));
        const rawInterY = Math.max(0, Math.min(iay + iah, jay + jah) - Math.max(iay, jay));
        const rawInterArea = rawInterX * rawInterY;
        const minArea = Math.max(1, Math.min(iaw * iah, jaw * jah));
        // 跳过嵌套/大幅重叠的特殊标注框
        if (rawInterArea / minArea > 0.45) continue;

        const a = ei.textRect;
        const b = ej.textRect;
        const ax1 = a[0], ay1 = a[1], ax2 = a[0] + a[2], ay2 = a[1] + a[3];
        const bx1 = b[0], by1 = b[1], bx2 = b[0] + b[2], by2 = b[1] + b[3];
        const overY = Math.min(ay2, by2) - Math.max(ay1, by1);
        const overX = Math.min(ax2, bx2) - Math.max(ax1, bx1);
        const gutter = 6;
        if (overY <= 4 || overX <= -gutter) continue;

        const aCx = iax + iaw / 2;
        const bCx = jax + jaw / 2;
        const aCy = iay + iah / 2;
        const bCy = jay + jah / 2;

        // 优先沿相邻分离轴收敛（连体双气泡大多呈左右/斜向并排）
        const separateHoriz = Math.abs(aCx - bCx) >= Math.abs(aCy - bCy) * 0.55 || overX < overY;
        if (separateHoriz) {
          const leftE = aCx <= bCx ? ei : ej;
          const rightE = aCx <= bCx ? ej : ei;
          const lRawR = leftE.box.bounding[0] + leftE.box.bounding[2];
          const rRawL = rightE.box.bounding[0];
          const lCurR = leftE.textRect[0] + leftE.textRect[2];
          const rCurL = rightE.textRect[0];
          if (lCurR + gutter <= rCurL) continue;

          const mid = (lRawR + rRawL) / 2;
          const halfG = lRawR <= rRawL ? gutter / 2 : 2;
          const newLR = Math.min(lCurR, Math.max(leftE.textRect[0] + MIN_W, mid - halfG));
          const newRL = Math.max(rCurL, Math.min(rightE.textRect[0] + rightE.textRect[2] - MIN_W, mid + halfG));
          if (newLR < lCurR) {
            leftE.textRect = [leftE.textRect[0], leftE.textRect[1], newLR - leftE.textRect[0], leftE.textRect[3]];
          }
          if (newRL > rCurL) {
            rightE.textRect = [newRL, rightE.textRect[1], (rightE.textRect[0] + rightE.textRect[2]) - newRL, rightE.textRect[3]];
          }
        } else {
          const topE = aCy <= bCy ? ei : ej;
          const botE = aCy <= bCy ? ej : ei;
          const tRawB = topE.box.bounding[1] + topE.box.bounding[3];
          const bRawT = botE.box.bounding[1];
          const tCurB = topE.textRect[1] + topE.textRect[3];
          const bCurT = botE.textRect[1];
          if (tCurB + 4 <= bCurT) continue;

          const midY = (tRawB + bRawT) / 2;
          const newTB = Math.min(tCurB, Math.max(topE.textRect[1] + MIN_H, midY - 2));
          const newBT = Math.max(bCurT, Math.min(botE.textRect[1] + botE.textRect[3] - MIN_H, midY + 2));
          if (newTB < tCurB) {
            topE.textRect = [topE.textRect[0], topE.textRect[1], topE.textRect[2], newTB - topE.textRect[1]];
          }
          if (newBT > bCurT) {
            botE.textRect = [botE.textRect[0], newBT, botE.textRect[2], (botE.textRect[1] + botE.textRect[3]) - newBT];
          }
        }
      }
    }
  }

  function renderPageBoxes(ctx, boxes, getColorsFn, options = {}) {
    if (!ctx || !Array.isArray(boxes) || !boxes.length) return;
    const align = options.align || "center";
    const isRtl = !!options.isRtl;
    const dir = options.dir || "vertical";
    const showOriginal = !!options.showOriginalText;
    const showTranslated = options.showTranslatedText !== false;
    const fontFamily = resolveFontFamily(options.fontFamily, options.customFont);
    const fontScale = clampFontScale(options.fontScale);
    const pageW = ctx.canvas?.width || 1000;
    const pageH = ctx.canvas?.height || 1000;

    // 1. 原图上统一采样颜色（含气泡内部高对比度精修）、@EXTRA 笔画吸附与浅色气泡借白余量
    const entries = [];
    for (const box of boxes) {
      if (!box || !Array.isArray(box.bounding)) continue;
      let text = "";
      if (showOriginal) text = box.originalText || text;
      if (showTranslated) text = box.translatedText || box.originalText || text;
      if (!text) continue;
      const rawColors =
        typeof getColorsFn === "function"
          ? getColorsFn(box)
          : { primary: "#ffffff", secondary: "#000000" };
      const snappedBox = box.isExtra
        ? Object.assign({}, box, { bounding: snapExtraBoxToInk(ctx, box, rawColors) })
        : box;
      const colors = refineInteriorTextColor(ctx, snappedBox, rawColors);
      const pixelOrientation = detectInkOrientation(ctx, snappedBox, colors);
      const enrichedBox = pixelOrientation
        ? Object.assign({}, snappedBox, { _pixelOrientation: pixelOrientation })
        : snappedBox;
      const textRect = probeSafeBubbleTextRect(ctx, enrichedBox, colors);
      const grid = box.pairedRow && sampleGridRow(ctx, enrichedBox, colors);
      if (grid) {
        const inset = Math.ceil(textRect[2] * 0.045);
        textRect[0] += grid.prefix + inset;
        textRect[2] -= grid.prefix + inset * 2;
      }
      const isChatList =
        enrichedBox.orientation !== "vertical" &&
        isMultiLineChatOrList(text, enrichedBox.originalText);
      const finalText = isChatList ? formatChatListToLines(text) : sanitizeNormalDialogueText(text);
      entries.push({ box: enrichedBox, text: finalText, colors, textRect, isChatList, grid });
    }
    if (!entries.length) return;
    resolveAdjacentTextRectCollisions(entries);

    // 2. 同页日漫竖排共识
    let kanaBoxes = 0;
    let tallKanaBoxes = 0;
    for (const e of entries) {
      if (e.box.isExtra) continue;
      if (hasJapaneseKana(e.box.originalText)) {
        kanaBoxes++;
        const [, , bw, bh] = e.box.bounding;
        if (bh >= bw * 0.95) tallKanaBoxes++;
      }
    }
    const pageVerticalConsensus = kanaBoxes >= 3 && tallKanaBoxes >= kanaBoxes * 0.55;

    // 3. 预测量自然字号并计算中位基准
    const dialogueSizes = [];
    for (const e of entries) {
      e.useVertical = decideBoxVertical(e.box, e.text, dir, pageVerticalConsensus);
      const [, , tw, th] = e.textRect;
      let fit = e.useVertical
        ? measureVerticalFit(ctx, e.text, tw, th, MAX_FONT_SIZE, fontFamily)
        : measureHorizontalFit(ctx, e.text, tw, th, MAX_FONT_SIZE, fontFamily);
      if (e.useVertical && isDegenerateSingleRowVertical(fit)) {
        e.useVertical = false;
        fit = measureHorizontalFit(ctx, e.text, tw, th, MAX_FONT_SIZE, fontFamily);
      }
      e.doubleSplit =
        detectAndSplitDoubleBubble(ctx, e.box, e.text, e.colors, e.useVertical) ||
        detectAndSplitColoredTwinBars(ctx, e.box, e.text, e.colors, e.useVertical);
      if (e.doubleSplit) {
        const pFits = e.doubleSplit.parts.map((pt) =>
          measureVerticalFit(ctx, pt.text, pt.rect[2], pt.rect[3], MAX_FONT_SIZE, fontFamily)
        );
        const splitMinSz = Math.min(pFits[0].bestSz, pFits[1].bestSz);
        const minRatio = e.doubleSplit.erasePerPart ? 0.55 : 0.68;
        // 字号防塌陷兜底：若拆分导致任一半字号大幅缩小（< 单框的 68% 或 < 11px），放弃拆分改走单框排版
        if (splitMinSz < Math.max(11, Math.round(fit.bestSz * minRatio))) {
          e.doubleSplit = null;
          e.naturalSz = fit.bestSz;
          e.initialFit = e.useVertical ? fit : null;
        } else {
          e.naturalSz = splitMinSz;
          e.doubleSplitFits = pFits;
        }
      } else {
        e.naturalSz = fit.bestSz;
        e.initialFit = e.useVertical ? fit : null;
      }
      const cleanLen = e.text.replace(/\s+/g, "").length;
      if (!e.box.isExtra && cleanLen >= 4 && cleanLen <= 55) {
        dialogueSizes.push(fit.bestSz);
      }
    }

    let pageBaseSz = 0;
    if (dialogueSizes.length >= 3) {
      dialogueSizes.sort((a, b) => a - b);
      pageBaseSz = dialogueSizes[Math.floor(dialogueSizes.length / 2)];
    }

    // 4. 识别宽幅横排正文段落及其正上方同左缘的标题/作者，应用整页归一化与对齐策略
    const wideProseLeftXs = [];
    for (const e of entries) {
      const [bx, , bw, bh] = e.box.bounding;
      const cleanLen = e.text.replace(/\s+/g, "").length;
      e.isWideProse = !e.useVertical && bw >= pageW * 0.35 && bh >= 55 && cleanLen >= 28;
      if (e.isWideProse) wideProseLeftXs.push(bx);
    }

    for (const e of entries) {
      let maxFontSize = MAX_FONT_SIZE;
      const cleanLen = e.text.replace(/\s+/g, "").length;
      const [bx, , bw, bh] = e.box.bounding;
      const isBigSplashTitle =
        (e.box.isExtra &&
          ((bw * bh) / Math.max(1, pageW * pageH) > 0.045 ||
            (cleanLen <= 8 && bw > pageW * 0.28) ||
            (cleanLen <= 4 && bh >= 44 && bw >= 70))) ||
        (e.useVertical && bh >= pageH * 0.24 && bw >= 26 && cleanLen <= 20) ||
        (!e.useVertical &&
          (((bw * bh) / Math.max(1, pageW * pageH) > 0.05 && cleanLen <= 12) ||
            (bw > pageW * 0.35 && (bw * bh) / Math.max(1, pageW * pageH) > 0.025 && cleanLen <= 22) ||
            (bh >= 42 && bw >= bh * 2.2 && cleanLen <= 14)));

      const boxFontScale =
        typeof e.box.fontScale === "number" &&
        Number.isFinite(e.box.fontScale) &&
        e.box.fontScale > 0
          ? Math.max(0.4, Math.min(2.5, e.box.fontScale))
          : fontScale;

      if (e.isWideProse) {
        maxFontSize = Math.max(MIN_FONT_SIZE, Math.round(Math.min(e.naturalSz, 22) * boxFontScale));
      } else if (pageBaseSz > 0) {
        const scaledBase = pageBaseSz * boxFontScale;
        if (isBigSplashTitle) {
          maxFontSize = Math.max(MIN_FONT_SIZE, Math.round(e.naturalSz * boxFontScale));
        } else if (!e.box.isExtra) {
          maxFontSize =
            cleanLen <= 3
              ? Math.max(MIN_FONT_SIZE, Math.round(scaledBase * 1.45))
              : Math.max(MIN_FONT_SIZE, Math.round(scaledBase * 1.18));
        } else {
          maxFontSize = Math.max(MIN_FONT_SIZE, Math.round(scaledBase * 1.25));
        }
      } else if (boxFontScale !== 1) {
        maxFontSize = Math.max(MIN_FONT_SIZE, Math.round(e.naturalSz * boxFontScale));
      }

      const sharesProseLeft =
        !e.useVertical &&
        !e.box.isExtra &&
        wideProseLeftXs.some((px) => Math.abs(bx - px) <= 16);
      const boxAlign = e.isChatList || e.isWideProse || sharesProseLeft ? "left" : align;
      const lineHeightRatio = e.isChatList ? 1.26 : e.isWideProse ? 1.38 : 1.22;
      const effectiveTextRect =
        boxAlign === "left" && e.textRect[0] < bx
          ? [bx, e.textRect[1], Math.max(bw, e.textRect[2] - (bx - e.textRect[0])), e.textRect[3]]
          : e.textRect;

      e.renderPlan = {
        maxFontSize,
        boxAlign,
        lineHeightRatio,
        effectiveTextRect,
      };
    }

    // 5. 两遍渲染：
    //    Pass 1：从原始页面未修改快照读取底色/轮廓/纹理，统一完成全部擦除与修复，
    //            确保后擦除的框绝不会把先画好的中文译文镜像进纹理，也不会裁掉相邻框的字形；
    //    Pass 2：在干净底图上统一绘制全部译文，并完整保留 floating_halo / 复杂底描边样式。
    let origSnapshotCanvas = null;
    let origCtx = ctx;
    if (
      typeof document !== "undefined" &&
      ctx.canvas &&
      ctx.canvas.width > 0 &&
      ctx.canvas.height > 0 &&
      typeof ctx.drawImage === "function"
    ) {
      try {
        const snap = document.createElement("canvas");
        snap.width = ctx.canvas.width;
        snap.height = ctx.canvas.height;
        const sctx = snap.getContext("2d", { willReadFrequently: true });
        if (sctx) {
          sctx.drawImage(ctx.canvas, 0, 0);
          origSnapshotCanvas = snap;
          origCtx = sctx;
        }
      } catch (_) {
        origCtx = ctx;
      }
    }

    try {
      // Pass 1: Erase / inpaint all boxes using unmodified original pixel snapshot
      for (const e of entries) {
        if (e.grid) {
          const [x, y, w, h] = e.box.bounding;
          ctx.save();
          ctx.fillStyle = e.colors.primary;
          const start = x + e.grid.prefix;
          ctx.fillRect(start, y, w - e.grid.prefix, h);
          for (const [dx, shade] of e.grid.cols) {
            if (dx < e.grid.prefix) continue;
            ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
            ctx.fillRect(x + dx, y, 1, h);
          }
          for (const [dy, shade] of e.grid.rows) {
            ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
            ctx.fillRect(start, y + dy, w - e.grid.prefix, 1);
          }
          ctx.restore();
          e.bgStyle = true;
        } else if (e.doubleSplit && e.doubleSplit.erasePerPart) {
          for (const pt of e.doubleSplit.parts) {
            const ptColors = pt.colors || e.colors;
            const [px, py, pw, ph] = pt.rect;
            ctx.save();
            ctx.fillStyle = ptColors.primary || "#ffffff";
            ctx.fillRect(px + 1, py + 1, Math.max(1, pw - 2), Math.max(1, ph - 2));
            ctx.restore();
          }
          e.bgStyle = false;
        } else {
          e.bgStyle = drawBoxBackground(ctx, e.box, e.colors, origCtx);
        }
      }

      // Pass 2: Render all text on top of clean erased backgrounds
      for (const e of entries) {
        const { maxFontSize, boxAlign, lineHeightRatio, effectiveTextRect } = e.renderPlan;
        if (e.doubleSplit) {
          const sharedCap = Math.min(maxFontSize, e.naturalSz);
          if (e.doubleSplit.erasePerPart) {
            e.doubleSplit.parts.forEach((pt, pIdx) => {
              const ptColors = pt.colors || e.colors;
              const pFit = e.doubleSplitFits && e.doubleSplitFits[pIdx];
              const reuseFit = pFit && sharedCap >= pFit.bestSz ? pFit : null;
              renderVerticalText(ctx, pt.text, { ...e.box, bounding: pt.rect }, ptColors, {
                textRect: pt.rect,
                maxFontSize: sharedCap,
                fontFamily,
                skipBgErase: true,
                bgStyle: false,
                precomputedFit: reuseFit,
              });
            });
          } else {
            e.doubleSplit.parts.forEach((pt, pIdx) => {
              const pFit = e.doubleSplitFits && e.doubleSplitFits[pIdx];
              const reuseFit = pFit && sharedCap >= pFit.bestSz ? pFit : null;
              renderVerticalText(ctx, pt.text, e.box, e.colors, {
                textRect: pt.rect,
                maxFontSize: sharedCap,
                fontFamily,
                skipBgErase: true,
                bgStyle: e.bgStyle,
                precomputedFit: reuseFit,
              });
            });
          }
        } else {
          const canReuseVerticalFit =
            e.useVertical &&
            e.initialFit &&
            effectiveTextRect === e.textRect &&
            maxFontSize >= e.initialFit.bestSz;
          renderBoxText(ctx, e.text, e.box, e.colors, boxAlign, isRtl, dir, {
            useVertical: e.useVertical,
            textRect: effectiveTextRect,
            maxFontSize,
            fontFamily,
            lineHeightRatio,
            valign: e.isWideProse ? "top" : "middle",
            skipBgErase: true,
            bgStyle: e.bgStyle,
            precomputedFit: canReuseVerticalFit ? e.initialFit : null,
          });
        }
      }
    } finally {
      if (origSnapshotCanvas) {
        origSnapshotCanvas.width = 0;
        origSnapshotCanvas.height = 0;
      }
    }
  }

  // ===================== Alt 键按住瞬切原图对比 =====================

  let peekBound = false;
  let lastPointerX = -1;
  let lastPointerY = -1;
  let activePeekRestore = null;
  let peekBadgeEl = null;

  function showPeekBadge(visible) {
    try {
      const doc = global.document;
      if (!doc || !doc.body) return;
      if (!visible) {
        if (peekBadgeEl) peekBadgeEl.style.opacity = "0";
        return;
      }
      if (!peekBadgeEl || !peekBadgeEl.isConnected) {
        peekBadgeEl = doc.createElement("div");
        peekBadgeEl.className = "notranslate";
        peekBadgeEl.textContent = "原图对比中（松开 Alt 恢复译图）";
        peekBadgeEl.style.cssText = [
          "position:fixed",
          "top:16px",
          "right:18px",
          "z-index:2147483647",
          "background:rgba(15,15,20,0.84)",
          "color:#fff",
          "padding:6px 12px",
          "border-radius:8px",
          "font-size:12px",
          "font-family:system-ui,-apple-system,sans-serif",
          "pointer-events:none",
          "box-shadow:0 4px 14px rgba(0,0,0,0.3)",
          "transition:opacity 0.12s ease",
        ].join(";");
        doc.body.appendChild(peekBadgeEl);
      }
      peekBadgeEl.style.opacity = "1";
    } catch (_) {}
  }

  function restorePeekState() {
    if (typeof activePeekRestore === "function") {
      const fn = activePeekRestore;
      activePeekRestore = null;
      try { fn(); } catch (_) {}
    }
    showPeekBadge(false);
  }

  function findTranslatedElementAtPoint(x, y) {
    const doc = global.document;
    if (!doc || typeof doc.elementsFromPoint !== "function" || x < 0 || y < 0) return null;
    const els = doc.elementsFromPoint(x, y);
    for (const el of els) {
      if (!el || !(el instanceof HTMLElement)) continue;
      if (el.classList?.contains("imt-img") && el.originalImageElement) {
        return { mode: "overlay", transEl: el, origEl: el.originalImageElement };
      }
      if (el.tagName === "IMG" && el.hasAttribute("bak_src")) {
        return { mode: "img_attr", el };
      }
      if (el.hasAttribute("bak_background_image")) {
        return { mode: "bg_attr", el };
      }
    }
    return null;
  }

  function startAltOriginalPeek() {
    if (activePeekRestore) return false;
    const hit = findTranslatedElementAtPoint(lastPointerX, lastPointerY);
    if (!hit) return false;

    if (hit.mode === "overlay") {
      const prevTransDisplay = hit.transEl.style.display;
      const prevOrigDisplay = hit.origEl.style.display;
      hit.transEl.style.display = "none";
      hit.origEl.style.display = "";
      activePeekRestore = () => {
        hit.transEl.style.display = prevTransDisplay;
        hit.origEl.style.display = prevOrigDisplay;
      };
    } else if (hit.mode === "img_attr") {
      const el = hit.el;
      const transSrc = el.getAttribute("src") || "";
      const transSrcset = el.getAttribute("srcset");
      const origSrc = el.getAttribute("bak_src") || "";
      const origSrcset = el.getAttribute("bak_srcset");
      const picSrc =
        el.parentElement && el.parentElement.tagName === "PICTURE"
          ? el.parentElement.querySelector("source[bak_srcset]")
          : null;
      const transPicSrcset = picSrc ? picSrc.getAttribute("srcset") : null;

      el._byokPeeking = true;
      if (origSrc) el.setAttribute("src", origSrc);
      if (origSrcset != null) el.setAttribute("srcset", origSrcset);
      else if (transSrcset != null) el.removeAttribute("srcset");
      if (picSrc) picSrc.setAttribute("srcset", picSrc.getAttribute("bak_srcset") || "");

      activePeekRestore = () => {
        el._byokPeeking = true;
        if (transSrc) el.setAttribute("src", transSrc);
        if (transSrcset != null) el.setAttribute("srcset", transSrcset);
        if (picSrc && transPicSrcset != null) picSrc.setAttribute("srcset", transPicSrcset);
        queueMicrotask(() => {
          el._byokPeeking = false;
        });
      };
    } else if (hit.mode === "bg_attr") {
      const el = hit.el;
      const transBg = el.style.backgroundImage;
      el.style.backgroundImage = el.getAttribute("bak_background_image") || "";
      activePeekRestore = () => {
        el.style.backgroundImage = transBg;
      };
    }

    if (activePeekRestore) {
      showPeekBadge(true);
      return true;
    }
    return false;
  }

  function bindAltOriginalPeek() {
    if (peekBound || !global.document || typeof global.document.addEventListener !== "function") {
      return;
    }
    peekBound = true;
    global.document.addEventListener(
      "pointermove",
      (e) => {
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
      },
      { passive: true }
    );
    global.document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Alt" || e.repeat || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const target =
          (typeof e.composedPath === "function" && e.composedPath()[0]) || e.target;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
        ) {
          return;
        }
        startAltOriginalPeek();
      },
      true
    );
    global.document.addEventListener(
      "keyup",
      (e) => {
        if (e.key === "Alt") restorePeekState();
      },
      true
    );
    if (typeof global.addEventListener === "function") {
      global.addEventListener("blur", restorePeekState);
    }
    global.document.addEventListener("visibilitychange", () => {
      if (global.document.hidden) restorePeekState();
    });
  }

  const isExtensionDocument =
    typeof global.location === "object" &&
    global.location !== null &&
    /^(?:chrome-extension|moz-extension):$/i.test(String(global.location.protocol || ""));
  if (!isExtensionDocument) {
    bindAltOriginalPeek();
  }

  global.BYOKMangaRenderer = {
    FONT_PRESETS,
    resolveFontFamily,
    clampFontScale,
    renderPageBoxes,
    renderBoxText,
    renderVerticalText,
    renderHorizontalText,
    breakTextIntoVerticalColumns,
    breakTextIntoHorizontalLines,
    measureVerticalFit,
    measureHorizontalFit,
    isTateChuYokoToken,
    isSidewaysVerticalToken,
    isMultiLineChatOrList,
    eraseSolidBubbleContourAware,
    detectAndSplitColoredTwinBars,
    inpaintBoxBilinearEdge,
    probeSafeBubbleTextRect,
    refineInteriorTextColor,
    detectInkOrientation,
    sanitizeNormalDialogueText,
    decideBoxVertical,
    bindAltOriginalPeek,
  };
})(globalThis);
