// @ts-check
// textage の譜面文字列（sp/dp と c1/c2）をノーツの配列に変換する。
// 元の処理は textage の bms2jsh.js の bars_() にある描画ループ。

/** @typedef {import("./types.js").Note} Note */
/** @typedef {import("./types.js").LongNote} LongNote */
/** @typedef {import("./types.js").Measure} Measure */
/** @typedef {import("./types.js").BpmChange} BpmChange */
/** @typedef {import("./types.js").Side} Side */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export const DEFAULT_MEASURE_LENGTH = 384;
export const TICKS_PER_BEAT = 96;
const MAX_MEASURES = 5000;
const MAX_MEASURE_DATA_LENGTH = 2 * 1024 * 1024;
const MAX_NOTES = 1_000_000;

/** @param {string} c */
const b64 = (c) => B64.indexOf(c);

/**
 * 符号 → [開始位置, 間隔, 種別(0=全埋め / 1=ビット列)]
 * @type {Readonly<Record<string, readonly [number, number, 0 | 1]>>}
 */
const GRID_CODES = {
  C: [0, 192, 0], c: [96, 192, 0], R: [0, 96, 0], r: [48, 96, 0], P: [0, 48, 0], p: [24, 48, 0],
  B: [0, 192, 1], b: [96, 192, 1], Q: [0, 96, 1], q: [48, 96, 1], O: [0, 48, 1], o: [24, 48, 1],
  X: [0, 24, 1], x: [12, 24, 1], Z: [0, 12, 1],
  S: [0, 64, 1], s: [32, 64, 1], T: [0, 32, 1], t: [16, 32, 1], U: [0, 16, 1],
};

/**
 * 1小節ぶんの譜面文字列をデコードする
 * @param {string} data
 * @param {number} len 小節の長さ（4/4 で 384）
 * @param {number} [maxNotes]
 * @returns {{ key: number, pos: number }[]}
 */
export function decodeMeasure(data, len, maxNotes = MAX_NOTES) {
  if (!data) return [];
  if (data.length > MAX_MEASURE_DATA_LENGTH || !Number.isFinite(len) || len <= 0 || len > 100_000) {
    throw new Error("譜面データの小節サイズが上限を超えています");
  }
  return data.charAt(0) === "#" ? decodePacked(data, len, maxNotes) : decodeHex(data, len, maxNotes);
}

/**
 * 16進2桁で「皿+7鍵」のビットを並べた形式
 * @param {string} data
 * @param {number} len
 * @param {number} maxNotes
 */
function decodeHex(data, len, maxNotes) {
  /** @type {{ key: number, pos: number }[]} */
  const out = [];
  const nbar = Math.max(4, Math.ceil(len / 3));
  let sft = 0;
  let total = data.length;
  if (data.charAt(0) === "x") {
    total = parseInt(data.substring(1, 4), 16);
    sft = 4;
  }
  let div = 0;
  for (; sft < data.length; sft += 2, div += 2) {
    while (data.charAt(sft) === "@") {
      div += parseInt(data.substring(sft + 1, sft + 3), 16) * 2;
      sft += 3;
    }
    const bits = parseInt(data.substring(sft, sft + 2), 16);
    if (!Number.isFinite(bits)) continue;
    const pos = (nbar * div * 3) / total;
    for (let key = 0; key <= 7; key++) {
      if (bits >> key === 0) break;
      if ((bits >> key) & 1) {
        out.push({ key, pos });
        if (out.length > maxNotes) throw new Error("譜面のノーツ数が上限を超えています");
      }
    }
  }
  return out;
}

/**
 * "#" で始まる圧縮形式
 * @param {string} data
 * @param {number} len
 * @param {number} maxNotes
 */
