// core.js — シンプルな Rod and Frame Test（暗闇に光る正方形フレームとロッドのみ）
// 実験ロジック（描画に依存しない部分）
//
// 角度の符号：被験者から見て時計回り（ロッド・フレームの上端が右へ倒れる向き）を正とする。
// 【論文】Bringoux et al. (2009) の図では正の側が "right" と表記。符号の定義は本文に明記がなく、対応づけは【Claude】。

export const APP_VERSION = 'frame-1.0.0';

// [論] = Bringoux et al. (2009) の記載、[C] = Claude が決めた値
export const DEFAULT_CONFIG = {
  // ---- 被験者ごとの値 ----
  participantId: '',
  sessionLabel: '',
  headCondition: 'unrestrained',      // [論] unrestrained | restrained（記録のみ）

  // ---- 刺激 ----
  // [論] Bringoux らの携帯型RFT（Oltman, 1968 の再現）：黒い正方形フレームの見かけの一辺 30.5°、
  //      黒いロッド 30 cm・見かけの長さ 29.5°、ロッドはフレームの中心に固定。箱の奥行き 57 cm。
  // [C] フレームとロッドを 57 cm 先の正面に置く（箱の奥に置いたと解釈）。
  // [C] 箱（白い内壁）は描かず、暗闇に光る線だけにする（Witkin の暗室RFT と同じ見え方）。
  stimulusDistance_m: 0.57,
  frameSize_deg: 30.5,                // [論] 線の中心どうしの一辺
  rodLength_deg: 29.5,                // [論]
  lineWidth_deg: 0.4,                 // [C] 論文に記載なし
  frameColor: '#a0a0a0',              // [C] 明るさは論文に記載なし。暗めの灰色
  rodColor: '#a0a0a0',                // [C]

  // ---- 試行構成 ----
  frameTilts_deg: [-28, -18, 0, 18, 28], // ご指定（論文は ±38°・±8° を含む9条件）
  rodStarts_deg: [-45, -25, 25, 45],  // [論] 携帯型RFT の初期角
  repsPerCombination: 2,              // [C] 傾き×初期角の全組み合わせを2回 → 5×4×2＝40試行（各傾き8回）
  practiceTrials: 5,                  // [C] 論文の V mode は 10
  restAfterTrial: 0,                  // [C] 休憩なし
  restDuration_s: 300,
  seed: 20090717,

  // ---- 手続き ----
  // timed     ：[論] V mode と同じ時間制。フレームのみ 5 s → ロッド出現 5 s（決定ボタンなし）→ 消灯 1.5 s
  // selfPaced ：[論] 携帯型RFT と同じく、被験者が納得するまで調整し、決定ボタンで終える（時間の値は[C]）
  procedure: 'timed',
  explorationMs: 5000,                // [論] timed のみ
  adjustmentMs: 5000,                 // [論] timed のみ
  transitionMs: 1500,                 // [論]
  selfPacedPreviewMs: 0,              // [C] selfPaced：ロッドより先にフレームだけを見せる時間（0＝同時に出す）
  minResponseMs: 1000,                // [C] selfPaced：これより早い決定は無視
  maxAdjustMs: 0,                     // [C] selfPaced：0＝制限なし
  beepFreqs_Hz: [880, 1320, 660],     // [C]
  beepDuration_ms: 120,               // [C]
  beepVolume: 0.3,                    // [C]

  // ---- 入力 ----
  mouse_deg_per_cm: 60,               // [C] 論文は「マウスの移動量は 1.5 cm 未満」とのみ記載
  mouseCPI: 800,                      // 使うマウスの仕様値
  stickMax_degPerSec: 60,             // [C]
  stickDeadzone: 0.15,                // [C]
  keyRate_degPerSec: 30,              // [C]

  // ---- 第1運動終点（[論] 調整中にロッドの角速度が初めて 0 になった時点。判定条件は[C]） ----
  endpointHoldMs: 100,
  endpointMinMove_deg: 0.5,

  // ---- 描画 ----
  framebufferScale: 1.0,
  foveation: 0,
  monitorViewingDistance_cm: 57,      // PCモニターのみ：画面までの実測距離
  monitorFovY_deg: null,              // PCモニターのみ：null＝実寸の視角
};

