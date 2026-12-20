// app.js — 画面、VR／モニター描画、入力、試行の進行、記録
import * as THREE from 'three';
import * as C from './core.js';
import * as S from './store.js';
import { buildFrame, buildRod, disposeTree } from './stimulus.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');
const d2r = THREE.MathUtils.degToRad, r2d = THREE.MathUtils.radToDeg;
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const isQuest = /OculusBrowser|Quest/i.test(navigator.userAgent);
const KEY_CAL = 'rft_frame_calibration';

// =====================================================================
// 状態表示（WebXR・オフライン・保存）
// =====================================================================
const status = { xr: '確認中…', sw: '', persist: '' };
function renderStatus() {
  $('status').innerHTML = `${status.xr}<br>${status.sw}<br>${status.persist}<br><span class="muted">バージョン ${C.APP_VERSION}</span>`;
}
if (navigator.xr) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    status.xr = ok ? '<span class="ok">VR（immersive-vr）を使えます。</span>'
      : '<span class="muted">この端末・ブラウザでは VR を使えません（PCモニターでは実施できます）。</span>';
    $('btnXR').disabled = !ok; renderStatus();
  }).catch(() => { status.xr = 'VR の確認に失敗しました。'; renderStatus(); });
} else { status.xr = '<span class="muted">WebXR がありません（PCモニターでは実施できます）。</span>'; }

let waitingSW = null;
const swCapable = 'serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname));
if (swCapable) {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const show = () => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        waitingSW = reg.waiting;
        status.sw = '<span class="warn">新しい版があります。実験と実験の間に <button id="btnUpdate" class="secondary">新しい版を適用</button></span>';
      } else if (reg.active) status.sw = '<span class="ok">オフラインで起動できます。</span>';
      renderStatus();
      const b = $('btnUpdate'); if (b) b.onclick = () => { if (running) { alert('実験中は更新できません。'); return; } waitingSW.postMessage('skipWaiting'); };
    };
    show(); reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', show)); navigator.serviceWorker.ready.then(show);
  }).catch((e) => { status.sw = `<span class="warn">オフライン保存に失敗：${esc(e.message)}</span>`; renderStatus(); });
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded && waitingSW) { reloaded = true; location.reload(); } });
} else {
  status.sw = location.protocol === 'file:' ? '<span class="muted">ファイルとして開いています（PC用。ネット接続なしで動作します）。</span>'
    : '<span class="muted">オフライン保存は HTTPS で開いたときに使えます。</span>';
}
S.requestPersist().then((ok) => {
  status.persist = ok ? '<span class="ok">データの自動削除防止：許可されています。</span>'
    : '<span class="warn">データの自動削除防止：許可されていません。こまめにバックアップしてください。</span>';
  renderStatus();
});
renderStatus();

// =====================================================================
// 設定
// =====================================================================
const PRESETS = {
  '時間制（Bringoux の V mode と同じ 5 s＋5 s＋1.5 s）：傾き5×初期角4×2回＝40試行（練習5）': {},
  '自己ペース（決定ボタンで終える。携帯型RFTと同じ）：40試行（練習5）': { procedure: 'selfPaced' },
  '短縮版（時間制）：傾き5×初期角4×1回＝20試行（練習3）': { repsPerCombination: 1, practiceTrials: 3 },
  'ピーク確認用（時間制）：傾き9（0°・±8°・±18°・±28°・±38°）×初期角4×1回＝36試行（練習3）': { frameTilts_deg: [-38, -28, -18, -8, 0, 8, 18, 28, 38], repsPerCombination: 1, practiceTrials: 3 },
};
const UI_KEYS = ['participantId', 'sessionLabel', 'headCondition'];
for (const name of Object.keys(PRESETS)) { const o = document.createElement('option'); o.value = o.textContent = name; $('preset').appendChild(o); }
function presetJSON(name) {
  const c = C.mergeConfig(PRESETS[name]);
  UI_KEYS.forEach((k) => delete c[k]);
  return JSON.stringify(c, null, 2);
}
$('cfg').value = presetJSON($('preset').value);
$('preset').onchange = () => { $('cfg').value = presetJSON($('preset').value); checkConfig(); };

function readConfig() {
  const user = JSON.parse($('cfg').value);
  user.participantId = $('pid').value.trim();
  user.sessionLabel = $('slabel').value.trim();
  user.headCondition = $('headCond').value;
  return C.mergeConfig(user);
}

function monitorFovY(c) {
  if (c.monitorFovY_deg) return c.monitorFovY_deg;
  if (!cal) return null;
  const hmm = screen.height / cal.pxPerMM;
  return r2d(2 * Math.atan(hmm / 2 / (c.monitorViewingDistance_cm * 10)));
}