function decodePacked(data, len, maxNotes) {
  /** @type {{ key: number, pos: number }[]} */
  const out = [];
  let sft = 1;
  let scratchMode = 0; // 0=鍵盤, 1=皿のビット列, 2=皿の位置リスト
  while (sft < data.length) {
    const code = data.charAt(sft);
    const grid = GRID_CODES[code];
    let encoded = "";
    /** @type {0 | 1 | 2} */
    let type = 0;
    let start = 0;
    let step = 0;
    if (grid) {
      [start, step, type] = grid;
      if (type === 0) {
        if (!scratchMode) encoded = data.charAt(++sft);
        sft++;
      } else {
        const span = ((scratchMode ? 1 : 3) * len) / 6;
        const width = Math.ceil(span / step) + 1;
        encoded = data.substring(sft + 1, sft + width);
        sft += width;
      }
    } else if (code >= "1" && code <= "7") {
      encoded = data.substring(sft, sft + 3);
      type = 2;
      sft += 3;
    } else if (code === "8" || code === "9") {
      if (code === "9") encoded = "1" + data.substring(sft + 2, sft + 4);
      const mask = b64(data.charAt(sft + 1));
      for (let i = 0; i < 6; i++) {
        if (mask & (1 << i)) encoded += String(i + 2) + data.substring(sft + 2, sft + 4);
      }
      type = 2;
      sft += 4;
    } else if (code === "-") {
      scratchMode = 1;
      sft++;
      continue;
    } else if (code === "_") {
      encoded = sft === data.length - 1 ? "AA" : data.substring(sft + 1);
      scratchMode = 2;
      type = 2;
    } else {
      throw new Error(`譜面データの解読に失敗しました（不明な符号 "${code}"）`);
    }

    if (type === 2) {
      for (let i = 0; i < encoded.length; i += 2) {
        let key = 0;
        if (scratchMode === 0) {
          key = Number(encoded.charAt(i));
          i++;
        }
        const pos = b64(encoded.charAt(i)) * 64 + b64(encoded.charAt(i + 1));
        out.push({ key, pos });
        if (out.length > maxNotes) throw new Error("譜面のノーツ数が上限を超えています");
      }
    } else {
      let slots = "";
      if (type === 1) {
        for (const ch of encoded) {
          const v = b64(ch);
          if (scratchMode === 0) slots += String(Math.floor(v / 8)) + String(v % 8);
          else for (let bit = 5; bit >= 0; bit--) slots += (v >> bit) & 1 ? "1" : "0";
        }
      } else {
        for (let p = start; p < len; p += step) slots += scratchMode ? "1" : encoded;
      }
      for (let i = 0, p = start; p < len; i++, p += step) {
        const v = slots.charAt(i);
        if (v === "" || v === "0") continue;
        out.push({ key: scratchMode ? 0 : Number(v), pos: p });
        if (out.length > maxNotes) throw new Error("譜面のノーツ数が上限を超えています");
      }
    }
    if (scratchMode === 2) break;
  }
  return out;
}

/**
 * @typedef {object} RawChart textage のページを実行して得た変数
 * @property {unknown} sp
 * @property {unknown} dp
 * @property {unknown} c1
 * @property {unknown} c2
 * @property {unknown} tc
 * @property {unknown} ln
 * @property {unknown} measure
 * @property {unknown} gap
 * @property {unknown} bpm
 * @property {unknown} [lndef] ln[] が空の小節の長さ。3拍子の曲はページが LNDEF=288 にする
 */

/**
 * @param {unknown} arr
 * @param {number} i
 * @returns {unknown}
 */
const at = (arr, i) => (Array.isArray(arr) ? arr[i] : undefined);

/**
 * @param {RawChart} raw
 * @param {"SP" | "DP"} style
 */
export function decodeChart(raw, style) {
  const lastMeasure = Number(raw.measure);
  if (!Number.isInteger(lastMeasure) || lastMeasure <= 0 || lastMeasure > MAX_MEASURES) {
    throw new Error("譜面の小節数が不正または上限を超えています");
  }
  const gap = Number(raw.gap ?? 1);
  if (!Number.isInteger(gap) || gap < -100 || gap > 100) {
    throw new Error("譜面の小節番号が不正です");
  }
  const firstMeasure = 1 - gap;
  const lndef = raw.lndef === undefined ? DEFAULT_MEASURE_LENGTH : Number(raw.lndef);
  if (!Number.isFinite(lndef) || lndef <= 0 || lndef > 100_000) {
    throw new Error("譜面の既定の小節長（LNDEF）が不正です");
  }
  /** @param {number} n */
  const lengthOf = (n) => Number(at(raw.ln, n)) || lndef;

  /** @type {Measure[]} */
  const measures = [];
  /** @type {number[]} 小節番号 → 開始 tick */
  const startOf = [];
  let tick = 0;
  for (let n = firstMeasure; n <= lastMeasure; n++) {
    const length = lengthOf(n);
    if (!Number.isFinite(length) || length <= 0 || length > 100_000) {
      throw new Error("譜面の小節長が不正です");
    }
    startOf[n] = tick;
    measures.push({ label: n + gap, start: tick, length });
    tick += length;
  }
  const endTick = tick;

  /** @type {Note[]} */
  const notes = [];
  /** @type {readonly [unknown, unknown]} */
  const noteSources = style === "SP" ? [raw.sp, undefined] : [raw.sp, raw.dp];
  noteSources.forEach((source, sideIndex) => {
    if (source === undefined) return;
    const side = /** @type {Side} */ (sideIndex);
    for (let n = firstMeasure; n <= lastMeasure; n++) {
      const data = at(source, n);
      if (typeof data !== "string") continue;
      const len = lengthOf(n);
      for (const { key, pos } of decodeMeasure(data, len, MAX_NOTES - notes.length)) {
        if (!Number.isFinite(pos) || pos < 0 || pos > len) {
          throw new Error("譜面のノーツ位置が不正です");
        }
        notes.push({ side, key, tick: startOf[n] + pos });
        if (notes.length > MAX_NOTES) throw new Error("譜面のノーツ数が上限を超えています");
      }
    }
  });

  /** @type {readonly [unknown, unknown]} */
  const longSources = style === "SP" ? [raw.c1, undefined] : [raw.c1, raw.c2];
  /** @type {LongNote[]} */
  const longs = [];
  longSources.forEach((source, sideIndex) => {
    if (source === undefined) return;
    longs.push(...decodeLongs(source, /** @type {Side} */ (sideIndex), startOf, firstMeasure, lastMeasure, MAX_NOTES - longs.length));
  });

  return {
    measures,
    notes: notes.sort((a, b) => a.tick - b.tick || a.side - b.side || a.key - b.key),
    longs: longs.sort((a, b) => a.start - b.start),
    bpmChanges: decodeBpm(raw.tc, startOf, firstMeasure, lastMeasure, String(raw.bpm ?? "")),
    endTick,
  };
}

