// 微信小游戏主入口
const AnimalEscapeGame = require("./src/game_engine.js");

const canvas = (typeof wx !== "undefined" && wx.createCanvas) ? wx.createCanvas() : document.createElement("canvas");

// 实机体验默认使用 2 秒模拟激励视频（adUnitId 留空）；
// 上线时只需填入正式流量主激励视频位 ID 即可自动切换真实广告。
new AnimalEscapeGame(canvas, {
  adUnitId: ""
});
