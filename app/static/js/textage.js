// @ts-check
// textage から楽曲表と譜面を読み込む（取得はアプリ本体の /tx/ を経由する。src/TextageProxy.cs）

import { decodeChart } from "./decode.js";

/** @typedef {import("./types.js").Song} Song */
/** @typedef {import("./types.js").ChartRef} ChartRef */
/** @typedef {import("./types.js").Chart} Chart */
/** @typedef {import("./types.js").PlayStyle} PlayStyle */
/** @typedef {import("./types.js").Difficulty} Difficulty */

/**
 * @param {string} path
 * @param {boolean} [refresh]
 */
async function fetchText(path, refresh = false) {
  const res = await fetch(`/tx/${path}${refresh ? "?refresh=1" : ""}`);
  const text = await res.text();
  if (!res.ok) throw new Error(text || `取得に失敗しました（${res.status}）: ${path}`);
  return text;
}

// ---- Worker でスクリプトを実行する ----

/** textage のスクリプト1回ぶんの実行（待ち時間を含む）に許す時間 */
const SCRIPT_TIMEOUT_MS = 30000;

/** @type {Worker | null} */
let worker = null;
let nextId = 1;
/** @type {Map<number, { resolve: (v: Record<string, unknown>) => void, reject: (e: Error) => void }>} */
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  const w = new Worker(new URL("./sandbox-worker.js", import.meta.url), { type: "module" });
  w.onmessage = (/** @type {MessageEvent<{ id: number, values?: Record<string, unknown>, warning?: string, error?: string }>} */ e) => {
    const job = pending.get(e.data.id);
    if (!job) return;
    pending.delete(e.data.id);
    if (e.data.warning) console.warn("textage スクリプト実行時の警告:", e.data.warning);
    if (e.data.values) job.resolve(e.data.values);
    else job.reject(new Error(`スクリプトの実行に失敗しました: ${e.data.error ?? "不明なエラー"}`));
    // 1ジョブごとに Worker を破棄し、外部スクリプトが組み込みオブジェクトや状態を
    // 次のジョブへ持ち越せないようにする。並列ジョブが残っている間は維持する。
    if (pending.size === 0 && worker) {
      worker.terminate();
      worker = null;
    }
  };
  w.onerror = (e) => {
    const err = new Error(`Worker でエラーが起きました: ${e.message}`);
    if (worker === w) worker = null;
    pending.forEach((job) => job.reject(err));
    pending.clear();
    w.terminate();
  };
  worker = w;
  return w;
}

/**
 * @param {string[]} scripts
 * @param {Record<string, unknown>} preset
 * @param {string[]} pick
 * @returns {Promise<Record<string, unknown>>}
 */
function runScripts(scripts, preset, pick) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    // 終わらないスクリプト（無限ループなど）で固まらないよう、時間を過ぎたら Worker ごと止める
    const timer = setTimeout(() => {
      stopWorker(new Error(`textage のスクリプトが ${SCRIPT_TIMEOUT_MS / 1000} 秒以内に終わりませんでした`));
    }, SCRIPT_TIMEOUT_MS);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    getWorker().postMessage({ id, scripts, preset, pick });
  });
}

/**
 * Worker を止め、待っている処理をすべて失敗にする。次の実行では新しい Worker を作る
 * @param {Error} err
 */
function stopWorker(err) {
  worker?.terminate();
  worker = null;
  const jobs = [...pending.values()];
  pending.clear();
  jobs.forEach((job) => job.reject(err));
}

// ---- 楽曲表 ----

/**
 * actbl の列: [フラグ, (レベル, 属性) × 11]。種別の並びは SBo SB SN SH SA SX DB DN DH DA DX。
 * 属性の 1 ビット目が「譜面データあり」。
 * @type {readonly { type: number, style: PlayStyle, difficulty: Difficulty, char2: string }[]}
 */
const CHART_TYPES = [
  { type: 1, style: "SP", difficulty: "BEGINNER", char2: "P" },
  { type: 0, style: "SP", difficulty: "BEGINNER", char2: "B" },
  { type: 2, style: "SP", difficulty: "NORMAL", char2: "N" },
  { type: 3, style: "SP", difficulty: "HYPER", char2: "H" },
  { type: 4, style: "SP", difficulty: "ANOTHER", char2: "A" },
  { type: 5, style: "SP", difficulty: "LEGGENDARIA", char2: "X" },
  { type: 6, style: "DP", difficulty: "BEGINNER", char2: "B" },
  { type: 7, style: "DP", difficulty: "NORMAL", char2: "N" },
  { type: 8, style: "DP", difficulty: "HYPER", char2: "H" },
  { type: 9, style: "DP", difficulty: "ANOTHER", char2: "A" },
  { type: 10, style: "DP", difficulty: "LEGGENDARIA", char2: "X" },
];

/** @type {DOMParser | null} */
let htmlParser = null;
const HTML_MARKUP_RE = /[<&]/;

