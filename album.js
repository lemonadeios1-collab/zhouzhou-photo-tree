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
  { key: 'hd',     label: '高清', dprCap: 2,    smooth: 'high',   flares: true,  skipBackMini: true,  skipFrontMini: false, mobileSnow: 64, desktopSnow: 120, mobileGlitter: 16, desktopGlitter: 20, wireHalo: true },
  { key: 'ultra',  label: '超清', dprCap: 3,    smooth: 'high',   flares: true,  skipBackMini: false, skipFrontMini: false, mobileSnow: 88, desktopSnow: 140, mobileGlitter: 20, desktopGlitter: 20, wireHalo: true },
  { key: 'smooth', label: '流畅', dprCap: 1.25, smooth: 'medium', flares: false, skipBackMini: true,  skipFrontMini: true,  mobileSnow: 34, desktopSnow: 64,  mobileGlitter: 10, desktopGlitter: 14, wireHalo: false }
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

// Cached snow sprite rendered on the same single canvas.
const snowSprite = document.createElement('canvas');
snowSprite.width = snowSprite.height = 28;
const snowSpriteContext = snowSprite.getContext('2d');
const snowGlow = snowSpriteContext.createRadialGradient(14, 14, 0, 14, 14, 14);
snowGlow.addColorStop(0, 'rgba(255,255,255,.95)');
snowGlow.addColorStop(0.24, 'rgba(242,250,255,.86)');
snowGlow.addColorStop(0.48, 'rgba(226,242,255,.34)');
snowGlow.addColorStop(1, 'rgba(226,242,255,0)');
snowSpriteContext.fillStyle = snowGlow;
snowSpriteContext.fillRect(0, 0, 28, 28);

const snowflakes = Array.from({ length: 140 }, (_, i) => ({
  x: (i * 0.618034 + 0.13) % 1,
  y: (i * 0.754878 + 0.28) % 1,
  depth: 0.2 + (i % 7) / 8,
  phase: i * 2.41
}));

function drawSnow(time) {
  const seconds = time * 0.001;
  const mobile = width <= 570 || isTouch;
  const total = mobile ? qualityMode.mobileSnow : qualityMode.desktopSnow;
  const spanX = width + 40;
  const spanY = height + 40;
  ctx.globalAlpha = 1;
  for (let i = 0; i < total; i++) {
    const flake = snowflakes[i];
    const radius = 0.75 + flake.depth * 2.8;
    const drift = seconds * (4 + flake.depth * 8) + Math.sin(seconds * 0.45 + flake.phase) * 16;
    let x = (flake.x * width + drift) % spanX;
    if (x < 0) x += spanX;
    x -= 20;
    const y = ((flake.y * height + seconds * (14 + flake.depth * 33)) % spanY) - 20;
    const size = radius * 5;
    const half = size * 0.5;
    ctx.drawImage(snowSprite, x - half, y - half, size, size);
  }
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
const topPoint = { x: 0, y: 3.50, z: 0 };
const baseProj = { sx: 0, sy: 0, sz: 0, ss: 0 };
const topProj = { sx: 0, sy: 0, sz: 0, ss: 0 };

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

function drawStar(x, y, r, time) {
  const seconds = reduceMotion.matches || !lightsEnabled ? 0 : time * 0.001;
  ctx.save();
  ctx.translate(x, y);
  const breath = Math.sin(seconds * 0.86);
  if (lightsEnabled) {
    const aura = r * (5.6 + 0.18 * breath);
    ctx.globalAlpha = 0.24 + 0.025 * breath;
    ctx.drawImage(starHaloSprite, -aura, -aura, aura * 2, aura * 2);
    ctx.globalAlpha = 0.21;
    ctx.drawImage(whiteGlowSprite, -r * 3.8, -r * 0.47, r * 7.6, r * 0.94);
  }
  ctx.globalAlpha = lightsEnabled ? 0.62 : 0.2;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = Math.max(0.75, r * 0.023);
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.43, r * (0.83 + Math.sin(seconds * 0.42) * 0.18), seconds * 0.21, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = '#fff9e8';
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.17, r * 0.72, -seconds * 0.27 + 0.7, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = lightsEnabled ? 0.91 : 0.65;
  const halfWidth = r * (0.96 + Math.cos(seconds * 0.46) * 0.06);
  const k = r * 0.34;
  const vx = [0, k, halfWidth, k, 0, -k, -halfWidth, -k];
  const vy = [-r * 1.32, -k, 0, k, r * 1.32, k, 0, -k];
  const facets = [palette.star, '#fffef6', palette.star, palette.accent + 'bd', palette.star, '#fffef8', palette.star, '#fffef8'];
  for (let i = 0; i < 8; i++) {
    const next = (i + 1) & 7;
    ctx.fillStyle = facets[i];
    ctx.beginPath();
    ctx.moveTo(r * 0.03, -r * 0.04);
    ctx.lineTo(vx[i], vy[i]);
    ctx.lineTo(vx[next], vy[next]);
    ctx.closePath();
    ctx.fill();
  }
  if (lightsEnabled) {
    ctx.globalAlpha = 0.46 + 0.04 * breath;
    ctx.drawImage(whiteGlowSprite, -r * 1.35, -r * 1.35, r * 2.7, r * 2.7);
    const glitters = isTouch ? qualityMode.mobileGlitter : qualityMode.desktopGlitter;
    for (let i = 0; i < glitters; i++) {
      const progress = (i * 0.618034 + seconds * 0.20) % 1;
      const sx = Math.sin(i * 2.41 + seconds * 0.6) * r * (0.14 + progress * 0.66);
      const sy = r * (1.15 + progress * 1.35);
      const size = r * (0.11 + (i % 3) * 0.036);
      ctx.globalAlpha = Math.sin(Math.PI * progress) * 0.68;
      ctx.drawImage(whiteGlowSprite, sx - size * 0.5, sy - size * 0.5, size, size);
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

  // 1. Base halo + Back garlands (wires & bulbs)
  if (lightsEnabled) {
    projectInto(basePoint, baseProj);
    const spread = baseProj.ss * 4.25;
    ctx.globalAlpha = 0.17;
    ctx.drawImage(starHaloSprite, baseProj.sx - spread, baseProj.sy - spread * 0.34, spread * 2, spread * 0.68);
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

  // Reset transform for star & front wire pass
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.globalAlpha = 1;

  // 3. Top star (behind front top Polaroids, matching original depth layering)
  projectInto(topPoint, topProj);
  drawStar(topProj.sx, topProj.sy, topProj.ss * 0.44, time);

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
