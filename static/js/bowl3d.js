/* 그릇 채우기 3D: 늦은 밤 포장마차 식탁 위 뚝배기. 손질된 재료가 떨어지면 국물이 튀고 물결이 퍼지며, 재료는 국물 위에 떠서 물결을 탑니다.
   모든 모델·질감은 코드로 만듭니다(사진·외부 그림 없음). three.js(WebGL) + 후처리(심도·빛번짐·비네팅·필름 입자).
   쓰는 법: const b = createBowl3D(el); b.drop('kimchi', 3); b.setFill(0~1); b.dispose();
   영상 캡처: createBowl3D(el, { manual: true }) 후 b.step(1/30) 을 프레임마다 부릅니다(같은 입력이면 늘 같은 화면). */
import * as THREE from '../vendor/three/three.module.min.js';
import { RoundedBoxGeometry } from '../vendor/three/RoundedBoxGeometry.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';
import { EffectComposer } from '../vendor/three/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/three/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/three/postprocessing/UnrealBloomPass.js';
import { BokehPass } from '../vendor/three/postprocessing/BokehPass.js';
import { ShaderPass } from '../vendor/three/postprocessing/ShaderPass.js';
import { OutputPass } from '../vendor/three/postprocessing/OutputPass.js';

/* ---------- 치수(입구 높이 = 0) ---------- */
let R_IN = 1.0;         // 입구 안쪽 반지름
let DEPTH = 0.66;       // 안쪽 깊이
let BOTTOM = -DEPTH;
let WALL = 0.1;         // 벽 두께
let VESSEL = 'pot';     // pot = 뚝배기, pan = 넓은 떡볶이 팬
// 안쪽 벽 반지름: 바닥은 좁고 입구로 갈수록 넓어지는 뚝배기 모양
const innerR = (y) => { const t = Math.min(1, Math.max(0, (y - BOTTOM) / DEPTH)); return VESSEL === 'pan' ? R_IN * (0.9 + 0.1 * t ** 0.6) : R_IN * (1 - 0.36 * (1 - t) ** 2.1); };
function setVessel(v) {
  VESSEL = v === 'pan' ? 'pan' : 'pot';
  if (VESSEL === 'pan') { R_IN = 1.25; DEPTH = 0.26; WALL = 0.045; } else { R_IN = 1.0; DEPTH = 0.66; WALL = 0.1; }
  BOTTOM = -DEPTH;
}

/* ---------- 결정적 난수 ---------- */
function rng(seed) { let s = (seed >>> 0) || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/* ---------- 질감 ---------- */
function noise2(seed) {
  const r = rng(seed); const G = 64; const v = new Float32Array(G * G).map(() => r());
  const at = (i, j) => v[((i % G) + G) % G + (((j % G) + G) % G) * G];
  const sm = (t) => t * t * (3 - 2 * t);
  return (x, y) => { const i = Math.floor(x); const j = Math.floor(y); const fx = sm(x - i); const fy = sm(y - j);
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy; };
}
function fbm(n, x, y, oct = 5) { let a = 0; let f = 1; let amp = 0.5; for (let o = 0; o < oct; o++) { a += n(x * f, y * f) * amp; f *= 2; amp *= 0.5; } return a; }
function paintPixels(w, h, seed, paint) {
  const n = noise2(seed); const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [R, G2, B, A = 255] = paint(n, x / w, y / h); const k = (y * w + x) * 4;
    img.data[k] = R; img.data[k + 1] = G2; img.data[k + 2] = B; img.data[k + 3] = A;
  }
  g.putImageData(img, 0, 0); return c;
}
function tex(c, srgb = true, wrap = true) {
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
function dots(g, w, h, n, colors, rmin, rmax, r) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[(r() * colors.length) | 0];
    g.save(); g.translate(r() * w, r() * h); g.rotate(r() * Math.PI);
    const s = rmin + r() * (rmax - rmin); g.beginPath(); g.ellipse(0, 0, s, s * (0.35 + r() * 0.4), 0, 0, Math.PI * 2); g.fill(); g.restore();
  }
}
const TEX = {};
function clayTex() {
  if (TEX.clay) return TEX.clay; const r = rng(31);
  // 유약 없는 바깥 흙: 붉은 갈색, 모래 알갱이, 불에 그을린 아래쪽
  const col = paintPixels(1024, 256, 7, (n, u, v) => { const a = fbm(n, u * 24, v * 6); const burn = smooth(0.55, 1, v) * 0.45;
    const k = (0.62 + a * 0.55) * (1 - burn); return [118 * k, 76 * k, 54 * k]; });
  const g = col.getContext('2d');
  for (let i = 0; i < 9000; i++) { const lt = r() < 0.45; g.fillStyle = lt ? `rgba(214,170,132,${0.12 + r() * 0.3})` : `rgba(28,16,10,${0.2 + r() * 0.4})`; g.fillRect(r() * 1024, r() * 256, 1 + r() * 1.6, 1 + r() * 1.6); }
  const bump = paintPixels(1024, 256, 9, (n, u, v) => { const b = 110 + fbm(n, u * 60, v * 15, 4) * 110; return [b, b, b]; });
  const bg = bump.getContext('2d'); for (let i = 0; i < 12000; i++) { const b = r() < 0.5 ? 30 : 230; bg.fillStyle = `rgb(${b},${b},${b})`; bg.fillRect(r() * 1024, r() * 256, 1 + r() * 2, 1 + r() * 2); }
  TEX.clay = { map: tex(col), bump: tex(bump, false) }; return TEX.clay;
}
function glazeTex() {
  if (TEX.glaze) return TEX.glaze;
  // 흑갈색 유약: 짙은 고동색 위에 유약이 고인 자리만 살짝 붉게, 가는 흐름 자국
  const c = paintPixels(1024, 256, 13, (n, u, v) => { const a = fbm(n, u * 14, v * 4); const drip = Math.max(0, Math.sin(u * 220 + fbm(n, u * 30, v * 2) * 9)) ** 8 * 0.25;
    const k = 0.55 + a * 0.7 + drip; return [44 * k + drip * 40, 27 * k, 19 * k]; });
  TEX.glaze = tex(c); return TEX.glaze;
}
function woodTex() {
  if (TEX.wood) return TEX.wood;
  // 짙은 호두나무 식탁: 길게 흐르는 결과 옹이 기운
  const c = paintPixels(1024, 1024, 23, (n, u, v) => {
    const warp = fbm(n, u * 3, v * 18, 4) * 7; const grain = Math.sin(u * 140 + warp) * 0.5 + 0.5; const fine = fbm(n, u * 60, v * 4, 3);
    const k = 0.5 + grain * 0.2 + fine * 0.35; return [104 * k, 64 * k, 38 * k];
  });
  TEX.wood = tex(c); return TEX.wood;
}
function backdropTex() {
  const w = 1024; const h = 640; const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  // 브랜드 잉크 갈색에서 아래로 더 어둡게, 뒤쪽에 포장마차 전구가 흐릿하게
  const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#2a1a0d'); grd.addColorStop(0.55, '#3a2412'); grd.addColorStop(1, '#170e07');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  const r = rng(404);
  const glow = (x, y, rad, col, a) => { const rg = g.createRadialGradient(x, y, 0, x, y, rad); rg.addColorStop(0, col.replace('A', a)); rg.addColorStop(1, col.replace('A', 0)); g.fillStyle = rg; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); };
  glow(w * 0.5, h * 0.95, w * 0.5, 'rgba(242,150,60,A)', 0.3);
  for (let i = 0; i < 26; i++) {
    const x = r() * w; const y = h * (0.68 + r() * 0.28); const rad = 8 + r() * 22;
    const warm = r() < 0.75; g.globalAlpha = 0.25 + r() * 0.45;
    g.fillStyle = warm ? `rgb(${240 + r() * 15},${150 + r() * 60},${60 + r() * 40})` : '#f5f0e8';
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 1; glow(x, y, rad * 2.6, warm ? 'rgba(255,170,80,A)' : 'rgba(245,240,232,A)', 0.18);
  }
  return tex(c, true, false);
}
function soupTex(base, thick) {
  // 국물: 가운데는 밝은 주홍, 가장자리로 갈수록 짙은 고추기름색. 고춧가루 알갱이와 기름 동그라미.
  const w = 1024; const r = rng(11); const b = new THREE.Color(base);
  const c = paintPixels(w, w, 17, (n, u, v) => {
    const d = Math.hypot(u - 0.5, v - 0.5) * 2; const a = fbm(n, u * 10, v * 10);
    const edge = smooth(0.55, 1.0, d); const k = thick ? 0.62 + a * 0.55 - edge * 0.2 : 0.95 + a * 0.35 - edge * 0.35;
    return [Math.min(255, b.r * 255 * k * 1.05), b.g * 255 * k * (0.9 + a * 0.3), b.b * 255 * k];
  });
  const g = c.getContext('2d');
  for (let i = 0; i < 40; i++) { const x = r() * w; const y = r() * w; const rg = g.createRadialGradient(x, y, 0, x, y, 30 + r() * 90); rg.addColorStop(0, r() < 0.5 ? 'rgba(90,14,3,.35)' : 'rgba(226,96,30,.28)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(0, 0, w, w); }
  // 기름: 노란 주황 동그라미(테두리가 밝은 고리)
  for (let i = 0; i < 70; i++) {
    const x = r() * w; const y = r() * w; const rad = 2 + r() ** 3 * 22;
    g.globalAlpha = 0.14 + r() * 0.16; g.fillStyle = '#e8701f'; g.beginPath(); g.ellipse(x, y, rad, rad * (0.8 + r() * 0.2), r() * 3, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 0.22; g.strokeStyle = '#ffb35c'; g.lineWidth = 1 + rad * 0.06; g.stroke();
  }
  g.globalAlpha = 1;
  dots(g, w, w, 1800, ['#6d1205', '#8a1a07', '#5a0e04', '#a3230b', '#4a0b03'], 0.8, 2.4, r);
  dots(g, w, w, 120, ['#e9c27a', '#f2d9a6'], 1, 2.2, r); // 깨·마늘 조각
  return tex(c, true, false);
}
function circleAlpha() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#fff'; g.beginPath(); g.arc(128, 128, 127, 0, Math.PI * 2); g.fill();
  return tex(c, false, false);
}
function flakeTex(seed, base) {
  // 재료 겉에 묻은 양념: 흰 바탕(곱하기)에 고춧가루 점
  const r = rng(seed); const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  dots(g, 256, 256, 520, ['#7a1206', '#9b1d08', '#5c0c03', '#b8290d'], 1.2, 3.4, r);
  dots(g, 256, 256, 40, ['#f2dfb0'], 0.8, 1.6, r);
  return tex(c);
}
function bandFlakeTex(seed) {
  // 떡 옆면에만 고춧가루(잘린 면 쪽 위아래 띠는 비움)
  const r = rng(seed); const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256); g.save(); g.beginPath(); g.rect(0, 256 * 0.19, 256, 256 * 0.62); g.clip();
  dots(g, 256, 256, 700, ['#7a1206', '#9b1d08', '#5c0c03', '#b8290d'], 0.8, 2.2, r); g.restore();
  return tex(c);
}
function contactShadowTex() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  const rg = g.createRadialGradient(128, 128, 40, 128, 128, 128); rg.addColorStop(0, 'rgba(0,0,0,.85)'); rg.addColorStop(0.55, 'rgba(0,0,0,.45)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 256, 256); return tex(c, false, false);
}
function steamTex() {
  return tex(paintPixels(256, 256, 77, (n, u, v) => {
    const dx = (u - 0.5) * 2; const dy = (v - 0.5) * 2; const d = Math.hypot(dx, dy * 0.8);
    const wisp = fbm(n, u * 5 + v * 2, v * 4, 5); const a = Math.max(0, 1 - d) ** 1.8 * smooth(0.25, 0.8, wisp);
    return [255, 248, 238, Math.min(255, a * 330)];
  }), true, false);
}

/* ---------- 재료 모델 ---------- */
function setColors(g, fn) {
  const p = g.attributes.position; const col = new Float32Array(p.count * 3); const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { fn(c, p.getX(i), p.getY(i), p.getZ(i), i); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
}
const C = (h) => new THREE.Color(h);
const MAT = {};
function mats() {
  if (MAT.ok) return MAT;
  MAT.kimchi = new THREE.MeshPhysicalMaterial({ vertexColors: true, map: flakeTex(51, '#ffffff'), roughness: 0.38, clearcoat: 0.9, clearcoatRoughness: 0.16, side: THREE.DoubleSide, envMapIntensity: 0.8 });
  MAT.pork = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, clearcoat: 0.55, clearcoatRoughness: 0.3, sheen: 0.3, sheenColor: C('#ffd9c0'), envMapIntensity: 0.6 });
  MAT.tofu = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.62, clearcoat: 0.3, clearcoatRoughness: 0.4, sheen: 0.6, sheenRoughness: 0.5, sheenColor: C('#fff6e2'), envMapIntensity: 0.5 });
  MAT.scallion = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15, envMapIntensity: 0.7 });
  MAT.onion = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.25, clearcoat: 0.9, clearcoatRoughness: 0.1, sheen: 0.5, sheenColor: C('#fff1d6'), envMapIntensity: 0.7 });
  MAT.tteok = new THREE.MeshPhysicalMaterial({ vertexColors: true, map: bandFlakeTex(61), roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 0.8 });
  MAT.egg = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.12, sheen: 0.4, sheenColor: C('#fff0e0'), envMapIntensity: 0.8 });
  MAT.generic = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.2, sheen: 0.3, sheenColor: C('#fff2dc'), envMapIntensity: 0.6 });
  MAT.ok = true; return MAT;
}

