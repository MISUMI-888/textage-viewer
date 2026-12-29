// @ts-check
// Canvas に譜面を描く。判定ラインを基準に、tick 差 × 1tick あたりのピクセル数で上へ並べる。

import { TICKS_PER_BEAT } from "./decode.js";
import { BEATS_PER_LANE_AT_HS1, LANE_UNITS, effectiveHidden, effectiveLift, effectiveSudden } from "./speed.js";

/** @typedef {import("./types.js").Chart} Chart */
/** @typedef {import("./types.js").Placement} Placement */
/** @typedef {import("./types.js").LaneCover} LaneCover */
/** @typedef {import("./types.js").Side} Side */
/** @typedef {import("./types.js").Note} Note */

/**
 * @typedef {object} Lane
 * @property {Side} side
 * @property {number} key
 * @property {number} x
 * @property {number} w
 */

/** @typedef {"red-belt" | "happy-sky"} Skin */

/**
 * @typedef {object} ViewState
 * @property {Chart} chart
 * @property {Placement} placement
 * @property {number} tick 判定ラインの位置
 * @property {number} hs
 * @property {LaneCover} cover
 * @property {"1P" | "2P"} spSide
 * @property {(tick: number) => number} bpmAt
 * @property {boolean} showBpm BPM 変化の線と数値を描くか
 * @property {Skin} [skin]
 */

/**
 * @typedef {object} SkinPalette
 * @property {string} bg
 * @property {string} laneWhite
 * @property {string} laneBlack
 * @property {string} laneScratch
 * @property {string} divider
 * @property {string} measure
 * @property {string} beat
 * @property {string} bpm
 * @property {string} judge
 * @property {string} noteWhite
 * @property {string} noteBlack
 * @property {string} noteScratch
 * @property {string} cover
 * @property {string} coverEdge
 * @property {string} coverText
 * @property {string} label
 * @property {string} mss
 * @property {string} accent
 * @property {string} accentHi
 * @property {string} progress
 * @property {[string, string, string, string]} pillarGrad
 * @property {string} pillarInner
 * @property {string} pillarSlit
 * @property {string} pillarJointHi
 * @property {[string, string, string, string]} deckGrad
 * @property {string} ttRing
 * @property {string} ttRingHit
 * @property {string} ttMark
 */

/** @type {Record<Skin, SkinPalette>} */
const SKINS = {
  "red-belt": {
    bg: "#050507",
    laneWhite: "#0b0b0f",
    laneBlack: "#17181e",
    laneScratch: "#120a0c",
    divider: "#2c2e36",
    measure: "#585c68",
    beat: "#1f2128",
    bpm: "#16d8ff",
    judge: "#f80000",
    noteWhite: "#f0f2f6",
    noteBlack: "#1468ff",
    noteScratch: "#f80000",
    cover: "#1a1b20",
    coverEdge: "#d81412",
    coverText: "#e0e4ec",
    label: "#a4aab6",
    mss: "#d588ff",
    accent: "#d81412",
    accentHi: "#ff4848",
    progress: "#ff9428",
    pillarGrad: ["#18191e", "#4c4e56", "#2a2c32", "#5e606a"],
    pillarInner: "#9ca2ae",
    pillarSlit: "#08090c",
    pillarJointHi: "#7a7e8a",
    deckGrad: ["#3e4048", "#24262c", "#15161a", "#0c0d10"],
    ttRing: "#d81412",
    ttRingHit: "#ff5252",
    ttMark: "#d81412",
  },
  "happy-sky": {
    bg: "#050608",
    laneWhite: "#08080a",
    laneBlack: "#121316",
    laneScratch: "#0e0e11",
    divider: "#26282e",
    measure: "#525662",
    beat: "#1a1c22",
    bpm: "#38ecff",
    judge: "#f81414",
    noteWhite: "#f4f8ff",
    noteBlack: "#2094ff",
    noteScratch: "#ff2020",
    cover: "#0e244c",
    coverEdge: "#38a4ff",
    coverText: "#e8f6ff",
    label: "#a8d2ff",
    mss: "#d588ff",
    accent: "#ff8c00",
    accentHi: "#ffc44c",
    progress: "#ff9214",
    pillarGrad: ["#082c78", "#2684ff", "#0e4ec2", "#8ad0ff"],
    pillarInner: "#d8f0ff",
    pillarSlit: "#041028",
    pillarJointHi: "#84c8ff",
    deckGrad: ["#2888ff", "#0e50c4", "#082e7e", "#041640"],
    ttRing: "#38a4ff",
    ttRingHit: "#ffaa30",
    ttMark: "#ff8c00",
  },
};

const BASE = { scratch: 54, white: 34, black: 28, sideGap: 44, gutter: 92 };
const DECK_BOTTOM_PAD = 8;

/** @param {number} key */
const isBlack = (key) => key === 2 || key === 4 || key === 6;

/**
 * @param {"SP" | "DP"} style
 * @param {"1P" | "2P"} spSide
 * @param {number} scale
 * @returns {{ lanes: Lane[], width: number }}
 */