function checkConfig() {
  try {
    const c = readConfig();
    const tr = C.buildTrials(c);
    const nMain = tr.filter((t) => !t.practice).length;
    const g = C.geometry(c);
    const timed = c.procedure === 'timed';
    const perTrial = (c.explorationMs + c.adjustmentMs + c.transitionMs) / 1000;
    const rest = c.restAfterTrial > 0 && c.restAfterTrial < nMain ? c.restDuration_s : 0;
    const minutes = (tr.length * perTrial + rest) / 60;
    let t =
`手続き　　　　：${timed ? `時間制（フレームのみ ${c.explorationMs / 1000} s → ロッド出現 ${c.adjustmentMs / 1000} s → 消灯 ${c.transitionMs / 1000} s）` : `自己ペース（決定ボタンで終える。最短 ${c.minResponseMs / 1000} s${c.maxAdjustMs ? `、最長 ${c.maxAdjustMs / 1000} s` : '、制限なし'}）`}
試行数　　　　：本試行 ${nMain}（傾き ${c.frameTilts_deg.length} × 初期角 ${c.rodStarts_deg.length} × ${c.repsPerCombination}回）＋練習 ${c.practiceTrials}
所要時間の目安：${timed ? `約 ${minutes.toFixed(0)} 分（1試行 ${perTrial} 秒${rest ? `、休憩 ${rest / 60} 分を含む` : ''}）` : '被験者の調整時間による'}
フレームの傾き：${c.frameTilts_deg.join(', ')}°
ロッド初期角　：${c.rodStarts_deg.join(', ')}°
距離　　　　　：${(g.D * 100).toFixed(1)} cm 先の正面
フレーム　　　：一辺 ${(g.frame * 100).toFixed(2)} cm（視角 ${c.frameSize_deg}°）
ロッド　　　　：長さ ${(g.rod * 100).toFixed(2)} cm（視角 ${c.rodLength_deg}°）
線の幅　　　　：${(g.w * 1000).toFixed(1)} mm（視角 ${c.lineWidth_deg}°）
隙間（片側）　：約 ${g.gap_deg.toFixed(2)}°（ロッド端からフレーム内縁まで）
頭部条件　　　：${c.headCondition === 'restrained' ? '拘束' : '非拘束'}`;
    if (g.gap_m <= 0) t += '\n<span class="warn">ロッドがフレームに接触または交差しています。</span>';
    const fov = monitorFovY(c);
    if (fov) {
      t += `\nPCモニターで行う場合の縦の視野：${fov.toFixed(1)}°（${c.monitorFovY_deg ? '設定値。実寸の視角ではありません' : `視距離 ${c.monitorViewingDistance_cm} cm での実寸`}）`;
      t += `\n最も傾いたフレームに必要な縦の視角：${g.bound_deg.toFixed(1)}°`;
      if (fov < g.bound_deg) {
        t += '\n<span class="warn">PCモニターではフレームの一部が画面からはみ出します。</span>';
        if (!c.monitorFovY_deg && cal) {
          const hmm = screen.height / cal.pxPerMM;
          const dmax = hmm / 2 / Math.tan(d2r(g.bound_deg / 2)) / 10;
          t += `\n<span class="warn">同じ視角のまま収めるには、画面までの距離を約 ${Math.floor(dmax)} cm 以下にして、monitorViewingDistance_cm をその実測値にしてください。</span>`;
        }
      } else t += '\n<span class="ok">PCモニターに収まります。</span>';
    } else t += '\nPCモニターで行う場合は、先に画面の大きさを測ってください。';
    $('geom').innerHTML = t;
    return c;
  } catch (e) {
    $('geom').innerHTML = `<span class="warn">${esc(e.message)}</span>`;
    return null;
  }
}
$('btnCheck').onclick = checkConfig;
// 入力中に即時更新する（change だとフォーカスが外れた瞬間に表示が変わり、開始ボタンの位置がずれて押し損じるため）
['pid', 'slabel'].forEach((id) => $(id).addEventListener('input', checkConfig));
$('headCond').addEventListener('change', checkConfig);

// =====================================================================
// PCモニター用の画面測定
// =====================================================================
let cal = null;
try { cal = JSON.parse(localStorage.getItem(KEY_CAL) || 'null'); } catch (e) { cal = null; }
const calWidth = () => Math.round(Number($('calPx').value) || 320);
const drawCal = () => { $('calBox').style.width = calWidth() + 'px'; };
function calText() {
  if (!cal) return '<span class="warn">まだ測定していません。</span>';
  let t = `<span class="ok">保存済み：1 mm ＝ ${cal.pxPerMM.toFixed(4)}（画面上の値）</span>`;
  if (Math.abs(cal.dpr - window.devicePixelRatio) > 1e-3 || cal.screenW !== screen.width) t += '<br><span class="warn">表示倍率か解像度が測定時と違います。測り直してください。</span>';
  return t;
}
$('calPx').value = cal ? Math.round(cal.pxPerMM * 85.6) : 320; drawCal(); $('calStatus').innerHTML = calText();
$('calPx').oninput = drawCal;
$('calMinus').onclick = () => { $('calPx').value = calWidth() - 1; drawCal(); };
$('calPlus').onclick = () => { $('calPx').value = calWidth() + 1; drawCal(); };
$('calSave').onclick = () => {
  const mm = Number($('calMM').value);
  if (!(mm > 10)) { alert('測った横幅を mm で入力してください。'); return; }
  cal = { pxPerMM: calWidth() / mm, dpr: window.devicePixelRatio, screenW: screen.width, screenH: screen.height, dateISO: new Date().toISOString() };
  try { localStorage.setItem(KEY_CAL, JSON.stringify(cal)); } catch (e) { /* 保存不可 */ }
  $('calStatus').innerHTML = calText(); checkConfig();
};
checkConfig();

