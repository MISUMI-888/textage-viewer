// @ts-check
// 楽曲検索の正規化・インデックス化・クエリ解析・絞り込み/順位付け（純粋関数）

/** @typedef {import("./types.js").Difficulty} Difficulty */
/** @typedef {import("./types.js").PlayStyle} PlayStyle */
/** @typedef {import("./types.js").Song} Song */
/** @typedef {import("./types.js").ChartRef} ChartRef */
/** @typedef {"all" | "ac" | "cs" | "gone"} AvailabilityFilter */
/** @typedef {"" | Difficulty} DifficultyFilter */

/**
 * @typedef {object} BpmRange
 * @property {number | null} min
 * @property {number | null} max
 * @property {boolean} isSoflan
 */

/**
 * @typedef {object} IndexedSong
 * @property {Song} song
 * @property {string} titleNorm
 * @property {string} titleCompact
 * @property {string} metaNorm
 * @property {string} metaCompact
 * @property {number | null} bpmMin
 * @property {number | null} bpmMax
 * @property {boolean} isSoflan
 */

/**
 * @typedef {object} SearchTerm
 * @property {string} norm
 * @property {string} compact
 */

/**
 * @typedef {object} BpmFilter
 * @property {number | null} min
 * @property {number | null} max
 */

/**
 * @typedef {object} ParsedQuery
 * @property {SearchTerm[]} terms
 * @property {SearchTerm[]} soflanTerms
 * @property {string} fullTermNorm
 * @property {string} fullTermCompact
 * @property {BpmFilter[]} bpmFilters
 * @property {boolean} requireSoflan
 * @property {Array<"ac" | "cs" | "gone">} availabilities
 */

/**
 * @typedef {object} SearchFilter
 * @property {string} query
 * @property {PlayStyle} style
 * @property {number} level
 * @property {DifficultyFilter} difficulty
 * @property {AvailabilityFilter} availability
 * @property {number} version
 * @property {"title" | "version"} sortOrder
 */

const NON_ASCII_RE = /[^\x00-\x7f]/;
const DECORATION_RE = /[яЯёЁеЕиИøØßæÆœŒ×]/g;
/** @type {Readonly<Record<string, string>>} */
const DECORATION_CHAR_MAP = {
  я: "r",
  Я: "r",
  ё: "e",
  Ё: "e",
  е: "e",
  Е: "e",
  и: "n",
  И: "n",
  ø: "o",
  Ø: "o",
  ß: "ss",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  "×": "x",
};

/**
 * 文字列を表記ゆれ吸収用に正規化する（日本語の濁点・半濁点は保持）。
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  if (!NON_ASCII_RE.test(text)) {
    return text.toLowerCase().replace(/\s+/g, " ").trim();
  }
  let out = text.normalize("NFKC");
  out = out.replace(DECORATION_RE, (ch) => DECORATION_CHAR_MAP[ch] ?? ch);
  // NFD 後に結合ラテン発音記号 (U+0300-U+036F) のみ除去し、U+3099/U+309A は残す
  out = out.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
  out = out.toLowerCase();
  out = out.replace(/[\u30a1-\u30f6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60),
  );
  return out.replace(/\s+/g, " ").trim();
}

/**
 * 正規化済み文字列から記号・空白を除去する。
 * @param {string} normalized
 * @returns {string}
 */