export function layoutLanes(style, spSide, scale) {
  /** @type {Lane[]} */
  const lanes = [];
  let x = 0;
  /** @param {Side} side @param {number} key */
  const add = (side, key) => {
    const w = (key === 0 ? BASE.scratch : isBlack(key) ? BASE.black : BASE.white) * scale;
    lanes.push({ side, key, x, w });
    x += w;
  };
  const keys = [1, 2, 3, 4, 5, 6, 7];
  if (style === "SP") {
    if (spSide === "1P") add(0, 0);
    keys.forEach((k) => add(0, k));
    if (spSide === "2P") add(0, 0);
  } else {
    add(0, 0);
    keys.forEach((k) => add(0, k));
    x += BASE.sideGap * scale;
    keys.forEach((k) => add(1, k));
    add(1, 0);
  }
  return { lanes, width: x };
}

/** @param {"SP" | "DP"} style */
export function naturalWidth(style) {
  return layoutLanes(style, "1P", 1).width + BASE.gutter * 2;
}

/**
 * @param {number} width
 * @param {"SP" | "DP"} style
 */
const laneScale = (width, style) => Math.min(1.8, Math.max(0.5, width / naturalWidth(style)));

/** @param {number} scale */
const deckHeight = (scale) => Math.round(62 * Math.min(scale, 1.35));

/** @param {number} scale */
const pillarWidth = (scale) => Math.max(10, Math.round(14 * Math.min(scale, 1.35)));

/**
 * @typedef {object} SeekTrack
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 * @property {number} trackTop
 * @property {number} trackH
 * @property {number} markerH
 */

/**
 * 鍵盤・ターンテーブル領域を除いたレーン領域の高さ
 * @param {number} width
 * @param {number} height
 * @param {"SP" | "DP"} style
 */
export function laneHeight(width, height, style) {
  const scale = laneScale(width, style);
  return Math.max(120, height - deckHeight(scale) - DECK_BOTTOM_PAD);
}

/**
 * スライドマーカー（シークバー）が有効なピラーの領域を返す
 * SP 1P は左のみ、SP 2P は右のみ、DP は左右両方
 * @param {number} width
 * @param {number} height
 * @param {"SP" | "DP"} style
 * @param {"1P" | "2P"} spSide
 * @returns {SeekTrack[]}
 */
export function seekTracks(width, height, style, spSide) {
  const scale = laneScale(width, style);
  const { width: lanesWidth } = layoutLanes(style, spSide, scale);
  const left = Math.round((width - lanesWidth) / 2);
  const pillarW = pillarWidth(scale);
  const H = laneHeight(width, height, style);
  const trackTop = 20;
  const trackH = Math.max(20, H - 44);
  const markerH = Math.max(12, Math.round(pillarW * 1.1));
  const hitPad = 4;
  /** @type {SeekTrack[]} */
  const tracks = [];
  const showLeft = style === "DP" || spSide === "1P";
  const showRight = style === "DP" || spSide === "2P";
  if (showLeft) {
    tracks.push({ x: left - pillarW - hitPad, y: 0, w: pillarW + hitPad * 2, h: H, trackTop, trackH, markerH });
  }
  if (showRight) {
    tracks.push({ x: left + lanesWidth - hitPad, y: 0, w: pillarW + hitPad * 2, h: H, trackTop, trackH, markerH });
  }
  return tracks;
}

/**
 * tick で整列済みの配列から、範囲の先頭を二分探索する
 * @param {readonly { tick: number }[]} arr
 * @param {number} tick
 */
function lowerBound(arr, tick) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].tick < tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * 終端が minTick 以上となる最初の小節の添字を二分探索する
 * @param {readonly import("./types.js").Measure[]} measures
 * @param {number} minTick
 */
