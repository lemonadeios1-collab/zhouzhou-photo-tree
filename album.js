'use strict';

const scene = document.querySelector('#scene');
const canvas = document.querySelector('#lights');
const ctx = canvas.getContext('2d');
const ornaments = document.querySelector('#ornaments');
const viewer = document.querySelector('#viewer');
const full = document.querySelector('#full');
const count = document.querySelector('#count');
const TAU = Math.PI * 2;
const limit = THREE.MathUtils.clamp;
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
  return new THREE.Vector3(radius * Math.sin(angle), y, radius * Math.cos(angle));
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
    const img = new Image();
    img.alt = ''; img.draggable = false; img.src = folderPath('thumbs', i);
    button.append(img);
    button.addEventListener('click', e => { if (e.detail === 0) bouncePhoto(i); });
    ornaments.append(button);
    photos.push({ button, i, p: cone(r, y, angle), angle, size: 0.99 - level * 0.038, bounceAt: -10000 });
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
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  photos.forEach(({button,size}) => {
    button.style.width = unit * size + 'px';
    button.style.height = unit * size * 1.06 + 'px';
    button.style.setProperty('--edge', Math.max(1, unit * size * 0.042) + 'px');
  });
}

const garland = [], bulbs = [];
for (let i = 0; i <= 500; i++) {
  const t = i / 500;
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
  for (const d of dust) {
    ctx.fillStyle = 'rgba(231,222,178,' + (0.16 + d.radius * 0.2) + ')';
    ctx.beginPath(); ctx.arc(d.x*width,d.y*height,d.radius,0,TAU); ctx.fill();
  }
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
  for(const {p,button,angle,i,bounceAt} of photos) {
    const q = project(p);
    const facing = Math.cos(angle + yaw);
    const scale = q.scale / unit;
    const age = (time - bounceAt) / 1000;
    const spring = age >= 0 && age < 1.5 ? Math.exp(-4.3 * age) * Math.sin(age * 23) : 0;
    const squish = reduceMotion.matches ? spring * .05 : spring * .38;
    const hop = !reduceMotion.matches && age >= 0 && age < 1.5
      ? Math.max(0, Math.sin(age * 9)) * Math.exp(-4 * age) * q.scale * .36 : 0;
    const tilt = Math.sin(angle + yaw) * 9 + (reduceMotion.matches ? 0 : 1.2 * Math.sin(time * .0008 + i) + spring * 12);
    button.style.transform = 'translate(' + q.x + 'px,' + (q.y-hop) + 'px) translate(-50%,-50%) rotate(' + tilt + 'deg) scale(' + (scale * (.70 + .30 * Math.abs(facing)) * (1+squish)) + ',' + (scale / (1+squish)) + ')';
    button.style.zIndex = String(Math.round(1000 + q.z * 120));
    button.style.opacity = String(.76 + .24 * (facing + 1) / 2);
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
let lastFrame = 0;
function frame(time) {
  if(!viewer.open && time-lastFrame >= 30) {
    if(!drag?.moved && autoRotate) yaw += Math.min(time-lastFrame,100)*.00013;
    paint(time); lastFrame = time;
  }
  requestAnimationFrame(frame);
}
addEventListener('resize', resize);
resize(); paint(0); requestAnimationFrame(frame);

// Original music-box melody. Synthesis keeps playback available offline.
const musicButton = document.querySelector('#music');
const melody = [
  [76,1],[79,1],[81,1],[79,1],[76,2],[74,1],[72,1],
  [74,1],[76,1],[79,2],[76,2],[72,2],
  [76,1],[79,1],[84,1],[83,1],[81,2],[79,1],[76,1],
  [74,2],[72,2],[71,2],[67,2],
  [69,1],[72,1],[76,2],[79,1],[76,1],[74,2],
  [72,1],[74,1],[76,2],[74,2],[71,2],
  [72,1],[76,1],[79,1],[84,1],[83,2],[79,2],
  [76,2],[74,2],[72,4]
];
const chords = [[48,55,60,64],[53,57,60,65],[45,52,57,60],[43,50,55,59]];
let musicContext = null, musicTimer = null;

function chime(context, output, midi, at, duration, volume) {
  const frequency = 440 * Math.pow(2,(midi-69)/12);
  for (const [ratio,level] of [[1,1],[2,.24],[3,.06]]) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency * ratio;
    envelope.gain.setValueAtTime(0,at);
    envelope.gain.linearRampToValueAtTime(volume * level,at+.012);
    envelope.gain.exponentialRampToValueAtTime(.0001,at+duration);
    oscillator.connect(envelope); envelope.connect(output);
    oscillator.start(at); oscillator.stop(at+duration+.04);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }
}
async function startMusic() {
  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  if(!AudioEngine) throw new Error('此浏览器暂不支持配乐');
  const context = new AudioEngine();
  musicContext = context;
  await context.resume();
  const master = context.createGain();
  master.gain.value = .48;
  const compressor = context.createDynamicsCompressor();
  master.connect(compressor); compressor.connect(context.destination);
  // A quiet stereo echo gives the bell notes a soft, spacious tail.
  const delay = context.createDelay(1);
  const echo = context.createGain();
  delay.delayTime.value = .32; echo.gain.value = .18;
  master.connect(delay); delay.connect(echo); echo.connect(compressor);
  const beat = .55;
  let nextNote = context.currentTime + .08, noteIndex = 0;
  let nextChord = nextNote, chordIndex = 0;
  function schedule() {
    if(context.state !== 'running') return;
    const now = context.currentTime;
    nextNote = Math.max(nextNote, now);
    nextChord = Math.max(nextChord, now);
    while(nextNote < now+.3) {
      const [note,beats] = melody[noteIndex++ % melody.length];
      chime(context,master,note,nextNote,Math.max(1.2,beats*beat),.13);
      nextNote += beats*beat;
    }
    while(nextChord < now+.3) {
      const chord = chords[chordIndex++ % chords.length];
      chord.forEach((note,i) => chime(context,master,note,nextChord+i*.10,3.4,.045));
      nextChord += beat*8;
    }
  }
  schedule(); musicTimer = setInterval(schedule,100);
}
musicButton.onclick = async () => {
  musicButton.disabled = true;
  try {
    if(musicContext) {
      clearInterval(musicTimer);
      await musicContext.close(); musicContext = null;
      musicButton.textContent = '♫ 开启配乐';
      musicButton.setAttribute('aria-pressed','false');
    } else {
      await startMusic();
      musicButton.textContent = '♫ 关闭配乐';
      musicButton.setAttribute('aria-pressed','true');
    }
  } catch(error) {
    clearInterval(musicTimer);
    if(musicContext && musicContext.state !== 'closed') await musicContext.close();
    musicContext = null;
    musicButton.textContent = '♫ 重试配乐';
    musicButton.title = error.message;
    musicButton.setAttribute('aria-pressed','false');
  } finally { musicButton.disabled = false; }
};
document.addEventListener('visibilitychange', () => {
  if(!musicContext) return;
  const operation = document.hidden ? musicContext.suspend() : musicContext.resume();
  operation.catch(() => {});
});
