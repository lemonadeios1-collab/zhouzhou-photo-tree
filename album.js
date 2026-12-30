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
  {name:'祖母绿香槟', skyTop:'#040712',skyMid:'#0a1824',accent:'#ffdf7d',secondary:'#2ce09b',star:'#fff6c4',emissive:'#ffcf54',jewels:['#ffdf7d','#72ebba','#f4937a','#fff7eb']},
  {name:'棱镜极光',skyTop:'#05061a',skyMid:'#121538',accent:'#6ee2ff',secondary:'#a366ff',star:'#f0f9ff',emissive:'#818cf8',jewels:['#38bdf8','#c084fc','#ff6ea8','#2dd4bf']},
  {name:'绯红鎏金',skyTop:'#10050b',skyMid:'#230c18',accent:'#fbd271',secondary:'#e63956',star:'#fff3cc',emissive:'#f5b841',jewels:['#fbd271','#ff5c77','#f49368','#fff3df']},
  {name:'樱花粉钻',skyTop:'#0f091a',skyMid:'#211532',accent:'#ffa8cb',secondary:'#b598ff',star:'#fff5fa',emissive:'#f9a8d4',jewels:['#f472b6','#c084fc','#fde68a','#ffffff']},
  {name:'北欧冰川',skyTop:'#030c1a',skyMid:'#0b213b',accent:'#5eead4',secondary:'#5ec8ff',star:'#f0f9ff',emissive:'#5eead4',jewels:['#38bdf8','#2dd4bf','#e0f2fe','#fde68a']},
  {name:'京都落日',skyTop:'#100906',skyMid:'#24150e',accent:'#ffe57f',secondary:'#e65c35',star:'#fff7d6',emissive:'#f59e0b',jewels:['#fb923c','#facc15','#4ade80','#fff5e0']}
];
let paletteIndex = 0;
let palette = palettes[0];
let bulbSprite, starHaloSprite;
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
const lightOrnaments = Array.from({length: 28}, (_, i) => {
  const tier = Math.floor(i / 4);
  const angle = (i % 4) * TAU / 4 + tier * .73 + .38;
  const element = document.createElement('span');
  element.className = 'tree-bulb';
  element.setAttribute('aria-hidden', 'true');
  element.style.setProperty('--bulb-delay', -(i % 9) * .41 + 's');
  ornaments.append(element);
  return {element, p: cone(3.30 - tier * .432, -2.96 + tier * .86, angle), size: .235 - tier * .009, depthOrder: null};
});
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
  lightOrnaments.forEach(({element},i) => {
    const color = palette.jewels[i % palette.jewels.length];
    element.style.setProperty('--bulb-highlight','#fffef5');
    element.style.setProperty('--bulb-color',color);
    element.style.setProperty('--bulb-shade',color);
    element.style.setProperty('--bulb-glow',color + 'b8');
  });
  bulbSprite = makeGlowSprite(palette.accent);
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
  lightOrnaments.forEach(({element,size}) => {
    element.style.width = element.style.height = unit * size + 'px';
  });
}