// =====================================================================
// three.js
// =====================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio || 1);
renderer.xr.enabled = true;
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.02, 100);
const anchor = new THREE.Group(); scene.add(anchor);       // 眼の位置・正面向き。ロールは常に重力鉛直
const framePivot = new THREE.Group(); anchor.add(framePivot); // フレームの中心（正面）。ここを回してフレームを傾ける
let frameObj = null, rod = null, msgMesh = null;

function setMessage(text) {
  if (msgMesh) { anchor.remove(msgMesh); msgMesh.material.map.dispose(); msgMesh.geometry.dispose(); msgMesh.material.dispose(); msgMesh = null; }
  if (!text) return;
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1024, 256);
  ctx.fillStyle = '#5a5a5a'; ctx.font = '44px "Yu Gothic UI", Meiryo, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const lines = text.split('\n');
  lines.forEach((ln, i) => ctx.fillText(ln, 512, 128 + (i - (lines.length - 1) / 2) * 58));
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  msgMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.25), new THREE.MeshBasicMaterial({ map: tex }));
  msgMesh.position.set(0, 0, -1.2);
  anchor.add(msgMesh);
}

function showFrame(tiltDeg) {
  framePivot.rotation.z = -d2r(tiltDeg);   // three の +z 回転は観察者から見て反時計回り → 符号反転で CW を正に
  framePivot.visible = true;
}
function hideAll() { framePivot.visible = false; if (rod) rod.visible = false; }
function setRod(deg) { rod.rotation.z = -d2r(deg); }

async function buildWorld() {
  if (frameObj) { framePivot.remove(frameObj); disposeTree(frameObj); }
  if (rod) { anchor.remove(rod); disposeTree(rod); }
  const D = cfg.stimulusDistance_m;
  framePivot.position.set(0, 0, -D);
  frameObj = buildFrame(cfg); framePivot.add(frameObj);
  rod = buildRod(cfg); rod.position.set(0, 0, -D + 0.001); anchor.add(rod);   // フレームと同じ中心・わずかに手前
  hideAll();
}

// =====================================================================
// 頭部の姿勢
// =====================================================================
const _q = new THREE.Quaternion(), _r = new THREE.Vector3(), _f = new THREE.Vector3(), _p = new THREE.Vector3(), _aqi = new THREE.Quaternion();
function headPose(pose) {
  const o = pose.transform.orientation, p = pose.transform.position;
  _q.set(o.x, o.y, o.z, o.w);
  _r.set(1, 0, 0).applyQuaternion(_q); _f.set(0, 0, -1).applyQuaternion(_q);
  const roll = r2d(Math.atan2(-_r.y, Math.hypot(_r.x, _r.z)));   // 右耳が下がる（CW）を正
  const pitch = r2d(Math.atan2(_f.y, Math.hypot(_f.x, _f.z)));   // 上向きを正
  // アンカー基準の左右の向きと位置
  _aqi.copy(anchor.quaternion).invert();
  const fl = _f.clone().applyQuaternion(_aqi);
  const yaw = r2d(Math.atan2(-fl.x, -fl.z));                      // 左向きを正
  _p.set(p.x, p.y, p.z).sub(anchor.position).applyQuaternion(_aqi);
  return { roll, pitch, yaw, x: _p.x, y: _p.y, z: _p.z };
}
function placeAnchor(pose) {
  const o = pose.transform.orientation, p = pose.transform.position;
  _q.set(o.x, o.y, o.z, o.w); _f.set(0, 0, -1).applyQuaternion(_q); _f.y = 0;
  if (_f.lengthSq() < 1e-6) _f.set(0, 0, -1);
  _f.normalize();
  anchor.position.set(p.x, p.y, p.z);
  anchor.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-_f.x, -_f.z));
}

// =====================================================================
// 音
// =====================================================================
let actx = null;
function ensureAudio() { try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch (e) { actx = null; } }
function beep(i) {
  if (!actx) return;
  const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
  o.frequency.value = cfg.beepFreqs_Hz[i] || 1000;
  const d = cfg.beepDuration_ms / 1000;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(cfg.beepVolume, t + 0.005);
  g.gain.setValueAtTime(cfg.beepVolume, t + d - 0.01); g.gain.linearRampToValueAtTime(0, t + d);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + d + 0.02);
}

// =====================================================================
// 入力
// =====================================================================
let mouseAccum = 0, confirmFlag = false, recenterFlag = false, nInputs = 0;
const keys = { left: false, right: false };
let inputDevice = 'mouse';
const prevBtn = new Map();