/**
 * c1/c2 の要素 [鍵盤, 位置, 長さ=30, フラグ=3]。フラグ: 1=始点あり, 2=終点あり, 4=MSS
 * 小節をまたぐ CN は小節ごとの断片になっているので、始点から終点までつなぐ。
 * @param {unknown} source
 * @param {Side} side
 * @param {number[]} startOf
 * @param {number} first
 * @param {number} last
 * @param {number} [maxLongs]
 */
export function decodeLongs(source, side, startOf, first, last, maxLongs = MAX_NOTES) {
  /** @type {LongNote[]} */
  const out = [];
  /** @type {Map<number, LongNote>} */
  const open = new Map();
  for (let n = first; n <= last; n++) {
    const pieces = at(source, n);
    if (!Array.isArray(pieces)) continue;
    /** @type {{ keys: number[], start: number, end: number, flags: number }[]} */
    const parsed = pieces
      .filter(Array.isArray)
      .map((p) => {
        const keyCode = Number(p[0]);
        const pos = Number(p[1]);
        const length = p[2] === undefined ? 30 : Number(p[2]);
        const flags = p[3] === undefined ? 3 : Number(p[3]);
        const keys = keyCode < 10 ? [keyCode] : [keyCode % 10, Math.floor(keyCode / 10)];
        if (!Number.isInteger(keyCode) || keyCode < 0 || keyCode > 77 || !Number.isFinite(pos) || pos < 0 ||
            !Number.isFinite(length) || length < 0 || length > 100_000 || !Number.isInteger(flags) || flags < 0 || flags > 7) {
          throw new Error("ロングノーツのデータが不正です");
        }
        return { keys, start: startOf[n] + pos * 3, end: startOf[n] + (pos + length) * 3, flags };
      })
      .sort((a, b) => a.start - b.start);
    for (const piece of parsed) {
      for (const key of piece.keys) {
        const mss = (piece.flags & 4) !== 0;
        let current = open.get(key);
        if (piece.flags & 1 || !current) {
          if (current) {
            out.push(current); // 終点が見つからなかったものは最後の位置で閉じる
            if (out.length > maxLongs) throw new Error("ロングノーツ数が上限を超えています");
          }
          current = { side, key, start: piece.start, end: piece.end, mss };
          open.set(key, current);
        }
        current.end = piece.end;
        current.mss ||= mss;
        if (piece.flags & 2) {
          out.push(current);
          if (out.length > maxLongs) throw new Error("ロングノーツ数が上限を超えています");
          open.delete(key);
        }
      }
    }
  }
  for (const current of open.values()) {
    out.push(current);
    if (out.length > maxLongs) throw new Error("ロングノーツ数が上限を超えています");
  }
  return out;
}

/**
 * tc[小節] = ["BBBpos", ...]。先頭3文字が BPM、残りが小節内の位置（1/3 tick 単位）
 * @param {unknown} tc
 * @param {number[]} startOf
 * @param {number} first
 * @param {number} last
 * @param {string} label
 * @returns {BpmChange[]}
 */
function decodeBpm(tc, startOf, first, last, label) {
  /** @type {BpmChange[]} */
  const changes = [];
  for (let n = first; n <= last; n++) {
    const list = at(tc, n);
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item !== "string") continue;
      const bpm = parseFloat(item.substring(0, 3));
      const pos = parseInt(item.substring(3), 10) || 0;
      if (Number.isFinite(bpm) && bpm > 0 && bpm <= 10_000 && Number.isInteger(pos) && pos >= 0) {
        changes.push({ tick: startOf[n] + pos * 3, bpm });
        if (changes.length > 100_000) throw new Error("BPM変化の数が上限を超えています");
      }
    }
  }
  changes.sort((a, b) => a.tick - b.tick);
  if (changes.length === 0) {
    const fallback = parseFloat(label);
    if (!Number.isFinite(fallback)) throw new Error("BPM を読み取れませんでした");
    changes.push({ tick: 0, bpm: fallback });
  }
  // 先頭の変化より前も最初の BPM で進む
  if (changes[0].tick > 0) changes.unshift({ tick: 0, bpm: changes[0].bpm });
  return changes.filter((c, i) => i === 0 || c.bpm !== changes[i - 1].bpm || c.tick !== changes[i - 1].tick);
}
