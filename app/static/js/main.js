// @ts-check
// 画面の状態管理とイベント

import { VERSIONS, loadChart, loadSongs, versionOrder } from "./textage.js";
import { createTimeline } from "./timing.js";
import { applyOptions, isValidManual } from "./random.js";
import { draw, formatBpm, invalidateStaticCache, laneHeight, pxPerTick, seekTracks } from "./render.js";
import { clampHs, greenNumber, greenToMs, hsForGreen, normalizeCover } from "./speed.js";
import { buildSearchIndex, filterAndRankSongs, matchesChartFilter, parseQuery } from "./search.js";
import {
  CLAP_LOOKAHEAD_SEC,
  MAX_CLAP_DT_SEC,
  clampClapVolume,
  collectPassedTicks,
  collectScratchTicks,
  computeClapOffsets,
  createClapPlayer,
} from "./clap.js";

/** @typedef {import("./types.js").Song} Song */
/** @typedef {import("./types.js").ChartRef} ChartRef */
/** @typedef {import("./types.js").Chart} Chart */
/** @typedef {import("./types.js").Placement} Placement */
/** @typedef {import("./types.js").LaneCover} LaneCover */
/** @typedef {import("./types.js").RandomKind} RandomKind */
/** @typedef {import("./types.js").SideOption} SideOption */
/** @typedef {import("./timing.js").Timeline} Timeline */
/** @typedef {"current" | "main" | "max" | "min"} GnRef */

/**
 * @typedef {object} Settings
 * @property {number} hs
 * @property {number} gn
 * @property {GnRef} gnRef
 * @property {boolean} gnLock 緑数字・白数字・LIFT から HS を決めて固定する
 * @property {boolean} showBpm BPM 変化の線と数値を表示する
 * @property {boolean} scratchClap 再生中に皿の通過に合わせてハンドクラップを鳴らす
 * @property {number} clapVolume 皿ハンドクラップの音量（0〜100）
 * @property {LaneCover} cover
 * @property {[SideOption, SideOption]} sides
 * @property {boolean} flip
 * @property {boolean} legacy
 * @property {number} seed
 * @property {"1P" | "2P"} spSide
 * @property {"SP" | "DP"} styleFilter
 * @property {number} levelFilter 0=すべて
 * @property {import("./search.js").DifficultyFilter} difficultyFilter ""=すべて
 * @property {import("./search.js").AvailabilityFilter} availabilityFilter "all"=すべて
 * @property {number} versionFilter -1=すべて
 * @property {"title" | "version"} sortOrder
 * @property {number} rate
 * @property {import("./render.js").Skin} skin
 */

const STORAGE_KEY = "textage-viewer:settings";
const RANDOM_KINDS = /** @type {const} */ (["OFF", "RANDOM", "R-RANDOM", "S-RANDOM", "H-RANDOM", "MIRROR", "MANUAL"]);
const DIFFICULTIES = /** @type {const} */ (["BEGINNER", "NORMAL", "HYPER", "ANOTHER", "LEGGENDARIA"]);
const AVAILABILITIES = /** @type {const} */ (["all", "ac", "cs", "gone"]);
const LIST_LIMIT = 200;
/** 速度の選択肢（index.html の #rate と同じ） */
const RATES = [0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.45, 1.5];

/** @param {"SP" | "DP"} style @param {string} difficulty */
const shortChartName = (style, difficulty) => `${style}${difficulty.charAt(0)}`;

/** @returns {number} */
const newSeed = () => Math.floor(Math.random() * 2 ** 31);

/** @type {Settings} */
const DEFAULTS = {
  hs: 2,
  gn: 300,
  gnRef: "main",
  gnLock: false,
  showBpm: true,
  scratchClap: true,
  clapVolume: 80,
  cover: { suddenOn: false, sudden: 200, hiddenOn: false, hidden: 100, liftOn: false, lift: 150 },
  sides: [{ kind: "OFF", manual: "1234567" }, { kind: "OFF", manual: "1234567" }],
  flip: false,
  legacy: false,
  seed: newSeed(),
  spSide: "1P",
  styleFilter: "SP",
  levelFilter: 0,
  difficultyFilter: "",
  availabilityFilter: "all",
  versionFilter: -1,
  sortOrder: "title",
  rate: 1,
  skin: "red-belt",
};

/** @returns {Settings} */
function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULTS);
    /** @type {unknown} */
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return structuredClone(DEFAULTS);
    const p = /** @type {Partial<Settings>} */ (parsed);
    /** @param {unknown} s @returns {SideOption} */
    const side = (s) => {
      const o = /** @type {Partial<SideOption>} */ (s && typeof s === "object" ? s : {});
      const kind = RANDOM_KINDS.find((k) => k === o.kind) ?? "OFF";
      return { kind, manual: typeof o.manual === "string" ? o.manual : "1234567" };
    };
    const gn = Number(p.gn);
    const level = Number(p.levelFilter);
    const version = Number(p.versionFilter);
    const seed = Number(p.seed);
    // 壊れた値や古い版の値で一覧が空になったり選択欄が空白になったりしないよう、項目ごとに確かめる
    return {
      hs: clampHs(Number(p.hs ?? DEFAULTS.hs)),
      gn: Number.isFinite(gn) && gn >= 100 && gn <= 2000 ? Math.round(gn) : DEFAULTS.gn,
      gnRef: p.gnRef === "current" || p.gnRef === "max" || p.gnRef === "min" ? p.gnRef : "main",
      gnLock: p.gnLock === true,
      showBpm: p.showBpm !== false,
      scratchClap: p.scratchClap !== false,
      clapVolume: clampClapVolume(Number(p.clapVolume)),
      flip: p.flip === true,
      legacy: p.legacy === true,
      seed: Number.isInteger(seed) && seed >= 0 ? seed : DEFAULTS.seed,
      spSide: p.spSide === "2P" ? "2P" : "1P",
      styleFilter: p.styleFilter === "DP" ? "DP" : "SP",
      levelFilter: Number.isInteger(level) && level >= 0 && level <= 12 ? level : 0,
      difficultyFilter: DIFFICULTIES.find((d) => d === p.difficultyFilter) ?? "",
      availabilityFilter: AVAILABILITIES.find((a) => a === p.availabilityFilter) ?? "all",
      versionFilter: VERSIONS.some((v) => v.no === version) ? version : -1,
      sortOrder: p.sortOrder === "version" ? "version" : "title",
      rate: RATES.includes(Number(p.rate)) ? Number(p.rate) : DEFAULTS.rate,
      skin: p.skin === "happy-sky" ? "happy-sky" : "red-belt",
      cover: normalizeCover({ ...DEFAULTS.cover, ...(p.cover ?? {}) }),
      sides: [side(p.sides?.[0]), side(p.sides?.[1])],
    };
  } catch (e) {
    console.warn("設定を読み込めなかったので初期値を使います:", e);
    return structuredClone(DEFAULTS);
  }
}

