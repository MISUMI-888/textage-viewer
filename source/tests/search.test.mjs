import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchIndex,
  compactText,
  filterAndRankSongs,
  matchesChartFilter,
  normalizeText,
  parseBpmRange,
  parseQuery,
} from "../../app/static/js/search.js";

/** @param {Partial<import("../../app/static/js/types.js").Song>} overrides */
function makeSong(overrides) {
  return {
    tag: "t",
    dir: "31",
    title: "",
    artist: "",
    genre: "",
    bpmLabel: "150",
    note: "",
    version: "31 EPOLIS",
    versionNo: 31,
    availability: "AC",
    charts: [
      {
        style: "SP",
        difficulty: "ANOTHER",
        char2: "A",
        level: 12,
        acPlayable: true,
        csOnly: false,
      },
    ],
    ...overrides,
  };
}

const baseFilter = {
  query: "",
  style: "SP",
  level: 0,
  difficulty: "",
  availability: "all",
  version: -1,
  sortOrder: "title",
};

const verOrder = (no) => (no === 0 ? 100 : no);

test("表記ゆれ正規化と濁点・半濁点の保持", () => {
  assert.equal(normalizeText("TËЯRA"), "terra");
  assert.equal(normalizeText("Übertreffen"), "ubertreffen");
  assert.equal(compactText(normalizeText("HAPPY☆ANGEL")), "happyangel");
  assert.equal(compactText(normalizeText("Don't let it go")), "dontletitgo");
  assert.equal(normalizeText("ハッピー"), normalizeText("はっぴー"));
  assert.equal(normalizeText("がぎぐげご ぱぴぷぺぽ"), "がぎぐげご ぱぴぷぺぽ");
});

test("parseBpmRange の抽出とソフラン判定", () => {
  assert.deepEqual(parseBpmRange("150"), { min: 150, max: 150, isSoflan: false });
  assert.deepEqual(parseBpmRange("66~200"), { min: 66, max: 200, isSoflan: true });
  assert.deepEqual(parseBpmRange("120-240"), { min: 120, max: 240, isSoflan: true });
  assert.deepEqual(parseBpmRange("???"), { min: null, max: null, isSoflan: false });
});

test("複数語 AND 検索（全角スペース・note/version 一致）", () => {
  const index = buildSearchIndex([
    makeSong({ tag: "1", title: "STARS", artist: "TËЯRA", note: "CS9th", version: "9th style", versionNo: 9 }),
    makeSong({ tag: "2", title: "MOON", artist: "DJ YOSHITAKA", version: "15 DJ TROOPERS", versionNo: 15 }),
  ]);

  const byTitleArtist = filterAndRankSongs(index, { ...baseFilter, query: "stars　terra" }, verOrder);
  assert.deepEqual(byTitleArtist.map((s) => s.tag), ["1"]);

  const byNoteVersion = filterAndRankSongs(index, { ...baseFilter, query: "cs9th 9th" }, verOrder);
  assert.deepEqual(byNoteVersion.map((s) => s.tag), ["1"]);
});

test("ヒット優先順位（完全一致 > 前方一致 > 曲名内 > メタ情報）", () => {
  const index = buildSearchIndex([
    makeSong({ tag: "sub", title: "CaptivAte", artist: "DJ" }),
    makeSong({ tag: "prefix2", title: "AA", artist: "DJ" }),
    makeSong({ tag: "prefix1", title: "Agnus Dei", artist: "DJ" }),
    makeSong({ tag: "exact", title: "A", artist: "DJ" }),
  ]);

  const res = filterAndRankSongs(index, { ...baseFilter, query: "a" }, verOrder);
  assert.equal(res[0].tag, "exact");
  assert.deepEqual(res.slice(1, 3).map((s) => s.tag), ["prefix2", "prefix1"]);
  assert.equal(res[3].tag, "sub");
});

test("収録状態・難易度・レベルの複合整合", () => {
  const index = buildSearchIndex([
    makeSong({
      tag: "ac_ok",
      title: "Song AC",
      availability: "AC",
      charts: [
        { style: "SP", difficulty: "ANOTHER", char2: "A", level: 12, acPlayable: true, csOnly: false },
      ],
    }),
    makeSong({
      tag: "cs_only",
      title: "Song CS",
      availability: "家庭用のみ",
      charts: [
        { style: "SP", difficulty: "ANOTHER", char2: "A", level: 12, acPlayable: false, csOnly: true },
      ],
    }),
    makeSong({
      tag: "gone",
      title: "Song Gone",
      availability: "現行AC未収録",
      charts: [
        { style: "SP", difficulty: "ANOTHER", char2: "A", level: 12, acPlayable: false, csOnly: false },
      ],
    }),
  ]);

  const cond = { ...baseFilter, style: "SP", difficulty: "ANOTHER", level: 12 };
  assert.deepEqual(filterAndRankSongs(index, { ...cond, availability: "ac" }, verOrder).map((s) => s.tag), ["ac_ok"]);
  assert.deepEqual(filterAndRankSongs(index, { ...cond, availability: "cs" }, verOrder).map((s) => s.tag), ["cs_only"]);
  assert.deepEqual(filterAndRankSongs(index, { ...cond, availability: "gone" }, verOrder).map((s) => s.tag), ["gone"]);
});