export function compactText(normalized) {
  return normalized.replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * BPM 表記から最小値・最大値・ソフラン有無を抽出する。
 * @param {string} bpmLabel
 * @returns {BpmRange}
 */
export function parseBpmRange(bpmLabel) {
  const nums = (bpmLabel.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (nums.length === 0) {
    return { min: null, max: null, isSoflan: /[~〜～]/.test(bpmLabel) };
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const isSoflan =
    /[~〜～]/.test(bpmLabel) ||
    (/[~〜～-]/.test(bpmLabel) && nums.length >= 2 && min !== max);
  return { min, max, isSoflan };
}

/**
 * 楽曲配列から検索用インデックスを事前構築する。
 * @param {readonly Song[]} songs
 * @returns {IndexedSong[]}
 */
export function buildSearchIndex(songs) {
  return songs.map((song) => {
    const titleNorm = normalizeText(song.title);
    const metaNorm = normalizeText(
      `${song.artist} ${song.genre} ${song.version} ${song.note} ${song.bpmLabel}`,
    );
    const bpm = parseBpmRange(song.bpmLabel);
    return {
      song,
      titleNorm,
      titleCompact: compactText(titleNorm),
      metaNorm,
      metaCompact: compactText(metaNorm),
      bpmMin: bpm.min,
      bpmMax: bpm.max,
      isSoflan: bpm.isSoflan,
    };
  });
}

/**
 * 検索クエリ文字列を構造化条件に分解する。
 * @param {string} rawQuery
 * @returns {ParsedQuery}
 */
export function parseQuery(rawQuery) {
  /** @type {SearchTerm[]} */
  const terms = [];
  /** @type {SearchTerm[]} */
  const soflanTerms = [];
  /** @type {BpmFilter[]} */
  const bpmFilters = [];
  /** @type {Set<"ac" | "cs" | "gone">} */
  const availabilitySet = new Set();
  let requireSoflan = false;

  const tokens = rawQuery.trim().split(/[\s\u3000]+/).filter(Boolean);
  for (const raw of tokens) {
    const token = raw.normalize("NFKC").toLowerCase();
    if (token === "bpm:soflan" || token === "is:soflan") {
      requireSoflan = true;
      continue;
    }
    if (token === "is:ac" || token === "is:cs" || token === "is:gone") {
      availabilitySet.add(/** @type {"ac" | "cs" | "gone"} */ (token.slice(3)));
      continue;
    }
    if (token.startsWith("bpm:")) {
      const expr = token.slice(4);
      const range = expr.match(/^(\d+(?:\.\d+)?)[~〜～-](\d+(?:\.\d+)?)$/);
      if (range) {
        const a = Number(range[1]);
        const b = Number(range[2]);
        bpmFilters.push({ min: Math.min(a, b), max: Math.max(a, b) });
        continue;
      }
      const lower = expr.match(/^(?:>=(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\+)$/);
      if (lower) {
        bpmFilters.push({ min: Number(lower[1] ?? lower[2]), max: null });
        continue;
      }
      const upper = expr.match(/^(?:<=|-)?(\d+(?:\.\d+)?)$/);
      if (upper && (expr.startsWith("<=") || expr.startsWith("-"))) {
        bpmFilters.push({ min: null, max: Number(upper[1]) });
        continue;
      }
      const exact = expr.match(/^(\d+(?:\.\d+)?)$/);
      if (exact) {
        const n = Number(exact[1]);
        bpmFilters.push({ min: n, max: n });
        continue;
      }
    }
    const norm = normalizeText(raw);
    const compact = compactText(norm);
    if (!norm && !compact) continue;
    if (norm === "soflan" || norm === "そふらん") {
      soflanTerms.push({ norm, compact });
    } else {
      terms.push({ norm, compact });
    }
  }

  const fullTermNorm = terms.map((t) => t.norm).join(" ");
  return {
    terms,
    soflanTerms,
    fullTermNorm,
    fullTermCompact: compactText(fullTermNorm),
    bpmFilters,
    requireSoflan,
    availabilities: [...availabilitySet],
  };
}

/**
 * 1つの検索語が対象テキスト（通常または compact）に含まれるか判定する。
 * @param {string} normText
 * @param {string} compactTarget
 * @param {SearchTerm} term
 * @returns {boolean}
 */
function matchesTerm(normText, compactTarget, term) {
  return (
    normText.includes(term.norm) ||
    (term.compact !== "" && compactTarget.includes(term.compact))
  );
}

/**
 * 譜面単体がスタイル・レベル・難易度・収録条件に一致するか判定する。
 * @param {Song} song
 * @param {ChartRef} chart
 * @param {Pick<SearchFilter, "style" | "level" | "difficulty" | "availability">} filter
 * @param {readonly ("ac" | "cs" | "gone")[]} [queryAvailabilities]
 * @returns {boolean}
 */
export function matchesChartFilter(song, chart, filter, queryAvailabilities = []) {
  void song;
  if (chart.style !== filter.style) return false;
  if (filter.level !== 0 && chart.level !== filter.level) return false;
  if (filter.difficulty !== "" && chart.difficulty !== filter.difficulty) {
    return false;
  }
  if (filter.availability === "ac" && !chart.acPlayable) return false;
  if (filter.availability === "cs" && !chart.csOnly) return false;
  for (const av of queryAvailabilities) {
    if (av === "ac" && !chart.acPlayable) return false;
    if (av === "cs" && !chart.csOnly) return false;
  }
  return true;
}

/**
 * @param {IndexedSong} item
 * @param {SearchFilter} filter
 * @param {readonly ("ac" | "cs" | "gone")[]} queryAvailabilities
 * @returns {boolean}
 */
function matchesCharts(item, filter, queryAvailabilities) {
  const { song } = item;
  if (filter.version >= 0 && song.versionNo !== filter.version) return false;
  if (filter.availability === "gone" && song.availability !== "現行AC未収録") {
    return false;
  }
  if (queryAvailabilities.includes("gone") && song.availability !== "現行AC未収録") {
    return false;
  }
  return song.charts.some((c) =>
    matchesChartFilter(song, c, filter, queryAvailabilities),
  );
}

/**
 * @param {IndexedSong} item
 * @param {readonly BpmFilter[]} bpmFilters
 * @returns {boolean}
 */
function matchesBpmFilters(item, bpmFilters) {
  if (bpmFilters.length === 0) return true;
  if (item.bpmMin === null || item.bpmMax === null) return false;
  const min = item.bpmMin;
  const max = item.bpmMax;
  return bpmFilters.every((bf) => {
    if (bf.min !== null && max < bf.min) return false;
    if (bf.max !== null && min > bf.max) return false;
    return true;
  });
}

/**
 * @param {IndexedSong} item
 * @param {ParsedQuery} parsed
 * @returns {number}
 */
function rankItem(item, parsed) {
  if (
    parsed.fullTermNorm !== "" &&
    (item.titleNorm === parsed.fullTermNorm ||
      (parsed.fullTermCompact !== "" &&
        item.titleCompact === parsed.fullTermCompact))
  ) {
    return 0;
  }
  if (
    parsed.fullTermNorm !== "" &&
    (item.titleNorm.startsWith(parsed.fullTermNorm) ||
      (parsed.fullTermCompact !== "" &&
        item.titleCompact.startsWith(parsed.fullTermCompact)))
  ) {
    return 1;
  }
  let titleHits = 0;
  for (const term of parsed.terms) {
    if (matchesTerm(item.titleNorm, item.titleCompact, term)) titleHits++;
  }
  if (titleHits === parsed.terms.length) return 2;
  if (titleHits > 0) return 3;
  return 4;
}

/**
 * インデックス済み楽曲を条件で絞り込み、優先度とソート順で返す。
 * @param {readonly IndexedSong[]} index
 * @param {SearchFilter} filter
 * @param {(no: number) => number} versionOrderFn
 * @param {ParsedQuery} [parsed]
 * @returns {Song[]}
 */
export function filterAndRankSongs(index, filter, versionOrderFn, parsed = parseQuery(filter.query)) {
  /** @type {Array<{ item: IndexedSong, rank: number }>} */
  const matched = [];

  for (const item of index) {
    if (!matchesCharts(item, filter, parsed.availabilities)) continue;
    if (parsed.requireSoflan && !item.isSoflan) continue;
    if (!matchesBpmFilters(item, parsed.bpmFilters)) continue;

    const okSoflan = parsed.soflanTerms.every(
      (t) =>
        item.isSoflan ||
        matchesTerm(item.titleNorm, item.titleCompact, t) ||
        matchesTerm(item.metaNorm, item.metaCompact, t),
    );
    if (!okSoflan) continue;

    const okTerms = parsed.terms.every(
      (t) =>
        matchesTerm(item.titleNorm, item.titleCompact, t) ||
        matchesTerm(item.metaNorm, item.metaCompact, t),
    );
    if (!okTerms) continue;

    const rank = parsed.terms.length > 0 ? rankItem(item, parsed) : 0;
    matched.push({ item, rank });
  }

  matched.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (filter.sortOrder === "version") {
      return (
        versionOrderFn(a.item.song.versionNo) -
        versionOrderFn(b.item.song.versionNo)
      );
    }
    return 0;
  });

  return matched.map((entry) => entry.item.song);
}