/** @type {Settings} */
let settings = loadSettings();
const SAVE_DELAY_MS = 150;
/** @type {ReturnType<typeof setTimeout> | null} */
let saveTimer = null;

function flushSettings() {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (e) {
    console.warn("設定を保存できませんでした:", e);
  }
}

function saveSettings() {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSettings, SAVE_DELAY_MS);
}

window.addEventListener("pagehide", () => {
  if (saveTimer !== null) flushSettings();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && saveTimer !== null) flushSettings();
});

// ---- 要素 ----

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function $(id, type) {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`要素 #${id} が見つかりません`);
  return el;
}

const el = {
  search: $("search", HTMLInputElement),
  songStatus: $("song-status", HTMLElement),
  levelFilter: $("level-filter", HTMLSelectElement),
  difficultyFilter: $("difficulty-filter", HTMLSelectElement),
  availabilityFilter: $("availability-filter", HTMLSelectElement),
  versionFilter: $("version-filter", HTMLSelectElement),
  sortOrder: $("sort-order", HTMLSelectElement),
  songList: $("song-list", HTMLUListElement),
  chartTitle: $("chart-title", HTMLElement),
  chartSub: $("chart-sub", HTMLElement),
  chartArtist: $("chart-artist", HTMLElement),
  roMeasure: $("ro-measure", HTMLElement),
  roTime: $("ro-time", HTMLElement),
  roBpm: $("ro-bpm", HTMLElement),
  roGn: $("ro-gn", HTMLElement),
  laneWrap: $("lane-wrap", HTMLDivElement),
  canvas: $("lane", HTMLCanvasElement),
  message: $("lane-message", HTMLDivElement),
  play: $("play", HTMLButtonElement),
  rewind: $("rewind", HTMLButtonElement),
  jumpMeasure: $("jump-measure", HTMLInputElement),
  jump: $("jump", HTMLButtonElement),
  rate: $("rate", HTMLSelectElement),
  hs: $("hs", HTMLInputElement),
  gn: $("gn", HTMLInputElement),
  gnRef: $("gn-ref", HTMLSelectElement),
  applyGn: $("apply-gn", HTMLButtonElement),
  gnLock: $("gn-lock", HTMLInputElement),
  gnTable: $("gn-table", HTMLDivElement),
  side1Label: $("side-1-label", HTMLElement),
  side2: $("side-2", HTMLDivElement),
  lanePattern: $("lane-pattern", HTMLDivElement),
  skin: $("skin", HTMLSelectElement),
  showBpm: $("show-bpm", HTMLInputElement),
  scratchClap: $("scratch-clap", HTMLInputElement),
  clapVolume: $("clap-volume", HTMLInputElement),
  clapVolumeLabel: $("clap-volume-label", HTMLElement),
  reroll: $("reroll", HTMLButtonElement),
  spSideWrap: $("sp-side-wrap", HTMLLabelElement),
  sp2p: $("sp-2p", HTMLInputElement),
  flipWrap: $("flip-wrap", HTMLLabelElement),
  flip: $("flip", HTMLInputElement),
  legacy: $("legacy", HTMLInputElement),
  chartInfo: $("chart-info", HTMLElement),
  refetch: $("refetch", HTMLButtonElement),
};

const ctx = (() => {
  const c = el.canvas.getContext("2d");
  if (!c) throw new Error("Canvas 2D が使えません");
  return c;
})();

// ---- 実行時の状態 ----

/** @type {Song[]} */
let songs = [];
/** @type {import("./search.js").IndexedSong[]} */
let songIndex = [];
/** @type {Song[]} */
let matchedSongs = [];
/** @type {import("./search.js").SearchFilter | null} */
let lastFilter = null;
/** @type {import("./search.js").ParsedQuery | null} */
let lastParsedQuery = null;
/** @type {Map<string, HTMLLIElement>} */
const songItemsByTag = new Map();
/** @type {HTMLLIElement | null} */
let moreRow = null;
let renderedCount = 0;
let visibleLimit = LIST_LIMIT;
/** @type {string | null} */
let openTag = null;
/**
 * @type {{ song: Song, ref: ChartRef, chart: Chart, timeline: Timeline, placement: Placement, endTimeText: string } | null}
 */
let current = null;
let tick = 0;
let playing = false;
let lastFrame = 0;
let drawQueued = false;
let canvasW = 0;
let canvasH = 0;
/** @type {DOMRect | null} */
let laneWrapRect = null;
/** @type {import("./render.js").SeekTrack[]} */
let cachedSeekTracks = [];
let seekTracksKey = "";
let isSeekHover = false;
const lastReadout = { measure: "", time: "", bpm: "", gn: "" };
/** 最後に選ばれた譜面の読み込み番号 */
let chartRequest = 0;
const clapPlayer = createClapPlayer("audio/scratch-clap.wav");
/** @type {number[]} */
let scratchTicks = [];
let clapScheduledUntil = -1;
let clapNeedIncludeStart = false;
let playSession = 0;

function resetClapSchedule() {
  clapPlayer.stopScheduled();
  clapScheduledUntil = -1;
  clapNeedIncludeStart = false;
}