// 배추김치 한 조각: 한쪽은 도톰하고 오목한 흰 줄기, 반대쪽은 얇고 주름진 붉은 잎. 한 덩어리로 이어지고 색도 이어집니다.
function kimchiGeo(r) {
  const W = 0.2 + r() * 0.08; const L = 0.24 + r() * 0.08; const ph = r() * 6.28; const ph2 = r() * 6.28; const n = noise2((r() * 1e6) | 0);
  const g = new THREE.BoxGeometry(1, 1, 1, 26, 1, 18); const p = g.attributes.position; const leafAt = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i); const u = z + 0.5; // 0 = 줄기, 1 = 잎끝
    const leaf = smooth(0.42, 0.78, u); leafAt[i] = leaf;
    const th = lerp(0.05, 0.012, leaf);
    let X = x * W * (1 + Math.sin(u * 9 + ph2) * 0.07 * leaf + (n(x * 6, u * 6) - 0.5) * 0.12 * leaf);
    let Y = y * th;
    Y += -(x * x * 4) * W * lerp(0.42, 0.14, leaf);                     // 줄기는 U자로 오목하게
    Y += (Math.sin(x * 15 + ph) * 0.6 + Math.sin(x * 31 + ph2) * 0.4) * 0.022 * leaf * leaf; // 잎 가장자리 주름
    Y += Math.sin(u * 3.1 + ph) * 0.03 + (n(x * 4 + 9, u * 4) - 0.5) * 0.03 * leaf;
    const Z = (u - 0.5) * L + Math.sin(x * 11 + ph) * 0.012 * leaf;
    p.setXYZ(i, X, Y, Z);
  }
  g.computeVertexNormals();
  const rib = C('#f7e2b0'); const ribSauce = C('#e58a48'); const leafC = C('#9a1f0e'); const leafDeep = C('#6a1207'); const leafGreen = C('#9c8f34');
  return setColors(g, (c, x, y, z, i) => {
    const l = leafAt[i]; const k = n(x * 18, z * 18);
    c.copy(rib).lerp(ribSauce, 0.2 + k * 0.35).lerp(leafC, l).lerp(leafDeep, l * smooth(0.5, 0.9, k)).lerp(leafGreen, l * 0.35 * smooth(0.6, 0.85, n(x * 7 + 3, z * 7)));
  });
}
// 돼지고기(앞다리살 한 점): 익은 살코기 + 한쪽 가장자리 비계, 국물이 배어 붉은 기
function porkGeo(r) {
  const w = 0.17 + r() * 0.05; const t = 0.05 + r() * 0.02; const d = 0.11 + r() * 0.03; const s1 = r() * 6; const s2 = r() * 6;
  const g = new RoundedBoxGeometry(w, t, d, 4, 0.018); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i);
    const f = 1 + Math.sin(x * 29 + s1) * Math.cos(z * 25 + s2) * 0.08; p.setXYZ(i, x * f, y * (1 + Math.sin(x * 21 + z * 17 + s1) * 0.18) + Math.sin(x * 9 + s2) * 0.012, z * f); }
  g.computeVertexNormals();
  const n = noise2((r() * 1e6) | 0); const meat = C('#a77058'); const meatDk = C('#7c4a38'); const fat = C('#f1e2c8'); const sauce = C('#c24a2a');
  const fatEdge = d * (0.18 + r() * 0.12);
  return setColors(g, (c, x, y, z) => {
    const k = n(x * 22, z * 22); const isFat = smooth(d / 2 - fatEdge - 0.008, d / 2 - fatEdge + 0.006, z);
    c.copy(meat).lerp(meatDk, k * 0.6).lerp(fat, isFat * 0.92).lerp(sauce, smooth(0.0, t / 2, y) * 0.35 * (0.6 + k));
  });
}
function tofuGeo(r) {
  const s = 0.15 + r() * 0.025; const g = new RoundedBoxGeometry(s, s * (0.82 + r() * 0.1), s * (0.95 + r() * 0.1), 4, 0.026);
  const n = noise2((r() * 1e6) | 0); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i); const k = 1 + (n(x * 30 + 5, z * 30 + y * 20) - 0.5) * 0.06; p.setXYZ(i, x * k, y * k, z * k); }
  g.computeVertexNormals();
  const cream = C('#e8d8b4'); const stain = C('#d9773f');
  return setColors(g, (c, x, y, z) => { c.copy(cream).lerp(stain, smooth(0.0, -s * 0.45, y) * 0.55 + n(x * 40, z * 40) * 0.08); });
}
// 대파 어슷썰기: 속이 빈 짧은 관을 비스듬히 자른 모양
function scallionGeo(r) {
  const ro = 0.03 + r() * 0.008; const ri = ro * 0.72; const h = 0.026; const green = r() < 0.55;
  const prof = [[ri, -h], [ro, -h], [ro, h], [ri, h], [ri, -h]].map(([a, b]) => new THREE.Vector2(a, b));
  const g = new THREE.LatheGeometry(prof, 28); const slant = 0.9 + r() * 0.5; const p = g.attributes.position;
  const ys = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); const y = p.getY(i); ys[i] = y; p.setY(i, y + x * slant); }
  g.computeVertexNormals();
  const skin = C(green ? '#3f8f24' : '#d6e6a8'); const flesh = C(green ? '#a9d46a' : '#f4f7dc'); const inner = C(green ? '#cfe79a' : '#f8fae6');
  return setColors(g, (c, x, y, z, i) => { const rad = Math.hypot(x, z); const cap = Math.abs(Math.abs(ys[i]) - h) < 1e-4 && rad > ri + 1e-4 && rad < ro - 1e-4;
    c.copy(rad > (ri + ro) / 2 ? skin : inner); if (cap) c.copy(flesh); });
}
// 양파: 한 겹씩 떨어진 반달 모양 조각, 익어서 반투명한 노란빛
function onionGeo(r) {
  const R = 0.1 + r() * 0.04; const g = new THREE.TorusGeometry(R, 0.016, 10, 40, Math.PI * (0.55 + r() * 0.35));
  g.scale(1, 1, 1.9); g.rotateX(Math.PI / 2); g.computeVertexNormals();
  const a = C('#f3e2bf'); const b = C('#e8a46a');
  return setColors(g, (c, x, y) => c.copy(a).lerp(b, smooth(0, 0.03, y) * 0.4));
}

