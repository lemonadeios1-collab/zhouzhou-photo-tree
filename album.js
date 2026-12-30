'use strict';

const scene = document.querySelector('#scene');
const stage = document.querySelector('#stage');
const ctx = stage.getContext('2d', { alpha: true });
const viewer = document.querySelector('#viewer');
const full = document.querySelector('#full');
const count = document.querySelector('#count');
const bgm = document.querySelector('#bgm');
const headerEl = document.querySelector('header');
const footerEl = document.querySelector('footer');
const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;
const limit = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
const photoVersion = '5ac4fb9b9c';

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const coarseQuery = matchMedia('(pointer: coarse)');
let isTouch = coarseQuery.matches;

// Resolution presets: hd (高清, default 2x Retina) / ultra (超清, up to 3x) / smooth (流畅, 1.25x)
const qualityModes = [
  { key: 'hd',     label: '高清', dprCap: 2,    smooth: 'high',   flares: true,  skipBackMini: true,  skipFrontMini: false, mobileSnow: 115, desktopSnow: 190, mobileGlitter: 16, desktopGlitter: 20, wireHalo: true,  heartCount: 220, ribbonCount: 270, galaxyCount: 230 },
  { key: 'ultra',  label: '超清', dprCap: 3,    smooth: 'high',   flares: true,  skipBackMini: false, skipFrontMini: false, mobileSnow: 155, desktopSnow: 240, mobileGlitter: 20, desktopGlitter: 20, wireHalo: true,  heartCount: 280, ribbonCount: 400, galaxyCount: 340 },
  { key: 'smooth', label: '流畅', dprCap: 1.25, smooth: 'medium', flares: false, skipBackMini: true,  skipFrontMini: true,  mobileSnow: 65,  desktopSnow: 110, mobileGlitter: 10, desktopGlitter: 14, wireHalo: false, heartCount: 140, ribbonCount: 150, galaxyCount: 130 }
];
const qualityStorageKey = 'photo-tree-quality';
let qualityIndex = 0;
let manualQuality = false;
try {
  const saved = localStorage.getItem(qualityStorageKey);
  const found = qualityModes.findIndex(m => m.key === saved);
  if (found >= 0) {
    qualityIndex = found;
    manualQuality = true;
  }
} catch (_) {}
let qualityMode = qualityModes[qualityIndex];
const qualityButton = document.querySelector('#quality');
const qualityLabel = document.querySelector('#quality-label');
function updateQualityButton() {
  if (!qualityButton || !qualityLabel) return;
  qualityLabel.textContent = qualityMode.label;
  const eff = Math.min(devicePixelRatio || 1, qualityMode.dprCap).toFixed(2).replace(/\.?0+$/, '');
  qualityButton.title = '当前分辨率：' + qualityMode.label + ' (' + eff + 'x)，点击切换 高清 / 超清 / 流畅';
  qualityButton.setAttribute('aria-label', '切换画质分辨率，当前：' + qualityMode.label);
}
if (qualityButton) {
  qualityButton.onclick = () => {
    qualityIndex = (qualityIndex + 1) % qualityModes.length;
    qualityMode = qualityModes[qualityIndex];
    manualQuality = true;
    try { localStorage.setItem(qualityStorageKey, qualityMode.key); } catch (_) {}
    applyCanvasScale();
    updateQualityButton();
    if (!rafId) paint(performance.now());
  };
}
updateQualityButton();
let snowEnabled = !reduceMotion.matches;
let lightsEnabled = true;

const snowButton = document.querySelector('#snow-toggle');
snowButton.setAttribute('aria-pressed', String(snowEnabled));
snowButton.onclick = () => {
  snowEnabled = !snowEnabled;
  snowButton.setAttribute('aria-pressed', String(snowEnabled));
};
document.querySelector('#lights-toggle').onclick = e => {
  lightsEnabled = !lightsEnabled;
  e.currentTarget.setAttribute('aria-pressed', String(lightsEnabled));
};

let yaw = 0.22, pitch = 0.12, zoom = 1;
let yawVelocity = 0;
let width = 0, height = 0, ratio = 1, unit = 1, centerY = 0;
let selected = 0, activePhoto = 0, hoveredPhoto = -1;
let drag = null;
let autoRotate = !reduceMotion.matches;
let lastTap = { index: -1, time: 0 };

const rotateButton = document.querySelector('#rotate');
function updateRotateButton() {
  rotateButton.textContent = autoRotate ? '暂停旋转' : '自动旋转';
  rotateButton.setAttribute('aria-pressed', String(autoRotate));
}
updateRotateButton();
rotateButton.onclick = () => {
  autoRotate = !autoRotate;
  if (!autoRotate) yawVelocity = 0;
  updateRotateButton();
};

// Seven rings, matching the ornament counts of the installation.
const rings = [15, 13, 11, 9, 7, 5, 4];
function cone(radius, y, angle) {
  return { x: radius * Math.sin(angle), y, z: radius * Math.cos(angle) };
}

const photos = [];
rings.forEach((n, level) => {
  const r = 3.17 - level * 0.432;
  const y = -2.67 + level * 0.86;
  for (let k = 0; k < n; k++) {
    const i = photos.length;
    const angle = TAU * k / n + (level % 2) * Math.PI / n;
    const photo = {
      i,
      p: cone(r, y, angle),
      angle,
      size: 0.99 - level * 0.038,
      bounceAt: -10000,
      col: i % 8,
      row: Math.floor(i / 8),
      // Pre-allocated per-frame screen-space fields (zero GC allocations)
      sx: 0, sy: 0, sz: 0, ss: 0,
      tx: 0, ty: 0, cos: 1, sin: 0,
      halfW: 0, halfH: 0, drawW: 0,
      stretchX: 1, stretchY: 1, opacity: 1,
      sortItem: null
    };
    photo.sortItem = { isPhoto: true, ref: photo, z: 0 };
    photos.push(photo);
  }
});

// Each scallop hangs just under one photo. Using 4 steps per scallop preserves
// all bulb positions (strong, mini, pearl, mini) while halving wire geometry.
const strings = rings.map((n, level) => {
  const radius = 3.17 - level * 0.432;
  const y = -2.67 + level * 0.86;
  const size = 0.99 - level * 0.038;
  const offset = level % 2 ? 0 : -Math.PI / n;
  const points = [];
  for (let j = 0; j <= n * 4; j++) {
    const span = j / 4;
    const dip = Math.sin(Math.PI * span);
    const angle = offset + TAU * span / n;
    const p = cone(radius + 0.075, y - size * (0.325 + (level === 0 ? 0.245 : 0.19) * dip), angle);
    const mod = j % 4;
    const isEndpoint = j === n * 4;
    const kind = isEndpoint ? -1 : mod === 0 ? 0 : mod === 2 ? 2 : 1; // 0=strong, 2=pearl, 1=mini
    const node = {
      p,
      level,
      kind,
      frac: mod / 4,
      phase: (Math.floor(span) + 3 * level) % 4,
      color: (Math.floor(span) + level * 2) % 4,
      size,
      sx: 0, sy: 0, sz: 0, ss: 0,
      diameter: 0, alpha: 0, intensity: 0,
      sortItem: null
    };
    if (kind >= 0) node.sortItem = { isPhoto: false, ref: node, z: 0 };
    points.push(node);
  }
  return points;
});

// Palette colors and dual halo motion adapted from chong1113/mochi-tree (MIT).
const palettes = [
  {name:'祖母绿香槟', skyTop:'#040712',skyMid:'#0a1824',accent:'#ffdf7d',secondary:'#2ce09b',star:'#fff6c4',emissive:'#ffcf78',jewels:['#ffb654','#ffe49a','#83ebc7','#ffcf80']},
  {name:'棱镜极光',skyTop:'#05061a',skyMid:'#121538',accent:'#6ee2ff',secondary:'#a366ff',star:'#f0f9ff',emissive:'#818cf8',jewels:['#38bdf8','#c084fc','#ff6ea8','#2dd4bf']},
  {name:'绯红鎏金',skyTop:'#10050b',skyMid:'#230c18',accent:'#fbd271',secondary:'#e63956',star:'#fff3cc',emissive:'#f5b841',jewels:['#fbd271','#ff5c77','#f49368','#fff3df']},
  {name:'樱花粉钻',skyTop:'#0f091a',skyMid:'#211532',accent:'#ffa8cb',secondary:'#b598ff',star:'#fff5fa',emissive:'#f9a8d4',jewels:['#f472b6','#c084fc','#fde68a','#ffffff']},
  {name:'北欧冰川',skyTop:'#030c1a',skyMid:'#0b213b',accent:'#5eead4',secondary:'#5ec8ff',star:'#f0f9ff',emissive:'#5eead4',jewels:['#38bdf8','#2dd4bf','#e0f2fe','#fde68a']},
  {name:'京都落日',skyTop:'#100906',skyMid:'#24150e',accent:'#ffe57f',secondary:'#e65c35',star:'#fff7d6',emissive:'#f59e0b',jewels:['#fb923c','#facc15','#4ade80','#fff5e0']}
];

const glowSpriteSize = 96;
const haloSpriteSize = 128;

function makeGlowSprite(color, size) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = size;
  const c = sprite.getContext('2d');
  const half = size / 2;
  const glow = c.createRadialGradient(half, half, 0, half, half, half);
  glow.addColorStop(0, '#ffffff');
  glow.addColorStop(0.07, '#fffdf0');
  glow.addColorStop(0.18, color + 'ee');
  glow.addColorStop(0.42, color + '65');
  glow.addColorStop(1, color + '00');
  c.fillStyle = glow;
  c.fillRect(0, 0, size, size);
  return sprite;
}

