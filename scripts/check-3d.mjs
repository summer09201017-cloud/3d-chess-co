// 🧊 v34 真 3D 驗收(2026-09-29,規格 co-spec-draft 第 5 節)—— playwright-core + 系統 Edge/Chrome
// 跑法:先 `npm run serve`(4174),再 CHECK_URL=http://localhost:4174 node scripts/check-3d.mjs
//       SHOT_DIR=<資料夾> 會另存 0° / 90° / 180° 側視截圖(看棋子厚度用)
//
// ★ 點棋盤一律用 scene.squareToScreen() 算座標 + page.mouse 真點(canvas-playwright-verify:不用裸座標)。
// ★ 等狀態不等毫秒(無頭 rAF 很慢):等 AI 走完、等動畫 tweens 歸零、等 use3d() 回來。
// ★ 「畫面 = 引擎」每一關都逐格比:scene.summary().pieces 對 state.game.board(),不是只看 FEN。
import { chromium, devices } from "playwright-core";

const URL = (process.env.CHECK_URL || "http://localhost:4174").replace(/\/$/, "");
const SHOT_DIR = process.env.SHOT_DIR || "";
const GL_ARGS = ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist"];
let browser = null;
for (const channel of ["msedge", "chrome"]) {
  try { browser = await chromium.launch({ channel, headless: true, args: GL_ARGS }); break; } catch { /* 換下一個 */ }
}
if (!browser) { console.error("找不到系統 Edge/Chrome"); process.exit(1); }

let pass = 0, fail = 0;
const ok = (cond, msg, note = "") => {
  if (cond) { pass++; console.log("  ✓ " + msg); }
  else { fail++; console.error("  ✗ " + msg + (note ? " → " + note : "")); }
};
const errors = [];
const AUTO = "3d-chess-co:auto-save:v1";

const ready = (page) => page.waitForFunction(() => {
  const c = window.__chess;
  return c && c.scene && c.use3d() && c.pet && c.pet.figure && !c.state.aiThinking;
}, null, { timeout: 20000 });
const settle = (page) => page.waitForFunction(() => window.__chess.scene.summary().tweens === 0, null, { timeout: 10000 }).catch(() => {});
const aiDone = (page) => page.waitForFunction(() => { const s = window.__chess.state; return !s.aiThinking && s.game.turn() === s.humanColor; }, null, { timeout: 30000 });
/** 畫面 = 引擎:64 格逐格比 */
const sceneVsEngine = (page) => page.evaluate(() => {
  const c = window.__chess, S = c.scene.summary(), g = c.state.game;
  const FILES = "abcdefgh";
  const want = new Map();
  g.board().forEach((row, r) => row.forEach((p, col) => { if (p) want.set(`${FILES[col]}${8 - r}`, p.color + p.type); }));
  const have = new Map(S.pieces.map((p) => [p.square, p.color + p.type]));
  const diff = [];
  for (const sq of new Set([...want.keys(), ...have.keys()])) if (want.get(sq) !== have.get(sq)) diff.push(`${sq}:引擎${want.get(sq) || "空"}/畫面${have.get(sq) || "空"}`);
  if (S.layerPieces !== want.size) diff.push(`場景裡的棋子 ${S.layerPieces} 顆 ≠ 引擎 ${want.size} 顆`);
  return diff;
});
const clickSq = async (page, sq) => {
  const p = await page.evaluate((s) => {
    const q = window.__chess.scene.squareToScreen(s);
    const top = document.elementFromPoint(q.x, q.y);
    return { ...q, top: top ? top.id : "none" };
  }, sq);
  if (!p.onScreen || p.top !== "boardCanvas") throw new Error(`${sq} 不在可點的畫布上(${JSON.stringify(p)})`);
  await page.mouse.click(p.x, p.y);
};
const setView = (page, yaw, pitch) => page.evaluate(([y, p]) => {
  const k = document.querySelector("[data-vk-range='yaw']"), t = document.querySelector("[data-vk-range='pitch']");
  k.value = String(y); k.dispatchEvent(new Event("input", { bubbles: true }));
  t.value = String(p); t.dispatchEvent(new Event("input", { bubbles: true }));
}, [yaw, pitch]);
const loadMoves = async (page, moves, extra = {}) => {
  await page.evaluate(([key, payload]) => localStorage.setItem(key, JSON.stringify(payload)), [AUTO, {
    version: 1, savedAt: new Date().toISOString(), difficulty: "easy", boardMode: "3d", cameraRotation: 0, cameraTilt: 56,
    moveCount: moves.length, moves, ...extra,
  }]);
  await page.reload({ waitUntil: "load" });
  await ready(page);
  await page.evaluate(() => document.querySelector(".scene-wrap").scrollIntoView({ block: "start" }));
  await settle(page);
};
const M = (list) => list.map(([from, to]) => ({ from, to, promotion: null }));

