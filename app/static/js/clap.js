// @ts-check
// 皿（スクラッチ）ハンドクラップの純粋タイミング関数と Web Audio 再生プレイヤー。

/** @type {number} */
const DEFAULT_CLAP_VOLUME = 80;
/** 先読みスケジューリング窓（秒） */
export const CLAP_LOOKAHEAD_SEC = 0.05;
/** 大フレーム遅延ガードの上限（秒） */
export const MAX_CLAP_DT_SEC = 0.25;

/**
 * @typedef {object} ClapPlayer
 * @property {() => Promise<boolean>} unlock
 * @property {(percent: number) => void} setVolume
 * @property {(offsetSec?: number) => void} playAt
 * @property {() => void} stopScheduled
 * @property {() => boolean} isReady
 * @property {() => boolean} hasError
 */

/**
 * 昇順配列で target 以上の最初の添字を返す。
 * @param {readonly number[]} sorted
 * @param {number} target
 * @returns {number}
 */
function lowerBound(sorted, target) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * 昇順配列で target より大きい最初の添字を返す。
 * @param {readonly number[]} sorted
 * @param {number} target
 * @returns {number}
 */
function upperBound(sorted, target) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * 譜面配置から皿（key === 0）と BSS/MSS（start / end）の tick を収集し、昇順かつ重複排除で返す。
 * @param {import("./types.js").Placement} placement
 * @returns {number[]}
 */
export function collectScratchTicks(placement) {
  /** @type {number[]} */
  const raw = [];
  for (const note of placement.notes) {
    if (note.key === 0) {
      raw.push(note.tick);
    }
  }
  for (const longNote of placement.longs) {
    if (longNote.key === 0) {
      raw.push(longNote.start, longNote.end);
    }
  }
  if (raw.length === 0) {
    return [];
  }
  raw.sort((a, b) => a - b);
  /** @type {number[]} */
  const unique = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    if (raw[i] !== unique[unique.length - 1]) {
      unique.push(raw[i]);
    }
  }
  return unique;
}

/**
 * 昇順 tick 配列から [prevTick, nextTick] または (prevTick, nextTick] に含まれる tick を抽出する。
 * @param {readonly number[]} sortedTicks
 * @param {number} prevTick
 * @param {number} nextTick
 * @param {boolean} [includeStart=false]
 * @returns {number[]}
 */
export function collectPassedTicks(sortedTicks, prevTick, nextTick, includeStart = false) {
  if (sortedTicks.length === 0 || nextTick < prevTick || (!includeStart && nextTick === prevTick)) {
    return [];
  }
  const startIdx = includeStart
    ? lowerBound(sortedTicks, prevTick)
    : upperBound(sortedTicks, prevTick);
  const endIdx = upperBound(sortedTicks, nextTick);
  return startIdx < endIdx ? sortedTicks.slice(startIdx, endIdx) : [];
}

/**
 * 通過 tick 配列を現在フレーム時刻基準の実時間オフセット秒配列へ変換する。
 * @param {readonly number[]} ticks
 * @param {number} currentTime
 * @param {number} rate
 * @param {(tick: number) => number} timeAt
 * @param {number} [maxOffsetSec=CLAP_LOOKAHEAD_SEC]
 * @returns {number[]}
 */
export function computeClapOffsets(ticks, currentTime, rate, timeAt, maxOffsetSec = CLAP_LOOKAHEAD_SEC) {
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const maxOffset = Math.max(0, maxOffsetSec);
  return ticks.map((tick) => {
    const raw = (timeAt(tick) - currentTime) / safeRate;
    return Math.min(maxOffset, Math.max(0, raw));
  });
}

/**
 * クラップ音量（0〜100 の整数）へ正規化する。非有限値は既定値 80 を返す。
 * @param {number} value
 * @returns {number}
 */
export function clampClapVolume(value) {
  if (!Number.isFinite(value)) {
    return DEFAULT_CLAP_VOLUME;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * Web Audio で皿クラップ音源を多重再生するプレイヤーを生成する。
 * @param {string} [url="audio/scratch-clap.wav"]
 * @returns {ClapPlayer}
 */
export function createClapPlayer(url = "audio/scratch-clap.wav") {
  /** @type {AudioContext | null} */
  let ctx = null;
  /** @type {GainNode | null} */
  let gainNode = null;
  /** @type {AudioBuffer | null} */
  let buffer = null;
  /** @type {Promise<boolean> | null} */
  let loadPromise = null;
  let lastError = false;
  let volumePercent = DEFAULT_CLAP_VOLUME;
  /** @type {Set<AudioBufferSourceNode>} */
  const activeSources = new Set();

  /** @returns {AudioContext | null} */
  function ensureContext() {
    if (ctx) {
      return ctx;
    }
    const AudioCtx = globalThis.AudioContext;
    if (typeof AudioCtx !== "function") {
      return null;
    }
    ctx = new AudioCtx();
    gainNode = ctx.createGain();
    gainNode.gain.value = volumePercent / 100;
    gainNode.connect(ctx.destination);
    return ctx;
  }

  /** @returns {Promise<boolean>} */
  function unlock() {
    const audioCtx = ensureContext();
    if (!audioCtx) {
      return Promise.resolve(false);
    }
    const resumeTask = audioCtx.state === "suspended"
      ? audioCtx.resume().catch((err) => {
          console.warn("clap: AudioContext resume failed", err);
        })
      : Promise.resolve();

    if (buffer) {
      return resumeTask.then(() => true);
    }
    if (!loadPromise) {
      loadPromise = (async () => {
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} while loading ${url}`);
        }
        const arrayBuffer = await res.arrayBuffer();
        buffer = await audioCtx.decodeAudioData(arrayBuffer);
        lastError = false;
        return true;
      })().catch((err) => {
        loadPromise = null;
        lastError = true;
        console.warn("clap: failed to load scratch clap audio", err);
        return false;
      });
    }
    return Promise.all([resumeTask, loadPromise]).then(([, ok]) => ok);
  }

  /** @param {number} percent */
  function setVolume(percent) {
    volumePercent = clampClapVolume(percent);
    if (gainNode && ctx) {
      gainNode.gain.setTargetAtTime(volumePercent / 100, ctx.currentTime, 0.015);
    }
  }

  function stopScheduled() {
    for (const source of activeSources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // 既に再生完了している場合などは無視する
      }
      source.disconnect();
    }
    activeSources.clear();
  }

  /** @param {number} [offsetSec=0] */
  function playAt(offsetSec = 0) {
    if (!ctx || !gainNode || !buffer || volumePercent <= 0) {
      return;
    }
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
      return;
    }
    if (ctx.state !== "running") {
      return;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gainNode);
    activeSources.add(source);
    source.onended = () => {
      activeSources.delete(source);
      source.disconnect();
    };
    const delay = Number.isFinite(offsetSec) ? Math.max(0, offsetSec) : 0;
    source.start(ctx.currentTime + delay);
  }

  return {
    unlock,
    setVolume,
    playAt,
    stopScheduled,
    isReady: () => buffer !== null,
    hasError: () => lastError,
  };
}