// ---- 描画 ----

function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(frame);
}

/** @param {number} now */
function frame(now) {
  drawQueued = false;
  if (!current) return;
  if (playing) {
    const dt = lastFrame ? (now - lastFrame) / 1000 : 0;
    lastFrame = now;
    const prevTime = current.timeline.timeAt(tick);
    const nextTime = prevTime + dt * settings.rate;
    tick = current.timeline.tickAt(nextTime);
    if (tick >= current.chart.endTick) {
      tick = current.chart.endTick;
      setPlaying(false);
    }
    if (playing && settings.scratchClap && dt <= MAX_CLAP_DT_SEC) {
      const nowTime = current.timeline.timeAt(tick);
      if (clapScheduledUntil < 0) {
        clapScheduledUntil = tick;
        clapNeedIncludeStart = true;
      }
      const horizonTick = Math.min(current.chart.endTick, current.timeline.tickAt(nowTime + CLAP_LOOKAHEAD_SEC * settings.rate));
      const passed = collectPassedTicks(scratchTicks, clapScheduledUntil, horizonTick, clapNeedIncludeStart);
      if (passed.length > 0) {
        const offsets = computeClapOffsets(passed, nowTime, settings.rate, current.timeline.timeAt, CLAP_LOOKAHEAD_SEC);
        for (const o of offsets) clapPlayer.playAt(o);
      }
      clapScheduledUntil = Math.max(clapScheduledUntil, horizonTick);
      clapNeedIncludeStart = false;
    }
  }
  draw(ctx, canvasW, canvasH, {
    chart: current.chart,
    placement: current.placement,
    tick,
    hs: settings.hs,
    cover: settings.cover,
    spSide: settings.spSide,
    bpmAt: current.timeline.bpmAt,
    showBpm: settings.showBpm,
    skin: settings.skin,
  });
  updateReadout();
  if (playing) requestDraw();
}

function resizeCanvas() {
  const rect = el.laneWrap.getBoundingClientRect();
  laneWrapRect = rect;
  const dpr = window.devicePixelRatio || 1;
  canvasW = rect.width;
  canvasH = rect.height;
  seekTracksKey = "";
  el.canvas.width = Math.round(rect.width * dpr);
  el.canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  requestDraw();
}
new ResizeObserver(resizeCanvas).observe(el.laneWrap);
window.addEventListener("scroll", () => { laneWrapRect = null; }, { passive: true });
if (document.fonts) {
  const onFontsLoaded = () => {
    invalidateStaticCache();
    requestDraw();
  };
  void Promise.allSettled([
    document.fonts.load('700 16px "HappySkyMono"'),
    document.fonts.load('700 12px "HappySkyHUD"'),
    document.fonts.load('700 13px "HappySkyTitle"'),
  ]).then(onFontsLoaded);
  void document.fonts.ready.then(onFontsLoaded);
  document.fonts.addEventListener("loadingdone", onFontsLoaded);
}

/** @param {string} text @param {boolean} [error] */
function showMessage(text, error = false) {
  el.message.hidden = false;
  el.message.textContent = text;
  el.message.classList.toggle("error", error);
}

// ---- 表示値 ----

/** @param {number} sec */
const formatTime = (sec) => {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec - m * 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

function measureAt(/** @type {number} */ t) {
  if (!current) return null;
  const ms = current.chart.measures;
  let lo = 0;
  let hi = ms.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ms[mid].start <= t) lo = mid;
    else hi = mid - 1;
  }
  return { index: lo, measure: ms[lo] };
}

/** @param {GnRef} ref */
function referenceBpm(ref) {
  if (!current) return 150;
  const tl = current.timeline;
  if (ref === "current") return tl.bpmAt(tick);
  if (ref === "max") return tl.maxBpm;
  if (ref === "min") return tl.minBpm;
  return tl.mainBpm;
}

function updateReadout() {
  if (!current) return;
  const tl = current.timeline;
  const m = measureAt(tick);
  const measureText = m ? String(m.measure.label) : "-";
  if (lastReadout.measure !== measureText) {
    lastReadout.measure = measureText;
    el.roMeasure.textContent = measureText;
  }
  const timeText = `${formatTime(tl.timeAt(tick))} / ${current.endTimeText}`;
  if (lastReadout.time !== timeText) {
    lastReadout.time = timeText;
    el.roTime.textContent = timeText;
  }
  const bpm = tl.bpmAt(tick);
  const bpmText = formatBpm(bpm);
  if (lastReadout.bpm !== bpmText) {
    lastReadout.bpm = bpmText;
    el.roBpm.textContent = bpmText;
  }
  const gnText = String(Math.round(greenNumber(settings.hs, bpm, settings.cover)));
  if (lastReadout.gn !== gnText) {
    lastReadout.gn = gnText;
    el.roGn.textContent = gnText;
  }
}

function updateGnTable() {
  el.gnTable.replaceChildren();
  if (!current) return;
  const tl = current.timeline;
  /** @type {[string, number][]} */
  const rows =
    tl.minBpm === tl.maxBpm ? [["全体", tl.mainBpm]] : [["最小", tl.minBpm], ["最長", tl.mainBpm], ["最大", tl.maxBpm]];
  const seen = new Set();
  for (const [name, bpm] of rows) {
    if (seen.has(bpm)) continue;
    seen.add(bpm);
    const gn = greenNumber(settings.hs, bpm, settings.cover);
    const k = document.createElement("span");
    k.className = "k";
    k.textContent = name;
    const v = document.createElement("span");
    v.className = "v";
    v.textContent = `BPM ${formatBpm(bpm)}`;
    const g = document.createElement("span");
    g.className = "g";
    g.textContent = `${Math.round(gn)}  ${Math.round(greenToMs(gn))}ms`;
    el.gnTable.append(k, v, g);
  }
}

// ---- 設定の反映 ----

/** @param {number} hs */
function setHs(hs) {
  settings.hs = clampHs(hs);
  el.hs.value = settings.hs.toFixed(2);
  saveSettings();
  updateGnTable();
  requestDraw();
}