test("BPM・ソフラン・収録トークンとバージョン順ソート", () => {
  const index = buildSearchIndex([
    makeSong({ tag: "v31", title: "Fast", bpmLabel: "210", versionNo: 31 }),
    makeSong({ tag: "v10", title: "Mid", bpmLabel: "180", versionNo: 10 }),
    makeSong({ tag: "v20", title: "Slow", bpmLabel: "130", versionNo: 20 }),
    makeSong({
      tag: "v15",
      title: "Sof",
      bpmLabel: "100~200",
      versionNo: 15,
      charts: [{ style: "SP", difficulty: "HYPER", char2: "H", level: 10, acPlayable: false, csOnly: true }],
    }),
  ]);

  assert.equal(parseQuery("bpm:160-200").bpmFilters[0].min, 160);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "bpm:180" }, verOrder).map((s) => s.tag), ["v10", "v15"]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "bpm:160-200" }, verOrder).map((s) => s.tag), ["v10", "v15"]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "bpm:200+" }, verOrder).map((s) => s.tag), ["v31", "v15"]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "bpm:<=140" }, verOrder).map((s) => s.tag), ["v20", "v15"]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "soflan" }, verOrder).map((s) => s.tag), ["v15"]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "is:soflan is:cs" }, verOrder).map((s) => s.tag), ["v15"]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "is:ac", sortOrder: "version" }, verOrder).map((s) => s.tag), ["v10", "v20", "v31"]);
});

test("実データ準拠のキリル文字 TЁЯRA（U+0401, U+042F）が terra でヒットする", () => {
  const artist = "T\u0401\u042fRA";
  assert.equal(normalizeText(artist), "terra");
  const index = buildSearchIndex([makeSong({ tag: "terra", title: "STARS", artist })]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "terra" }, verOrder).map((s) => s.tag), ["terra"]);
});

test("bpm: フィルタは不明曲を除外し、完全一致と複数トークン併用を判定する", () => {
  const index = buildSearchIndex([
    makeSong({ tag: "empty", title: "NoBPM", bpmLabel: "" }),
    makeSong({ tag: "unknown", title: "UnknownBPM", bpmLabel: "???" }),
    makeSong({ tag: "exact", title: "Exact180", bpmLabel: "180" }),
    makeSong({ tag: "soflan_in", title: "SofIn", bpmLabel: "120~200" }),
    makeSong({ tag: "soflan_out", title: "SofOut", bpmLabel: "120~150" }),
  ]);

  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "bpm:180" }, verOrder).map((s) => s.tag), ["exact", "soflan_in"]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "bpm:140+ bpm:<=180" }, verOrder).map((s) => s.tag), ["exact", "soflan_in", "soflan_out"]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "bpm:160+ bpm:<=180" }, verOrder).map((s) => s.tag), ["exact", "soflan_in"]);
});

test("parseQuery の availabilities 重複排除と matchesChartFilter の単体判定", () => {
  assert.deepEqual(parseQuery("is:ac is:ac is:cs").availabilities, ["ac", "cs"]);

  const song = makeSong({ tag: "m", title: "Multi" });
  const acChart = { style: "SP", difficulty: "ANOTHER", char2: "A", level: 12, acPlayable: true, csOnly: false };
  const csChart = { style: "SP", difficulty: "HYPER", char2: "H", level: 10, acPlayable: false, csOnly: true };

  assert.equal(matchesChartFilter(song, acChart, { ...baseFilter, level: 12, difficulty: "ANOTHER", availability: "all" }, ["ac"]), true);
  assert.equal(matchesChartFilter(song, acChart, { ...baseFilter, level: 12, difficulty: "ANOTHER", availability: "all" }, ["cs"]), false);
  assert.equal(matchesChartFilter(song, csChart, { ...baseFilter, level: 10, difficulty: "HYPER", availability: "all" }, ["cs"]), true);
  assert.equal(matchesChartFilter(song, csChart, { ...baseFilter, level: 10, difficulty: "HYPER", availability: "ac" }, []), false);
  assert.equal(matchesChartFilter(song, acChart, { ...baseFilter, level: 11, difficulty: "ANOTHER", availability: "all" }, []), false);
});

test("記号のみクエリでも安全に順位付け・絞り込みできる", () => {
  const index = buildSearchIndex([
    makeSong({ tag: "star", title: "HAPPY☆ANGEL" }),
    makeSong({ tag: "plain", title: "PLAIN SONG" }),
  ]);
  assert.deepEqual(filterAndRankSongs(index, { ...baseFilter, query: "☆" }, verOrder).map((s) => s.tag), ["star"]);
});

test("装飾文字1パス置換・ASCII高速パス・事前解析クエリ引数の整合", () => {
  assert.equal(normalizeText("  ASCII   Title\t123 "), "ascii title 123");
  assert.equal(normalizeText("ØßÆŒ×ИЁЯ"), "ossaeoexner");
  const index = buildSearchIndex([
    makeSong({ tag: "a", title: "STARS", artist: "TËЯRA" }),
    makeSong({ tag: "b", title: "MOON", artist: "DJ" }),
  ]);
  const filter = { ...baseFilter, query: "stars terra" };
  const parsed = parseQuery(filter.query);
  assert.deepEqual(
    filterAndRankSongs(index, filter, verOrder, parsed).map((s) => s.tag),
    filterAndRankSongs(index, filter, verOrder).map((s) => s.tag),
  );
});