const garland = [], bulbs = [];
for (let i = 0; i <= 240; i++) {
  const t = i / 240;
  const p = cone(3.30 * (1 - t) + 0.06, -3.13 + t * 6.40, t * TAU * 7.35);
  garland.push(p);
  if (i % 2 === 0) bulbs.push(p);
}
const dust = Array.from({length: 100}, (_, i) => ({
  x: ((i * 0.618034 + 0.12) % 1), y: ((i * 0.754878 + 0.31) % 1),
  radius: 0.48 + (i % 4) * 0.32
}));
function drawStar(x,y,r,time) {
  const seconds = reduceMotion.matches ? 0 : time / 1000;
  ctx.save(); ctx.translate(x,y);
  const pulse = 1 + Math.sin(seconds * 3.4) * .06;
  ctx.globalAlpha = .40;
  ctx.drawImage(starHaloSprite,-r*4*pulse,-r*4*pulse,r*8*pulse,r*8*pulse);
  ctx.globalAlpha = .68;
  ctx.drawImage(whiteGlowSprite,-r*4.8,-r*.34,r*9.6,r*.68);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = palette.accent; ctx.lineWidth = Math.max(.8,r*.028);
  ctx.shadowBlur = 8; ctx.shadowColor = palette.emissive;
  ctx.beginPath();
  ctx.ellipse(0,0,r*1.43,r*(.76+Math.sin(seconds*.9)*.30),seconds*.48,0,TAU);
  ctx.stroke();
  ctx.strokeStyle = '#fff9e8';
  ctx.beginPath();
  ctx.ellipse(0,0,r*1.17,r*.72,-seconds*.68+.7,0,TAU);
  ctx.stroke();
  ctx.shadowBlur = 0;
  const halfWidth = r * (.76 + Math.cos(seconds*.78)*.14);
  const vertices = [[0,-r*1.40],[halfWidth,0],[0,r*1.40],[-halfWidth,0]];
  const facets = ['#fffffa',palette.star,'#d8dcd8','#fffdf4'];
  for (let i=0;i<4;i++) {
    const a=vertices[i], b=vertices[(i+1)%4];
    ctx.fillStyle=facets[i];
    ctx.beginPath(); ctx.moveTo(r*.03,-r*.04); ctx.lineTo(a[0],a[1]); ctx.lineTo(b[0],b[1]); ctx.closePath(); ctx.fill();
  }
  // Glitter trails descend from the star into the top of the tree.
  for (let i=0;i<32;i++) {
    const progress=(i*.618034+seconds*.36)%1;
    const sx=Math.sin(i*2.41+seconds)*r*(.10+progress*.34);
    const sy=r*(1.45+progress*1.65);
    const size=r*(.10+(i%3)*.025);
    ctx.globalAlpha=(1-progress)*.9;
    ctx.drawImage(whiteGlowSprite,sx-size/2,sy-size/2,size,size);
  }
  ctx.restore();
}
function paint(time) {
  sinYaw = Math.sin(yaw); cosYaw = Math.cos(yaw);
  sinPitch = Math.sin(pitch); cosPitch = Math.cos(pitch);
  ctx.clearRect(0,0,width,height);
  ctx.drawImage(dustCanvas, 0, 0, width, height);
  ctx.beginPath();
  garland.forEach((p,i) => { const q = project(p); if(i) ctx.lineTo(q.x,q.y); else ctx.moveTo(q.x,q.y); });
  ctx.lineWidth = Math.max(4,unit * zoom * .13);
  ctx.strokeStyle = palette.accent + '20';
  ctx.stroke();
  ctx.lineWidth = Math.max(2,unit * zoom * .052);
  ctx.strokeStyle = palette.accent + '88';
  ctx.stroke();
  ctx.lineWidth = Math.max(1,unit * zoom * .018);
  ctx.strokeStyle = '#fff9dfee';
  ctx.stroke();
  ribbonContext.clearRect(0,0,width,height);
  if (lightsEnabled) {
    ribbonContext.beginPath();
    let connected = false;
    for (const point of garland) {
      const q = project(point);
      if (q.z <= 0) { connected = false; continue; }
      if (connected) ribbonContext.lineTo(q.x,q.y);
      else ribbonContext.moveTo(q.x,q.y);
      connected = true;
    }
    ribbonContext.lineWidth = Math.max(4,unit * zoom * .10);
    ribbonContext.strokeStyle = palette.accent + '28';
    ribbonContext.stroke();
    ribbonContext.lineWidth = Math.max(2,unit * zoom * .040);
    ribbonContext.strokeStyle = palette.accent + '99';
    ribbonContext.stroke();
    ribbonContext.lineWidth = Math.max(.8,unit * zoom * .014);
    ribbonContext.strokeStyle = '#fffdf4d9';
    ribbonContext.stroke();
    for (const point of bulbs) {
      const q = project(point);
      if (q.z <= 0) continue;
      const size = Math.max(8,q.scale * .22);
      ribbonContext.drawImage(bulbSprite,q.x-size/2,q.y-size/2,size,size);
    }
  }
  if (lightsEnabled) bulbs.forEach((p,i) => {
    const q = project(p);
    const size = Math.max(9,q.scale * .28);
    ctx.globalAlpha = reduceMotion.matches ? .9 : .88 + Math.sin(time*.0017+i*.5)*.12;
    ctx.drawImage(i%4 === 0 ? whiteGlowSprite : bulbSprite,q.x-size/2,q.y-size/2,size,size);
  });
  ctx.globalAlpha = 1;
  const top = project({x:0,y:3.50,z:0}); drawStar(top.x,top.y,top.scale*.44,time);
  for (const light of lightOrnaments) {
    const q = project(light.p);
    light.element.style.transform = 'translate3d(' + q.x + 'px,' + q.y + 'px,0) translate(-50%,-50%) scale(' + q.scale / unit + ')';
    const depthOrder = Math.round(1000 + q.z * 120);
    if (depthOrder !== light.depthOrder) {
      light.element.style.zIndex = String(depthOrder);
      light.depthOrder = depthOrder;
    }
  }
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
const bgm = document.querySelector('#bgm');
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