/**
 * 「FHS」がオンなら、緑数字・基準BPM・SUDDEN+・LIFT から HS を決め直す。
 * フローティング HS なので、曲の途中で BPM が変わっても HS は変えない。
 */
function applyGnLock() {
  if (!settings.gnLock || !current) return;
  setHs(hsForGreen(settings.gn, referenceBpm(settings.gnRef), settings.cover));
}

function syncHsLock() {
  const locked = settings.gnLock;
  el.hs.disabled = locked;
  document.querySelectorAll("[data-hs]").forEach((b) => {
    if (b instanceof HTMLButtonElement) b.disabled = locked;
  });
  el.applyGn.hidden = locked;
}

/** @param {Partial<LaneCover>} patch */
function setCover(patch) {
  settings.cover = normalizeCover({ ...settings.cover, ...patch });
  syncCoverInputs();
  if (settings.gnLock && current) {
    settings.hs = clampHs(hsForGreen(settings.gn, referenceBpm(settings.gnRef), settings.cover));
    el.hs.value = settings.hs.toFixed(2);
  }
  saveSettings();
  updateGnTable();
  requestDraw();
}

/** @type {readonly ["sudden", "hidden", "lift"]} */
const COVER_KEYS = ["sudden", "hidden", "lift"];

function syncCoverInputs() {
  for (const key of COVER_KEYS) {
    const on = /** @type {"suddenOn" | "hiddenOn" | "liftOn"} */ (`${key}On`);
    $(`${key}-on`, HTMLInputElement).checked = settings.cover[on];
    $(key, HTMLInputElement).value = String(settings.cover[key]);
    $(`${key}-range`, HTMLInputElement).value = String(settings.cover[key]);
  }
}

function rebuildPlacement() {
  if (!current) return;
  current.placement = applyOptions(
    current.chart,
    { sides: settings.sides, flip: settings.flip, legacy: settings.legacy, seed: settings.seed },
    current.timeline.timeAt,
  );
  resetClapSchedule();
  scratchTicks = collectScratchTicks(current.placement);
  renderPattern();
  requestDraw();
}

/**
 * レーンパターンを数字のタイルで並べる。元の鍵盤が白鍵か黒鍵かでタイルの色を分ける。
 * @param {HTMLElement} container
 * @param {readonly string[]} labels
 * @param {boolean} isDp
 */
function fillPattern(container, labels, isDp) {
  const sides = labels.map((label, i) => {
    const side = document.createElement("div");
    side.className = "pattern-side";
    const caption = document.createElement("span");
    caption.className = "pattern-caption";
    const isDigits = /^[1-7]{7}$/.test(label);
    caption.textContent = [isDp ? (i === 0 ? "1P" : "2P") : "", isDigits ? "" : label].filter(Boolean).join(" ");
    const tiles = document.createElement("div");
    tiles.className = "pattern-tiles";
    for (let lane = 0; lane < 7; lane++) {
      const tile = document.createElement("span");
      const digit = isDigits ? Number(label.charAt(lane)) : 0;
      tile.className = `tile ${digit === 0 ? "empty" : digit % 2 === 0 ? "black" : "white"}`;
      tile.textContent = digit === 0 ? "" : String(digit);
      tiles.append(tile);
    }
    if (caption.textContent) side.append(caption);
    side.append(tiles);
    return side;
  });
  container.replaceChildren(...sides);
}

function renderPattern() {
  if (!current) return;
  const isDp = current.chart.style === "DP";
  const labels = current.placement.laneLabels.slice(0, isDp ? 2 : 1);
  fillPattern(el.lanePattern, labels, isDp);
}

function syncOptionInputs() {
  const isDp = current?.chart.style === "DP";
  el.side2.hidden = !isDp;
  el.flipWrap.hidden = !isDp;
  el.spSideWrap.hidden = isDp;
  el.side1Label.textContent = isDp ? "1P" : "プレー";
  settings.sides.forEach((s, i) => {
    const select = /** @type {HTMLSelectElement} */ (document.querySelector(`[data-random="${i}"]`));
    const manual = /** @type {HTMLInputElement} */ (document.querySelector(`[data-manual="${i}"]`));
    select.value = s.kind;
    manual.hidden = s.kind !== "MANUAL";
    manual.value = s.manual;
    manual.classList.toggle("invalid", !isValidManual(s.manual));
  });
  el.sp2p.checked = settings.spSide === "2P";
  el.flip.checked = settings.flip;
  el.legacy.checked = settings.legacy;
}

// ---- 再生・移動 ----

function syncClapInputs() {
  el.scratchClap.checked = settings.scratchClap;
  el.clapVolume.value = String(settings.clapVolume);
  el.clapVolume.disabled = !settings.scratchClap;
  el.clapVolumeLabel.textContent = clapPlayer.hasError() && settings.scratchClap ? "読込失敗" : `${settings.clapVolume}%`;
  el.clapVolumeLabel.classList.toggle("dim", !settings.scratchClap);
  clapPlayer.setVolume(settings.clapVolume);
}

/** @param {boolean} on */
function setPlaying(on) {
  if (!current) return;
  if (!on) {
    playSession++;
    playing = false;
    lastFrame = 0;
    el.play.textContent = "再生";
    resetClapSchedule();
    requestDraw();
    return;
  }
  if (tick >= current.chart.endTick) tick = 0;
  const session = ++playSession;
  const startPlayback = () => {
    playing = true;
    lastFrame = 0;
    el.play.textContent = "停止";
    clapScheduledUntil = tick;
    clapNeedIncludeStart = true;
    requestDraw();
  };
  if (settings.scratchClap && !clapPlayer.isReady()) {
    void clapPlayer.unlock().then(() => {
      syncClapInputs();
      if (session !== playSession || !current) return;
      startPlayback();
    });
    return;
  }
  if (settings.scratchClap) void clapPlayer.unlock();
  startPlayback();
}

/** @param {number} t */
function seekTo(t) {
  if (!current) return;
  tick = Math.min(current.chart.endTick, Math.max(0, t));
  resetClapSchedule();
  requestDraw();
}

