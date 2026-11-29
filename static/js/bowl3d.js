/* 그릇 채우기 3D: 뚝배기 안에 손질된 재료가 떨어져 쌓이고 국물이 차오릅니다(three.js, WebGL).
   재료는 모두 코드로 만든 입체 모델입니다(사진·외부 그림 없음). 같은 조명 하나로 비추므로 한 그릇 음식처럼 보입니다.
   쓰는 법: const b = createBowl3D(el, { soup: '#a5321f' }); b.drop('kimchi', n); b.setFill(0~1); b.dispose(); */
import * as THREE from '../vendor/three/three.module.min.js';
import { RoundedBoxGeometry } from '../vendor/three/RoundedBoxGeometry.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';

const R_IN = 1.0;        // 그릇 안쪽 반지름(입구)
const DEPTH = 0.62;      // 그릇 깊이
const BOTTOM = -DEPTH;   // 안쪽 바닥 높이

/* ---------- 결정적 난수(같은 재료는 늘 같은 모양) ---------- */
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/* ---------- 질감(캔버스에 그린 텍스처) ---------- */
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function speckle(g, w, h, n, colors, rmin, rmax, r) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[(r() * colors.length) | 0];
    g.save(); g.translate(r() * w, r() * h); g.rotate(r() * Math.PI);
    const s = rmin + r() * (rmax - rmin); g.fillRect(-s / 2, -s / 3, s, s * 0.6); g.restore();
  }
}
function blotch(g, x, y, rx, ry, color, alpha, r) {
  g.save(); g.globalAlpha = alpha; g.fillStyle = color; g.beginPath();
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2; const k = 0.75 + r() * 0.5;
    const px = x + Math.cos(a) * rx * k; const py = y + Math.sin(a) * ry * k;
    if (i === 0) g.moveTo(px, py); else g.quadraticCurveTo(x + Math.cos(a - 0.35) * rx * 1.1, y + Math.sin(a - 0.35) * ry * 1.1, px, py);
  }
  g.fill(); g.restore();
}

