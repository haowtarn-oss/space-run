/* =========================================================
   MINI RUNNER GAME
   โครงสร้างไฟล์: HTML + CSS + JavaScript (Canvas 2D)
   ========================================================= */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// ทำให้ canvas คมชัดบนจอ retina และปรับตามขนาดจริงของกล่อง
function resizeCanvas(){
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * devicePixelRatio;
  canvas.height = rect.height * devicePixelRatio;
  ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0);
}
window.addEventListener('resize', resizeCanvas);

// ----- UI Elements -----
const overlay   = document.getElementById('overlay');
const startBtn  = document.getElementById('startBtn');
const jumpBtn   = document.getElementById('jumpBtn');
const muteBtn   = document.getElementById('muteBtn');
const scoreVal  = document.getElementById('scoreVal');
const timeVal   = document.getElementById('timeVal');
const livesBox  = document.getElementById('lives');

// ----- Game State -----
let W, H;                 // ขนาด logical ของสนาม (ไม่ใช่ pixel จริง)
let groundY;
let running = false;
let gameOverFlag = false;

let score = 0;
let lives = 3;
let timeLeft = 60;        // เวลาการเล่น (วินาที)
let invincible = false;   // กันโดนซ้ำทันทีหลังชน

let player, obstacles, clouds, birds, stars;
let lastFrameTime = 0;
let timerIntervalId = null;
let obstacleTimeoutId = null;
let bgSpawnTimeoutId = null;

/* =========================================================
   1) SOUND SYSTEM
   ใช้ Web Audio API สร้างเสียงเอง (ไม่ต้องพึ่งไฟล์เสียงภายนอก)
   - เสียงพื้นหลัง (background drone loop)
   - เสียงเอฟเฟค: กระโดด / ชนสิ่งกีดขวาง / เกมจบ
   ========================================================= */
let audioCtx = null;
let muted = false;
let bgMusicNodes = null;

