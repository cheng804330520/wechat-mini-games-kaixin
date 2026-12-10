// 萌宠大逃脱 · 微信小游戏纯 Canvas 2D 引擎（无 ctx.roundRect、无 Canvas Emoji、零前导 / 路径）
const LEVELS = require("./levels_data.js");
const MANIFEST = require("./assets_manifest.js");
const AUDIO = require("./audio_manager.js");

const DIRS = [
  { du:  1, dv:  0, ang:  Math.PI * 0.25, flip: 1 },
  { du: -1, dv:  0, ang: -Math.PI * 0.75, flip: 0 },
  { du:  0, dv:  1, ang:  Math.PI * 0.75, flip: 3 },
  { du:  0, dv: -1, ang: -Math.PI * 0.25, flip: 2 },
];

// 手写圆角矩形路径（严格遵守微信小游戏规范，禁用原生 ctx.roundRect）
function rrect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function hitRect(px, py, rect) {
  return rect && px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
}

class AnimalEscapeGame {
  constructor(canvas, opts) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.adUnitId = (opts && opts.adUnitId) || ""; // 留空则自动走 2 秒模拟激励视频，方便真机试玩体验

    const sys = (typeof wx !== "undefined" && wx.getSystemInfoSync) ? wx.getSystemInfoSync() : { windowWidth: 375, windowHeight: 667, pixelRatio: 2, statusBarHeight: 20 };
    this.W = sys.windowWidth || 375;
    this.H = sys.windowHeight || 667;
    this.DPR = Math.min(sys.pixelRatio || 2, 2);
    this.safeTop = (sys.statusBarHeight || 20) + 10;
    if (typeof wx !== "undefined" && wx.getMenuButtonBoundingClientRect) {
      try {
        const mb = wx.getMenuButtonBoundingClientRect();
        if (mb && mb.bottom) this.safeTop = Math.max(this.safeTop, mb.bottom + 8);
      } catch (e) {}
    }