const TEX = {};
/* 값 노이즈(부드러운 얼룩) */
function noise2(seed) {
  const r = rng(seed); const G = 64; const v = new Float32Array(G * G).map(() => r());
  const at = (i, j) => v[((i % G) + G) % G + (((j % G) + G) % G) * G];
  const sm = (t) => t * t * (3 - 2 * t);
  return (x, y) => { const i = Math.floor(x); const j = Math.floor(y); const fx = sm(x - i); const fy = sm(y - j);
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy; };
}
function fbmCanvas(w, h, seed, paint) {
  const n = noise2(seed); const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0; let f = 1; let amp = 0.5;
    for (let o = 0; o < 5; o++) { a += n((x / w) * 8 * f, (y / h) * 8 * f) * amp; f *= 2; amp *= 0.5; }
    const [R, G2, B] = paint(a, x, y); const k = (y * w + x) * 4; img.data[k] = R; img.data[k + 1] = G2; img.data[k + 2] = B; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0); return c;
}
function texFrom(c, srgb = true) { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; }
function clayTex() {
  if (TEX.clay) return TEX.clay; const r = rng(31);
  // 뚝배기 바깥: 거친 흙, 검붉은 갈색에 모래 알갱이와 불에 그을린 얼룩
  const col = fbmCanvas(512, 256, 7, (a) => { const k = 0.55 + a * 0.6; return [92 * k, 58 * k, 42 * k]; });
  const g = col.getContext('2d');
  for (let i = 0; i < 5000; i++) { const v = r(); g.fillStyle = v < 0.5 ? `rgba(30,18,12,${0.2 + r() * 0.4})` : `rgba(190,150,120,${0.1 + r() * 0.25})`; g.fillRect(r() * 512, r() * 256, 1 + r() * 1.5, 1 + r() * 1.5); }
  const bump = fbmCanvas(512, 256, 9, (a) => { const v = 90 + a * 120; return [v, v, v]; });
  const bg = bump.getContext('2d'); for (let i = 0; i < 6000; i++) { const v = r() < 0.5 ? 40 : 220; bg.fillStyle = `rgb(${v},${v},${v})`; bg.fillRect(r() * 512, r() * 256, 1 + r() * 2, 1 + r() * 2); }
  TEX.clay = { map: texFrom(col), bump: texFrom(bump, false) }; TEX.clay.map.repeat.set(3, 1); TEX.clay.bump.repeat.set(3, 1);
  return TEX.clay;
}
function glazeTex() {
  if (TEX.glaze) return TEX.glaze;
  // 안쪽·입구 유약: 거의 검은 흑갈색에 은은한 얼룩
  const col = fbmCanvas(256, 256, 13, (a) => { const k = 0.6 + a * 0.7; return [38 * k, 26 * k, 20 * k]; });
  TEX.glaze = texFrom(col); TEX.glaze.repeat.set(4, 2); return TEX.glaze;
}
function woodTex() {
  if (TEX.wood) return TEX.wood; const n = noise2(21);
  // 나무 받침·식탁: 결이 흐르는 따뜻한 갈색
  const col = fbmCanvas(512, 512, 23, (a, x, y) => {
    const grain = Math.sin((y / 512) * 90 + n(x / 90, y / 30) * 6 + a * 3) * 0.5 + 0.5;
    const k = 0.62 + grain * 0.22 + a * 0.25; return [120 * k, 78 * k, 46 * k];
  });
  TEX.wood = texFrom(col); return TEX.wood;
}
function kimchiTex(variant) {
  const key = 'kimchi' + variant; if (TEX[key]) return TEX[key];
  const r = rng(77 + variant * 13);
  TEX[key] = canvasTex(256, 256, (g, w, h) => {
    // 양념이 고루 묻은 배추김치. 위쪽(잎)은 짙은 붉은빛에 주름, 아래쪽(줄기)은 반투명한 연노랑 위로 양념이 얼룩져 있음.
    g.fillStyle = '#a92e16'; g.fillRect(0, 0, w, h);
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, 'rgba(120,22,8,.9)'); grd.addColorStop(0.4, 'rgba(160,40,14,.5)'); grd.addColorStop(0.55, 'rgba(240,190,120,0)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    // 줄기에서 양념이 덜 묻어 속살이 비치는 부분
    for (let i = 0; i < 12; i++) blotch(g, r() * w, h * (0.55 + r() * 0.45), 18 + r() * 34, 10 + r() * 18, r() < 0.5 ? '#f6dca8' : '#eec089', 0.7 + r() * 0.25, r);
    // 잎 쪽 연두빛
    for (let i = 0; i < 4; i++) blotch(g, r() * w, h * (0.3 + r() * 0.2), 18 + r() * 20, 6 + r() * 8, '#b59a3a', 0.25, r);
    // 줄기 결(세로)
    g.strokeStyle = 'rgba(250,215,160,.25)'; g.lineWidth = 2;
    for (let i = 0; i < 4; i++) { const x = r() * w; g.beginPath(); g.moveTo(x, h * 0.6); g.bezierCurveTo(x + 8, h * 0.72, x - 6, h * 0.85, x + 4, h); g.stroke(); }
    // 잎 주름(어두운 선)
    g.strokeStyle = 'rgba(80,10,4,.35)'; g.lineWidth = 2;
    for (let x = 10; x < w; x += 34 + r() * 30) { g.beginPath(); g.moveTo(x, h * 0.5); g.quadraticCurveTo(x + (r() - 0.5) * 30, h * 0.25, x + (r() - 0.5) * 20, 0); g.stroke(); }
    // 다시 위에 양념 덩어리
    for (let i = 0; i < 12; i++) blotch(g, r() * w, r() * h, 8 + r() * 18, 5 + r() * 10, r() < 0.5 ? '#b8301a' : '#d4462a', 0.6, r);
    speckle(g, w, h, 320, ['#6e1006', '#8f1a09', '#4f0a03', '#a8220d'], 2, 6, r);
    speckle(g, w, h, 20, ['#f4e2b8', '#efe0c0'], 2, 4, r);
  });
  return TEX[key];
}
function ribTex(variant) {
  const key = 'rib' + variant; if (TEX[key]) return TEX[key]; const r = rng(101 + variant * 7);
  TEX[key] = canvasTex(256, 160, (g, w, h) => {
    // 배추 줄기: 반투명한 연노랑 바탕에 양념 물이 배어 주황빛, 그 위에 고춧가루가 촘촘히
    const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#e9a568'); grd.addColorStop(0.5, '#f1c78e'); grd.addColorStop(1, '#e5a066');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,248,225,.55)'; g.lineWidth = 3;
    for (let x = 8; x < w; x += 22 + r() * 16) { g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + 5, h * 0.3, x - 4, h * 0.7, x + 2, h); g.stroke(); }
    for (let i = 0; i < 10; i++) blotch(g, r() * w, r() * h, 12 + r() * 30, 8 + r() * 16, '#cc4224', 0.5 + r() * 0.3, r);
    speckle(g, w, h, 420, ['#b3200b', '#8c1707', '#d23614', '#6a0f05'], 2, 5, r);
  });
  return TEX[key];
}
function leafTex(variant) {
  const key = 'leaf' + variant; if (TEX[key]) return TEX[key]; const r = rng(203 + variant * 11);
  TEX[key] = canvasTex(256, 160, (g, w, h) => {
    // 배추 잎: 짙은 붉은 양념, 군데군데 연둣빛, 주름진 잎맥
    g.fillStyle = '#9e2a14'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 6; i++) blotch(g, r() * w, r() * h, 20 + r() * 30, 10 + r() * 20, '#a59238', 0.3, r);
    for (let i = 0; i < 10; i++) blotch(g, r() * w, r() * h, 14 + r() * 26, 8 + r() * 14, r() < 0.5 ? '#c03a1c' : '#7e1d0b', 0.5, r);
    g.strokeStyle = 'rgba(60,8,2,.3)'; g.lineWidth = 3;
    for (let i = 0; i < 3; i++) { const x = r() * w; g.beginPath(); g.moveTo(x, h); g.quadraticCurveTo(x + (r() - 0.5) * 60, h * 0.5, x + (r() - 0.5) * 50, 0); g.stroke(); }
    speckle(g, w, h, 300, ['#5e0c03', '#7a1206', '#b3200b'], 2, 5, r);
  });
  return TEX[key];
}
function porkTex() {
  if (TEX.pork) return TEX.pork; const r = rng(5);
  TEX.pork = canvasTex(256, 256, (g, w, h) => {
    // 익은 돼지고기: 회갈색 살, 국물이 밴 붉은 기, 가장자리 쪽 연한 지방
    const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#d9bfa4'); grd.addColorStop(0.22, '#b88a70'); grd.addColorStop(1, '#9a6a54');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 10; i++) blotch(g, r() * w, r() * h, 30 + r() * 40, 20 + r() * 30, r() < 0.5 ? '#946251' : '#bf917a', 0.35, r);
    for (let i = 0; i < 6; i++) blotch(g, r() * w, r() * h, 30 + r() * 40, 16 + r() * 24, '#b5492e', 0.3, r);
    speckle(g, w, h, 40, ['#8c1707', '#a8220d'], 3, 6, r);
  });
  return TEX.pork;
}
function tofuTex() {
  if (TEX.tofu) return TEX.tofu; const r = rng(9);
  TEX.tofu = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#f6eedb'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(${200 + r() * 30},${180 + r() * 30},${140 + r() * 30},${0.15 + r() * 0.2})`; g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2); }
    // 국물이 살짝 묻은 가장자리
    const grd = g.createRadialGradient(w / 2, h / 2, w * 0.25, w / 2, h / 2, w * 0.75); grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(200,80,40,.35)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  });
  return TEX.tofu;
}
function potTex() {
  if (TEX.pot) return TEX.pot; const r = rng(3);
  TEX.pot = canvasTex(512, 64, (g, w, h) => {
    g.fillStyle = '#3a2418'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${90 + r() * 60},${60 + r() * 40},${40 + r() * 30},${r() * 0.25})`; g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2); }
  });
  TEX.pot.wrapS = THREE.RepeatWrapping; return TEX.pot;
}

/* ---------- 모양 ---------- */
// 얇은 판(두께 있음)을 휘고 가장자리를 물결지게: 김치·고기 조각
function slab(w, h, t, curl, wave, seed, frill) {
  const g = new THREE.BoxGeometry(w, t, h, 14, 1, 10);
  const p = g.attributes.position; const r = rng(seed); const ph = r() * 6.28; const ph2 = r() * 6.28;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i); let y = p.getY(i); let z = p.getZ(i);
    const u = x / w; const v = z / h; // -0.5~0.5
    // 가로로 둥글게 말림
    y += -curl * (u * u * 4) * w * 0.5 + curl * 0.12 * w;
    // 세로로 살짝 휨
    y += Math.sin(v * Math.PI + ph) * wave * h;
    // 잎 쪽(v<0) 가장자리 주름
    if (frill && v < -0.1) {
      const edge = Math.min(1, (-v - 0.1) / 0.4);
      y += (Math.sin(u * 13 + ph2) * 0.6 + Math.sin(u * 29 + ph) * 0.4) * 0.03 * edge * w;
      z += Math.sin(u * 11 + ph) * 0.03 * edge * h;
    }
    // 외곽선을 조금 들쭉날쭉하게
    x *= 1 + Math.sin(v * 9 + ph2) * 0.06;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals(); return g;
}
function halfRing(R, tube, seed) {
  const g = new THREE.TorusGeometry(R, tube, 10, 28, Math.PI * (0.8 + rng(seed)() * 0.3));
  g.scale(1, 1, 0.45); g.rotateX(Math.PI / 2); return g;
}

/* ---------- 재료 정의 ---------- */
const MAT = {};
function mats() {
  if (MAT.ok) return MAT;
  MAT.rib = [0, 1, 2].map((v) => new THREE.MeshPhysicalMaterial({ map: ribTex(v), color: '#f0d6c0', roughness: 0.35, envMapIntensity: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.2, side: THREE.DoubleSide }));
  MAT.leaf = [0, 1, 2].map((v) => new THREE.MeshPhysicalMaterial({ map: leafTex(v), roughness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.2, side: THREE.DoubleSide }));
  MAT.pork = new THREE.MeshPhysicalMaterial({ map: porkTex(), roughness: 0.55, envMapIntensity: 0.4, clearcoat: 0.35, clearcoatRoughness: 0.35 });
  MAT.tofu = new THREE.MeshPhysicalMaterial({ map: tofuTex(), color: '#eadcc4', roughness: 0.55, clearcoat: 0.25, sheen: 0.4, sheenColor: new THREE.Color('#fff8e8') });
  MAT.scOut = new THREE.MeshPhysicalMaterial({ color: '#3f8a22', side: THREE.DoubleSide, roughness: 0.35, clearcoat: 0.6 });
  MAT.scIn = new THREE.MeshPhysicalMaterial({ color: '#b8dc7a', side: THREE.DoubleSide, roughness: 0.5, emissive: '#2a4a10', emissiveIntensity: 0.15 });
  MAT.onion = new THREE.MeshPhysicalMaterial({ color: '#e9c9a2', roughness: 0.35, envMapIntensity: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.2 });
  MAT.ok = true; return MAT;
}

const SPECS = {
  kimchi: { size: 0.3, make(r, i) {
    // 김치 한 조각 = 도톰한 줄기 + 그 끝에 붙은 주름진 잎
    const m = mats(); const g = new THREE.Group(); const w = 0.24 + r() * 0.08;
    const rib = new THREE.Mesh(slab(w, 0.15 + r() * 0.05, 0.05, 0.45 + r() * 0.3, 0.05, i * 31 + 7, false), m.rib[i % 3]);
    const leaf = new THREE.Mesh(slab(w * (1.05 + r() * 0.2), 0.17 + r() * 0.06, 0.014, 0.25, 0.22, i * 17 + 5, true), m.leaf[i % 3]);
    leaf.position.set((r() - 0.5) * 0.03, 0.02, -0.15); leaf.rotation.x = -0.25 - r() * 0.3;
    g.add(rib, leaf); return g; } },
  pork:   { size: 0.2, make(r, i) {
    // 익은 돼지고기 덩어리: 모서리가 둥근 납작한 덩어리를 울퉁불퉁하게
    const g = new RoundedBoxGeometry(0.16 + r() * 0.05, 0.06 + r() * 0.02, 0.11 + r() * 0.03, 3, 0.02);
    const p = g.attributes.position; const rr = rng(i * 13 + 1);
    const s1 = rr() * 6; const s2 = rr() * 6;
    for (let k = 0; k < p.count; k++) { const x = p.getX(k); const y = p.getY(k); const z = p.getZ(k); const f = 1 + Math.sin(x * 31 + s1) * Math.cos(z * 27 + s2) * 0.07; p.setXYZ(k, x * f, y * (1 + Math.sin(x * 23 + z * 19 + s1) * 0.15), z * f); }
    g.computeVertexNormals(); return new THREE.Mesh(g, mats().pork); } },
  tofu:   { size: 0.16, make(r) { const s = 0.15 + r() * 0.02; return new THREE.Mesh(new RoundedBoxGeometry(s, s * 0.9, s, 3, 0.022), mats().tofu); } },
  scallion: { size: 0.09, make() {
    const m = mats(); const g = new THREE.Group();
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.022, 20, 1, true), m.scOut);
    const cap = new THREE.Mesh(new THREE.RingGeometry(0.02, 0.045, 20), m.scIn); cap.rotation.x = -Math.PI / 2; cap.position.y = 0.0111;
    const cap2 = cap.clone(); cap2.rotation.x = Math.PI / 2; cap2.position.y = -0.0111;
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.022, 12, 1, true), m.scOut);
    g.add(outer, cap, cap2, inner); return g; } },
  onion: { size: 0.16, make(r, i) { return new THREE.Mesh(halfRing(0.11 + r() * 0.03, 0.02, i), mats().onion); } },
};

export function createBowl3D(el, opts = {}) {
  const W = () => el.clientWidth || 600; const H = () => el.clientHeight || 400;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: !!opts.capture });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W(), H());
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.4;

  const camera = new THREE.PerspectiveCamera(34, W() / H(), 0.1, 50);
  camera.position.set(0, 2.6, 2.75); camera.lookAt(0, -0.38, 0.05);

  const key = new THREE.DirectionalLight('#fff1dc', 1.7); key.position.set(-2.2, 4, 1.6);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -2.2, right: 2.2, top: 2.2, bottom: -2.2, near: 0.5, far: 12 }); key.shadow.radius = 4;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#ffc89a', 1.1); rim.position.set(2.2, 1.6, -2.4); scene.add(rim);
  const warm = new THREE.PointLight('#ff8a3c', 0.5, 1.4, 2); warm.position.set(0, -0.1, 0); scene.add(warm); // 국물에서 올라오는 따뜻한 빛
  scene.add(new THREE.HemisphereLight('#fff4e6', '#3a2010', 0.35));

  /* 뚝배기: 바깥은 유약 없는 거친 흙(울퉁불퉁한 표면), 입구 테두리와 안쪽은 윤기 나는 흑갈색 유약.
     양옆에 작은 귀(손잡이), 아래에 나무 받침, 그 아래 어두운 나무 식탁. */
  const outerR = R_IN + 0.13;
  const outerProf = [
    [0, BOTTOM - 0.12], [outerR * 0.62, BOTTOM - 0.12], [outerR * 0.8, BOTTOM - 0.09], [outerR * 0.95, BOTTOM + 0.06],
    [outerR * 1.03, -0.3], [outerR * 1.02, -0.12], [outerR * 0.99, -0.05], [R_IN + 0.11, -0.02],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const clay = clayTex();
  const outer = new THREE.Mesh(new THREE.LatheGeometry(outerProf, 128),
    new THREE.MeshStandardMaterial({ map: clay.map, bumpMap: clay.bump, bumpScale: 2.2, roughness: 0.92, color: '#9a7866', side: THREE.DoubleSide }));
  outer.castShadow = true; outer.receiveShadow = true; scene.add(outer);
  // 바깥 몸통에 둘러진 홈 두 줄
  for (const yy of [-0.2, -0.32]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(outerR * 1.032, 0.008, 8, 128), new THREE.MeshStandardMaterial({ color: '#3a2219', roughness: 0.9 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = yy; scene.add(ring);
  }
  const innerProf = [];
  for (let i = 0; i <= 10; i++) { const a2 = (i / 10) * Math.PI; innerProf.push(new THREE.Vector2(R_IN + 0.055 + Math.cos(a2) * 0.055, -0.02 + Math.sin(a2) * 0.05)); }
  innerProf.push(new THREE.Vector2(R_IN - 0.005, -0.06), new THREE.Vector2(R_IN * 0.95, BOTTOM + 0.2), new THREE.Vector2(R_IN * 0.8, BOTTOM + 0.04), new THREE.Vector2(R_IN * 0.5, BOTTOM), new THREE.Vector2(0, BOTTOM));
  const glaze = new THREE.MeshPhysicalMaterial({ map: glazeTex(), color: '#ffffff', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.45 });
  const inner = new THREE.Mesh(new THREE.LatheGeometry(innerProf.reverse(), 128), glaze);
  inner.material.side = THREE.DoubleSide; inner.receiveShadow = true; inner.castShadow = true; scene.add(inner);
  // 귀(손잡이): 몸통 양옆에 붙은 둥근 고리
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.03, 14, 28, Math.PI),
      new THREE.MeshStandardMaterial({ map: clay.map, bumpMap: clay.bump, bumpScale: 2, roughness: 0.9, color: '#8a6a58' }));
    ear.position.set(sx * (outerR * 1.0 + 0.0), -0.1, 0); ear.rotation.set(Math.PI / 2, 0, sx > 0 ? -Math.PI / 2 : Math.PI / 2);
    ear.castShadow = true; scene.add(ear);
  }
  // 나무 받침
  const wood = woodTex();
  const trivet = new THREE.Mesh(new THREE.CylinderGeometry(outerR * 1.12, outerR * 1.16, 0.07, 96), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.75, color: '#8a6a50' }));
  trivet.position.y = BOTTOM - 0.155; trivet.receiveShadow = true; trivet.castShadow = true; scene.add(trivet);
  // 식탁
  const tableTex = woodTex().clone(); tableTex.repeat.set(2, 2); tableTex.needsUpdate = true;
  const table = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ map: tableTex, color: '#4a3020', roughness: 0.7 }));
  table.rotation.x = -Math.PI / 2; table.position.y = BOTTOM - 0.19; table.receiveShadow = true; scene.add(table);
  const pot = outer;

  /* 국물: 물결이 살짝 이는 원판. 높이가 차오릅니다. */
  const soupGeo = new THREE.CircleGeometry(1, 96, 0, Math.PI * 2); soupGeo.rotateX(-Math.PI / 2);
  // 끓는 물결을 위해 안쪽에 점을 더 촘촘히
  const soupFine = new THREE.RingGeometry(0, 1, 96, 24); soupFine.rotateX(-Math.PI / 2);
  const soupTex = canvasTex(512, 512, (g, w, h) => {
    const base = new THREE.Color(opts.soup || '#a5321f');
    const c0 = base.clone().offsetHSL(0.02, 0.2, 0.01).getStyle(); const c1 = base.clone().offsetHSL(0, 0.1, -0.1).getStyle();
    const grd = g.createRadialGradient(w * 0.45, h * 0.42, w * 0.05, w / 2, h / 2, w * 0.5); grd.addColorStop(0, c0); grd.addColorStop(1, c1);
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    const r = rng(11);
    for (let i = 0; i < 60; i++) blotch(g, r() * w, r() * h, 10 + r() * 40, 8 + r() * 30, r() < 0.5 ? '#8a1c08' : '#e0582a', 0.12, r);   // 고춧가루 풀린 얼룩
    speckle(g, w, h, 500, ['rgba(90,12,4,.6)', 'rgba(120,20,6,.5)'], 1.5, 4, r);                               // 떠다니는 고춧가루
  });
  const soupMat = new THREE.MeshPhysicalMaterial({ map: soupTex, emissive: '#7a1a06', emissiveIntensity: 0.35, roughness: 0.25, envMapIntensity: 0.15, clearcoat: 0.5, clearcoatRoughness: 0.1, sheen: 0.2, sheenColor: new THREE.Color('#ff9a6a') });
  const soup = new THREE.Mesh(soupFine, soupMat); const soupBase = soupFine.attributes.position.array.slice(); soup.receiveShadow = true; scene.add(soup); if (opts.noSoup) soup.visible = false;
  // 기름 방울
  const oil = new THREE.Group(); soup.add(oil);
  const oilMat = new THREE.MeshPhysicalMaterial({ color: '#ff9a3c', roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.35 });
  { const r = rng(42); for (let i = 0; i < 16; i++) { const d = new THREE.Mesh(new THREE.CircleGeometry(0.008 + r() * 0.02, 20), oilMat); d.rotation.x = -Math.PI / 2; const a = r() * 6.28; const rr = Math.sqrt(r()) * 0.85; d.position.set(Math.cos(a) * rr, 0.002, Math.sin(a) * rr); oil.add(d); } }

  /* 보글보글 기포: 국물 위로 작은 반구가 솟았다가 터집니다 */
  const bubMat = new THREE.MeshPhysicalMaterial({ color: '#d8572c', roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.8 });
  const bubGeo = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  const bubbles = [];
  for (let i = 0; i < 18; i++) { const b = new THREE.Mesh(bubGeo, bubMat); b.visible = false; scene.add(b); bubbles.push({ m: b, t: Math.random() * 3, life: 0.6 + Math.random() * 0.8, x: 0, z: 0, r: 0 }); }
  /* 튀는 국물 방울(재료가 떨어질 때) */
  const dropGeo = new THREE.SphereGeometry(1, 10, 8);
  const dropMat = new THREE.MeshPhysicalMaterial({ color: '#c23a1a', roughness: 0.1, clearcoat: 1 });
  const splashes = [];
  const ripples = [];
  const rippleMat = new THREE.MeshBasicMaterial({ color: '#ffd2b0', transparent: true, opacity: 0.5, depthWrite: false });
  function splash(x, z, y, power) {
    for (let i = 0; i < 10 * power; i++) {
      const m = new THREE.Mesh(dropGeo, dropMat); const s2 = 0.008 + Math.random() * 0.014; m.scale.setScalar(s2);
      const a = Math.random() * Math.PI * 2; const sp = 0.4 + Math.random() * 0.7;
      m.position.set(x, y, z); scene.add(m);
      splashes.push({ m, vx: Math.cos(a) * sp * 0.6, vz: Math.sin(a) * sp * 0.6, vy: 1 + Math.random() * 1.4 * power, y0: y });
    }
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), rippleMat.clone()); ring.rotation.x = -Math.PI / 2; ring.position.set(x, y + 0.004, z); ring.scale.setScalar(0.02); scene.add(ring);
    ripples.push({ m: ring, t: 0 });
  }

  /* 김: 부드러운 흰 연기 판 몇 장이 천천히 오르며 사라집니다 */
  const steamTex = (() => {
    const n = noise2(77); const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const img = g.createImageData(128, 128);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
      const dx = (x - 64) / 64; const dy = (y - 64) / 64; const d = Math.sqrt(dx * dx + dy * dy);
      const nn = n(x / 18, y / 18) * 0.6 + n(x / 7, y / 7) * 0.4; const a = Math.max(0, 1 - d) ** 1.6 * (0.45 + nn * 0.8);
      const k = (y * 128 + x) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = Math.min(255, a * 200);
    }
    g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); return t;
  })();
  const steam = [];
  for (let i = 0; i < 14; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTex, transparent: true, depthWrite: false, opacity: 0 }));
    sp.userData = { ph: i / 14, x: (Math.random() - 0.5) * 0.9, z: (Math.random() - 0.5) * 0.7, rot: Math.random() * 6 }; sp.material.rotation = sp.userData.rot;
    scene.add(sp); steam.push(sp);
  }

  let fill = 0; let fillShown = 0;
  const soupY = (f) => BOTTOM + 0.16 + 0.3 * f;
  const TOP = soupY(1) + 0.02; // 재료가 쌓일 수 있는 가장 높은 곳(입구보다 한참 아래)
  const radiusAt = (y) => { const t = (y - BOTTOM) / DEPTH; return R_IN * (0.72 + 0.28 * Math.min(1, Math.max(0, t)) ** 0.7) - 0.02; };

  /* 쌓임: 바닥 격자의 높이를 기억했다가 조각이 그 위에 내려앉습니다 */
  const N = 24; const hmap = new Float32Array(N * N).fill(BOTTOM);
  const cell = (x, z) => { const i = Math.round(((x + 1) / 2) * (N - 1)); const j = Math.round(((z + 1) / 2) * (N - 1)); return Math.max(0, Math.min(N - 1, i)) + Math.max(0, Math.min(N - 1, j)) * N; };
  const pieces = [];
  let count = 0;

  function drop(kind, n = 1, from) {
    const spec = SPECS[kind]; if (!spec) return;
    for (let k = 0; k < n; k++) {
      const r = rng(++count * 9973 + kind.length * 131);
      const m = spec.make(r, count);
      m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      // 떨어질 자리: 가운데로 모이게, 무더기 근처면 그 위로
      const a = r() * Math.PI * 2; const rr = Math.min(0.42, Math.abs((r() + r() + r() - 1.5) * 0.5)) * R_IN;
      const x = (from ? from.x : 0) * 0.3 + Math.cos(a) * rr; const z = (from ? from.z : 0) * 0.3 + Math.sin(a) * rr;
      m.position.set(x, 1.3 + r() * 0.3, z);
      m.rotation.set(r() * 6.28, r() * 6.28, r() * 6.28);
      const rest = new THREE.Euler((r() - 0.5) * 0.5, r() * 6.28, (r() - 0.5) * 0.5);
      scene.add(m);
      pieces.push({ m, vy: 0, rest, spin: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(6), size: spec.size, settled: false, x, z, t: 0 });
    }
  }

  // 높은 곳에 떨어지면 낮은 쪽으로 미끄러져 내려가 무더기가 자연스러운 산 모양이 됩니다.
  const hAt = (x, z) => hmap[cell(x, z)];
  function slide(p) {
    const st = 2 / (N - 1) * 1.5;
    for (let it = 0; it < 14; it++) {
      const h0 = hAt(p.x, p.z); let best = null; let bh = h0;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2; const nx = p.x + Math.cos(a) * st; const nz = p.z + Math.sin(a) * st;
        if (Math.hypot(nx, nz) > maxR(p, hAt(nx, nz))) continue;
        const hh = hAt(nx, nz); if (hh < bh) { bh = hh; best = [nx, nz]; }
      }
      if (!best || h0 - bh < p.size * 0.22) break;
      p.x = best[0]; p.z = best[1];
    }
    keepInside(p, hAt(p.x, p.z));
    p.m.position.x = p.x; p.m.position.z = p.z;
  }
  // 그릇 벽 안쪽에만: 그 높이의 안쪽 반지름에서 조각 반 크기만큼 뺀 거리까지
  function maxR(p, y) { return Math.max(0.05, radiusAt(Math.min(y, TOP)) - p.size * 0.62); }
  function keepInside(p, y) {
    const d = Math.hypot(p.x, p.z); const m = maxR(p, y);
    if (d > m) { p.x *= m / d; p.z *= m / d; }
  }
  function settleHeight(p) {
    let base = BOTTOM; const rad = p.size * 0.45;
    for (let dx = -rad; dx <= rad; dx += rad) for (let dz = -rad; dz <= rad; dz += rad) base = Math.max(base, hmap[cell(p.x + dx, p.z + dz)]);
    return Math.min(TOP, base + p.size * 0.12);
  }
  function stamp(p) {
    // 이 조각이 차지한 칸들을 높여서 다음 조각이 위에 쌓이게
    const rad = p.size * 0.75;
    for (let dx = -rad; dx <= rad; dx += 2 / (N - 1)) for (let dz = -rad; dz <= rad; dz += 2 / (N - 1)) {
      if (dx * dx + dz * dz > rad * rad) continue;
      const c = cell(p.x + dx, p.z + dz); hmap[c] = Math.max(hmap[c], p.m.position.y + p.size * 0.1 * (1 - (dx * dx + dz * dz) / (rad * rad) * 0.6));
    }
  }

  function setFill(f) { fill = Math.max(0, Math.min(1, f)); }

  let raf = 0; let last = performance.now(); let disposed = false;
  function frame(now) {
    if (disposed) return;
    const dtAll = Math.min(0.3, (now - last) / 1000); last = now;
    const steps = Math.max(1, Math.ceil(dtAll / 0.02)); const dt = dtAll / steps;
    fillShown += (fill - fillShown) * Math.min(1, dtAll * 3);
    const sy = soupY(fillShown);
    soup.position.y = sy; const sr = radiusAt(sy); soup.scale.set(sr, 1, sr); warm.position.y = sy + 0.3;
    // 물결: 끓는 국물처럼 잔잔하게 일렁임
    const t = now / 1000;
    { const pa = soupFine.attributes.position; const heat = 0.35 + fillShown * 0.65;
      for (let i = 0; i < pa.count; i++) { const x = soupBase[i * 3]; const z = soupBase[i * 3 + 2]; const rr2 = x * x + z * z;
        pa.setY(i, (Math.sin(x * 9 + t * 2.1) * Math.cos(z * 8 - t * 1.7) * 0.006 + Math.sin((x + z) * 15 + t * 3.3) * 0.003) * heat * (1 - rr2 * 0.6)); }
      pa.needsUpdate = true; }
    // 기포
    for (const b of bubbles) {
      b.t += dtAll;
      if (b.t > b.life) { b.t = -Math.random() * 1.5; const a = Math.random() * 6.28; const rr = Math.sqrt(Math.random()) * sr * 0.85; b.x = Math.cos(a) * rr; b.z = Math.sin(a) * rr; b.r = 0.012 + Math.random() * 0.03; }
      if (b.t < 0 || fillShown < 0.05) { b.m.visible = false; continue; }
      const u = b.t / b.life; b.m.visible = true; const sz = b.r * Math.sin(Math.min(1, u * 1.2) * Math.PI / 2) * (u > 0.9 ? 0.2 : 1);
      b.m.scale.set(sz, sz * 0.8, sz); b.m.position.set(b.x, sy - 0.002, b.z);
    }
    // 튄 방울과 파문
    for (let i = splashes.length - 1; i >= 0; i--) { const d = splashes[i]; d.vy -= 9.8 * dtAll * 0.7; d.m.position.x += d.vx * dtAll; d.m.position.z += d.vz * dtAll; d.m.position.y += d.vy * dtAll;
      if (d.m.position.y < d.y0 && d.vy < 0) { scene.remove(d.m); splashes.splice(i, 1); } }
    for (let i = ripples.length - 1; i >= 0; i--) { const rp = ripples[i]; rp.t += dtAll; rp.m.scale.setScalar(0.02 + rp.t * 0.35); rp.m.material.opacity = Math.max(0, 0.5 - rp.t * 0.6); rp.m.position.y = sy + 0.004;
      if (rp.t > 0.9) { scene.remove(rp.m); ripples.splice(i, 1); } }
    // 카메라가 아주 천천히 흔들려 입체감이 살아납니다
    if (!opts.still) { camera.position.x = Math.sin(t * 0.25) * 0.35; camera.position.z = 2.75 + Math.cos(t * 0.25) * 0.08; camera.lookAt(0, -0.38, 0.05); }
    oil.children.forEach((d, i) => { d.position.x += Math.sin(t * 0.6 + i) * 0.0004; d.position.z += Math.cos(t * 0.5 + i * 1.3) * 0.0004; });
    for (const sp of steam) {
      const u = (t * 0.12 + sp.userData.ph) % 1;
      sp.position.set(sp.userData.x * (1 + u * 0.4) + Math.sin(t * 0.7 + sp.userData.ph * 9) * 0.12 * u, sy + 0.05 + u * 1.3, sp.userData.z);
      const sc = 0.45 + u * 1.1; sp.scale.set(sc, sc * 1.2, 1); sp.material.rotation = sp.userData.rot + t * 0.15;
      sp.material.opacity = Math.sin(u * Math.PI) ** 1.5 * 0.32 * (0.35 + fillShown);
    }
    for (let st = 0; st < steps; st++) for (const p of pieces) {
      if (p.settled) {
        // 국물 위에 뜬 조각은 살랑살랑
        if (p.m.position.y < sy + 0.02) p.m.position.y += (Math.max(p.restY, sy - p.size * 0.05) - p.m.position.y) * 0.05;
        continue;
      }
      p.t += dt; p.vy -= 9.8 * dt * 0.9;
      p.m.position.y += p.vy * dt;
      p.m.rotation.x += p.spin.x * dt; p.m.rotation.y += p.spin.y * dt; p.m.rotation.z += p.spin.z * dt;
      if (!p.slid && p.m.position.y < 0.4) { slide(p); p.slid = true; }
      if (!p.splashed && fillShown > 0.05 && p.m.position.y < sy) { p.splashed = true; splash(p.m.position.x, p.m.position.z, sy, p.size > 0.2 ? 1.2 : 0.6); p.vy *= 0.45; p.spin.multiplyScalar(0.4); }
      const floorY = settleHeight(p);
      if (p.m.position.y <= floorY) {
        p.m.position.y = floorY;
        if (Math.abs(p.vy) > 1.2) { p.vy = -p.vy * 0.25; p.spin.multiplyScalar(0.3); }
        else {
          p.settled = true; p.restY = floorY;
          p.m.rotation.copy(p.rest);
          stamp(p);
        }
      }
    }
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  const ro = new ResizeObserver(() => { renderer.setSize(W(), H()); camera.aspect = W() / H(); camera.updateProjectionMatrix(); });
  ro.observe(el);

  return {
    drop, setFill,
    get pieces() { return pieces.length; },
    clear() { for (const p of pieces) scene.remove(p.m); pieces.length = 0; hmap.fill(BOTTOM); },
    dispose() { disposed = true; cancelAnimationFrame(raf); ro.disconnect(); renderer.dispose(); el.removeChild(renderer.domElement); },
  };
}
