import test from "node:test";
import assert from "node:assert/strict";
import {
  CLAP_LOOKAHEAD_SEC,
  MAX_CLAP_DT_SEC,
  collectScratchTicks,
  collectPassedTicks,
  computeClapOffsets,
  clampClapVolume,
  createClapPlayer,
} from "../../app/static/js/clap.js";

test("collectScratchTicks: 皿と BSS/MSS の端点を抽出し昇順・重複排除する", () => {
  const placement = {
    notes: [
      { side: 0, key: 1, tick: 48 },
      { side: 0, key: 0, tick: 192 },
      { side: 1, key: 0, tick: 192 },
      { side: 1, key: 7, tick: 240 },
      { side: 0, key: 0, tick: 96 },
    ],
    longs: [
      { side: 0, key: 2, start: 100, end: 200, mss: false },
      { side: 0, key: 0, start: 288, end: 480, mss: false },
      { side: 1, key: 0, start: 480, end: 576, mss: true },
    ],
    laneLabels: ["1234567", "1234567"],
  };

  assert.deepEqual(collectScratchTicks(placement), [96, 192, 288, 480, 576]);
});

test("collectScratchTicks: 皿が存在しない場合は空配列を返す", () => {
  const placement = {
    notes: [{ side: 0, key: 3, tick: 96 }],
    longs: [{ side: 1, key: 5, start: 192, end: 384, mss: false }],
    laneLabels: ["1234567", "1234567"],
  };

  assert.deepEqual(collectScratchTicks(placement), []);
});

test("collectPassedTicks: 通常フレーム・境界・連皿・逆シーク・空配列を正しく扱う", () => {
  const ticks = [96, 120, 144, 192, 288];

  // 通常フレーム: prevTick < t <= nextTick
  assert.deepEqual(collectPassedTicks(ticks, 96, 144), [120, 144]);
  // includeStart=true: prevTick <= t <= nextTick
  assert.deepEqual(collectPassedTicks(ticks, 96, 144, true), [96, 120, 144]);
  // 停止中（同一 tick）
  assert.deepEqual(collectPassedTicks(ticks, 96, 96), []);
  assert.deepEqual(collectPassedTicks(ticks, 96, 96, true), [96]);
  // 同一フレーム内の連皿複数通過
  assert.deepEqual(collectPassedTicks(ticks, 100, 300), [120, 144, 192, 288]);
  // 逆方向シーク
  assert.deepEqual(collectPassedTicks(ticks, 200, 100), []);
  assert.deepEqual(collectPassedTicks(ticks, 200, 100, true), []);
  // 空配列
  assert.deepEqual(collectPassedTicks([], 0, 500), []);
  assert.deepEqual(collectPassedTicks([], 0, 500, true), []);
});

function assertOffsetsClose(actual, expected, eps = 1e-12) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(
      Math.abs(actual[i] - expected[i]) <= eps,
      `index ${i}: expected ${expected[i]}, got ${actual[i]}`,
    );
  }
}

test("定数: CLAP_LOOKAHEAD_SEC と MAX_CLAP_DT_SEC", () => {
  assert.equal(CLAP_LOOKAHEAD_SEC, 0.05);
  assert.equal(MAX_CLAP_DT_SEC, 0.25);
});

