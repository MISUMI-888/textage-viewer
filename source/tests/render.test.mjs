import test from "node:test";
import assert from "node:assert/strict";
import { collectVisibleLongs, firstVisibleMeasureIndex } from "../../app/static/js/render.js";

test("firstVisibleMeasureIndex: 可視範囲に重なる最初の小節を二分探索する", () => {
  const measures = [
    { label: 0, start: 0, length: 384 },
    { label: 1, start: 384, length: 384 },
    { label: 2, start: 768, length: 288 },
    { label: 3, start: 1056, length: 384 },
  ];

  assert.equal(firstVisibleMeasureIndex([], 0), 0);
  assert.equal(firstVisibleMeasureIndex(measures, -100), 0);
  assert.equal(firstVisibleMeasureIndex(measures, 0), 0);
  assert.equal(firstVisibleMeasureIndex(measures, 384), 0);
  assert.equal(firstVisibleMeasureIndex(measures, 385), 1);
  assert.equal(firstVisibleMeasureIndex(measures, 1056), 2);
  assert.equal(firstVisibleMeasureIndex(measures, 1057), 3);
  assert.equal(firstVisibleMeasureIndex(measures, 2000), 4);
});

test("collectVisibleLongs: 長大なCN/BSSを含む配列から可視区間のみを漏れなく抽出する", () => {
  const longs = [
    { side: 0, key: 1, start: 0, end: 100, mss: false },
    { side: 0, key: 0, start: 50, end: 1500, mss: false }, // 画面をまたぐ長いBSS
    { side: 0, key: 2, start: 300, end: 400, mss: false },
    { side: 0, key: 3, start: 900, end: 1100, mss: true },
    { side: 0, key: 4, start: 1600, end: 1700, mss: false },
  ];

  assert.deepEqual(collectVisibleLongs([], 0, 500), []);
  // 800..1000 には長いBSS(50..1500)と 900..1100 のみ重なる
  assert.deepEqual(
    collectVisibleLongs(longs, 800, 1000).map((l) => l.key),
    [0, 3],
  );
  // 境界値一致（end === minTick / start === maxTick）も含まれる
  assert.deepEqual(
    collectVisibleLongs(longs, 400, 900).map((l) => l.key),
    [0, 2, 3],
  );
  // すべて範囲外
  assert.deepEqual(collectVisibleLongs(longs, 2000, 3000), []);
});