function makeLamp(color, size) {
  const lamp = document.createElement('canvas');
  lamp.width = lamp.height = size;
  const c = lamp.getContext('2d');
  const half = size / 2;
  const g = c.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0, '#fffefa');
  g.addColorStop(0.09, '#fffdeb');
  g.addColorStop(0.17, color);
  g.addColorStop(0.19, '#fffae1');
  g.addColorStop(0.21, color + 'c8');
  g.addColorStop(0.36, color + '72');
  g.addColorStop(0.65, color + '20');
  g.addColorStop(1, color + '00');
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  return lamp;
}

const whiteGlowSprite = makeGlowSprite('#fff8e7', glowSpriteSize);

// Pre-baked pink particle sprites & 3D particle heart / spiral / base galaxy
// adapted from kevinlvmercuria-bot/Christmas-tree for single-canvas 60 FPS mobile rendering.
function makePinkDot(coreColor, midColor, outerColor, size) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = size;
  const c = sprite.getContext('2d');
  const half = size / 2;
  const g = c.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0, coreColor);
  g.addColorStop(0.24, midColor);
  g.addColorStop(0.55, outerColor);
  g.addColorStop(1, 'rgba(255,120,180,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  return sprite;
}

function makePinkGlint(size) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = size;
  const c = sprite.getContext('2d');
  const half = size / 2;
  const g = c.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0, 'rgba(255,250,253,1)');
  g.addColorStop(0.22, 'rgba(255,190,224,0.85)');
  g.addColorStop(0.52, 'rgba(244,120,178,0.28)');
  g.addColorStop(1, 'rgba(244,120,178,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  c.fillStyle = 'rgba(255,248,252,0.92)';
  c.beginPath();
  c.moveTo(half, 1); c.lineTo(half + 1.8, half - 1.8);
  c.lineTo(size - 1, half); c.lineTo(half + 1.8, half + 1.8);
  c.lineTo(half, size - 1); c.lineTo(half - 1.8, half + 1.8);
  c.lineTo(1, half); c.lineTo(half - 1.8, half - 1.8);
  c.closePath();
  c.fill();
  return sprite;
}