/** @param {number} delta 小節数 */
function jumpMeasure(delta) {
  if (!current) return;
  const m = measureAt(tick);
  if (!m) return;
  const ms = current.chart.measures;
  // 小節の途中にいるときは、戻る操作でまずその小節の頭へ
  const base = delta < 0 && tick > m.measure.start + 1 ? m.index + 1 : m.index;
  const target = ms[Math.min(ms.length - 1, Math.max(0, base + delta))];
  seekTo(target.start);
}

// ---- 曲リスト ----

function resetSongList() {
  visibleLimit = LIST_LIMIT;
  el.songList.scrollTop = 0;
  renderSongList();
}

/** @param {Song} song */
function createDiffsEl(song) {
  const filter = lastFilter;
  const parsed = lastParsedQuery;
  const style = filter?.style ?? settings.styleFilter;
  const availabilities = parsed?.availabilities ?? [];
  const diffs = document.createElement("div");
  diffs.className = "diffs";
  for (const ref of song.charts) {
    if (ref.style !== style) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "diff";
    b.dataset.style = ref.style;
    b.dataset.difficulty = ref.difficulty;
    const isActive =
      current?.song.tag === song.tag &&
      current.ref.style === ref.style &&
      current.ref.difficulty === ref.difficulty;
    b.classList.toggle("active", isActive);
    const isDim = filter ? !matchesChartFilter(song, ref, filter, availabilities) : false;
    b.classList.toggle("dim", isDim);
    const dot = document.createElement("span");
    dot.className = `dot ${ref.difficulty}`;
    const shortName = shortChartName(ref.style, ref.difficulty);
    b.append(dot, `${shortName} ${ref.level || "?"}`);
    b.title = `${shortName} · ${chartAvailability(ref)}`;
    if (!ref.acPlayable) {
      b.classList.add("notac");
      if (ref.csOnly) {
        const tag = document.createElement("span");
        tag.className = "cs-tag";
        tag.textContent = "CS";
        b.append(tag);
      }
    }
    b.addEventListener("click", () => void selectChart(song, ref));
    diffs.append(b);
  }
  return diffs;
}

/** @param {Song} song */
function toggleOpenSong(song) {
  const prevTag = openTag;
  openTag = prevTag === song.tag ? null : song.tag;
  if (prevTag) {
    const prevLi = songItemsByTag.get(prevTag);
    if (prevLi) {
      prevLi.classList.remove("open");
      prevLi.querySelector(".diffs")?.remove();
    }
  }
  if (openTag) {
    const nextLi = songItemsByTag.get(openTag);
    if (nextLi) {
      nextLi.classList.add("open");
      nextLi.append(createDiffsEl(song));
    }
  }
}

function syncActiveDiffButton() {
  for (const active of el.songList.querySelectorAll(".diff.active")) {
    active.classList.remove("active");
  }
  if (!current) return;
  const li = songItemsByTag.get(current.song.tag);
  if (!li) return;
  for (const btn of li.querySelectorAll(".diff")) {
    if (
      btn instanceof HTMLButtonElement &&
      btn.dataset.style === current.ref.style &&
      btn.dataset.difficulty === current.ref.difficulty
    ) {
      btn.classList.add("active");
      break;
    }
  }
}

/** @param {Song} song */
function createSongItem(song) {
  const li = document.createElement("li");
  li.className = "song";
  const open = song.tag === openTag;
  li.classList.toggle("open", open);

  const name = document.createElement("button");
  name.type = "button";
  name.className = "song-name";
  const title = document.createElement("span");
  title.className = "song-title";
  title.textContent = song.title;
  if (song.note) {
    // 同じ曲名の別譜面（家庭用版・旧バージョン版など）を見分けるための注記
    const note = document.createElement("span");
    note.className = "song-note";
    note.textContent = ` (${song.note})`;
    title.append(note);
  }
  const artist = document.createElement("span");
  artist.className = "song-artist";
  artist.textContent = [song.artist, song.version, song.bpmLabel ? `BPM ${song.bpmLabel}` : ""]
    .filter(Boolean)
    .join(" · ");
  name.append(title, artist);
  if (song.availability !== "AC") {
    const badge = document.createElement("span");
    badge.className = `avail ${song.availability === "家庭用のみ" ? "cs" : "gone"}`;
    badge.textContent = song.availability;
    name.append(badge);
  }
  name.addEventListener("click", () => toggleOpenSong(song));
  li.append(name);

  if (open) {
    li.append(createDiffsEl(song));
  }
  return li;
}

function updateSongListStatusAndMore() {
  const total = matchedSongs.length;
  el.songStatus.textContent =
    total > renderedCount ? `${total}曲中 ${renderedCount}曲を表示` : `${total}曲`;
  if (total > renderedCount) {
    const remaining = total - renderedCount;
    if (!moreRow) {
      moreRow = document.createElement("li");
      moreRow.className = "song-more";
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "btn wide";
      moreBtn.addEventListener("click", () => {
        const prevShown = renderedCount;
        visibleLimit += LIST_LIMIT;
        const firstAdded = appendSongItems(prevShown, Math.min(matchedSongs.length, visibleLimit));
        const nextBtn = firstAdded?.querySelector(".song-name");
        if (nextBtn instanceof HTMLElement) nextBtn.focus();
      });
      moreRow.append(moreBtn);
      el.songList.append(moreRow);
    }
    const btn = moreRow.firstElementChild;
    if (btn instanceof HTMLButtonElement) {
      btn.textContent = `さらに表示（残り ${remaining}曲）`;
    }
  } else if (moreRow) {
    moreRow.remove();
    moreRow = null;
  }
}

/**
 * 既存リストを破棄せずに指定範囲の曲だけを追記する
 * @param {number} startIdx
 * @param {number} endIdx
 * @returns {HTMLLIElement | null}
 */