function ensureAudio(){
  if(!audioCtx){
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if(audioCtx.state === 'suspended') audioCtx.resume();
}

// เสียงเอฟเฟคสั้น ๆ แบบ synth (ไม่ใช้ไฟล์ mp3)
function playTone(freq, duration, type='sine', volume=0.25, startDelay=0){
  if(muted) return;
  ensureAudio();
  const t0 = audioCtx.currentTime + startDelay;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  gain.gain.setValueAtTime(volume, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

function sfxJump(){
  playTone(520, 0.12, 'square', 0.2);
  playTone(760, 0.10, 'square', 0.15, 0.05);
}
function sfxHit(){
  playTone(160, 0.25, 'sawtooth', 0.3);
}
function sfxGameOver(){
  playTone(440, 0.15, 'triangle', 0.25);
  playTone(330, 0.15, 'triangle', 0.25, 0.15);
  playTone(220, 0.3, 'triangle', 0.25, 0.30);
}
function sfxPass(){
  playTone(900, 0.08, 'sine', 0.12);
}

// เพลงพื้นหลังแบบ loop ง่าย ๆ (สองโน้ตสลับกันเบา ๆ)
function startBgMusic(){
  if(muted) return;
  ensureAudio();
  stopBgMusic();
  const notes = [220, 277, 330, 277];
  let i = 0;
  const gain = audioCtx.createGain();
  gain.gain.value = 0.05;
  gain.connect(audioCtx.destination);

  const id = setInterval(()=>{
    if(muted || !running) return;
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = notes[i % notes.length];
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.05, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.4);
    osc.connect(g).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.4);
    i++;
  }, 450);

  bgMusicNodes = { intervalId: id, gain };
}
function stopBgMusic(){
  if(bgMusicNodes){
    clearInterval(bgMusicNodes.intervalId);
    bgMusicNodes = null;
  }
}
muteBtn.addEventListener('click', ()=>{
  muted = !muted;
  muteBtn.textContent = muted ? '🔇' : '🔊';
  if(muted) stopBgMusic(); else if(running) startBgMusic();
});


/* =========================================================
   2) FUNCTION: สุ่มเวลาการออกของอุปสรรค (ไม่เท่ากันในแต่ละครั้ง)
   ใช้ setTimeout วนซ้ำแบบ recursive โดยสุ่มช่วงเวลาใหม่ทุกครั้ง
   ========================================================= */
function scheduleNextObstacle(){
  if(!running) return;

  // สุ่มช่วงเวลาระหว่าง 900ms - 2200ms (ปรับความยากได้ตรงนี้)
  const minGap = 900;
  const maxGap = 2200;
  const nextDelay = Math.random() * (maxGap - minGap) + minGap;

  obstacleTimeoutId = setTimeout(()=>{
    spawnObstacle();
    scheduleNextObstacle(); // เรียกตัวเองซ้ำ เพื่อสุ่มเวลาใหม่ไปเรื่อย ๆ
  }, nextDelay);
}

function spawnObstacle(){
  // สุ่มประเภทอุปสรรค: อุกกาบาตก้อนเล็ก (เตี้ย ต้องกระโดด) หรือ เสาสัญญาณ/เศษยานอวกาศ (สูงกว่านิดหน่อย)
  const types = [
    { w: 28, h: 30, color:'#8a7866', type:'asteroid' },
    { w: 22, h: 48, color:'#6f7b8c', type:'debris' },
  ];
  const t = types[Math.floor(Math.random() * types.length)];
  obstacles.push({
    x: W + 20,
    y: groundY - t.h,
    w: t.w,
    h: t.h,
    color: t.color,
    type: t.type,
    rot: Math.random() * Math.PI * 2, // หมุนสุ่มให้อุกกาบาตแต่ละก้อนดูไม่เหมือนกัน
    passed: false
  });
}

/* สุ่มเวลาสำหรับของตกแต่งพื้นหลัง (ดาวเคราะห์/ยานบิน) ใช้แนวคิดฟังก์ชันสุ่มเดียวกัน */
function scheduleNextBgItem(){
  if(!running) return;
  const delay = Math.random() * 2500 + 1500; // 1.5s - 4s
  bgSpawnTimeoutId = setTimeout(()=>{
    if(Math.random() < 0.6){
      spawnCloud();
    } else {
      spawnBird();
    }
    scheduleNextBgItem();
  }, delay);
}
function spawnCloud(){
  // ดาวเคราะห์ลอยผ่านพื้นหลัง (เดิมคือก้อนเมฆ)
  const y = 20 + Math.random() * 60;
  const scale = 0.7 + Math.random() * 0.8;
  const colorOptions = ['#e08a4f', '#7fb0d9', '#c76b9c', '#8fbf7f'];
  const color = colorOptions[Math.floor(Math.random() * colorOptions.length)];
  clouds.push({ x: W + 40, y, scale, speed: 0.4 + Math.random()*0.3, color });
}
function spawnBird(){
  // ยานบินเล็ก ๆ (UFO) บินผ่านพื้นหลัง (เดิมคือนก)
  const y = 30 + Math.random() * 90;
  birds.push({ x: W + 40, y, speed: 1.8 + Math.random()*1.2, wing: 0 });
}

/* สุ่มตำแหน่งดวงดาว สร้างครั้งเดียวตอนเริ่มเกมแต่ละรอบ */
function generateStars(){
  const arr = [];
  const count = 80;
  for(let i = 0; i < count; i++){
    arr.push({
      x: Math.random() * W,
      y: Math.random() * (groundY - 10),
      r: Math.random() * 1.6 + 0.4,
      twinkle: Math.random() * Math.PI * 2
    });
  }
  return arr;
}


/* =========================================================
   3) FUNCTION: จับเวลา 60 วินาที -> จบเกมและสรุปคะแนน
   ========================================================= */
function startTimer(){
  timeLeft = 60;
  timeVal.textContent = timeLeft;
  timerIntervalId = setInterval(()=>{
    timeLeft--;
    timeVal.textContent = timeLeft;
    if(timeLeft <= 0){
      clearInterval(timerIntervalId);
      endGame('time'); // จบเกมเพราะหมดเวลา
    }
  }, 1000);
}
function stopTimer(){
  if(timerIntervalId) clearInterval(timerIntervalId);
}


/* =========================================================
   4) FUNCTION: นับจำนวนชีวิต (3 ชีวิต)
   เมื่อชนอุปสรรค -> เสียชีวิต 1 หน่วย, ถ้าหมดชีวิต -> จบเกมทันที
   หลังจบเกม (หมดชีวิต หรือ หมดเวลา) จะเล่นซ้ำไม่ได้จนกว่าจะรีเฟรช/เปิดไฟล์ใหม่
   ========================================================= */
function loseLife(){
  if(invincible || !running) return;
  lives--;
  updateLivesUI();
  sfxHit();

  if(lives <= 0){
    endGame('lives'); // หมดชีวิต -> จบเกม
    return;
  }
  // กันโดนซ้ำทันที 1.2 วินาที + กระพริบตัวละคร
  invincible = true;
  setTimeout(()=>{ invincible = false; }, 1200);
}
function updateLivesUI(){
  const hearts = livesBox.querySelectorAll('span');
  hearts.forEach((h, idx)=>{
    h.style.visibility = idx < lives ? 'visible' : 'hidden';
  });
}


/* =========================================================
   Player (ตัวละครวิ่ง) - วาดด้วย canvas shapes ล้วน ๆ (ไม่ใช้รูปภายนอก)
   ========================================================= */
function createPlayer(){
  return {
    x: 60,
    y: 0,
    w: 34,
    h: 42,
    vy: 0,
    onGround: true,
    runFrame: 0,
    frameTimer: 0
  };
}
const GRAVITY = 1600;   // px/s^2
const JUMP_VELOCITY = -620;

function jump(){
  if(!running) return;
  if(player.onGround){
    player.vy = JUMP_VELOCITY;
    player.onGround = false;
    sfxJump();
  }
}

/* =========================================================
   INIT / RESET
   ========================================================= */
function initGame(){
  resizeCanvas();
  const rect = canvas.getBoundingClientRect();
  W = rect.width;
  H = rect.height;
  groundY = H - 50;

  player = createPlayer();
  player.y = groundY - player.h;

  obstacles = [];
  clouds = [];
  birds = [];
  stars = generateStars();

  score = 0;
  lives = 3;
  timeLeft = 60;
  invincible = false;
  gameOverFlag = false;

  scoreVal.textContent = score;
  timeVal.textContent = timeLeft;
  updateLivesUI();
}

function startGame(){
  initGame();
  running = true;
  overlay.classList.add('hidden');
  lastFrameTime = performance.now();

  scheduleNextObstacle();
  scheduleNextBgItem();
  startTimer();
  startBgMusic();

  requestAnimationFrame(loop);
}

function endGame(reason){
  running = false;
  gameOverFlag = true;
  stopTimer();
  stopBgMusic();
  clearTimeout(obstacleTimeoutId);
  clearTimeout(bgSpawnTimeoutId);
  sfxGameOver();

  const title = reason === 'time' ? 'หมดเวลา!' : 'หมดชีวิต!';
  overlay.innerHTML = `
    <h1>${title}</h1>
    <p>คะแนนของคุณ: <b style="color:#ffcf3f;font-size:1.3em">${score}</b></p>
    <p>เล่นได้ครบ 3 ชีวิตแล้ว หากต้องการเล่นใหม่ กรุณาเปิดไฟล์นี้ใหม่อีกครั้ง<br>(รีเฟรชหน้าเว็บ)</p>
  `;
  overlay.classList.remove('hidden');
}


/* =========================================================
   GAME LOOP
   ========================================================= */
function loop(now){
  if(!running) return;
  const dt = Math.min((now - lastFrameTime) / 1000, 0.05); // วินาที, กันกระตุกหากสลับแท็บ
  lastFrameTime = now;

  update(dt);
  draw();

  requestAnimationFrame(loop);
}

function update(dt){
  // --- Player physics ---
  player.vy += GRAVITY * dt;
  player.y += player.vy * dt;
  if(player.y + player.h >= groundY){
    player.y = groundY - player.h;
    player.vy = 0;
    player.onGround = true;
  }
  if(player.onGround){
    player.frameTimer += dt;
    if(player.frameTimer > 0.1){
      player.frameTimer = 0;
      player.runFrame = (player.runFrame + 1) % 2;
    }
  }

  // --- Obstacles ---
  const speed = 260; // px/s ความเร็วฉาก
  for(let i = obstacles.length - 1; i >= 0; i--){
    const o = obstacles[i];
    o.x -= speed * dt;

    // ตรวจชน (AABB collision)
    if(!invincible && rectsOverlap(player, o)){
      loseLife();
    }
    // ผ่านสิ่งกีดขวางไปแล้ว -> ได้คะแนน
    if(!o.passed && o.x + o.w < player.x){
      o.passed = true;
      score += 10;
      scoreVal.textContent = score;
      sfxPass();
    }
    if(o.x + o.w < -20) obstacles.splice(i, 1);
  }

  // --- Clouds & Birds (พื้นหลัง) ---
  clouds.forEach(c => c.x -= c.speed * 20 * dt);
  clouds = clouds.filter(c => c.x > -100);

  birds.forEach(b => { b.x -= b.speed * 20 * dt; b.wing += dt * 10; });
  birds = birds.filter(b => b.x > -60);

  // คะแนนสะสมตามเวลาที่รอด (เพิ่มเรื่อย ๆ)
  score += Math.round(dt * 5);
  scoreVal.textContent = score;
}

function rectsOverlap(a, b){
  const pad = 6; // ลด hitbox เล็กน้อยให้เกมเล่นสนุกขึ้น
  return (
    a.x + pad < b.x + b.w &&
    a.x + a.w - pad > b.x &&
    a.y + pad < b.y + b.h &&
    a.y + a.h - pad > b.y
  );
}


/* =========================================================
   DRAW
   ========================================================= */
function draw(){
  ctx.clearRect(0,0,W,H);

  drawSky();
  drawStars();
  clouds.forEach(drawCloud);
  birds.forEach(drawBird);
  drawGround();
  obstacles.forEach(drawObstacle);
  drawPlayer();
}

function drawSky(){
  // ท้องฟ้าอวกาศไล่สีจากดำสนิทด้านบนไปม่วงเข้มด้านล่าง
  const grad = ctx.createLinearGradient(0,0,0,H);
  grad.addColorStop(0, '#05060f');
  grad.addColorStop(0.6, '#141033');
  grad.addColorStop(1, '#2b1d4a');
  ctx.fillStyle = grad;
  ctx.fillRect(0,0,W,H);
}

function drawStars(){
  const t = performance.now() / 1000;
  ctx.save();
  stars.forEach(s=>{
    const twinkle = 0.5 + 0.5 * Math.sin(t * 2 + s.twinkle);
    ctx.globalAlpha = 0.3 + twinkle * 0.7;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI*2);
    ctx.fill();
  });
  ctx.restore();
}