const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push("main: " + String(e)));
await page.addInitScript(() => { if (!sessionStorage.getItem("__cleared")) { try { localStorage.clear(); } catch {} sessionStorage.setItem("__cleared", "1"); } });
await page.goto(URL + "/?v=" + Date.now(), { waitUntil: "load" });
if (!(await ready(page).then(() => true).catch(() => false))) {
  /* 反例:v32 以前(CSS 斜視 + 動物透明小窗)沒有 __chess.scene ⇒ 在這裡就紅,不會拿「看到一張 WebGL 小窗」當真 3D */
  ok(false, "真 3D 場景沒起來(沒有 __chess.scene / 動物沒坐進場景)——這是舊版或 3D 壞了");
  console.log(`
🧊 check-3d:${pass} 過 / ${fail} 失敗`);
  await browser.close();
  process.exit(1);
}
await page.evaluate(() => document.querySelector(".scene-wrap").scrollIntoView({ block: "start" }));

console.log("── ① 真 3D 證據 ──");
{
  const r = await page.evaluate(() => {
    const c = window.__chess, S = c.scene, sum = S.summary();
    let inScene = false; for (let o = c.pet.figure.group; o; o = o.parent) if (o === S.scene) inScene = true;
    const canvases = [...document.querySelectorAll("canvas")].filter((cv) => cv.getBoundingClientRect().width > 0 && !cv.hidden && getComputedStyle(cv).display !== "none");
    return {
      tiles: sum.tiles, pieces: sum.pieces.length, table: sum.table, inScene, placement: c.pet.probe().placement,
      visibleCanvases: canvases.map((cv) => cv.id), boardHidden: getComputedStyle(document.querySelector("#boardScene")).display === "none",
      oneThree: S.scene instanceof window.THREE.Scene && c.pet.figure.group instanceof window.THREE.Group,
      a1: sum.pieces.find((p) => p.square === "a1"), e1: sum.pieces.find((p) => p.square === "e1"), e8: sum.pieces.find((p) => p.square === "e8"),
    };
  });
  ok(r.tiles === 64 && r.pieces === 32 && r.table, "同一個場景裡有桌板、64 格、32 顆開場棋子", JSON.stringify(r));
  ok(r.inScene && r.placement === "scene", "動物掛在同一個 scene 裡(不是另一張小窗)");
  ok(r.visibleCanvases.length === 1 && r.visibleCanvases[0] === "boardCanvas" && r.boardHidden, "畫面上只有一張 WebGL 畫布、DOM 棋盤藏起來", r.visibleCanvases.join(","));
  ok(r.oneThree, "棋盤與動物用同一份 THREE(同一個 Scene / Group 類別)");
  ok(r.a1?.color === "w" && r.a1?.type === "r" && r.e1?.type === "k" && r.e1?.color === "w" && r.e8?.type === "k" && r.e8?.color === "b", "a1 白城堡、e1 白國王、e8 黑國王");
  if (SHOT_DIR) {
    for (const yaw of [0, 90, 180]) {
      await setView(page, yaw, 20); await page.waitForTimeout(400);
      await page.locator("#boardCanvas").screenshot({ path: `${SHOT_DIR}/3d-yaw${yaw}.png` });
    }
    console.log(`  (截圖存到 ${SHOT_DIR}/3d-yaw{0,90,180}.png)`);
  }
}

