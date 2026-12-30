'use strict';

const scene = document.querySelector('#scene');
const canvas = document.querySelector('#lights');
const ctx = canvas.getContext('2d');
const ribbonCanvas = document.querySelector('#ribbon-glow');
const ribbonContext = ribbonCanvas.getContext('2d');
const dustCanvas = document.createElement('canvas');
const dustContext = dustCanvas.getContext('2d');
const snowCanvas = document.querySelector('#snow');
const snowContext = snowCanvas.getContext('2d');
const ornaments = document.querySelector('#ornaments');
const viewer = document.querySelector('#viewer');
const full = document.querySelector('#full');
const count = document.querySelector('#count');
const bgm = document.querySelector('#bgm');
const TAU = Math.PI * 2;
const limit = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
const photoVersion = '5ac4fb9b9c';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let snowEnabled = !reduceMotion.matches;
let lightsEnabled = true;
const snowButton = document.querySelector('#snow-toggle');
snowButton.setAttribute('aria-pressed', String(snowEnabled));
snowCanvas.hidden = !snowEnabled;
snowButton.onclick = () => {
  snowEnabled = !snowEnabled;
  snowCanvas.hidden = !snowEnabled;
  snowButton.setAttribute('aria-pressed', String(snowEnabled));
};
document.querySelector('#lights-toggle').onclick = e => {
  lightsEnabled = !lightsEnabled;
  scene.classList.toggle('lights-off', !lightsEnabled);
  e.currentTarget.setAttribute('aria-pressed', String(lightsEnabled));
};
let yaw = 0.22, pitch = 0.12, zoom = 1;
let width, height, unit, centerY, selected = 0;
let drag = null;
let autoRotate = !reduceMotion.matches;
let activePhoto = 0;
let lastTap = { index: -1, time: 0 };
const rotateButton = document.querySelector('#rotate');
function updateRotateButton() {
  rotateButton.textContent = autoRotate ? '暂停旋转' : '自动旋转';
  rotateButton.setAttribute('aria-pressed', String(autoRotate));
}
updateRotateButton();
rotateButton.onclick = () => { autoRotate = !autoRotate; updateRotateButton(); };

