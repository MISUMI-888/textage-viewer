// @ts-check
// tick と秒の相互変換、BPM の統計

import { TICKS_PER_BEAT } from "./decode.js";

/** @typedef {import("./types.js").BpmChange} BpmChange */

/**
 * @typedef {object} Segment
 * @property {number} tick
 * @property {number} time 秒
 * @property {number} bpm
 */

/**
 * @typedef {object} Timeline
 * @property {(tick: number) => number} timeAt
 * @property {(time: number) => number} tickAt
 * @property {(tick: number) => number} bpmAt
 * @property {number} minBpm
 * @property {number} maxBpm
 * @property {number} mainBpm 最も長く続く BPM
 */

/**
 * @param {readonly BpmChange[]} changes 先頭が tick=0 で整列済み
 * @param {number} endTick
 * @returns {Timeline}
 */
export function createTimeline(changes, endTick) {
  /** @type {Segment[]} */
  const segments = [];
  let time = 0;
  changes.forEach((c, i) => {
    if (i > 0) {
      const prev = segments[segments.length - 1];
      time += secondsFor(c.tick - prev.tick, prev.bpm);
    }
    segments.push({ tick: c.tick, time, bpm: c.bpm });
  });

  /** @param {number} tick */
  const segmentByTick = (tick) => {
    let lo = 0;
    let hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segments[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    return segments[lo];
  };
  /** @param {number} t */
  const segmentByTime = (t) => {
    let lo = 0;
    let hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segments[mid].time <= t) lo = mid;
      else hi = mid - 1;
    }
    return segments[lo];
  };

  /** @type {Map<number, number>} */
  const durationByBpm = new Map();
  segments.forEach((s, i) => {
    const next = i + 1 < segments.length ? segments[i + 1].tick : endTick;
    const d = secondsFor(Math.max(0, next - s.tick), s.bpm);
    durationByBpm.set(s.bpm, (durationByBpm.get(s.bpm) ?? 0) + d);
  });
  const bpms = segments.map((s) => s.bpm);
  const mainBpm = [...durationByBpm.entries()].reduce((best, cur) => (cur[1] > best[1] ? cur : best))[0];

  return {
    timeAt: (tick) => {
      const s = segmentByTick(tick);
      return s.time + secondsFor(tick - s.tick, s.bpm);
    },
    tickAt: (t) => {
      const s = segmentByTime(t);
      return s.tick + ((t - s.time) * s.bpm * TICKS_PER_BEAT) / 60;
    },
    bpmAt: (tick) => segmentByTick(tick).bpm,
    minBpm: Math.min(...bpms),
    maxBpm: Math.max(...bpms),
    mainBpm,
  };
}

/**
 * @param {number} ticks
 * @param {number} bpm
 */
function secondsFor(ticks, bpm) {
  return (ticks / TICKS_PER_BEAT) * (60 / bpm);
}