document.addEventListener('mousemove', (e) => { if (running && inputDevice === 'mouse') mouseAccum += e.movementX || 0; });
document.addEventListener('mousedown', (e) => { if (running && mode === 'monitor') { confirmFlag = true; e.preventDefault(); } });
window.addEventListener('keydown', (e) => {
  if (!running) return;
  if (['ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(e.key)) e.preventDefault();
  if (e.key === 'ArrowLeft') keys.left = true;
  if (e.key === 'ArrowRight') keys.right = true;
  if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) confirmFlag = true;
  if ((e.key === 'r' || e.key === 'R') && !e.repeat) recenterFlag = true;
  if (e.key === 'Escape' && mode === 'monitor') onMonitorLost();
});
window.addEventListener('keyup', (e) => { if (e.key === 'ArrowLeft') keys.left = false; if (e.key === 'ArrowRight') keys.right = false; });
window.addEventListener('blur', () => { keys.left = keys.right = false; });

function stickToRate(x) {
  const ax = Math.abs(x); if (ax <= cfg.stickDeadzone) return 0;
  const n = (ax - cfg.stickDeadzone) / (1 - cfg.stickDeadzone);
  return Math.sign(x) * cfg.stickMax_degPerSec * n * n;
}

// このフレームでロッドを回す量（度）
function readRotation(dtMs) {
  let d = 0;
  if (inputDevice === 'mouse') { d = mouseAccum * (cfg.mouse_deg_per_cm * 2.54 / cfg.mouseCPI); }
  else if (inputDevice === 'keyboard') { d = ((keys.right ? 1 : 0) - (keys.left ? 1 : 0)) * cfg.keyRate_degPerSec * dtMs / 1000; }
  else if (inputDevice === 'stick' && xrSession) {
    let x = 0, chosen = null;
    for (const s of xrSession.inputSources) if (s.gamepad && (!chosen || s.handedness === 'right')) chosen = s;
    if (chosen) x = chosen.gamepad.axes.length >= 4 ? chosen.gamepad.axes[2] : (chosen.gamepad.axes[0] || 0);
    d = stickToRate(x) * dtMs / 1000;
  }
  mouseAccum = 0;
  return d;
}
function pollXRButtons() {
  if (!xrSession) return;
  for (const s of xrSession.inputSources) {
    const gp = s.gamepad; if (!gp) continue;
    const prev = prevBtn.get(s.handedness) || {};
    const pr = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
    const now = { trig: pr(0), a: pr(4), b: pr(5) };
    if ((now.trig && !prev.trig) || (now.a && !prev.a)) confirmFlag = true;
    if (now.b && !prev.b) recenterFlag = true;
    prevBtn.set(s.handedness, now);
  }
}

// =====================================================================
// 実験の進行
// =====================================================================
let cfg = C.mergeConfig({}), trials = [], rows = [], idx = 0, session = null;
let mode = null, running = false, xrSession = null, needPlace = true;
let phase = 'off', phaseT0 = 0, lastT = 0, rodDeg = 0, interruptions = {};
let rec = null, pendingResume = null, pausedMonitor = false;

function platformName() { return mode === 'xr' ? (isQuest ? 'quest-xr' : 'pc-xr') : 'pc-monitor'; }

function newRun(c) {
  cfg = c; trials = C.buildTrials(cfg); rows = []; idx = 0; interruptions = {};
  session = {
    id: newSessionId(cfg.participantId), appVersion: C.APP_VERSION,
    participantId: cfg.participantId, sessionLabel: cfg.sessionLabel, headCondition: cfg.headCondition,
    startedISO: new Date().toISOString(), endedISO: null, completed: false, nPlanned: trials.length,
    config: cfg, trials, rows, userAgent: navigator.userAgent, platforms: [], interruptions,
  };
}
function resumeRun(s) {
  session = s; cfg = C.mergeConfig(s.config); trials = s.trials; rows = s.rows; idx = rows.length; interruptions = s.interruptions || {}; s.interruptions = interruptions;
}
function newSessionId(pid) {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `${(pid || 'noid').replace(/[^\w-]/g, '_')}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${Math.random().toString(36).slice(2, 6)}`;
}

let saveChain = Promise.resolve();
function saveSession() {
  if (!session) return;
  session.rows = rows; session.endedISO = new Date().toISOString();
  const snap = JSON.parse(JSON.stringify(session));
  saveChain = saveChain.then(() => S.putSession(snap)).catch((e) => { console.error(e); $('storage').innerHTML = `<span class="warn">保存に失敗しました：${esc(e.message)}</span>`; });
  return saveChain;
}

function readyMessage() {
  const t = trials[idx];
  if (idx === 0 && t.practice) return `練習を始めます（${trials.filter((x) => x.practice).length} 試行）。\n準備ができたら${mode === 'xr' ? 'トリガー' : 'クリック'}で開始します。`;
  if (idx > 0 && trials[idx - 1].practice && !t.practice) return `練習は終わりです。本番を始めます。\n準備ができたら${mode === 'xr' ? 'トリガー' : 'クリック'}で開始します。`;
  if (idx === 0) return `準備ができたら${mode === 'xr' ? 'トリガー' : 'クリック'}で開始します。`;
  return `${idx + 1} / ${trials.length} 試行目から再開します。\n準備ができたら${mode === 'xr' ? 'トリガー' : 'クリック'}で開始します。`;
}

function enterPhase(p, now) { phase = p; phaseT0 = now; }

const timed = () => cfg.procedure === 'timed';
const exploreMs = () => (timed() ? cfg.explorationMs : cfg.selfPacedPreviewMs);
function startExplore(now) {
  const t = trials[idx];
  showFrame(t.frameTilt);
  rod.visible = false;
  rec = { E: [], A: [], dts: [], adjustStart: null, nInputs: 0, timedOut: false };
  if (timed()) beep(0);
  enterPhase('explore', now);
}
function startAdjust(now) {
  const t = trials[idx];
  rodDeg = t.rodStart; setRod(rodDeg); rod.visible = true;
  mouseAccum = 0; rec.adjustStart = now;
  beep(1);
  enterPhase('adjust', now);
}

function sample(list, tRel, pose) {
  const h = pose ? headPose(pose) : null;
  list.push({ t: tRel, rod: list === rec.A ? rodDeg : NaN, roll: h ? h.roll : NaN, pitch: h ? h.pitch : NaN, yaw: h ? h.yaw : NaN, x: h ? h.x : NaN, y: h ? h.y : NaN, z: h ? h.z : NaN });
}

function finishTrial(now) {
  const t = trials[idx];
  hideAll(); beep(2);
  const A = rec.A;
  const fme = C.firstMovementEndpoint(A.map((s) => ({ t: s.t, rod: s.rod })), cfg);
  // 頭部データのあるサンプルのうち、指定時刻に最も近いもの（姿勢が一時的に取れないフレームを除く）
  const Ah = A.filter((s) => Number.isFinite(s.roll));
  const nearest = (tq) => (Ah.length ? Ah.reduce((b, s) => (Math.abs(s.t - tq) < Math.abs(b.t - tq) ? s : b), Ah[0]) : { roll: NaN });
  const final = C.wrapRod(rodDeg);
  const fmeDeg = fme ? C.wrapRod(fme.rod) : NaN;
  const disp = A.concat(rec.E).map((s) => Math.hypot(s.x, s.y, s.z) * 1000).filter(Number.isFinite);
  rows.push({
    sessionId: session.id, appVersion: C.APP_VERSION, platform: platformName(), inputDevice,
    participantId: cfg.participantId, sessionLabel: cfg.sessionLabel, headCondition: cfg.headCondition,
    timestampISO: new Date().toISOString(), index: t.index, practice: t.practice, rep: t.rep,
    procedure: cfg.procedure, frameTilt_deg: t.frameTilt, rodStart_deg: t.rodStart,
    svFinal_deg: final, svFinalAbs_deg: Math.abs(final),
    firstEndpoint_deg: fmeDeg, firstEndpointAbs_deg: Math.abs(fmeDeg), firstEndpoint_ms: fme ? fme.t : NaN,
    headRollAtFirstEndpoint_deg: fme && A.length ? nearest(fme.t).roll : NaN,
    headRollAtFinal_deg: Ah.length ? Ah[Ah.length - 1].roll : NaN,
    headRollMeanAdjust_deg: C.mean(A.map((s) => s.roll).filter(Number.isFinite)),
    headPitchMeanAdjust_deg: C.mean(A.map((s) => s.pitch).filter(Number.isFinite)),
    headDisplacementMax_mm: disp.length ? Math.max(...disp) : NaN,
    nInputEvents: rec.nInputs, interruptions: interruptions[idx] || 0,
    adjustDuration_ms: now - rec.adjustStart, timedOut: rec.timedOut ? 1 : 0,
    fpsMean: rec.dts.length ? 1000 / C.mean(rec.dts) : NaN, frameDtMax_ms: rec.dts.length ? Math.max(...rec.dts) : NaN,
  });
  // 軌跡（列ごとの配列で保存）
  const all = rec.E.map((s) => ({ ...s, ph: 'E' })).concat(A.map((s) => ({ ...s, ph: 'A' })));
  const traj = { key: `${session.id}#${t.index}`, sessionId: session.id, index: t.index };
  for (const k of ['ph', 't', 'rod', 'roll', 'pitch', 'yaw', 'x', 'y', 'z']) traj[k] = all.map((s) => (typeof s[k] === 'number' && !Number.isFinite(s[k]) ? null : s[k]));
  saveChain = saveChain.then(() => S.putTraj(traj)).catch((e) => console.error(e));
  saveSession();

  idx++;
  if (idx >= trials.length) {
    session.completed = true; saveSession();
    setMessage('終了です。お疲れさまでした。'); enterPhase('done', now); return;
  }
  if (trials[idx - 1].practice && !trials[idx].practice) { setMessage(readyMessage()); enterPhase('ready', now); return; }
  if (C.isRestPoint(cfg, trials, idx - 1)) { enterPhase('rest', now); return; }
  enterPhase('transition', now);
}

// 試行の途中で中断されたとき：その試行は記録せず、最初からやり直す
function abortCurrentTrial() {
  if (phase === 'explore' || phase === 'adjust') { interruptions[idx] = (interruptions[idx] || 0) + 1; saveSession(); }
  hideAll(); rec = null;
}

let lastRestShown = -1;
function onFrame(time, frame) {
  const now = time;
  const dt = lastT ? now - lastT : 0; lastT = now;
  let pose = null;
  if (frame) {
    pose = frame.getViewerPose(renderer.xr.getReferenceSpace());
    if (pose && needPlace) { placeAnchor(pose); needPlace = false; }
    pollXRButtons();
  }
  if (xrSession && xrSession.visibilityState !== 'visible') {
    if (phase === 'explore' || phase === 'adjust' || phase === 'transition') {
      abortCurrentTrial(); enterPhase('ready', now); setMessage(`中断しました。\n${idx + 1} 試行目からやり直します。トリガーで再開。`);
    }
    confirmFlag = false;
  }
  const conf = confirmFlag; confirmFlag = false;
  const rec_ = recenterFlag; recenterFlag = false;
  const delta = readRotation(dt);

  switch (phase) {
    case 'ready':
      if (rec_ && pose) placeAnchor(pose);
      if (conf) { setMessage(null); enterPhase('transition', now); }
      break;
    case 'transition':
      if (now - phaseT0 >= cfg.transitionMs) startExplore(now);
      break;
    case 'explore':
      if (dt > 0) rec.dts.push(dt);
      sample(rec.E, now - phaseT0 - exploreMs(), pose);
      if (now - phaseT0 >= exploreMs()) startAdjust(now);
      break;
    case 'adjust': {
      if (dt > 0) rec.dts.push(dt);
      if (delta !== 0) { rodDeg = Math.max(-89, Math.min(89, rodDeg + delta)); setRod(rodDeg); rec.nInputs++; }
      sample(rec.A, now - phaseT0, pose);
      const el = now - phaseT0;
      if (timed()) { if (el >= cfg.adjustmentMs) finishTrial(now); }
      else if (conf && el >= cfg.minResponseMs) finishTrial(now);               // 自己ペース：決定ボタンで終える
      else if (cfg.maxAdjustMs > 0 && el >= cfg.maxAdjustMs) { rec.timedOut = true; finishTrial(now); }
      break;
    }
    case 'rest': {
      if (rec_ && pose) placeAnchor(pose);
      const left = Math.ceil(cfg.restDuration_s - (now - phaseT0) / 1000);
      if (left !== lastRestShown) {
        lastRestShown = left;
        setMessage(left > 0 ? `休憩です（残り ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}）。` : `休憩は終わりです。\n準備ができたら${mode === 'xr' ? 'トリガー' : 'クリック'}で再開します。`);
      }
      if (left <= 0 && conf) { setMessage(null); lastRestShown = -1; enterPhase('transition', now); }
      break;
    }
    case 'done':
      if (now - phaseT0 > 3000) { stopRun(); return; }
      break;
  }
  renderer.render(scene, camera);
}

// ---------------- 開始・終了 ----------------
function prepareRun() {
  if (pendingResume) { resumeRun(pendingResume); pendingResume = null; return true; }
  if (pausedMonitor) return true;  // モニターで中断した続き
  const c = checkConfig(); if (!c) return false;
  if (!c.participantId) { alert('参加者IDを入力してください。'); return false; }
  newRun(c); return true;
}

function resolveInput() {
  const sel = $('inputDev').value;
  if (sel !== 'auto') return sel;
  return mode === 'xr' && isQuest ? 'stick' : 'mouse';
}

$('btnXR').onclick = async () => {
  if (running) return;
  if (!prepareRun()) return;
  pausedMonitor = false;
  mode = 'xr'; inputDevice = resolveInput();
  ensureAudio();
  await buildWorld();
  // PC＋Quest Link でマウスを使う場合は、PC側の画面でマウスを捕捉する（[Claude] 実機未確認）
  if (inputDevice === 'mouse' && !isQuest) {
    $('stage').style.display = 'block';
    try { renderer.domElement.requestPointerLock({ unadjustedMovement: true })?.catch?.(() => renderer.domElement.requestPointerLock()); } catch (e) { /* 未対応 */ }
  }
  try { xrSession = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] }); }
  catch (e) { $('stage').style.display = 'none'; alert('VRを開始できませんでした：' + e.message); return; }
  renderer.xr.setFramebufferScaleFactor(cfg.framebufferScale);
  try { renderer.xr.setReferenceSpaceType('local-floor'); await renderer.xr.setSession(xrSession); }
  catch (e) { renderer.xr.setReferenceSpaceType('local'); await renderer.xr.setSession(xrSession); }
  renderer.xr.setFoveation(cfg.foveation);
  xrSession.addEventListener('end', onXREnd);
  session.platforms = [...new Set([...(session.platforms || []), platformName()])]; saveSession();
  running = true; needPlace = true; lastT = 0; prevBtn.clear(); confirmFlag = false;
  setMessage(readyMessage()); enterPhase('ready', 0);
  renderer.setAnimationLoop(onFrame);
};