// 고추 송송: 둥근 고리, 안에 씨
function chiliGeo(r, o) {
  const ro = 0.026 + r() * 0.006; const h = 0.012;
  const g = new THREE.LatheGeometry([[ro * 0.8, -h], [ro, -h], [ro, h], [ro * 0.8, h], [ro * 0.8, -h]].map(([a, b]) => new THREE.Vector2(a, b)), 24);
  const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + p.getX(i) * 0.5); g.computeVertexNormals();
  const skin = C(o.color || (r() < 0.5 ? '#c41e10' : '#2f8a1c')); const cut = skin.clone().lerp(C('#fff0d0'), 0.45);
  return setColors(g, (c, x, y, z) => c.copy(Math.hypot(x, z) > ro * 0.95 ? skin : cut));
}
// 마늘 편: 납작한 크림색 조각
function garlicGeo(r) {
  const g = new THREE.SphereGeometry(0.045, 18, 12); g.scale(1, 0.32, 0.72 + r() * 0.2); g.computeVertexNormals();
  return setColors(g, (c, x, y) => c.set('#f3e6c4').lerp(C('#e2b06a'), smooth(0, 0.014, Math.abs(y)) * 0.3));
}
// 깍둑썬 채소·어묵·떡 같은 덩어리: 재료 색으로
function cubeGeo(r, o) {
  const s = 0.11 + r() * 0.03; const g = new RoundedBoxGeometry(s, s * (0.7 + r() * 0.3), s * (0.85 + r() * 0.3), 3, 0.018);
  const n = noise2((r() * 1e6) | 0); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i); const k = 1 + (n(x * 25 + 5, z * 25 + y * 17) - 0.5) * 0.1; p.setXYZ(i, x * k, y * k, z * k); }
  g.computeVertexNormals(); const a = C(o.color || '#e7c98f'); const b = a.clone().lerp(C('#c0532a'), 0.35);
  return setColors(g, (c, x, y, z) => c.copy(a).lerp(b, smooth(0, -s * 0.4, y) * 0.6 + n(x * 40, z * 40) * 0.12));
}
// 얇게 썬 고기(소고기·차돌): 얇고 구불구불한 갈색 조각, 가장자리 하얀 기름
function sliceGeo(r, o) {
  const W = (o.leaf ? 0.15 : 0.22) + r() * 0.05; const L = (o.leaf ? 0.11 : 0.16) + r() * 0.04; const ph = r() * 6.28;
  const g = new THREE.BoxGeometry(1, 1, 1, 16, 1, 12); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i);
    p.setXYZ(i, x * W * (1 + Math.sin(z * 9 + ph) * 0.08), y * 0.014 + Math.sin(x * 11 + ph) * 0.025 + Math.sin(z * 7 + ph) * 0.02, z * L); }
  g.computeVertexNormals(); const meat = C(o.color || '#7a4632'); const fat = C(o.leaf ? '#f4f2d8' : '#efe0c8'); const n = noise2((r() * 1e6) | 0);
  if (o.leaf) return setColors(g, (c, x, y, z) => c.copy(meat).lerp(fat, smooth(0.04, 0.0, Math.abs(z - (n(x * 3, 1) - 0.5) * 0.05)) * 0.8).lerp(C('#c8401c'), smooth(0.55, 0.8, n(x * 12 + 4, z * 12)) * 0.7));
  return setColors(g, (c, x, y, z) => c.copy(meat).lerp(fat, smooth(0.55, 0.75, n(x * 14, z * 14)) * 0.9));
}
// 콩나물·숙주·면: 구불구불한 가는 줄기
function strandGeo(r, o) {
  const pts = []; const len = 0.22 + r() * 0.1; const ph = r() * 6.28; const amp = o.wavy ? 0.025 : 0.012;
  for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector3((t - 0.5) * len, Math.sin(t * 9 + ph) * amp * 0.5, Math.sin(t * (o.wavy ? 14 : 4) + ph) * amp)); }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, o.thick || 0.009, 8, false);
  const a = C(o.color || '#f4ecc8'); const head = C('#e7d16a');
  return setColors(g, (c, x) => c.copy(a).lerp(head, o.head && x < -len * 0.42 ? 0.8 : 0));
}
// 버섯: 갓 + 기둥
function mushroomGeo(r, o) {
  const prof = [[0, 0.05], [0.04, 0.046], [0.055, 0.03], [0.05, 0.022], [0.018, 0.02], [0.016, -0.04], [0, -0.04]].map(([a, b]) => new THREE.Vector2(a * (1 + r() * 0.2), b));
  const g = new THREE.LatheGeometry(prof.reverse(), 24); g.computeVertexNormals(); const cap = C(o.color || '#8a6242'); const stem = C('#efe2c6');
  return setColors(g, (c, x, y) => c.copy(y > 0.024 ? cap : stem));
}