function drawGround(){
  // พื้นผิวดวงจันทร์ สีเทาเข้ม มีหลุมอุกกาบาตเล็ก ๆ
  ctx.fillStyle = '#4a4a55';
  ctx.fillRect(0, groundY, W, H - groundY);
  ctx.fillStyle = '#6a6a78';
  ctx.fillRect(0, groundY, W, 6);

  // หลุมอุกกาบาตแบบ static (ตำแหน่งคงที่ ไม่สุ่มใหม่ทุกเฟรม)
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  for(let i = 0; i < 10; i++){
    const cx = (i * 137) % W;
    const cy = groundY + 14 + (i % 3) * 8;
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI*2);
    ctx.fill();
  }
}

function drawCloud(c){
  // ดาวเคราะห์สีสันสดใสลอยผ่านพื้นหลัง (เดิมคือก้อนเมฆ)
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.scale(c.scale, c.scale);

  ctx.fillStyle = c.color || '#e08a4f';
  ctx.beginPath();
  ctx.arc(0, 0, 16, 0, Math.PI*2);
  ctx.fill();

  // วงแหวนรอบดาวเคราะห์
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(0, 0, 26, 8, -0.3, 0, Math.PI*2);
  ctx.stroke();

  ctx.restore();
}

function drawBird(b){
  // ยานบิน UFO เล็ก ๆ บินผ่านพื้นหลัง (เดิมคือรูปนก)
  const bob = Math.sin(b.wing) * 3;
  ctx.save();
  ctx.translate(b.x, b.y + bob);

  // ตัวจานบิน
  ctx.fillStyle = '#9fb4c7';
  ctx.beginPath();
  ctx.ellipse(0, 0, 14, 5, 0, 0, Math.PI*2);
  ctx.fill();

  // โดมกระจก
  ctx.fillStyle = 'rgba(140,220,255,0.8)';
  ctx.beginPath();
  ctx.arc(0, -4, 6, Math.PI, 0);
  ctx.fill();

  // แสงใต้ยาน
  ctx.fillStyle = 'rgba(255,255,150,0.6)';
  ctx.beginPath();
  ctx.arc(0, 4, 3, 0, Math.PI*2);
  ctx.fill();

  ctx.restore();
}