console.log("── ② 旋轉 / 俯視後真指標點 e2 → e4 ──");
for (const [yaw, pitch] of [[0, 34], [90, 58], [180, 88]]) {
  await loadMoves(page, []);
  await setView(page, yaw, pitch);
  await page.waitForTimeout(300);
  const cam = await page.evaluate(() => ({ yaw: window.__chess.scene.measuredYaw(), pitch: window.__chess.scene.measuredPitch() }));
  ok(Math.abs(((cam.yaw - yaw + 540) % 360) - 180) < 0.6 && Math.abs(cam.pitch - pitch) < 0.6, `相機實測 yaw ${cam.yaw.toFixed(1)}° / pitch ${cam.pitch.toFixed(1)}°(要 ${yaw} / ${pitch})`);
  await clickSq(page, "e2");
  const sel = await page.evaluate(() => ({ s: window.__chess.state.selectedSquare, marks: window.__chess.scene.summary().marks }));
  ok(sel.s === "e2" && sel.marks.some((m) => m.square === "e2" && m.mark === "selected") && sel.marks.filter((m) => m.mark === "legal").length === 2,
    `yaw ${yaw}:點 e2 ⇒ 選起來、畫面標出 2 個合法格`, JSON.stringify(sel));
  await clickSq(page, "e4");
  const after = await page.evaluate(() => ({ h: window.__chess.state.game.history(), e2: window.__chess.state.game.get("e2"), e4: window.__chess.state.game.get("e4") }));
  ok(after.h[0] === "e4" && !after.e2 && after.e4?.type === "p", `yaw ${yaw}:再點 e4 ⇒ 白兵到 e4、e2 變空`, JSON.stringify(after));
  await aiDone(page); await settle(page);
  const diff = await sceneVsEngine(page);
  ok(diff.length === 0, `yaw ${yaw}:AI 回一手後畫面 = 引擎(逐格)`, diff.join(" "));
}

console.log("── ③ 非法 / 桌外 / 拖曳 / pointercancel ──");
{
  await loadMoves(page, []);
  await setView(page, 0, 34);
  await page.waitForTimeout(250);
  const fen0 = await page.evaluate(() => window.__chess.state.game.fen());
  await clickSq(page, "e2"); await clickSq(page, "e5");
  ok(await page.evaluate((f) => window.__chess.state.game.fen() === f, fen0), "選 e2 再點 e5(非法)⇒ 棋局不變");
  // 桌外:畫布左上角(一定不在盤上)
  const corner = await page.evaluate(() => { const r = document.querySelector("#boardCanvas").getBoundingClientRect(); return { x: r.left + 6, y: r.top + 6 }; });
  await clickSq(page, "a2");
  await page.mouse.click(corner.x, corner.y);
  const off = await page.evaluate(() => ({ sel: window.__chess.state.selectedSquare, fen: window.__chess.state.game.fen() }));
  ok(off.fen === fen0 && off.sel === "a2", "點桌外 ⇒ 不走棋、不誤選邊界格(a2 還選著)", JSON.stringify(off));
  await clickSq(page, "a2");   // 取消選取
  // 拖曳 > 8px:從 e2 附近拖 60px
  const e2 = await page.evaluate(() => window.__chess.scene.squareToScreen("e2"));
  const rot0 = await page.evaluate(() => window.__chess.state.cameraRotation);
  await page.mouse.move(e2.x, e2.y); await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(e2.x + i * 10, e2.y);
  await page.mouse.up();
  await page.waitForTimeout(200);
  const d = await page.evaluate(() => ({ fen: window.__chess.state.game.fen(), rot: window.__chess.state.cameraRotation, n: window.__chess.state.game.history().length, yawSlider: document.querySelector("[data-vk-range='yaw']").value, sel: window.__chess.state.selectedSquare }));
  ok(d.fen === fen0 && d.n === 0 && d.rot !== rot0 && !d.sel, `按住 e2 拖 60px ⇒ 只轉視角(${rot0}° → ${Math.round(d.rot)}°),不落子、不選子`, JSON.stringify(d));
  ok(Math.round(d.rot) % 360 === Number(d.yawSlider), "拖完水平滑桿跟著更新", `${d.rot} vs ${d.yawSlider}`);
  // 小於 8px 的抖動仍算點擊(★ 視角剛被拖轉了 ⇒ e2 的螢幕座標要重算)
  const e2b = await page.evaluate(() => window.__chess.scene.squareToScreen("e2"));
  await page.mouse.move(e2b.x, e2b.y); await page.mouse.down(); await page.mouse.move(e2b.x + 4, e2b.y + 3); await page.mouse.up();
  await page.waitForTimeout(100);
  const jitter = await page.evaluate(() => window.__chess.state.selectedSquare);
  await page.evaluate(() => { const c = window.__chess; if (c.state.selectedSquare) c.handleSquareClick(c.state.selectedSquare); });
  // pointercancel:按下 e2 → cancel ⇒ 不選、不走
  const cancel = await page.evaluate(() => {
    const cv = document.querySelector("#boardCanvas"); const q = window.__chess.scene.squareToScreen("e2");
    const ev = (t) => new PointerEvent(t, { clientX: q.x, clientY: q.y, pointerId: 7, pointerType: "touch", isPrimary: true, bubbles: true, button: 0 });
    cv.dispatchEvent(ev("pointerdown")); cv.dispatchEvent(ev("pointercancel"));
    return { sel: window.__chess.state.selectedSquare, n: window.__chess.state.game.history().length };
  });
  ok(!cancel.sel && cancel.n === 0, "pointercancel ⇒ 不選子、不落子", JSON.stringify(cancel));
  // 第二指:第一指按著、第二指按下又放開 ⇒ 這次手勢不落子
  const multi = await page.evaluate(() => {
    const cv = document.querySelector("#boardCanvas"); const q = window.__chess.scene.squareToScreen("e2");
    const ev = (t, id) => new PointerEvent(t, { clientX: q.x, clientY: q.y, pointerId: id, pointerType: "touch", isPrimary: id === 1, bubbles: true, button: 0 });
    cv.dispatchEvent(ev("pointerdown", 1)); cv.dispatchEvent(ev("pointerdown", 2)); cv.dispatchEvent(ev("pointerup", 2)); cv.dispatchEvent(ev("pointerup", 1));
    return { sel: window.__chess.state.selectedSquare };
  });
  ok(!multi.sel, "兩指同時按 ⇒ 不當成點擊", JSON.stringify(multi));
  ok(jitter === "e2", "4px 以內的手抖仍算點擊(選到 e2)", String(jitter));
}

