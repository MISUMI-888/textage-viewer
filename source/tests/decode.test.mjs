import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MEASURE_LENGTH, decodeLongs, decodeMeasure } from "../../app/static/js/decode.js";

test("decodeMeasure: hex 形式と圧縮形式を正常にデコードする", () => {
  assert.deepEqual(decodeMeasure("01000200", DEFAULT_MEASURE_LENGTH), [
    { key: 0, pos: 0 },
    { key: 1, pos: 192 },
  ]);
  assert.deepEqual(decodeMeasure("#C1", DEFAULT_MEASURE_LENGTH), [
    { key: 1, pos: 0 },
    { key: 1, pos: 192 },
  ]);
  assert.deepEqual(decodeMeasure("#1AA2BA", DEFAULT_MEASURE_LENGTH), [
    { key: 1, pos: 0 },
    { key: 2, pos: 64 },
  ]);
});

test("decodeMeasure: hex 形式でノーツ数上限を超えると早期中断する", () => {
  assert.throws(
    () => decodeMeasure("01000200", DEFAULT_MEASURE_LENGTH, 1),
    /譜面のノーツ数が上限を超えています/,
  );
});

test("decodeMeasure: 圧縮形式でノーツ数上限を超えると早期中断する", () => {
  assert.throws(
    () => decodeMeasure("#C1", DEFAULT_MEASURE_LENGTH, 1),
    /譜面のノーツ数が上限を超えています/,
  );
  assert.throws(
    () => decodeMeasure("#1AA2BA", DEFAULT_MEASURE_LENGTH, 1),
    /譜面のノーツ数が上限を超えています/,
  );
});

test("decodeLongs: 正常なロングノーツをデコードする", () => {
  const source = [undefined, [[1, 0, 10, 3], [2, 20, 10, 3]]];
  assert.deepEqual(decodeLongs(source, 0, [0, 0], 1, 1), [
    { side: 0, key: 1, start: 0, end: 30, mss: false },
    { side: 0, key: 2, start: 60, end: 90, mss: false },
  ]);
});

test("decodeLongs: ロングノーツ数上限を超えると早期中断する", () => {
  const closed = [undefined, [[1, 0, 10, 3], [2, 20, 10, 3]]];
  assert.throws(
    () => decodeLongs(closed, 0, [0, 0], 1, 1, 1),
    /ロングノーツ数が上限を超えています/,
  );

  const unclosed = [undefined, [[1, 0, 10, 1], [2, 20, 10, 1]]];
  assert.throws(
    () => decodeLongs(unclosed, 0, [0, 0], 1, 1, 1),
    /ロングノーツ数が上限を超えています/,
  );
});
