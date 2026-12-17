// @ts-check
// ハイスピード・緑数字・白数字の換算（フローティングハイスピード準拠）
//
// 緑数字 = ノーツが見えている時間（1/600 秒単位）
//        = GN_CONSTANT × (1000 − 白数字 − LIFT) / 1000 / (BPM × HS)
// 白数字・LIFT・HIDDEN+ はレーン全体を 1000 とした長さ。

export const GN_CONSTANT = 174728;
export const HS_MIN = 0.5;
export const HS_MAX = 10;
export const LANE_UNITS = 1000;

/** レーン全体（1000）を流れる拍数。HS=1 で約 4.85 拍 */
export const BEATS_PER_LANE_AT_HS1 = GN_CONSTANT / 600 / 60;

/** @typedef {import("./types.js").LaneCover} LaneCover */

/** @param {LaneCover} c */
export const effectiveSudden = (c) => (c.suddenOn ? c.sudden : 0);
/** @param {LaneCover} c */
export const effectiveHidden = (c) => (c.hiddenOn ? c.hidden : 0);
/** @param {LaneCover} c */
export const effectiveLift = (c) => (c.liftOn ? c.lift : 0);

/**
 * @param {number} hs
 * @param {number} bpm
 * @param {LaneCover} cover
 */
export function greenNumber(hs, bpm, cover) {
  const visible = LANE_UNITS - effectiveSudden(cover) - effectiveLift(cover);
  return (GN_CONSTANT * visible) / LANE_UNITS / (bpm * hs);
}

/**
 * 緑数字から HS を求め、0.01 単位に丸める
 * @param {number} gn
 * @param {number} bpm
 * @param {LaneCover} cover
 */
export function hsForGreen(gn, bpm, cover) {
  const visible = LANE_UNITS - effectiveSudden(cover) - effectiveLift(cover);
  return clampHs((GN_CONSTANT * visible) / LANE_UNITS / (bpm * gn));
}

/** @param {number} hs */
export function clampHs(hs) {
  if (!Number.isFinite(hs)) return 1;
  return Math.round(Math.min(HS_MAX, Math.max(HS_MIN, hs)) * 100) / 100;
}

/**
 * 白数字・LIFT・HIDDEN+ をそれぞれ 0〜1000 に収め、合計がレーンを超えないようにする
 * @param {LaneCover} c
 * @returns {LaneCover}
 */
export function normalizeCover(c) {
  /** @param {number} v */
  const clamp = (v) => Math.round(Math.min(LANE_UNITS, Math.max(0, Number.isFinite(v) ? v : 0)));
  const lift = Math.min(clamp(c.lift), 900);
  const sudden = Math.min(clamp(c.sudden), LANE_UNITS - lift - 50);
  const hidden = Math.min(clamp(c.hidden), LANE_UNITS - lift - 50);
  return { ...c, lift, sudden, hidden };
}

/** 緑数字（1/600 秒）をミリ秒に */
/** @param {number} gn */
export const greenToMs = (gn) => (gn * 1000) / 600;