console.log("── ④ 特殊棋步:畫面 = 引擎 ──");
/* ★ 高手難度:AI 至少想 620ms,才拍得到「我這一手的動畫播完、AI 還沒回」那一刻(輕鬆 260ms 會搶在前面回吃,拍到的是別的局面) */
for (const [name, moves, from, to, check] of [
  ["王車易位", M([["e2", "e4"], ["e7", "e5"], ["g1", "f3"], ["b8", "c6"], ["f1", "c4"], ["f8", "c5"]]), "e1", "g1", (s) => s.f1 === "wr" && s.g1 === "wk" && !s.h1 && !s.e1],
  ["吃過路兵", M([["e2", "e4"], ["a7", "a6"], ["e4", "e5"], ["d7", "d5"]]), "e5", "d6", (s) => s.d6 === "wp" && !s.d5 && !s.e5],
  ["自動升皇后", M([["h2", "h4"], ["g7", "g5"], ["h4", "g5"], ["g8", "f6"], ["g5", "f6"], ["a7", "a6"], ["f6", "e7"], ["a6", "a5"]]), "e7", "f8", (s) => s.f8 === "wq" || s.f8 === undefined],
]) {
  await loadMoves(page, moves, { difficulty: "hard" });
  await clickSq(page, from); await clickSq(page, to);
  /* 無頭 rAF 很慢(約 2.5 fps),0.28 秒的動畫要跑兩秒多 ⇒ 手動把動畫時間推完(memory:姿勢 / 動畫用手動 update(dt) 推),趁 AI 還在想時比 */
  const stillThinking = await page.evaluate(() => { window.__chess.scene._tick(5); return window.__chess.state.aiThinking; });
  const snap = await page.evaluate(() => Object.fromEntries(window.__chess.scene.summary().pieces.map((p) => [p.square, p.color + p.type])));
  const lastSan = await page.evaluate(() => { const h = window.__chess.state.game.history(); return h[h.length - 1]; });
  const diffNow = await sceneVsEngine(page);
  ok(stillThinking && diffNow.length === 0 && check(snap), `${name}(${lastSan}):動畫播完、AI 還沒回時畫面 = 引擎`, diffNow.join(" ") || JSON.stringify({ f1: snap.f1, g1: snap.g1, d5: snap.d5, d6: snap.d6, f8: snap.f8 }));
  await aiDone(page); await settle(page);
  const diff = await sceneVsEngine(page);
  ok(diff.length === 0, `${name}:AI 回手後仍逐格一致`, diff.join(" "));
}