export function firstVisibleMeasureIndex(measures, minTick) {
  let lo = 0;
  let hi = measures.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (measures[mid].start + measures[mid].length < minTick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** @type {WeakMap<readonly import("./types.js").LongNote[], number>} */
const maxLongSpanCache = new WeakMap();

/**
 * start 昇順のロングノーツ配列から [minTick, maxTick] に重なる要素だけを抽出する
 * @param {readonly import("./types.js").LongNote[]} longs
 * @param {number} minTick
 * @param {number} maxTick
 * @returns {import("./types.js").LongNote[]}
 */
export function collectVisibleLongs(longs, minTick, maxTick) {
  if (longs.length === 0) return [];
  let maxSpan = maxLongSpanCache.get(longs);
  if (maxSpan === undefined) {
    maxSpan = 0;
    for (let i = 0; i < longs.length; i++) {
      const span = longs[i].end - longs[i].start;
      if (span > maxSpan) maxSpan = span;
    }
    maxLongSpanCache.set(longs, maxSpan);
  }
  const searchStart = minTick - maxSpan;
  let lo = 0;
  let hi = longs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (longs[mid].start < searchStart) lo = mid + 1;
    else hi = mid;
  }
  /** @type {import("./types.js").LongNote[]} */
  const visible = [];
  for (let i = lo; i < longs.length; i++) {
    const l = longs[i];
    if (l.start > maxTick) break;
    if (l.end >= minTick) visible.push(l);
  }
  return visible;
}

/**
 * @param {number} H レーン全体の高さ
 * @param {number} hs
 */
export const pxPerTick = (H, hs) => (H * hs) / (BEATS_PER_LANE_AT_HS1 * TICKS_PER_BEAT);

/**
 * @param {Side} side
 * @param {number} key
 */
const slotOf = (side, key) => (side << 3) | key;

/**
 * 判定ライン付近で点灯させるキーの 16bit ビットマスクを返す
 * @param {readonly Note[]} notes
 * @param {readonly import("./types.js").LongNote[]} visibleLongs
 * @param {number} tick
 * @returns {number}
 */
function collectActiveMask(notes, visibleLongs, tick) {
  let mask = 0;
  const hitWindow = 18;
  for (let i = lowerBound(notes, tick - hitWindow); i < notes.length && notes[i].tick <= tick + hitWindow; i++) {
    const n = notes[i];
    mask |= 1 << slotOf(n.side, n.key);
  }
  for (let i = 0; i < visibleLongs.length; i++) {
    const l = visibleLongs[i];
    if (l.start - hitWindow <= tick && tick <= l.end + hitWindow) {
      mask |= 1 << slotOf(l.side, l.key);
    }
  }
  return mask;
}

/**
 * @typedef {object} SideSpan
 * @property {Side} side
 * @property {number} x
 * @property {number} w
 */

/**
 * @typedef {object} StaticLayerCache
 * @property {string} key
 * @property {HTMLCanvasElement | null} canvas
 * @property {number} scale
 * @property {Lane[]} lanes
 * @property {(Lane | undefined)[]} laneBySlot
 * @property {number} lanesWidth
 * @property {number} left
 * @property {number} deckH
 * @property {number} pillarW
 * @property {number} H
 * @property {SideSpan[]} sideSpans
 * @property {string[]} keyTexts
 */

/** @type {StaticLayerCache | null} */
let staticCache = null;

/** Web フォント読込完了時などに静的レイヤーキャッシュを破棄する */
export function invalidateStaticCache() {
  staticCache = null;
}

/**
 * @param {readonly string[]} laneLabels
 * @param {Side} side
 * @param {number} key
 */
function keyTextFor(laneLabels, side, key) {
  const sideLabel = laneLabels[side] ?? "";
  if (/^[1-7]{7}$/.test(sideLabel)) return sideLabel.charAt(key - 1);
  if (sideLabel === "S-RANDOM") return "S";
  if (sideLabel === "H-RANDOM") return "H";
  return "";
}

/**
 * 静的クローム（背景・レーン下地・区切り線・左右/中央ピラー本体・未点灯デッキ）を構築・再利用する
 * @param {number} width
 * @param {number} height
 * @param {number} dpr
 * @param {"SP" | "DP"} style
 * @param {"1P" | "2P"} spSide
 * @param {Skin} skinName
 * @param {SkinPalette} pal
 * @param {readonly string[]} laneLabels
 * @returns {StaticLayerCache}
 */
function getStaticLayer(width, height, dpr, style, spSide, skinName, pal, laneLabels) {
  const labelKey = laneLabels.join("|");
  const key = `${width}x${height}@${dpr}|${style}|${spSide}|${skinName}|${labelKey}`;
  if (staticCache && staticCache.key === key) {
    return staticCache;
  }

  const scale = laneScale(width, style);
  const { lanes, width: lanesWidth } = layoutLanes(style, spSide, scale);
  const left = Math.round((width - lanesWidth) / 2);
  const deckH = deckHeight(scale);
  const pillarW = pillarWidth(scale);
  const H = Math.max(120, height - deckH - DECK_BOTTOM_PAD);

  /** @type {(Lane | undefined)[]} */
  const laneBySlot = new Array(16);
  /** @type {string[]} */
  const keyTexts = new Array(lanes.length);
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    laneBySlot[slotOf(lane.side, lane.key)] = lane;
    keyTexts[i] = lane.key === 0 ? "" : keyTextFor(laneLabels, lane.side, lane.key);
  }

  /** @type {SideSpan[]} */
  const sideSpans = [];
  for (let s = 0; s <= 1; s++) {
    let first = null;
    let last = null;
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i].side === s) {
        if (!first) first = lanes[i];
        last = lanes[i];
      }
    }
    if (first && last) {
      sideSpans.push({
        side: /** @type {Side} */ (s),
        x: left + first.x,
        w: last.x + last.w - first.x,
      });
    }
  }

  /** @type {HTMLCanvasElement | null} */
  let canvas = null;
  if (typeof document !== "undefined") {
    canvas = staticCache?.canvas ?? document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const sctx = canvas.getContext("2d");
    if (sctx) {
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawStaticChrome(sctx, width, height, left, lanesWidth, H, deckH, pillarW, lanes, sideSpans, keyTexts, pal);
    } else {
      canvas = null;
    }
  }

  staticCache = {
    key,
    canvas,
    scale,
    lanes,
    laneBySlot,
    lanesWidth,
    left,
    deckH,
    pillarW,
    H,
    sideSpans,
    keyTexts,
  };
  return staticCache;
}