// 떡볶이 떡: 끝이 평평하게 잘린 가래떡 토막. 옆면은 걸쭉한 양념이 두껍게 묻어 윤기 나고, 잘린 면은 하얀 쌀떡 속살.
function tteokGeo(r) {
  const rad = 0.056 + r() * 0.006; const len = 0.21 + r() * 0.08; const bev = 0.011; const L2 = len / 2;
  const prof = [[0, -L2], [rad - bev, -L2], [rad - bev * 0.3, -L2 + bev * 0.3], [rad, -L2 + bev]];
  for (let i = 1; i < 12; i++) prof.push([rad, -L2 + bev + ((len - 2 * bev) * i) / 12]);
  prof.push([rad, L2 - bev], [rad - bev * 0.3, L2 - bev * 0.3], [rad - bev, L2], [0, L2]);
  const g = new THREE.LatheGeometry(prof.map(([a, b]) => new THREE.Vector2(a, b)), 36);
  const p = g.attributes.position; const n = noise2((r() * 1e6) | 0); const cap = new Uint8Array(p.count); const bend = (r() - 0.5) * 0.35;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i); const rr = Math.hypot(x, z);
    cap[i] = Math.abs(y) > L2 - bev * 0.6 && rr < rad - bev * 0.5 ? 1 : 0;
    if (!cap[i] && Math.abs(y) < L2 - bev) { const k = 1 + (n(Math.atan2(z, x) * 3 + 9, y * 30) - 0.5) * 0.09; p.setX(i, x * k); p.setZ(i, z * k); } // 양념 덩어리
    p.setX(i, p.getX(i) + y * y * bend);
  }
  g.rotateZ(Math.PI / 2); g.computeVertexNormals();
  const rice = C('#f2e8d6'); const riceEdge = C('#e8a27a'); const sauce = C('#c42c12'); const deep = C('#8c180a'); const thin = C('#df6a3e');
  return setColors(g, (c, x, y, z, i) => {
    if (cap[i]) { const rr = Math.hypot(y, z) / rad; c.copy(rice).lerp(riceEdge, smooth(0.6, 1, rr) * 0.8); return; }
    const k = n(x * 26 + 3, Math.atan2(z, y) * 4); c.copy(sauce).lerp(deep, smooth(0.55, 0.85, k) * 0.7).lerp(thin, smooth(0.3, 0.12, k) * 0.6);
  });
}
// 사각 어묵 조각: 얇고 살짝 휜 판, 노릇한 겉면에 양념
function fishcakeGeo(r) {
  const W = 0.24 + r() * 0.06; const L = 0.15 + r() * 0.05; const ph = r() * 6.28; const tri = r() < 0.4;
  const g = new THREE.BoxGeometry(1, 1, 1, 14, 1, 10); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { let x = p.getX(i); const y = p.getY(i); const z = p.getZ(i);
    if (tri) x *= 1 - (z + 0.5) * 0.8;
    p.setXYZ(i, x * W, y * 0.032 + Math.sin((x + 0.5) * 3.1) * 0.07 + Math.sin(z * 6 + ph) * 0.012, z * L); }
  g.computeVertexNormals(); const n = noise2((r() * 1e6) | 0); const gold = C('#cf8f48'); const brown = C('#9a5c24'); const sauce = C('#c0301a');
  return setColors(g, (c, x, y, z) => { const k = n(x * 30, z * 30); c.copy(gold).lerp(brown, smooth(0.5, 0.8, k) * 0.8).lerp(sauce, smooth(0.3, 0.6, n(x * 9 + 7, z * 9)) * 0.85); });
}
// 삶은 달걀: 양념에 물든 통달걀
function eggGeo(r) {
  const g = new THREE.SphereGeometry(0.075, 32, 20); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); const k = y > 0 ? 1.0 - y * 1.2 : 1; p.setXYZ(i, p.getX(i) * k, y * 1.32, p.getZ(i) * k); }
  g.rotateZ(Math.PI / 2 + (r() - 0.5) * 0.3); g.computeVertexNormals(); const n = noise2((r() * 1e6) | 0);
  return setColors(g, (c, x, y, z) => c.set('#f6ead6').lerp(C('#d2552c'), 0.5 + smooth(0.3, 0.8, n(x * 20, z * 20 + y * 20)) * 0.4));
}
// 고추장·된장 한 숟갈: 말랑한 덩어리, 국물에 닿으면 풀어집니다
function dollopGeo(r, o) {
  const g = new THREE.IcosahedronGeometry(0.06, 3); const p = g.attributes.position; const n = noise2((r() * 1e6) | 0);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); const y = p.getY(i); const z = p.getZ(i); const k = 0.85 + n(x * 30 + 2, y * 30 + z * 20) * 0.35; p.setXYZ(i, x * k, y * k * 0.8, z * k); }
  g.computeVertexNormals(); const a = C(o.color || '#a3200e');
  return setColors(g, (c, x, y, z) => c.copy(a).lerp(C('#5a0f05'), n(x * 50, z * 50) * 0.3));
}

const SPECS = {
  kimchi:   { size: 0.28, sub: -0.012, make: (r) => new THREE.Mesh(kimchiGeo(r), mats().kimchi), splash: 1.1 },
  pork:     { size: 0.2,  sub: 0.0, make: (r) => new THREE.Mesh(porkGeo(r), mats().pork), splash: 1.0 },
  tofu:     { size: 0.17, sub: 0.03, make: (r) => new THREE.Mesh(tofuGeo(r), mats().tofu), splash: 1.2 },
  scallion: { size: 0.08, sub: -0.012, make: (r) => new THREE.Mesh(scallionGeo(r), mats().scallion), splash: 0.25 },
  onion:    { size: 0.18, sub: -0.01, make: (r) => new THREE.Mesh(onionGeo(r), mats().onion), splash: 0.5 },
  chili:    { size: 0.07, sub: -0.01, make: (r, o) => new THREE.Mesh(chiliGeo(r, o), mats().scallion), splash: 0.2 },
  garlic:   { size: 0.08, sub: -0.008, make: (r) => new THREE.Mesh(garlicGeo(r), mats().generic), splash: 0.2 },
  cube:     { size: 0.14, sub: 0.02, make: (r, o) => new THREE.Mesh(cubeGeo(r, o), mats().generic), splash: 0.9 },
  slice:    { size: 0.2,  sub: -0.008, make: (r, o) => new THREE.Mesh(sliceGeo(r, o), mats().pork), splash: 0.7 },
  strand:   { size: 0.12, sub: -0.006, make: (r, o) => new THREE.Mesh(strandGeo(r, o), mats().generic), splash: 0.3 },
  mushroom: { size: 0.1,  sub: 0.0, make: (r, o) => new THREE.Mesh(mushroomGeo(r, o), mats().generic), splash: 0.4 },
  tteok:    { size: 0.2,  sub: 0.012, make: (r) => new THREE.Mesh(tteokGeo(r), mats().tteok), splash: 0.8 },
  fishcake: { size: 0.2,  sub: -0.01, make: (r) => new THREE.Mesh(fishcakeGeo(r), mats().generic), splash: 0.6 },
  egg:      { size: 0.2,  sub: 0.03, make: (r) => new THREE.Mesh(eggGeo(r), mats().egg), splash: 1.2 },
  dollop:   { size: 0.12, sub: 0.02, melt: true, make: (r, o) => new THREE.Mesh(dollopGeo(r, o), mats().generic), splash: 0.5 },
};