const pinkDotSprites = [
  makePinkDot('rgba(255,235,244,1)', 'rgba(255,66,138,0.96)', 'rgba(225,24,102,0.38)', 28),
  makePinkDot('rgba(255,246,251,1)', 'rgba(255,134,196,0.94)', 'rgba(244,104,178,0.36)', 28),
  makePinkDot('rgba(255,254,255,1)', 'rgba(255,196,228,0.92)', 'rgba(249,156,208,0.32)', 28)
];
const pinkGlintSprite = makePinkGlint(36);
const heartAuraSprite = makePinkDot('rgba(255,242,248,0.96)', 'rgba(255,138,198,0.58)', 'rgba(244,86,162,0.20)', 128);

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smoothstep = (e0, e1, x) => {
  const t = limit((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Implicit 3D heart surface + crisp parametric contour rim (matched to crystal core bounds)
const heartScaleX = 0.56, heartScaleY = 0.50, heartScaleZ = 0.44;
function heartSurface(x, y, z) {
  const level = x * x + y * y + 2.25 * z * z - 1;
  return level * level * level - (x * x + 0.1125 * z * z) * y * y * y;
}

const heartRng = createRng(20261230);
const heartParticles = Array.from({ length: 280 }, (_, i) => {
  // First 110 particles trace the crisp classic heart contour rim in 3D so the twin lobes,
  // top cleft, and pointed bottom tip read unmistakably from every angle.
  if (i < 110) {
    const t = (i / 110) * TAU + (heartRng() - 0.5) * 0.03;
    const st = Math.sin(t);
    const hx = 16 * st * st * st / 16.2;
    const hy = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 15.2 + 0.06;
    const thickness = (heartRng() * 2 - 1) * 0.24;
    const nlen = Math.hypot(hx, hy, thickness) || 1;
    return {
      x: hx * heartScaleX,
      y: hy * heartScaleY,
      z: thickness * heartScaleZ,
      nx: hx / nlen, ny: hy / nlen, nz: thickness / nlen,
      shell: 1.0,
      rimPin: true,
      glint: i % 10 === 0,
      size: 0.082 + heartRng() * 0.068,
      phase: heartRng() * TAU
    };
  }
  const angle = heartRng() * TAU;
  const up = heartRng() * 2 - 1;
  const ring = Math.sqrt(Math.max(0, 1 - up * up));
  const rayX = Math.cos(angle) * ring;
  const rayZ = Math.sin(angle) * ring;
  let low = 0, high = 1.65;
  for (let step = 0; step < 13; step++) {
    const mid = (low + high) * 0.5;
    if (heartSurface(rayX * mid, up * mid, rayZ * mid) > 0) high = mid;
    else low = mid;
  }
  const x = rayX * low, y = up * low, z = rayZ * low;
  const levelSq = (x * x + y * y + 2.25 * z * z - 1) ** 2;
  let nx = (6 * x * levelSq - 2 * x * y * y * y) / heartScaleX;
  let ny = (6 * y * levelSq - 3 * y * y * (x * x + 0.1125 * z * z)) / heartScaleY;
  let nz = (13.5 * z * levelSq - 0.225 * z * y * y * y) / heartScaleZ;
  const nlen = Math.hypot(nx, ny, nz) || 1;
  nx /= nlen; ny /= nlen; nz /= nlen;
  const shell = i % 4 < 3;
  const spread = shell ? 0.86 + heartRng() * 0.10 : Math.cbrt(heartRng()) * 0.84;
  const sx = x * spread, sy = y * spread * 0.86, sz = z * spread;
  const notch = 0.085 * Math.exp(-18 * sx * sx) * smoothstep(0.38, 1.0, sy);
  return {
    x: sx * heartScaleX,
    y: (sy - notch) * heartScaleY,
    z: sz * heartScaleZ,
    nx, ny, nz,
    shell: shell ? 0.96 : 0.62,
    rimPin: false,
    glint: i % 14 === 0,
    size: 0.068 + Math.pow(heartRng(), 1.5) * (shell ? 0.085 : 0.068),
    phase: heartRng() * TAU
  };
});

// Pink helical stardust ribbon & outward drifting spray particles around the tree
const ribbonRng = createRng(5201314);
const pinkRibbonParticles = Array.from({ length: 400 }, (_, i) => {
  const spray = i >= 245;
  const along = Math.pow(ribbonRng(), spray ? 0.98 : 1.08);
  const cross = Math.sqrt(ribbonRng());
  const az = ribbonRng() * TAU;
  return {
    spray,
    along,
    radialOff: Math.cos(az) * cross * (spray ? 0.72 : 0.34),
    vertOff: Math.sin(az) * cross * (spray ? 0.30 : 0.22),
    tangOff: (ribbonRng() * 2 - 1) * (spray ? 0.42 : 0.20),
    bright: 0.32 + 0.68 * ribbonRng(),
    phase: ribbonRng() * TAU,
    flightSeed: ribbonRng(),
    glint: i % 11 === 0,
    size: (spray ? 0.085 : 0.105) + Math.pow(ribbonRng(), 1.4) * 0.145,
    // Pre-allocated projected fields
    sx: 0, sy: 0, sz: 0, ss: 0, alpha: 0, drawSize: 0, colorIdx: 0
  };
});

// Swirling 3-arm pink galaxy vortex at the base of the tree (cleanly below all photos)
const galaxyRng = createRng(88481314);
const pinkGalaxyParticles = Array.from({ length: 340 }, (_, i) => {
  const spiral = i % 6 < 4;
  const arm = i % 3;
  const dist = 0.65 + Math.pow(galaxyRng(), 1.05) * 4.45;
  const jitter = (galaxyRng() * 2 - 1) * (0.30 + dist * 0.075);
  const baseAngle = spiral ? arm * TAU / 3 + dist * 1.18 + jitter : galaxyRng() * TAU;
  return {
    dist,
    baseAngle,
    yBase: -3.56 + (galaxyRng() * 2 - 1) * 0.16,
    spiral,
    glint: i % 15 === 0,
    size: 0.095 + Math.pow(galaxyRng(), 1.5) * 0.155,
    phase: galaxyRng() * TAU
  };
});

let heartPulseAt = -10000;
let heartScreenR = 36;
const paletteCache = new Array(palettes.length);
let paletteIndex = 0;
let palette = palettes[0];
let lampSprites, starHaloSprite;

const paletteDock = document.querySelector('#palette-dock');
let paletteTimer = null;
const paletteButtons = palettes.map((colors, i) => {
  const button = document.createElement('button');
  button.className = 'palette-swatch';
  button.title = button.ariaLabel = colors.name;
  button.style.background = 'linear-gradient(140deg,' + colors.accent + ',' + colors.secondary + ' 60%,' + colors.skyMid + ')';
  button.onclick = () => {
    clearInterval(paletteTimer);
    paletteTimer = null;
    autoPaletteButton.setAttribute('aria-pressed', 'false');
    applyPalette(i);
  };
  paletteDock.append(button);
  return button;
});

const autoPaletteButton = document.createElement('button');
autoPaletteButton.id = 'palette-auto';
autoPaletteButton.className = 'palette-swatch';
autoPaletteButton.textContent = '✦';
autoPaletteButton.title = autoPaletteButton.ariaLabel = '自动切换配色';
autoPaletteButton.setAttribute('aria-pressed', 'false');
autoPaletteButton.onclick = () => {
  if (paletteTimer) {
    clearInterval(paletteTimer);
    paletteTimer = null;
  } else {
    applyPalette((paletteIndex + 1) % palettes.length);
    paletteTimer = setInterval(() => {
      if (!document.hidden) applyPalette((paletteIndex + 1) % palettes.length);
    }, 10000);
  }
  autoPaletteButton.setAttribute('aria-pressed', String(!!paletteTimer));
};
paletteDock.append(autoPaletteButton);

function applyPalette(index) {
  paletteIndex = index;
  palette = palettes[index];
  scene.style.setProperty('--sky-top', palette.skyTop);
  scene.style.setProperty('--sky-mid', palette.skyMid);
  scene.style.setProperty('--aurora-a', palette.accent + '30');
  scene.style.setProperty('--aurora-b', palette.secondary + '32');
  document.documentElement.style.setProperty('--accent', palette.accent);
  paletteButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  let cached = paletteCache[index];
  if (!cached) {
    cached = {
      lampSprites: palette.jewels.map(color => makeLamp(color, glowSpriteSize)),
      starHaloSprite: makeGlowSprite(palette.emissive, haloSpriteSize)
    };
    paletteCache[index] = cached;
  }
  lampSprites = cached.lampSprites;
  starHaloSprite = cached.starHaloSprite;
}
applyPalette(0);

// Pre-bake Polaroid frame + shadow + top hanger once into an offscreen card atlas
// at crisp Retina resolution (1776x1968, safely under the 2048px mobile GPU cap).
const cardMetrics = { cardW: 192, cardH: 204, padL: 14, padR: 16, padT: 24, padB: 18 };
cardMetrics.cellW = cardMetrics.cardW + cardMetrics.padL + cardMetrics.padR;
cardMetrics.cellH = cardMetrics.cardH + cardMetrics.padT + cardMetrics.padB;
cardMetrics.anchorX = cardMetrics.padL + cardMetrics.cardW / 2;
cardMetrics.anchorY = cardMetrics.padT + cardMetrics.cardH / 2;
cardMetrics.edge = Math.max(2, Math.round(cardMetrics.cardW * 0.042));
cardMetrics.imgX = cardMetrics.padL + cardMetrics.edge;
cardMetrics.imgY = cardMetrics.padT + cardMetrics.edge;
cardMetrics.imgW = cardMetrics.cardW - cardMetrics.edge * 2;
cardMetrics.imgH = cardMetrics.cardH - cardMetrics.edge * 3;

function traceRoundedRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

function createFrameStamp() {
  const { cardW, cardH, padL, padT, cellW, cellH, imgX, imgY, imgW, imgH } = cardMetrics;
  const stamp = document.createElement('canvas');
  stamp.width = cellW;
  stamp.height = cellH;
  const c = stamp.getContext('2d');
  // Gold hanger clip above top edge
  const clipW = Math.max(2, cardW * 0.032);
  const clipH = cardH * 0.125;
  c.fillStyle = '#dfc38b';
  c.fillRect(padL + cardW * 0.49 - clipW * 0.15, padT - clipH * 0.96, clipW, clipH);
  // Polaroid card with soft shadow (shadowBlur only runs once at startup!)
  c.save();
  c.shadowColor = 'rgba(4, 18, 13, 0.54)';
  c.shadowBlur = Math.max(4, cardW * 0.068);
  c.shadowOffsetX = Math.max(1, cardW * 0.015);
  c.shadowOffsetY = Math.max(2, cardW * 0.028);
  c.fillStyle = '#f8eed9';
  traceRoundedRect(c, padL, padT, cardW, cardH, Math.max(2, cardW * 0.032));
  c.fill();
  c.restore();
  // Soft placeholder photo fill before atlas arrives
  c.fillStyle = '#1b312b';
  c.fillRect(imgX, imgY, imgW, imgH);
  return stamp;
}

const placeholderCard = createFrameStamp();
let cardAtlas = null;

function bakeCardAtlas(img) {
  const { cellW, cellH, imgX, imgY, imgW, imgH } = cardMetrics;
  const atlas = document.createElement('canvas');
  atlas.width = cellW * 8;
  atlas.height = cellH * 8;
  const c = atlas.getContext('2d');
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  const tileW = img.naturalWidth / 8;
  const tileH = img.naturalHeight / 8;
  const bleed = 0.6;
  for (let i = 0; i < photos.length; i++) {
    const col = i % 8;
    const row = Math.floor(i / 8);
    const ox = col * cellW;
    const oy = row * cellH;
    c.drawImage(placeholderCard, ox, oy);
    c.drawImage(
      img,
      col * tileW + bleed, row * tileH + bleed, tileW - bleed * 2, tileH - bleed * 2,
      ox + imgX, oy + imgY, imgW, imgH
    );
  }
  cardAtlas = atlas;
}

function loadPhotoAtlas() {
  const candidates = [
    'thumbs-atlas.webp?v=hd2',
    'thumbs-atlas.jpg?v=' + photoVersion
  ];
  let idx = 0;
  const tryNext = () => {
    if (idx >= candidates.length) return;
    const img = new Image();
    img.decoding = 'async';
    const onReady = () => {
      if (img.naturalWidth > 0) {
        bakeCardAtlas(img);
        onAtlasReady();
      } else {
        idx++;
        tryNext();
      }
    };
    img.onload = () => {
      if (img.decode) img.decode().then(onReady, onReady);
      else onReady();
    };
    img.onerror = () => {
      idx++;
      tryNext();
    };
    img.src = candidates[idx];
  };
  tryNext();
}

// Pre-baked 5-pointed ice-crystal snowflake strip (12 rotation frames across 72 deg
// 5-fold symmetry) for crisp tumbling crystals at zero per-frame path/rotate cost.
const snowFrameCount = 12;
const snowFrameSize = 64;
const snowAtlas = document.createElement('canvas');
snowAtlas.width = snowFrameSize * snowFrameCount;
snowAtlas.height = snowFrameSize;
(function bakeIceCrystalSnow() {
  const c = snowAtlas.getContext('2d');
  const half = snowFrameSize * 0.5;
  const R = 24;
  const stepAngle = (TAU / 5) / snowFrameCount;
  for (let f = 0; f < snowFrameCount; f++) {
    const ox = f * snowFrameSize + half;
    const oy = half;
    const baseRot = f * stepAngle - Math.PI * 0.5;

    // Soft glacial aura behind crystal
    const aura = c.createRadialGradient(ox, oy, 0, ox, oy, half);
    aura.addColorStop(0, 'rgba(255, 255, 255, 0.58)');
    aura.addColorStop(0.28, 'rgba(214, 240, 255, 0.28)');
    aura.addColorStop(0.62, 'rgba(186, 228, 255, 0.08)');
    aura.addColorStop(1, 'rgba(186, 228, 255, 0)');
    c.fillStyle = aura;
    c.fillRect(f * snowFrameSize, 0, snowFrameSize, snowFrameSize);

    // Draw crystal arms twice: soft glacier-blue outer rim, then crisp white core
    const passes = [
      { stroke: 'rgba(176, 228, 255, 0.62)', mainW: 3.1, branchW: 2.2, ringW: 1.8 },
      { stroke: 'rgba(255, 255, 255, 0.96)', mainW: 1.55, branchW: 1.15, ringW: 1.0 }
    ];
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (let p = 0; p < passes.length; p++) {
      const pass = passes[p];
      c.strokeStyle = pass.stroke;

      // Inner pentagonal crystal ring
      c.lineWidth = pass.ringW;
      c.beginPath();
      for (let k = 0; k < 5; k++) {
        const a = baseRot + k * (TAU / 5);
        const rx = ox + Math.cos(a) * R * 0.28;
        const ry = oy + Math.sin(a) * R * 0.28;
        if (k === 0) c.moveTo(rx, ry);
        else c.lineTo(rx, ry);
      }
      c.closePath();
      c.stroke();

      // Five main arms + twin dendritic V-branches per arm
      for (let k = 0; k < 5; k++) {
        const a = baseRot + k * (TAU / 5);
        const ca = Math.cos(a), sa = Math.sin(a);
        c.lineWidth = pass.mainW;
        c.beginPath();
        c.moveTo(ox, oy);
        c.lineTo(ox + ca * R, oy + sa * R);
        c.stroke();

        // Lower V-branch pair (at 48% radius) & upper V-branch pair (at 74% radius)
        c.lineWidth = pass.branchW;
        const b1x = ox + ca * R * 0.48, b1y = oy + sa * R * 0.48;
        const b2x = ox + ca * R * 0.74, b2y = oy + sa * R * 0.74;
        c.beginPath();
        for (const side of [-1, 1]) {
          const a1 = a + side * 0.74;
          c.moveTo(b1x, b1y);
          c.lineTo(b1x + Math.cos(a1) * R * 0.30, b1y + Math.sin(a1) * R * 0.30);
          const a2 = a + side * 0.70;
          c.moveTo(b2x, b2y);
          c.lineTo(b2x + Math.cos(a2) * R * 0.21, b2y + Math.sin(a2) * R * 0.21);
        }
        c.stroke();
      }
    }

    // Bright icy core gem
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(ox, oy, 2.2, 0, TAU);
    c.fill();
  }
})();

const snowflakes = Array.from({ length: 240 }, (_, i) => ({
  x: (i * 0.618034 + 0.13) % 1,
  y: (i * 0.754878 + 0.28) % 1,
  depth: 0.18 + (i % 8) / 9,
  phase: i * 2.41,
  spin: ((i % 2 ? 1 : -1) * (0.14 + (i % 5) * 0.055))
}));

function drawSnow(time) {
  const seconds = time * 0.001;
  const mobile = width <= 570 || isTouch;
  const total = mobile ? qualityMode.mobileSnow : qualityMode.desktopSnow;
  const spanX = width + 52;
  const spanY = height + 52;
  const reduced = reduceMotion.matches;
  for (let i = 0; i < total; i++) {
    const flake = snowflakes[i];
    const drift = seconds * (4 + flake.depth * 8) + Math.sin(seconds * 0.45 + flake.phase) * 16;
    let x = (flake.x * width + drift) % spanX;
    if (x < 0) x += spanX;
    x -= 26;
    const y = ((flake.y * height + seconds * (14 + flake.depth * 32)) % spanY) - 26;
    const size = 8 + flake.depth * 15;
    const half = size * 0.5;
    const normSpin = reduced ? (flake.phase % 1) : (((seconds * flake.spin + flake.phase) % 1) + 1) % 1;
    const frameIdx = Math.floor(normSpin * snowFrameCount) % snowFrameCount;
    ctx.globalAlpha = 0.38 + flake.depth * 0.48;
    ctx.drawImage(
      snowAtlas,
      frameIdx * snowFrameSize, 0, snowFrameSize, snowFrameSize,
      x - half, y - half, size, size
    );
  }
  ctx.globalAlpha = 1;
}

// Static stardust encoded once into a CSS SVG background (zero per-frame blits).
const dustDots = Array.from({ length: 96 }, (_, i) => ({
  x: (i * 0.618034 + 0.12) % 1,
  y: (i * 0.754878 + 0.31) % 1,
  r: 0.48 + (i % 4) * 0.32
}));

function updateDustBackground(w, h) {
  const countDots = w <= 570 ? 64 : dustDots.length;
  let circles = '';
  for (let i = 0; i < countDots; i++) {
    const d = dustDots[i];
    const cx = (d.x * w).toFixed(1);
    const cy = (d.y * h).toFixed(1);
    const op = (0.16 + d.r * 0.2).toFixed(2);
    circles += '<circle cx="' + cx + '" cy="' + cy + '" r="' + d.r.toFixed(2) + '" fill="#e7deb2" fill-opacity="' + op + '"/>';
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' + circles + '</svg>';
  scene.style.setProperty('--dust-bg', 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")');
}

// Camera projection (writes into pre-allocated target object to avoid GC churn).
let sinYaw = 0, cosYaw = 1, sinPitch = 0, cosPitch = 1;
function projectInto(p, out) {
  const x = p.x * cosYaw + p.z * sinYaw;
  const z = p.z * cosYaw - p.x * sinYaw;
  const depth = z * cosPitch + p.y * sinPitch;
  const scale = unit * zoom * 14 / (14 - depth);
  out.sx = width * 0.5 + x * scale;
  out.sy = centerY - (p.y * cosPitch - z * sinPitch) * scale;
  out.sz = depth;
  out.ss = scale;
}

const basePoint = { x: 0, y: -3.16, z: 0 };
const topPoint = { x: 0, y: 3.66, z: 0 };
const baseProj = { sx: 0, sy: 0, sz: 0, ss: 0 };
const topProj = { sx: 0, sy: 0, sz: 0, ss: 0 };
const tmpPoint = { x: 0, y: 0, z: 0 };
const tmpProj = { sx: 0, sy: 0, sz: 0, ss: 0 };

function getTargetRatio() {
  const raw = devicePixelRatio || 1;
  return Math.min(raw, qualityMode.dprCap);
}

function applyCanvasScale() {
  if (!width || !height) return;
  const nextRatio = getTargetRatio();
  const nextW = Math.max(1, Math.round(width * nextRatio));
  const nextH = Math.max(1, Math.round(height * nextRatio));
  if (stage.width !== nextW || stage.height !== nextH || ratio !== nextRatio) {
    ratio = nextRatio;
    stage.width = nextW;
    stage.height = nextH;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = qualityMode.smooth;
  updateQualityButton();
}

let lastDustW = 0, lastDustH = 0;
function resize() {
  const nextW = scene.clientWidth;
  const nextH = scene.clientHeight;
  if (!nextW || !nextH) return;
  width = nextW;
  height = nextH;
  isTouch = coarseQuery.matches;
  const small = width <= 570;
  const landscape = width > height && height <= 500;
  const top = landscape ? 10 : small ? headerEl.getBoundingClientRect().bottom + 8 : 22;
  const bottom = height - footerEl.getBoundingClientRect().top + (landscape ? 2 : 10);
  unit = Math.max(1, Math.min((height - top - bottom) / 8.85, width / 8.6));
  centerY = top + (height - top - bottom) / 2 - unit * 0.15;
  applyCanvasScale();
  if (Math.abs(width - lastDustW) >= 8 || Math.abs(height - lastDustH) >= 8) {
    lastDustW = width;
    lastDustH = height;
    updateDustBackground(width, height);
  }
}

let resizeScheduled = false;
function scheduleResize() {
  if (resizeScheduled) return;
  resizeScheduled = true;
  requestAnimationFrame(() => {
    resizeScheduled = false;
    resize();
    if (!rafId) paint(performance.now());
  });
}

// The 35.2 s music-box loop contains 64 beats. Keep the four groups moving
// when sound is off, then ease back into phase without jumping on playback.
const beatMs = 550;
let lightOffset = 0;
const pulse = [0, 0, 0, 0];

function lightBeat(time) {
  if (reduceMotion.matches) return 0;
  const beat = time / beatMs;
  if (!bgm.paused && bgm.readyState >= 2) {
    const difference = bgm.currentTime * 1000 / beatMs - beat - lightOffset;
    const error = difference - 4 * Math.round(difference / 4);
    lightOffset += limit(error * 0.08, -0.014, 0.014);
  }
  return beat + lightOffset;
}

function drawBulb(node, allowFlares) {
  const diameter = node.diameter;
  const half = diameter * 0.5;
  const sprite = node.kind === 0 ? lampSprites[node.color] : node.kind === 2 ? lampSprites[1] : whiteGlowSprite;
  ctx.globalAlpha = node.alpha;
  ctx.drawImage(sprite, node.sx - half, node.sy - half, diameter, diameter);
  if (allowFlares && node.kind === 0 && node.sz > 0 && node.intensity > 0.53) {
    const light = diameter * 0.79;
    ctx.globalAlpha = (node.intensity - 0.53) * 1.5;
    ctx.drawImage(whiteGlowSprite, node.sx - light * 0.5, node.sy - light * 0.045, light, light * 0.09);
    ctx.drawImage(whiteGlowSprite, node.sx - light * 0.045, node.sy - light * 0.5, light * 0.09, light);
  }
}

function drawBaseGalaxy(time) {
  const seconds = reduceMotion.matches ? 0 : time * 0.001;
  const total = qualityMode.galaxyCount;
  for (let i = 0; i < total; i++) {
    const g = pinkGalaxyParticles[i];
    const orbit = seconds * (0.24 + 0.18 / (0.65 + g.dist * 0.45));
    const curve = 0.34 * (1 - Math.exp(-g.dist * 0.42));
    const angle = g.baseAngle + orbit + curve;
    tmpPoint.x = Math.cos(angle) * g.dist;
    tmpPoint.z = Math.sin(angle) * g.dist;
    tmpPoint.y = g.yBase + (reduceMotion.matches ? 0 : Math.sin(seconds * 1.4 + g.phase) * 0.055);
    projectInto(tmpPoint, tmpProj);

    const nearCenter = 1 - smoothstep(0.5, 3.6, g.dist);
    const edgeFade = 1 - 0.58 * smoothstep(3.5, 5.1, g.dist);
    const twinkle = 0.72 + 0.28 * Math.sin(seconds * 2.4 + g.phase);
    const alpha = Math.min(1, (g.spiral ? 0.88 : 0.48) * (0.55 + 0.45 * nearCenter) * edgeFade * twinkle);
    const size = Math.max(2.4, g.size * tmpProj.ss * (0.9 + 0.38 * nearCenter));
    const half = size * 0.5;
    const sprite = g.glint ? pinkGlintSprite : nearCenter > 0.52 ? pinkDotSprites[2] : g.spiral ? pinkDotSprites[1] : pinkDotSprites[0];
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, tmpProj.sx - half, tmpProj.sy - half, size, size);
  }
}

function updatePinkRibbon(time) {
  const seconds = reduceMotion.matches ? 0 : time * 0.001;
  const total = qualityMode.ribbonCount;
  const turns = 3.25;
  for (let i = 0; i < total; i++) {
    const rp = pinkRibbonParticles[i];
    const h = rp.along;
    const theta = -h * turns * TAU + seconds * 0.26;
    // Sweep gracefully outside the Polaroid silhouette so pink stardust frames the tree
    const coneR = 3.88 * Math.pow(1 - h, 0.84) + 0.82;
    const scallop = 0.12 * Math.sin(theta * 2 + h * 11);
    const baseR = coneR + (0.28 + scallop) * (1 - h * 0.35);
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    const widthFactor = 1.0 - 0.44 * Math.pow(h, 1.15);

    let px = cosT * baseR;
    let pz = sinT * baseR;
    let py = -3.15 + h * 6.08;

    if (rp.spray) {
      const flight = reduceMotion.matches ? rp.flightSeed : (rp.flightSeed + seconds * (0.26 + 0.16 * rp.bright)) % 1;
      const envelope = smoothstep(0.02, 0.18, flight) * (1 - smoothstep(0.48, 1.0, flight));
      const travel = Math.pow(flight, 0.80) * (0.42 + 1.05 * rp.bright) * widthFactor;
      const rad = 0.85 + 0.18 * rp.bright;
      const tang = rp.tangOff * 1.9;
      px += (cosT * rad - sinT * tang) * travel + cosT * rp.radialOff * 0.55;
      pz += (sinT * rad + cosT * tang) * travel + sinT * rp.radialOff * 0.55;
      py += -0.46 * travel + rp.vertOff + Math.sin(flight * TAU + rp.phase) * 0.09;
      tmpPoint.x = px; tmpPoint.y = py; tmpPoint.z = pz;
      projectInto(tmpPoint, rp);
      const pulseWave = 0.68 + 0.32 * Math.sin(seconds * 2.5 + h * 36 + rp.phase);
      rp.alpha = Math.min(1, envelope * pulseWave * (rp.sz > 0 ? 0.96 : 0.62));
      rp.drawSize = Math.max(2.4, rp.size * rp.ss * (0.9 + 0.38 * flight));
      rp.colorIdx = rp.bright > 0.65 ? 2 : 1;
    } else {
      const turb = reduceMotion.matches ? 0 : Math.sin(seconds * 1.5 + h * 45 + rp.phase);
      const rOff = (rp.radialOff + 0.04 * turb) * widthFactor;
      const tOff = rp.tangOff * widthFactor;
      px += cosT * rOff - sinT * tOff;
      pz += sinT * rOff + cosT * tOff;
      py += (rp.vertOff + 0.04 * turb) * widthFactor;
      tmpPoint.x = px; tmpPoint.y = py; tmpPoint.z = pz;
      projectInto(tmpPoint, rp);
      const pulseWave = 0.66 + 0.34 * Math.sin(seconds * 2.7 + h * 48 + rp.phase);
      rp.alpha = Math.min(1, pulseWave * (rp.sz > 0 ? 0.94 : 0.60) * (0.62 + 0.38 * rp.bright));
      rp.drawSize = Math.max(2.4, rp.size * rp.ss * (0.85 + 0.38 * widthFactor));
      rp.colorIdx = rp.bright > 0.68 ? 2 : rp.bright > 0.34 ? 1 : 0;
    }
  }
}

function drawPinkRibbonCurve(time, frontOnly) {
  const seconds = reduceMotion.matches ? 0 : time * 0.001;
  const turns = 3.25;
  const steps = 140;
  ctx.beginPath();
  let penDown = false;
  for (let s = 0; s <= steps; s++) {
    const h = s / steps;
    const theta = -h * turns * TAU + seconds * 0.26;
    const coneR = 3.88 * Math.pow(1 - h, 0.84) + 0.82;
    const scallop = 0.12 * Math.sin(theta * 2 + h * 11);
    const baseR = coneR + (0.28 + scallop) * (1 - h * 0.35);
    tmpPoint.x = Math.cos(theta) * baseR;
    tmpPoint.z = Math.sin(theta) * baseR;
    tmpPoint.y = -3.15 + h * 6.08;
    projectInto(tmpPoint, tmpProj);
    const match = frontOnly ? tmpProj.sz > 0 : tmpProj.sz <= 0;
    if (match && penDown) ctx.lineTo(tmpProj.sx, tmpProj.sy);
    else if (match) ctx.moveTo(tmpProj.sx, tmpProj.sy);
    penDown = match;
  }
  const scale = unit * zoom;
  ctx.lineJoin = 'round';
  ctx.globalAlpha = frontOnly ? 0.22 : 0.14;
  ctx.strokeStyle = '#ff6db2';
  ctx.lineWidth = Math.max(3, scale * 0.14);
  ctx.stroke();
  ctx.globalAlpha = frontOnly ? 0.42 : 0.24;
  ctx.strokeStyle = '#ffd2ea';
  ctx.lineWidth = Math.max(1, scale * 0.028);
  ctx.stroke();
}

function drawPinkRibbonPass(time, frontOnly) {
  if (qualityMode.wireHalo) drawPinkRibbonCurve(time, frontOnly);
  const total = qualityMode.ribbonCount;
  for (let i = 0; i < total; i++) {
    const rp = pinkRibbonParticles[i];
    if (frontOnly ? rp.sz <= 0 : rp.sz > 0) continue;
    if (rp.alpha < 0.03) continue;
    const half = rp.drawSize * 0.5;
    const sprite = rp.glint ? pinkGlintSprite : pinkDotSprites[rp.colorIdx];
    ctx.globalAlpha = rp.alpha;
    ctx.drawImage(sprite, rp.sx - half, rp.sy - half, rp.drawSize, rp.drawSize);
  }
}

function drawHeart(time) {
  const seconds = reduceMotion.matches || !lightsEnabled ? 0 : time * 0.001;
  projectInto(topPoint, topProj);
  const cx = topProj.sx, cy = topProj.sy, s = topProj.ss;
  const r = s * 0.54;
  heartScreenR = Math.max(28, r * 1.5);

  const pulseAge = (time - heartPulseAt) * 0.001;
  const tapBeat = pulseAge >= 0 && pulseAge < 1.3
    ? Math.exp(-3.4 * pulseAge) * Math.sin(pulseAge * 16) * 0.22
    : 0;
  const breath = Math.sin(seconds * 1.15);
  const beatScale = 1 + 0.035 * breath + tapBeat;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // Soft layered pink aura around the heart topper
  if (lightsEnabled) {
    const aura = r * (3.8 + 0.22 * breath + Math.max(0, tapBeat) * 2.2);
    ctx.globalAlpha = 0.42 + 0.06 * breath;
    ctx.drawImage(heartAuraSprite, cx - aura, cy - aura, aura * 2, aura * 2);
    ctx.globalAlpha = 0.22;
    ctx.drawImage(pinkDotSprites[2], cx - r * 3.0, cy - r * 0.30, r * 6.0, r * 0.60);
  }

  // Delicate wide rose-pink halo ring framing the heart without cluttering its silhouette
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = lightsEnabled ? 0.28 : 0.12;
  ctx.strokeStyle = '#ff9ec9';
  ctx.lineWidth = Math.max(0.8, r * 0.022);
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.85, r * (0.68 + Math.sin(seconds * 0.45) * 0.12), seconds * 0.20 - 0.18, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // Gentle 3D romantic sway around camera-facing orientation so the heart always reads
  // unmistakably plump and symmetrical while showing rich 3D parallax sparkle.
  const sway = reduceMotion.matches ? 0 : Math.sin(seconds * 0.88) * 0.44;
  const spin = sway - yaw;
  const cSpin = Math.cos(spin), sSpin = Math.sin(spin);
  const foreshorten = Math.cos(sway);

  // Translucent rosy heart crystal silhouette locked to the 3D particle heart bounds
  const coreScale = r * 1.02 * beatScale;
  ctx.save();
  ctx.translate(cx, cy + coreScale * 0.02);
  ctx.scale(0.84 + 0.16 * foreshorten, 1);
  const heartGrad = ctx.createRadialGradient(-coreScale * 0.22, -coreScale * 0.28, coreScale * 0.08, 0, 0, coreScale * 1.15);
  heartGrad.addColorStop(0, 'rgba(255, 224, 240, 0.56)');
  heartGrad.addColorStop(0.45, 'rgba(255, 102, 174, 0.42)');
  heartGrad.addColorStop(1, 'rgba(214, 28, 102, 0.22)');
  ctx.fillStyle = heartGrad;
  ctx.globalAlpha = lightsEnabled ? 0.90 : 0.52;
  ctx.beginPath();
  ctx.moveTo(0, coreScale * 0.86);
  ctx.bezierCurveTo(-coreScale * 1.24, coreScale * 0.22, -coreScale * 1.14, -coreScale * 0.96, 0, -coreScale * 0.34);
  ctx.bezierCurveTo(coreScale * 1.14, -coreScale * 0.96, coreScale * 1.24, coreScale * 0.22, 0, coreScale * 0.86);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 206, 232, 0.58)';
  ctx.lineWidth = Math.max(1.1, r * 0.032);
  ctx.stroke();
  ctx.restore();

  // 3D implicit-surface + contour-rim particle heart locked inside the same silhouette
  const total = qualityMode.heartCount;
  const brightFactor = lightsEnabled ? 1 : 0.58;
  for (let i = 0; i < total; i++) {
    const hp = heartParticles[i];
    const rx = (hp.x * cSpin + hp.z * sSpin) * beatScale;
    const rz = (hp.z * cSpin - hp.x * sSpin) * beatScale;
    const ry = hp.y * beatScale;
    tmpPoint.x = rx;
    tmpPoint.y = topPoint.y + ry;
    tmpPoint.z = rz;
    projectInto(tmpPoint, tmpProj);

    const nrx = hp.nx * cSpin + hp.nz * sSpin;
    const nrz = hp.nz * cSpin - hp.nx * sSpin;
    const camNx = nrx * cosYaw + nrz * sinYaw;
    const camNz = (nrz * cosYaw - nrx * sinYaw) * cosPitch + hp.ny * sinPitch;
    const key = smoothstep(-0.44, 0.88, camNx * -0.48 + hp.ny * 0.55 + camNz * 0.68);
    const rim = (1 - Math.abs(camNz)) ** 2 * hp.shell;
    const front = smoothstep(-0.35, 0.35, tmpProj.sz);
    const twinkle = 0.78 + 0.22 * Math.sin(seconds * 3.1 + hp.phase);

    const alpha = Math.min(1, ((hp.rimPin ? 0.56 : 0.32) + 0.34 * key + 0.50 * rim + 0.22 * front) * twinkle * brightFactor);
    const size = Math.max(2.6, hp.size * tmpProj.ss * (1 + 0.24 * rim + Math.max(0, tapBeat)));
    const half = size * 0.5;
    const sprite = hp.glint ? pinkGlintSprite : (hp.rimPin || rim + key * 0.6 > 0.72) ? pinkDotSprites[2] : key > 0.34 ? pinkDotSprites[1] : pinkDotSprites[0];
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, tmpProj.sx - half, tmpProj.sy - half, size, size);
  }

  // Heart-tap pink burst ripple easter egg
  if (pulseAge >= 0 && pulseAge < 1.1 && lightsEnabled) {
    const t = pulseAge / 1.1;
    const burstR = r * (0.6 + t * 2.6);
    const fade = (1 - t) * (1 - t);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU + t * 0.6;
      const bx = cx + Math.cos(a) * burstR;
      const by = cy + Math.sin(a) * burstR * 0.86;
      const bsize = Math.max(3, r * (0.28 - t * 0.16));
      ctx.globalAlpha = fade * 0.92;
      ctx.drawImage(i % 2 === 0 ? pinkGlintSprite : pinkDotSprites[1], bx - bsize * 0.5, by - bsize * 0.5, bsize, bsize);
    }
  }

  // Soft pink glitter trails descending into the top of the tree (behind front photos)
  if (lightsEnabled) {
    const glitters = isTouch ? qualityMode.mobileGlitter : qualityMode.desktopGlitter;
    for (let i = 0; i < glitters; i++) {
      const progress = (i * 0.618034 + seconds * 0.20) % 1;
      const sx = cx + Math.sin(i * 2.41 + seconds * 0.6) * r * (0.14 + progress * 0.72);
      const sy = cy + r * (1.02 + progress * 1.45);
      const size = Math.max(2.2, r * (0.15 + (i % 3) * 0.04));
      ctx.globalAlpha = Math.sin(Math.PI * progress) * 0.76;
      ctx.drawImage(i % 3 === 0 ? pinkGlintSprite : pinkDotSprites[1], sx - size * 0.5, sy - size * 0.5, size, size);
    }
  }
  ctx.restore();
}

function insertionSortByZ(arr) {
  for (let i = 1, len = arr.length; i < len; i++) {
    const item = arr[i];
    const z = item.z;
    let j = i - 1;
    while (j >= 0 && arr[j].z > z) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = item;
  }
}

function insertionSortPhotos(arr) {
  for (let i = 1, len = arr.length; i < len; i++) {
    const item = arr[i];
    const z = item.sz;
    let j = i - 1;
    while (j >= 0 && arr[j].sz > z) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = item;
  }
}

function drawCard(photo) {
  const scaleX = (photo.drawW / cardMetrics.cardW) * photo.stretchX;
  const scaleY = (photo.drawW / cardMetrics.cardW) * photo.stretchY;
  const a = scaleX * photo.cos * ratio;
  const b = scaleX * photo.sin * ratio;
  const c = -scaleY * photo.sin * ratio;
  const d = scaleY * photo.cos * ratio;
  ctx.setTransform(a, b, c, d, photo.tx * ratio, photo.ty * ratio);
  ctx.globalAlpha = photo.opacity;
  if (cardAtlas) {
    ctx.drawImage(
      cardAtlas,
      photo.col * cardMetrics.cellW, photo.row * cardMetrics.cellH,
      cardMetrics.cellW, cardMetrics.cellH,
      -cardMetrics.anchorX, -cardMetrics.anchorY,
      cardMetrics.cellW, cardMetrics.cellH
    );
  } else {
    ctx.drawImage(
      placeholderCard,
      -cardMetrics.anchorX, -cardMetrics.anchorY,
      cardMetrics.cellW, cardMetrics.cellH
    );
  }
  if (photo.i === hoveredPhoto) {
    ctx.globalAlpha = 0.95;
    ctx.strokeStyle = '#ffd78b';
    ctx.lineWidth = Math.max(2, 2.2 / Math.max(0.25, scaleX));
    ctx.strokeRect(
      -cardMetrics.cardW * 0.5, -cardMetrics.cardH * 0.5,
      cardMetrics.cardW, cardMetrics.cardH
    );
  }
}

const backPhotos = [];
const frontPhotos = [];
const frontQueue = [];

function paint(time) {
  sinYaw = Math.sin(yaw);
  cosYaw = Math.cos(yaw);
  sinPitch = Math.sin(pitch);
  cosPitch = Math.cos(pitch);

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, width, height);

  const scale = unit * zoom;
  const allowFlares = qualityMode.flares;
  const skipBackMini = qualityMode.skipBackMini;
  const skipFrontMini = qualityMode.skipFrontMini;

  // Project photos and classify into back / front queues.
  backPhotos.length = 0;
  frontPhotos.length = 0;
  frontQueue.length = 0;
  const reduced = reduceMotion.matches;

  for (let idx = 0; idx < photos.length; idx++) {
    const photo = photos[idx];
    projectInto(photo.p, photo);
    const facing = Math.cos(photo.angle + yaw);
    const age = (time - photo.bounceAt) * 0.001;
    const spring = age >= 0 && age < 1.5 ? Math.exp(-4.3 * age) * Math.sin(age * 23) : 0;
    const squish = reduced ? spring * 0.05 : spring * 0.38;
    const hop = !reduced && age >= 0 && age < 1.5
      ? Math.max(0, Math.sin(age * 9)) * Math.exp(-4 * age) * photo.ss * 0.36
      : 0;
    const tiltDeg = Math.sin(photo.angle + yaw) * 9 + (reduced ? 0 : 1.2 * Math.sin(time * 0.0008 + idx) + spring * 12);
    const tiltRad = tiltDeg * DEG2RAD;
    const drawW = photo.size * photo.ss;
    const stretchX = (0.70 + 0.30 * Math.abs(facing)) * (1 + squish);
    const stretchY = 1 / (1 + squish);

    photo.tx = photo.sx;
    photo.ty = photo.sy - hop;
    photo.cos = Math.cos(tiltRad);
    photo.sin = Math.sin(tiltRad);
    photo.drawW = drawW;
    photo.stretchX = stretchX;
    photo.stretchY = stretchY;
    photo.halfW = drawW * stretchX * 0.5;
    photo.halfH = drawW * 1.06 * stretchY * 0.5;
    photo.opacity = 0.76 + 0.24 * (facing + 1) * 0.5;

    if (photo.sz <= 0) {
      backPhotos.push(photo);
    } else {
      frontPhotos.push(photo);
      photo.sortItem.z = photo.sz;
      frontQueue.push(photo.sortItem);
    }
  }
  insertionSortPhotos(backPhotos);
  insertionSortPhotos(frontPhotos);

  // 1. Base pink galaxy vortex + back pink spiral ribbon (strictly behind all photos)
  if (lightsEnabled) {
    projectInto(basePoint, baseProj);
    const spread = baseProj.ss * 4.35;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.22;
    ctx.drawImage(heartAuraSprite, baseProj.sx - spread, baseProj.sy - spread * 0.34, spread * 2, spread * 0.68);
    ctx.globalAlpha = 0.14;
    ctx.drawImage(starHaloSprite, baseProj.sx - spread * 0.85, baseProj.sy - spread * 0.28, spread * 1.7, spread * 0.56);
    drawBaseGalaxy(time);
    updatePinkRibbon(time);
    drawPinkRibbonPass(time, false);
    ctx.restore();
    ctx.globalAlpha = 1;

    const beat = lightBeat(time);
    for (let p = 0; p < 4; p++) {
      if (reduced) {
        pulse[p] = 0.58;
      } else {
        const wave = 0.5 + 0.5 * Math.cos((beat - p) * Math.PI * 0.5);
        pulse[p] = wave * wave * wave;
      }
    }

    // Project all garland nodes once and draw back-facing wire strands.
    ctx.beginPath();
    for (let l = 0; l < strings.length; l++) {
      const string = strings[l];
      let lastBack = false;
      for (let j = 0; j < string.length; j++) {
        const node = string[j];
        projectInto(node.p, node);
        const back = node.sz <= 0;
        if (back && lastBack) ctx.lineTo(node.sx, node.sy);
        else if (back) ctx.moveTo(node.sx, node.sy);
        lastBack = back;

        if (node.kind >= 0) {
          const p0 = pulse[node.phase];
          const p1 = pulse[(node.phase + 1) & 3];
          const glow = p0 + (p1 - p0) * node.frac;
          const intensity = glow * (1 - l * 0.075) + l * 0.034;
          const baseDiam = node.kind === 0 ? 0.77 : node.kind === 2 ? 0.44 : 0.235;
          node.intensity = intensity;
          node.diameter = node.ss * node.size * baseDiam * (0.83 + 0.43 * intensity);
          node.alpha = (back ? 0.58 : 1) * (0.5 + 0.5 * intensity);
        }
      }
    }
    ctx.lineJoin = isTouch ? 'bevel' : 'round';
    if (qualityMode.wireHalo) {
      ctx.strokeStyle = palette.emissive + '38';
      ctx.lineWidth = Math.max(2, scale * 0.068);
      ctx.stroke();
    }
    ctx.strokeStyle = palette.accent + '91';
    ctx.lineWidth = Math.max(0.8, scale * 0.014);
    ctx.stroke();

    // Draw back bulbs and collect front bulbs into depth-sorted frontQueue.
    for (let l = 0; l < strings.length; l++) {
      const string = strings[l];
      for (let j = 0; j < string.length - 1; j++) {
        const node = string[j];
        if (node.sz <= 0) {
          if (node.kind === 1 && skipBackMini) continue;
          drawBulb(node, false);
        } else {
          if (node.kind === 1 && skipFrontMini) continue;
          // Small bias (+0.14) lets bulbs nestled between/under cards glow around
          // their own ring's corners while staying behind closer lower-ring cards.
          node.sortItem.z = node.sz + (node.kind === 1 ? 0.05 : 0.14);
          frontQueue.push(node.sortItem);
        }
      }
    }
  }

  // 2. Back-facing Polaroids (sorted back-to-front)
  for (let i = 0; i < backPhotos.length; i++) drawCard(backPhotos[i]);

  // Reset transform for pink ribbon front-pass, 3D heart topper & front wires
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.globalAlpha = 1;

  // 3. Front pink spiral & spray particles drawn BEFORE all front Polaroids so they
  //    shimmer around the silhouette and between rows without ever blocking a photo.
  if (lightsEnabled) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawPinkRibbonPass(time, true);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // 3b. 3D glowing pink particle heart topper (behind front top Polaroids)
  drawHeart(time);

  // 4. Front garland wires (drawn right behind front photos so scallops shine cleanly
  //    in every gap and under bottom rims without slicing across portrait faces)
  if (lightsEnabled) {
    ctx.beginPath();
    for (let l = 0; l < strings.length; l++) {
      const string = strings[l];
      let lastFront = false;
      for (let j = 0; j < string.length; j++) {
        const node = string[j];
        const near = node.sz > 0;
        if (near && lastFront) ctx.lineTo(node.sx, node.sy);
        else if (near) ctx.moveTo(node.sx, node.sy);
        lastFront = near;
      }
    }
    ctx.lineJoin = isTouch ? 'bevel' : 'round';
    if (qualityMode.wireHalo) {
      ctx.strokeStyle = palette.emissive + '30';
      ctx.lineWidth = Math.max(2, scale * 0.068);
      ctx.stroke();
    }
    ctx.strokeStyle = palette.accent + 'be';
    ctx.lineWidth = Math.max(0.8, scale * 0.014);
    ctx.stroke();
  }

  // 5. Interleaved front Polaroids & front bulbs in true 3D depth order
  insertionSortByZ(frontQueue);
  let cardTransformActive = false;
  for (let i = 0; i < frontQueue.length; i++) {
    const entry = frontQueue[i];
    if (entry.isPhoto) {
      drawCard(entry.ref);
      cardTransformActive = true;
    } else {
      if (cardTransformActive) {
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        cardTransformActive = false;
      }
      drawBulb(entry.ref, allowFlares);
    }
  }

  if (cardTransformActive) ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.globalAlpha = 1;

  // 6. Snowfall on the same single canvas
  if (snowEnabled) drawSnow(time);
}

// Accurate front-to-back hit-testing in each card's local rotated rectangle.
function hitTestPhoto(clientX, clientY, pad) {
  const rect = scene.getBoundingClientRect();
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  for (let i = frontPhotos.length - 1; i >= 0; i--) {
    const photo = frontPhotos[i];
    const dx = px - photo.tx;
    const dy = py - photo.ty;
    const lx = dx * photo.cos + dy * photo.sin;
    const ly = -dx * photo.sin + dy * photo.cos;
    if (Math.abs(lx) <= photo.halfW + pad && Math.abs(ly) <= photo.halfH + pad) return photo.i;
  }
  for (let i = backPhotos.length - 1; i >= 0; i--) {
    const photo = backPhotos[i];
    const dx = px - photo.tx;
    const dy = py - photo.ty;
    const lx = dx * photo.cos + dy * photo.sin;
    const ly = -dx * photo.sin + dy * photo.cos;
    if (Math.abs(lx) <= photo.halfW + pad && Math.abs(ly) <= photo.halfH + pad) return photo.i;
  }
  return -1;
}

function hitTestHeart(clientX, clientY, pad) {
  const rect = scene.getBoundingClientRect();
  const dx = clientX - rect.left - topProj.sx;
  const dy = clientY - rect.top - topProj.sy;
  const r = heartScreenR + pad;
  return dx * dx + dy * dy <= r * r;
}

function bouncePhoto(i) {
  if (i < 0 || i >= photos.length) return;
  activePhoto = i;
  photos[i].bounceAt = performance.now();
}

document.querySelector('#bounce').onclick = () => {
  const start = performance.now();
  for (let i = 0; i < photos.length; i++) photos[i].bounceAt = start + i * 17;
};
document.querySelector('#view-photo').onclick = () => showPhoto(activePhoto);

// Bounded photo preload cache for instant mobile swipe navigation.
const preloadCache = new Map();
function preloadFullPhoto(index) {
  const idx = (index + photos.length) % photos.length;
  if (preloadCache.has(idx)) return;
  const img = new Image();
  img.decoding = 'async';
  img.src = 'photos/' + String(idx + 1).padStart(2, '0') + '.jpg?v=' + photoVersion;
  preloadCache.set(idx, img);
  if (preloadCache.size > 6) {
    const oldest = preloadCache.keys().next().value;
    preloadCache.delete(oldest);
  }
}

let fullLoadToken = 0;
function showPhoto(i) {
  selected = (i + photos.length) % photos.length;
  activePhoto = selected;
  const src = 'photos/' + String(selected + 1).padStart(2, '0') + '.jpg?v=' + photoVersion;
  const token = ++fullLoadToken;
  full.alt = '第 ' + (selected + 1) + ' 张照片';
  const cached = preloadCache.get(selected);
  if (!cached || !cached.complete) full.classList.add('loading');
  full.onload = () => {
    if (token === fullLoadToken) full.classList.remove('loading');
  };
  full.onerror = () => {
    if (token === fullLoadToken) full.classList.remove('loading');
  };
  full.src = src;
  count.textContent = String(selected + 1).padStart(2, '0') + ' / ' + photos.length;
  if (!viewer.open) {
    if (viewer.showModal) viewer.showModal();
    else viewer.setAttribute('open', '');
    stopLoop();
  }
  preloadFullPhoto(selected + 1);
  preloadFullPhoto(selected - 1);
}

document.querySelector('#previous').onclick = () => showPhoto(selected - 1);
document.querySelector('#next').onclick = () => showPhoto(selected + 1);
function closeViewer() {
  if (viewer.close) viewer.close();
  else viewer.removeAttribute('open');
  startLoop();
}
document.querySelector('#close').onclick = closeViewer;
viewer.addEventListener('close', () => startLoop());
viewer.addEventListener('click', e => { if (e.target === viewer) closeViewer(); });

let swipe = null;
full.addEventListener('touchstart', e => {
  swipe = e.touches.length === 1 ? e.touches[0] : null;
}, { passive: true });
full.addEventListener('touchcancel', () => { swipe = null; });
full.addEventListener('touchend', e => {
  if (!swipe || e.touches.length) return;
  const dx = e.changedTouches[0].clientX - swipe.clientX;
  const dy = e.changedTouches[0].clientY - swipe.clientY;
  if (Math.abs(dx) > 42 && Math.abs(dx) > 1.35 * Math.abs(dy)) {
    showPhoto(selected + (dx < 0 ? 1 : -1));
  }
  swipe = null;
}, { passive: true });

viewer.addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    showPhoto(selected + (e.key === 'ArrowLeft' ? -1 : 1));
  }
});