/**
 * 毎フレーム変化しない背景・レーン・ピラー本体・未点灯鍵盤デッキを描く
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width
 * @param {number} height
 * @param {number} left
 * @param {number} lanesWidth
 * @param {number} H
 * @param {number} deckH
 * @param {number} pillarW
 * @param {readonly Lane[]} lanes
 * @param {readonly SideSpan[]} sideSpans
 * @param {readonly string[]} keyTexts
 * @param {SkinPalette} pal
 */
function drawStaticChrome(ctx, width, height, left, lanesWidth, H, deckH, pillarW, lanes, sideSpans, keyTexts, pal) {
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, width, height);

  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    ctx.fillStyle = lane.key === 0 ? pal.laneScratch : isBlack(lane.key) ? pal.laneBlack : pal.laneWhite;
    ctx.fillRect(left + lane.x, 0, lane.w, H);
    ctx.fillStyle = pal.divider;
    ctx.fillRect(left + lane.x, 0, 1, H);
  }
  ctx.fillStyle = pal.divider;
  for (let i = 0; i < sideSpans.length; i++) {
    const span = sideSpans[i];
    ctx.fillRect(span.x + span.w - 1, 0, 1, H);
  }

  const frameH = H + deckH;
  drawSidePillarBase(ctx, left - pillarW, 0, pillarW, frameH, H, "left", pal);
  drawSidePillarBase(ctx, left + lanesWidth, 0, pillarW, frameH, H, "right", pal);
  if (sideSpans.length === 2) {
    const gapX = sideSpans[0].x + sideSpans[0].w;
    const gapW = sideSpans[1].x - gapX;
    drawCenterPillar(ctx, gapX, 0, gapW, frameH, H, pal);
  }

  // デッキ土台と未点灯の鍵盤（点灯時のみ動的フレームで上書きする）
  drawKeyDeckBase(ctx, left, H, deckH, lanes, sideSpans, keyTexts, pal);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width CSS ピクセル
 * @param {number} height CSS ピクセル
 * @param {ViewState} view
 */