function onXREnd() {
  if (!running) { xrSession = null; return; }   // stopRun から終了した場合
  if (phase !== 'done') abortCurrentTrial();
  xrSession = null;
  stopRun(true);
}

$('btnMonitor').onclick = async () => {
  if (running) return;
  if (!prepareRun()) return;
  if (!cal && !confirm('画面の大きさを測っていないため、正しい視角で表示できません。続けますか？')) return;
  mode = 'monitor'; inputDevice = resolveInput();
  ensureAudio();
  if (!pausedMonitor) await buildWorld();
  pausedMonitor = false;
  const stage = $('stage'); stage.style.display = 'block';
  try { if (!document.fullscreenElement) await stage.requestFullscreen({ navigationUI: 'hide' }); } catch (e) { /* 全画面不可 */ }
  await new Promise((r) => setTimeout(r, 250));
  try { await renderer.domElement.requestPointerLock({ unadjustedMovement: true }); }
  catch (e) { try { await renderer.domElement.requestPointerLock(); } catch (e2) { /* 捕捉不可 */ } }
  resizeMonitor();
  anchor.position.set(0, 0, 0); anchor.quaternion.identity(); camera.position.set(0, 0, 0); camera.quaternion.identity();
  session.platforms = [...new Set([...(session.platforms || []), platformName()])]; saveSession();
  running = true; lastT = 0; confirmFlag = false;
  setMessage(readyMessage()); enterPhase('ready', performance.now());
  renderer.setAnimationLoop(onFrame);
};