    this.canvas.width = Math.round(this.W * this.DPR);
    this.canvas.height = Math.round(this.H * this.DPR);
    this.ctx.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);

    this.imgs = { scene: null, species: {}, vfx: {} };
    this._loadImages();
    this._initRewardedAd();

    this.curLvlIdx = 0;
    this.animals = [];
    this.totalAnimals = 1;
    this.cellStep = 18;
    this.gridCx = this.W * 0.5;
    this.gridCy = this.H * 0.5;

    this.activeTool = null;
    this.hintId = null;
    this.moves = 0;
    this.bonks = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.comboTimer = 0;
    this.adsWatched = 0;
    this.deadlockedNow = false;
    this.deadlockBonks = 0;
    this.nudgeActive = false;
    this.levelWon = false;

    this.isDealing = false;
    this.dealElapsed = 0;
    this.dealTotalDur = 1.45;
    this.lastDealSfxAt = -1;

    this.shakeTime = 0;
    this.shakeMag = 0;
    this.praiseText = "";
    this.praiseTimer = 0;
    this.toastText = "";
    this.toastTimer = 0;

    // 模拟广告遮罩状态（未配置真实 adUnitId 时启用）
    this.mockAd = null;

    this.smokes = [];
    this.pops = [];
    this.confetti = [];
    this.petals = Array.from({ length: 12 }, () => ({
      x: Math.random(), y: Math.random(),
      vx: 0.011 + Math.random() * 0.014, vy: 0.014 + Math.random() * 0.016,
      sz: 2 + Math.random() * 2.2, ph: Math.random() * 6.28
    }));

    this.uiRects = {};
    this.vibeOn = true;
    this._bindTouch();
    this.loadLevel(0);

    this.lastTs = Date.now();
    const loop = () => {
      this._tick();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  _createImg(src) {
    const img = (typeof wx !== "undefined" && wx.createImage) ? wx.createImage() : new Image();
    img.src = src;
    return img;
  }

  _loadImages() {
    this.imgs.scene = this._createImg(MANIFEST.scene);
    for (const sp of Object.keys(MANIFEST.species)) {
      this.imgs.species[sp] = {};
      for (const k of Object.keys(MANIFEST.species[sp])) {
        this.imgs.species[sp][k] = this._createImg(MANIFEST.species[sp][k].src);
      }
    }
    for (const vk of Object.keys(MANIFEST.vfx)) {
      this.imgs.vfx[vk] = this._createImg(MANIFEST.vfx[vk].src);
    }
  }

  _initRewardedAd() {
    this.wxAd = null;
    this._pendingAdCb = null;
    if (this.adUnitId && typeof wx !== "undefined" && wx.createRewardedVideoAd) {
      try {
        this.wxAd = wx.createRewardedVideoAd({ adUnitId: this.adUnitId });
        this.wxAd.onClose((res) => {
          AUDIO.setBgmDuck(false);
          if (!res || res.isEnded) {
            this.adsWatched++;
            const cb = this._pendingAdCb;
            this._pendingAdCb = null;
            if (cb) cb();
          } else {
            this._pendingAdCb = null;
            this.showToast("看完完整广告才能领取道具哦");
          }
        });
        this.wxAd.onError(() => { AUDIO.setBgmDuck(false); });
      } catch (e) { this.wxAd = null; }
    }
  }

  openRewardedAd(label, onComplete) {
    AUDIO.setBgmDuck(true);
    if (this.wxAd) {
      this._pendingAdCb = onComplete;
      this.wxAd.show().catch(() => {
        this.wxAd.load().then(() => this.wxAd.show()).catch(() => {
          AUDIO.setBgmDuck(false);
          this.showToast("广告加载中，稍后再试");
        });
      });
      return;
    }
    // 未填 adUnitId 时走 2 秒模拟激励视频，真机实测零阻塞
    this.mockAd = { label, elapsed: 0, dur: 2.0, cb: onComplete };
  }

  vibrate(type) {
    if (!this.vibeOn) return;
    try {
      if (typeof wx !== "undefined" && wx.vibrateShort) {
        wx.vibrateShort({ type: type || "light" });
      }
    } catch (e) {}
  }

  showToast(msg) {
    this.toastText = msg;
    this.toastTimer = 3.2;
  }

  animalCells(a) {
    return a.axis === "U" ? [[a.u, a.v], [a.u + 1, a.v]] : [[a.u, a.v], [a.u, a.v + 1]];
  }

  animalCenterUV(a) {
    return a.axis === "U" ? [a.u + 0.5, a.v] : [a.u, a.v + 0.5];
  }

  uvToScreen(u, v) {
    const sx = (u - v) * 0.70710678;
    const sy = (u + v) * 0.70710678;
    return { x: this.gridCx + sx * this.cellStep, y: this.gridCy + sy * this.cellStep };
  }

  recomputeGridLayout() {
    if (!this.animals.length) return;
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (const a of this.animals) {
      for (const [cu, cv] of this.animalCells(a)) {
        const sx = (cu - cv) * 0.70710678;
        const sy = (cu + cv) * 0.70710678;
        if (sx < minX) minX = sx; if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy; if (sy > maxY) maxY = sy;
      }
    }
    const spanX = Math.max(4.5, maxX - minX + 1.8);
    const spanY = Math.max(4.5, maxY - minY + 1.8);
    const topSpace = this.safeTop + 56;
    const botSpace = 96;
    const availW = this.W * 0.94;
    const availH = Math.max(220, this.H - topSpace - botSpace);
    this.cellStep = Math.min(availW / spanX, availH / spanY, this.W * 0.085);
    this.gridCx = this.W * 0.50 - ((minX + maxX) * 0.5) * this.cellStep;
    this.gridCy = topSpace + availH * 0.50 - ((minY + maxY) * 0.5) * this.cellStep;

    for (const a of this.animals) {
      const [cu, cv] = this.animalCenterUV(a);
      const p = this.uvToScreen(cu, cv);
      a.homeX = p.x; a.homeY = p.y;
      if (a.state !== "RUN" && a.state !== "GRAB" && a.state !== "GONE" && a.state !== "DEAL") {
        a.x = p.x; a.y = p.y;
      }
    }
  }

  setupCardDealEntrance() {
    const ordered = [...this.animals].sort((a, b) => (a.homeY - b.homeY) * 1.4 + (a.homeX - b.homeX) * 0.55);
    const n = ordered.length;
    const totalSpread = n <= 40 ? 0.65 : 1.15;
    const flightDur = n <= 40 ? 0.24 : 0.27;
    const ox = this.W * 0.50;
    const oy = this.H - 42;
    ordered.forEach((a, i) => {
      a.state = "DEAL";
      a.st = 0;
      a.dealDelay = n > 1 ? (i / (n - 1)) * totalSpread : 0;
      a.dealDur = flightDur;
      a.dealStartX = ox; a.dealStartY = oy;
      a.dealArcDir = (a.homeX < ox ? -1 : 1) * (14 + (i % 5) * 4);
      a.x = ox; a.y = oy;
      a.dealScale = 0.01; a.dealAlpha = 0; a.dealLiftY = 0; a.dealSpin = 0; a.dealLandBounce = 0;
    });
    this.isDealing = true;
    this.dealElapsed = 0;
    this.dealTotalDur = totalSpread + flightDur + 0.06;
    this.lastDealSfxAt = -1;
  }

  loadLevel(idx) {
    this.curLvlIdx = (idx + LEVELS.length) % LEVELS.length;
    const lvl = LEVELS[this.curLvlIdx];
    this.totalAnimals = lvl.animals.length;
    this.animals = lvl.animals.map(item => ({
      ...item,
      state: "IDLE", st: 0,
      x: 0, y: 0, homeX: 0, homeY: 0,
      ang: DIRS[item.dir].ang,
      bonkStartX: 0, bonkStartY: 0, bonkImpactX: 0, bonkImpactY: 0, bonkRunDur: 0.12, bonkSteps: 0,
      flipStartAng: 0, flipEndAng: 0,
      dealDelay: 0, dealDur: 0.26, dealStartX: 0, dealStartY: 0, dealArcDir: 0, dealScale: 1, dealAlpha: 1, dealLiftY: 0, dealSpin: 0, dealLandBounce: 0
    }));
    this.activeTool = null; this.hintId = null;
    this.moves = 0; this.bonks = 0; this.combo = 0; this.maxCombo = 0; this.comboTimer = 0; this.praiseMega = false; AUDIO.resetLevelVoiceState(); this.adsWatched = 0;
    this.deadlockedNow = false; this.deadlockBonks = 0; this.nudgeActive = false; this.levelWon = false;
    this.mockAd = null; this.praiseTimer = 0; this.toastTimer = 0;
    this.smokes.length = 0; this.pops.length = 0; this.confetti.length = 0;
    this.recomputeGridLayout();
    this.setupCardDealEntrance();
  }

  getProgress() {
    const left = this.animals.filter(a => a.state !== "GONE" && a.state !== "RUN" && a.state !== "GRAB").length;
    return { left, pct: Math.round(((this.totalAnimals - left) / this.totalAnimals) * 100) };
  }

  buildCellMap(excludeId) {
    const m = new Map();
    for (const o of this.animals) {
      if (o.id === excludeId || o.state === "GONE" || o.state === "RUN" || o.state === "GRAB") continue;
      for (const [cu, cv] of this.animalCells(o)) m.set(cu + "," + cv, o);
    }
    return m;
  }

  findBlocker(a) {
    const d = DIRS[a.dir];
    const cells = this.animalCells(a);
    const nose = (d.du > 0 || d.dv > 0) ? cells[1] : cells[0];
    const cmap = this.buildCellMap(a.id);
    for (let k = 1; k <= 55; k++) {
      const hit = cmap.get((nose[0] + k * d.du) + "," + (nose[1] + k * d.dv));
      if (hit) return { blocker: hit, freeSteps: k - 1 };
    }
    return null;
  }

  findBestKnot() {
    const active = this.animals.filter(a => a.state !== "GONE" && a.state !== "RUN" && a.state !== "GRAB");
    if (!active.length) return null;
    // Prefer an existing tagged knot if present, otherwise pick the pet whose removal unlocks the most clear exits
    let best = active.find(a => a.isKnot) || active[0];
    let bestScore = -1;
    for (const cand of active) {
      const oldState = cand.state;
      cand.state = "GONE";
      let unlocked = 0;
      for (const o of active) {
        if (o.id !== cand.id && !this.findBlocker(o)) unlocked++;
      }
      cand.state = oldState;
      const bonus = cand.isKnot ? 0.5 : 0;
      if (unlocked + bonus > bestScore) {
        bestScore = unlocked + bonus;
        best = cand;
      }
    }
    return best;
  }

  autoResolveEndgameSoftlock(active) {
    // Only protect final wrap-up (<=5 pets) so 95%-99% never feels broken; 78%-85% monetization lock stays intact!
    if (active.length > 5 || active.length === 0) return false;
    // First try flipping 1 pet along its own axis to an open lane
    for (const a of active) {
      const origDir = a.dir;
      const oppDir = DIRS[origDir].flip;
      a.dir = oppDir;
      if (!this.findBlocker(a)) {
        a.state = "FLIP"; a.st = 0;
        a.flipStartAng = a.ang;
        a.flipEndAng = DIRS[oppDir].ang;
        this.deadlockedNow = false; this.deadlockBonks = 0; this.nudgeActive = false;
        this.spawnPop(a.x, a.y - 18, "自动让路!", "#9be564");
        return true;
      }
      a.dir = origDir;
    }
    // Fallback: pick outermost pet and re-orient to any clear direction (flipping axis cleanly if needed)
    let outer = active[0], maxDist = -1;
    for (const a of active) {
      const d = Math.hypot(a.x - this.W * 0.5, a.y - this.H * 0.45);
      if (d > maxDist) { maxDist = d; outer = a; }
    }
    const origDir = outer.dir;
    for (let dIdx = 0; dIdx < 4; dIdx++) {
      outer.dir = dIdx;
      if (!this.findBlocker(outer)) {
        outer.axis = (dIdx <= 1) ? "U" : "V";
        outer.state = "FLIP"; outer.st = 0;
        outer.flipStartAng = outer.ang;
        outer.flipEndAng = DIRS[dIdx].ang;
        this.deadlockedNow = false; this.deadlockBonks = 0; this.nudgeActive = false;
        this.spawnPop(outer.x, outer.y - 18, "自动让路!", "#9be564");
        return true;
      }
    }
    outer.dir = origDir;
    return false;
  }

  checkDeadlockState() {
    if (this.levelWon || this.isDealing) return;
    const active = this.animals.filter(a => a.state !== "GONE" && a.state !== "RUN" && a.state !== "GRAB");
    if (!active.length) return;
    const clearOnes = active.filter(a => !this.findBlocker(a));
    if (clearOnes.length === 0) {
      if (active.length <= 5 && this.autoResolveEndgameSoftlock(active)) return;
      this.deadlockedNow = true;
    } else {
      this.deadlockedNow = false;
      this.deadlockBonks = 0;
      this.nudgeActive = false;
    }
  }

  highlightKeyKnot() {
    const k = this.findBestKnot();
    if (k) this.hintId = k.id;
  }

  shuffleRemaining() {
    const active = this.animals.filter(a => a.state === "IDLE" || a.state === "BONK" || a.state === "SHOCKED");
    if (active.length <= 1) return;
    const remIds = new Set(active.map(a => a.id));
    const byId = new Map(active.map(a => [a.id, a]));
    const remOcc = new Set();
    for (const a of active) for (const [cu, cv] of this.animalCells(a)) remOcc.add(cu + "," + cv);
    const origOcc = new Set(remOcc);

    const rayClear = (a, dIdx, occSet) => {
      const d = DIRS[dIdx];
      const cells = this.animalCells(a);
      const nose = (d.du > 0 || d.dv > 0) ? cells[1] : cells[0];
      for (let k = 1; k <= 55; k++) {
        if (occSet.has((nose[0] + k * d.du) + "," + (nose[1] + k * d.dv))) return false;
      }
      return true;
    };

    while (remIds.size > 0) {
      const cands = [];
      for (const id of remIds) {
        const a = byId.get(id);
        const valid = a.axis === "U" ? [0, 1] : [2, 3];
        const cdirs = valid.filter(dr => rayClear(a, dr, remOcc));
        if (cdirs.length) cands.push({ a, cdirs });
      }
      if (!cands.length) break;
      const pick = cands[Math.floor(Math.random() * cands.length)];
      const blocked = pick.cdirs.filter(dr => !rayClear(pick.a, dr, origOcc));
      const chosen = (blocked.length && Math.random() < 0.42)
        ? blocked[Math.floor(Math.random() * blocked.length)]
        : pick.cdirs[Math.floor(Math.random() * pick.cdirs.length)];
      pick.a.dir = chosen;
      pick.a.isKnot = false;
      pick.a.state = "FLIP"; pick.a.st = 0;
      pick.a.flipStartAng = pick.a.ang;
      pick.a.flipEndAng = DIRS[chosen].ang;
      remIds.delete(pick.a.id);
      for (const [cu, cv] of this.animalCells(pick.a)) remOcc.delete(cu + "," + cv);
    }
    this.hintId = null; this.deadlockedNow = false; this.deadlockBonks = 0; this.nudgeActive = false;
    AUDIO.playClick();
    this.spawnPop(this.W * 0.5, this.H * 0.45, "洗牌破局!", "#ffd166");
  }

  triggerWin() {
    if (this.levelWon) return;
    this.levelWon = true;
    this.deadlockedNow = false; this.nudgeActive = false;
    this.vibrate("heavy"); AUDIO.playWin();
    for (let i = 0; i < 48; i++) {
      this.confetti.push({
        x: this.W * 0.5, y: this.H * 0.42,
        vx: (Math.random() - 0.5) * 340, vy: -120 - Math.random() * 250,
        color: ["#ff9f38", "#ff6b8b", "#ffd166", "#64dfdf", "#a8e05f"][i % 5],
        sz: 5 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 10
      });
    }
  }

  checkAllCleared() {
    if (!this.animals.some(a => a.state !== "GONE")) this.triggerWin();
  }

  spawnSmoke(x, y, scale, vx, vy) {
    if (this.smokes.length > 55) return;
    this.smokes.push({ x, y, vx, vy, life: 0, maxLife: 0.34 + Math.random() * 0.14, scale: scale * (0.45 + Math.random() * 0.25), rot: (Math.random() - 0.5) * 1.4 });
  }

  spawnPop(x, y, text, color) {
    this.pops.push({ x, y, text, color, life: 0, maxLife: 0.62 });
  }

  _bindTouch() {
    const onTap = (px, py) => {
      AUDIO.startBgm();

      // 1. 模拟广告弹窗点击跳过
      if (this.mockAd) {
        if (hitRect(px, py, this.uiRects.adSkip)) {
          const cb = this.mockAd.cb;
          this.mockAd = null;
          AUDIO.setBgmDuck(false);
          this.adsWatched++;
          if (cb) cb();
        }
        return;
      }

      // 2. 通关弹窗按钮
      if (this.levelWon) {
        if (hitRect(px, py, this.uiRects.winReplay)) { AUDIO.playClick(); this.loadLevel(this.curLvlIdx); }
        else if (hitRect(px, py, this.uiRects.winNext)) { AUDIO.playClick(); this.loadLevel(this.curLvlIdx + 1); }
        return;
      }

      // 3. 顶部切关与重玩/音效按钮
      if (hitRect(px, py, this.uiRects.prevLvl)) { AUDIO.playClick(); this.loadLevel(this.curLvlIdx - 1); return; }
      if (hitRect(px, py, this.uiRects.nextLvl)) { AUDIO.playClick(); this.loadLevel(this.curLvlIdx + 1); return; }
      if (hitRect(px, py, this.uiRects.restart)) { AUDIO.playClick(); this.loadLevel(this.curLvlIdx); return; }
      if (hitRect(px, py, this.uiRects.bgmBtn)) { AUDIO.toggleBgm(); return; }
      if (hitRect(px, py, this.uiRects.bgmSwitchBtn)) { AUDIO.playClick(); AUDIO.switchBgm(); return; }
      if (hitRect(px, py, this.uiRects.vibeBtn)) { this.vibeOn = !this.vibeOn; AUDIO.playClick(); if (this.vibeOn) this.vibrate("light"); return; }

      if (this.isDealing) return;

      // 4. 底部 4 个道具按钮
      if (hitRect(px, py, this.uiRects.propGrab)) {
        if (this.activeTool === "GRAB") { this.activeTool = null; return; }
        this.openRewardedAd("抓走 1 只", () => { this.activeTool = "GRAB"; this.highlightKeyKnot(); });
        return;
      }
      if (hitRect(px, py, this.uiRects.propFlip)) {
        if (this.activeTool === "FLIP") { this.activeTool = null; return; }
        this.openRewardedAd("原地翻转", () => { this.activeTool = "FLIP"; this.highlightKeyKnot(); });
        return;
      }
      if (hitRect(px, py, this.uiRects.propShuffle)) {
        this.openRewardedAd("强力洗牌", () => { this.activeTool = null; this.shuffleRemaining(); });
        return;
      }
      if (hitRect(px, py, this.uiRects.propHint)) {
        this.activeTool = null;
        const clearOnes = this.animals.filter(a => (a.state === "IDLE" || a.state === "BONK" || a.state === "SHOCKED") && !this.findBlocker(a));
        if (clearOnes.length) {
          this.hintId = clearOnes[Math.floor(Math.random() * clearOnes.length)].id;
          AUDIO.playHint();
        } else {
          this.deadlockedNow = true;
          this.nudgeActive = true;
          this.highlightKeyKnot();
          this.showToast("已标出关键卡点，用【抓走】或【翻转】它即可破局！");
          AUDIO.playHint();
        }
        return;
      }

      // 5. 棋盘动物点击判定（放大手机容错热区，重叠时优先命中无阻挡可逃脱动物）
      const cands = [];
      for (const a of this.animals) {
        if (a.state !== "IDLE" && a.state !== "BONK" && a.state !== "SHOCKED") continue;
        const dx = px - a.x, dy = py - a.y;
        const ca = Math.cos(-a.ang), sa = Math.sin(-a.ang);
        const lx = dx * ca - dy * sa;
        const ly = dx * sa + dy * ca;
        if (Math.abs(lx) <= this.cellStep * 1.28 && Math.abs(ly) <= this.cellStep * 0.86) {
          cands.push({ a, d: Math.hypot(lx * 0.65, ly) });
        }
      }
      cands.sort((x, y) => x.d - y.d);
      let hit = null;
      if (cands.length) {
        if (!this.activeTool) {
          const clearCand = cands.find(c => !this.findBlocker(c.a));
          hit = clearCand ? clearCand.a : cands[0].a;
        } else {
          hit = cands[0].a;
        }
      }
      if (!hit) return;

      this.hintId = null;
      this.moves++;

      if (this.activeTool === "GRAB") {
        hit.state = "GRAB"; hit.st = 0;
        this.activeTool = null; this.deadlockedNow = false; this.deadlockBonks = 0; this.nudgeActive = false;
        this.vibrate("heavy");
        AUDIO.playEscape(hit.sp, 3);
        this.spawnPop(hit.x, hit.y - 18, "抓走!", "#ffd166");
        setTimeout(() => this.checkDeadlockState(), 250);
        return;
      }

      if (this.activeTool === "FLIP") {
        hit.state = "FLIP"; hit.st = 0;
        hit.flipStartAng = hit.ang;
        hit.dir = DIRS[hit.dir].flip;
        hit.flipEndAng = hit.flipStartAng + Math.PI;
        this.activeTool = null; this.deadlockedNow = false; this.deadlockBonks = 0; this.nudgeActive = false;
        // Ensure 1-ad FLIP always opens at least one clear path if board would still be deadlocked
        const activeAfter = this.animals.filter(a => a.state !== "GONE" && a.state !== "RUN" && a.state !== "GRAB");
        if (!activeAfter.some(a => !this.findBlocker(a))) {
          for (const o of activeAfter) {
            if (o.id === hit.id) continue;
            const od = o.dir;
            o.dir = DIRS[od].flip;
            if (!this.findBlocker(o)) {
              o.state = "FLIP"; o.st = 0; o.flipStartAng = o.ang; o.flipEndAng = o.ang + Math.PI;
              break;
            }
            o.dir = od;
          }
        }
        this.vibrate("medium");
        AUDIO.playClick();
        this.spawnPop(hit.x, hit.y - 18, "掉头破局!", "#9be564");
        setTimeout(() => this.checkDeadlockState(), 360);
        return;
      }

      const blockInfo = this.findBlocker(hit);
      if (!blockInfo) {
        hit.state = "RUN"; hit.st = 0;
        this.combo++;
        this.comboTimer = 3.2;
        if (this.combo > this.maxCombo) this.maxCombo = this.combo;
        this.vibrate("light");
        const praise = AUDIO.playEscape(hit.sp, this.combo);
        if (praise) {
          this.vibrate(praise === "Unbelievable!!" ? "heavy" : "medium");
          this.praiseText = praise;
          this.praiseMega = (praise === "Unbelievable!!");
          this.praiseTimer = this.praiseMega ? 1.25 : 0.95;
        }
        this.spawnPop(hit.x, hit.y - 16, this.combo >= 3 ? ("x" + this.combo + "!") : "+1", "#fff6d6");
        this.checkDeadlockState();
      } else {
        this.bonks++;
        this.combo = 0;
        const d = DIRS[hit.dir];
        const moveSteps = blockInfo.freeSteps;
        hit.bonkStartX = hit.x; hit.bonkStartY = hit.y;
        hit.u += moveSteps * d.du;
        hit.v += moveSteps * d.dv;
        const [cu, cv] = this.animalCenterUV(hit);
        const newPos = this.uvToScreen(cu, cv);
        hit.homeX = newPos.x; hit.homeY = newPos.y;
        hit.bonkSteps = moveSteps;
        hit.bonkImpactX = newPos.x + Math.cos(hit.ang) * (this.cellStep * 0.28);
        hit.bonkImpactY = newPos.y + Math.sin(hit.ang) * (this.cellStep * 0.28);
        hit.bonkRunDur = Math.max(0.08, Math.min(0.30, 0.07 + moveSteps * 0.036));
        hit.bonkHit = false;
        hit.blockerRef = blockInfo.blocker;
        hit.state = "BONK"; hit.st = 0;
        this.vibrate("medium");

        setTimeout(() => {
          this.checkDeadlockState();
          if (this.deadlockedNow && !this.levelWon && !this.activeTool) {
            this.deadlockBonks++;
            if (this.deadlockBonks >= 3 && !this.nudgeActive) {
              this.nudgeActive = true;
              this.showToast("好像都被挡住啦，试试抓走或翻转一只？");
            }
          }
        }, 340);
      }
    };

    if (typeof wx !== "undefined" && wx.onTouchStart) {
      wx.onTouchStart((e) => {
        if (e.touches && e.touches[0]) onTap(e.touches[0].clientX, e.touches[0].clientY);
      });
    } else if (this.canvas.addEventListener) {
      this.canvas.addEventListener("pointerdown", (e) => {
        const r = this.canvas.getBoundingClientRect();
        onTap(e.clientX - r.left, e.clientY - r.top);
      });
    }
  }

  _drawSprite(img, w, h, px, py) {
    if (!img || !img.width) return;
    this.ctx.drawImage(img, -w * px, -h * py, w, h);
  }

  _drawAnimal(a, bodyW, t) {
    if (a.state === "DEAL" && a.dealAlpha <= 0.01) return;
    const ctx = this.ctx;
    const cfg = MANIFEST.speciesCfg[a.sp];
    const spImgs = this.imgs.species[a.sp];
    const spMeta = MANIFEST.species[a.sp];
    if (!spImgs || !spImgs.body || !spImgs.body.width) return;

    const BW = bodyW;
    const BH = BW * (spMeta.body.h / spMeta.body.w) * 1.07;
    const HH = BH * cfg.headScaleH;
    const HW = HH * (spMeta.head_normal.w / spMeta.head_normal.h);
    const TW = BW * cfg.tailScaleW;
    const TH = TW * (spMeta.tail.h / spMeta.tail.w);
    const NW = BW * cfg.nubW;
    const NH = NW * (spMeta.paw_nub.h / spMeta.paw_nub.w);
    const KW = BW * cfg.kickW;
    const KH = KW * (spMeta.hind_kick.h / spMeta.hind_kick.w);

    let bodySx = 1, bodySy = 1, bodyRot = 0, liftY = 0, shadowScale = 1.0;
    let headRot = 0, headKey = "head_normal";
    let tailRot = 0, kickScaleL = 0, kickScaleR = 0, frontNubSlide = 0;
    let renderScale = 1, alpha = 1;
    const p = t + a.phase, st = a.st;

    if (a.state === "DEAL") {
      renderScale = a.dealScale; alpha = a.dealAlpha; liftY = a.dealLiftY;
      shadowScale = Math.max(0.25, renderScale * 0.9); bodyRot = a.dealSpin;
    } else if (a.state === "IDLE") {
      const br = Math.sin(p * 2.5);
      const lb = a.dealLandBounce > 0 ? Math.sin(a.dealLandBounce * Math.PI) * 0.14 : 0;
      bodySx = 1 + br * 0.022 + lb; bodySy = 1 - br * 0.016 - lb * 0.8;
      headRot = Math.sin(p * 1.45) * 0.08;
      tailRot = Math.sin(p * cfg.tailFreq) * cfg.tailSwing;
      const bc = (p * 0.28) % 1;
      if (bc > 0.95 && bc < 0.985) headKey = "head_blink";
    } else if (a.state === "RUN") {
      const g = p * 16.5, w = Math.sin(g), hop = Math.max(0, w), sq = Math.max(0, -w);
      bodySx = 1.0 + hop * 0.14 - sq * 0.07; bodySy = 1.0 - hop * 0.09 + sq * 0.06;
      bodyRot = Math.sin(g * 0.5) * 0.055; liftY = -hop * (BW * 0.09); shadowScale = 1.0 - hop * 0.18;
      headRot = -bodyRot * 0.6; tailRot = -0.10 + Math.sin(g - 0.8) * 0.18;
      kickScaleL = Math.pow(Math.max(0, Math.sin(g - 0.45)), 0.8);
      kickScaleR = Math.pow(Math.max(0, Math.sin(g - 0.75)), 0.8);
      frontNubSlide = Math.sin(g + 1.2) * BW * 0.05;
    } else if (a.state === "BONK") {
      const dur = a.bonkRunDur || 0.12;
      if (st < dur) {
        const g = p * 18.0, hop = Math.max(0, Math.sin(g));
        bodySx = 1.0 + hop * 0.12; bodySy = 1.0 - hop * 0.08;
        kickScaleL = Math.pow(Math.max(0, Math.sin(g - 0.4)), 0.8);
        kickScaleR = Math.pow(Math.max(0, Math.sin(g - 0.7)), 0.8);
      } else {
        headKey = "head_dizzy";
        const post = st - dur;
        if (post < 0.16) { const k = Math.sin((post / 0.16) * Math.PI); bodySx = 1 - k * 0.18; bodySy = 1 + k * 0.18; }
        else headRot = Math.sin(t * 14) * 0.15;
        tailRot = Math.sin(t * 28) * 0.08;
      }
    } else if (a.state === "SHOCKED") {
      headKey = "head_shocked";
      const pop = st < 0.24 ? Math.sin((st / 0.24) * Math.PI) : 0;
      bodySx = 1 - pop * 0.11; bodySy = 1 + pop * 0.14; liftY = -pop * 10; shadowScale = 1 - pop * 0.18;
    } else if (a.state === "GRAB") {
      headKey = "head_shocked";
      const u = Math.min(1, st / 0.55);
      liftY = -u * u * 260 - 16; renderScale = 1 + Math.sin(u * Math.PI) * 0.25;
      alpha = u > 0.65 ? Math.max(0, 1 - (u - 0.65) / 0.35) : 1;
      shadowScale = Math.max(0.1, 0.75 - u * 0.65); bodyRot = Math.sin(t * 12) * 0.18;
    } else if (a.state === "FLIP") {
      const u = Math.min(1, st / 0.34);
      liftY = -Math.sin(u * Math.PI) * 18; shadowScale = 1 - Math.sin(u * Math.PI) * 0.24; headKey = "head_blink";
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(a.x, a.y);

    if (this.hintId === a.id && a.state === "IDLE") {
      const pulse = 0.5 + 0.5 * Math.sin(t * 7);
      ctx.save(); ctx.rotate(a.ang);
      ctx.strokeStyle = "#fff176"; ctx.lineWidth = 3.8; ctx.globalAlpha = 0.65 + pulse * 0.35;
      ctx.beginPath(); ctx.ellipse(0, 0, BW * (0.86 + pulse * 0.10), BH * (0.70 + pulse * 0.10), 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    ctx.save(); ctx.rotate(a.ang); ctx.scale(shadowScale, shadowScale);
    ctx.fillStyle = "rgba(38, 28, 18, 0.15)";
    ctx.beginPath(); ctx.ellipse(0, 3, BW * 0.58, BH * 0.48, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    ctx.translate(0, liftY);
    ctx.scale(renderScale, renderScale);
    ctx.rotate(a.ang + bodyRot);

    if (a.state === "RUN" || a.state === "GRAB" || BW >= 24) {
      const nubs = [
        { bx: cfg.nubFX * BW + frontNubSlide, by: -cfg.nubFY * BH, fy: false, rot: -0.10, vis: 1 },
        { bx: cfg.nubFX * BW - frontNubSlide, by:  cfg.nubFY * BH, fy: true,  rot:  0.10, vis: 1 },
        { bx: cfg.nubBX * BW, by: -cfg.nubBY * BH, fy: false, rot: -0.22, vis: Math.max(0, 1 - kickScaleL * 1.4) },
        { bx: cfg.nubBX * BW, by:  cfg.nubBY * BH, fy: true,  rot:  0.22, vis: Math.max(0, 1 - kickScaleR * 1.4) },
      ];
      for (const nb of nubs) {
        if (nb.vis <= 0.05) continue;
        ctx.save(); ctx.translate(nb.bx, nb.by); ctx.rotate(nb.rot);
        if (nb.fy) ctx.scale(1, -1); ctx.scale(nb.vis, nb.vis);
        this._drawSprite(spImgs.paw_nub, NW, NH, 0.25, 0.50);
        ctx.restore();
      }
    }

    if (kickScaleL > 0.05) {
      ctx.save(); ctx.translate(-BW * (0.22 + kickScaleL * 0.12), -BH * 0.28);
      ctx.scale(kickScaleL, -kickScaleL); ctx.rotate(-0.18 + kickScaleL * 0.24);
      this._drawSprite(spImgs.hind_kick, KW, KH, 0.78, 0.38); ctx.restore();
    }
    if (kickScaleR > 0.05) {
      ctx.save(); ctx.translate(-BW * (0.22 + kickScaleR * 0.12), BH * 0.28);
      ctx.scale(kickScaleR, kickScaleR); ctx.rotate(-0.18 + kickScaleR * 0.24);
      this._drawSprite(spImgs.hind_kick, KW, KH, 0.78, 0.38); ctx.restore();
    }

    ctx.save(); ctx.translate(cfg.tailX * BW, BH * 0.02); ctx.rotate(tailRot);
    this._drawSprite(spImgs.tail, TW, TH, cfg.tailPivot[0], cfg.tailPivot[1]); ctx.restore();

    ctx.save(); ctx.scale(bodySx, bodySy);
    this._drawSprite(spImgs.body, BW, BH, 0.50, 0.50); ctx.restore();

    ctx.save(); ctx.translate(cfg.headX * BW, 0); ctx.rotate(headRot);
    this._drawSprite(spImgs[headKey] || spImgs.head_normal, HW, HH, cfg.headPivotX, 0.50); ctx.restore();

    ctx.restore();

    if (a.state === "BONK" && a.bonkHit && this.imgs.vfx.vfx_star) {
      for (let i = 0; i < 3; i++) {
        const ang = t * 5.2 + i * (Math.PI * 2 / 3);
        const sx = a.x + Math.cos(ang) * BW * 0.42;
        const sy = a.y - BH * 0.58 + Math.sin(ang) * BH * 0.16;
        const sc = Math.max(10, BW * 0.30);
        ctx.save(); ctx.translate(sx, sy); ctx.rotate(t * 3 + i);
        this._drawSprite(this.imgs.vfx.vfx_star, sc, sc, 0.5, 0.5); ctx.restore();
      }
    }
    if (a.state === "SHOCKED" && this.imgs.vfx.vfx_exclaim) {
      const ew = Math.max(10, BW * 0.34);
      const eh = ew * (MANIFEST.vfx.vfx_exclaim.h / MANIFEST.vfx.vfx_exclaim.w);
      ctx.save(); ctx.translate(a.x + BW * 0.20, a.y - BH * 0.65 + liftY * 0.5);
      this._drawSprite(this.imgs.vfx.vfx_exclaim, ew, eh, 0.5, 0.9); ctx.restore();
    }
  }

  _drawHUD(t) {
    const ctx = this.ctx;
    const W = this.W, H = this.H, topY = this.safeTop;
    const lvl = LEVELS[this.curLvlIdx];
    const prog = this.getProgress();

    // 顶部关卡切换木牌 + 进度胶囊 + 重玩/BGM 小钮
    const prevR = { x: 10, y: topY, w: 30, h: 30 };
    const titleR = { x: 44, y: topY, w: Math.min(168, W - 200), h: 30 };
    const nextR = { x: titleR.x + titleR.w + 4, y: topY, w: 30, h: 30 };
    const progR = { x: W - 114, y: topY, w: 104, h: 30 };
    const restartR = { x: 10, y: topY + 36, w: 52, h: 32 };
    const bgmR = { x: 68, y: topY + 36, w: 58, h: 32 };
    const bgmSwR = { x: 132, y: topY + 36, w: 70, h: 32 };
    const vibeR = { x: 208, y: topY + 36, w: 60, h: 32 };

    this.uiRects.prevLvl = prevR;
    this.uiRects.nextLvl = nextR;
    this.uiRects.restart = restartR;
    this.uiRects.bgmBtn = bgmR;
    this.uiRects.bgmSwitchBtn = bgmSwR;
    this.uiRects.vibeBtn = vibeR;

    // 按钮绘制辅助
    const drawWood = (r, txt, fs) => {
      ctx.fillStyle = "#38241A"; rrect(ctx, r.x, r.y + 3, r.w, r.h, 10); ctx.fill();
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, "#cf9559"); g.addColorStop(1, "#ad6f38");
      ctx.fillStyle = g; rrect(ctx, r.x, r.y, r.w, r.h, 10); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.fillStyle = "#fffaf0"; ctx.font = "bold " + fs + "px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(txt, r.x + r.w * 0.5, r.y + r.h * 0.5 + 1);
    };
    drawWood(prevR, "<", 14);
    drawWood(titleR, lvl.title, 12);
    drawWood(nextR, ">", 14);

    // 进度胶囊
    ctx.fillStyle = "rgba(56,36,26,0.84)"; rrect(ctx, progR.x, progR.y, progR.w, progR.h, 15); ctx.fill();
    ctx.strokeStyle = "rgba(255,245,224,0.75)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = "#ffd166"; ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("进度 " + prog.pct + "% · 剩" + prog.left, progR.x + progR.w * 0.5, progR.y + progR.h * 0.5);

    // 辅助小胶囊（重玩 / 音乐）
    const drawMini = (r, txt) => {
      ctx.fillStyle = "rgba(56,36,26,0.72)"; rrect(ctx, r.x, r.y, r.w, r.h, 12); ctx.fill();
      ctx.strokeStyle = "rgba(255,245,224,0.6)"; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = "#fff8ee"; ctx.font = "bold 12px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(txt, r.x + r.w * 0.5, r.y + r.h * 0.5);
    };
    drawMini(restartR, "重玩");
    drawMini(bgmR, AUDIO.bgmOn ? "音乐开" : "音乐关");
    drawMini(bgmSwR, AUDIO.getBgmLabel());
    drawMini(vibeR, this.vibeOn ? "震动开" : "震动关");

    // 连击胶囊
    if (this.combo >= 2) {
      const cw = 98, ch = 28, cx = (W - cw) * 0.5, cy = topY + 74;
      ctx.fillStyle = "#38241A"; rrect(ctx, cx, cy + 3, cw, ch, 10); ctx.fill();
      const cg = ctx.createLinearGradient(0, cy, 0, cy + ch);
      cg.addColorStop(0, "#ffe26a"); cg.addColorStop(1, "#f5b428");
      ctx.fillStyle = cg; rrect(ctx, cx, cy, cw, ch, 10); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.font = "900 13px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 3.5; ctx.strokeText("连击 X" + this.combo, W * 0.5, cy + ch * 0.5 + 1);
      ctx.fillStyle = "#ffffff"; ctx.fillText("连击 X" + this.combo, W * 0.5, cy + ch * 0.5 + 1);
    }

    // 节点夸奖飘字 (Good / Great / Excellent / Amazing / Unbelievable!)
    if (this.praiseTimer > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.praiseTimer * 2.5);
      ctx.font = this.praiseMega ? "italic 900 30px sans-serif" : "italic 900 26px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 5.5; ctx.strokeText(this.praiseText, W * 0.5, topY + 114);
      ctx.fillStyle = this.praiseMega ? "#ff6bf5" : "#fff275"; ctx.fillText(this.praiseText, W * 0.5, topY + 114);
      ctx.restore();
    }

    // 道具提示横幅
    if (this.activeTool) {
      const txt = this.activeTool === "GRAB" ? "抓走模式：点任意小动物直接带走" : "翻转模式：点任意小动物 180度 掉头";
      const bw = Math.min(W - 32, 248), bh = 28, bx = (W - bw) * 0.5, by = topY + 74;
      ctx.fillStyle = "rgba(56,36,26,0.92)"; rrect(ctx, bx, by, bw, bh, 13); ctx.fill();
      ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#ffd166"; ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(txt, W * 0.5, by + bh * 0.5);
    }

    // 软提示（连撞3次才出现，不阻塞棋盘）
    if (this.toastTimer > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.toastTimer * 2);
      const tw = Math.min(W - 28, 256), th = 28, tx = (W - tw) * 0.5, ty = H - 108;
      ctx.fillStyle = "rgba(56,36,26,0.9)"; rrect(ctx, tx, ty, tw, th, 14); ctx.fill();
      ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = "#fff8e6"; ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(this.toastText, W * 0.5, ty + th * 0.5);
      ctx.restore();
    }

    // 底部 4 个竞品风格天蓝色立体卡通道具按钮（纯矢量绘制，零 Emoji）
    const padX = 10, gap = 8, bh = 58, by = H - bh - 16;
    const bw = (W - padX * 2 - gap * 3) / 4;
    const props = [
      { key: "propGrab",    label: "抓走", ad: true,  active: this.activeTool === "GRAB", pulse: this.nudgeActive && !this.activeTool, icon: "claw" },
      { key: "propFlip",    label: "翻转", ad: true,  active: this.activeTool === "FLIP", pulse: this.nudgeActive && !this.activeTool, icon: "flip" },
      { key: "propShuffle", label: "洗牌", ad: true,  active: false, pulse: this.nudgeActive && !this.activeTool, icon: "shuffle" },
      { key: "propHint",    label: "提示", ad: false, active: false, pulse: false, icon: "bulb" },
    ];

    props.forEach((p, idx) => {
      const bx = padX + idx * (bw + gap);
      this.uiRects[p.key] = { x: bx, y: by, w: bw, h: bh };
      const sc = p.pulse ? (1 + 0.04 * Math.sin(t * 7)) : 1;
      ctx.save();
      ctx.translate(bx + bw * 0.5, by + bh * 0.5);
      ctx.scale(sc, sc);
      const rx = -bw * 0.5, ry = -bh * 0.5;

      ctx.fillStyle = "#2b1a12"; rrect(ctx, rx, ry + 4, bw, bh, 14); ctx.fill();
      const g = ctx.createLinearGradient(0, ry, 0, ry + bh);
      if (p.active) { g.addColorStop(0, "#ffe266"); g.addColorStop(1, "#e6820e"); }
      else { g.addColorStop(0, "#3ac0ff"); g.addColorStop(0.55, "#1698f5"); g.addColorStop(1, "#0c78db"); }
      ctx.fillStyle = g; rrect(ctx, rx, ry, bw, bh, 14); ctx.fill();
      ctx.strokeStyle = "#2b1a12"; ctx.lineWidth = 2.8; ctx.stroke();

      // 顶部高光条
      ctx.fillStyle = "rgba(255,255,255,0.42)"; rrect(ctx, rx + 7, ry + 4, bw - 14, 7, 4); ctx.fill();

      // 中央黄色粗描边矢量图标
      ctx.save();
      ctx.translate(0, -8);
      ctx.strokeStyle = "#2b1a12"; ctx.fillStyle = "#ffd43b"; ctx.lineWidth = 2.6; ctx.lineJoin = "round"; ctx.lineCap = "round";
      if (p.icon === "claw") {
        ctx.beginPath(); ctx.arc(0, -4, 7, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-7, -3); ctx.lineTo(-13, 4); ctx.lineTo(-8, 11); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(7, -3); ctx.lineTo(13, 4); ctx.lineTo(8, 11); ctx.stroke();
      } else if (p.icon === "flip") {
        ctx.beginPath(); ctx.moveTo(-12, 2); ctx.lineTo(-4, -4); ctx.lineTo(-4, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(12, 2); ctx.lineTo(4, -4); ctx.lineTo(4, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -6, 6, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
      } else if (p.icon === "shuffle") {
        ctx.beginPath(); ctx.moveTo(-11, -5); ctx.lineTo(-4, -5); ctx.lineTo(5, 6); ctx.lineTo(11, 6); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-11, 6); ctx.lineTo(-4, 6); ctx.lineTo(5, -5); ctx.lineTo(11, -5); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(0, -2, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#fff3b0"; ctx.fillRect(-4, 6, 8, 4); ctx.strokeRect(-4, 6, 8, 4);
      }
      ctx.restore();

      // 粗白描边按钮文字
      ctx.font = "900 12px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "#2b1a12"; ctx.lineWidth = 3.2; ctx.strokeText(p.label, 0, 16);
      ctx.fillStyle = "#ffffff"; ctx.fillText(p.label, 0, 16);

      // 右上角红色视频角标 / 绿色“免”角标
      const bdgX = bw * 0.5 - 4, bdgY = -bh * 0.5 + 3;
      ctx.beginPath(); ctx.arc(bdgX, bdgY, 10, 0, Math.PI * 2);
      ctx.fillStyle = p.ad ? "#e62e45" : "#38b030"; ctx.fill();
      ctx.strokeStyle = "#2b1a12"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#ffffff";
      if (p.ad) {
        ctx.fillRect(bdgX - 5, bdgY - 3, 7, 6);
        ctx.beginPath(); ctx.moveTo(bdgX + 2, bdgY); ctx.lineTo(bdgX + 6, bdgY - 3); ctx.lineTo(bdgX + 6, bdgY + 3); ctx.closePath(); ctx.fill();
      } else {
        ctx.font = "900 9px sans-serif"; ctx.fillText("免", bdgX, bdgY + 1);
      }
      ctx.restore();
    });

    // 模拟激励视频弹窗
    if (this.mockAd) {
      ctx.fillStyle = "rgba(18,24,14,0.72)"; ctx.fillRect(0, 0, W, H);
      const mw = Math.min(280, W - 36), mh = 185, mx = (W - mw) * 0.5, my = (H - mh) * 0.5;
      ctx.fillStyle = "#1a202c"; rrect(ctx, mx, my, mw, mh, 18); ctx.fill();
      ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = "#ffd166"; ctx.font = "bold 12px sans-serif"; ctx.textAlign = "center";
      ctx.fillText("微信小游戏 · 模拟激励视频广告", W * 0.5, my + 28);
      ctx.fillStyle = "#ffffff"; ctx.font = "bold 15px sans-serif";
      ctx.fillText("解锁【" + this.mockAd.label + "】", W * 0.5, my + 56);
      const rem = Math.max(0, this.mockAd.dur - this.mockAd.elapsed);
      ctx.fillStyle = "#ffd166"; ctx.font = "900 26px sans-serif";
      ctx.fillText(rem.toFixed(1) + "s", W * 0.5, my + 94);

      const skipR = { x: mx + 22, y: my + 126, w: mw - 44, h: 40 };
      this.uiRects.adSkip = skipR;
      ctx.fillStyle = "#ffaa2b"; rrect(ctx, skipR.x, skipR.y, skipR.w, skipR.h, 12); ctx.fill();
      ctx.strokeStyle = "#2b1a12"; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.fillStyle = "#2b1506"; ctx.font = "900 13px sans-serif";
      ctx.fillText("跳过等待 · 立即领取", W * 0.5, skipR.y + 21);
    }

    // 通关结算弹窗
    if (this.levelWon) {
      ctx.fillStyle = "rgba(24,34,18,0.66)"; ctx.fillRect(0, 0, W, H);
      const mw = Math.min(290, W - 36), mh = 210, mx = (W - mw) * 0.5, my = (H - mh) * 0.5;
      ctx.fillStyle = "#38241A"; rrect(ctx, mx, my + 6, mw, mh, 20); ctx.fill();
      ctx.fillStyle = "#fffaf0"; rrect(ctx, mx, my, mw, mh, 20); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = "#38241A"; ctx.font = "900 20px sans-serif"; ctx.textAlign = "center";
      ctx.fillText(this.curLvlIdx === LEVELS.length - 1 ? "全 15 关通关大师！" : "通关成功！", W * 0.5, my + 38);
      ctx.fillStyle = "#7a5c47"; ctx.font = "bold 12px sans-serif";
      ctx.fillText(lvl.title + " · " + this.totalAnimals + " 只全部清空", W * 0.5, my + 66);

      // 统计条
      ctx.fillStyle = "#f5ebd8"; rrect(ctx, mx + 18, my + 84, mw - 36, 48, 12); ctx.fill();
      ctx.fillStyle = "#d96b1f"; ctx.font = "900 15px sans-serif";
      ctx.fillText(String(this.moves), mx + mw * 0.22, my + 103);
      ctx.fillText("x" + Math.max(1, this.maxCombo), mx + mw * 0.50, my + 103);
      ctx.fillText(this.adsWatched + "次", mx + mw * 0.78, my + 103);
      ctx.fillStyle = "#5c4030"; ctx.font = "bold 11px sans-serif";
      ctx.fillText("点击", mx + mw * 0.22, my + 122);
      ctx.fillText("最高连击", mx + mw * 0.50, my + 122);
      ctx.fillText("触发广告", mx + mw * 0.78, my + 122);

      const repR = { x: mx + 18, y: my + 148, w: (mw - 46) * 0.5, h: 42 };
      const nxtR = { x: repR.x + repR.w + 10, y: my + 148, w: (mw - 46) * 0.5, h: 42 };
      this.uiRects.winReplay = repR; this.uiRects.winNext = nxtR;

      ctx.fillStyle = "#eef4e8"; rrect(ctx, repR.x, repR.y, repR.w, repR.h, 12); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillStyle = "#38241A"; ctx.font = "900 13px sans-serif"; ctx.fillText("再玩一次", repR.x + repR.w * 0.5, repR.y + 22);

      ctx.fillStyle = "#ffa828"; rrect(ctx, nxtR.x, nxtR.y, nxtR.w, nxtR.h, 12); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillStyle = "#2b1506"; ctx.font = "900 13px sans-serif";
      ctx.fillText(this.curLvlIdx === LEVELS.length - 1 ? "重玩第1关" : "下一关", nxtR.x + nxtR.w * 0.5, nxtR.y + 22);
    }
  }

  _tick() {
    const now = Date.now();
    const dt = Math.min(0.05, (now - this.lastTs) / 1000);
    this.lastTs = now;
    const t = now / 1000;

    if (this.comboTimer > 0) { this.comboTimer -= dt; if (this.comboTimer <= 0) this.combo = 0; }
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
    if (this.praiseTimer > 0) this.praiseTimer = Math.max(0, this.praiseTimer - dt);
    if (this.toastTimer > 0) this.toastTimer = Math.max(0, this.toastTimer - dt);

    if (this.mockAd) {
      this.mockAd.elapsed += dt;
      if (this.mockAd.elapsed >= this.mockAd.dur) {
        const cb = this.mockAd.cb;
        this.mockAd = null;
        AUDIO.setBgmDuck(false);
        this.adsWatched++;
        if (cb) cb();
      }
    }

    if (this.isDealing) {
      this.dealElapsed += dt;
      if (this.dealElapsed < this.dealTotalDur - 0.16 && this.dealElapsed - this.lastDealSfxAt >= 0.072) {
        this.lastDealSfxAt = this.dealElapsed;
        AUDIO.playDeal(Math.min(1, this.dealElapsed / Math.max(0.3, this.dealTotalDur)));
      }
      let still = false;
      for (const a of this.animals) {
        if (a.state !== "DEAL") continue;
        if (this.dealElapsed < a.dealDelay) { a.dealAlpha = 0; still = true; }
        else {
          const u = Math.min(1, (this.dealElapsed - a.dealDelay) / a.dealDur);
          const ease = 1 - Math.pow(1 - u, 3);
          const arc = Math.sin(u * Math.PI);
          a.x = a.dealStartX + (a.homeX - a.dealStartX) * ease + a.dealArcDir * arc;
          a.y = a.dealStartY + (a.homeY - a.dealStartY) * ease;
          a.dealLiftY = -arc * 32;
          a.dealScale = 0.38 + ease * 0.62 + arc * 0.10;
          a.dealAlpha = Math.min(1, u * 4.5);
          a.dealSpin = (1 - ease) * -0.65;
          if (u >= 1) {
            a.x = a.homeX; a.y = a.homeY; a.state = "IDLE"; a.st = 0;
            a.dealScale = 1; a.dealAlpha = 1; a.dealLiftY = 0; a.dealSpin = 0; a.dealLandBounce = 1.0;
          } else still = true;
        }
      }
      if (!still) this.isDealing = false;
    }

    const bodyW = this.cellStep * 1.24;
    for (const a of this.animals) {
      if (a.state === "GONE" || a.state === "DEAL") continue;
      a.st += dt;
      if (a.dealLandBounce > 0) a.dealLandBounce = Math.max(0, a.dealLandBounce - dt * 9.5);
      if (a.state === "RUN") {
        const speed = Math.max(440, this.W * 1.45);
        a.x += Math.cos(a.ang) * speed * dt;
        a.y += Math.sin(a.ang) * speed * dt;
        if (Math.random() < 0.45) this.spawnSmoke(a.x - Math.cos(a.ang) * bodyW * 0.48, a.y - Math.sin(a.ang) * bodyW * 0.48, Math.max(16, bodyW * 0.52), -Math.cos(a.ang) * 40, -Math.sin(a.ang) * 40);
        if (a.x < -80 || a.x > this.W + 80 || a.y < -80 || a.y > this.H + 80) { a.state = "GONE"; this.checkAllCleared(); }
      } else if (a.state === "BONK") {
        const dur = a.bonkRunDur || 0.12;
        if (a.st < dur) {
          const u = a.st / dur;
          a.x = a.bonkStartX + (a.bonkImpactX - a.bonkStartX) * u;
          a.y = a.bonkStartY + (a.bonkImpactY - a.bonkStartY) * u;
        } else if (!a.bonkHit) {
          a.bonkHit = true; a.x = a.bonkImpactX; a.y = a.bonkImpactY;
          AUDIO.playBonk(a.sp);
          this.shakeTime = 0.18; this.shakeMag = 5;
          if (a.blockerRef && a.blockerRef.state === "IDLE") { a.blockerRef.state = "SHOCKED"; a.blockerRef.st = 0; }
          this.spawnPop(a.x, a.y - 16, "咚!", "#ff6b6b");
        } else if (a.st < dur + 0.14) {
          const u = (a.st - dur) / 0.14;
          const ease = 1 - Math.pow(1 - u, 2);
          a.x = a.bonkImpactX + (a.homeX - a.bonkImpactX) * ease;
          a.y = a.bonkImpactY + (a.homeY - a.bonkImpactY) * ease;
        } else {
          a.x = a.homeX; a.y = a.homeY;
          if (a.st > dur + 0.78) { a.state = "IDLE"; a.st = 0; }
        }
      } else if (a.state === "SHOCKED") {
        if (a.st > 0.70) { a.state = "IDLE"; a.st = 0; }
      } else if (a.state === "GRAB") {
        if (a.st > 0.56) { a.state = "GONE"; this.checkAllCleared(); }
      } else if (a.state === "FLIP") {
        const u = Math.min(1, a.st / 0.34);
        a.ang = a.flipStartAng + (a.flipEndAng - a.flipStartAng) * (1 - Math.pow(1 - u, 3));
        if (u >= 1) { a.ang = DIRS[a.dir].ang; a.state = "IDLE"; a.st = 0; }
      }
    }

    const ctx = this.ctx;
    ctx.save();
    if (this.shakeTime > 0) ctx.translate((Math.random() - 0.5) * this.shakeMag, (Math.random() - 0.5) * this.shakeMag);

    if (this.imgs.scene && this.imgs.scene.width) ctx.drawImage(this.imgs.scene, 0, 0, this.W, this.H);
    else { ctx.fillStyle = "#a5d37d"; ctx.fillRect(0, 0, this.W, this.H); }

    ctx.fillStyle = "rgba(255,253,232,0.5)";
    for (const pt of this.petals) {
      pt.x = (pt.x + pt.vx * dt) % 1; pt.y = (pt.y + pt.vy * dt) % 1;
      ctx.beginPath(); ctx.arc(pt.x * this.W + Math.sin(t * 1.5 + pt.ph) * 6, pt.y * this.H, pt.sz, 0, Math.PI * 2); ctx.fill();
    }

    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const s = this.smokes[i]; s.life += dt;
      if (s.life >= s.maxLife) { this.smokes.splice(i, 1); continue; }
      s.x += s.vx * dt; s.y += s.vy * dt;
      const pr = s.life / s.maxLife;
      ctx.save(); ctx.globalAlpha = (1 - pr) * 0.85; ctx.translate(s.x, s.y); ctx.rotate(s.rot + pr * 0.4);
      const sz = s.scale * (0.55 + pr * 0.85);
      this._drawSprite(this.imgs.vfx.vfx_smoke, sz, sz * 0.78, 0.5, 0.5);
      ctx.restore();
    }

    const drawList = this.animals.filter(a => a.state !== "GONE").sort((a, b) => {
      const pa = (a.state === "RUN" || a.state === "GRAB") ? 10000 : (a.state === "DEAL" ? 8000 + a.dealDelay * 100 : (a.state === "BONK" ? 5000 + a.y : a.y));
      const pb = (b.state === "RUN" || b.state === "GRAB") ? 10000 : (b.state === "DEAL" ? 8000 + b.dealDelay * 100 : (b.state === "BONK" ? 5000 + b.y : b.y));
      return pa - pb;
    });
    for (const a of drawList) this._drawAnimal(a, bodyW, t);

    for (let i = this.pops.length - 1; i >= 0; i--) {
      const p = this.pops[i]; p.life += dt;
      if (p.life >= p.maxLife) { this.pops.splice(i, 1); continue; }
      const pr = p.life / p.maxLife;
      ctx.save(); ctx.globalAlpha = 1 - pr;
      ctx.font = "900 15px sans-serif"; ctx.textAlign = "center";
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 4; ctx.strokeText(p.text, p.x, p.y - pr * 30);
      ctx.fillStyle = p.color; ctx.fillText(p.text, p.x, p.y - pr * 30);
      ctx.restore();
    }

    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const c = this.confetti[i];
      c.x += c.vx * dt; c.y += c.vy * dt; c.vy += 460 * dt; c.rot += c.vr * dt;
      if (c.y > this.H + 20) { this.confetti.splice(i, 1); continue; }
      ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot);
      ctx.fillStyle = c.color; ctx.fillRect(-c.sz * 0.5, -c.sz * 0.5, c.sz, c.sz * 0.65);
      ctx.restore();
    }

    ctx.restore();
    this._drawHUD(t);
  }
}

module.exports = AnimalEscapeGame;