// Keyboard accessibility for the 3D scene without 64 animating DOM nodes.
scene.addEventListener('keydown', e => {
  if (viewer.open) return;
  if (e.key === 'ArrowLeft') { yaw -= 0.14; e.preventDefault(); }
  else if (e.key === 'ArrowRight') { yaw += 0.14; e.preventDefault(); }
  else if (e.key === 'ArrowUp') { pitch = limit(pitch - 0.08, -0.23, 0.52); e.preventDefault(); }
  else if (e.key === 'ArrowDown') { pitch = limit(pitch + 0.08, -0.23, 0.52); e.preventDefault(); }
  else if (e.key === '+' || e.key === '=') { changeZoom(1.15); e.preventDefault(); }
  else if (e.key === '-') { changeZoom(1 / 1.15); e.preventDefault(); }
  else if (e.key === ' ' || e.key === 'Enter') { bouncePhoto(activePhoto); e.preventDefault(); }
});

function changeZoom(factor) { zoom = limit(zoom * factor, 0.60, 2.5); }
document.querySelector('#smaller').onclick = () => changeZoom(1 / 1.2);
document.querySelector('#larger').onclick = () => changeZoom(1.2);
document.querySelector('#reset').onclick = () => { yaw = 0.22; pitch = 0.12; zoom = 1; yawVelocity = 0; };