export function draw(ctx, width, height, view) {
  if (width <= 0 || height <= 0) return;
  const { chart, placement, cover } = view;
  const skinName = view.skin ?? "red-belt";
  const pal = SKINS[skinName] ?? SKINS["red-belt"];
  const dpr = ctx.getTransform().a || (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const layer = getStaticLayer(width, height, dpr, chart.style, view.spSide, skinName, pal, placement.laneLabels);
  const { scale, lanes, laneBySlot, lanesWidth, left, deckH, pillarW, H, sideSpans, keyTexts } = layer;

  if (layer.canvas) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer.canvas, 0, 0);
    ctx.restore();
  } else {
    drawStaticChrome(ctx, width, height, left, lanesWidth, H, deckH, pillarW, lanes, sideSpans, keyTexts, pal);
  }

  const judgeY = H * (1 - effectiveLift(cover) / LANE_UNITS);
  const ppt = pxPerTick(H, view.hs);
  const y = (/** @type {number} */ tick) => judgeY - (tick - view.tick) * ppt;
  const minTick = view.tick - 8 / ppt;
  const maxTick = view.tick + judgeY / ppt + 8 / ppt;
  const hitWindow = 18;
  const visibleLongs = collectVisibleLongs(
    placement.longs,
    Math.min(minTick, view.tick - hitWindow),
    Math.max(maxTick, view.tick + hitWindow),
  );
  const activeMask = collectActiveMask(placement.notes, visibleLongs, view.tick);

  // 点灯中のキービームのみ描く（グラデーションは種類ごとに1回だけ生成）
  if (activeMask !== 0) {
    const beamH = Math.min(judgeY, Math.round(130 * Math.min(scale, 1.3)));
    const beamTop = judgeY - beamH;
    /** @type {CanvasGradient | null} */
    let scratchBeam = null;
    /** @type {CanvasGradient | null} */
    let keyBeam = null;
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i];
      if ((activeMask & (1 << slotOf(lane.side, lane.key))) === 0) continue;
      if (lane.key === 0) {
        if (!scratchBeam) {
          scratchBeam = ctx.createLinearGradient(0, beamTop, 0, judgeY);
          scratchBeam.addColorStop(0, "rgba(248, 0, 0, 0)");
          scratchBeam.addColorStop(1, "rgba(248, 0, 0, 0.36)");
        }
        ctx.fillStyle = scratchBeam;
      } else {
        if (!keyBeam) {
          keyBeam = ctx.createLinearGradient(0, beamTop, 0, judgeY);
          keyBeam.addColorStop(0, "rgba(40, 177, 255, 0)");
          keyBeam.addColorStop(1, "rgba(40, 177, 255, 0.32)");
        }
        ctx.fillStyle = keyBeam;
      }
      const lx = left + lane.x;
      ctx.fillRect(lx, beamTop, lane.w, beamH);
      ctx.fillStyle = pal.divider;
      ctx.fillRect(lx, beamTop, 1, beamH);
    }
    ctx.fillStyle = pal.divider;
    for (let i = 0; i < sideSpans.length; i++) {
      const span = sideSpans[i];
      ctx.fillRect(span.x + span.w - 1, beamTop, 1, beamH);
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, judgeY);
  ctx.clip();

  // 拍線・小節線（可視先頭から二分探索で開始）
  // 小節番号と BPM 変化の数値（以前の 2.5 倍の大きさ）
  ctx.font = `700 ${Math.round(27.5 * Math.min(scale, 1.2))}px "HappySkyMono", ui-monospace, "SF Mono", Consolas, monospace`;
  ctx.textBaseline = "middle";
  const measures = chart.measures;
  for (let i = firstVisibleMeasureIndex(measures, minTick); i < measures.length; i++) {
    const m = measures[i];
    if (m.start > maxTick) break;
    ctx.fillStyle = pal.beat;
    for (let t = m.start + TICKS_PER_BEAT; t < m.start + m.length; t += TICKS_PER_BEAT) {
      const by = Math.round(y(t));
      for (let s = 0; s < sideSpans.length; s++) {
        ctx.fillRect(sideSpans[s].x, by, sideSpans[s].w, 1);
      }
    }
    const my = Math.round(y(m.start));
    ctx.fillStyle = pal.measure;
    for (let s = 0; s < sideSpans.length; s++) {
      ctx.fillRect(sideSpans[s].x, my, sideSpans[s].w, 1);
    }
    ctx.fillStyle = pal.label;
    ctx.textAlign = "right";
    ctx.fillText(String(m.label), left - pillarW - 8, my);
  }

  // BPM 変化（可視先頭から二分探索で開始）
  if (view.showBpm) {
    ctx.textAlign = "left";
    ctx.fillStyle = pal.bpm;
    const bpmChanges = chart.bpmChanges;
    for (let i = lowerBound(bpmChanges, minTick); i < bpmChanges.length; i++) {
      const c = bpmChanges[i];
      if (c.tick > maxTick) break;
      const by = Math.round(y(c.tick));
      for (let s = 0; s < sideSpans.length; s++) {
        ctx.fillRect(sideSpans[s].x, by - 1, sideSpans[s].w, 2);
      }
      ctx.fillText(formatBpm(c.bpm), left + lanesWidth + pillarW + 8, by);
    }
  }

  // CN / BSS の胴体（可視範囲の配列のみ走査）
  for (let i = 0; i < visibleLongs.length; i++) {
    const l = visibleLongs[i];
    if (l.end < minTick || l.start > maxTick) continue;
    const lane = laneBySlot[slotOf(l.side, l.key)];
    if (!lane) continue;
    const top = y(l.end);
    const bottom = y(l.start);
    const bw = lane.w * 0.62;
    const bx = left + lane.x + (lane.w - bw) / 2;
    const base = l.key === 0 ? pal.noteScratch : isBlack(l.key) ? pal.noteBlack : pal.noteWhite;
    ctx.globalAlpha = chart.hellCharge ? 0.65 : 0.55;
    ctx.fillStyle = base;
    ctx.fillRect(bx, top, bw, bottom - top);
    ctx.globalAlpha = 1;
    if (chart.hellCharge) {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = pal.bg;
      for (let sy = top + 6; sy < bottom; sy += 12) ctx.fillRect(bx, sy, bw, 2);
      ctx.globalAlpha = 1;
    }
    if (l.mss) {
      ctx.strokeStyle = pal.mss;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, top, bw, bottom - top);
    }
  }

  // ノーツ（CN/BSS の始点・終点を含む）
  const noteH = Math.max(5, Math.round(8 * Math.min(scale, 1.3)));
  /** @param {Side} side @param {number} key @param {number} tick @param {boolean} tail @param {boolean} mss */
  const drawNote = (side, key, tick, tail, mss) => {
    const lane = laneBySlot[slotOf(side, key)];
    if (!lane) return;
    const ny = y(tick);
    ctx.fillStyle = key === 0 ? pal.noteScratch : isBlack(key) ? pal.noteBlack : pal.noteWhite;
    const inset = tail ? lane.w * 0.12 : 1;
    ctx.fillRect(left + lane.x + inset, ny - noteH, lane.w - inset * 2, tail ? noteH * 0.75 : noteH);
    if (mss) {
      ctx.strokeStyle = pal.mss;
      ctx.lineWidth = 2;
      ctx.strokeRect(left + lane.x + inset, ny - noteH, lane.w - inset * 2, noteH);
    }
  };
  const notes = placement.notes;
  for (let i = lowerBound(notes, minTick); i < notes.length && notes[i].tick <= maxTick; i++) {
    const n = notes[i];
    drawNote(n.side, n.key, n.tick, false, false);
  }
  for (let i = 0; i < visibleLongs.length; i++) {
    const l = visibleLongs[i];
    if (l.start >= minTick && l.start <= maxTick) drawNote(l.side, l.key, l.start, false, l.mss);
    if (l.end >= minTick && l.end <= maxTick) drawNote(l.side, l.key, l.end, true, l.mss);
  }
  ctx.restore();

  // カバー（SUDDEN+ / HIDDEN+ / LIFT）
  const sudden = effectiveSudden(cover);
  const hidden = effectiveHidden(cover);
  const lift = effectiveLift(cover);
  if (sudden > 0 || hidden > 0 || lift > 0) {
    for (let i = 0; i < sideSpans.length; i++) {
      const span = sideSpans[i];
      if (sudden > 0) drawCover(ctx, span.x, 0, span.w, (H * sudden) / LANE_UNITS, `SUDDEN+ ${sudden}`, "bottom", pal);
      if (hidden > 0) {
        const hh = (H * hidden) / LANE_UNITS;
        drawCover(ctx, span.x, judgeY - hh, span.w, hh, `HIDDEN+ ${hidden}`, "top", pal);
      }
      if (lift > 0) {
        const liftY = Math.round(judgeY);
        drawCover(ctx, span.x, liftY, span.w, Math.max(0, H - liftY), `LIFT ${lift}`, "top", pal);
      }
    }
  }

  // 曲進行度マーカー（シークバー兼用）
  const progress = chart.endTick > 0 ? Math.min(1, Math.max(0, view.tick / chart.endTick)) : 0;
  const showLeftMarker = chart.style === "DP" || view.spSide === "1P";
  const showRightMarker = chart.style === "DP" || view.spSide === "2P";
  if (showLeftMarker) drawSidePillarMarker(ctx, left - pillarW, 0, pillarW, H, progress, pal);
  if (showRightMarker) drawSidePillarMarker(ctx, left + lanesWidth, 0, pillarW, H, progress, pal);

  // デッキの動的要素（ターンテーブル回転・点灯鍵盤のみ）
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    const isHit = (activeMask & (1 << slotOf(lane.side, lane.key))) !== 0;
    if (lane.key === 0) {
      drawTurntable(ctx, left + lane.x, H, lane.w, deckH - 5, isHit, view.tick, pal);
    } else if (isHit) {
      drawKeyButton(ctx, left + lane.x, H, lane.w, deckH - 5, isBlack(lane.key), true, keyTexts[i]);
    }
  }

  // 判定ライン（カバー・デッキ上端より手前にくっきり描く）
  const judgeTop = Math.round(judgeY) - 4;
  for (let i = 0; i < sideSpans.length; i++) {
    const span = sideSpans[i];
    ctx.fillStyle = pal.judge;
    ctx.fillRect(span.x, judgeTop, span.w, 4);
    ctx.fillStyle = "rgba(255, 190, 190, 0.8)";
    ctx.fillRect(span.x, judgeTop + 1, span.w, 1);
  }
}

