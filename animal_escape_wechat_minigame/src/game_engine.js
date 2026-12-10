// 萌宠大逃脱 · 微信小游戏纯 Canvas 2D 引擎（无 ctx.roundRect、无 Canvas Emoji、零前导 / 路径）
const LEVELS = require("./levels_data.js");
const MANIFEST = require("./assets_manifest.js");
const AUDIO = require("./audio_manager.js");

const SPECIES_NAMES = ["pig_pink","cat_orange","cow_milk","sheep_white","corgi_gold","capybara_zen","bunny_pink","mouse_gray","fox_orange"];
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
    this.DPR = Math.min(sys.pixelRatio || 2, (typeof wx !== "undefined" && wx.__isWebShim) ? 1.5 : 2);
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
    this.bakedIdle = {};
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
    this.showSettings = false;
    this.showLevelMap = false;
    this.mapPage = 0;
    this.clearedSet = new Set();
    this._loadProgress();
    this._initWeChatLifecycle();
    this._bindTouch();
    this.loadLevel(this.curLvlIdx || 0);

    this.lastTs = Date.now();
    const loop = () => {
      this._tick();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  _loadProgress() {
    try {
      let raw = null;
      if (typeof wx !== "undefined" && wx.getStorageSync) raw = wx.getStorageSync("animal_escape_save_v8");
      else if (typeof localStorage !== "undefined") raw = localStorage.getItem("animal_escape_save_v8");
      if (raw) {
        const d = (typeof raw === "string") ? JSON.parse(raw) : raw;
        if (typeof d.curLvlIdx === "number" && d.curLvlIdx >= 0 && d.curLvlIdx < LEVELS.length) this.curLvlIdx = d.curLvlIdx;
        if (Array.isArray(d.cleared)) this.clearedSet = new Set(d.cleared);
        if (typeof d.vibeOn === "boolean") this.vibeOn = d.vibeOn;
        if (typeof d.bgmOn === "boolean") AUDIO.bgmOn = d.bgmOn;
        if (typeof d.bgmIdx === "number") AUDIO.setBgmIndex(d.bgmIdx);
      }
    } catch (e) {}
  }

  _saveProgress() {
    try {
      const payload = JSON.stringify({
        curLvlIdx: this.curLvlIdx,
        cleared: Array.from(this.clearedSet),
        vibeOn: this.vibeOn,
        bgmOn: AUDIO.bgmOn,
        bgmIdx: AUDIO.bgmIdx
      });
      if (typeof wx !== "undefined" && wx.setStorageSync) wx.setStorageSync("animal_escape_save_v8", payload);
      else if (typeof localStorage !== "undefined") localStorage.setItem("animal_escape_save_v8", payload);
    } catch (e) {}
  }

  _initWeChatLifecycle() {
    try {
      if (typeof wx !== "undefined") {
        if (wx.showShareMenu) wx.showShareMenu({ withShareTicket: true, menus: ["shareAppMessage", "shareTimeline"] });
        if (wx.onShareAppMessage) {
          wx.onShareAppMessage(() => ({
            title: "我已经冲到第" + (this.curLvlIdx + 1) + "关啦！这群小动物你能全挪走吗？"
          }));
        }
        if (wx.onHide) wx.onHide(() => AUDIO.pauseForLifecycle());
        if (wx.onShow) wx.onShow(() => AUDIO.resumeFromLifecycle());
        if (wx.onAudioInterruptionBegin) wx.onAudioInterruptionBegin(() => AUDIO.pauseForLifecycle());
        if (wx.onAudioInterruptionEnd) wx.onAudioInterruptionEnd(() => AUDIO.resumeFromLifecycle());
      }
      if (typeof document !== "undefined" && document.addEventListener) {
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) AUDIO.pauseForLifecycle();
          else AUDIO.resumeFromLifecycle();
        });
      }
    } catch (e) {}
  }

  reportEvent(name, params) {
    try {
      const data = Object.assign({ lvl: this.curLvlIdx + 1 }, params || {});
      if (typeof wx !== "undefined" && wx.reportEvent) {
        wx.reportEvent(name, data);
      } else if (typeof window !== "undefined") {
        window.__GAME_EVENTS__ = window.__GAME_EVENTS__ || [];
        window.__GAME_EVENTS__.push({ t: Date.now(), event: name, data });
      }
    } catch (e) {}
  }

  shareScore() {
    try {
      if (typeof wx !== "undefined" && wx.shareAppMessage) {
        wx.shareAppMessage({ title: "我刚通关《萌宠大逃脱》第" + (this.curLvlIdx + 1) + "关（最高连击 x" + Math.max(1, this.maxCombo) + "），敢来挑战吗？" });
      } else {
        this.showToast("已生成战绩卡片，微信端可直接分享给好友！");
      }
    } catch (e) {}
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
    this.reportEvent("ad_reward_grant", { prop: label });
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
    const topSpace = this.safeTop + 76;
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
    this._saveProgress();
    this.showSettings = false; this.showLevelMap = false;
    const rawList = lvl.a || lvl.animals || [];
    this.totalAnimals = rawList.length;
    this.animals = rawList.map((row, i) => {
      const isArr = Array.isArray(row);
      const u = isArr ? row[0] : row.u;
      const v = isArr ? row[1] : row.v;
      const dir = isArr ? row[2] : row.dir;
      const sp = isArr ? (SPECIES_NAMES[row[3]] || "pig_pink") : row.sp;
      const isKnot = isArr ? !!row[4] : !!row.isKnot;
      const axis = dir <= 1 ? "U" : "V";
      return {
        id: i, u, v, dir, axis, sp, isKnot,
        state: "IDLE", st: 0,
        x: 0, y: 0, homeX: 0, homeY: 0,
        ang: DIRS[dir].ang,
        bonkStartX: 0, bonkStartY: 0, bonkImpactX: 0, bonkImpactY: 0, bonkRunDur: 0.12, bonkSteps: 0,
        flipStartAng: 0, flipEndAng: 0,
        phase: i * 1.13 + (u * 0.37) + (v * 0.51),
        dealDelay: 0, dealDur: 0.26, dealStartX: 0, dealStartY: 0, dealArcDir: 0, dealScale: 1, dealAlpha: 1, dealLiftY: 0, dealSpin: 0, dealLandBounce: 0
      };
    });
    this.activeTool = null; this.hintId = null;
    this.moves = 0; this.bonks = 0; this.combo = 0; this.maxCombo = 0; this.comboTimer = 0; this.praiseMega = false; AUDIO.resetLevelVoiceState(); this.adsWatched = 0;
    this.deadlockedNow = false; this.deadlockBonks = 0; this.nudgeActive = false; this.levelWon = false;
    this.mockAd = null; this.praiseTimer = 0; this.toastTimer = 0;
    this.smokes.length = 0; this.pops.length = 0; this.confetti.length = 0;
    this.recomputeGridLayout();
    this.setupCardDealEntrance();
    this.reportEvent("level_start", { total: this.totalAnimals });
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
      if (!this.deadlockedNow) this.reportEvent("level_deadlock", { pct: this.getProgress().pct, rem: active.length });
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
    this.clearedSet.add(this.curLvlIdx);
    this._saveProgress();
    this.deadlockedNow = false; this.nudgeActive = false;
    this.vibrate("heavy"); AUDIO.playWin();
    this.reportEvent("level_win", { moves: this.moves, max_combo: this.maxCombo, ads: this.adsWatched });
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
        else if (hitRect(px, py, this.uiRects.winShare)) { AUDIO.playClick(); this.shareScore(); }
        else if (hitRect(px, py, this.uiRects.winNext)) { AUDIO.playClick(); this.loadLevel(this.curLvlIdx + 1); }
        return;
      }

      // 2b. 设置弹窗拦截
      if (this.showSettings) {
        if (hitRect(px, py, this.uiRects.setClose)) { AUDIO.playClick(); this.showSettings = false; return; }
        if (hitRect(px, py, this.uiRects.setBgm)) { AUDIO.toggleBgm(); this._saveProgress(); return; }
        if (hitRect(px, py, this.uiRects.setBgmStyle)) { AUDIO.playClick(); AUDIO.switchBgm(); this._saveProgress(); return; }
        if (hitRect(px, py, this.uiRects.setVibe)) { this.vibeOn = !this.vibeOn; AUDIO.playClick(); if (this.vibeOn) this.vibrate("light"); this._saveProgress(); return; }
        if (hitRect(px, py, this.uiRects.setRestart)) { AUDIO.playClick(); this.showSettings = false; this.loadLevel(this.curLvlIdx); return; }
        if (!hitRect(px, py, this.uiRects.setPanel)) { this.showSettings = false; }
        return;
      }

      // 2c. 105关选关地图弹窗拦截
      if (this.showLevelMap) {
        if (hitRect(px, py, this.uiRects.mapClose)) { AUDIO.playClick(); this.showLevelMap = false; return; }
        if (hitRect(px, py, this.uiRects.mapPrev)) { AUDIO.playClick(); this.mapPage = Math.max(0, this.mapPage - 1); return; }
        if (hitRect(px, py, this.uiRects.mapNext)) {
          AUDIO.playClick();
          const maxP = Math.ceil(LEVELS.length / 15) - 1;
          this.mapPage = Math.min(maxP, this.mapPage + 1);
          return;
        }
        if (this.uiRects.mapCells) {
          for (const mc of this.uiRects.mapCells) {
            if (hitRect(px, py, mc)) {
              AUDIO.playClick();
              this.showLevelMap = false;
              this.loadLevel(mc.idx);
              return;
            }
          }
        }
        if (!hitRect(px, py, this.uiRects.mapPanel)) { this.showLevelMap = false; }
        return;
      }

      // 3. 顶部精致按钮（设置 / 105关选关）
      if (this.activeTool && hitRect(px, py, this.uiRects.toolBanner)) { AUDIO.playClick(); this.activeTool = null; return; }
      if (hitRect(px, py, this.uiRects.btnSettings)) { AUDIO.playClick(); this.showSettings = true; return; }
      if (hitRect(px, py, this.uiRects.btnMap)) {
        AUDIO.playClick();
        this.mapPage = Math.floor(this.curLvlIdx / 15);
        this.showLevelMap = true;
        return;
      }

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

  _getBakedIdle(sp) {
    if (this.bakedIdle[sp]) return this.bakedIdle[sp];
    const spImgs = this.imgs.species[sp];
    const spMeta = MANIFEST.species[sp];
    const cfg = MANIFEST.speciesCfg[sp];
    if (!spImgs || !spImgs.body || !spImgs.body.width || !spImgs.head_normal || !spImgs.head_normal.width || !spImgs.tail || !spImgs.tail.width || !spImgs.paw_nub || !spImgs.paw_nub.width) {
      return null;
    }
    const oc = (typeof wx !== "undefined" && wx.createCanvas)
      ? wx.createCanvas()
      : (typeof document !== "undefined" ? document.createElement("canvas") : null);
    if (!oc || !oc.getContext) return null;
    // Reference base size BW = 96px -> canvas 210x160 centered at (105, 80)
    const BW = 96;
    const BH = BW * (spMeta.body.h / spMeta.body.w) * 1.07;
    const HH = BH * cfg.headScaleH;
    const HW = HH * (spMeta.head_normal.w / spMeta.head_normal.h);
    const TW = BW * cfg.tailScaleW;
    const TH = TW * (spMeta.tail.h / spMeta.tail.w);
    const NW = BW * cfg.nubW;
    const NH = NW * (spMeta.paw_nub.h / spMeta.paw_nub.w);

    const CW = 210, CH = 160;
    oc.width = CW; oc.height = CH;
    const c = oc.getContext("2d");
    c.translate(CW * 0.5, CH * 0.5);

    // Shadow
    c.fillStyle = "rgba(38, 28, 18, 0.15)";
    c.beginPath(); c.ellipse(0, 4, BW * 0.58, BH * 0.48, 0, 0, Math.PI * 2); c.fill();

    // 4 paw nubs
    const nubs = [
      { bx: cfg.nubFX * BW, by: -cfg.nubFY * BH, fy: false, rot: -0.10 },
      { bx: cfg.nubFX * BW, by:  cfg.nubFY * BH, fy: true,  rot:  0.10 },
      { bx: cfg.nubBX * BW, by: -cfg.nubBY * BH, fy: false, rot: -0.22 },
      { bx: cfg.nubBX * BW, by:  cfg.nubBY * BH, fy: true,  rot:  0.22 },
    ];
    for (const nb of nubs) {
      c.save(); c.translate(nb.bx, nb.by); c.rotate(nb.rot);
      if (nb.fy) c.scale(1, -1);
      c.drawImage(spImgs.paw_nub, -NW * 0.25, -NH * 0.50, NW, NH);
      c.restore();
    }
    // Tail
    c.save(); c.translate(cfg.tailX * BW, 0);
    c.drawImage(spImgs.tail, -TW * cfg.tailPivot[0], -TH * cfg.tailPivot[1], TW, TH);
    c.restore();
    // Body
    c.drawImage(spImgs.body, -BW * 0.5, -BH * 0.5, BW, BH);
    // Head
    c.save(); c.translate(cfg.headX * BW, 0);
    c.drawImage(spImgs.head_normal, -HW * cfg.headPivotX, -HH * 0.5, HW, HH);
    c.restore();

    const entry = { canvas: oc, cw: CW, ch: CH, refBW: BW };
    this.bakedIdle[sp] = entry;
    return entry;
  }

  _drawAnimal(a, bodyW, t) {
    if (a.state === "DEAL" && a.dealAlpha <= 0.01) return;
    const ctx = this.ctx;

    // 60FPS 高速合图通道：IDLE 与 DEAL 状态直接 1 次 drawImage 绘制预烘焙合图，减少 8x 绘图开销！
    if (a.state === "IDLE" || a.state === "DEAL") {
      const baked = this._getBakedIdle(a.sp);
      if (baked) {
        const sc = bodyW / baked.refBW;
        const p = t + a.phase;
        let sx = sc, sy = sc, rot = a.ang, liftY = 0, alpha = 1;
        if (a.state === "DEAL") {
          sx = sc * a.dealScale; sy = sc * a.dealScale;
          alpha = a.dealAlpha; liftY = a.dealLiftY; rot = a.ang + a.dealSpin;
        } else {
          const br = Math.sin(p * 2.5);
          const lb = a.dealLandBounce > 0 ? Math.sin(a.dealLandBounce * Math.PI) * 0.14 : 0;
          sx = sc * (1 + br * 0.022 + lb);
          sy = sc * (1 - br * 0.016 - lb * 0.8);
        }
        ctx.save();
        if (alpha < 0.99) ctx.globalAlpha = alpha;
        ctx.translate(a.x, a.y + liftY);
        if (this.hintId === a.id && a.state === "IDLE") {
          const pulse = 0.5 + 0.5 * Math.sin(t * 7);
          ctx.save(); ctx.rotate(a.ang);
          ctx.strokeStyle = "#fff176"; ctx.lineWidth = 3.8; ctx.globalAlpha = 0.65 + pulse * 0.35;
          ctx.beginPath(); ctx.ellipse(0, 0, bodyW * (0.86 + pulse * 0.10), bodyW * (0.64 + pulse * 0.10), 0, 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }
        ctx.rotate(rot);
        ctx.scale(sx, sy);
        ctx.drawImage(baked.canvas, -baked.cw * 0.5, -baked.ch * 0.5);
        ctx.restore();
        return;
      }
    }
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

  _drawStar(ctx, cx, cy, r, fill, stroke) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI * 0.5 + i * Math.PI / 5;
      const rad = (i % 2 === 0) ? r : r * 0.45;
      const x = cx + Math.cos(ang) * rad, y = cy + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
  }

  _drawHUD(t) {
    const ctx = this.ctx;
    const W = this.W, H = this.H, topY = this.safeTop;
    const lvl = LEVELS[this.curLvlIdx];
    const prog = this.getProgress();
    const parts = (lvl.title || ("第" + (this.curLvlIdx + 1) + "关")).split("·");
    const lvlMain = (parts[0] || "").trim();
    const lvlSub = ((parts[1] || "").trim()) + (lvl.ch ? (" · " + lvl.ch) : "");

    // === 1. 顶部商业级清爽 HUD（左：设置+105关选关圆钮 | 中：双行木质大铭牌 | 右：动态进度仪表）===
    const setR = { x: 10, y: topY, w: 36, h: 36 };
    const mapR = { x: 52, y: topY, w: 36, h: 36 };
    const progW = Math.min(110, Math.max(94, W * 0.27));
    const progR = { x: W - progW - 10, y: topY, w: progW, h: 36 };
    const titleX = mapR.x + mapR.w + 8;
    const titleW = Math.max(106, progR.x - titleX - 8);
    const titleR = { x: titleX, y: topY - 1, w: titleW, h: 38 };

    this.uiRects.btnSettings = setR;
    this.uiRects.btnMap = mapR;

    const drawRoundBtn = (r, bgTop, bgBot, iconFn) => {
      ctx.fillStyle = "#38241A"; rrect(ctx, r.x, r.y + 3, r.w, r.h, 12); ctx.fill();
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, bgTop); g.addColorStop(1, bgBot);
      ctx.fillStyle = g; rrect(ctx, r.x, r.y, r.w, r.h, 12); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.35)"; rrect(ctx, r.x + 5, r.y + 3, r.w - 10, 5, 3); ctx.fill();
      ctx.save();
      ctx.translate(r.x + r.w * 0.5, r.y + r.h * 0.5);
      iconFn(ctx);
      ctx.restore();
    };

    // 设置圆钮（齿轮矢量）
    drawRoundBtn(setR, "#7cd957", "#48a828", (c) => {
      c.strokeStyle = "#fffaf0"; c.lineWidth = 2.6;
      c.beginPath(); c.arc(0, 0, 5.5, 0, Math.PI * 2); c.stroke();
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3;
        c.beginPath();
        c.moveTo(Math.cos(a) * 6.5, Math.sin(a) * 6.5);
        c.lineTo(Math.cos(a) * 10, Math.sin(a) * 10);
        c.stroke();
      }
    });

    // 105关选关圆钮（九宫格矢量）
    drawRoundBtn(mapR, "#ffbf47", "#e58917", (c) => {
      c.fillStyle = "#fffaf0";
      for (let gy = -1; gy <= 1; gy++) {
        for (let gx = -1; gx <= 1; gx++) {
          rrect(c, gx * 6.5 - 2.2, gy * 6.5 - 2.2, 4.4, 4.4, 1.2);
          c.fill();
        }
      }
    });

    // 中央双行精致关卡铭牌
    ctx.fillStyle = "#38241A"; rrect(ctx, titleR.x, titleR.y + 3.5, titleR.w, titleR.h, 13); ctx.fill();
    const tg = ctx.createLinearGradient(0, titleR.y, 0, titleR.y + titleR.h);
    tg.addColorStop(0, "#d89c5e"); tg.addColorStop(1, "#ad6d34");
    ctx.fillStyle = tg; rrect(ctx, titleR.x, titleR.y, titleR.w, titleR.h, 13); ctx.fill();
    ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.28)"; rrect(ctx, titleR.x + 10, titleR.y + 3, titleR.w - 20, 5, 3); ctx.fill();
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "#fffdf5"; ctx.font = "900 14px sans-serif";
    ctx.fillText(lvlMain, titleR.x + titleR.w * 0.5, titleR.y + 13.5);
    ctx.fillStyle = "#ffe9a8"; ctx.font = "bold 9.5px sans-serif";
    ctx.fillText(lvlSub, titleR.x + titleR.w * 0.5, titleR.y + 28);

    // 右侧动态进度条胶囊
    ctx.fillStyle = "#38241A"; rrect(ctx, progR.x, progR.y + 3, progR.w, progR.h, 12); ctx.fill();
    ctx.fillStyle = "rgba(56,36,26,0.92)"; rrect(ctx, progR.x, progR.y, progR.w, progR.h, 12); ctx.fill();
    ctx.strokeStyle = "#ffe5a3"; ctx.lineWidth = 2; ctx.stroke();
    const barX = progR.x + 8, barY = progR.y + 21, barW = progR.w - 16, barH = 8;
    ctx.fillStyle = "rgba(255,255,255,0.18)"; rrect(ctx, barX, barY, barW, barH, 4); ctx.fill();
    const fillW = Math.max(prog.pct > 0 ? 6 : 0, Math.round(barW * (prog.pct / 100)));
    if (fillW > 0) {
      const fg = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      fg.addColorStop(0, "#7ee85a"); fg.addColorStop(1, "#ffd43b");
      ctx.fillStyle = fg; rrect(ctx, barX, barY, fillW, barH, 4); ctx.fill();
    }
    ctx.fillStyle = "#fff8dc"; ctx.font = "bold 10.5px sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(prog.pct + "% · 剩" + prog.left + "只", progR.x + progR.w * 0.5, progR.y + 11.5);

    // 连击胶囊（紧贴铭牌下方，居中醒目）
    if (this.combo >= 2) {
      const cw = 104, ch = 28, cx = (W - cw) * 0.5, cy = topY + 44;
      ctx.fillStyle = "#38241A"; rrect(ctx, cx, cy + 3, cw, ch, 12); ctx.fill();
      const cg = ctx.createLinearGradient(0, cy, 0, cy + ch);
      cg.addColorStop(0, "#ffe46b"); cg.addColorStop(1, "#f5ab1f");
      ctx.fillStyle = cg; rrect(ctx, cx, cy, cw, ch, 12); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.font = "900 13.5px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 3.5; ctx.strokeText("连击 X" + this.combo, W * 0.5, cy + ch * 0.5 + 1);
      ctx.fillStyle = "#ffffff"; ctx.fillText("连击 X" + this.combo, W * 0.5, cy + ch * 0.5 + 1);
    }

    // 惊叹夸奖飘字 (Amazing! / Unbelievable!!)
    if (this.praiseTimer > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.praiseTimer * 2.5);
      ctx.font = this.praiseMega ? "italic 900 31px sans-serif" : "italic 900 26px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 5.5; ctx.strokeText(this.praiseText, W * 0.5, topY + 90);
      ctx.fillStyle = this.praiseMega ? "#ff6bf5" : "#fff275"; ctx.fillText(this.praiseText, W * 0.5, topY + 90);
      ctx.restore();
    }

    // 道具提示横幅（点击横幅可直接取消道具模式）
    if (this.activeTool) {
      const txt = this.activeTool === "GRAB" ? "抓走模式：点动物带走（点此取消）" : "翻转模式：点动物掉头（点此取消）";
      const bw = Math.min(W - 24, 264), bh = 28, bx = (W - bw) * 0.5, by = topY + 44;
      this.uiRects.toolBanner = { x: bx, y: by, w: bw, h: bh };
      ctx.fillStyle = "rgba(56,36,26,0.92)"; rrect(ctx, bx, by, bw, bh, 14); ctx.fill();
      ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#ffd166"; ctx.font = "bold 11px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(txt, W * 0.5, by + bh * 0.5);
    } else {
      this.uiRects.toolBanner = null;
    }

    // 第1关首触轻量引导气泡（零拦截，点中第一只自动消失）
    if (this.curLvlIdx === 0 && this.moves === 0 && !this.isDealing && !this.levelWon && !this.showSettings && !this.showLevelMap) {
      const tipW = Math.min(W - 28, 286), tipH = 28, tipX = (W - tipW) * 0.5, tipY = H - 108;
      ctx.save();
      ctx.globalAlpha = 0.85 + 0.15 * Math.sin(t * 4);
      ctx.fillStyle = "rgba(56,36,26,0.88)"; rrect(ctx, tipX, tipY, tipW, tipH, 14); ctx.fill();
      ctx.strokeStyle = "#ffe066"; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = "#fff8dc"; ctx.font = "bold 11.5px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("轻点前方无阻挡的小动物，帮它们全部逃出牧场！", W * 0.5, tipY + tipH * 0.5);
      ctx.restore();
    }

    // 软提示
    if (this.toastTimer > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.toastTimer * 2);
      const tw = Math.min(W - 24, 276), th = 30, tx = (W - tw) * 0.5, ty = H - 110;
      ctx.fillStyle = "rgba(56,36,26,0.92)"; rrect(ctx, tx, ty, tw, th, 15); ctx.fill();
      ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#fff8e6"; ctx.font = "bold 11.5px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(this.toastText, W * 0.5, ty + th * 0.5);
      ctx.restore();
    }

    // === 2. 底部 4 个竞品风格天蓝色立体卡通道具按钮 ===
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
      ctx.fillStyle = "rgba(255,255,255,0.42)"; rrect(ctx, rx + 7, ry + 4, bw - 14, 7, 4); ctx.fill();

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

      ctx.font = "900 12px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.strokeStyle = "#2b1a12"; ctx.lineWidth = 3.2; ctx.strokeText(p.label, 0, 16);
      ctx.fillStyle = "#ffffff"; ctx.fillText(p.label, 0, 16);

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

    // === 3. 设置弹窗 ===
    if (this.showSettings) {
      ctx.fillStyle = "rgba(18,24,14,0.68)"; ctx.fillRect(0, 0, W, H);
      const mw = Math.min(290, W - 36), mh = 266, mx = (W - mw) * 0.5, my = (H - mh) * 0.5;
      this.uiRects.setPanel = { x: mx, y: my, w: mw, h: mh };
      ctx.fillStyle = "#38241A"; rrect(ctx, mx, my + 5, mw, mh, 20); ctx.fill();
      ctx.fillStyle = "#fffaf0"; rrect(ctx, mx, my, mw, mh, 20); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 3; ctx.stroke();

      ctx.fillStyle = "#38241A"; ctx.font = "900 17px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("游戏设置", W * 0.5, my + 28);

      const closeR = { x: mx + mw - 38, y: my + 12, w: 28, h: 28 };
      this.uiRects.setClose = closeR;
      ctx.fillStyle = "#f2dec0"; rrect(ctx, closeR.x, closeR.y, closeR.w, closeR.h, 14); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#38241A"; ctx.font = "900 14px sans-serif";
      ctx.fillText("X", closeR.x + 14, closeR.y + 15);

      const drawOptBtn = (key, y, label, valText, activeColor) => {
        const r = { x: mx + 20, y: y, w: mw - 40, h: 42 };
        this.uiRects[key] = r;
        ctx.fillStyle = activeColor; rrect(ctx, r.x, r.y, r.w, r.h, 12); ctx.fill();
        ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.2; ctx.stroke();
        ctx.textAlign = "left"; ctx.fillStyle = "#38241A"; ctx.font = "bold 13px sans-serif";
        ctx.fillText(label, r.x + 14, r.y + 22);
        ctx.textAlign = "right"; ctx.fillStyle = "#38241A"; ctx.font = "900 13px sans-serif";
        ctx.fillText(valText, r.x + r.w - 14, r.y + 22);
      };
      drawOptBtn("setBgm", my + 56, "背景音乐", AUDIO.bgmOn ? "已开启" : "已关闭", AUDIO.bgmOn ? "#d4f7b8" : "#eee7db");
      drawOptBtn("setBgmStyle", my + 108, "曲风切换", AUDIO.getBgmLabel() + " >", "#fff0b3");
      drawOptBtn("setVibe", my + 160, "触感震动", this.vibeOn ? "已开启" : "已关闭", this.vibeOn ? "#d4f7b8" : "#eee7db");
      drawOptBtn("setRestart", my + 212, "重新开始本关", "重玩 >", "#ffd5c2");
    }

    // === 4. 105关选关冒险地图弹窗 ===
    if (this.showLevelMap) {
      ctx.fillStyle = "rgba(18,24,14,0.72)"; ctx.fillRect(0, 0, W, H);
      const mw = Math.min(324, W - 24), mh = 376, mx = (W - mw) * 0.5, my = (H - mh) * 0.5;
      this.uiRects.mapPanel = { x: mx, y: my, w: mw, h: mh };
      ctx.fillStyle = "#38241A"; rrect(ctx, mx, my + 5, mw, mh, 20); ctx.fill();
      ctx.fillStyle = "#fffaf0"; rrect(ctx, mx, my, mw, mh, 20); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 3; ctx.stroke();

      const totalPages = Math.ceil(LEVELS.length / 15);
      const startIdx = this.mapPage * 15;
      const endIdx = Math.min(LEVELS.length, startIdx + 15);
      const chTitle = (LEVELS[startIdx] && LEVELS[startIdx].ch) ? LEVELS[startIdx].ch : "冒险关卡";

      ctx.fillStyle = "#38241A"; ctx.font = "900 16px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("关卡地图 (" + this.clearedSet.size + "/" + LEVELS.length + ")", W * 0.5, my + 26);
      ctx.fillStyle = "#9c6b3b"; ctx.font = "bold 11px sans-serif";
      ctx.fillText("第 " + (startIdx + 1) + "-" + endIdx + " 关 · " + chTitle, W * 0.5, my + 46);

      const closeR = { x: mx + mw - 38, y: my + 12, w: 28, h: 28 };
      this.uiRects.mapClose = closeR;
      ctx.fillStyle = "#f2dec0"; rrect(ctx, closeR.x, closeR.y, closeR.w, closeR.h, 14); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#38241A"; ctx.font = "900 14px sans-serif";
      ctx.fillText("X", closeR.x + 14, closeR.y + 15);

      const cols = 3, rows = 5, pad = 16, gx = 8, gy = 8;
      const cw = (mw - pad * 2 - gx * (cols - 1)) / cols;
      const ch = 44;
      this.uiRects.mapCells = [];
      for (let i = 0; i < endIdx - startIdx; i++) {
        const lvlIdx = startIdx + i;
        const lvItem = LEVELS[lvlIdx];
        const col = i % cols, row = Math.floor(i / cols);
        const cx = mx + pad + col * (cw + gx);
        const cy = my + 64 + row * (ch + gy);
        const isCur = (lvlIdx === this.curLvlIdx);
        const isClr = this.clearedSet.has(lvlIdx);
        this.uiRects.mapCells.push({ x: cx, y: cy, w: cw, h: ch, idx: lvlIdx });

        ctx.fillStyle = isCur ? "#ffd54f" : (isClr ? "#d8f5c4" : "#f5ebd8");
        rrect(ctx, cx, cy, cw, ch, 10); ctx.fill();
        ctx.strokeStyle = isCur ? "#d96b1f" : "#38241A"; ctx.lineWidth = isCur ? 2.6 : 1.8; ctx.stroke();

        ctx.fillStyle = "#38241A"; ctx.font = "900 12px sans-serif"; ctx.textAlign = "center";
        ctx.fillText("第" + (lvlIdx + 1) + "关", cx + cw * 0.5, cy + 16);
        const shName = (lvItem.title.split("·")[1] || "").trim().slice(0, 4);
        ctx.fillStyle = isClr ? "#2d7d22" : "#7a5c47"; ctx.font = "bold 9.5px sans-serif";
        ctx.fillText(isClr ? ("已通 · " + shName) : shName, cx + cw * 0.5, cy + 32);
      }

      // 分页按钮
      const prevP = { x: mx + 18, y: my + mh - 46, w: 86, h: 34 };
      const nextP = { x: mx + mw - 104, y: my + mh - 46, w: 86, h: 34 };
      this.uiRects.mapPrev = prevP; this.uiRects.mapNext = nextP;
      const drawPg = (r, txt, dis) => {
        ctx.fillStyle = dis ? "#e6dfd3" : "#ffa828"; rrect(ctx, r.x, r.y, r.w, r.h, 10); ctx.fill();
        ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = dis ? "#999" : "#2b1506"; ctx.font = "900 12px sans-serif"; ctx.textAlign = "center";
        ctx.fillText(txt, r.x + r.w * 0.5, r.y + 18);
      };
      drawPg(prevP, "< 上一页", this.mapPage <= 0);
      drawPg(nextP, "下一页 >", this.mapPage >= totalPages - 1);
      ctx.fillStyle = "#5c4030"; ctx.font = "bold 12px sans-serif"; ctx.textAlign = "center";
      ctx.fillText((this.mapPage + 1) + " / " + totalPages, W * 0.5, my + mh - 28);
    }

    // === 5. 模拟激励视频弹窗 ===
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

    // === 6. 三星通关庆祝弹窗 ===
    if (this.levelWon) {
      ctx.fillStyle = "rgba(24,34,18,0.68)"; ctx.fillRect(0, 0, W, H);
      const mw = Math.min(300, W - 32), mh = 264, mx = (W - mw) * 0.5, my = (H - mh) * 0.5;
      ctx.fillStyle = "#38241A"; rrect(ctx, mx, my + 6, mw, mh, 22); ctx.fill();
      ctx.fillStyle = "#fffaf0"; rrect(ctx, mx, my, mw, mh, 22); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 3; ctx.stroke();

      // 顶部三颗金色矢量星星
      this._drawStar(ctx, W * 0.5 - 42, my + 24, 15, "#ffd43b", "#38241A");
      this._drawStar(ctx, W * 0.5,      my + 16, 20, "#ffe066", "#38241A");
      this._drawStar(ctx, W * 0.5 + 42, my + 24, 15, "#ffd43b", "#38241A");

      ctx.fillStyle = "#38241A"; ctx.font = "900 20px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(this.curLvlIdx === LEVELS.length - 1 ? "全 105 关通关大师！" : "通关成功！", W * 0.5, my + 58);
      ctx.fillStyle = "#7a5c47"; ctx.font = "bold 11.5px sans-serif";
      ctx.fillText(lvl.title + " · 累计通关 " + this.clearedSet.size + "/" + LEVELS.length + " 关", W * 0.5, my + 82);

      // 统计条
      ctx.fillStyle = "#f5ebd8"; rrect(ctx, mx + 18, my + 100, mw - 36, 48, 12); ctx.fill();
      ctx.fillStyle = "#d96b1f"; ctx.font = "900 15px sans-serif";
      ctx.fillText(String(this.moves), mx + mw * 0.22, my + 119);
      ctx.fillText("x" + Math.max(1, this.maxCombo), mx + mw * 0.50, my + 119);
      ctx.fillText(this.adsWatched + "次", mx + mw * 0.78, my + 119);
      ctx.fillStyle = "#5c4030"; ctx.font = "bold 11px sans-serif";
      ctx.fillText("总点击", mx + mw * 0.22, my + 138);
      ctx.fillText("最高连击", mx + mw * 0.50, my + 138);
      ctx.fillText("激励道具", mx + mw * 0.78, my + 138);

      // 主按钮：下一关
      const nxtR = { x: mx + 18, y: my + 160, w: mw - 36, h: 44 };
      this.uiRects.winNext = nxtR;
      const ng = ctx.createLinearGradient(0, nxtR.y, 0, nxtR.y + nxtR.h);
      ng.addColorStop(0, "#7ee85a"); ng.addColorStop(1, "#3ea825");
      ctx.fillStyle = ng; rrect(ctx, nxtR.x, nxtR.y, nxtR.w, nxtR.h, 13); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.6; ctx.stroke();
      ctx.fillStyle = "#ffffff"; ctx.font = "900 15px sans-serif";
      ctx.strokeStyle = "#224d14"; ctx.lineWidth = 3;
      const nxtTxt = this.curLvlIdx === LEVELS.length - 1 ? "重玩第 1 关" : ("下一关 · 第" + (this.curLvlIdx + 2) + "关");
      ctx.strokeText(nxtTxt, nxtR.x + nxtR.w * 0.5, nxtR.y + 23);
      ctx.fillText(nxtTxt, nxtR.x + nxtR.w * 0.5, nxtR.y + 23);

      // 次按钮：重玩 / 炫耀战绩
      const repR = { x: mx + 18, y: my + 212, w: (mw - 46) * 0.5, h: 38 };
      const shrR = { x: repR.x + repR.w + 10, y: my + 212, w: (mw - 46) * 0.5, h: 38 };
      this.uiRects.winReplay = repR; this.uiRects.winShare = shrR;

      ctx.fillStyle = "#eef4e8"; rrect(ctx, repR.x, repR.y, repR.w, repR.h, 11); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.fillStyle = "#38241A"; ctx.font = "900 12.5px sans-serif";
      ctx.fillText("再玩一次", repR.x + repR.w * 0.5, repR.y + 20);

      ctx.fillStyle = "#ffe066"; rrect(ctx, shrR.x, shrR.y, shrR.w, shrR.h, 11); ctx.fill();
      ctx.strokeStyle = "#38241A"; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.fillStyle = "#38241A"; ctx.font = "900 12.5px sans-serif";
      ctx.fillText("炫耀战绩", shrR.x + shrR.w * 0.5, shrR.y + 20);
    }
  }

  _tick() {
    const now = Date.now();
    const dt = Math.min(0.05, (now - this.lastTs) / 1000);
    this.lastTs = now;
    const t = now / 1000;

    if (this.comboTimer > 0 && !this.showSettings && !this.showLevelMap && !this.mockAd) { this.comboTimer -= dt; if (this.comboTimer <= 0) this.combo = 0; }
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
      if (this.dealElapsed < this.dealTotalDur - 0.16 && this.dealElapsed - this.lastDealSfxAt >= 0.095) {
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