scene.addEventListener('wheel', e => {
  e.preventDefault();
  const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1);
  changeZoom(Math.exp(-limit(pixels, -450, 450) * 0.0015));
}, { passive: false });

const fingers = new Map();
let pinch = null;
function separation() {
  const it = fingers.values();
  const a = it.next().value;
  const b = it.next().value;
  return Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
}

scene.addEventListener('pointerdown', e => {
  const touch = e.pointerType === 'touch';
  if (touch) {
    fingers.set(e.pointerId, e);
    try { scene.setPointerCapture(e.pointerId); } catch (_) {}
    if (fingers.size >= 2) {
      drag = null;
      yawVelocity = 0;
      lastTap.index = -1;
      scene.classList.remove('dragging');
      pinch = { distance: separation(), zoom };
      return;
    }
  }
  if (drag || (!touch && e.button !== 0)) return;
  const picked = hitTestPhoto(e.clientX, e.clientY, touch ? 7 : 0);
  const now = performance.now();
  yawVelocity = 0;
  drag = {
    id: e.pointerId,
    touch,
    x: e.clientX,
    y: e.clientY,
    lastX: e.clientX,
    lastTime: now,
    yaw,
    pitch,
    moved: false,
    picked
  };
  try { scene.setPointerCapture(e.pointerId); } catch (_) {}
});