function appendSongItems(startIdx, endIdx) {
  const frag = document.createDocumentFragment();
  /** @type {HTMLLIElement | null} */
  let firstAdded = null;
  for (let i = startIdx; i < endIdx; i++) {
    const song = matchedSongs[i];
    const li = createSongItem(song);
    if (!firstAdded) firstAdded = li;
    songItemsByTag.set(song.tag, li);
    frag.append(li);
  }
  if (moreRow) el.songList.insertBefore(frag, moreRow);
  else el.songList.append(frag);
  renderedCount = endIdx;
  updateSongListStatusAndMore();
  return firstAdded;
}

function renderSongList() {
  const activeFilter = {
    query: el.search.value,
    style: settings.styleFilter,
    level: settings.levelFilter,
    difficulty: settings.difficultyFilter,
    availability: settings.availabilityFilter,
    version: settings.versionFilter,
    sortOrder: settings.sortOrder,
  };
  const parsedQuery = parseQuery(activeFilter.query);
  lastFilter = activeFilter;
  lastParsedQuery = parsedQuery;
  matchedSongs = filterAndRankSongs(songIndex, activeFilter, versionOrder, parsedQuery);
  songItemsByTag.clear();
  moreRow = null;
  renderedCount = 0;
  el.songList.replaceChildren();
  appendSongItems(0, Math.min(matchedSongs.length, visibleLimit));
}

/**
 * @param {Song} song
 * @param {ChartRef} ref
 * @param {boolean} [refresh]
 */
async function selectChart(song, ref, refresh = false) {
  const request = ++chartRequest;
  setPlaying(false);
  showMessage("譜面を読み込んでいます");
  try {
    const chart = await loadChart(song, ref, refresh);
    // 読み込み中に別の譜面が選ばれたら、古い結果は捨てる
    if (request !== chartRequest) return;
    const timeline = createTimeline(chart.bpmChanges, chart.endTick);
    current = {
      song,
      ref,
      chart,
      timeline,
      placement: { notes: [], longs: [], laneLabels: [] },
      endTimeText: formatTime(timeline.timeAt(chart.endTick)),
    };
    tick = 0;
    lastReadout.measure = "";
    lastReadout.time = "";
    lastReadout.bpm = "";
    lastReadout.gn = "";
    seekTracksKey = "";
    el.message.hidden = true;
    history.replaceState(null, "", `#${song.tag}/${ref.style}/${ref.difficulty}`);
    el.chartTitle.textContent = song.note ? `${chart.title} (${song.note})` : chart.title;
    el.chartSub.textContent = [`${shortChartName(chart.style, chart.difficulty)} ☆${chart.level || "?"}`, chart.genre]
      .filter(Boolean)
      .join(" · ");
    el.chartArtist.textContent = chart.artist;
    for (const b of [el.play, el.rewind, el.refetch, el.jump, el.jumpMeasure]) b.disabled = false;
    const labels = chart.measures.map((m) => m.label);
    el.jumpMeasure.min = String(Math.min(...labels));
    el.jumpMeasure.max = String(Math.max(...labels));
    el.jumpMeasure.placeholder = `${el.jumpMeasure.min}〜${el.jumpMeasure.max}`;
    el.jumpMeasure.value = "";
    el.jumpMeasure.classList.remove("invalid");
    applyGnLock();
    syncOptionInputs();
    rebuildPlacement();
    updateChartInfo();
    updateGnTable();
    syncActiveDiffButton();
  } catch (e) {
    if (request !== chartRequest) return;
    showMessage(e instanceof Error ? e.message : String(e), true);
  }
}

/**
 * 譜面がどこで遊べるか
 * @param {ChartRef} ref
 */
function chartAvailability(ref) {
  if (ref.csOnly) return "家庭用のみの譜面";
  return ref.acPlayable ? "AC収録" : "現行AC未収録";
}

function updateChartInfo() {
  if (!current) return;
  const c = current.chart;
  const bss = c.longs.filter((l) => l.key === 0).length;
  const mss = c.longs.filter((l) => l.mss).length;
  const lines = [
    `ノーツ数：${c.declaredNotes || "-"}`,
    `CN ${c.longs.length - bss} · BSS ${bss - mss} · MSS ${mss}${c.hellCharge ? " · HCN" : ""}`,
    `小節 ${c.measures.length} · BPM変化 ${c.bpmChanges.length - 1}`,
    `${current.song.version}収録`,
  ];
  el.chartInfo.textContent = lines.join("\n");
  el.chartInfo.style.whiteSpace = "pre-line";
}

// ---- イベント ----

el.search.addEventListener("input", resetSongList);

for (const v of VERSIONS) {
  const option = document.createElement("option");
  option.value = String(v.no);
  option.textContent = v.name;
  el.versionFilter.append(option);
}
el.levelFilter.addEventListener("change", () => {
  settings.levelFilter = Number(el.levelFilter.value) || 0;
  saveSettings();
  resetSongList();
});
el.difficultyFilter.addEventListener("change", () => {
  settings.difficultyFilter = DIFFICULTIES.find((d) => d === el.difficultyFilter.value) ?? "";
  saveSettings();
  resetSongList();
});
el.availabilityFilter.addEventListener("change", () => {
  settings.availabilityFilter = AVAILABILITIES.find((a) => a === el.availabilityFilter.value) ?? "all";
  saveSettings();
  resetSongList();
});
el.versionFilter.addEventListener("change", () => {
  const v = Number(el.versionFilter.value);
  settings.versionFilter = Number.isInteger(v) ? v : -1;
  saveSettings();
  resetSongList();
});
el.sortOrder.addEventListener("change", () => {
  settings.sortOrder = el.sortOrder.value === "version" ? "version" : "title";
  saveSettings();
  resetSongList();
});

