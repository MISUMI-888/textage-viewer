import test from "node:test";
import assert from "node:assert/strict";
import { plainText } from "../../app/static/js/textage.js";

test("plainText: HTML記号を含まない文字列は DOMParser を呼ばずに整形する", () => {
  const orig = globalThis.DOMParser;
  let constructed = 0;
  globalThis.DOMParser = class {
    constructor() {
      constructed++;
    }
    parseFromString() {
      throw new Error("plain text path should not invoke DOMParser");
    }
  };
  try {
    assert.equal(plainText(null), "");
    assert.equal(plainText(123), "");
    assert.equal(plainText("  Hello   World\n\t2026 "), "Hello World 2026");
    assert.equal(plainText("楽曲タイトル（通常）"), "楽曲タイトル（通常）");
    assert.equal(constructed, 0);
  } finally {
    globalThis.DOMParser = orig;
  }
});

test("plainText: HTMLタグや実体参照を含む場合のみ単一の DOMParser を使い回す", () => {
  const orig = globalThis.DOMParser;
  let constructed = 0;
  let parsed = 0;
  globalThis.DOMParser = class {
    constructor() {
      constructed++;
    }
    /** @param {string} html */
    parseFromString(html) {
      parsed++;
      const text = html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
      return { body: { textContent: text } };
    }
  };
  try {
    assert.equal(plainText("A<br>B<br/>C"), "A B C");
    assert.equal(plainText("<b>Rock &amp; Roll</b>"), "Rock & Roll");
    assert.equal(constructed, 1);
    assert.equal(parsed, 2);
  } finally {
    globalThis.DOMParser = orig;
  }
});