test("computeClapOffsets: 再生速度ごとの算出と 0..CLAP_LOOKAHEAD_SEC クランプ", () => {
  const timeAt = (tick) => tick / 100;
  const ticks = [90, 100, 103, 120];
  const currentTime = 1.0;

  // 1.0x: raw = [-0.1, 0, 0.03, 0.2] -> [0, 0, 0.03, 0.05]
  assertOffsetsClose(
    computeClapOffsets(ticks, currentTime, 1.0, timeAt),
    [0, 0, 0.03, CLAP_LOOKAHEAD_SEC],
  );

  // 0.75x: 0.03 / 0.75 = 0.04
  assertOffsetsClose(
    computeClapOffsets([103], currentTime, 0.75, timeAt),
    [0.04],
  );

  // 1.5x: 0.03 / 1.5 = 0.02
  assertOffsetsClose(
    computeClapOffsets([103], currentTime, 1.5, timeAt),
    [0.02],
  );

  // maxOffsetSec カスタム上限
  assertOffsetsClose(
    computeClapOffsets([160], currentTime, 1.0, timeAt, 0.5),
    [0.5],
  );

  // 無効な rate は 1 として扱う
  assertOffsetsClose(
    computeClapOffsets([103], currentTime, 0, timeAt),
    [0.03],
  );
  assertOffsetsClose(
    computeClapOffsets([103], currentTime, Number.NaN, timeAt),
    [0.03],
  );
});

test("先読みスケジューリング: 連続フレームで重複・取りこぼしゼロかつ判定ライン到達ジャスト発音", () => {
  const timeAt = (tick) => tick / 100;
  const tickAt = (time) => time * 100;
  const endTick = 20;
  const rate = 1.25;
  const scratchTicks = [0, 2, 6, 9, 15];
  const frameTimes = [0, 0.016, 0.032, 0.048, 0.064, 0.08, 0.096, 0.112, 0.128, 0.144, 0.16];

  let scheduledUntil = 0;
  let needIncludeStart = true;
  const scheduled = [];

  for (const frameWallTime of frameTimes) {
    const nowTime = frameWallTime * rate;
    const horizonTick = Math.min(endTick, tickAt(nowTime + CLAP_LOOKAHEAD_SEC * rate));
    const passed = collectPassedTicks(scratchTicks, scheduledUntil, horizonTick, needIncludeStart);
    const offsets = computeClapOffsets(passed, nowTime, rate, timeAt, CLAP_LOOKAHEAD_SEC);
    for (let i = 0; i < passed.length; i++) {
      scheduled.push({ tick: passed[i], playAtWallTime: frameWallTime + offsets[i] });
    }
    scheduledUntil = Math.max(scheduledUntil, horizonTick);
    needIncludeStart = false;
  }

  assert.deepEqual(scheduled.map((s) => s.tick), scratchTicks);
  for (const item of scheduled) {
    const expectedWallTime = timeAt(item.tick) / rate;
    assert.ok(
      Math.abs(item.playAtWallTime - expectedWallTime) <= 1e-12,
      `tick ${item.tick}: expected ${expectedWallTime}, got ${item.playAtWallTime}`,
    );
  }
});

test("createClapPlayer: AudioContext 非対応環境で安全動作する", async () => {
  const originalAudioContext = globalThis.AudioContext;
  delete globalThis.AudioContext;
  try {
    const player = createClapPlayer("audio/scratch-clap.wav");
    assert.equal(player.isReady(), false);
    assert.equal(player.hasError(), false);
    const unlocked = await player.unlock();
    assert.equal(unlocked, false);
    assert.equal(player.isReady(), false);
    assert.doesNotThrow(() => player.stopScheduled());
    assert.doesNotThrow(() => player.setVolume(50));
    assert.doesNotThrow(() => player.playAt(0.01));
  } finally {
    if (originalAudioContext !== undefined) {
      globalThis.AudioContext = originalAudioContext;
    }
  }
});

test("clampClapVolume: 範囲外・小数・非有限値を正規化する", () => {
  assert.equal(clampClapVolume(-10), 0);
  assert.equal(clampClapVolume(0), 0);
  assert.equal(clampClapVolume(42.4), 42);
  assert.equal(clampClapVolume(42.5), 43);
  assert.equal(clampClapVolume(100), 100);
  assert.equal(clampClapVolume(150), 100);
  assert.equal(clampClapVolume(Number.NaN), 80);
  assert.equal(clampClapVolume(Number.POSITIVE_INFINITY), 80);
  assert.equal(clampClapVolume(Number.NEGATIVE_INFINITY), 80);
});