export function mergeConfig(user) {
  const c = structuredClone(DEFAULT_CONFIG);
  for (const [k, v] of Object.entries(user || {})) c[k] = v;
  const errs = [];
  const pos = (k) => { if (!(typeof c[k] === 'number' && c[k] > 0)) errs.push(`${k} は正の数`); };
  ['stimulusDistance_m', 'frameSize_deg', 'rodLength_deg', 'lineWidth_deg', 'mouse_deg_per_cm', 'mouseCPI',
    'stickMax_degPerSec', 'keyRate_degPerSec', 'endpointHoldMs', 'monitorViewingDistance_cm'].forEach(pos);
  if (c.procedure === 'timed') { pos('explorationMs'); pos('adjustmentMs'); }
  else if (c.procedure !== 'selfPaced') errs.push('procedure は timed か selfPaced');
  if (!(c.transitionMs >= 0) || !(c.selfPacedPreviewMs >= 0) || !(c.minResponseMs >= 0) || !(c.maxAdjustMs >= 0)) errs.push('時間の値は0以上');
  if (!Array.isArray(c.frameTilts_deg) || !c.frameTilts_deg.length || c.frameTilts_deg.some((v) => typeof v !== 'number' || Math.abs(v) >= 90)) errs.push('frameTilts_deg は ±90 未満の数値の配列');
  if (!Array.isArray(c.rodStarts_deg) || !c.rodStarts_deg.length || c.rodStarts_deg.some((v) => typeof v !== 'number' || Math.abs(v) >= 90)) errs.push('rodStarts_deg は ±90 未満の数値の配列');
  if (!(Number.isInteger(c.repsPerCombination) && c.repsPerCombination >= 1)) errs.push('repsPerCombination は1以上の整数');
  if (!(Number.isInteger(c.practiceTrials) && c.practiceTrials >= 0)) errs.push('practiceTrials は0以上の整数');
  if (!['unrestrained', 'restrained'].includes(c.headCondition)) errs.push('headCondition は unrestrained か restrained');
  if (c.frameSize_deg >= 170 || c.rodLength_deg >= 170) errs.push('視角は170°未満');
  if (c.monitorFovY_deg !== null && !(c.monitorFovY_deg > 0 && c.monitorFovY_deg < 170)) errs.push('monitorFovY_deg は null か 0〜170');
  if (errs.length) throw new Error('設定エラー:\n' + errs.join('\n'));
  return c;
}

// 視角 → 物理長（m）
export const sizeAt = (deg, dist) => 2 * dist * Math.tan((deg * Math.PI) / 360);
const angOf = (len, dist) => (2 * Math.atan(len / 2 / dist) * 180) / Math.PI;

export function geometry(c) {
  const D = c.stimulusDistance_m;
  const frame = sizeAt(c.frameSize_deg, D), rod = sizeAt(c.rodLength_deg, D), w = sizeAt(c.lineWidth_deg, D);
  const gap_m = (frame - w) / 2 - rod / 2;                                     // ロッド端からフレーム内縁まで（垂直時）
  const gap_deg = ((Math.atan((rod / 2 + gap_m) / D) - Math.atan(rod / 2 / D)) * 180) / Math.PI;
  const maxTilt = Math.max(...c.frameTilts_deg.map(Math.abs));
  const r = (maxTilt * Math.PI) / 180;
  const bound = (frame + w) * (Math.abs(Math.cos(r)) + Math.abs(Math.sin(r)));  // 最も傾いたフレームの外接幅
  return { D, frame, rod, w, gap_m, gap_deg, bound, bound_deg: angOf(bound, D) };
}

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function shuffle(arr, rand) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// 傾き×初期角の全組み合わせを repsPerCombination 回ずつ、ランダムな順に並べる
// （[論] 初期角と傾きの呈示は擬似ランダムでカウンターバランス）
export function buildTrials(c) {
  const rand = rng(c.seed);
  const main = [];
  for (let k = 0; k < c.repsPerCombination; k++)
    for (const tilt of c.frameTilts_deg) for (const start of c.rodStarts_deg) main.push({ frameTilt: tilt, rodStart: start, rep: k + 1, practice: 0 });
  const ordered = shuffle(main, rand);
  const practice = [];
  for (let i = 0; i < c.practiceTrials; i++) practice.push({
    frameTilt: c.frameTilts_deg[Math.floor(rand() * c.frameTilts_deg.length)],
    rodStart: c.rodStarts_deg[Math.floor(rand() * c.rodStarts_deg.length)], rep: 0, practice: 1,
  });
  return [...practice, ...ordered].map((t, i) => ({ ...t, index: i + 1 }));
}

export function isRestPoint(c, trials, justFinishedIdx) {
  if (!(c.restAfterTrial > 0 && c.restDuration_s > 0)) return false;
  const t = trials[justFinishedIdx];
  if (!t || t.practice) return false;
  const mainNo = trials.slice(0, justFinishedIdx + 1).filter((x) => !x.practice).length;
  return mainNo === c.restAfterTrial && justFinishedIdx < trials.length - 1;
}

export function wrapRod(deg) { let d = ((deg + 90) % 180 + 180) % 180 - 90; return Object.is(d, -0) ? 0 : d; }

// 第1運動終点：動き始めた後、角度が endpointHoldMs 以上変わらなかった最初の区間の始まり
export function firstMovementEndpoint(samples, c) {
  if (!samples.length) return null;
  const a0 = samples[0].rod;
  let moved = false;
  for (let i = 1; i < samples.length; i++) {
    if (!moved) { if (Math.abs(samples[i].rod - a0) >= c.endpointMinMove_deg) moved = true; else continue; }
    let j = i;
    while (j + 1 < samples.length && samples[j + 1].rod === samples[i].rod) j++;
    if (samples[i].rod === samples[i - 1].rod) continue;
    if (j > i && samples[j].t - samples[i].t >= c.endpointHoldMs) return { t: samples[i].t, rod: samples[i].rod };
  }
  return null;
}