// Seven rings, using the ornament counts of the reference installation.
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
    const button = document.createElement('button');
    button.className = 'photo';
    button.setAttribute('aria-label', '第 ' + (i + 1) + ' 张照片，点击 Q 弹');
    const preview = document.createElement('span');
    preview.className = 'photo-image';
    preview.setAttribute('aria-hidden', 'true');
    preview.style.backgroundPosition = ((i % 8) / 7 * 100) + '% ' + (Math.floor(i / 8) / 7 * 100) + '%';
    button.append(preview);
    button.addEventListener('click', e => { if (e.detail === 0) bouncePhoto(i); });
    ornaments.append(button);
    photos.push({ button, i, p: cone(r, y, angle), angle, size: 0.99 - level * 0.038, bounceAt: -10000, depthOrder: null, opacity: null });
  }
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
let paletteIndex = 0;
let palette = palettes[0];
let lampSprites, starHaloSprite;
function makeGlowSprite(color) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 128;
  const context = sprite.getContext('2d');
  const glow = context.createRadialGradient(64,64,0,64,64,64);
  glow.addColorStop(0,'#ffffff');
  glow.addColorStop(.07,'#fffdf0');
  glow.addColorStop(.18,color + 'ee');
  glow.addColorStop(.42,color + '65');
  glow.addColorStop(1,color + '00');
  context.fillStyle = glow; context.fillRect(0,0,128,128);
  return sprite;
}
const whiteGlowSprite = makeGlowSprite('#fff8e7');
// Cache the glass bead, its coloured rim and halo together. The pulse only
// changes the opacity and destination size of this image, even when zoomed.
function makeLamp(color) {
  const lamp = document.createElement('canvas');
  lamp.width = lamp.height = 128;
  const c = lamp.getContext('2d');
  const g = c.createRadialGradient(64,64,0,64,64,64);
  g.addColorStop(0,'#fffefa');
  g.addColorStop(.09,'#fffdeb');
  g.addColorStop(.17,color);
  g.addColorStop(.19,'#fffae1');
  g.addColorStop(.21,color+'c8');
  g.addColorStop(.36,color+'72');
  g.addColorStop(.65,color+'20');
  g.addColorStop(1,color+'00');
  c.fillStyle = g;
  c.fillRect(0,0,128,128);
  return lamp;
}
const paletteDock = document.querySelector('#palette-dock');
let paletteTimer = null;
const paletteButtons = palettes.map((colors, i) => {
  const button = document.createElement('button');
  button.className = 'palette-swatch';
  button.title = button.ariaLabel = colors.name;
  button.style.background = 'linear-gradient(140deg,' + colors.accent + ',' + colors.secondary + ' 60%,' + colors.skyMid + ')';
  button.onclick = () => {
    clearInterval(paletteTimer); paletteTimer = null;
    autoPaletteButton.setAttribute('aria-pressed','false');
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
autoPaletteButton.setAttribute('aria-pressed','false');
autoPaletteButton.onclick = () => {
  if (paletteTimer) {
    clearInterval(paletteTimer); paletteTimer = null;
  } else {
    applyPalette((paletteIndex + 1) % palettes.length);
    paletteTimer = setInterval(() => {
      if (!document.hidden) applyPalette((paletteIndex + 1) % palettes.length);
    },10000);
  }
  autoPaletteButton.setAttribute('aria-pressed',String(!!paletteTimer));
};
paletteDock.append(autoPaletteButton);
function applyPalette(index) {
  paletteIndex = index;
  palette = palettes[index];
  scene.style.setProperty('--sky-top',palette.skyTop);
  scene.style.setProperty('--sky-mid',palette.skyMid);
  scene.style.setProperty('--aurora-a',palette.accent + '30');
  scene.style.setProperty('--aurora-b',palette.secondary + '32');
  document.documentElement.style.setProperty('--accent',palette.accent);
  paletteButtons.forEach((button,i) => button.setAttribute('aria-pressed',String(i === index)));
  lampSprites = palette.jewels.map(makeLamp);
  starHaloSprite = makeGlowSprite(palette.emissive);
}
applyPalette(0);
// A small cached glow sprite keeps snow rendering inexpensive on phones.
const snowSprite = document.createElement('canvas');
snowSprite.width = snowSprite.height = 32;
const snowSpriteContext = snowSprite.getContext('2d');
const snowGlow = snowSpriteContext.createRadialGradient(16,16,0,16,16,16);
snowGlow.addColorStop(0, 'rgba(255,255,255,.95)');
snowGlow.addColorStop(.24, 'rgba(242,250,255,.86)');
snowGlow.addColorStop(.48, 'rgba(226,242,255,.34)');
snowGlow.addColorStop(1, 'rgba(226,242,255,0)');
snowSpriteContext.fillStyle = snowGlow;
snowSpriteContext.fillRect(0,0,32,32);
const snowflakes = Array.from({length: 140}, (_, i) => ({
  x: (i * .618034 + .13) % 1,
  y: (i * .754878 + .28) % 1,
  depth: .2 + (i % 7) / 8,
  phase: i * 2.41
}));
function drawSnow(time) {
  snowContext.clearRect(0,0,width,height);
  const seconds = time / 1000;
  const count = width <= 570 ? 76 : snowflakes.length;
  for(let i = 0; i < count; i++) {
    const flake = snowflakes[i];
    const radius = .75 + flake.depth * 2.8;
    const drift = seconds * (4 + flake.depth * 8) + Math.sin(seconds * .45 + flake.phase) * 16;
    const x = ((flake.x * width + drift) % (width + 40)) - 20;
    const y = ((flake.y * height + seconds * (14 + flake.depth * 33)) % (height + 40)) - 20;
    const size = radius * 5;
    snowContext.drawImage(snowSprite,x-size/2,y-size/2,size,size);
  }
}

// All tree elements share the same camera transform and perspective.
let sinYaw, cosYaw, sinPitch, cosPitch;
function project(p) {
  const x = p.x * cosYaw + p.z * sinYaw;
  const z = p.z * cosYaw - p.x * sinYaw;
  const depth = z * cosPitch + p.y * sinPitch;
  const scale = unit * zoom * 14 / (14 - depth);
  return { x: width / 2 + x * scale, y: centerY - (p.y * cosPitch - z * sinPitch) * scale, z: depth, scale };
}
function resize() {
  width = scene.clientWidth; height = scene.clientHeight;
  const small = width <= 570;
  const landscape = width > height && height <= 500;
  const top = landscape ? 10 : small ? document.querySelector('header').getBoundingClientRect().bottom+8 : 22;
  const bottom = height - document.querySelector('footer').getBoundingClientRect().top + (landscape ? 2 : 10);
  unit = Math.max(1, Math.min((height - top - bottom) / 8.85, width / 8.6));
  centerY = top + (height - top - bottom) / 2 - unit * 0.15;
  const maxRatio = matchMedia('(pointer: coarse)').matches ? 1.5 : 2;
  const ratio = Math.min(devicePixelRatio || 1, maxRatio);
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ribbonCanvas.width = canvas.width; ribbonCanvas.height = canvas.height;
  ribbonContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  snowCanvas.width = canvas.width; snowCanvas.height = canvas.height;
  snowContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  dustCanvas.width = canvas.width; dustCanvas.height = canvas.height;
  dustContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  for (const d of dust) {
    dustContext.fillStyle = 'rgba(231,222,178,' + (0.16 + d.radius * 0.2) + ')';
    dustContext.beginPath();
    dustContext.arc(d.x * width, d.y * height, d.radius, 0, TAU);
    dustContext.fill();
  }
  photos.forEach(({button,size}) => {
    button.style.width = unit * size + 'px';
    button.style.height = unit * size * 1.06 + 'px';
    button.style.setProperty('--edge', Math.max(1, unit * size * 0.042) + 'px');
  });
}

// Each scallop hangs just under one photo. Its end bulbs sit between frames.
const strings = rings.map((n,level) => {
  const radius = 3.17 - level * .432;
  const y = -2.67 + level * .86;
  const size = .99 - level * .038;
  const offset = level % 2 ? 0 : -Math.PI / n;
  const points = [];
  for (let j = 0; j <= n * 8; j++) {
    const span = j / 8;
    const dip = Math.sin(Math.PI * span);
    const angle = offset + TAU * span / n;
    const p = cone(radius + .075, y - size * (.325 + (level === 0 ? .245 : .19) * dip), angle);
    points.push({p, phase:(Math.floor(span) + 3 * level) % 4,
      color:(Math.floor(span) + level * 2) % 4, size});
  }
  return points;
});

// The 35.2 s music-box loop contains 64 beats. Keep the four groups moving
// when sound is off, then ease back into phase without jumping on playback.
const beatMs = 550;
let lightOffset = 0;
function lightBeat(time) {
  if (reduceMotion.matches) return 0;
  const beat = time / beatMs;
  if (!bgm.paused && bgm.readyState >= 2) {
    const difference = bgm.currentTime * 1000 / beatMs - beat - lightOffset;
    const error = difference - 4 * Math.round(difference / 4);
    lightOffset += limit(error * .08, -.014, .014);
  }
  return beat + lightOffset;
}
function drawStrings(time) {
  const beat = lightBeat(time);
  const front = ribbonContext;
  const scale = unit * zoom;
  const pulse = [0,1,2,3].map(phase => {
    if (reduceMotion.matches) return .58;
    const wave = .5 + .5 * Math.cos((beat - phase) * Math.PI / 2);
    return wave ** 3;
  });
  ctx.save();
  front.save();
  ctx.beginPath();
  front.beginPath();
  for (const string of strings) {
    let lastFront = false;
    for (let j = 0; j < string.length; j++) {
      const node = string[j];
      const q = project(node.p);
      const near = q.z > 0;
      if (j === 0) ctx.moveTo(q.x,q.y);
      else ctx.lineTo(q.x,q.y);
      if (near && lastFront) front.lineTo(q.x,q.y);
      else if (near) front.moveTo(q.x,q.y);
      lastFront = near;
      if (j % 2 === 0) node.screen = q;
    }
  }
  for (const c of [ctx,front]) {
    c.lineJoin = 'round';
    c.strokeStyle = palette.emissive + (c === front ? '30' : '38');
    c.lineWidth = Math.max(2,scale * .068);
    c.stroke();
    c.strokeStyle = palette.accent + (c === front ? 'be' : '91');
    c.lineWidth = Math.max(.8,scale * .014);
    c.stroke();
  }
  for (let level=0; level<strings.length; level++) {
    const string = strings[level];
    for (let j=0; j<string.length-1; j+=2) {
      const {screen:q,phase,color,size} = string[j];
      const c = q.z > 0 ? front : ctx;
      const strong = j % 8 === 0;
      const pearl = j % 8 === 4;
      const glow = pulse[phase] + (pulse[(phase+1)%4]-pulse[phase]) * (j%8) / 8;
      const intensity = glow * (1 - level * .075) + level * .034;
      const diameter = q.scale * size * (strong ? .77 : pearl ? .44 : .235) * (.83 + .43 * intensity);
      c.globalAlpha = (q.z > 0 ? 1 : .58) * (.5 + .5 * intensity);
      const sprite = strong ? lampSprites[color] : pearl ? lampSprites[1] : whiteGlowSprite;
      c.drawImage(sprite,q.x-diameter/2,q.y-diameter/2,diameter,diameter);
      if (strong && q.z > 0 && intensity > .53) {
        const light = diameter * .79;
        c.globalAlpha = (intensity-.53)*1.5;
        c.drawImage(whiteGlowSprite,q.x-light/2,q.y-light*.045,light,light*.09);
        c.drawImage(whiteGlowSprite,q.x-light*.045,q.y-light/2,light*.09,light);
      }
    }
  }
  ctx.restore();
  front.restore();
}
const dust = Array.from({length: 100}, (_, i) => ({
  x: ((i * 0.618034 + 0.12) % 1), y: ((i * 0.754878 + 0.31) % 1),
  radius: 0.48 + (i % 4) * 0.32
}));
function drawStar(x,y,r,time) {
  const seconds = reduceMotion.matches || !lightsEnabled ? 0 : time / 1000;
  ctx.save(); ctx.translate(x,y);
  const breath = Math.sin(seconds * .86);
  if (lightsEnabled) {
    const aura = r * (5.6 + .18 * breath);
    ctx.globalAlpha = .24 + .025 * breath;
    ctx.drawImage(starHaloSprite,-aura,-aura,aura*2,aura*2);
    ctx.globalAlpha = .21;
    ctx.drawImage(whiteGlowSprite,-r*3.8,-r*.47,r*7.6,r*.94);
  }
  ctx.globalAlpha = lightsEnabled ? .62 : .2;
  ctx.strokeStyle = palette.accent; ctx.lineWidth = Math.max(.75,r*.023);
  ctx.beginPath();
  ctx.ellipse(0,0,r*1.43,r*(.83+Math.sin(seconds*.42)*.18),seconds*.21,0,TAU);
  ctx.stroke();
  ctx.strokeStyle = '#fff9e8';
  ctx.beginPath();
  ctx.ellipse(0,0,r*1.17,r*.72,-seconds*.27+.7,0,TAU);
  ctx.stroke();
  ctx.globalAlpha = lightsEnabled ? .91 : .65;
  const halfWidth = r * (.96 + Math.cos(seconds*.46)*.06);
  const k = r*.34;
  const vertices = [[0,-r*1.32],[k,-k],[halfWidth,0],[k,k],[0,r*1.32],[-k,k],[-halfWidth,0],[-k,-k]];
  const facets = [palette.star,'#fffef6',palette.star,palette.accent+'bd',palette.star,'#fffef8',palette.star,'#fffef8'];
  for (let i=0;i<8;i++) {
    const a=vertices[i], b=vertices[(i+1)%8];
    ctx.fillStyle=facets[i];
    ctx.beginPath(); ctx.moveTo(r*.03,-r*.04); ctx.lineTo(a[0],a[1]); ctx.lineTo(b[0],b[1]); ctx.closePath(); ctx.fill();
  }
  if (lightsEnabled) {
    ctx.globalAlpha = .46 + .04*breath;
    ctx.drawImage(whiteGlowSprite,-r*1.35,-r*1.35,r*2.7,r*2.7);
  }
  // Glitter trails descend from the star into the top of the tree.
  for (let i=0;lightsEnabled && i<20;i++) {
    const progress=(i*.618034+seconds*.20)%1;
    const sx=Math.sin(i*2.41+seconds*.6)*r*(.14+progress*.66);
    const sy=r*(1.15+progress*1.35);
    const size=r*(.11+(i%3)*.036);
    ctx.globalAlpha=Math.sin(Math.PI*progress)*.68;
    ctx.drawImage(whiteGlowSprite,sx-size/2,sy-size/2,size,size);
  }
  ctx.restore();
}
function paint(time) {
  sinYaw = Math.sin(yaw); cosYaw = Math.cos(yaw);
  sinPitch = Math.sin(pitch); cosPitch = Math.cos(pitch);
  ctx.clearRect(0,0,width,height);
  ctx.drawImage(dustCanvas, 0, 0, width, height);
  ribbonContext.clearRect(0,0,width,height);
  if (lightsEnabled) {
    const base = project({x:0,y:-3.16,z:0});
    const spread = base.scale * 4.25;
    ctx.globalAlpha = .17;
    ctx.drawImage(starHaloSprite,base.x-spread,base.y-spread*.34,spread*2,spread*.68);
    ctx.globalAlpha = 1;
    drawStrings(time);
    ribbonContext.beginPath();
  }
  const top = project({x:0,y:3.50,z:0});
  drawStar(top.x,top.y,top.scale*.44,time);
  for(const photo of photos) {
    const {p,button,angle,i,bounceAt} = photo;
    const q = project(p);
    const facing = Math.cos(angle + yaw);
    const scale = q.scale / unit;
    const age = (time - bounceAt) / 1000;
    const spring = age >= 0 && age < 1.5 ? Math.exp(-4.3 * age) * Math.sin(age * 23) : 0;
    const squish = reduceMotion.matches ? spring * .05 : spring * .38;
    const hop = !reduceMotion.matches && age >= 0 && age < 1.5
      ? Math.max(0, Math.sin(age * 9)) * Math.exp(-4 * age) * q.scale * .36 : 0;
    const tilt = Math.sin(angle + yaw) * 9 + (reduceMotion.matches ? 0 : 1.2 * Math.sin(time * .0008 + i) + spring * 12);
    // Dim light strands crossing the middle of a portrait during rotation.
    if (lightsEnabled) {
      const w = photo.size*q.scale*(.70+.30*Math.abs(facing))*(1+squish);
      const h = photo.size*q.scale/(1+squish);
      ribbonContext.moveTo(q.x + w*.39,q.y-hop-h*.056);
      ribbonContext.ellipse(q.x,q.y-hop-h*.056,w*.39,h*.335,0,0,TAU);
    }
    button.style.transform = 'translate3d(' + q.x + 'px,' + (q.y-hop) + 'px,0) translate(-50%,-50%) rotate(' + tilt + 'deg) scale(' + (scale * (.70 + .30 * Math.abs(facing)) * (1+squish)) + ',' + (scale / (1+squish)) + ')';
    const depthOrder = Math.round(1000 + q.z * 120);
    if (depthOrder !== photo.depthOrder) {
      button.style.zIndex = String(depthOrder);
      photo.depthOrder = depthOrder;
    }
    const opacity = Math.round((.76 + .24 * (facing + 1) / 2) * 100) / 100;
    if (opacity !== photo.opacity) {
      button.style.opacity = String(opacity);
      photo.opacity = opacity;
    }
  }
  if (lightsEnabled) {
    ribbonContext.save();
    ribbonContext.globalCompositeOperation = 'destination-out';
    ribbonContext.globalAlpha = .83;
    ribbonContext.fill();
    ribbonContext.restore();
  }
  if (snowEnabled) drawSnow(time);
}

function bouncePhoto(i) {
  activePhoto = i;
  photos[i].bounceAt = performance.now();
}
document.querySelector('#bounce').onclick = () => {
  const start = performance.now();
  photos.forEach((photo, i) => { photo.bounceAt = start + i * 17; });
};
document.querySelector('#view-photo').onclick = () => showPhoto(activePhoto);

function showPhoto(i) {
  selected = (i + photos.length) % photos.length;
  full.alt = '第 ' + (selected+1) + ' 张照片';
  full.src = 'photos/' + String(selected+1).padStart(2,'0') + '.jpg?v=' + photoVersion;
  activePhoto = selected;
  count.textContent = String(selected + 1).padStart(2,'0') + ' / ' + photos.length;
  if (!viewer.open) {
    if (viewer.showModal) viewer.showModal();
    else viewer.setAttribute('open','');
  }
}
document.querySelector('#previous').onclick = () => showPhoto(selected-1);
document.querySelector('#next').onclick = () => showPhoto(selected+1);
function closeViewer() {
  if (viewer.close) viewer.close();
  else viewer.removeAttribute('open');
}
document.querySelector('#close').onclick = closeViewer;
viewer.addEventListener('click', e => { if(e.target === viewer) closeViewer(); });
let swipe;
full.addEventListener('touchstart', e => {
  swipe = e.touches.length === 1 ? e.touches[0] : null;
}, {passive:true});
full.addEventListener('touchcancel', () => { swipe = null; });
full.addEventListener('touchend', e => {
  if (!swipe || e.touches.length) return;
  const dx = e.changedTouches[0].clientX - swipe.clientX;
  const dy = e.changedTouches[0].clientY - swipe.clientY;
  if (Math.abs(dx) > 42 && Math.abs(dx) > 1.35*Math.abs(dy)) showPhoto(selected + (dx < 0 ? 1 : -1));
  swipe = null;
}, {passive:true});
viewer.addEventListener('keydown', e => {
  if(e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault(); showPhoto(selected + (e.key === 'ArrowLeft' ? -1 : 1));
  }
});
function changeZoom(factor) { zoom = limit(zoom * factor, .60, 2.5); }
document.querySelector('#smaller').onclick = () => changeZoom(1/1.2);
document.querySelector('#larger').onclick = () => changeZoom(1.2);
document.querySelector('#reset').onclick = () => { yaw = .22; pitch = .12; zoom = 1; };
scene.addEventListener('wheel', e => {
  e.preventDefault();
  const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1);
  changeZoom(Math.exp(-limit(pixels,-450,450)*.0015));
}, {passive:false});
const fingers = new Map();
let pinch = null;
function separation() {
  const [a,b] = fingers.values();
  return Math.max(1, Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY));
}
scene.addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') {
    fingers.set(e.pointerId, e);
    scene.setPointerCapture(e.pointerId);
    if (fingers.size >= 2) {
      drag = null;
      lastTap.index = -1;
      scene.classList.remove('dragging');
      pinch = { distance:separation(), zoom };
      return;
    }
  }
  if(drag || e.button !== 0) return;
  const photo = e.target.closest('.photo');
  drag = { id:e.pointerId, x:e.clientX, y:e.clientY, yaw, pitch, moved:false, photo };
  scene.setPointerCapture(e.pointerId);
});
scene.addEventListener('pointermove', e => {
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, e);
  if (pinch) {
    zoom = limit(pinch.zoom * separation() / pinch.distance, .60, 2.5);
    return;
  }
  if(!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if(Math.hypot(dx,dy)>5) drag.moved = true;
  if(drag.moved) {
    scene.classList.add('dragging'); yaw = drag.yaw + dx * .008;
    pitch = limit(drag.pitch + dy * .0025,-.23,.52);
  }
});
scene.addEventListener('pointerup', e => {
  if(!drag || drag.id !== e.pointerId) return;
  const picked = drag.photo;
  if(!drag.moved && picked) {
    const index = photos.findIndex(p => p.button === picked);
    const now = performance.now();
    bouncePhoto(index);
    if(lastTap.index === index && now-lastTap.time < 380) {
      showPhoto(index);
      lastTap = { index: -1, time: 0 };
    } else lastTap = { index, time: now };
  }
  drag = null; scene.classList.remove('dragging');
});
function releasePointer(e) {
  fingers.delete(e.pointerId);
  if (fingers.size < 2) pinch = null;
  if (drag?.id === e.pointerId) {
    drag = null;
    scene.classList.remove('dragging');
  }
}
for (const event of ['pointerup','pointercancel','lostpointercapture']) scene.addEventListener(event,releasePointer);
const frameInterval = 1000 / 60;
let lastFrame = null;
let nextFrame = 0;
function frame(time) {
  requestAnimationFrame(frame);
  if (viewer.hasAttribute('open') || document.hidden) {
    lastFrame = null;
    nextFrame = 0;
    return;
  }
  // Small timing jitter must not turn a 60 Hz display into a 30 FPS loop.
  if (time < nextFrame - 0.5) return;
  const elapsed = lastFrame === null ? 0 : Math.min(time - lastFrame, 100);
  if (!drag?.moved && !pinch && autoRotate) yaw += elapsed * .00013;
  paint(time);
  lastFrame = time;
  nextFrame += frameInterval;
  if (nextFrame <= time) nextFrame = time + frameInterval;
}
addEventListener('resize', resize);
resize(); paint(0); requestAnimationFrame(frame);

// Play the bundled music-box recording.
const musicButton = document.querySelector('#music');
bgm.volume = 0.55;
let musicRequested = false;
let userMutedMusic = false;
function updateMusicButton() {
  const playing = !bgm.paused;
  musicButton.textContent = playing ? '♫ 关闭配乐' : '♫ 开启配乐';
  musicButton.setAttribute('aria-pressed', String(playing));
}
function startMusic() {
  musicRequested = true;
  musicButton.title = '';
  musicButton.textContent = '♫ 加载中…';
  bgm.play().catch(error => {
    if (userMutedMusic) return;
    musicRequested = false;
    musicButton.textContent = error.name === 'NotAllowedError' ? '♫ 点击配乐' : '♫ 重试配乐';
    musicButton.setAttribute('aria-pressed', 'false');
    musicButton.title = error.name === 'NotAllowedError' ? '点击页面或此按钮开始播放' : '配乐加载失败，请点击重试';
  });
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
  if (!event.target.closest('#music') && !userMutedMusic && !musicRequested && bgm.paused) startMusic();
}
for (const event of ['pointerup','touchend','click','keydown']) {
  document.addEventListener(event, playOnGesture, {capture:true,passive:true});
}
startMusic();