scene.addEventListener('pointermove', e => {
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, e);
  if (pinch) {
    zoom = limit(pinch.zoom * separation() / pinch.distance, 0.60, 2.5);
    return;
  }
  if (!drag) {
    if (e.pointerType === 'mouse' && !viewer.open) {
      const hit = hitTestPhoto(e.clientX, e.clientY, 0);
      if (hit !== hoveredPhoto) {
        hoveredPhoto = hit;
        scene.classList.toggle('hover-card', hit >= 0);
      }
    }
    return;
  }
  if (drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  const moveThreshold = drag.touch ? 8 : 5;
  if (!drag.moved && Math.hypot(dx, dy) > moveThreshold) {
    drag.moved = true;
    hoveredPhoto = -1;
    scene.classList.remove('hover-card');
    scene.classList.add('dragging');
  }
  if (drag.moved) {
    const now = performance.now();
    const dt = Math.max(4, now - drag.lastTime);
    const stepYaw = (e.clientX - drag.lastX) * 0.008;
    yawVelocity = yawVelocity * 0.55 + (stepYaw / dt) * 0.45;
    drag.lastX = e.clientX;
    drag.lastTime = now;
    yaw = drag.yaw + dx * 0.008;
    pitch = limit(drag.pitch + dy * 0.0025, -0.23, 0.52);
  }
});