export function createBowl3D(el, opts = {}) {
  setVessel(opts.vessel);
  const PAN = VESSEL === 'pan';
  const R = rng(opts.seed || 7);
  const reduce = !opts.manual && window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const W = () => el.clientWidth || 600; const H = () => el.clientHeight || 400;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: !!opts.capture, powerPreference: 'high-performance' });
  renderer.setPixelRatio(opts.pixelRatio || Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W(), H());
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = VESSEL === 'pan' ? 0.85 : 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.appendChild(renderer.domElement); renderer.domElement.style.display = 'block';

  const scene = new THREE.Scene(); scene.background = new THREE.Color('#1f140a');
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(30, W() / H(), 0.1, 60);
  const target = PAN ? new THREE.Vector3(0, -0.14, 0) : new THREE.Vector3(0, -0.05, -0.1);

  /* 조명: 위 앞쪽 펜던트 등 하나(따뜻한 빛 웅덩이) + 뒤에서 김과 테두리를 비추는 역광 */
  const key = new THREE.SpotLight('#ffd7a3', PAN ? 3.4 : 5.2, 0, 0.5, 0.85, 0);
  key.position.set(-1.0, 4.6, 1.9); key.target.position.set(0, -0.4, 0);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0003; key.shadow.normalBias = 0.015; key.shadow.radius = 6;
  key.shadow.camera.near = 1; key.shadow.camera.far = 10;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight('#ffb36b', 1.9); rim.position.set(1.2, 1.6, -3.2); scene.add(rim);
  scene.add(new THREE.HemisphereLight('#ffe7c9', '#2a1608', 0.22));
  const glow = new THREE.PointLight('#ff7a32', 0.35, 1.2, 2); scene.add(glow); // 국물에서 올라오는 붉은 기운

  /* 뒤 배경: 흐릿한 포장마차 불빛 */
  const back = new THREE.Mesh(new THREE.PlaneGeometry(20, 12.5), new THREE.MeshBasicMaterial({ map: backdropTex(), toneMapped: false }));
  back.position.set(0, BOTTOM - 0.2 + 6.25, -4.2); scene.add(back);
  /* 식탁 */
  const wt = woodTex(); const tableTex = wt.clone(); tableTex.repeat.set(3, 3); tableTex.needsUpdate = true;
  const FLOOR = PAN ? BOTTOM - 0.06 : BOTTOM - 0.2;
  const table = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshPhysicalMaterial({ map: tableTex, color: '#7a5038', roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.35 }));
  table.rotation.x = -Math.PI / 2; table.position.y = FLOOR; table.receiveShadow = true; scene.add(table);

  const pot = new THREE.Group(); scene.add(pot);
  if (PAN) {
    /* 넓은 떡볶이 팬: 검은 무쇠, 납작한 테두리, 양옆 손잡이 */
    const iron = new THREE.MeshPhysicalMaterial({ color: '#34302c', metalness: 0.65, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3, envMapIntensity: 0.7, side: THREE.DoubleSide });
    const prof = [[0, FLOOR + 0.012], [R_IN * 0.86, FLOOR + 0.012], [R_IN * 0.95, FLOOR + 0.03], [R_IN + WALL, -0.02], [R_IN + WALL + 0.06, -0.004], [R_IN + WALL + 0.07, 0.008], [R_IN + WALL + 0.05, 0.016], [R_IN + 0.01, 0.01]];
    for (let i = 0; i <= 12; i++) { const y = -(i / 12) * DEPTH; prof.push([innerR(y), y]); }
    prof.push([R_IN * 0.5, BOTTOM - 0.001], [0, BOTTOM - 0.002]);
    const pan = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([a, b]) => new THREE.Vector2(a, b)), 180), iron); pan.castShadow = true; pan.receiveShadow = true; pot.add(pan);
    for (const sx of [-1, 1]) {
      const hd = new THREE.Mesh(new RoundedBoxGeometry(0.32, 0.035, 0.2, 3, 0.015), iron); hd.position.set(sx * (R_IN + WALL + 0.17), -0.006, 0); hd.castShadow = true; pot.add(hd);
    }
  } else {
  /* 뚝배기: 테두리부터 안쪽 전체와 바깥 윗부분은 흑갈색 유약, 아랫부분은 유약 없는 거친 흙 */
  const lipR = WALL / 2; const midR = R_IN + lipR;
  const outerR = (y) => { const t = clamp01((y - (BOTTOM - 0.1)) / (DEPTH + 0.1)); return innerR(Math.max(BOTTOM, y)) + WALL + Math.sin(t * Math.PI) * 0.06; };
  const glazeProf = [];
  for (let i = 0; i <= 8; i++) { const y = -0.2 + (i / 8) * 0.2 - 0.0001; glazeProf.push(new THREE.Vector2(outerR(y), y)); }
  for (let i = 1; i < 14; i++) { const a = (i / 14) * Math.PI; glazeProf.push(new THREE.Vector2(midR + Math.cos(a) * lipR * (1 + 0.15 * Math.sin(a)), Math.sin(a) * lipR * 0.7)); }
  for (let i = 0; i <= 24; i++) { const y = -(i / 24) * DEPTH; glazeProf.push(new THREE.Vector2(innerR(y) - 0.0 , y)); }
  glazeProf.push(new THREE.Vector2(innerR(BOTTOM) * 0.6, BOTTOM - 0.004), new THREE.Vector2(0, BOTTOM - 0.006));
  const glazeMat = new THREE.MeshPhysicalMaterial({ map: glazeTex(), color: '#b9a396', side: THREE.DoubleSide, roughness: 0.38, clearcoat: 0.45, clearcoatRoughness: 0.2, envMapIntensity: 0.2 });
  const glazeGeo = new THREE.LatheGeometry(glazeProf.reverse(), 160);
  const glazeMesh = new THREE.Mesh(glazeGeo, glazeMat); glazeMesh.castShadow = true; glazeMesh.receiveShadow = true; pot.add(glazeMesh);
  const clayProf = [new THREE.Vector2(0, FLOOR + 0.03), new THREE.Vector2(0.5, FLOOR + 0.03), new THREE.Vector2(0.62, FLOOR + 0.035), new THREE.Vector2(0.66, FLOOR + 0.06)];
  for (let i = 0; i <= 16; i++) { const y = lerp(FLOOR + 0.08, -0.2, i / 16); clayProf.push(new THREE.Vector2(outerR(y) * (i === 0 ? 0.94 : 1), y)); }
  const clay = clayTex();
  const clayMat = new THREE.MeshStandardMaterial({ map: clay.map, bumpMap: clay.bump, bumpScale: 2.4, roughness: 0.95, color: '#b08a74', side: THREE.DoubleSide });
  const clayMesh = new THREE.Mesh(new THREE.LatheGeometry(clayProf, 160), clayMat); clayMesh.castShadow = true; clayMesh.receiveShadow = true; pot.add(clayMesh);
  // 유약과 흙 사이 띠, 몸통의 가는 홈
  const bandMat = new THREE.MeshStandardMaterial({ color: '#2a1810', roughness: 0.7 });
  for (const [y, rr] of [[-0.2, 0.012], [-0.31, 0.006], [-0.36, 0.006]]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(outerR(y) + 0.002, rr, 8, 160), bandMat); ring.rotation.x = Math.PI / 2; ring.position.y = y; pot.add(ring); }
  // 양옆 귀(손잡이)
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.026, 16, 32, Math.PI), glazeMat);
    ear.position.set(sx * (outerR(-0.1) - 0.01), -0.09, 0); ear.rotation.set(Math.PI / 2, 0, sx > 0 ? -Math.PI / 2 : Math.PI / 2); ear.castShadow = true; pot.add(ear);
  }
  }
  // 바닥 접촉 그림자(식탁에 닿는 부분을 짙게)
  const cs = new THREE.Mesh(new THREE.PlaneGeometry(PAN ? 3.9 : 3.2, PAN ? 3.9 : 3.2), new THREE.MeshBasicMaterial({ map: contactShadowTex(), transparent: true, depthWrite: false, opacity: 0.85 }));
  cs.rotation.x = -Math.PI / 2; cs.position.y = FLOOR + 0.002; scene.add(cs);

  /* 국물: 촘촘한 격자 면을 원으로 잘라 씁니다. 매 프레임 물결 높이를 계산해 표면을 움직입니다. */
  const SEG = opts.soupSeg || 120;
  const soupGeo = new THREE.PlaneGeometry(2, 2, SEG, SEG); soupGeo.rotateX(-Math.PI / 2);
  const soupMat = new THREE.MeshPhysicalMaterial({ map: soupTex('#ffffff'), color: opts.soup || '#bf4a14', alphaMap: circleAlpha(), alphaTest: 0.5, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.04,
    envMapIntensity: 0.45, emissive: '#3a0a02', emissiveIntensity: 0.3 });
  if (PAN) {
    // 걸쭉한 떡볶이 양념: 고르지 않은 표면(울퉁불퉁한 결)에 빛이 부서져 윤기가 살아납니다
    const bump = paintPixels(512, 512, 91, (n, u, v) => { const b = 120 + (fbm(n, u * 14, v * 14, 4) - 0.5) * 220; return [b, b, b]; });
    Object.assign(soupMat, { envMapIntensity: 0.35, clearcoat: 1, clearcoatRoughness: 0.06, roughness: 0.38, emissiveIntensity: 0.05, bumpMap: tex(bump, false, false), bumpScale: 3 });
    soupMat.map = soupTex('#ffffff', true);
  }
  const soup = new THREE.Mesh(soupGeo, soupMat); soup.receiveShadow = true; scene.add(soup);
  if (opts.noSoup) soup.visible = false;
  const sPos = soupGeo.attributes.position; const sBase = sPos.array.slice();

  let T = 0;            // 장면 시간(느린 화면이면 느리게 흐름)
  let RT = 0;           // 실제 시간
  let heat = 0.6;
  let fill = 0.15; let fillShown = 0.15;
  const soupY = (f) => (PAN ? BOTTOM + 0.035 + 0.13 * f : BOTTOM + 0.2 + 0.4 * f);   // 가득 차면 입구 바로 아래(팬은 자작하게)
  const impacts = [];   // 재료·기포가 떨어진 자리에서 퍼지는 물결
  function waveH(x, z) {
    let h = (Math.sin(x * 7.3 + T * 1.9) * Math.cos(z * 6.1 - T * 1.5) * 0.0042 + Math.sin((x - z) * 13 + T * 2.7) * 0.0018 + Math.sin((x + z * 0.5) * 21 - T * 3.4) * 0.0009) * heat;
    for (let i = 0; i < impacts.length; i++) {
      const im = impacts[i]; const a = T - im.t; if (a < 0) continue;
      const dx = x - im.x; const dz = z - im.z; const d = Math.sqrt(dx * dx + dz * dz);
      const front = a * im.v; const q = d - front; const env = Math.exp(-a * im.decay) * im.p;
      h += env * im.amp * Math.cos(q * im.k) * Math.exp(-q * q * im.w) / (1 + d * 3);
      h -= im.p * im.amp * 1.6 * Math.exp(-d * d * im.crater) * Math.exp(-a * 7) * Math.min(1, a * 40);
    }
    return h;
  }
  function addImpact(x, z, p, small) {
    impacts.push(small ? { x, z, t: T, p, amp: 0.006, k: 70, w: 900, v: 0.35, decay: 4, crater: 2500 } : { x, z, t: T, p, amp: 0.03, k: 30, w: 60, v: 0.6, decay: 1.6, crater: 90 });
  }

  /* 기포 */
  const bubMat = new THREE.MeshPhysicalMaterial({ color: '#d9532a', roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.4, transparent: true, opacity: 0.92 });
  const bubGeo = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  const bubbles = [];
  for (let i = 0; i < 26; i++) { const m = new THREE.Mesh(bubGeo, bubMat); m.visible = false; scene.add(m); bubbles.push({ m, t: -R() * 2, life: 0.5 + R() * 0.7, x: 0, z: 0, r: 0 }); }
  /* 튀는 국물 */
  const dropGeo = new THREE.SphereGeometry(1, 14, 10);
  const dropMat = new THREE.MeshPhysicalMaterial({ color: '#c8361a', roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.6, emissive: '#5a1004', emissiveIntensity: 0.4 });
  const drops = [];
  const up = new THREE.Vector3(0, 1, 0); const tmpV = new THREE.Vector3();
  function spawnDrop(x, y, z, vx, vy, vz, s) {
    const m = new THREE.Mesh(dropGeo, dropMat); m.position.set(x, y, z); m.scale.setScalar(s); m.castShadow = false; scene.add(m);
    drops.push({ m, vx, vy, vz, s, y0: y });
  }
  function splash(x, z, y, power) {
    if (reduce) { addImpact(x, z, power * 0.5); return; }
    addImpact(x, z, power);
    // 왕관처럼 둘러 튀는 방울
    const n = Math.round(10 * power + 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + R() * 0.4; const sp = (0.35 + R() * 0.45) * (0.6 + power * 0.4); const s = 0.01 + R() * 0.014 * power;
      spawnDrop(x + Math.cos(a) * 0.04, y + 0.01, z + Math.sin(a) * 0.04, Math.cos(a) * sp, 1.0 + R() * 1.1 * power, Math.sin(a) * sp, s);
    }
    // 가운데서 솟구치는 기둥 방울(조금 늦게)
    if (power > 0.7) pending.push({ at: T + 0.16, fn: () => { spawnDrop(x, y, z, 0, 1.7 + power * 0.5, 0, 0.02 + 0.006 * power); spawnDrop(x, y, z, (R() - 0.5) * 0.1, 1.2 + power * 0.4, (R() - 0.5) * 0.1, 0.013); } });
    kick = Math.min(1, kick + power * 0.7);
  }
  const pending = [];

  /* 김 */
  const sTex = steamTex(); const steam = [];
  for (let i = 0; i < 22; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: sTex, transparent: true, depthWrite: false, opacity: 0, color: '#fff3e3' }));
    sp.userData = { ph: i / 22, x: (R() - 0.5) * 1.1, z: (R() - 0.5) * 0.8, rot: R() * 6, sw: 0.5 + R() * 0.8 }; scene.add(sp); steam.push(sp);
  }

  /* 쌓임: 높이 격자 */
  const N = 28; const hmap = new Float32Array(N * N).fill(BOTTOM);
  const cell = (x, z) => { const i = Math.round(((x + 1) / 2) * (N - 1)); const j = Math.round(((z + 1) / 2) * (N - 1)); return Math.max(0, Math.min(N - 1, i)) + Math.max(0, Math.min(N - 1, j)) * N; };
  const hAt = (x, z) => hmap[cell(x, z)];
  const maxR = (p, y) => Math.max(0.05, innerR(Math.min(y, -0.02)) - p.size * 0.6);
  function keepInside(p, y) { const d = Math.hypot(p.x, p.z); const m = maxR(p, y); if (d > m) { p.x *= m / d; p.z *= m / d; } }
  function slide(p) {
    const st = (2 / (N - 1)) * 1.5;
    for (let it = 0; it < 14; it++) {
      const h0 = hAt(p.x, p.z); let best = null; let bh = h0;
      for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; const nx = p.x + Math.cos(a) * st; const nz = p.z + Math.sin(a) * st;
        if (Math.hypot(nx, nz) > maxR(p, hAt(nx, nz))) continue; const hh = hAt(nx, nz); if (hh < bh) { bh = hh; best = [nx, nz]; } }
      if (!best || h0 - bh < p.size * 0.22) break; p.x = best[0]; p.z = best[1];
    }
    keepInside(p, hAt(p.x, p.z));
  }
  function stackHeight(p) {
    let base = BOTTOM; const rad = p.size * 0.45;
    for (let dx = -rad; dx <= rad; dx += rad) for (let dz = -rad; dz <= rad; dz += rad) base = Math.max(base, hmap[cell(p.x + dx, p.z + dz)]);
    return Math.min(PAN ? 0.12 : -0.03, base + p.size * 0.12);
  }
  function stamp(p, y) {
    const rad = p.size * 0.75; const st = 2 / (N - 1);
    for (let dx = -rad; dx <= rad; dx += st) for (let dz = -rad; dz <= rad; dz += st) {
      if (dx * dx + dz * dz > rad * rad) continue; const c = cell(p.x + dx, p.z + dz); hmap[c] = Math.max(hmap[c], y + p.size * 0.1);
    }
  }

  const pieces = []; let count = 0; let lastHero = -9; let kick = 0;
  const queue = []; // 한 집게를 놓으면 조각이 조금씩 시차를 두고 떨어집니다
  // 화면 좌표(0~1)를 국물 위 자리로
  const ray = new THREE.Raycaster(); const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); const hit = new THREE.Vector3();
  function spotAt(sx, sy) {
    plane.constant = -soupY(fillShown); ray.setFromCamera(new THREE.Vector2(sx * 2 - 1, -(sy * 2 - 1)), camera);
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    const d = Math.hypot(hit.x, hit.z); const m = innerR(soupY(fillShown)) * 0.8; const k = d > m ? m / d : 1; return { x: hit.x * k, z: hit.z * k };
  }
  const small = (kind) => kind === 'scallion' || kind === 'chili' || kind === 'garlic' || kind === 'strand';
  function drop(kind, n = 1, o = {}) {
    if (o && o.x !== undefined && o.z !== undefined && !o.at) o = { at: null, from: o }; // 예전 호출(from)
    const spec = SPECS[kind] || SPECS.cube; if (!SPECS[kind]) kind = 'cube';
    // 한 번에 집은 재료는 한 자리 근처로(누른 자리가 있으면 그곳)
    let c = o.at ? spotAt(o.at[0], o.at[1]) : null;
    if (!c) { const a0 = R() * Math.PI * 2; const r0 = 0.12 + Math.sqrt(R()) * 0.55; c = { x: Math.cos(a0) * r0, z: Math.sin(a0) * r0 }; }
    for (let k = 0; k < n; k++) {
      // 많이 넣을 때는 몇 개씩 그릇 여기저기에 나눠 떨어집니다
      if (k > 0 && k % (PAN ? 2 : 4) === 0 && !o.at) { const a0 = R() * Math.PI * 2; const r0 = 0.12 + Math.sqrt(R()) * 0.6 * (PAN ? 1.2 : 1); c = { x: Math.cos(a0) * r0, z: Math.sin(a0) * r0 }; }
      queue.push({ kind, o, at: T + (o.delay || 0) + k * (small(kind) ? 0.05 : 0.11), cx: c.x, cz: c.z, spread: small(kind) ? 0.4 : 0.22, hero: k === 0 && !o.quiet });
    }
  }
  // 양념 가루: 고운 알갱이가 흩날리며 떨어져 국물에 녹습니다
  const dustGeo = new THREE.SphereGeometry(1, 6, 4); const dustMats = new Map();
  function sprinkle(color = '#a3230b', n = 40, o = {}) {
    if (reduce) return;
    let c = o.at ? spotAt(o.at[0], o.at[1]) : null; if (!c) c = { x: (R() - 0.5) * 0.6, z: (R() - 0.5) * 0.5 };
    if (!dustMats.has(color)) dustMats.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(dustGeo, dustMats.get(color)); const s = 0.004 + R() * 0.005; m.scale.setScalar(s);
      m.position.set(c.x + (R() - 0.5) * 0.08, 1.2 + R() * 0.25, c.z + (R() - 0.5) * 0.08); scene.add(m);
      drops.push({ m, vx: (R() - 0.5) * 0.35, vy: -0.4 - R() * 0.6, vz: (R() - 0.5) * 0.35, s, y0: 0, dust: true });
    }
  }
  // 액체(육수·간장 등): 가는 줄기로 부어집니다
  const liquidMats = new Map();
  function pour(color = '#d9c39a', secs = 0.8, o = {}) {
    if (reduce) return;
    let c = o.at ? spotAt(o.at[0], o.at[1]) : null; if (!c) c = { x: (R() - 0.5) * 0.4, z: (R() - 0.5) * 0.3 };
    if (!liquidMats.has(color)) liquidMats.set(color, new THREE.MeshPhysicalMaterial({ color, roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.85, envMapIntensity: 1.3 }));
    const n = Math.round(secs * 40);
    for (let i = 0; i < n; i++) pending.push({ at: T + i / 40, fn: () => { const m = new THREE.Mesh(dropGeo, liquidMats.get(color)); const s = 0.016 + R() * 0.006; m.scale.setScalar(s);
      m.position.set(c.x + (R() - 0.5) * 0.01, 1.3, c.z + (R() - 0.5) * 0.01); scene.add(m); drops.push({ m, vx: 0, vy: -1.6, vz: 0, s, y0: 0, stream: true }); } });
  }
  // 재료 빼기: 해당 재료 조각이 국물 아래로 가라앉아 사라집니다
  function remove(tag, k = Infinity) {
    let left = k;
    for (let i = pieces.length - 1; i >= 0 && left > 0; i--) if (pieces[i].tag === tag && pieces[i].state !== 'gone') { pieces[i].state = 'gone'; pieces[i].vy = 0; left--; }
    for (let i = queue.length - 1; i >= 0 && left > 0; i--) if (queue[i].o.tag === tag) { queue.splice(i, 1); left--; }
  }
  function release(q) {
    const spec = SPECS[q.kind]; const r = rng(++count * 9973 + q.kind.length * 131);
    const S = opts.pieceScale || 1.35; const m = spec.make(r, q.o || {}); m.scale.setScalar(S); m.castShadow = true; m.receiveShadow = true;
    const a = r() * Math.PI * 2; const rr = Math.sqrt(r()) * q.spread;
    const p = { m, kind: q.kind, size: spec.size * S, sub: spec.sub * S, splashP: spec.splash, x: q.cx + Math.cos(a) * rr, z: q.cz + Math.sin(a) * rr,
      vy: -0.6, spin: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(7), phase: r() * 6.28, state: 'fall', hero: q.hero, tag: q.o && q.o.tag, S, melts: !!spec.melt };
    keepInside(p, 0);
    m.position.set(p.x, 1.55 + r() * 0.25, p.z);
    m.rotation.set(r() * 6.28, r() * 6.28, r() * 6.28);
    p.rest = new THREE.Quaternion().setFromEuler(new THREE.Euler((r() - 0.5) * 0.7, r() * 6.28, (r() - 0.5) * 0.7));
    scene.add(m); pieces.push(p);
    if (reduce) { slide(p); p.stack = stackHeight(p); p.state = 'float'; m.quaternion.copy(p.rest); stamp(p, Math.max(p.stack, soupY(fill) - p.sub)); }
  }

  /* 후처리: 심도(국물에 초점) → 빛번짐 → 색·톤 → 비네팅·필름 입자 */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bokeh = opts.noDof ? null : new BokehPass(scene, camera, { focus: 4, aperture: PAN ? 0.0012 : 0.0035, maxblur: PAN ? 0.004 : 0.007 });
  if (bokeh) {
    const r0 = bokeh.render.bind(bokeh);
    bokeh.render = (...a) => { for (const s of steam) s.visible = false; r0(...a); for (const s of steam) s.visible = true; };
    composer.addPass(bokeh);
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(W(), H()), 0.32, 0.55, 0.82); composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, time: { value: 0 }, res: { value: new THREE.Vector2(W(), H()) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float time; uniform vec2 res; varying vec2 vUv;
      void main(){ vec4 c = texture2D(tDiffuse, vUv);
        vec2 d = (vUv - 0.5) * vec2(res.x / res.y, 1.0); float v = smoothstep(0.95, 0.28, length(d));
        c.rgb *= mix(0.55, 1.0, v);
        float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
        c.rgb = mix(c.rgb, c.rgb * vec3(1.05, 0.99, 0.9), smoothstep(0.6, 0.0, l) * 0.6);
        float n = fract(sin(dot(floor(vUv * res) + fract(time) * 97.0, vec2(12.9898, 78.233))) * 43758.5453);
        c.rgb += (n - 0.5) * 0.03;
        gl_FragColor = c; }`,
  });
  composer.addPass(grade);

  function fit() {
    const w = W(); const h = H(); renderer.setSize(w, h); composer.setSize(w, h); camera.aspect = w / h;
    grade.uniforms.res.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
    const v = THREE.MathUtils.degToRad(camera.fov); const hf = 2 * Math.atan(Math.tan(v / 2) * camera.aspect);
    baseDist = PAN ? Math.max(1.72 / Math.tan(hf / 2), 1.3 / Math.tan(v / 2)) : Math.max(1.42 / Math.tan(hf / 2), 1.2 / Math.tan(v / 2));
    camera.updateProjectionMatrix();
  }
  let baseDist = 5; fit();

  function update(dtReal) {
    RT += dtReal;
    // 느린 화면: 처음 떨어지는 조각이 국물에 닿기 직전 잠깐 시간이 느려집니다
    let slow = 1;
    if (!reduce) for (const p of pieces) if (p.hero && p.state === 'fall' && p.m.position.y < soupY(fillShown) + 0.42 && RT - lastHero > 1.2) { p.slowUntil = RT + 0.55; lastHero = RT; }
    for (const p of pieces) if (p.slowUntil && RT < p.slowUntil) slow = 0.3;
    timeScale += (slow - timeScale) * Math.min(1, dtReal * (slow < 1 ? 14 : 5));
    const dt = dtReal * timeScale; T += dt;

    fillShown += (fill - fillShown) * Math.min(1, dt * 2.5);
    heat = (0.55 + fillShown * 0.6) * (PAN ? 0.45 : 1);
    const sy = soupY(fillShown); const sr = innerR(sy) + 0.012;
    soup.position.y = sy; soup.scale.set(sr, 1, sr); glow.position.set(0, sy + 0.35, 0);
    for (let i = impacts.length - 1; i >= 0; i--) if (T - impacts[i].t > 3) impacts.splice(i, 1);
    for (let i = pending.length - 1; i >= 0; i--) if (T >= pending[i].at) { pending[i].fn(); pending.splice(i, 1); }
    for (let i = queue.length - 1; i >= 0; i--) if (T >= queue[i].at) { release(queue[i]); queue.splice(i, 1); }

    // 국물 표면
    const arr = sPos.array;
    for (let i = 0; i < sPos.count; i++) { const lx = sBase[i * 3]; const lz = sBase[i * 3 + 2]; if (lx * lx + lz * lz > 1.05) continue; arr[i * 3 + 1] = waveH(lx * sr, lz * sr); }
    sPos.needsUpdate = true; soupGeo.computeVertexNormals();

    // 기포: 가운데 쪽에서 더 자주 끓어오릅니다
    const nB = Math.round(bubbles.length * clamp01(0.35 + fillShown * 0.8));
    bubbles.forEach((b, i) => {
      b.t += dt;
      if (b.t > b.life) {
        if (!reduce && b.r > 0.02) { for (let k = 0; k < 3; k++) { const a = R() * 6.28; spawnDrop(b.x, sy + 0.005, b.z, Math.cos(a) * 0.15, 0.5 + R() * 0.5, Math.sin(a) * 0.15, 0.004 + R() * 0.004); } }
        if (b.r > 0) addImpact(b.x, b.z, 0.6, true);
        b.t = -R() * 1.2; const a = R() * 6.28; const rr = R() ** 1.4 * sr * 0.8; b.x = Math.cos(a) * rr; b.z = Math.sin(a) * rr; b.r = 0.01 + R() ** 2 * 0.04; b.life = 0.4 + R() * 0.8;
      }
      if (i >= nB || b.t < 0 || fillShown < 0.05) { b.m.visible = false; return; }
      const u = b.t / b.life; b.m.visible = true; const s = b.r * Math.sin(Math.min(1, u * 1.3) * Math.PI / 2);
      b.m.scale.set(s, s * 0.75, s); b.m.position.set(b.x, sy + waveH(b.x, b.z) - s * 0.15, b.z);
    });

    // 튄 방울: 속도 방향으로 길쭉하게
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i]; d.vy -= 9.8 * dt * 0.8;
      d.m.position.x += d.vx * dt; d.m.position.y += d.vy * dt; d.m.position.z += d.vz * dt;
      tmpV.set(d.vx, d.vy, d.vz); const sp = tmpV.length(); d.m.quaternion.setFromUnitVectors(up, tmpV.normalize());
      if (!d.dust) d.m.scale.set(d.s, d.s * (1 + sp * (d.stream ? 1.6 : 0.45)), d.s); else { d.vx *= 0.98; d.vz *= 0.98; }
      if (d.vy < 0 && d.m.position.y < sy) { scene.remove(d.m); drops.splice(i, 1); if (d.stream) { if (R() < 0.35) addImpact(d.m.position.x, d.m.position.z, 0.5, true); if (R() < 0.2) spawnDrop(d.m.position.x, sy, d.m.position.z, (R() - 0.5) * 0.4, 0.5 + R() * 0.4, (R() - 0.5) * 0.4, 0.006); } else if (d.dust) { if (R() < 0.1) addImpact(d.m.position.x, d.m.position.z, 0.2, true); } else if (d.s > 0.012) addImpact(d.m.position.x, d.m.position.z, 0.5, true); }
    }

    // 재료
    const sub = Math.max(1, Math.ceil(dt / 0.012)); const h = dt / sub;
    for (const p of pieces) {
      const m = p.m;
      if (p.state === 'gone') { m.position.y -= dt * 0.35; m.rotation.x += dt; if (m.position.y < sy - 0.3) { scene.remove(m); p.dead = true; } continue; }
      if (p.state === 'fall') {
        for (let s = 0; s < sub; s++) {
          p.vy -= 9.8 * h * 0.9; m.position.y += p.vy * h;
          m.rotation.x += p.spin.x * h; m.rotation.y += p.spin.y * h; m.rotation.z += p.spin.z * h;
          if (!p.slid && m.position.y < 0.35) { slide(p); p.slid = true; p.stack = stackHeight(p); }
          m.position.x += (p.x - m.position.x) * Math.min(1, h * 8); m.position.z += (p.z - m.position.z) * Math.min(1, h * 8);
          const surf = sy + waveH(p.x, p.z);
          if (fillShown > 0.05 && m.position.y < surf) { splash(p.x, p.z, surf, p.splashP); p.state = 'sink'; p.vy *= 0.35; break; }
          if (p.stack !== undefined && m.position.y < p.stack) { m.position.y = p.stack; p.state = 'sink'; p.vy = 0; break; }
        }
      } else {
        // 물에 들어간 뒤: 살짝 가라앉았다 떠올라 제자리를 찾고, 물결을 따라 흔들립니다
        const restY = Math.max(p.stack ?? BOTTOM, sy + waveH(p.x, p.z) - p.sub);
        for (let s = 0; s < sub; s++) {
          p.vy += (restY - m.position.y) * 70 * h; p.vy *= 1 - Math.min(1, 6 * h); m.position.y += p.vy * h;
          if (m.position.y < (p.stack ?? BOTTOM)) { m.position.y = p.stack ?? BOTTOM; p.vy = 0; }
        }
        m.position.x += (p.x - m.position.x) * Math.min(1, dt * 8); m.position.z += (p.z - m.position.z) * Math.min(1, dt * 8);
        m.quaternion.slerp(p.rest, Math.min(1, dt * (p.state === 'sink' ? 5 : 2)));
        if (p.state === 'sink' && Math.abs(p.vy) < 0.05 && Math.abs(m.position.y - restY) < 0.01) { p.state = 'float'; if (p.melts) p.melt = T; else stamp(p, restY); }
        if (p.melt !== undefined) { const k = 1 - (T - p.melt) / 1.6; m.scale.set(p.S * Math.max(0, k) * (1 + (1 - k) * 0.6), p.S * Math.max(0, k) * 0.7, p.S * Math.max(0, k) * (1 + (1 - k) * 0.6)); if (R() < 0.08) addImpact(p.x, p.z, 0.3, true); if (k <= 0) { scene.remove(m); p.dead = true; } }
        if (p.state === 'float' && !reduce) { m.rotation.z += Math.sin(T * 1.4 + p.phase) * 0.0006; }
      }
    }

    for (let i = pieces.length - 1; i >= 0; i--) if (pieces[i].dead) { pieces.splice(i, 1); hmap.fill(BOTTOM); for (const q of pieces) if (q.state === 'float') stamp(q, q.m.position.y); }
    // 김
    steam.forEach((sp) => {
      const d = sp.userData; const u = (T * 0.11 + d.ph) % 1;
      sp.position.set(d.x * (1 + u * 0.5) + Math.sin(T * 0.6 + d.ph * 9) * 0.18 * u, sy + 0.06 + u * 1.5, d.z * (1 - u * 0.3));
      const sc = (0.35 + u * 1.25) * d.sw; sp.scale.set(sc, sc * 1.35, 1); sp.material.rotation = d.rot + T * 0.12;
      sp.material.opacity = Math.sin(u * Math.PI) ** 1.6 * 0.13 * (0.4 + fillShown) * (reduce ? 0.6 : 1) * (PAN ? 0.3 : 1);
    });

    // 카메라: 아주 천천히 돌고, 재료가 떨어지면 살짝 다가갑니다
    kick *= Math.exp(-dtReal * 3.2);
    const orbit = reduce ? 0.25 : 0.25 + Math.sin(RT * 0.16) * 0.16; const elev = THREE.MathUtils.degToRad((PAN ? 40 : 30) + (reduce ? 0 : Math.sin(RT * 0.11) * 2));
    const dist = baseDist * (opts.zoom || 1) * (1 - kick * 0.035);
    camera.position.set(Math.sin(orbit) * Math.cos(elev) * dist, target.y + Math.sin(elev) * dist, Math.cos(orbit) * Math.cos(elev) * dist);
    if (!reduce && kick > 0.01) camera.position.y += Math.sin(RT * 70) * 0.006 * kick;
    camera.lookAt(target);
    if (bokeh) bokeh.uniforms.focus.value = camera.position.distanceTo(new THREE.Vector3(0, sy, 0.15));
    grade.uniforms.time.value = RT;
  }
  let timeScale = 1;
  function render() { composer.render(); }

  let raf = 0; let last = 0; let disposed = false;
  function frame(now) {
    if (disposed) return;
    if (!el.isConnected) { api.dispose(); return; }
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60; last = now;
    update(dt); render(); raf = requestAnimationFrame(frame);
  }
  if (!opts.manual) raf = requestAnimationFrame(frame);
  const ro = new ResizeObserver(() => fit()); ro.observe(el);

  const api = {
    drop, sprinkle, pour, remove,
    setSoup(c) { soupMat.color.set(c); },
    setFill(f) { fill = clamp01(f); if (reduce) fillShown = fill; },
    step(dt = 1 / 30) { update(dt); render(); },
    render,
    get pieces() { return pieces.length; },
    clear() { for (const p of pieces) scene.remove(p.m); pieces.length = 0; queue.length = 0; hmap.fill(BOTTOM); },
    dispose() { if (disposed) return; disposed = true; cancelAnimationFrame(raf); ro.disconnect(); composer.dispose?.(); renderer.dispose(); renderer.domElement.remove(); },
  };
  return api;
}
