// WeChat Mini Game 3-Track Audio Manager (wx.createInnerAudioContext pool)
const TAP_SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19];

const BGM_TRACKS = [
  { src: "assets/audio/bgm/bgm_clover_piano.mp3", label: "钢琴BGM" },
  { src: "assets/audio/bgm/bgm_percussion_beat.mp3", label: "打击乐" }
];

class AudioManager {
  constructor() {
    this.bgmOn = true;
    this.sfxOn = true;
    this.bgmIdx = 0;
    this.bgmCtx = null;
    this.pool = [];
    this.poolSize = 10;
    this.poolCursor = 0;
    this.lastSpTime = {};
    this.amazingStreak = 0;
    this.amazingTarget = 2;
    this.lastVoiceMs = 0;
    this._init();
  }

  _init() {
    if (typeof wx === "undefined" || !wx.createInnerAudioContext) return;
    if (wx.setInnerAudioOption) {
      wx.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true });
    }
    this.bgmCtx = wx.createInnerAudioContext();
    this.bgmCtx.src = BGM_TRACKS[this.bgmIdx].src;
    this.bgmCtx.loop = true;
    this.bgmCtx.volume = 0.42;
    for (let i = 0; i < this.poolSize; i++) {
      const ctx = wx.createInnerAudioContext();
      this.pool.push(ctx);
    }
  }

  resetLevelVoiceState() {
    this.amazingStreak = 0;
    this.amazingTarget = 2;
    this.lastVoiceMs = 0;
  }

  getBgmLabel() {
    return BGM_TRACKS[this.bgmIdx].label;
  }

  switchBgm() {
    this.bgmIdx = (this.bgmIdx + 1) % BGM_TRACKS.length;
    this.bgmOn = true;
    if (!this.bgmCtx) return this.getBgmLabel();
    try {
      this.bgmCtx.stop();
      this.bgmCtx.src = BGM_TRACKS[this.bgmIdx].src;
      this.bgmCtx.loop = true;
      this.bgmCtx.volume = 0.42;
      this.bgmCtx.play();
    } catch (e) {}
    return this.getBgmLabel();
  }

  setBgmIndex(idx) {
    this.bgmIdx = ((idx % BGM_TRACKS.length) + BGM_TRACKS.length) % BGM_TRACKS.length;
    if (this.bgmCtx) {
      try {
        this.bgmCtx.src = BGM_TRACKS[this.bgmIdx].src;
        this.bgmCtx.loop = true;
        this.bgmCtx.volume = 0.42;
      } catch (e) {}
    }
  }

  pauseForLifecycle() {
    if (this.bgmCtx) { try { this.bgmCtx.pause(); } catch (e) {} }
  }

  resumeFromLifecycle() {
    if (this.bgmOn && this.bgmCtx) { try { this.bgmCtx.play(); } catch (e) {} }
  }

  startBgm() {
    if (!this.bgmOn || !this.bgmCtx) return;
    try { this.bgmCtx.play(); } catch (e) {}
  }

  setBgmDuck(ducked) {
    if (this.bgmCtx) this.bgmCtx.volume = ducked ? 0.14 : 0.42;
  }

  toggleBgm() {
    this.bgmOn = !this.bgmOn;
    if (!this.bgmCtx) return this.bgmOn;
    if (this.bgmOn) this.bgmCtx.play();
    else this.bgmCtx.pause();
    return this.bgmOn;
  }

  toggleSfx() {
    this.sfxOn = !this.sfxOn;
    return this.sfxOn;
  }

  playFile(src, volume, playbackRate) {
    if (!this.sfxOn || !this.pool.length) return;
    const ctx = this.pool[this.poolCursor];
    this.poolCursor = (this.poolCursor + 1) % this.pool.length;
    try {
      ctx.stop();
      ctx.src = src;
      ctx.volume = Math.max(0, Math.min(1, volume == null ? 0.9 : volume));
      if (typeof ctx.playbackRate === "number" && playbackRate) {
        ctx.playbackRate = Math.max(0.5, Math.min(2.0, playbackRate));
      }
      ctx.play();
    } catch (e) {}
  }

  playEscape(sp, comboCount) {
    if (!this.sfxOn) return;
    const cIdx = Math.max(0, (comboCount || 1) - 1);
    const semi = TAP_SCALE[cIdx % TAP_SCALE.length];
    const rate = Math.pow(2, semi / 12);
    // Track A: Match-3 Candy Pop + Marimba / Bell ladder
    this.playFile("assets/audio/fx/tap_pop.mp3", 0.48, rate);
    if (comboCount >= 3 && comboCount % 3 === 0) {
      const m = comboCount < 9 ? "marimba_1" : (comboCount < 18 ? "marimba_4" : "marimba_8");
      this.playFile("assets/audio/fx/" + m + ".mp3", 0.36, 1.0);
    }
    if (comboCount >= 5 && comboCount % 5 === 0) {
      const b = comboCount < 15 ? "bell_1" : (comboCount < 30 ? "bell_2" : "bell_3");
      this.playFile("assets/audio/fx/" + b + ".mp3", 0.32, 1.0);
    }
    // Track B: Snappy 0.11-0.28s real animal cry
    const now = Date.now();
    if (!this.lastSpTime[sp] || now - this.lastSpTime[sp] >= 80) {
      this.lastSpTime[sp] = now;
      const jitter = 0.95 + Math.random() * 0.10;
      this.playFile("assets/audio/animals/" + sp + ".mp3", 0.62, jitter);
    }
    // Track C: Amazing (2-3x) -> Unbelievable! announcer
    if (comboCount >= 10 && comboCount % 10 === 0 && (now - this.lastVoiceMs >= 3200)) {
      this.lastVoiceMs = now;
      let key = "amazing", isMega = false;
      if (this.amazingStreak >= this.amazingTarget) {
        key = "unbelievable";
        isMega = true;
        this.amazingStreak = 0;
        this.amazingTarget = (this.amazingTarget === 2) ? 3 : 2;
      } else {
        this.amazingStreak++;
      }
      this.playFile(isMega ? "assets/audio/fx/bell_3.mp3" : "assets/audio/fx/bell_2.mp3", isMega ? 0.52 : 0.44, 1.0);
      this.playFile("assets/audio/combo/combo_" + key + ".mp3", 0.72, 1.0);
      return isMega ? "Unbelievable!!" : "Amazing!";
    }
    return null;
  }

  playBonk(sp) {
    if (!this.sfxOn) return;
    this.playFile("assets/audio/fx/bonk_boing.mp3", 0.68, 1.0);
    setTimeout(() => this.playFile("assets/audio/animals/" + sp + ".mp3", 0.38, 0.78), 35);
  }

  playDeal(progress) {
    this.playFile("assets/audio/fx/ui_deal.mp3", 0.30, 0.92 + (progress || 0) * 0.45);
  }

  playClick() { this.playFile("assets/audio/fx/ui_click.mp3", 0.45, 1.0); }
  playHint() { this.playFile("assets/audio/fx/hint.mp3", 0.55, 1.0); }
  playWin() {
    this.playFile("assets/audio/fx/win_fanfare.mp3", 0.68, 1.0);
    setTimeout(() => this.playFile("assets/audio/combo/combo_amazing.mp3", 0.70, 1.0), 200);
  }
}

module.exports = new AudioManager();