scene.addEventListener('pointerleave', () => {
  if (hoveredPhoto >= 0) {
    hoveredPhoto = -1;
    scene.classList.remove('hover-card');
  }
});

scene.addEventListener('pointerup', e => {
  if (!drag || drag.id !== e.pointerId) return;
  const picked = drag.picked;
  const moved = drag.moved;
  if (!moved && picked >= 0) {
    const now = performance.now();
    bouncePhoto(picked);
    if (lastTap.index === picked && now - lastTap.time < 400) {
      showPhoto(picked);
      lastTap = { index: -1, time: 0 };
    } else {
      lastTap = { index: picked, time: now };
    }
  } else if (!moved && hitTestHeart(e.clientX, e.clientY, drag.touch ? 12 : 6)) {
    heartPulseAt = performance.now();
  } else if (moved && !reduceMotion.matches) {
    // Discard stale velocity if finger paused before lifting.
    if (performance.now() - drag.lastTime > 90) yawVelocity = 0;
    else yawVelocity = limit(yawVelocity, -0.0055, 0.0055);
  }
  drag = null;
  scene.classList.remove('dragging');
});

function releasePointer(e) {
  fingers.delete(e.pointerId);
  if (fingers.size < 2) pinch = null;
  if (drag && drag.id === e.pointerId) {
    drag = null;
    scene.classList.remove('dragging');
  }
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  scene.addEventListener(event, releasePointer);
}