function drawObstacle(o){
  ctx.save();
  ctx.translate(o.x + o.w/2, o.y + o.h/2);
  ctx.rotate(o.rot || 0);

  if(o.type === 'debris'){
    // เศษเสาสัญญาณ/ซากยานอวกาศ ทรงสี่เหลี่ยมยาว
    ctx.fillStyle = o.color;
    ctx.fillRect(-o.w/2, -o.h/2, o.w, o.h);
    ctx.fillStyle = '#3d444f';
    ctx.fillRect(-o.w/2, -o.h/2, o.w, 8);
    ctx.fillRect(-o.w/2, o.h/2 - 8, o.w, 8);
  } else {
    // อุกกาบาตทรงหลายเหลี่ยมไม่สม่ำเสมอ
    ctx.fillStyle = o.color;
    ctx.beginPath();
    const points = 7;
    for(let i = 0; i < points; i++){
      const angle = (i / points) * Math.PI * 2;
      const radiusVariation = 0.7 + ((i % 3) * 0.15);
      const rx = (o.w/2) * radiusVariation;
      const ry = (o.h/2) * radiusVariation;
      const px = Math.cos(angle) * rx;
      const py = Math.sin(angle) * ry;
      if(i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // จุดหลุมบนอุกกาบาต
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.arc(-o.w*0.1, -o.h*0.05, 2.5, 0, Math.PI*2);
    ctx.arc(o.w*0.15, o.h*0.1, 2, 0, Math.PI*2);
    ctx.fill();
  }

  ctx.restore();
}

function drawPlayer(){
  ctx.save();
  if(invincible && Math.floor(performance.now()/100) % 2 === 0){
    ctx.globalAlpha = 0.35; // กระพริบตอนอมตะชั่วคราว
  }
  const { x, y, w, h } = player;

  // ไอพ่นจากถังออกซิเจน (แสดงเฉพาะตอนกระโดด)
  if(!player.onGround){
    ctx.fillStyle = 'rgba(140,200,255,0.7)';
    ctx.beginPath();
    ctx.moveTo(x + w*0.25, y + h);
    ctx.lineTo(x + w*0.5, y + h + 10 + Math.random()*4);
    ctx.lineTo(x + w*0.75, y + h);
    ctx.closePath();
    ctx.fill();
  }

  // ถังออกซิเจนหลัง
  ctx.fillStyle = '#7d8a99';
  ctx.fillRect(x + w*0.05, y + h*0.4, w*0.18, h*0.45);

  // ตัวชุดอวกาศ
  ctx.fillStyle = '#eef2f5';
  ctx.fillRect(x + w*0.1, y + h*0.32, w*0.8, h*0.5);

  // แถบสีส้มสะท้อนแสงที่ตัว
  ctx.fillStyle = '#ff8a3d';
  ctx.fillRect(x + w*0.1, y + h*0.55, w*0.8, h*0.08);

  // ขา (สลับเฟรมตอนวิ่ง)
  ctx.fillStyle = '#d5dbe0';
  if(player.onGround){
    if(player.runFrame === 0){
      ctx.fillRect(x + 2, y + h, w*0.3, 6);
      ctx.fillRect(x + w - w*0.3 - 2, y + h - 4, w*0.3, 6);
    } else {
      ctx.fillRect(x + 2, y + h - 4, w*0.3, 6);
      ctx.fillRect(x + w - w*0.3 - 2, y + h, w*0.3, 6);
    }
  } else {
    ctx.fillRect(x + 4, y + h - 2, w*0.3, 8);
    ctx.fillRect(x + w - w*0.3 - 4, y + h - 2, w*0.3, 8);
  }

  // หมวกอวกาศ (ทรงกลม)
  ctx.fillStyle = '#f4f6f8';
  ctx.beginPath();
  ctx.arc(x + w*0.5, y + h*0.22, w*0.42, 0, Math.PI*2);
  ctx.fill();

  // กระจกหน้ากากสะท้อนฟ้า
  ctx.fillStyle = 'rgba(120,200,255,0.85)';
  ctx.beginPath();
  ctx.arc(x + w*0.5, y + h*0.22, w*0.30, 0, Math.PI*2);
  ctx.fill();

  // แสงสะท้อนเล็ก ๆ บนกระจก
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.beginPath();
  ctx.arc(x + w*0.4, y + h*0.15, w*0.08, 0, Math.PI*2);
  ctx.fill();

  ctx.restore();
}


/* =========================================================
   EVENT LISTENERS
   ========================================================= */
window.addEventListener('keydown', (e)=>{
  if(e.code === 'Space'){
    e.preventDefault();
    jump();
  }
});
jumpBtn.addEventListener('click', jump);
jumpBtn.addEventListener('touchstart', (e)=>{ e.preventDefault(); jump(); }, {passive:false});
canvas.addEventListener('click', jump);

startBtn.addEventListener('click', ()=>{
  ensureAudio();
  startGame();
});

// เตรียม canvas ครั้งแรก (ก่อนกดเริ่มเกม)
resizeCanvas();
window.addEventListener('load', resizeCanvas);