console.log("── ⑤ 2D ↔ 3D 切換:同一份棋局 ──");
{
  await loadMoves(page, M([["e2", "e4"], ["e7", "e5"]]));
  await clickSq(page, "g1");
  const before = await page.evaluate(() => ({ fen: window.__chess.state.game.fen(), n: window.__chess.state.game.history().length, sel: window.__chess.state.selectedSquare, logN: window.__chess.ai.log.length, figN: window.__chess.pet.figs.log.length }));
  await page.selectOption("#displayModeSelect", "2d");
  await page.waitForTimeout(300);
  const flat = await page.evaluate(() => ({
    fen: window.__chess.state.game.fen(), n: window.__chess.state.game.history().length, sel: window.__chess.state.selectedSquare,
    domSel: document.querySelector(".square.selected")?.dataset.square, gl: document.body.classList.contains("gl-3d"),
    canvasHidden: document.querySelector("#boardCanvas").hidden, pitchDisabled: document.querySelector("[data-vk-range='pitch']").disabled,
    logN: window.__chess.ai.log.length, thinking: window.__chess.state.aiThinking,
  }));
  ok(flat.fen === before.fen && flat.n === before.n && flat.sel === "g1" && flat.domSel === "g1", "切 2D:同 FEN、同手數、選取保留(DOM 也標 g1)", JSON.stringify(flat));
  ok(!flat.gl && flat.canvasHidden && flat.pitchDisabled, "切 2D:畫布藏起來、俯角控制停用");
  ok(flat.logN === before.logN && !flat.thinking, "切 2D 不重叫 AI");
  await page.selectOption("#displayModeSelect", "3d");
  await ready(page); await settle(page);
  const back = await page.evaluate(() => ({ fen: window.__chess.state.game.fen(), marks: window.__chess.scene.summary().marks, figN: window.__chess.pet.figs.log.length }));
  ok(back.fen === before.fen && back.marks.some((m) => m.square === "g1" && m.mark === "selected"), "切回 3D:同 FEN、g1 仍選著");
  ok((await sceneVsEngine(page)).length === 0, "切回 3D:畫面 = 引擎");
  ok(back.figN === before.figN, "切換不重播動物反應", `${before.figN} → ${back.figN}`);
  await clickSq(page, "g1");
}

console.log("── ⑥ v31 舊存檔 fixture ──");
{
  await loadMoves(page, M([["e2", "e4"], ["e7", "e5"], ["g1", "f3"], ["b8", "c6"]]), { difficulty: "hard", cameraTilt: 56, cameraRotation: 0 });
  const r = await page.evaluate(() => ({ fen: window.__chess.state.game.fen(), diff: window.__chess.state.difficulty, color: window.__chess.state.humanColor, pitch: window.__chess.scene.measuredPitch(), tilt: window.__chess.state.cameraTilt }));
  ok(r.fen === "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3" && r.diff === "hard" && r.color === "w", "v31 存檔(沒有 humanColor)載入:FEN / 難度一致、執白", JSON.stringify(r));
  ok(Math.abs(r.pitch - 34) < 0.6 && r.tilt === 56, `舊 cameraTilt 56 ⇒ 實際俯角 34°(不是 56°);存檔的 tilt 仍是 56(實測 ${r.pitch.toFixed(1)}°)`);
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), AUTO);
  ok(saved.version === 1 && saved.cameraTilt === 56 && saved.boardMode === "3d" && saved.moveCount === saved.moves.length, "重存回去還是 v1 格式、tilt 語義不變", JSON.stringify({ v: saved.version, tilt: saved.cameraTilt, mode: saved.boardMode }));
  ok((await sceneVsEngine(page)).length === 0, "讀檔後畫面 = 引擎");
}