// Clean frame loop: pauses completely when hidden or viewer open, paces 120Hz
// mobile screens smoothly to 60 FPS without causing 30/45 FPS drops on 60/90Hz,
// and dynamically adjusts quality tier if a low-end device drops frames.
let rafId = null;
let lastTick = 0;
let lastPaint = 0;
let displayInterval = 16.67;
let intervalSamples = 0;
let skipAlternate120 = false;
let emaPaintMs = 6;
let slowCount = 0;

function stopLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  lastTick = 0;
  lastPaint = 0;
}

function startLoop() {
  if (rafId !== null || document.hidden || viewer.hasAttribute('open')) return;
  lastTick = 0;
  lastPaint = 0;
  rafId = requestAnimationFrame(frame);
}

function frame(time) {
  if (document.hidden || viewer.hasAttribute('open')) {
    stopLoop();
    return;
  }
  rafId = requestAnimationFrame(frame);

  if (lastTick > 0) {
    const tickDelta = time - lastTick;
    if (tickDelta > 3 && tickDelta < 40 && intervalSamples < 30) {
      displayInterval = displayInterval * 0.8 + tickDelta * 0.2;
      intervalSamples++;
    }
  }
  lastTick = time;

  // On 120 Hz phones (tick ~8.3ms), render every 2nd tick for locked 60 FPS & cooler battery.
  if (isTouch && intervalSamples >= 12 && displayInterval < 10.5) {
    skipAlternate120 = !skipAlternate120;
    if (skipAlternate120) return;
  }

  const elapsed = lastPaint === 0 ? 0 : Math.min(time - lastPaint, 100);
  if (!drag?.moved && !pinch) {
    if (Math.abs(yawVelocity) > 0.00002) {
      yaw += yawVelocity * elapsed;
      yawVelocity *= Math.exp(-elapsed * 0.0055);
    } else {
      yawVelocity = 0;
      if (autoRotate) yaw += elapsed * 0.00013;
    }
  }

  const t0 = performance.now();
  paint(time);
  const paintMs = performance.now() - t0;
  lastPaint = time;

  // Auto-step down from default HD to Smooth only if the device genuinely lags
  // below ~30 FPS and the user has not explicitly chosen a resolution preset.
  if (!manualQuality && qualityMode.key === 'hd' && elapsed > 0) {
    emaPaintMs = emaPaintMs * 0.9 + paintMs * 0.1;
    if (emaPaintMs > 16 || elapsed > 34) {
      slowCount++;
      if (slowCount >= 55) {
        qualityIndex = 2; // smooth
        qualityMode = qualityModes[qualityIndex];
        slowCount = 0;
        emaPaintMs = 6;
        applyCanvasScale();
      }
    } else if (slowCount > 0) {
      slowCount--;
    }
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopLoop();
  else startLoop();
});

addEventListener('resize', scheduleResize);
addEventListener('orientationchange', scheduleResize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleResize);

// Play the compressed music-box recording, deferred until visual atlas loads
// so audio never slows down initial mobile render.
const musicButton = document.querySelector('#music');
bgm.volume = 0.55;
let musicRequested = false;
let userMutedMusic = false;
let audioWarmed = false;

function updateMusicButton() {
  const playing = !bgm.paused;
  musicButton.textContent = playing ? '♫ 关闭配乐' : (isTouch && !audioWarmed ? '♫ 点击配乐' : '♫ 开启配乐');
  musicButton.setAttribute('aria-pressed', String(playing));
}

function startMusic() {
  audioWarmed = true;
  musicRequested = true;
  musicButton.title = '';
  musicButton.textContent = '♫ 加载中…';
  if (bgm.preload === 'none') bgm.preload = 'auto';
  bgm.play().catch(error => {
    if (userMutedMusic) return;
    musicRequested = false;
    musicButton.textContent = error.name === 'NotAllowedError' ? '♫ 点击配乐' : '♫ 重试配乐';
    musicButton.setAttribute('aria-pressed', 'false');
    musicButton.title = error.name === 'NotAllowedError' ? '点击页面或此按钮开始播放' : '配乐加载失败，请点击重试';
  });
}

function onAtlasReady() {
  if (userMutedMusic || musicRequested || !bgm.paused) return;
  if (isTouch) {
    // On mobile browsers autoplay is blocked until first gesture; warm metadata gently.
    if (bgm.preload === 'none') bgm.preload = 'metadata';
    if (typeof window.WeixinJSBridge !== 'undefined') startMusic();
  } else {
    startMusic();
  }
}

musicButton.onclick = () => {
  if (musicRequested || !bgm.paused) {
    userMutedMusic = true;
    musicRequested = false;
    bgm.pause();
    updateMusicButton();
  } else {
    userMutedMusic = false;
    startMusic();
  }
};

bgm.addEventListener('playing', () => {
  audioWarmed = true;
  musicRequested = true;
  updateMusicButton();
});
bgm.addEventListener('pause', () => {
  musicRequested = false;
  updateMusicButton();
});
bgm.addEventListener('waiting', () => {
  if (!userMutedMusic) musicButton.textContent = '♫ 加载中…';
});
bgm.addEventListener('error', () => {
  musicRequested = false;
  musicButton.textContent = '♫ 重试配乐';
  musicButton.setAttribute('aria-pressed', 'false');
  musicButton.title = '配乐加载失败，请检查网络后重试。';
});

function playOnGesture(event) {
  if (!event.target.closest('#music') && !userMutedMusic && !musicRequested && bgm.paused) {
    startMusic();
  }
}
for (const event of ['pointerup', 'touchend', 'click', 'keydown']) {
  document.addEventListener(event, playOnGesture, { capture: true, passive: true });
}
document.addEventListener('WeixinJSBridgeReady', () => {
  if (!userMutedMusic && bgm.paused) startMusic();
}, false);

updateMusicButton();
resize();
paint(0);
loadPhotoAtlas();
startLoop();
