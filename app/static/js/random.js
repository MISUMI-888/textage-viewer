// @ts-check
// 各種 RANDOM・MIRROR・FLIP・LEGACY をかけて、表示用のノーツ配置を作る

/** @typedef {import("./types.js").Note} Note */
/** @typedef {import("./types.js").LongNote} LongNote */
/** @typedef {import("./types.js").Chart} Chart */
/** @typedef {import("./types.js").RandomOption} RandomOption */
/** @typedef {import("./types.js").SideOption} SideOption */
/** @typedef {import("./types.js").Placement} Placement */
/** @typedef {import("./types.js").Side} Side */

const KEYS = [1, 2, 3, 4, 5, 6, 7];
/** H-RANDOM で同じ鍵盤に続けて置かない間隔（秒）。150BPM の16分程度 */
export const H_RANDOM_GAP_SEC = 0.1;

/**
 * 再現できる乱数（mulberry32）
 * @param {number} seed
 * @returns {() => number}
 */
export function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @template T
 * @param {readonly T[]} items
 * @param {() => number} rng
 * @returns {T[]}
 */
function shuffle(items, rng) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * "1234567" 形式の配置が正しいか
 * @param {string} text
 */
export function isValidManual(text) {
  return /^[1-7]{7}$/.test(text) && new Set(text).size === 7;
}

/**
 * 鍵盤単位で入れ替える配置を作る。laneOf[元の鍵盤] = 置く鍵盤
 * @param {SideOption} opt
 * @param {() => number} rng
 * @returns {number[] | null} S/H-RANDOM のときは null
 */
function fixedMapping(opt, rng) {
  /** @type {number[]} 左から並ぶ元の鍵盤番号 */
  let order;
  switch (opt.kind) {
    case "OFF":
      order = KEYS;
      break;
    case "MIRROR":
      order = [...KEYS].reverse();
      break;
    case "RANDOM":
      order = shuffle(KEYS, rng);
      break;
    case "R-RANDOM": {
      const shift = 1 + Math.floor(rng() * 6);
      const rotated = KEYS.map((_, i) => KEYS[(i + shift) % 7]);
      order = rng() < 0.5 ? rotated : rotated.reverse();
      break;
    }
    case "MANUAL":
      order = isValidManual(opt.manual) ? [...opt.manual].map(Number) : KEYS;
      break;
    default:
      return null;
  }
  /** @type {number[]} */
  const laneOf = [0];
  order.forEach((original, i) => {
    laneOf[original] = i + 1;
  });
  return laneOf;
}

/**
 * @param {Chart} chart
 * @param {RandomOption} option
 * @param {(tick: number) => number} timeAt
 * @returns {Placement}
 */
export function applyOptions(chart, option, timeAt) {
  const rng = createRng(option.seed);
  const sideCount = chart.style === "SP" ? 1 : 2;

  // LEGACY: CN/BSS の始点を通常ノーツにし、終点は消す
  /** @type {Note[]} */
  const baseNotes = option.legacy
    ? [...chart.notes, ...chart.longs.map((l) => ({ side: l.side, key: l.key, tick: l.start }))]
    : [...chart.notes];
  /** @type {LongNote[]} */
  const baseLongs = option.legacy ? [] : chart.longs.map((l) => ({ ...l }));

  /** @type {Note[]} */
  const notes = [];
  /** @type {LongNote[]} */
  const longs = [];
  /** @type {string[]} */
  const laneLabels = [];

  for (let s = 0; s < sideCount; s++) {
    const side = /** @type {Side} */ (s);
    const opt = option.sides[s];
    const sideNotes = baseNotes.filter((n) => n.side === side);
    const sideLongs = baseLongs.filter((l) => l.side === side);
    const mapping = fixedMapping(opt, rng);
    if (mapping) {
      notes.push(...sideNotes.map((n) => ({ ...n, key: mapping[n.key] })));
      longs.push(...sideLongs.map((l) => ({ ...l, key: mapping[l.key] })));
      laneLabels.push(labelOf(mapping));
    } else {
      const placed = scatter(sideNotes, sideLongs, opt.kind === "H-RANDOM", rng, timeAt);
      notes.push(...placed.notes);
      longs.push(...placed.longs);
      laneLabels.push(opt.kind);
    }
  }

  const flip = chart.style === "DP" && option.flip;
  /** @type {<T extends { side: Side }>(x: T) => T} */
  const flipSide = (x) => (flip ? { ...x, side: /** @type {Side} */ (1 - x.side) } : x);
  return {
    notes: notes.map(flipSide).sort((a, b) => a.tick - b.tick),
    longs: longs.map(flipSide).sort((a, b) => a.start - b.start),
    laneLabels: flip ? [...laneLabels].reverse() : laneLabels,
  };
}

/** @param {number[]} laneOf */
function labelOf(laneOf) {
  /** @type {number[]} */
  const order = [];
  KEYS.forEach((k) => {
    order[laneOf[k] - 1] = k;
  });
  return order.join("");
}

/**
 * S-RANDOM / H-RANDOM: ノーツごとに鍵盤を選ぶ。CN は終点まで同じ鍵盤を占有する。
 * @param {Note[]} sideNotes
 * @param {LongNote[]} sideLongs
 * @param {boolean} avoidJacks 直前に使った鍵盤を避ける（H-RANDOM）
 * @param {() => number} rng
 * @param {(tick: number) => number} timeAt
 */
function scatter(sideNotes, sideLongs, avoidJacks, rng, timeAt) {
  /** @typedef {{ tick: number, note?: Note, long?: LongNote }} Item */
  /** @type {Item[]} */
  const items = [
    ...sideNotes.map((note) => ({ tick: note.tick, note })),
    ...sideLongs.map((long) => ({ tick: long.start, long })),
  ].sort((a, b) => a.tick - b.tick);

  /** @type {number[]} 鍵盤ごとの占有終了 tick */
  const busyUntil = new Array(8).fill(-1);
  /** @type {number[]} 鍵盤ごとに最後に置いた時刻 */
  const lastTime = new Array(8).fill(-Infinity);
  /** @type {Note[]} */
  const notes = [];
  /** @type {LongNote[]} */
  const longs = [];

  let i = 0;
  while (i < items.length) {
    const tick = items[i].tick;
    const group = [];
    while (i < items.length && items[i].tick === tick) group.push(items[i++]);
    const now = timeAt(tick);
    /** @type {Set<number>} */
    const used = new Set();

    for (const item of group) {
      const key = item.note ? item.note.key : /** @type {LongNote} */ (item.long).key;
      if (key === 0) {
        // 皿はそのまま
        if (item.note) notes.push(item.note);
        if (item.long) longs.push(item.long);
        continue;
      }
      const free = KEYS.filter((k) => !used.has(k) && busyUntil[k] < tick);
      const relaxed = avoidJacks ? free.filter((k) => now - lastTime[k] >= H_RANDOM_GAP_SEC) : free;
      const pool = relaxed.length > 0 ? relaxed : free.length > 0 ? free : KEYS.filter((k) => !used.has(k));
      const lane = pool[Math.floor(rng() * pool.length)] ?? key;
      used.add(lane);
      lastTime[lane] = now;
      if (item.note) notes.push({ ...item.note, key: lane });
      if (item.long) {
        longs.push({ ...item.long, key: lane });
        busyUntil[lane] = item.long.end;
        lastTime[lane] = timeAt(item.long.end);
      }
    }
  }
  return { notes, longs };
}