/** @param {unknown} html */
export function plainText(html) {
  if (typeof html !== "string") return "";
  if (!HTML_MARKUP_RE.test(html)) {
    return html.replace(/\s+/g, " ").trim();
  }
  htmlParser ??= new DOMParser();
  const doc = htmlParser.parseFromString(html.replace(/<br\s*\/?>/gi, " "), "text/html");
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** @param {unknown} v */
const asRecord = (v) => (v && typeof v === "object" ? /** @type {Record<string, unknown>} */ (v) : {});

/** titletbl のバージョン番号 → 名前（textage の表記に合わせる） */
const VERSION_NAMES = [
  "家庭用", "1st style", "2nd style", "3rd style", "4th style", "5th style", "6th style", "7th style",
  "8th style", "9th style", "10th style", "IIDX RED", "HAPPY SKY", "DistorteD", "GOLD", "DJ TROOPERS",
  "EMPRESS", "SIRIUS", "Resort Anthem", "Lincle", "tricoro", "SPADA", "PENDUAL", "copula", "SINOBUZ",
  "CANNON BALLERS", "Rootage", "HEROIC VERSE", "BISTROVER", "CastHour", "RESIDENT", "EPOLIS",
  "Pinky Crush", "Sparkle Shower", "ZINRAI", "substream",
];

/**
 * バージョンの並び順。substream は 1st と 2nd の間、家庭用は最後に置く
 * @param {number} no
 */
export const versionOrder = (no) => (no === 35 ? 1.5 : no === 0 ? 1000 : no);

/** 絞り込み用のバージョン一覧（発売順） */
export const VERSIONS = VERSION_NAMES.map((name, no) => ({ no, name })).sort(
  (a, b) => versionOrder(a.no) - versionOrder(b.no),
);

/**
 * 属性のビット: 1=譜面データあり, 2=公式12段階, 4=現行ACに収録, 8=CN/BSSあり
 * 曲のフラグ（表の先頭）の 1 ビット目は「曲が現行ACに収録されている」。
 * AC版の表に譜面があればそれを使い、なければ家庭用版の表から補う。
 * @param {unknown} acRow
 * @param {unknown[]} csRows
 * @param {boolean} consumerSong 家庭用出身で現行ACにない曲か
 * @returns {ChartRef[]}
 */
function chartsOf(acRow, csRows, consumerSong) {
  /** @type {ChartRef[]} */
  const out = [];
  /** @param {unknown} row @param {number} type */
  const cell = (row, type) =>
    Array.isArray(row) ? { level: Number(row[type * 2 + 1]), attr: Number(row[type * 2 + 2]) } : { level: 0, attr: 0 };
  for (const def of CHART_TYPES) {
    if (out.some((c) => c.style === def.style && c.difficulty === def.difficulty)) continue;
    const ac = cell(acRow, def.type);
    const cs = csRows.map((r) => cell(r, def.type)).find((c) => c.attr & 1);
    const found = ac.attr & 1 ? ac : cs;
    if (!found) continue;
    out.push({
      style: def.style,
      difficulty: def.difficulty,
      char2: def.char2,
      level: Number.isFinite(found.level) ? found.level : 0,
      acPlayable: Array.isArray(acRow) && (Number(acRow[0]) & 1) === 1 && (ac.attr & 1) !== 0 && (ac.attr & 4) !== 0,
      // 家庭用版の表にしかない譜面と、家庭用のみの曲の譜面
      csOnly: consumerSong || (ac.attr & 1) === 0,
    });
  }
  return out;
}

/**
 * 表の末尾にある注記（例 "(CS9th)"）を取り出す
 * @param {unknown} row
 */
function noteOf(row) {
  if (!Array.isArray(row)) return "";
  const last = row[23];
  return typeof last === "string" ? plainText(last).replace(/^\((.*)\)$/, "$1") : "";
}

/**
 * @param {boolean} [refresh]
 * @returns {Promise<Song[]>}
 */
export async function loadSongs(refresh = false) {
  // cstbl は cstbl.js / cstbl1.js / cstbl2.js に分かれていて、同じ配列に足していく。
  // 上流取得の 1 秒間隔制御は C# 側（TextageProxy.cs）で保証されるため、キャッシュ済み起動時は並列取得できる。
  const names = ["titletbl.js", "actbl.js", "cstbl.js", "cstbl1.js", "cstbl2.js", "datatbl.js"];
  const scripts = await Promise.all(names.map((name) => fetchText(name, refresh)));
  const v = await runScripts(scripts, {}, ["titletbl", "actbl", "cstbl", "datatbl"]);
  const titles = asRecord(v.titletbl);
  const ac = asRecord(v.actbl);
  // cstbl は添字1から始まる疎配列なので、穴を除いてから使う
  const cs = Array.isArray(v.cstbl) ? v.cstbl.filter((t) => t !== undefined).map(asRecord) : [];
  const data = asRecord(v.datatbl);

  /** @type {Song[]} */
  const songs = [];
  for (const [tag, row] of Object.entries(titles)) {
    if (!Array.isArray(row)) continue;
    const acRow = Object.prototype.hasOwnProperty.call(ac, tag) ? ac[tag] : undefined;
    const csRows = cs
      .map((t) => (Object.prototype.hasOwnProperty.call(t, tag) ? t[tag] : undefined))
      .filter((r) => r !== undefined);
    const ver = Number(row[0]);
    const inCurrentAc = Array.isArray(acRow) && (Number(acRow[0]) & 1) === 1;
    // バージョン 0 は textage で「Consumer only」（家庭用出身の曲）
    const consumerSong = !inCurrentAc && (ver === 0 || !Array.isArray(acRow));
    const charts = chartsOf(acRow, csRows, consumerSong);
    if (charts.length === 0) continue;
    const dataRow = Object.prototype.hasOwnProperty.call(data, tag) ? data[tag] : undefined;
    /** @type {import("./types.js").Availability} */
    const availability = inCurrentAc ? "AC" : consumerSong ? "家庭用のみ" : "現行AC未収録";
    songs.push({
      tag,
      dir: ver === 35 ? "s" : String(ver),
      genre: plainText(row[3]),
      artist: plainText(row[4]),
      title: plainText(row[5]) + (row[6] ? ` ${plainText(row[6])}` : ""),
      bpmLabel: Array.isArray(dataRow) ? plainText(dataRow[11]) : "",
      note: noteOf(acRow) || csRows.map(noteOf).find((n) => n) || "",
      version: VERSION_NAMES[ver] ?? "",
      versionNo: ver,
      availability,
      charts,
    });
  }
  return songs.sort((a, b) => a.title.localeCompare(b.title, "ja"));
}

// ---- 譜面 ----

/**
 * bms2jsh.js の冒頭で決まる変数の初期値
 * @param {ChartRef} ref
 */
function chartPreset(ref) {
  const char1 = ref.style === "SP" ? "1" : "D";
  const c = ref.char2;
  /** @type {Record<string, unknown>} */
  const p = {
    s: `?${char1}${c}`,
    LNDEF: 384,
    genre: "", title: "", artist: "", bpm: "",
    key: ref.style === "SP" ? 7 : 14, ky: 7, back: 7,
    hs: 1, gap: 1, ty: 1, k: ref.style === "SP" ? 1 : 0,
    cncnt: 0, bsscnt: 0, legacy: 0, prt: 0, pty: 0,
    soflan: 0, level: 0, notes: 0, measure: 0,
    a: 0, l: 0, m: 0, g: 0, db: 0, p1o: 0, hps: 0, flp: 0, off: 0,
    lnln: 0, lnst: 0, lned: 0, alls: 0, hids: 0, sran: 0, kuro: 0, sftkey: 0, os: 0, hcn: 0, ttl: 0,
    ln: [], sp: [], dp: [], tc: [], c1: [], c2: [], cn: [],
    sc32: [], sc32base: [], sc32loop: [],
  };
  if (c === "X") { p.a = 1; p.kuro = 1; }
  if (c === "A") p.a = 1;
  if (c === "N") { p.l = 1; p.hps = 1; }
  if (c === "H") p.hps = 1;
  if (c === "B") { p.l = 1; p.g = 1; }
  if (c === "P") { p.l = 1; p.hps = 1; p.pty = 1; p.g = 1; }
  return p;
}

/**
 * 譜面ページから、ページ内に直接書かれたスクリプトだけを取り出す
 * @param {string} html
 */
function inlineScript(html) {
  htmlParser ??= new DOMParser();
  const doc = htmlParser.parseFromString(html, "text/html");
  const blocks = [...doc.querySelectorAll("script")]
    .filter((s) => !s.hasAttribute("src"))
    .map((s) => s.textContent ?? "");
  const body = blocks.find((b) => /measure\s*=/.test(b));
  if (!body) throw new Error("譜面ページの形式が想定と違います（measure が見つかりません）");
  return body.replace(/^\s*<!--/, "").replace(/\/\/\s*-->\s*$/, "");
}

/**
 * @param {Song} song
 * @param {ChartRef} ref
 * @param {boolean} [refresh]
 * @returns {Promise<Chart>}
 */
export async function loadChart(song, ref, refresh = false) {
  const html = await fetchText(`${song.dir}/${song.tag}.html`, refresh);
  const v = await runScripts([inlineScript(html)], chartPreset(ref), [
    "sp", "dp", "c1", "c2", "tc", "ln", "LNDEF", "measure", "gap", "bpm", "notes", "hcn", "title", "artist", "genre",
  ]);
  const decoded = decodeChart(
    {
      sp: v.sp, dp: v.dp, c1: v.c1, c2: v.c2, tc: v.tc, ln: v.ln, lndef: v.LNDEF,
      measure: v.measure, gap: v.gap, bpm: v.bpm,
    },
    ref.style,
  );
  return {
    ...decoded,
    title: plainText(v.title) || song.title,
    artist: plainText(v.artist) || song.artist,
    genre: plainText(v.genre) || song.genre,
    bpmLabel: plainText(v.bpm) || song.bpmLabel,
    style: ref.style,
    difficulty: ref.difficulty,
    level: ref.level,
    declaredNotes: Number(v.notes) || 0,
    hellCharge: Number(v.hcn) === 1,
  };
}