function resizeMonitor() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = monitorFovY(cfg) || 45;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', () => { if (running && mode === 'monitor') resizeMonitor(); });

// モニターで Esc などにより全画面・マウス捕捉が外れたら中断
function onMonitorLost() {
  if (!running || mode !== 'monitor' || phase === 'done') return;
  abortCurrentTrial();
  pausedMonitor = true;
  stopRun(true);
}
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) onMonitorLost(); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) onMonitorLost(); });

function stopRun(interrupted) {
  renderer.setAnimationLoop(null);
  running = false; phase = 'off'; setMessage(null); hideAll();
  if (document.pointerLockElement) document.exitPointerLock();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('stage').style.display = 'none';
  if (xrSession) { const s = xrSession; xrSession = null; s.end().catch(() => {}); }
  saveSession();
  showResults(rows, trials.length);
  if (interrupted && !session.completed) {
    const btn = pausedMonitor
      ? '<button id="btnResumeNow">PCモニターで続きから再開</button>'
      : '（「保存済みのセッション」の「続きから」で再開できます）';
    $('result').insertAdjacentHTML('afterbegin', `<p class="warn">中断しました（${rows.length} / ${trials.length} 試行まで記録済み）。${btn}</p>`);
    const b = $('btnResumeNow'); if (b) b.onclick = () => $('btnMonitor').click();
  }
  saveChain.then(refreshSessions);
}