/**
 * レーン左右の縦フレーム本体（静的キャッシュ対象）
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} laneH
 * @param {"left" | "right"} side
 * @param {SkinPalette} pal
 */
function drawSidePillarBase(ctx, x, y, w, h, laneH, side, pal) {
  const [g0, g1, g2, g3] = pal.pillarGrad;
  const grad = ctx.createLinearGradient(x, 0, x + w, 0);
  if (side === "left") {
    grad.addColorStop(0, g0);
    grad.addColorStop(0.32, g1);
    grad.addColorStop(0.68, g2);
    grad.addColorStop(1, g3);
  } else {
    grad.addColorStop(0, g3);
    grad.addColorStop(0.32, g2);
    grad.addColorStop(0.68, g1);
    grad.addColorStop(1, g0);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // 内側（レーン側）のハイライトと外側黒枠
  const innerX = side === "left" ? x + w - 2 : x + 1;
  ctx.fillStyle = pal.pillarInner;
  ctx.fillRect(innerX, y, 1, h);

  ctx.fillStyle = "#000000";
  ctx.fillRect(x, y, 1, h);
  ctx.fillRect(x + w - 1, y, 1, h);
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y + h - 1, w, 1);

  // 中央の縦スリット溝
  const slitW = Math.max(3, Math.round(w * 0.3));
  const slitX = Math.round(x + (w - slitW) / 2);
  ctx.fillStyle = pal.pillarSlit;
  ctx.fillRect(slitX, y + 18, slitW, Math.max(0, laneH - 36));
  ctx.fillStyle = pal.pillarJointHi;
  ctx.fillRect(slitX + slitW, y + 18, 1, Math.max(0, laneH - 36));

  // メカニカルな横ジョイント刻み
  const step = 44;
  for (let jy = y + 36; jy < laneH - 24; jy += step) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(x + 1, jy, w - 2, 2);
    ctx.fillStyle = pal.pillarJointHi;
    ctx.fillRect(x + 2, jy + 2, w - 4, 1);
  }

  // 上下端のアクセントプレート
  const plateH = Math.min(14, Math.max(8, Math.round(w * 0.9)));
  const drawAccentPlate = (/** @type {number} */ py) => {
    ctx.fillStyle = "#000000";
    ctx.fillRect(x + 1, py, w - 2, plateH);
    ctx.fillStyle = pal.accent;
    ctx.fillRect(x + 2, py + 1, w - 4, plateH - 2);
    ctx.fillStyle = pal.accentHi;
    ctx.fillRect(x + 2, py + 1, w - 4, 2);
  };
  drawAccentPlate(y + 2);
  drawAccentPlate(y + h - plateH - 2);
}

/**
 * 曲進行度マーカー（シークバー兼用: SP 1Pは左、SP 2Pは右、DPは左右）
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} laneH
 * @param {number} progress 0..1
 * @param {SkinPalette} pal
 */
