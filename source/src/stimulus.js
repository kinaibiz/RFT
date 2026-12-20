// stimulus.js — 暗闇に光る正方形フレームとロッド（被験者の正面、前額平行面に置く）
import * as THREE from 'three';
import { geometry } from './core.js';

const mat = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });

// フレーム：線の中心線が一辺 frame の正方形。角は重ねて切れ目をなくす。原点＝フレームの中心
export function buildFrame(cfg) {
  const { frame: s, w } = geometry(cfg);
  const m = mat(cfg.frameColor), g = new THREE.Group();
  const horiz = new THREE.PlaneGeometry(s + w, w), vert = new THREE.PlaneGeometry(w, s - w);
  const add = (geo, x, y) => { const b = new THREE.Mesh(geo, m); b.position.set(x, y, 0); g.add(b); };
  add(horiz, 0, s / 2); add(horiz, 0, -s / 2); add(vert, -s / 2, 0); add(vert, s / 2, 0);
  return g;
}

// ロッド：幅は線幅と同じ。原点＝ロッドの中心（フレームの中心と一致させる。[論] ロッドはフレーム中心に固定）
export function buildRod(cfg) {
  const { rod, w } = geometry(cfg);
  return new THREE.Mesh(new THREE.PlaneGeometry(w, rod), mat(cfg.rodColor));
}

export function disposeTree(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    ms.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
  });
}