// =====================================================================
// 結果表示
// =====================================================================
function showResults(r, total) {
  const main = r.filter((x) => !x.practice);
  let h = `<p>記録：${r.length}${total ? ' / ' + total : ''} 試行（本試行 ${main.length}）</p>`;
  const sum = C.summarize(r);
  if (sum.length) {
    const tilts = sum.map((s) => s.tilt);
    h += '<p class="muted">フレームの傾きごとの平均（最終位置の符号つき偏差、度。正＝右／時計回り）</p><table><tr><th class="l"></th>' + tilts.map((t) => `<th>${t}°</th>`).join('') + '</tr>';
    h += '<tr><td class="l">平均</td>' + tilts.map((t) => { const x = sum.find((s) => s.tilt === t); return `<td>${x ? fmt(x.signed, 2) : ''}</td>`; }).join('') + '</tr>';
    h += '<tr><td class="l">試行数</td>' + tilts.map((t) => { const x = sum.find((s) => s.tilt === t); return `<td>${x ? x.n : ''}</td>`; }).join('') + '</tr></table>';
    const ix = C.computeIndices(r);
    const byTilt = Object.entries(ix.rfeByTilt).map(([t, v]) => `±${t}°：${fmt(v, 2)}°`).join('、');
    h += `<p>個人の偏り（0°での平均）：<strong>${fmt(ix.sv0, 2)}°</strong>　RFT効果 ${byTilt || '—'}（平均 <strong>${fmt(ix.rfeMean, 2)}°</strong>）<br>`
      + `平均|偏差|：${fmt(ix.meanAbs, 2)}°（傾いた条件のみ ${fmt(ix.meanAbsTilted, 2)}°）　ln(|偏差|の合計)：${fmt(ix.lnSumAbs, 3)}</p>`
      + '<p class="muted">RFT効果＝（+θ の平均 − −θ の平均）÷ 2。正の値ほどフレームの傾きの方向へ引き寄せられている。</p>';
  }
  $('result').innerHTML = h;
}

// =====================================================================
// 保存済みセッションの一覧と書き出し
// =====================================================================
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}
function trajRows(list) {
  const out = [];
  for (const t of list.sort((a, b) => a.index - b.index)) {
    for (let i = 0; i < t.t.length; i++) out.push({ sessionId: t.sessionId, index: t.index, phase: t.ph[i], t_ms: t.t[i], rod_deg: t.rod[i], headRoll_deg: t.roll[i], headPitch_deg: t.pitch[i], headYaw_deg: t.yaw[i], headX_m: t.x[i], headY_m: t.y[i], headZ_m: t.z[i] });
  }
  return out;
}