document.querySelectorAll("[data-style]").forEach((b) => {
  b.addEventListener("click", () => {
    const style = b.getAttribute("data-style") === "DP" ? "DP" : "SP";
    settings.styleFilter = style;
    saveSettings();
    document.querySelectorAll("[data-style]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    resetSongList();
  });
});

el.play.addEventListener("click", () => setPlaying(!playing));
el.rewind.addEventListener("click", () => seekTo(0));

function jumpToMeasure() {
  if (!current) return;
  const label = Number(el.jumpMeasure.value);
  const target = current.chart.measures.find((m) => m.label === label);
  el.jumpMeasure.classList.toggle("invalid", !target);
  if (target) seekTo(target.start);
}
el.jump.addEventListener("click", jumpToMeasure);
el.jumpMeasure.addEventListener("keydown", (e) => {
  if (e.key === "Enter") jumpToMeasure();
});
el.jumpMeasure.addEventListener("input", () => el.jumpMeasure.classList.remove("invalid"));
el.rate.addEventListener("change", () => {
  settings.rate = Number(el.rate.value) || 1;
  resetClapSchedule();
  saveSettings();
});

el.hs.addEventListener("change", () => setHs(Number(el.hs.value)));
document.querySelectorAll("[data-hs]").forEach((b) => {
  b.addEventListener("click", () => setHs(settings.hs + Number(b.getAttribute("data-hs"))));
});
el.gn.addEventListener("change", () => {
  settings.gn = Math.round(Number(el.gn.value)) || DEFAULTS.gn;
  saveSettings();
  applyGnLock();
});
el.gnRef.addEventListener("change", () => {
  const v = el.gnRef.value;
  settings.gnRef = v === "current" || v === "max" || v === "min" ? v : "main";
  saveSettings();
  applyGnLock();
});
el.applyGn.addEventListener("click", () => {
  settings.gn = Math.round(Number(el.gn.value)) || DEFAULTS.gn;
  setHs(hsForGreen(settings.gn, referenceBpm(settings.gnRef), settings.cover));
});
el.gnLock.addEventListener("change", () => {
  settings.gnLock = el.gnLock.checked;
  saveSettings();
  syncHsLock();
  applyGnLock();
});

for (const key of COVER_KEYS) {
  const on = /** @type {"suddenOn" | "hiddenOn" | "liftOn"} */ (`${key}On`);
  $(`${key}-on`, HTMLInputElement).addEventListener("change", (e) => {
    setCover({ [on]: /** @type {HTMLInputElement} */ (e.target).checked });
  });
  for (const id of [key, `${key}-range`]) {
    $(id, HTMLInputElement).addEventListener("input", (e) => {
      setCover({ [key]: Number(/** @type {HTMLInputElement} */ (e.target).value), [on]: true });
    });
  }
}

document.querySelectorAll("[data-random]").forEach((node) => {
  const select = /** @type {HTMLSelectElement} */ (node);
  const i = Number(select.getAttribute("data-random"));
  select.addEventListener("change", () => {
    const kind = RANDOM_KINDS.find((k) => k === select.value) ?? "OFF";
    settings.sides[i] = { ...settings.sides[i], kind };
    saveSettings();
    syncOptionInputs();
    rebuildPlacement();
  });
});
document.querySelectorAll("[data-manual]").forEach((node) => {
  const input = /** @type {HTMLInputElement} */ (node);
  const i = Number(input.getAttribute("data-manual"));
  input.addEventListener("input", () => {
    settings.sides[i] = { ...settings.sides[i], manual: input.value };
    input.classList.toggle("invalid", !isValidManual(input.value));
    saveSettings();
    if (isValidManual(input.value)) rebuildPlacement();
  });
});
function applySkin() {
  document.documentElement.dataset.skin = settings.skin;
}

el.skin.addEventListener("change", () => {
  settings.skin = el.skin.value === "happy-sky" ? "happy-sky" : "red-belt";
  applySkin();
  saveSettings();
  requestDraw();
});

el.showBpm.addEventListener("change", () => {
  settings.showBpm = el.showBpm.checked;
  saveSettings();
  requestDraw();
});
el.scratchClap.addEventListener("change", () => {
  settings.scratchClap = el.scratchClap.checked;
  if (!settings.scratchClap) resetClapSchedule();
  syncClapInputs();
  saveSettings();
  if (settings.scratchClap) void clapPlayer.unlock().then(() => syncClapInputs());
});
el.clapVolume.addEventListener("input", () => {
  settings.clapVolume = clampClapVolume(Number(el.clapVolume.value));
  syncClapInputs();
  saveSettings();
  if (settings.scratchClap && !clapPlayer.isReady()) void clapPlayer.unlock().then(() => syncClapInputs());
});
const unlockClapOnFirstGesture = () => {
  if (settings.scratchClap) void clapPlayer.unlock().then(() => syncClapInputs());
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && playing && settings.scratchClap) {
    lastFrame = 0;
    void clapPlayer.unlock().then(() => syncClapInputs());
  }
});
window.addEventListener("pointerdown", unlockClapOnFirstGesture, { once: true });
window.addEventListener("keydown", unlockClapOnFirstGesture, { once: true });
el.reroll.addEventListener("click", () => {
  settings.seed = newSeed();
  saveSettings();
  rebuildPlacement();
});
el.sp2p.addEventListener("change", () => {
  settings.spSide = el.sp2p.checked ? "2P" : "1P";
  seekTracksKey = "";
  saveSettings();
  requestDraw();
});
el.flip.addEventListener("change", () => {
  settings.flip = el.flip.checked;
  saveSettings();
  rebuildPlacement();
});
el.legacy.addEventListener("change", () => {
  settings.legacy = el.legacy.checked;
  saveSettings();
  rebuildPlacement();
});
el.refetch.addEventListener("click", () => {
  if (current) void selectChart(current.song, current.ref, true);
});

// ホイール・ドラッグで移動（上方向が曲の先）
el.laneWrap.addEventListener(
  "wheel",
  (e) => {
    if (!current) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
    const h = laneHeight(canvasW, canvasH, current.chart.style);
    seekTo(tick - dy / pxPerTick(h, settings.hs));
  },
  { passive: false },
);
/** @type {{ y: number, tick: number } | null} */
let drag = null;
/** @type {import("./render.js").SeekTrack | null} */
let seekingTrack = null;

