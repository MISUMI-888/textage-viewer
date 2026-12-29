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
const PICK_KEY_RE = /^[A-Za-z_$][\w$]{0,63}$/;

// 未信頼スクリプト実行前に組み込み参照をローカル定数へ退避する
const ObjectEntries = Object.entries;
const ObjectCreate = Object.create;
const ObjectDefineProperty = Object.defineProperty;
const ObjectHasOwnProperty = Object.prototype.hasOwnProperty;
const ArrayCtor = Array;
const ArrayIsArray = Array.isArray;
const ArrayForEach = Array.prototype.forEach;
const ArrayEvery = Array.prototype.every;
const ArrayJoin = Array.prototype.join;
const MapCtor = Map;
const MapGet = Map.prototype.get;
const MapSet = Map.prototype.set;
const ErrorCtor = Error;
const StringCtor = String;
const StringReplace = String.prototype.replace;
const NumberIsSafeInteger = Number.isSafeInteger;
const RegExpTest = RegExp.prototype.test;
const FunctionCtor = Function;
const SymbolUnscopables = Symbol.unscopables;
const postMessage = self.postMessage.bind(self);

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
    ObjectDefineProperty(self, name, { value: undefined, writable: false, configurable: false });
  } catch {
    // 変更不可の組み込みは CSP で引き続き遮断される
  }
}

/**
 * 通常文字列リテラルとコメント中の単語だけを除外し、テンプレートリテラル内（${...}）は検査する
 * @param {string} code
 */
function containsForbiddenCode(code) {
  if (!RegExpTest.call(FORBIDDEN_TOKENS, code)) return false;
  const executable = StringReplace.call(
    code,
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
    " ",
  );
  return RegExpTest.call(FORBIDDEN_TOKENS, executable);
}

/** スクリプトから参照してよい組み込み */
const ALLOWED_GLOBALS = new MapCtor(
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
      if (key === SymbolUnscopables) return undefined;
      if (typeof key !== "string") return undefined;
      if (ObjectHasOwnProperty.call(target, key)) return target[key];
      return MapGet.call(ALLOWED_GLOBALS, key);
    },
    set: (target, key, value) => {
      if (typeof key === "string") target[key] = value;
      return true;
    },
  });
}

/**
 * 構造化複製できる値だけを残す（関数を落とし、疎配列の穴は保つ）。
 * 走査と同時に項目数と推定サイズの上限を検証し、別途 JSON.stringify する負荷を避ける。
 * @param {unknown} value
 * @param {Map<object, unknown>} [seen]
 * @param {{ items: number, bytes: number }} [budget]
 * @returns {unknown}
 */
function toPlain(value, seen = new MapCtor(), budget = { items: 0, bytes: 0 }) {
  if (++budget.items > MAX_VALUE_ITEMS) throw new ErrorCtor("textage の実行結果が大きすぎます");
  if (typeof value === "function") return undefined;
  if (value === null || value === undefined) {
    budget.bytes += 4;
    if (budget.bytes > MAX_RESULT_BYTES) throw new ErrorCtor("textage の実行結果が大きすぎます");
    return value;
  }
  if (typeof value === "string") {
    budget.bytes += value.length + 2;
    if (budget.bytes > MAX_RESULT_BYTES) throw new ErrorCtor("textage の実行結果が大きすぎます");
    return value;
  }
  if (typeof value !== "object") {
    budget.bytes += typeof value === "boolean" ? 5 : 16;
    if (budget.bytes > MAX_RESULT_BYTES) throw new ErrorCtor("textage の実行結果が大きすぎます");
    return value;
  }
  const cached = MapGet.call(seen, value);
  if (cached !== undefined) {
    budget.bytes += 8;
    if (budget.bytes > MAX_RESULT_BYTES) throw new ErrorCtor("textage の実行結果が大きすぎます");
    return cached;
  }
  if (ArrayIsArray(value)) {
    if (value.length > MAX_VALUE_ITEMS) throw new ErrorCtor("textage の実行結果が大きすぎます");
    /** @type {unknown[]} */
    const out = new ArrayCtor(value.length);
    budget.bytes += 2;
    if (budget.bytes > MAX_RESULT_BYTES) throw new ErrorCtor("textage の実行結果が大きすぎます");
    MapSet.call(seen, value, out);
    ArrayForEach.call(value, (v, i) => {
      budget.bytes += 1;
      out[i] = toPlain(v, seen, budget);
    });
    return out;
  }
  /** @type {Record<string, unknown>} */
  const out = ObjectCreate(null);
  budget.bytes += 2;
  if (budget.bytes > MAX_RESULT_BYTES) throw new ErrorCtor("textage の実行結果が大きすぎます");
  MapSet.call(seen, value, out);
  for (const [k, v] of ObjectEntries(value)) {
    if (k === "__proto__") continue;
    budget.bytes += k.length + 4;
    if (budget.bytes > MAX_RESULT_BYTES) throw new ErrorCtor("textage の実行結果が大きすぎます");
    const plain = toPlain(v, seen, budget);
    if (plain !== undefined) {
      ObjectDefineProperty(out, k, { value: plain, writable: true, enumerable: true, configurable: true });
    }
  }
  return out;
}

self.onmessage = (/** @type {MessageEvent<SandboxRequest>} */ event) => {
  const { id, scripts, preset, pick } = event.data;
  if (!NumberIsSafeInteger(id) || !ArrayIsArray(scripts) || scripts.length === 0 || scripts.length > MAX_SCRIPTS ||
      !ArrayEvery.call(scripts, (s) => typeof s === "string") || ArrayJoin.call(scripts, "\n").length > MAX_SCRIPT_BYTES ||
      !ArrayIsArray(pick) || pick.length > MAX_PICK || !ArrayEvery.call(pick, (key) => RegExpTest.call(PICK_KEY_RE, key))) {
    postMessage({ id, error: "Worker への入力が不正または大きすぎます" });
    return;
  }
  /** @type {Record<string, unknown>} */
  const store = ObjectCreate(null);
  if (preset && typeof preset === "object") {
    for (const [k, v] of ObjectEntries(preset)) {
      if (k === "__proto__") continue;
      ObjectDefineProperty(store, k, { value: v, writable: true, enumerable: true, configurable: true });
    }
  }
  const scope = createScope(store);
  /** @type {string | undefined} */
  let warning;
  try {
    for (const code of scripts) {
      if (containsForbiddenCode(code)) {
        throw new ErrorCtor("譜面スクリプトが許可されていない API を参照しています");
      }
      // with 文で未宣言の代入をすべて store に集める（Function 本体は非 strict）
      const run = new FunctionCtor("__scope", `with (__scope) {\n${code}\n}`);
      try {
        run(scope);
      } catch (e) {
        // 表示処理の途中で落ちても、それまでに代入されたデータは使える
        warning = e instanceof ErrorCtor ? e.message : StringCtor(e);
      }
    }
    /** @type {Record<string, unknown>} */
    const values = ObjectCreate(null);
    const seen = new MapCtor();
    const budget = { items: 0, bytes: warning ? warning.length + 32 : 32 };
    for (const key of pick) {
      budget.bytes += key.length + 4;
      const plain = toPlain(store[key], seen, budget);
      ObjectDefineProperty(values, key, { value: plain, writable: true, enumerable: true, configurable: true });
    }
    /** @type {SandboxResponse} */
    const res = { id, values, warning };
    postMessage(res);
  } catch (e) {
    /** @type {SandboxResponse} */
    const res = { id, error: e instanceof ErrorCtor ? e.message : StringCtor(e) };
    postMessage(res);
  }
};
