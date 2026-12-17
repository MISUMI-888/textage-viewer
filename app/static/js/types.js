// @ts-check
// 共通の型定義（JSDoc）。実行時のコードは持たない。

/**
 * @typedef {"SP" | "DP"} PlayStyle
 * @typedef {"BEGINNER" | "NORMAL" | "HYPER" | "ANOTHER" | "LEGGENDARIA"} Difficulty
 * @typedef {0 | 1} Side 0=1P側(左), 1=2P側(右)
 */

/**
 * @typedef {object} ChartRef
 * @property {PlayStyle} style
 * @property {Difficulty} difficulty
 * @property {string} char2 textage の難易度文字（B/P/N/H/A/X）
 * @property {number} level
 * @property {boolean} acPlayable 現行ACに収録されている譜面か
 * @property {boolean} csOnly 家庭用版にしかない譜面か（家庭用版の表にしかない譜面、または家庭用のみの曲の譜面）
 */

/**
 * @typedef {"AC" | "現行AC未収録" | "家庭用のみ"} Availability
 */

/**
 * @typedef {object} Song
 * @property {string} tag textage の曲ID
 * @property {string} dir 譜面ページのフォルダ（バージョン番号または "s"）
 * @property {string} title
 * @property {string} artist
 * @property {string} genre
 * @property {string} bpmLabel
 * @property {string} note textage の注記（例 "CS9th"）。同じ曲名の別譜面を見分けるのに使う
 * @property {string} version 初出のバージョン名
 * @property {number} versionNo textage のバージョン番号（0=家庭用, 35=substream）
 * @property {Availability} availability
 * @property {ChartRef[]} charts
 */

/**
 * @typedef {object} Note
 * @property {Side} side
 * @property {number} key 0=皿, 1〜7=鍵盤
 * @property {number} tick 譜面先頭からの位置（1拍=96）
 */

/**
 * @typedef {object} LongNote
 * @property {Side} side
 * @property {number} key 0=BSS, 1〜7=CN
 * @property {number} start
 * @property {number} end
 * @property {boolean} mss MSS（マルチスピンスクラッチ）の端点を持つか
 */

/**
 * @typedef {object} Measure
 * @property {number} label 表示する小節番号
 * @property {number} start
 * @property {number} length
 */

/**
 * @typedef {object} BpmChange
 * @property {number} tick
 * @property {number} bpm
 */

/**
 * @typedef {object} Chart
 * @property {string} title
 * @property {string} artist
 * @property {string} genre
 * @property {string} bpmLabel
 * @property {PlayStyle} style
 * @property {Difficulty} difficulty
 * @property {number} level
 * @property {number} declaredNotes textage に書かれたノーツ数
 * @property {boolean} hellCharge HCN 譜面か
 * @property {readonly Measure[]} measures
 * @property {readonly BpmChange[]} bpmChanges
 * @property {readonly Note[]} notes
 * @property {readonly LongNote[]} longs
 * @property {number} endTick
 */

/**
 * @typedef {"OFF" | "RANDOM" | "R-RANDOM" | "S-RANDOM" | "H-RANDOM" | "MIRROR" | "MANUAL"} RandomKind
 */

/**
 * @typedef {object} SideOption
 * @property {RandomKind} kind
 * @property {string} manual 手動配置（例 "7654321"）
 */

/**
 * @typedef {object} RandomOption
 * @property {readonly [SideOption, SideOption]} sides
 * @property {boolean} flip DP の FLIP
 * @property {boolean} legacy CN/BSS を通常ノーツとして扱う
 * @property {number} seed
 */

/**
 * @typedef {object} Placement 乱数をかけた結果
 * @property {readonly Note[]} notes
 * @property {readonly LongNote[]} longs
 * @property {readonly string[]} laneLabels 各側の鍵盤配置（例 "3615274"）。S/H-RAN は "S-RANDOM" など
 */

/**
 * @typedef {object} LaneCover
 * @property {boolean} suddenOn
 * @property {number} sudden 白数字（0〜1000）
 * @property {boolean} hiddenOn
 * @property {number} hidden
 * @property {boolean} liftOn
 * @property {number} lift
 */

export {};