function getSeekTracks() {
  if (!current) return [];
  const key = `${canvasW}x${canvasH}|${current.chart.style}|${settings.spSide}`;
  if (key !== seekTracksKey) {
    seekTracksKey = key;
    cachedSeekTracks = seekTracks(canvasW, canvasH, current.chart.style, settings.spSide);
  }
  return cachedSeekTracks;
}

/**
 * サイドフレームのシークバー領域にポインタがあるか判定する
 * @param {number} clientX
 * @param {number} clientY
 */
function hitSeekTrack(clientX, clientY) {
  if (!current) return null;
  const rect = laneWrapRect ?? el.laneWrap.getBoundingClientRect();
  laneWrapRect = rect;
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const tracks = getSeekTracks();
  return tracks.find((t) => x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) ?? null;
}

/**
 * @param {import("./render.js").SeekTrack} track
 * @param {number} clientY
 */
function seekFromTrack(track, clientY) {
  if (!current) return;
  const rect = laneWrapRect ?? el.laneWrap.getBoundingClientRect();
  laneWrapRect = rect;
  const y = clientY - rect.top;
  const usable = Math.max(1, track.trackH - track.markerH);
  const ratio = Math.min(1, Math.max(0, (y - track.trackTop - track.markerH / 2) / usable));
  seekTo(ratio * current.chart.endTick);
}

el.laneWrap.addEventListener("pointerenter", () => {
  laneWrapRect = el.laneWrap.getBoundingClientRect();
});
el.laneWrap.addEventListener("pointerdown", (e) => {
  if (!current) return;
  laneWrapRect = el.laneWrap.getBoundingClientRect();
  const track = hitSeekTrack(e.clientX, e.clientY);
  if (track) {
    seekingTrack = track;
    el.laneWrap.setPointerCapture(e.pointerId);
    el.laneWrap.classList.add("seeking");
    seekFromTrack(track, e.clientY);
    return;
  }
  drag = { y: e.clientY, tick };
  el.laneWrap.setPointerCapture(e.pointerId);
  el.laneWrap.classList.add("dragging");
});
el.laneWrap.addEventListener("pointermove", (e) => {
  if (seekingTrack) {
    seekFromTrack(seekingTrack, e.clientY);
    return;
  }
  if (drag && current) {
    const h = laneHeight(canvasW, canvasH, current.chart.style);
    seekTo(drag.tick + (e.clientY - drag.y) / pxPerTick(h, settings.hs));
    return;
  }
  const hovered = Boolean(hitSeekTrack(e.clientX, e.clientY));
  if (hovered !== isSeekHover) {
    isSeekHover = hovered;
    el.laneWrap.classList.toggle("seek-hover", hovered);
  }
});
const endDrag = () => {
  drag = null;
  seekingTrack = null;
  el.laneWrap.classList.remove("dragging", "seeking");
};
el.laneWrap.addEventListener("pointerup", endDrag);
el.laneWrap.addEventListener("pointercancel", endDrag);
el.laneWrap.addEventListener("pointerleave", () => {
  if (!seekingTrack && isSeekHover) {
    isSeekHover = false;
    el.laneWrap.classList.remove("seek-hover");
  }
});

document.addEventListener("keydown", (e) => {
  const t = e.target;
  if (t instanceof HTMLSelectElement) return;
  if (t instanceof HTMLInputElement && t.type !== "range" && t.type !== "checkbox") return;
  if (!current) return;
  const hsStep = e.shiftKey ? 0.25 : 0.01;
  switch (e.key) {
    case " ":
      setPlaying(!playing);
      break;
    case "ArrowUp":
      jumpMeasure(1);
      break;
    case "ArrowDown":
      jumpMeasure(-1);
      break;
    case "ArrowRight":
      if (!settings.gnLock) setHs(settings.hs + hsStep);
      break;
    case "ArrowLeft":
      if (!settings.gnLock) setHs(settings.hs - hsStep);
      break;
    case "Home":
      seekTo(0);
      break;
    default:
      return;
  }
  e.preventDefault();
});

// ---- 起動 ----

function initInputs() {
  el.levelFilter.value = String(settings.levelFilter);
  el.difficultyFilter.value = settings.difficultyFilter;
  el.availabilityFilter.value = settings.availabilityFilter;
  el.skin.value = settings.skin;
  applySkin();
  el.showBpm.checked = settings.showBpm;
  syncClapInputs();
  el.versionFilter.value = String(settings.versionFilter);
  el.sortOrder.value = settings.sortOrder;
  el.hs.value = settings.hs.toFixed(2);
  el.gn.value = String(settings.gn);
  el.gnRef.value = settings.gnRef;
  el.gnLock.checked = settings.gnLock;
  syncHsLock();
  el.rate.value = String(settings.rate);
  document.querySelectorAll("[data-style]").forEach((x) =>
    x.setAttribute("aria-pressed", String(x.getAttribute("data-style") === settings.styleFilter)),
  );
  syncCoverInputs();
  syncOptionInputs();
}

/**
 * URL の # 以降を戻す。壊れた %xx があれば、譜面を開かずに起動を続ける
 * @param {string} hash
 */
function decodeHash(hash) {
  try {
    return decodeURIComponent(hash);
  } catch (e) {
    console.warn("URL の # 以降を読めなかったので、譜面を開かずに起動します:", e);
    return "";
  }
}

async function start() {
  initInputs();
  showMessage("左の一覧から曲と難易度を選んでください");
  try {
    songs = await loadSongs();
  } catch (e) {
    el.songStatus.textContent = e instanceof Error ? e.message : String(e);
    return;
  }
  songIndex = buildSearchIndex(songs);
  const [tag, style, difficulty] = decodeHash(location.hash.slice(1)).split("/");
  const song = songs.find((s) => s.tag === tag);
  const ref = song?.charts.find((c) => c.style === style && c.difficulty === difficulty);
  if (song && ref) {
    openTag = song.tag;
    settings.styleFilter = ref.style;
    initInputs();
    renderSongList();
    await selectChart(song, ref);
  } else {
    renderSongList();
  }
}

void start();