async function refreshSessions() {
  let list = [];
  try { list = await S.listSessions(); } catch (e) { $('sessions').innerHTML = `<span class="warn">読み込めませんでした：${esc(e.message)}</span>`; return; }
  if (!list.length) $('sessions').textContent = '保存済みのセッションはありません。';
  else {
    let h = '<table><tr><th class="l">開始日時</th><th class="l">参加者</th><th class="l">セッション</th><th class="l">頭部</th><th>試行</th><th class="l">状態</th><th class="l">操作</th></tr>';
    for (const x of list) {
      h += `<tr><td class="l">${esc(new Date(x.startedISO).toLocaleString('ja-JP'))}</td><td class="l">${esc(x.participantId)}</td><td class="l">${esc(x.sessionLabel)}</td><td class="l">${x.headCondition === 'restrained' ? '拘束' : '非拘束'}</td>`
        + `<td>${x.rows.length}/${x.nPlanned}</td><td class="l">${x.completed ? '<span class="ok">完了</span>' : '<span class="warn">未完了</span>'}</td><td class="l">`
        + `<button class="secondary" data-act="csv" data-id="${esc(x.id)}">試行CSV</button>`
        + `<button class="secondary" data-act="traj" data-id="${esc(x.id)}">軌跡CSV</button>`
        + `<button class="secondary" data-act="idx" data-id="${esc(x.id)}">指標CSV</button>`
        + `<button class="secondary" data-act="view" data-id="${esc(x.id)}">表示</button>`
        + (x.completed ? '' : `<button class="secondary" data-act="resume" data-id="${esc(x.id)}">続きから</button>`)
        + `<button class="secondary" data-act="del" data-id="${esc(x.id)}">削除</button></td></tr>`;
    }
    $('sessions').innerHTML = h + '</table>';
  }
  const est = await S.estimate();
  if (est && est.usage != null) $('storage').textContent = `使用容量：約 ${(est.usage / 1048576).toFixed(1)} MB／割り当て ${(est.quota / 1073741824).toFixed(1)} GB`;
}

$('sessions').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-act]'); if (!b) return;
  const s = await S.getSession(b.dataset.id); if (!s) return;
  const act = b.dataset.act;
  if (act === 'csv') download(`RFT_${s.id}_trials.csv`, C.toCSV(s.rows), 'text/csv');
  else if (act === 'traj') download(`RFT_${s.id}_trajectory.csv`, C.toCSV(trajRows(await S.getTrajBySession(s.id)), C.TRAJ_COLUMNS), 'text/csv');
  else if (act === 'idx') download(`RFT_${s.id}_indices.csv`, C.toCSV([C.indexRow(s)], C.INDEX_COLUMNS), 'text/csv');
  else if (act === 'view') { showResults(s.rows, s.nPlanned); $('result').scrollIntoView(); }
  else if (act === 'resume') {
    if (running) return;
    pendingResume = s; pausedMonitor = false;
    $('result').innerHTML = `<p class="ok">${esc(s.participantId)} のセッションを ${s.rows.length + 1} 試行目から再開する準備ができました。「VRで開始」または「PCモニターで開始」を押してください（保存時の設定を使います）。</p>`;
    $('result').scrollIntoView();
  } else if (act === 'del') {
    if (!confirm(`${s.participantId}（${new Date(s.startedISO).toLocaleString('ja-JP')}）のデータを削除します。元に戻せません。\n先にCSVかバックアップを保存しましたか？`)) return;
    await S.deleteSession(s.id); refreshSessions();
  }
});
$('btnAllCsv').onclick = async () => {
  const all = (await S.listSessions()).reverse().flatMap((x) => x.rows);
  if (!all.length) { alert('データがありません。'); return; }
  download(`RFT_all_trials_${stamp()}.csv`, C.toCSV(all), 'text/csv');
};
$('btnAllIdx').onclick = async () => {
  const list = (await S.listSessions()).reverse();
  if (!list.length) { alert('データがありません。'); return; }
  download(`RFT_all_indices_${stamp()}.csv`, C.toCSV(list.map(C.indexRow), C.INDEX_COLUMNS), 'text/csv');
};
$('btnBackup').onclick = async () => {
  const data = { format: 'rft-simple-backup', appVersion: C.APP_VERSION, exportedISO: new Date().toISOString(), sessions: await S.listSessions(), traj: await S.getAllTraj() };
  download(`RFT_backup_${stamp()}.json`, JSON.stringify(data), 'application/json');
};
$('btnImport').onclick = () => $('fileImport').click();
$('fileImport').onchange = async () => {
  const f = $('fileImport').files[0]; if (!f) return;
  try {
    const r = await S.importBackup(JSON.parse(await f.text()));
    alert(`取り込み：${r.added} 件追加、${r.skipped} 件は既存または不正のため省略しました。`); refreshSessions();
  } catch (e) { alert('取り込めませんでした：' + e.message); }
  $('fileImport').value = '';
};
refreshSessions();

// テスト用の参照口
window.__rft = { get interruptions() { return interruptions; }, get phase() { return phase; }, get idx() { return idx; }, get rodDeg() { return rodDeg; }, get trials() { return trials; }, get cfg() { return cfg; }, camera };