console.log("── ⑦ AI 在 Worker:畫面不凍、舊回覆作廢 ──");
{
  await loadMoves(page, [], { difficulty: "hard" });
  // 主執行緒卡不卡:AI 想棋期間每 16ms 排一個 setTimeout,量最大延遲
  await clickSq(page, "d2"); await clickSq(page, "d4");
  /* ① 想棋期間畫面仍在出幀(3D 迴圈有跑)② 只量 AI:暫停 3D 渲染再量主執行緒延遲 —— SwiftShader 在主執行緒上編 shader / 畫一幀
     偶爾就要幾百毫秒(0929 實測一次 684ms),那不是 AI;舊的同步 getBestMove 在這個量法下照樣會卡(反例仍成立) */
  const frames = await page.evaluate(async () => {
    const s = window.__chess.state, B = window.__chess.scene.board; let n = 0; const orig = B._frame.bind(B);
    B._frame = () => { n++; orig(); };
    const t0 = performance.now(); while (s.aiThinking && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 30));
    B._frame = orig; return n;
  });
  ok(frames >= 1, `高手 AI 想棋期間 3D 畫面仍在出幀(${frames} 幀)`);
  await aiDone(page); await settle(page);
  await clickSq(page, "c2"); await clickSq(page, "c4");
  const lag = await page.evaluate(async () => {
    const c = window.__chess, s = c.state; c.scene.setActive(false);
    let max = 0, n = 0; let t = performance.now();
    while (s.aiThinking && n < 400) { await new Promise((r) => setTimeout(r, 16)); const now = performance.now(); max = Math.max(max, now - t - 16); t = now; n++; }
    c.scene.setActive(true);
    return { max: Math.round(max), n };
  });
  ok(lag.n > 5 && lag.max < 150, `高手 AI 想棋期間主執行緒最大延遲 ${lag.max}ms(${lag.n} 次取樣;同步的 getBestMove 高手檔在開局 node 實測 206~1107ms,門檻 150ms 抓得到)`);
  await aiDone(page); await settle(page);
  for (const [label, act] of [
    ["悔棋", async () => page.click("#undoButton")],
    ["重新開局", async () => page.click("#newGameButton")],
    ["改難度", async () => page.selectOption("#difficultySelect", "medium")],
    ["換每日殘局", async () => page.click("#dailyButton")],
  ]) {
    await loadMoves(page, [], { difficulty: "hard" });
    await clickSq(page, "e2"); await clickSq(page, "e4");
    await page.waitForFunction(() => window.__chess.state.aiThinking, null, { timeout: 3000 });
    const genBefore = await page.evaluate(() => window.__chess.ai.generation);
    await act();
    await page.waitForTimeout(1600);   // 高手 thinkTime 620ms + 搜尋:舊回覆若沒作廢,這段時間內一定會落下來
    const r = await page.evaluate((g) => {
      const c = window.__chess; const h = c.state.game.history({ verbose: true });
      return { gen: c.ai.generation, bumped: c.ai.generation > g, n: h.length, blackMoves: h.filter((m) => m.color === "b").length, daily: !!c.state.daily, fen: c.state.game.fen(), log: c.ai.log.slice(-4).map((e) => e.outcome) };
    }, genBefore);
    const noStale = label === "改難度" ? r.n === 2 && r.blackMoves === 1 : r.blackMoves === 0;   // 改難度:同一局,新難度重派一次 ⇒ 剛好一手
    /* Worker 可能早就算完、正在等最短思考時間 ⇒ log 是 ok 不是 cancelled,但一樣要被世代比對丟掉:判準是「沒有舊手落下」 */
    ok(r.bumped && noStale, `${label}:舊 AI 請求作廢、沒有舊手落進新局面(世代 ${genBefore}→${r.gen})`, JSON.stringify(r));
    if (label === "改難度") await page.selectOption("#difficultySelect", "hard");
  }
  ok((await sceneVsEngine(page)).length === 0, "這一串操作後畫面 = 引擎");
}