function drawSidePillarMarker(ctx, x, y, w, laneH, progress, pal) {
  const slitW = Math.max(3, Math.round(w * 0.3));
  const slitX = Math.round(x + (w - slitW) / 2);
  const trackTop = y + 20;
  const trackH = Math.max(20, laneH - 44);
  const markerH = Math.max(12, Math.round(w * 1.1));
  const markerY = Math.round(trackTop + progress * Math.max(0, trackH - markerH));
  ctx.fillStyle = "#000000";
  ctx.fillRect(slitX - 1, markerY - 1, slitW + 2, markerH + 2);
  ctx.fillStyle = pal.progress;
  ctx.fillRect(slitX, markerY, slitW, markerH);
  ctx.fillStyle = "#ffe2b0";
  ctx.fillRect(slitX, markerY, slitW, 2);
}

/**
 * DP 時の 1P / 2P 間のメカニカル中央柱
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} laneH
 * @param {SkinPalette} pal
 */
function drawCenterPillar(ctx, x, y, w, h, laneH, pal) {
  const [, g1, g2, g3] = pal.pillarGrad;
  const grad = ctx.createLinearGradient(x, 0, x + w, 0);
  grad.addColorStop(0, g3);
  grad.addColorStop(0.18, g2);
  grad.addColorStop(0.5, g1);
  grad.addColorStop(0.82, g2);
  grad.addColorStop(1, g3);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  ctx.fillStyle = "#000000";
  ctx.fillRect(x, y, 1, h);
  ctx.fillRect(x + w - 1, y, 1, h);
  ctx.fillRect(x, y, w, 1);
  ctx.fillRect(x, y + h - 1, w, 1);

  // 中央ダクト
  const ductW = Math.max(8, Math.round(w * 0.42));
  const ductX = Math.round(x + (w - ductW) / 2);
  ctx.fillStyle = pal.pillarSlit;
  ctx.fillRect(ductX, y + 6, ductW, h - 12);
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 1;
  ctx.strokeRect(ductX + 0.5, y + 6.5, ductW - 1, h - 13);

  // 機械ジョイントブロック
  for (let jy = y + 24; jy < laneH - 20; jy += 48) {
    ctx.fillStyle = g1;
    ctx.fillRect(ductX + 2, jy, ductW - 4, 14);
    ctx.fillStyle = pal.pillarInner;
    ctx.fillRect(ductX + 2, jy, ductW - 4, 2);
    ctx.fillStyle = "#000000";
    ctx.fillRect(ductX + 2, jy + 14, ductW - 4, 2);
  }

  // デッキ高さ中央のアクセントバッジ
  const badgeY = laneH + 8;
  const badgeH = Math.max(18, h - laneH - 16);
  ctx.fillStyle = pal.pillarSlit;
  ctx.fillRect(x + 4, badgeY, w - 8, badgeH);
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 4.5, badgeY + 0.5, w - 9, badgeH - 1);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(x + 7, badgeY + Math.round(badgeH / 2) - 2, w - 14, 4);
}

/**
 * レーン下の 7鍵盤デッキの静的土台と未点灯鍵盤（静的キャッシュ対象）
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} left
 * @param {number} deckY
 * @param {number} deckH
 * @param {readonly Lane[]} lanes
 * @param {readonly SideSpan[]} sideSpans
 * @param {readonly string[]} keyTexts
 * @param {SkinPalette} pal
 */
function drawKeyDeckBase(ctx, left, deckY, deckH, lanes, sideSpans, keyTexts, pal) {
  const [d0, d1, d2, d3] = pal.deckGrad;
  for (let i = 0; i < sideSpans.length; i++) {
    const span = sideSpans[i];
    const baseGrad = ctx.createLinearGradient(0, deckY, 0, deckY + deckH);
    baseGrad.addColorStop(0, d0);
    baseGrad.addColorStop(0.2, d1);
    baseGrad.addColorStop(0.85, d2);
    baseGrad.addColorStop(1, d3);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(span.x, deckY, span.w, deckH);

    // 上端ハイライト・下端アクセントライン
    ctx.fillStyle = "#000000";
    ctx.fillRect(span.x, deckY, span.w, 1);
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.fillRect(span.x, deckY + 1, span.w, 1);

    ctx.fillStyle = "#000000";
    ctx.fillRect(span.x, deckY + deckH - 5, span.w, 5);
    ctx.fillStyle = pal.accent;
    ctx.fillRect(span.x + 1, deckY + deckH - 4, span.w - 2, 3);
  }

  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    if (lane.key !== 0) {
      drawKeyButton(ctx, left + lane.x, deckY, lane.w, deckH - 5, isBlack(lane.key), false, keyTexts[i]);
    }
  }
}

/**
 * ターンテーブル
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {boolean} isHit
 * @param {number} tick
 * @param {SkinPalette} pal
 */
