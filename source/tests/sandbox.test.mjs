import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const workerCode = fs.readFileSync(new URL("../../app/static/js/sandbox-worker.js", import.meta.url), "utf8");

function createSandbox() {
  /** @type {unknown[]} */
  const messages = [];
  /** @type {Record<string, unknown>} */
  const sandboxSelf = {
    postMessage(msg) {
      messages.push(msg);
    },
    onmessage: null,
  };
  const context = vm.createContext({
    self: sandboxSelf,
  });
  vm.runInContext(workerCode, context, { filename: "sandbox-worker.js" });
  return {
    sandboxSelf,
    messages,
    /**
     * @param {{ id: number, scripts: string[], preset?: Record<string, unknown>, pick: string[] }} data
     */
    run(data) {
      messages.length = 0;
      sandboxSelf.onmessage({ data: { preset: {}, ...data } });
      assert.equal(messages.length, 1);
      return /** @type {{ id: number, values?: Record<string, unknown>, warning?: string, error?: string }} */ (messages[0]);
    },
  };
}

test("sandbox-worker: 通常のスクリプト実行と pick 抽出が動作する", () => {
  const sb = createSandbox();
  const res = sb.run({
    id: 1,
    scripts: ['a = 42; b = "fetch"; // constructor\n/* postMessage */'],
    pick: ["a", "b"],
  });
  assert.equal(res.error, undefined);
  assert.equal(res.values?.a, 42);
  assert.equal(res.values?.b, "fetch");
});

test("sandbox-worker: 巨大疎配列の長さ超過を拒否する", () => {
  const sb = createSandbox();
  const res = sb.run({
    id: 2,
    scripts: ["a = []; a.length = 2000001;"],
    pick: ["a"],
  });
  assert.match(String(res.error), /大きすぎます/);
});

test("sandbox-worker: __proto__ キーを無視し null プロトタイプで返す", () => {
  const sb = createSandbox();
  const res = sb.run({
    id: 3,
    scripts: [
      'var raw = Object.create(null); Object.defineProperty(raw, "__proto__", { value: { polluted: true }, enumerable: true }); raw.ok = 1; obj = raw;',
    ],
    pick: ["obj"],
  });
  assert.equal(res.error, undefined);
  assert.equal(Object.getPrototypeOf(res.values), null);
  const obj = /** @type {Record<string, unknown>} */ (res.values?.obj);
  assert.equal(Object.getPrototypeOf(obj), null);
  assert.equal(obj.ok, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(obj, "__proto__"), false);
  assert.equal(({}).polluted, undefined);
});

test("sandbox-worker: テンプレートリテラル ${...} 内の禁止語を検出して拒否する", () => {
  const sb = createSandbox();
  const res = sb.run({
    id: 4,
    scripts: ["x = `${fetch}`;"],
    pick: ["x"],
  });
  assert.match(String(res.error), /許可されていない API/);
});

test("sandbox-worker: スクリプトによる組み込み破壊後も退避済み参照で応答する", () => {
  const sb = createSandbox();
  // 実行直前に postMessage を差し替えても、退避済みの束縛参照が使われることを確認する
  sb.sandboxSelf.postMessage = () => {
    throw new Error("replaced postMessage should not be called");
  };
  const res = sb.run({
    id: 5,
    scripts: [
      "Object.entries = function() { return []; };",
      "Object.create = function() { return {}; };",
      "Object.defineProperty = function() { throw new Error('broken'); };",
      "Array.isArray = function() { return false; };",
      "Array.prototype.forEach = function() {};",
      "Map.prototype.get = function() { throw new Error('broken'); };",
      "Map.prototype.set = function() { throw new Error('broken'); };",
      "data = { ok: 123, arr: [1, 2] };",
    ],
    pick: ["data"],
  });
  assert.equal(res.error, undefined);
  const data = /** @type {{ ok: number, arr: number[] }} */ (res.values?.data);
  assert.equal(data.ok, 123);
  assert.deepEqual([...data.arr], [1, 2]);
});
