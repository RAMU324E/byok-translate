import { describe, expect, it } from "vitest";
import {
  isIdenticalNormalizedText,
  isPageAlreadyTargetLanguage,
} from "./same-lang";

describe("isPageAlreadyTargetLanguage", () => {
  describe("Chinese target (Option A: both Simplified and Traditional count as Chinese)", () => {
    it("detects Simplified Chinese manga pages across zh-CN / zh / 中文 targets", () => {
      const boxes = [
        { originalText: "你们怎么现在才来啊？" },
        { originalText: "对不起，路上遇到点麻烦，我们马上开始吧！" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "zh")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "zh_Hans")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "简体中文")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "汉语")).toBe(true);
    });

    it("detects Traditional Chinese manga pages when targeting Simplified Chinese (Option A)", () => {
      const boxes = [
        { originalText: "你們怎麼現在才來啊？" },
        { originalText: "對不起，這裡突然發生了點狀況，我們趕快進去吧！" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "zh-TW")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "漢語")).toBe(true);
    });

    it("detects all 6 Traditional Chinese dialogue cases when targeting zh-CN", () => {
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "今天的天氣真好啊，一起去吃飯吧！" }],
          "zh-CN",
        ),
      ).toBe(true);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "妳到底在想什麼？快把體力恢復過來！" }],
          "zh-CN",
        ),
      ).toBe(true);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "太好了！我終於找到那本圖畫書了！" }],
          "zh-CN",
        ),
      ).toBe(true);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "可惡，敵人的數量比想像中多太多了！" }],
          "zh-CN",
        ),
      ).toBe(true);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "快看那裏！大家都在等妳呢！" }],
          "zh-CN",
        ),
      ).toBe(true);
      expect(
        isPageAlreadyTargetLanguage(
          [
            { originalText: "喂！妳給我站住！" },
            { originalText: "休想逃跑，快把寶物交出來！" },
          ],
          "zh-CN",
        ),
      ).toBe(true);
    });

    it("detects Traditional Chinese pages that rely on TC exclusive chars & particles", () => {
      const boxes = [
        { originalText: "別管那些傢伙了，這件事真的沒那麼簡單呢" },
        { originalText: "我們還是先回房間裡再說吧" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(true);
    });

    it("strips <br> tags so line breaks never count as Latin letters", () => {
      const boxes = [
        { originalText: "你<br>们<br/>怎<BR />么<br>现<br>在<br>才<br>来<br>啊<br>？" },
        { originalText: "我们<br/>马上<br>开始吧！" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(true);

      // Pure <br> tags should never look like English words either
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "<br><br/><br><br><br><br>the and that" }],
          "en",
        ),
      ).toBe(false);
    });

    it("falls back to box.text when originalText is absent and skips placeholder strings", () => {
      const boxes = [
        { originalText: "NONE" },
        { originalText: "无" },
        { originalText: "   " },
        { originalText: "<br/>" },
        { text: "这个地方看起来好危险啊，我们快点离开吧！" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(true);
    });

    it("allows Chinese dialogue containing occasional English loanwords (OK, BOSS)", () => {
      const boxes = [
        { originalText: "OK，这次的BOSS比想象中还要强呢！" },
        { originalText: "别怕，我们一起上就能搞定他！" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(true);
    });

    it("allows katakana prolonged sound mark (ー) and middle dots (・ / ･) in Chinese dialogue", () => {
      const boxes = [
        { originalText: "喂——！亚历山大・冯･三世，你到底在干什么啊！" },
        { originalText: "快点把那个东西还给我们！" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(true);
    });

    it("rejects Japanese manga pages with Hiragana/Katakana + Kanji", () => {
      const boxes = [
        { originalText: "大丈夫ですか？手紙を勉強してから行こう！" },
        { originalText: "これは本当にヤバい状況だ…！" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(false);
    });

    it("rejects Japanese halfwidth Katakana and Katakana extensions", () => {
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "我们现在立刻出发吧！ﾄﾞｶﾞｰﾝ" }],
          "zh-CN",
        ),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "我们现在立刻出发吧！ヽヾ" }],
          "zh-CN",
        ),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "我们现在立刻出发吧！ㇰ" }],
          "zh-CN",
        ),
      ).toBe(false);
    });

    it("tolerates tiny uncleaned background Katakana SFX on Chinese scanlation pages while rejecting Hiragana or heavy Katakana", () => {
      // 45+ Chinese dialogue chars + tiny Katakana SFX サァァァァ (5 chars, < 12% and <= 8)
      const chineseWithTinySfx = [
        { originalText: "サァァァァ" },
        {
          originalText:
            "你到底在想什么啊？我们已经找了你一整天了，大家都很担心你，快点跟我们一起回去吧！",
        },
        { originalText: "对不起，我真的不是故意的，以后再也不会这样了！" },
      ];
      expect(isPageAlreadyTargetLanguage(chineseWithTinySfx, "zh-CN")).toBe(true);

      // 30+ Chinese dialogue chars + tiny Katakana SFX ドキッ (3 chars, 3/30 = 10% < 12%)
      const chineseWithDoki = [
        { originalText: "ドキッ" },
        {
          originalText:
            "什么情况啊，为什么你突然靠得这么近呢？我们不是说好要保持距离的吗！",
        },
      ];
      expect(isPageAlreadyTargetLanguage(chineseWithDoki, "zh-CN")).toBe(true);

      // Real Japanese page with even 1 Hiragana must still return false
      const withHiragana = [
        { originalText: "サァァァァ" },
        {
          originalText:
            "你到底在想什么啊？我们已经找了你一整天了，大家都很担心你，快点跟我们一起回去の吧！",
        },
      ];
      expect(isPageAlreadyTargetLanguage(withHiragana, "zh-CN")).toBe(false);

      // Heavy Katakana (>= 12% of CJK) must return false
      const heavyKatakanaRatio = [
        { originalText: "サァァァァ" },
        { originalText: "你们怎么现在才来啊？我们马上开始吧，别管那么多！" },
      ];
      expect(isPageAlreadyTargetLanguage(heavyKatakanaRatio, "zh-CN")).toBe(false);

      // Katakana count > 8 must return false even on long Chinese text
      const tooManyKatakana = [
        { originalText: "ゴゴゴゴゴドドドド" },
        {
          originalText:
            "你们怎么现在才来啊？我们已经等了好久了，为什么路上会耽误这么长时间呢？大家都在房间里面等着开始开会呢，快点进去吧，别再拖拖拉拉的了，这件事真的很重要，我们今天必须全部解决掉！",
        },
      ];
      expect(isPageAlreadyTargetLanguage(tooManyKatakana, "zh-CN")).toBe(false);

      // English target still strictly vetoes ANY Katakana
      expect(
        isPageAlreadyTargetLanguage(
          [
            { originalText: "ドキッ" },
            {
              originalText:
                "What are you doing here? We really have to get out of this place right now!",
            },
          ],
          "en",
        ),
      ).toBe(false);
    });

    it("rejects Japanese pages even if Hiragana appears only once alongside many Chinese-looking chars", () => {
      const boxes = [
        { originalText: "我们现在必须立刻出发了，这是最后的機会の瞬間" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(false);
    });

    it("rejects Japanese pages containing the iteration mark 々", () => {
      const boxes = [
        { originalText: "人々の記憶に刻まれた伝説の戦場" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(false);

      const pureKanjiWithIteration = [
        { originalText: "人々聚集決戦前夜絶対勝利伝説再現" },
      ];
      expect(isPageAlreadyTargetLanguage(pureKanjiWithIteration, "zh-CN")).toBe(false);
    });

    it("rejects pure-Kanji Japanese titles, captions, HUD text, and Joyo Kanji", () => {
      const titleBoxes = [
        { originalText: "女神敗北 決戦前夜" },
        { originalText: "絶対勝利 転生之章" },
      ];
      expect(isPageAlreadyTargetLanguage(titleBoxes, "zh-CN")).toBe(false);

      const hudBoxes = [
        { originalText: "現在位置確認完了 準備完了 起動開始" },
        { originalText: "東西決戦 以後不要 警告解除 想像力 想像以上" },
      ];
      expect(isPageAlreadyTargetLanguage(hudBoxes, "zh-CN")).toBe(false);

      const joyoSample = [
        { originalText: "時間東方風開問長話語書門見親愛過会来体国学変発動別忘記里裏嚇" },
        { originalText: "没画累跳送救敢肯還給為個誰師窮餓罵大丈夫手紙勉強" },
      ];
      expect(isPageAlreadyTargetLanguage(joyoSample, "zh-CN")).toBe(false);
    });

    it("rejects Korean Hangul manga pages", () => {
      const boxes = [
        { originalText: "지금 당장 여기서 나가야 해!" },
        { originalText: "무슨 일이 일어나고 있는 거야?" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(false);

      // Even mixed Hanja + Hangul must be vetoed
      const mixedBoxes = [
        { originalText: "我们现在立刻行动하자" },
      ];
      expect(isPageAlreadyTargetLanguage(mixedBoxes, "zh-CN")).toBe(false);
    });

    it("rejects English comic pages when target is zh-CN", () => {
      const boxes = [
        { originalText: "What are you doing here? We have to get out now!" },
        { originalText: "Don't worry, I'm right behind you." },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(false);
    });

    it("vetoes bilingual pages with significant English content", () => {
      const boxes = [
        { originalText: "我们开始了 Warning System Failure Emergency Exit" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "zh-CN")).toBe(false);
    });

    it("rejects short pages with fewer than 10 CJK ideographs", () => {
      expect(
        isPageAlreadyTargetLanguage([{ originalText: "女神敗北" }], "zh-CN"),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage([{ originalText: "第14話" }], "zh-CN"),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage([{ originalText: "怎么了？没事吧！" }], "zh-CN"),
      ).toBe(false);
    });
  });

  describe("English target", () => {
    it("detects English comic pages when target is en / en-US / English / 英文", () => {
      const boxes = [
        { originalText: "What are you doing here? We have to leave this place." },
        { originalText: "Don't look back, they are right behind us!" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "en")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "en-US")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "English")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "英文")).toBe(true);
      expect(isPageAlreadyTargetLanguage(boxes, "英语")).toBe(true);
    });

    it("rejects German, French, and Russian+EN mixed pages when target is en", () => {
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "Was ist das? Was machst du da? Was soll das?!" }],
          "en",
        ),
      ).toBe(false);

      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "Dans la forêt, il a noté une arête et le but." }],
          "en",
        ),
      ).toBe(false);

      expect(
        isPageAlreadyTargetLanguage(
          [
            { originalText: "CHAPTER 1: Привет мир!" },
            { originalText: "What are you doing here with that?" },
          ],
          "en",
        ),
      ).toBe(false);
    });

    it("rejects English pages containing any CJK, Kana, Hangul, Arabic, Thai, or Greek", () => {
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "This is the best day and you know it 啊" }],
          "en",
        ),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "This is the best day and you know it の" }],
          "en",
        ),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "This is the best day and you know it 가" }],
          "en",
        ),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "This is the best day and you know it مرحبا" }],
          "en",
        ),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "This is the best day and you know it สวัสดี" }],
          "en",
        ),
      ).toBe(false);
    });

    it("rejects short or non-English Latin text (e.g. SFX or Spanish)", () => {
      expect(
        isPageAlreadyTargetLanguage([{ originalText: "BOOM CRASH BANG" }], "en"),
      ).toBe(false);
      expect(
        isPageAlreadyTargetLanguage(
          [{ originalText: "Hola amigo como estas hoy muy bien gracias" }],
          "en",
        ),
      ).toBe(false);
    });
  });

  describe("untranslatedFallback protection and other edge cases", () => {
    it("conservatively returns false when any box is marked untranslatedFallback", () => {
      expect(
        isPageAlreadyTargetLanguage(
          [
            {
              originalText: "你们怎么现在才来啊？我们马上开始吧！",
              untranslatedFallback: true,
            },
          ],
          "zh-CN",
        ),
      ).toBe(false);

      expect(
        isPageAlreadyTargetLanguage(
          [
            { originalText: "你们怎么现在才来啊？我们马上开始吧！" },
            { originalText: "对不起，我来晚了！", untranslatedFallback: true },
          ],
          "zh-CN",
        ),
      ).toBe(false);
    });

    it("returns false for unsupported target languages or empty inputs", () => {
      const boxes = [
        { originalText: "你们怎么现在才来啊？我们马上开始吧！" },
      ];
      expect(isPageAlreadyTargetLanguage(boxes, "ja")).toBe(false);
      expect(isPageAlreadyTargetLanguage(boxes, "ko")).toBe(false);
      expect(isPageAlreadyTargetLanguage(boxes, "fr")).toBe(false);
      expect(isPageAlreadyTargetLanguage(boxes, "")).toBe(false);
      expect(isPageAlreadyTargetLanguage([], "zh-CN")).toBe(false);
      expect(
        isPageAlreadyTargetLanguage([{ originalText: "NONE" }, { originalText: "无" }], "zh-CN"),
      ).toBe(false);
    });
  });
});

describe("isIdenticalNormalizedText", () => {
  it("matches identical text ignoring whitespace, <br> tags, punctuation/symbols, and case", () => {
    expect(isIdenticalNormalizedText("我为邪帝", "我为邪帝")).toBe(true);
    expect(isIdenticalNormalizedText("女神！", "女神!")).toBe(true);
    expect(isIdenticalNormalizedText("我为<br>邪帝", "我 为 邪 帝")).toBe(true);
    expect(isIdenticalNormalizedText("Boss Level!", "boss level")).toBe(true);
  });

  it("returns false for genuinely translated or empty/punctuation-only text", () => {
    expect(isIdenticalNormalizedText("大丈夫？", "你没事吧？")).toBe(false);
    expect(isIdenticalNormalizedText("", "")).toBe(false);
    expect(isIdenticalNormalizedText("...!!!", "！？")).toBe(false);
    expect(isIdenticalNormalizedText(undefined, "我为邪帝")).toBe(false);
  });
});