function drawTurntable(ctx, x, y, w, h, isHit, tick, pal) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = Math.max(10, Math.min(w * 0.44, h * 0.44));

  // ハウジングの凹み
  ctx.fillStyle = pal.pillarSlit;
  ctx.fillRect(x + 2, y + 3, w - 4, h - 6);
  ctx.strokeStyle = pal.pillarJointHi;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 2.5, y + 3.5, w - 5, h - 7);

  // 外周黒縁＋リング
  ctx.beginPath();
  ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
  ctx.fillStyle = "#000000";
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = isHit ? pal.ttRingHit : pal.ttRing;
  ctx.fill();

  // レコード盤面
  const discR = Math.max(6, r - 3);
  const discGrad = ctx.createRadialGradient(cx - discR * 0.25, cy - discR * 0.25, 1, cx, cy, discR);
  discGrad.addColorStop(0, "#383a42");
  discGrad.addColorStop(0.55, "#1b1c22");
  discGrad.addColorStop(1, "#0d0e12");
  ctx.beginPath();
  ctx.arc(cx, cy, discR, 0, Math.PI * 2);
  ctx.fillStyle = discGrad;
  ctx.fill();

  // 盤面の溝リング
  ctx.beginPath();
  ctx.arc(cx, cy, discR * 0.72, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 1;
  ctx.stroke();

  // 中央の白ラベル＋回転するマーク
  const labelR = Math.max(3, discR * 0.34);
  ctx.beginPath();
  ctx.arc(cx, cy, labelR, 0, Math.PI * 2);
  ctx.fillStyle = isHit ? "#fff0d0" : "#f0f2f6";
  ctx.fill();

  const angle = (tick / TICKS_PER_BEAT) * 0.45;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.fillStyle = isHit ? pal.ttRingHit : pal.ttMark;
  ctx.fillRect(-labelR * 0.72, -1.5, labelR * 1.44, 3);
  ctx.restore();
}

/**
 * 7鍵盤ボタン（IIDX 互い違い配列）
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {boolean} black
 * @param {boolean} isHit
 * @param {string} label
 */
function drawKeyButton(ctx, x, y, w, h, black, isHit, label) {
  const padX = Math.max(2, Math.round(w * 0.1));
  const kw = Math.max(6, w - padX * 2);
  const kx = x + padX;
  // 白鍵はやや下寄り、黒鍵はやや上寄りの互い違い配置
  const ky = y + Math.round(h * (black ? 0.08 : 0.2));
  const kh = Math.max(12, Math.round(h * (black ? 0.56 : 0.68)));

  // 鍵盤スロット背景（黒凹み）
  ctx.fillStyle = "#08090c";
  ctx.fillRect(kx - 1, ky - 1, kw + 2, kh + 2);

  // 鍵盤本体グラデーション
  const grad = ctx.createLinearGradient(0, ky, 0, ky + kh);
  if (isHit) {
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.45, "#ff8e42");
    grad.addColorStop(1, "#d81412");
  } else if (black) {
    grad.addColorStop(0, "#5c606c");
    grad.addColorStop(0.5, "#282a32");
    grad.addColorStop(1, "#121318");
  } else {
    grad.addColorStop(0, "#f6f8fc");
    grad.addColorStop(0.68, "#cfd4de");
    grad.addColorStop(1, "#8c92a0");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(kx, ky, kw, kh);

  // 上端ハイライトと下端のアクセントライン
  ctx.fillStyle = isHit ? "#ffffff" : black ? "rgba(255, 255, 255, 0.28)" : "#ffffff";
  ctx.fillRect(kx, ky, kw, 1);
  ctx.fillStyle = isHit ? "#ffd8a8" : black ? "#1194ff" : "#28b1ff";
  ctx.fillRect(kx, ky + kh - 3, kw, 3);

  // ランダムレーンパターンの数字（または S / H）
  if (label) {
    const fontSize = Math.max(10, Math.min(Math.round(kw * 0.65), Math.round((kh - 4) * 0.62)));
    ctx.font = `700 ${fontSize}px "HappySkyMono", ui-monospace, "SF Mono", Consolas, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = isHit ? "#140404" : black ? "#f0f2f6" : "#121418";
    ctx.fillText(label, kx + kw / 2, ky + (kh - 3) / 2);
  }

  // 黒い外枠
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 1;
  ctx.strokeRect(kx + 0.5, ky + 0.5, kw - 1, kh - 1);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {string} label
 * @param {"top" | "bottom"} edge 数字を寄せる側
 * @param {SkinPalette} pal
 */
function drawCover(ctx, x, y, w, h, label, edge, pal) {
  ctx.fillStyle = pal.cover;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = pal.coverEdge;
  ctx.fillRect(x, edge === "bottom" ? y + h - 1 : y, w, 1);
  if (h < 16) return;
  ctx.fillStyle = pal.coverText;
  ctx.textAlign = "center";
  ctx.textBaseline = edge === "bottom" ? "bottom" : "top";
  ctx.font = `700 12px "HappySkyHUD", "HappySkyMono", "Noto Sans JP", "BIZ UDGothic", "Meiryo", sans-serif`;
  ctx.fillText(label, x + w / 2, edge === "bottom" ? y + h - 5 : y + 5);
}

/** @param {number} bpm */
export const formatBpm = (bpm) => (Number.isInteger(bpm) ? String(bpm) : bpm.toFixed(2));