console.log("── ⑧ 提示 / 棋名 / 動物開關 ──");
{
  await loadMoves(page, M([["e2", "e4"], ["e7", "e5"]]));
  await page.click("#hintButton");
  await page.waitForFunction(() => window.__chess.state.hint, null, { timeout: 30000 });
  const h1 = await page.evaluate(() => ({ hint: window.__chess.state.hint, marks: window.__chess.scene.summary().marks, sel: window.__chess.state.selectedSquare }));
  ok(h1.sel === h1.hint.from && h1.marks.some((m) => m.square === h1.hint.to && m.mark === "hint") && h1.marks.some((m) => m.square === h1.hint.to && m.mark === "hint-badge"),
    `💡 提示:3D 畫面上目的格紫色 + 💡 牌子、來源棋子選起來(${h1.hint.from}→${h1.hint.to})`);
  await page.click("#hintButton");
  const h2 = await page.evaluate(() => window.__chess.state.hint);
  ok(h2.from === h1.hint.from && h2.to === h1.hint.to, "同一局面再按:同一手");
  await clickSq(page, h1.hint.to);
  ok(await page.evaluate(() => window.__chess.state.game.history().length === 3), "點紫格就走完建議那一手");
  await aiDone(page);
  await page.click("#pieceNamesButton");
  const tagsOff = await page.evaluate(() => window.__chess.scene.summary().pieces.every((p) => p.tag === false));
  await page.click("#pieceNamesButton");
  const tagsOn = await page.evaluate(() => window.__chess.scene.summary().pieces.every((p) => p.tag === true));
  ok(tagsOff && tagsOn, "🏷️ 棋名鈕同時開關 3D 名牌");
  await page.click('#petRow [data-pet="off"]');
  const offP = await page.evaluate(() => { const g = window.__chess.pet.figure.group; return { v: g.visible, t: typeof g.visible, extra: window.__chess.scene.board.fitExtra().length }; });
  ok(offP.v === false && offP.t === "boolean" && offP.extra === 0, "🐾 關 ⇒ 動物 mesh 不可見(boolean false)、相機不再為牠讓位", JSON.stringify(offP));
  await page.click('#petRow [data-pet="voice"]');
}

console.log("── ⑨ WebGL context lost ⇒ 2D 退路,恢復後回 3D ──");
{
  await loadMoves(page, M([["e2", "e4"], ["e7", "e5"]]));
  const fen = await page.evaluate(() => window.__chess.state.game.fen());
  await page.evaluate(() => { window.__lc = window.__chess.scene.board.renderer.getContext().getExtension("WEBGL_lose_context"); window.__lc.loseContext(); });
  await page.waitForFunction(() => !window.__chess.use3d(), null, { timeout: 5000 }).catch(() => {});
  const lost = await page.evaluate(() => ({ gl: document.body.classList.contains("gl-3d"), fen: window.__chess.state.game.fen(), status: document.querySelector("#statusText").textContent, boardVis: getComputedStyle(document.querySelector("#boardScene")).display !== "none" }));
  ok(!lost.gl && lost.boardVis && lost.fen === fen, "context lost ⇒ 改顯示 2D 棋盤、棋局不動", JSON.stringify(lost));
  ok(lost.status.includes("這台裝置暫時無法顯示 3D，已切換為 2D 平面，棋局已保留。"), "顯示精確的退路文字", lost.status);
  // 2D 退路真的能下一手(點 DOM 格子)
  await page.click('[data-square="g1"]'); await page.click('[data-square="f3"]');
  ok(await page.evaluate(() => window.__chess.state.game.history().slice(0, 3).join(" ") === "e4 e5 Nf3"), "退路 2D 真的能點一手(g1→f3)");
  await aiDone(page);
  await page.evaluate(() => window.__lc.restoreContext());
  const back = await page.waitForFunction(() => window.__chess.use3d() && window.__chess.scene && !window.__chess.scene.lost, null, { timeout: 8000 }).then(() => true).catch(() => false);
  await settle(page);
  ok(back, "context 恢復 ⇒ 依權威棋局重建 3D(不重開一局)");
  ok(back && (await sceneVsEngine(page)).length === 0 && await page.evaluate(() => window.__chess.state.game.history().slice(0, 3).join(" ") === "e4 e5 Nf3"), "重建後畫面 = 引擎、棋譜還在");
}
await page.close();

