// @ts-check
// textage の JS（楽曲表・譜面ページ内のスクリプト）を Worker 内で実行し、変数の値だけを取り出す。
// 未定義の名前は undefined として扱い、ふつうに書かれたスクリプトからは Worker の組み込みが見えないようにする。
// ただし with と Proxy は隔離ではない。(function(){ return this })() や Object.constructor から
// Worker のグローバル（fetch など）に届く。通信は、アプリ本体がこのファイルに付ける CSP（default-src 'none'）で止めている。

/**
 * @typedef {object} SandboxRequest
 * @property {number} id
 * @property {string[]} scripts
 * @property {Record<string, unknown>} preset
 * @property {string[]} pick
 *
 * @typedef {object} SandboxResponse
 * @property {number} id
 * @property {Record<string, unknown>} [values]
 * @property {string} [warning]
 * @property {string} [error]
 */

const noop = () => undefined;
// 楽曲表は titletbl / actbl / cstbl(3分割) / datatbl の6本を実行する
const MAX_SCRIPTS = 8;
const MAX_SCRIPT_BYTES = 16 * 1024 * 1024;
const MAX_PICK = 64;
const MAX_VALUE_ITEMS = 2_000_000;
const MAX_RESULT_BYTES = 8 * 1024 * 1024;
const FORBIDDEN_TOKENS =
  /\b(?:constructor|__proto__|globalThis|self|postMessage|onmessage|importScripts|fetch|XMLHttpRequest|WebSocket|EventSource|indexedDB|BroadcastChannel|caches|navigator|Worker|SharedWorker|MessageChannel|Atomics|SharedArrayBuffer|eval|Function)\b/;

// Worker 内で不要な通信・ストレージ・他コンテキスト干渉 API を起動時に無効化する
for (const name of [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "importScripts",
  "BroadcastChannel",
  "caches",
  "indexedDB",
  "Worker",
  "SharedWorker",
  "FileReaderSync",
  "MessageChannel",
]) {
  try {
    Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false });
  } catch {
    // 変更不可の組み込みは CSP で引き続き遮断される
  }
}

/**
 * 文字列リテラルとコメント中の単語を API 参照と誤判定しない
 * @param {string} code
 */
function containsForbiddenCode(code) {
  const executable = code.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
    " ",
  );
  return FORBIDDEN_TOKENS.test(executable);
}

/** スクリプトから参照してよい組み込み */
const ALLOWED_GLOBALS = new Map(
  /** @type {[string, unknown][]} */ ([
    ["Math", Math],
    ["Array", Array],
    ["Object", Object],
    ["String", String],
    ["Number", Number],
    ["Boolean", Boolean],
    ["Date", Date],
    ["parseInt", parseInt],
    ["parseFloat", parseFloat],
    ["isNaN", isNaN],
    ["undefined", undefined],
    ["NaN", NaN],
    ["Infinity", Infinity],
    // 表示用の関数はすべて何もしない
    ["alert", noop],
    ["hd", noop],
    ["b", noop],
    ["ft", noop],
    ["w", noop],
    ["im", noop],
    ["bars_", noop],
    ["document", { write: noop, getElementById: () => null }],
    ["location", { search: "", href: "", replace: noop }],
  ]),
);

/**
 * @param {Record<string, unknown>} store
 */
function createScope(store) {
  return new Proxy(store, {
    has: (_target, key) => typeof key === "string",
    get: (target, key) => {
      if (key === Symbol.unscopables) return undefined;
      if (typeof key !== "string") return undefined;
      if (Object.prototype.hasOwnProperty.call(target, key)) return target[key];
      return ALLOWED_GLOBALS.get(key);
    },
    set: (target, key, value) => {
      if (typeof key === "string") target[key] = value;
      return true;
    },
  });
}

/**
 * 構造化複製できる値だけを残す（関数を落とし、疎配列の穴は保つ）
 * @param {unknown} value
 * @param {Map<object, unknown>} seen
 * @returns {unknown}
 */
function toPlain(value, seen = new Map(), budget = { items: 0 }) {
  if (++budget.items > MAX_VALUE_ITEMS) throw new Error("textage の実行結果が大きすぎます");
  if (typeof value === "function") return undefined;
  if (value === null || typeof value !== "object") return value;
  const cached = seen.get(value);
  if (cached !== undefined) return cached;
  if (Array.isArray(value)) {
    /** @type {unknown[]} */
    const out = new Array(value.length);
    seen.set(value, out);
    value.forEach((v, i) => {
      out[i] = toPlain(v, seen, budget);
    });
    return out;
  }
  /** @type {Record<string, unknown>} */
  const out = {};
  seen.set(value, out);
  for (const [k, v] of Object.entries(value)) {
    const plain = toPlain(v, seen, budget);
    if (plain !== undefined) out[k] = plain;
  }
  return out;
}

self.onmessage = (/** @type {MessageEvent<SandboxRequest>} */ event) => {
  const { id, scripts, preset, pick } = event.data;
  if (!Number.isSafeInteger(id) || !Array.isArray(scripts) || scripts.length === 0 || scripts.length > MAX_SCRIPTS ||
      !scripts.every((s) => typeof s === "string") || scripts.join("\n").length > MAX_SCRIPT_BYTES ||
      !Array.isArray(pick) || pick.length > MAX_PICK || !pick.every((key) => /^[A-Za-z_$][\w$]{0,63}$/.test(key))) {
    self.postMessage({ id, error: "Worker への入力が不正または大きすぎます" });
    return;
  }
  /** @type {Record<string, unknown>} */
  const store = { ...(preset && typeof preset === "object" ? preset : {}) };
  const scope = createScope(store);
  /** @type {string | undefined} */
  let warning;
  try {
    for (const code of scripts) {
      if (containsForbiddenCode(code)) {
        throw new Error("譜面スクリプトが許可されていない API を参照しています");
      }
      // with 文で未宣言の代入をすべて store に集める（Function 本体は非 strict）
      const run = new Function("__scope", `with (__scope) {\n${code}\n}`);
      try {
        run(scope);
      } catch (e) {
        // 表示処理の途中で落ちても、それまでに代入されたデータは使える
        warning = e instanceof Error ? e.message : String(e);
      }
    }
    /** @type {Record<string, unknown>} */
    const values = {};
    for (const key of pick) values[key] = toPlain(store[key]);
    /** @type {SandboxResponse} */
    const res = { id, values, warning };
    if (JSON.stringify(res).length > MAX_RESULT_BYTES) {
      throw new Error("textage の実行結果が大きすぎます");
    }
    self.postMessage(res);
  } catch (e) {
    /** @type {SandboxResponse} */
    const res = { id, error: e instanceof Error ? e.message : String(e) };
    self.postMessage(res);
  }
};
