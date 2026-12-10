# 萌宠大逃脱 · 微信小游戏 105 关商业版（v8）交接说明

## 一、核心升级（v8）
- **105 关完整内容库**（`src/levels_data.js`，紧凑元组格式仅 113.5 KB）：26 种高辨识度剪影 × 8 大主题章节（春日牧场 / 甜品派对 / 星月秘境 / 萌宠乐园 / 童话森林 / 阳光海湾 / 梦幻城堡 / 欢乐嘉年华）；第 1 关 28 只 100% 白送热身，第 2–105 关 100% 验证 76%–86% 隐性商业化卡点。
- **商业级清爽 UI**：顶部精简为「设置圆钮 + 105 关选关地图圆钮 + 双行木质关卡铭牌 + 动态进度条仪表」；内含 105 关分页选关地图、设置弹窗与三星通关庆祝弹窗。
- **微信提审 P0 三件套内置**：
  1. `wx.setStorageSync` 本地进度存档（自动记忆当前关卡、已通关卡列表、音乐/曲风/震动设置）；
  2. `wx.onHide / onShow / onAudioInterruptionBegin` 切前后台音频生命周期管控；
  3. `wx.showShareMenu / onShareAppMessage / shareAppMessage` 微信分享裂变与战绩分享。
- **44.1 kHz 高清母带音频 + 震动反馈**：默认轻快钢琴 BGM（可切清脆打击乐）、0.11–0.28s 极短 9 宠原声、惊叹版 `Amazing! / Unbelievable!!`（10 连击 + 3.2s 冷却），以及 `wx.vibrateShort` 三档触感反馈。
- **真机零兼容雷区**：纯 Canvas 2D、零 `ctx.roundRect`、零 Canvas Emoji、零前导 `/` 路径，主包解压 `< 2 MB`（远低于 4 MB 上限）。

## 二、快速运行
1. 在微信开发者工具中导入本目录（项目类型：小游戏），将 `project.config.json` 的 `appid` 替换为你的 AppID。
2. 默认 `adUnitId` 留空走 2 秒模拟激励视频；上线前在 `game.js` 传入真实 `adUnitId` 即可自动切换 `wx.createRewardedVideoAd`。