export const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
export const sd = (a) => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };

export const CSV_COLUMNS = [
  'sessionId', 'appVersion', 'platform', 'inputDevice', 'procedure', 'participantId', 'sessionLabel', 'headCondition', 'timestampISO',
  'index', 'practice', 'rep', 'frameTilt_deg', 'rodStart_deg',
  'svFinal_deg', 'svFinalAbs_deg', 'firstEndpoint_deg', 'firstEndpointAbs_deg', 'firstEndpoint_ms',
  'adjustDuration_ms', 'timedOut',
  'headRollAtFirstEndpoint_deg', 'headRollAtFinal_deg', 'headRollMeanAdjust_deg', 'headPitchMeanAdjust_deg',
  'headDisplacementMax_mm', 'nInputEvents', 'interruptions', 'fpsMean', 'frameDtMax_ms',
];
export const TRAJ_COLUMNS = ['sessionId', 'index', 'phase', 't_ms', 'rod_deg', 'headRoll_deg', 'headPitch_deg', 'headYaw_deg', 'headX_m', 'headY_m', 'headZ_m'];

function cell(v) {
  if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '';
  const s = typeof v === 'number' ? String(Math.round(v * 10000) / 10000) : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCSV(rows, cols = CSV_COLUMNS) {
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((k) => cell(r[k])).join(','))].join('\r\n');
}

export function summarize(rows) {
  const main = rows.filter((r) => !r.practice);
  const tilts = [...new Set(main.map((r) => r.frameTilt_deg))].sort((a, b) => a - b);
  return tilts.map((t) => {
    const l = main.filter((r) => r.frameTilt_deg === t);
    return { tilt: t, n: l.length, signed: mean(l.map((r) => r.svFinal_deg)), unsigned: mean(l.map((r) => r.svFinalAbs_deg)) };
  });
}

// ---- 被験者ごとの指標（本試行のみ。定義は [C]） ----
//   sv0       ：フレーム 0° での符号つき偏差の平均（個人の偏り）
//   rfeθ      ：(SV(+θ) の平均 − SV(−θ) の平均) / 2（個人の偏りが打ち消される）
//   lnSumAbs  ：|偏差| の合計の自然対数（McGarvey et al., 1977 が推奨した採点法）
export const INDEX_COLUMNS = ['sessionId', 'participantId', 'sessionLabel', 'headCondition', 'procedure', 'nMain', 'completed',
  'sv0_deg', 'rfe18_deg', 'rfe28_deg', 'rfeMean_deg', 'meanAbs_deg', 'meanAbsTilted_deg', 'lnSumAbs',
  'fme_sv0_deg', 'fme_rfe18_deg', 'fme_rfe28_deg'];

export function computeIndices(rows, key = 'svFinal_deg') {
  const main = rows.filter((r) => !r.practice);
  const at = (t) => main.filter((r) => r.frameTilt_deg === t).map((r) => r[key]).filter(Number.isFinite);
  const rfe = (t) => { const p = at(t), n = at(-t); return p.length && n.length ? (mean(p) - mean(n)) / 2 : NaN; };
  const tilts = [...new Set(main.map((r) => r.frameTilt_deg))].filter((t) => t > 0).sort((a, b) => a - b);
  const rfes = tilts.map(rfe).filter(Number.isFinite);
  const abs = main.map((r) => Math.abs(r[key])).filter(Number.isFinite);
  const absT = main.filter((r) => r.frameTilt_deg !== 0).map((r) => Math.abs(r[key])).filter(Number.isFinite);
  const sum = abs.reduce((a, b) => a + b, 0);
  return { sv0: at(0).length ? mean(at(0)) : NaN, rfe18: rfe(18), rfe28: rfe(28), rfeByTilt: Object.fromEntries(tilts.map((t) => [t, rfe(t)])),
    rfeMean: rfes.length ? mean(rfes) : NaN, meanAbs: mean(abs), meanAbsTilted: mean(absT), lnSumAbs: sum > 0 ? Math.log(sum) : NaN, nMain: main.length };
}

export function indexRow(s) {
  const a = computeIndices(s.rows), f = computeIndices(s.rows, 'firstEndpoint_deg');
  return { sessionId: s.id, participantId: s.participantId, sessionLabel: s.sessionLabel, headCondition: s.headCondition,
    procedure: s.config?.procedure, nMain: a.nMain, completed: s.completed ? 1 : 0,
    sv0_deg: a.sv0, rfe18_deg: a.rfe18, rfe28_deg: a.rfe28, rfeMean_deg: a.rfeMean, meanAbs_deg: a.meanAbs, meanAbsTilted_deg: a.meanAbsTilted, lnSumAbs: a.lnSumAbs,
    fme_sv0_deg: f.sv0, fme_rfe18_deg: f.rfe18, fme_rfe28_deg: f.rfe28 };
}