console.log("── ⑩ WebGL 不支援 ⇒ 一開始就 2D 退路,偏好不改寫 ──");
{
  const nctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });   // 新 context:不吃前面那局的 localStorage
  const p2 = await nctx.newPage();
  p2.on("pageerror", (e) => errors.push("nogl: " + String(e)));
  await p2.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/i.test(type) ? null : orig.call(this, type, ...rest); };
  });
  await p2.goto(URL + "/?v=" + Date.now(), { waitUntil: "load" });
  await p2.waitForFunction(() => window.__chess && window.__chess.glFailed, null, { timeout: 15000 }).catch(() => {});
  const r = await p2.evaluate(() => ({ failed: window.__chess.glFailed, gl: document.body.classList.contains("gl-3d"), hint: document.querySelector("#viewHint").textContent, mode: window.__chess.state.boardMode }));
  ok(r.failed && !r.gl && r.hint.includes("這台裝置暫時無法顯示 3D"), "WebGL 起不來 ⇒ 2D 棋盤 + 退路文字", JSON.stringify(r));
  await p2.click('[data-square="e2"]'); await p2.click('[data-square="e4"]');
  await p2.waitForFunction(() => { const s = window.__chess.state; return s.game.history().length === 2 && !s.aiThinking; }, null, { timeout: 20000 }).catch(() => {});
  const saved = await p2.evaluate((k) => JSON.parse(localStorage.getItem(k) || "{}"), AUTO);
  ok(saved.moves?.length === 2, "退路下能走棋、AI 照樣回手(Worker 不靠 WebGL)", JSON.stringify(saved.moves));
  ok(saved.boardMode === "3d", "偏好仍存 3d(只改這次畫法,不永久改成 2d)", saved.boardMode);
  await nctx.close();
}

console.log("── ⑪ 手機直向觸控 + 離線重載 ──");
{
  const mctx = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 } });
  const mp = await mctx.newPage();
  mp.on("pageerror", (e) => errors.push("mobile: " + String(e)));
  await mp.goto(URL + "/?v=" + Date.now(), { waitUntil: "load" });
  await ready(mp);
  await mp.evaluate(() => document.querySelector(".scene-wrap").scrollIntoView({ block: "start" }));
  await mp.waitForTimeout(300);
  const tap = async (sq) => { const q = await mp.evaluate((s) => window.__chess.scene.squareToScreen(s), sq); await mp.touchscreen.tap(q.x, q.y); };
  await tap("e2"); await tap("e4");
  ok(await mp.evaluate(() => window.__chess.state.game.history()[0] === "e4"), "手機直向:手指點 e2 → e4 走得動");
  const fit = await mp.evaluate(() => { const b = window.__chess.scene.boardScreenBox(); return { b, vw: innerWidth, sw: document.documentElement.scrollWidth }; });
  ok(fit.b.x >= 0 && fit.b.right <= fit.vw && fit.sw <= fit.vw, "手機直向:盤框整個在畫面寬度內、沒有橫向捲動", JSON.stringify(fit));
  await aiDone(mp);
  // 離線:等 SW 接管、快取灌滿(含 Worker 與 three CDN)再斷網重載
  const cached = await mp.waitForFunction(async () => {
    if (!navigator.serviceWorker.controller) return false;
    const keys = await caches.keys(); const name = keys.find((k) => k.startsWith("3d-chess-co-")); if (!name) return false;
    const urls = (await (await caches.open(name)).keys()).map((r) => r.url);
    return ["ai-worker.js", "js/chess3d.js", "js/board3d.js", "js/pieces3d.js", "three.min.js"].every((f) => urls.some((u) => u.endsWith(f)));
  }, null, { timeout: 30000, polling: 500 }).then(() => true).catch(() => false);
  ok(cached, "SW 快取裡有 Worker / 3D 模組 / three r128");
  await mctx.setOffline(true);
  await mp.reload({ waitUntil: "load" }).catch(() => {});
  const offline = await ready(mp).then(() => true).catch(() => false);
  ok(offline, "離線重載:真 3D 照樣開起來(棋盤 + 動物)");
  if (offline) {
    await mp.evaluate(() => document.querySelector(".scene-wrap").scrollIntoView({ block: "start" }));
    await mp.waitForTimeout(200);
    await tap("d2"); await tap("d4");
    const aiOk = await aiDone(mp).then(() => true).catch(() => false);
    ok(aiOk && await mp.evaluate(() => window.__chess.state.game.history().length === 4), "離線重載:AI(Worker)照樣回手");
  }
  await mctx.close();
}

ok(errors.length === 0, "整場零 pageerror", errors.join(" | "));
console.log(`\n🧊 check-3d:${pass} 過 / ${fail} 失敗`);
await browser.close();
process.exit(fail ? 1 : 0);
