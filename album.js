'use strict';

const scene = document.querySelector('#scene');
const canvas = document.querySelector('#lights');
const ctx = canvas.getContext('2d');
const dustCanvas = document.createElement('canvas');
const dustContext = dustCanvas.getContext('2d');
const ornaments = document.querySelector('#ornaments');
const viewer = document.querySelector('#viewer');
const full = document.querySelector('#full');
const count = document.querySelector('#count');
const TAU = Math.PI * 2;
const limit = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
const folderPath = (folder, i) => folder + '/' + String(i + 1).padStart(2, '0') + '.jpg';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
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
  const top = small ? 74 : 22, bottom = small ? 145 : 120;
  unit = Math.max(1, Math.min((height - top - bottom) / 8.85, width / 8.6));
  centerY = top + (height - top - bottom) / 2 - unit * 0.15;
  const maxRatio = matchMedia('(pointer: coarse)').matches ? 1.5 : 2;
  const ratio = Math.min(devicePixelRatio || 1, maxRatio);
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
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
function drawStar(x,y,r) {
  ctx.save(); ctx.translate(x,y);
  ctx.beginPath();
  for(let i=0;i<10;i++){
    const a = i*Math.PI/5 - Math.PI/2, len = r * (i%2 ? 0.43 : 1);
    const px = Math.cos(a)*len, py = Math.sin(a)*len;
    if (i === 0) ctx.moveTo(px,py); else ctx.lineTo(px,py);
  }
  ctx.closePath(); ctx.shadowBlur = 20; ctx.shadowColor = '#f1b34c';
  const gold = ctx.createLinearGradient(-r,-r,r,r);
  gold.addColorStop(0,'#fff9cd'); gold.addColorStop(0.55,'#f4c677'); gold.addColorStop(1,'#b97f39');
  ctx.fillStyle = gold; ctx.fill(); ctx.restore();
}
function paint(time) {
  sinYaw = Math.sin(yaw); cosYaw = Math.cos(yaw);
  sinPitch = Math.sin(pitch); cosPitch = Math.cos(pitch);
  ctx.clearRect(0,0,width,height);
  ctx.drawImage(dustCanvas, 0, 0, width, height);
  ctx.lineWidth = Math.max(0.7, unit * zoom * 0.012);
  ctx.strokeStyle = 'rgba(209,175,105,.63)'; ctx.beginPath();
  garland.forEach((p,i) => { const q = project(p); if(i) ctx.lineTo(q.x,q.y); else ctx.moveTo(q.x,q.y); });
  ctx.stroke();
  bulbs.forEach((p,i) => {
    const q = project(p);
    const rad = Math.max(1,q.scale * 0.025);
    ctx.fillStyle = i % 4 === 0 ? '#fff6cb' : '#ecc17f';
    ctx.beginPath(); ctx.arc(q.x,q.y,rad,0,TAU); ctx.fill();
    ctx.fillStyle = 'rgba(251,204,125,.12)';
    ctx.beginPath(); ctx.arc(q.x,q.y,rad*2.7,0,TAU); ctx.fill();
  });
  const top = project({x:0,y:3.50,z:0}); drawStar(top.x,top.y,top.scale*0.34);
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
  full.alt = '信君粥粥相册，第 ' + (selected+1) + ' 张照片';
  full.src = folderPath('photos', selected);
  count.textContent = String(selected + 1).padStart(2,'0') + ' / ' + photos.length;
  if (!viewer.open) viewer.showModal();
}
document.querySelector('#previous').onclick = () => showPhoto(selected-1);
document.querySelector('#next').onclick = () => showPhoto(selected+1);
document.querySelector('#close').onclick = () => viewer.close();
viewer.addEventListener('click', e => { if(e.target === viewer) viewer.close(); });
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
scene.addEventListener('pointerdown', e => {
  if(drag || e.button !== 0) return;
  const photo = e.target.closest('.photo');
  drag = { id:e.pointerId, x:e.clientX, y:e.clientY, yaw, pitch, moved:false, photo };
  scene.setPointerCapture(e.pointerId);
});
scene.addEventListener('pointermove', e => {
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
scene.addEventListener('lostpointercapture', () => { drag = null; scene.classList.remove('dragging'); });
const frameInterval = 1000 / 60;
let lastFrame = null;
let nextFrame = 0;
function frame(time) {
  requestAnimationFrame(frame);
  if (viewer.open || document.hidden) {
    lastFrame = null;
    nextFrame = 0;
    return;
  }
  // Small timing jitter must not turn a 60 Hz display into a 30 FPS loop.
  if (time < nextFrame - 0.5) return;
  const elapsed = lastFrame === null ? 0 : Math.min(time - lastFrame, 100);
  if (!drag?.moved && autoRotate) yaw += elapsed * .00013;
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
function updateMusicButton() {
  const playing = !bgm.paused;
  musicButton.textContent = playing ? '♫ 关闭配乐' : '♫ 开启配乐';
  musicButton.setAttribute('aria-pressed', String(playing));
}
musicButton.onclick = async () => {
  musicButton.disabled = true;
  musicButton.title = '';
  try {
    if (bgm.paused) await bgm.play();
    else bgm.pause();
  } catch (error) {
    musicButton.textContent = '♫ 重试配乐';
    musicButton.setAttribute('aria-pressed', 'false');
    musicButton.title = '配乐加载失败，请确认 music.wav 已上传到网页同一目录。';
  } finally { musicButton.disabled = false; }
};
bgm.addEventListener('play', updateMusicButton);
bgm.addEventListener('pause', updateMusicButton);
bgm.addEventListener('error', () => {
  musicButton.textContent = '♫ 重试配乐';
  musicButton.setAttribute('aria-pressed', 'false');
  musicButton.title = '配乐加载失败，请确认 music.wav 已上传到网页同一目录。';
});
