import { Chess } from "./vendor/chess.js";
/* v34:搜尋(getBestMove / getHintMove)搬進 ai-worker.js,主執行緒只拿難度表 —— 3D 畫面在 AI 想棋時不凍住 */
import { DIFFICULTY_PRESETS } from "./ai.js";
import { createAiClient } from "./js/ai-client.js";
import { dailyPuzzleKey, puzzlesForDate } from "./puzzles.js";
import { mountViewKit } from "./view-kit.js";

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const AUTO_SAVE_KEY = "3d-chess-co:auto-save:v1";
const SLOT_PREFIX = "3d-chess-co:slot:";
const SAVE_SLOT_IDS = [1, 2, 3];
const DEFAULT_BOARD_MODE = "3d";
const DEFAULT_CAMERA_ROTATION = 0;
/* 0920 六站視角工具列統一(view-kit):共用語彙是「俯視角度 pitch」(90° = 正上方往下看),
   本站 CSS 吃的是 rotateX 的 tilt(0° = 正上方往下看)⇒ pitch = 90 − tilt。
   預設 58 → 56,好讓開場/重置剛好落在共用預設「對局視角」(俯視 34°)那一顆上。 */
const DEFAULT_CAMERA_TILT = 56;
const TILT_MIN = 2;    // = 俯視角度 88°(正俯視)
const TILT_MAX = 70;   // = 俯視角度 20°(共用滑桿下限)
const tiltToPitch = (tilt) => 90 - tilt;
const pitchToTilt = (pitch) => 90 - pitch;

const boardElement = document.querySelector("#board");
const boardSceneElement = document.querySelector("#boardScene");
const statusTextElement = document.querySelector("#statusText");
const installHintElement = document.querySelector("#installHint");
const installButtonElement = document.querySelector("#installButton");
const newGameButtonElement = document.querySelector("#newGameButton");
const hintButtonElement = document.querySelector("#hintButton");
const undoButtonElement = document.querySelector("#undoButton");
const prevMoveButtonElement = document.querySelector("#prevMoveButton");
const nextMoveButtonElement = document.querySelector("#nextMoveButton");
const latestMoveButtonElement = document.querySelector("#latestMoveButton");
const continueFromHereButtonElement = document.querySelector("#continueFromHereButton");
const jumpStartButtonElement = document.querySelector("#jumpStartButton");
const difficultySelectElement = document.querySelector("#difficultySelect");
const displayModeSelectElement = document.querySelector("#displayModeSelect");
const viewKitMountElement = document.querySelector("#viewKitMount");
let viewKit = null;                       // mountViewKit() 回傳的把手(init 時掛上)
const viewChangeListeners = new Set();    // view-kit adapter.onChange 的訂閱者(拖曳/切模式/讀檔時讓滑桿跟手)
const viewHintElement = document.querySelector("#viewHint");
const turnValueElement = document.querySelector("#turnValue");
const modeValueElement = document.querySelector("#modeValue");
const moveCountValueElement = document.querySelector("#moveCountValue");
const lastMoveValueElement = document.querySelector("#lastMoveValue");
const saveSlotsElement = document.querySelector("#saveSlots");
const historyListElement = document.querySelector("#historyList");

const state = {
  game: new Chess(),
  selectedSquare: null,
  legalTargets: [],
  difficulty: "medium",
  aiThinking: false,
  aiTimerId: 0,
  displayPly: null,
  boardMode: DEFAULT_BOARD_MODE,
  cameraRotation: DEFAULT_CAMERA_ROTATION,
  cameraTilt: DEFAULT_CAMERA_TILT,
  dragState: null,
  suppressSquareClick: false,
  deferredInstallPrompt: null,
  messageOverride: "",
  messageTimeoutId: 0,
  daily: null,          // 📅 每日殘局:null=一般對局;{ key, index, puzzle }=今天這一題
  dailySaved: false,    // 這一局的成績記過了沒(悔棋會解鎖,重殺可再記——取當日最少)
  /* 💡 AI 提示:{ fen, from, to } —— fen 是算它的時候那個局面。
     局面沒變就重用同一手,不重算:getBestMove 的同分手順序不保證穩定,
     每按一次重算會讓建議在幾手之間跳來跳去,看起來像跳針。 */
  hint: null,
  /* 🎲 執子(0929):humanColor = 這一局你執哪色('w'|'b');sidePick = 設定欄選的('w'|'b'|'dice'|'coin')。
     ★ dice / coin 永遠不流進棋局 —— startNewGame 先解成真顏色。每日殘局一律 'w'。存檔 / 自動存檔記 humanColor。 */
  humanColor: "w",
  sidePick: "w",
  newGameGen: 0,            // 擲骰那幾秒又按了一次新局 ⇒ 前一次作廢
  hintBusy: false,          // 提示正在算(先畫「想一下…」、下一個 tick 才算的那個空檔),防連按算兩次
  aiError: "",              // v34:Worker 失敗 / 逾時 ⇒ 顯示錯誤 + 「重試 AI」,棋局不動
};

/* ═══ 🧊 v34 真 3D(2026-09-29,規格 co-spec-draft;board3d-kit 第四跑)═══
   「3D 立體」= 棋盤底座、64 格、32 顆棋子、動物全在**同一個** WebGL 場景(js/chess3d.js);
   「2D 平面」= 原本的 DOM 棋盤(#board),也是 WebGL 失敗時的退路。兩種畫面讀的是同一個 state.game ——
   畫面各自只是投影,沒有第二份棋局。以前「3D」是 CSS rotateX 斜視的 DOM,這一版起 DOM 棋盤只畫平的。
   ★ state.boardMode 是使用者的**偏好**(進存檔);實際畫哪個看 use3d()(WebGL 起不來 ⇒ 這次畫 2D,但偏好不改寫)。 */
let chess3d = null;
let glFailed = false;                  // 這台裝置這次開不了 3D(模組沒載到 / WebGL 不支援 / context lost)
let lastSyncedFen = "";                // 上一次畫到 3D 場景的局面(判斷「剛走一手」要不要播動畫)
let namesOn = true;
const boardCanvasElement = document.querySelector("#boardCanvas");
const GL_FALLBACK_TEXT = "這台裝置暫時無法顯示 3D，已切換為 2D 平面，棋局已保留。";
const AI_FAIL_TEXT = "AI 暫時無法完成思考，棋局已保留。";
const use3d = () => state.boardMode === "3d" && Boolean(chess3d) && !chess3d.lost && !glFailed;
/* 📱 直向畫布的俯角下限(board3d-kit 坑 2):直向時盤寬被螢幕寬卡死,俯角 34° 格子長寬比只剩 0.56(0929 實測直向沉浸盤高 181px)。
   畫布是直的 ⇒ 俯角至少 34° + (1 − 長寬比) × 40°(最多 +22°)。★ 只影響這台螢幕的畫面、不改寫存檔裡你選的角度;
   滑桿與說明文字顯示的是**實際**相機角度(規格:視角顯示與實際相機一致),轉回橫向就回到你選的角度。 */
const userPitch = () => tiltToPitch(clamp(state.cameraTilt, TILT_MIN, TILT_MAX));
const portraitPitchFloor = () => (chess3d ? Math.min(88, 34 + clamp((1 - chess3d.aspect) * 40, 0, 22)) : 0);
const effectivePitch = () => (use3d() ? Math.max(userPitch(), portraitPitchFloor()) : userPitch());
const ai = createAiClient();
/** 這一局的起點(一般局 = 標準開局;每日殘局 = 題目 FEN)—— Worker 從這裡完整重播棋譜 */
const initialFen = () => (state.daily ? state.daily.puzzle.fen : new Chess().fen());
const aiSnapshot = (type) => ({
  type,
  initialFen: initialFen(),
  moves: getHistory().map((m) => ({ from: m.from, to: m.to, promotion: m.promotion ?? null })),
  fen: state.game.fen(),
  difficulty: state.difficulty,
});

const boardSquares = new Map();

/* ═══ 🐾 動物對手(2026-09-28,skill animal-opponent-kit;本站是 CSS 斜視棋盤 ⇒ 透明 WebGL 小窗版,接線在 js/opponent.js)═══
   引擎 js/animals.js、人聲 js/voice.js、js/three-shim.js 與 skill assets 同一份(不在這裡改);three r128 從 CDN 載成全域、import map 轉給模組。
   dynamic import():CDN 沒載到(離線第一次開 / 舊瀏覽器不吃 import map)⇒ pet 留 null,棋照下、零錯誤。
   反應跟 AI 流程同一個分岔:牠開算 think(人聲每三手)/ 走完 place・吃子 reach・將你的軍 hop+「將軍」/ 你吃牠的子・將牠的軍 gasp+「哇」/
   將死 win・被將死 lose・和局 shrug(一局一次,用 state.game 身分去重,跟 psDone 同一招)。純觀感,不進規則、不進 AI。 */
let pet = null;
const petCanvasElement = document.querySelector("#petCanvas");
const PET_LEVEL = { easy: "rabbit", medium: "cat", hard: "bear" };
function petKind() { return state.daily ? "owl" : (PET_LEVEL[state.difficulty] || "cat"); }
/* 🎲 誰是誰(0929):取代原本寫死的 "w"(玩家)/ "b"(AI) */
const aiColor = () => (state.humanColor === "w" ? "b" : "w");
const colorName = (c) => (c === "w" ? "白方" : "黑方");
/** 你這一邊在「近端」的基準方位:執黑 = 棋盤轉 180°(🎯 重置視角也回這裡) */
const baseRotation = () => (state.humanColor === "b" ? 180 : DEFAULT_CAMERA_ROTATION);
/* v34:兩種動物宿主,對 app 的介面一樣 ——
   3D 立體 ⇒ js/opponent3d.js(坐進同一個 3D 場景,跟棋盤同一個 renderer / 相機 / 遮擋);
   2D 平面(含 WebGL 失敗退路)⇒ js/opponent.js(原本的透明小窗)。切畫面時 syncPetHost() 換手,同一局的「已經慶祝過」一起交接。 */
let petVoice = null;
let pet2d = null;
let pet3d = null;
let petModules = null;
async function initPet() {
  if (!petCanvasElement || petModules) return;
  try {
    const [{ Opponent }, { createVoice }] = await Promise.all([import("./js/opponent.js"), import("./js/voice.js")]);
    petModules = { Opponent };
    petVoice = createVoice({ muted: () => false });   // 這站沒有 🔊 音效開關 ⇒ 只看 🐾 三段
    if (window.__chess) window.__chess.voice = petVoice;
    const opts = document.querySelectorAll("#petRow .pet-opt");
    const paint = () => opts.forEach((b) => b.setAttribute("aria-pressed", String(pet && b.dataset.pet === pet.mode)));
    opts.forEach((b) => b.addEventListener("click", () => { if (!pet) return; pet.setMode(b.dataset.pet); paint(); syncPet(); }));
    boardSceneElement.addEventListener("pointerdown", () => pet?.noteInput());
    document.addEventListener("keydown", () => pet?.noteInput());
    syncPetHost();
    if (pet && state.game.isGameOver()) pet.endedFor = state.game;   // 開場讀到的自動存檔已經結束:別一坐下就慶祝
    paint();
    syncPet();
  } catch (e) {
    pet = null;   // 沒有 three = 沒有動物(只留一行 warn,不炸遊戲)
    console.warn("🐾 動物對手沒載起來(離線第一次開 / 舊瀏覽器?)", e);
  }
}
/** 現在畫 3D 就讓 3D 場景那隻上場,畫 2D 就讓小窗那隻上場;下場的那隻收乾淨(不留幽靈 mesh、不跑 rAF) */
async function syncPetHost() {
  if (!petModules) return;
  const want3d = use3d();
  const prev = pet;
  if (want3d) {
    if (!pet3d) {
      try {
        const { Opponent3D } = await import("./js/opponent3d.js");
        if (!use3d() || !chess3d) return;
        pet3d = new Opponent3D(chess3d.board, petVoice);
      } catch (e) { console.warn("🐾 3D 動物沒載起來", e); return; }
    }
    pet = pet3d;
    if (pet2d) { pet2d.figs.setVisible(false); pet2d._stop(); petCanvasElement.hidden = true; }
  } else {
    if (!pet2d) {
      /* 小窗版也要 WebGL:這台裝置根本開不了 WebGL(3D 退路的那種情況)⇒ 沒有動物,棋照下(不讓建構子的錯變成 pageerror) */
      try { pet2d = new petModules.Opponent({ canvas: petCanvasElement, wrap: document.querySelector(".scene-wrap"), board: boardElement, voice: petVoice }); }
      catch (e) { console.warn("🐾 這台裝置開不了 WebGL,動物先不出場", e); pet = null; syncPet(); return; }
    }
    pet = pet2d;
    if (pet3d) pet3d.figs.setVisible(false);
  }
  if (prev && prev !== pet) {
    pet.endedFor = prev.endedFor;           // 同一局結束的慶祝不因換畫面重播
    pet.mode = prev.mode;
    prev.cancel();
    pet.kind = null;                        // 強制重坐 ⇒ 這一邊的姿勢 / 可見性從頭套一次
  }
  syncPet();
  if (pet === pet2d) pet2d._applyVisible();
}
/** 每次 render 對一次:誰坐、等不等你、名牌、一局結束的反應(一局一次) */
function syncPet() {
  const chip = document.querySelector("#aiChip");
  const you = document.querySelector("#youChip");
  if (you) you.textContent = `${colorName(state.humanColor)}：玩家`;
  if (!pet) { if (chip) chip.textContent = `${colorName(aiColor())}：AI`; return; }
  pet.seat(petKind());
  const over = state.game.isGameOver();
  pet.waiting = !over && !state.aiThinking && !isViewingHistory() && state.game.turn() === state.humanColor;
  document.body.classList.toggle("pet-on", pet.on);
  if (chip) chip.textContent = pet.on ? `${colorName(aiColor())}：${pet.emoji} ${pet.name}` : `${colorName(aiColor())}：AI`;
  if (over && pet.endedFor !== state.game) {
    pet.endedFor = state.game;
    if (state.game.isCheckmate()) { const w = state.game.turn() === state.humanColor; pet.react(w ? "win" : "lose", w ? "win" : "lose", 250); }
    else pet.react("shrug", "draw", 250);
  }
}
/** 你走完一手:吃了牠的子、或將了牠的軍 ⇒ 牠「哇」一聲(放在 maybeRunAiMove 之後,才不會被 think 蓋掉) */
function petAfterPlayerMove(captured) {
  if (!pet || !pet.kind || state.game.isGameOver()) return;
  if (captured || state.game.isCheck()) pet.react("gasp", "wow");
}
/** 牠走完一手:將你的軍 ⇒ 跳起來喊「將軍」;吃子 ⇒ 伸手抓;不然只是放子 */
function petAfterAiMove(captured) {
  if (!pet || !pet.kind || state.game.isGameOver()) return;
  if (state.game.isCheck()) pet.react("hop", "check");
  else pet.react(captured ? "reach" : "place", null);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeRotation(value) {
  return ((value % 360) + 360) % 360;
}

/* CSS 吃的水平角度要「連續」:state 存的是 0~359 正規化值,315°+45° 會變成 0°,
   .board 的 180ms transition 就會反方向繞 315° 一大圈。這裡挑「離上一次最近」的等價角
   (允許 >360 或 <0),transition 才會走短邊。只影響 CSS 變數,不影響 state/存檔。 */
let cssRotation = DEFAULT_CAMERA_ROTATION;
function continuousRotation(target) {
  let r = target;
  while (r - cssRotation > 180) r -= 360;
  while (r - cssRotation < -180) r += 360;
  cssRotation = r;
  return r;
}

function applyBoardView() {
  const normalizedRotation = normalizeRotation(state.cameraRotation);
  const gl = use3d();

  document.body.classList.toggle("gl-3d", gl);
  if (boardCanvasElement) boardCanvasElement.hidden = !gl;
  if (chess3d) {
    chess3d.setActive(gl);
    /* v34 真 3D:相機角度 = state(唯一真相);pitch = 90 − tilt(舊存檔的 tilt 語義不變,56 ⇒ 俯視 34°) */
    if (gl) chess3d.setCamera(normalizedRotation, effectivePitch());
  }
  /* DOM 棋盤(2D 平面 / 退路)一律平放:不再用 CSS rotateX 假裝 3D —— 那一條「3D」在 v34 由 WebGL 場景取代 */
  boardElement.classList.toggle("three-d", false);
  boardElement.classList.toggle("two-d", true);
  boardSceneElement.classList.toggle("is-dragging", Boolean(state.dragState));
  if (boardCanvasElement) boardCanvasElement.classList.toggle("is-dragging", Boolean(state.dragState));
  if (pet && pet === pet2d) { pet.dragging = Boolean(state.dragState); if (!state.dragState) pet.dirty = true; }   // 🐾 拖曳中小窗不量版面,放手才量
  boardElement.style.setProperty("--board-rotate-x", "0deg");
  boardElement.style.setProperty("--board-rotate-z", `${continuousRotation(normalizedRotation)}deg`);
  if (gl) return;
  /* v29:拖曳中**不量**。v27 在這裡同步跑 fitBoard(300 個 getBoundingClientRect × 5 輪 + 兩個 setTimeout),
     而 pointermove 每一下都經過這裡 ⇒ 沉浸/橫向時 30 下 pointermove 要 2.6~3.0 秒(直向沒開 fit-play 只要 2ms)
     —— 使用者「LAG 延遲很嚴重,特別是全螢幕後,棋盤轉動很困難」就是它。放手(finishBoardDrag)才量一次。 */
  if (!state.dragState) scheduleFitBoard();
}
let fitBoardTimer = 0;
/* 去抖 + 兩段補量:transform 有 180ms transition、進真全螢幕還會再重排一輪 */
function scheduleFitBoard() {
  clearTimeout(fitBoardTimer);
  fitBoardTimer = setTimeout(() => { fitBoard(); setTimeout(fitBoard, 550); }, 200);
}

/* ⛶ fit-play「玩的版面」(v27,2026-09-14)。CSS 在 styles.css 檔尾;這裡管三件事:
   ① 什麼時候開:沉浸(index.html mfs 段切的 body.immersive)或 手機橫向(FIT_PLAY_QUERY,跟 styles.css 那條一字不差)
   ② 棋盤放多大:fitBoard() 用真的投影框(getBoundingClientRect 含 rotateX/透視)逐步縮放到剛好裝進 .scene-wrap
      —— 純 CSS 算不出 52° 俯角之後的投影高度;棋子會凸出棋盤上緣 ⇒ 高度只用 92%
   ③ 「☰ 選單」:body.panels-open 暫時回一般版面看設定欄 */
const FIT_PLAY_QUERY = "(orientation: landscape) and (max-height: 500px)";
const fitPlayMedia = typeof matchMedia === "function" ? matchMedia(FIT_PLAY_QUERY) : null;
function fitPlayActive() {
  return document.body.classList.contains("fit-play") && !document.body.classList.contains("panels-open");
}
function fitBoard() {
  const wrap = document.querySelector(".scene-wrap");
  if (!wrap || !boardElement || !boardSceneElement) return;
  if (use3d()) chess3d.resize();         // 3D:畫布吃滿 .scene-wrap,取景交給 board3d.fitCamera(不量 DOM)
  if (!fitPlayActive() || use3d()) {
    fitBoard.lastKey = "";
    boardElement.style.removeProperty("--fit-board-w");
    boardSceneElement.style.removeProperty("--fit-shift-x");
    boardSceneElement.style.removeProperty("--fit-shift-y");
    return;
  }
  const PAD = 6;
  const wrapR = wrap.getBoundingClientRect();
  const availW = wrap.clientWidth - PAD * 2;
  const availH = wrap.clientHeight - PAD * 2;
  if (availW < 80 || availH < 80) return;
  /* v29 快取:同一組(可用區 × 俯角 × 水平角 × 模式 × 收起工具列)量過就不重量 —— render() 每走一手都會經過 applyBoardView */
  const key = [Math.round(availW), Math.round(availH), boardElement.style.getPropertyValue("--board-rotate-x"), boardElement.style.getPropertyValue("--board-rotate-z"), state.boardMode, document.body.classList.contains("tools-folded")].join("|");
  if (fitBoard.lastKey === key) return;
  fitBoard.lastKey = key;
  /* 投影框 = 棋盤本體 ∪ 棋盤裡所有子孫(棋子 translateZ 抬高、棋名標籤 .nm 又絕對定位在棋子上方,
     只量 .board 或只量 .piece 都會把最遠那排的頭切掉——0914 桌機截圖黑方城堡的「兵」標籤貼著上緣) */
  const bbox = () => {
    const r = boardElement.getBoundingClientRect();
    let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    for (const p of boardElement.querySelectorAll("*")) {
      const q = p.getBoundingClientRect();
      if (!q.width) continue;
      if (q.left < x0) x0 = q.left; if (q.top < y0) y0 = q.top; if (q.right > x1) x1 = q.right; if (q.bottom > y1) y1 = q.bottom;
    }
    return { x0, y0, w: x1 - x0, h: y1 - y0 };
  };
  boardSceneElement.style.setProperty("--fit-shift-x", "0px");
  boardSceneElement.style.setProperty("--fit-shift-y", "0px");
  let w = Math.min(availW, availH * 1.6);
  for (let i = 0; i < 5; i++) {
    boardElement.style.setProperty("--fit-board-w", `${Math.floor(w)}px`);
    const b = bbox();
    if (!b.w || !b.h) return;
    const s = Math.min(availW / b.w, availH / b.h);
    if (s >= 0.985 && s <= 1.01) break;
    w = Math.max(120, w * Math.min(s, 1.6));
  }
  /* rotateX 之後投影框重心往下(近端放大、遠端縮小)⇒ 只縮不移會溢出下緣(實測桌機 bottom=814/720)。
     把投影框中心移到棋盤區中心;移完再量一次,還裝不下就再縮一點(透視下位移不完全線性)。 */
  for (let i = 0; i < 2; i++) {
    const b = bbox();
    const dx = (wrapR.left + wrapR.width / 2) - (b.x0 + b.w / 2);
    const dy = (wrapR.top + wrapR.height / 2) - (b.y0 + b.h / 2);
    const curX = parseFloat(boardSceneElement.style.getPropertyValue("--fit-shift-x")) || 0;
    const curY = parseFloat(boardSceneElement.style.getPropertyValue("--fit-shift-y")) || 0;
    boardSceneElement.style.setProperty("--fit-shift-x", `${Math.round(curX + dx)}px`);
    boardSceneElement.style.setProperty("--fit-shift-y", `${Math.round(curY + dy)}px`);
    const c = bbox();
    const over = Math.max(c.w / availW, c.h / availH);
    if (over <= 1.005) break;
    w = Math.max(120, w / over * 0.99);
    boardElement.style.setProperty("--fit-board-w", `${Math.floor(w)}px`);
  }
}
let lastImmersive = false;
function syncFitPlay() {
  const immersive = document.body.classList.contains("immersive");
  const on = immersive || Boolean(fitPlayMedia && fitPlayMedia.matches);
  document.body.classList.toggle("fit-play", on);
  if (!on) document.body.classList.remove("panels-open");
  /* v29 使用者:「全螢幕時仍看到選單,不是真正全螢幕」⇒ 按 ⛶ 進沉浸那一刻工具列預設**收起**,只剩棋盤 + ✕ + 🧰;
     退出沉浸就展開回來(手機橫向自動滿版沒按 ⛶ 的話工具列留著——那不是使用者要的全螢幕)。 */
  if (immersive !== lastImmersive) { document.body.classList.toggle("tools-folded", immersive); lastImmersive = immersive; }
  if (!on) document.body.classList.remove("tools-folded");
  const toolsBtn = document.querySelector("#toolsToggleButton");
  if (toolsBtn) {
    const folded = document.body.classList.contains("tools-folded");
    toolsBtn.textContent = folded ? "🧰 工具" : "▾ 收起工具";
    toolsBtn.setAttribute("aria-expanded", String(!folded));
  }
  fitBoard.lastKey = "";
  const btn = document.querySelector("#playMenuButton");
  if (btn) {
    const open = document.body.classList.contains("panels-open");
    btn.textContent = open ? "✕ 收合選單" : "☰ 選單";
    btn.setAttribute("aria-expanded", String(open));
  }
  applyBoardView();   // 直向俯角上限跟著 fit-play 變;它自己會呼叫 fitBoard()
}

function syncViewControls() {
  const normalizedRotation = Math.round(normalizeRotation(state.cameraRotation)) % 360;
  const pitch = Math.round(effectivePitch());
  const lifted = use3d() && effectivePitch() > userPitch() + 0.5;

  displayModeSelectElement.value = state.boardMode;
  /* 0920 view-kit:滑桿/預設鈕由 view-kit 自己畫,這裡只通知它「相機變了」(拖曳、切 2D/3D、讀檔都走這條) */
  for (const cb of viewChangeListeners) { try { cb(); } catch (error) { console.error(error); } }
  if (viewKit) {
    const is3d = use3d();
    for (const el of viewKit.el.querySelectorAll('[data-vk-range="pitch"], [data-vk-view]')) el.disabled = !is3d;
  }
  viewHintElement.textContent = use3d()
    ? `目前為 3D 模式，可拖曳棋盤做 360 度旋轉。水平 ${normalizedRotation}°，俯視角度 ${pitch}°。`
      + (lifted ? `（直向螢幕自動抬高到 ${pitch}°，格子才不會被壓扁；轉橫向會回到你選的 ${Math.round(userPitch())}°。）` : "")
    : state.boardMode === "3d" && glFailed
      ? GL_FALLBACK_TEXT
      : `目前為 2D 模式，可 360 度旋轉棋盤方向；切回 3D 時會保留原本立體角度。`;
}

function updateBoardView({
  boardMode = state.boardMode,
  cameraRotation = state.cameraRotation,
  cameraTilt = state.cameraTilt,
  persist = false,
} = {}) {
  state.boardMode = boardMode === "2d" ? "2d" : "3d";
  state.cameraRotation = normalizeRotation(cameraRotation);
  state.cameraTilt = clamp(cameraTilt, TILT_MIN, TILT_MAX);

  applyBoardView();
  syncViewControls();

  if (persist) {
    saveAuto();
  }
}

function getHistory() {
  return state.game.history({ verbose: true });
}

function getDisplayPly() {
  return state.displayPly ?? getHistory().length;
}

function isViewingHistory() {
  return getDisplayPly() < getHistory().length;
}

function buildGameFromMoves(moves = [], startFen = undefined) {
  const game = startFen ? new Chess(startFen) : new Chess();

  for (const move of moves) {
    game.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion ?? undefined,
    });
  }

  return game;
}

function getDisplayedGame() {
  const history = getHistory();
  const ply = getDisplayPly();

  if (ply === history.length) {
    return state.game;
  }

  /* v34:從**這一局的起點**重播 —— 以前一律 new Chess(),每日殘局(自訂 FEN 起手)回看時畫出的是標準開局走那幾手的樣子 */
  return buildGameFromMoves(history.slice(0, ply), initialFen());
}

function getLastMove(game = state.game) {
  const history = game.history({ verbose: true });
  return history[history.length - 1] ?? null;
}

function clearSelection() {
  state.selectedSquare = null;
  state.legalTargets = [];
}

/* 💡 提示只在「算它的那個局面」上有效。
   ★ 不去每一個會改動棋盤的地方補一行 clearHint() —— 那種接線方式漏一處就是
     「提示指著一格早就過期的棋」,而且不會有任何東西報錯(crowd-kit 第五條鐵則
     講的同一件事:一個錨點,不要逐處補)。這裡改成**用的時候比對 FEN**,
     結構上不可能過期。 */
function getActiveHint() {
  if (!state.hint) return null;
  return state.hint.fen === state.game.fen() ? state.hint : null;
}

/* 💡 AI 提示:借的是**同一支** getBestMove —— 提示與對手同源。
   走法本身來自 chess.js 的 moves(),所以合法性不用另外驗(這一站沒有
   3D-Xiangqi 那種「簡化版走法產生器」的落差)。
   文案三態不可混講:有建議 / 這局已經結束 / 真的沒有合法著法。 */
function showHint() {
  if (state.aiThinking) return;
  if (getDisplayPly() !== getHistory().length) {   // 回看歷史時不給(盤上不是當前局面)
    setMessage("💡 先按「回到最新」,提示只對當前局面有效。");
    render();
    return;
  }
  if (state.game.isGameOver()) {
    setMessage("💡 這一局已經結束了。");
    render();
    return;
  }
  const cached = getActiveHint();
  if (cached) {                                     // 同局面 ⇒ 同一手,不重算
    applyHintSelection(cached);
    return;
  }
  if (state.hintBusy) return;                       // 已經在算了

  /* getBestMove 是同步的:直接呼叫會先把畫面卡住、算完才一起畫,使用者看到的是「按了沒反應」
     (3D-Chess 那站 2026-09-07 被使用者抓到「AI 要想很久」,同一套修法搬過來)。
     ai.js 提速後高手檔中局約 0.7 秒,仍先把「想一下…」畫出來(rAF → 下一個 tick)再開始算。 */
  const fen = state.game.fen();
  state.hintBusy = true;
  setMessage("💡 想一下…", 30000);
  render();
  /* v34:提示在 Worker 裡算(ai-worker.js → 同一支 getHintMove:固定高手深度、零隨機、吃子要多賺半個兵才建議),
     3D 畫面不凍住。回來時局面變了 / 被新世代作廢(r = null)就丟掉。 */
  ai.request(aiSnapshot("hint")).then((r) => {
    state.hintBusy = false;
    if (!r) {                                                                        // 悔棋 / 新局 / 讀檔:作廢
      if (state.messageOverride === "💡 想一下…") { state.messageOverride = ""; render(); }
      return;
    }
    if (state.aiThinking || isViewingHistory() || state.game.fen() !== fen || r.fen !== fen) return;   // 等的那一瞬局面變了,作廢
    if (!r.ok) {
      console.error("[hint] worker failed:", r.error);
      setMessage("💡 這一手算不出來,先自己走走看。");
      render();
      return;
    }
    const best = r.move;
    const legal = best && state.game.moves({ square: best.from, verbose: true }).some((m) => m.to === best.to);
    if (best && !legal) {
      setMessage("💡 這一手算不出來,先自己走走看。");
      render();
      return;
    }
    if (!best) {
      setMessage("💡 找不到可走的棋了。");
      render();
      return;
    }
    /* 對方吃得回來嗎?走一步看對方有沒有落在同一格的吃子,再退回 —— 文案要把「白吃」和
       「會被回吃但整體划算」講清楚,孩子才知道接下來會發生什麼。 */
    let recap = false;
    if (best.captured) {
      try {
        state.game.move({ from: best.from, to: best.to, promotion: best.promotion ?? "q" });
        recap = state.game.moves({ verbose: true }).some((m) => m.to === best.to && m.captured);
        state.game.undo();
      } catch { recap = false; }
    }
    state.hint = { fen, from: best.from, to: best.to, recap };
    applyHintSelection(state.hint);
  });
}

/* 提示 = 幫你把那顆棋選起來 + 把要去的格子標成紫色。
   選起來這一步是刻意的:孩子接著只要點那個紫格就走完了,不用自己再找一次那顆棋。 */
function applyHintSelection(hint) {
  const moves = state.game.moves({ square: hint.from, verbose: true });
  state.selectedSquare = hint.from;
  state.legalTargets = moves.map((move) => move.to);
  const piece = state.game.get(hint.from);
  const target = state.game.get(hint.to);
  const name = piece ? PIECE_NAMES[piece.type] ?? "這顆" : "這顆";
  setMessage(
    `💡 建議:${name} ${hint.from} → ${hint.to}`
      + (target ? `,吃掉對方的${PIECE_NAMES[target.type] ?? "棋"}` + (hint.recap ? "(對方會回吃,但這筆交換划算)" : "(白吃,對方吃不回來)") : "")
      + "(紫格就是要去的地方)",
    5200,
  );
  /* ⚠ setMessage 只寫進 state,畫面要等它自己的 timeout 到期才重畫 ——
     不在這裡叫一次 render(),訊息與紫格**兩樣都不會出現**,
     而 state 裡看起來一切正常(首跑冒煙就是這樣:hint 算出來了、selected 也對了,
     畫面上卻什麼都沒有)。 */
  render();
}

/* v34:局面換了(悔棋 / 新局 / 讀檔 / 換題 / 續玩 / 改難度 —— 這幾處本來就都叫這支)⇒ ai.bump() 讓在途的 AI 與提示全部作廢,
   晚到的回覆一律丟(ai-client 的世代守門);在算的 Worker 直接收掉,下一手不必排在舊搜尋後面。 */
function cancelAiThink() {
  if (state.aiTimerId) {
    window.clearTimeout(state.aiTimerId);
  }

  state.aiTimerId = 0;
  state.aiThinking = false;
  state.hintBusy = false;
  state.aiError = "";
  ai.bump();
  if (pet) pet.cancel();   // 🐾 悔棋 / 重開:收掉手托腮
}

function setMessage(text, duration = 2400) {
  window.clearTimeout(state.messageTimeoutId);
  state.messageOverride = text;
  state.messageTimeoutId = window.setTimeout(() => {
    state.messageOverride = "";
    render();
  }, duration);
}

function squareColor(fileIndex, rank) {
  return (fileIndex + rank) % 2 === 0 ? "light" : "dark";
}

function getPieceDisplayMetrics(fileIndex, rank) {
  return {
    heightScale: 1,      // v17:棋子是 SVG 了,不再靠 scaleY 拉高(拉了圓頭會變蛋);高度改由 .piece 的 height 控
    sizeScale: 1,
    lift: 10,            // v19:格面在 translateZ(8px),棋子腳放 10px 剛好「站在」格面上;以前 36px 是整顆浮在半空(使用者:「棋子浮在棋盤上」)
  };
}

/* 棋子中文名:describeSquare(旁白)與 💡 提示共用同一份。
   ⚠ 刻意不複製第二份 —— 兩份真相遲早漂移,而漂移的那天畫面上兩處會叫同一顆棋不同名字。 */
/* 2026-09-07 使用者拍板:西洋棋就用西洋棋的叫法(主教/城堡/騎士/皇后/國王),和 3D 幻影西洋棋(3dchess-an)一致;
   象/車/馬/后/王是象棋味,孩子對著 Staunton 造型的主教聽到「象」會對不上。 */
const PIECE_NAMES = {
  p: "兵",
  n: "騎士",
  b: "主教",
  r: "城堡",
  q: "皇后",
  k: "國王",
};

/* 🏷️ 棋子頭上的名牌(v22;文字直接讀上面的 PIECE_NAMES,三處永遠同名)。畫在同一張 SVG 裡 ⇒ 跟棋子一起縮放、一起當立牌永遠正面朝向。
   每型棋子本體的最高點(PIECE_SVG 座標):牌底留 8 的空隙,牌高 30,下緣一個小尖角指著自己。
   ★ 馬是 CSS scaleX(-1) 鏡射的 —— 名牌不在被鏡射的 <g class="body"> 裡,字才不會反過來。 */
const PIECE_TOP_Y = { p: 73, r: 64, n: 45, b: 45, q: 41, k: 30 };
function pieceNameTag(type) {
  const label = PIECE_NAMES[type] || "";
  if (!label) return "";
  const w = label.length > 1 ? 72 : 44;
  const x0 = 50 - w / 2, x1 = 50 + w / 2;
  const y1 = (PIECE_TOP_Y[type] || 40) - 8, y0 = y1 - 30;
  const d = `M${x0 + 8} ${y0} H${x1 - 8} Q${x1} ${y0} ${x1} ${y0 + 8} V${y1 - 8} Q${x1} ${y1} ${x1 - 8} ${y1} ` +
            `H56 L50 ${y1 + 7} L44 ${y1} H${x0 + 8} Q${x0} ${y1} ${x0} ${y1 - 8} V${y0 + 8} Q${x0} ${y0} ${x0 + 8} ${y0} Z`;
  return `<g class="nm"><path class="nmp" d="${d}"/>` +
         `<text class="nmt" x="50" y="${y0 + 15.5}" text-anchor="middle" dominant-baseline="central">${label}</text></g>`;
}

function describeSquare(squareName, piece) {
  if (!piece) {
    return `${squareName} 空格`;
  }

  const color = piece.color === "w" ? "白" : "黑";

  return `${squareName}，${color}${PIECE_NAMES[piece.type]}`;
}

function findKingSquare(game, color) {
  for (let rank = 8; rank >= 1; rank -= 1) {
    for (const file of FILES) {
      const piece = game.get(`${file}${rank}`);

      if (piece?.type === "k" && piece.color === color) {
        return `${file}${rank}`;
      }
    }
  }

  return "";
}

/* 馬頭朝向:兩邊的馬都面向棋盤中央(a~d 線朝右、e~h 線朝左);SVG 預設朝右,朝左靠 CSS scaleX(-1)。 */
function getKnightFacingClass(piece, fileIndex) {
  return piece.type === "n"
    ? (fileIndex < 4 ? "piece-face-right" : "piece-face-left")
    : "";
}

/* ══════════ 🎨 棋子 SVG(2026-09-07,v17)══════════
   舊版用四個 <span> + clip-path 多邊形拼棋子,看起來像剪紙,使用者拍板「畫得很醜,重畫」。
   現在每顆棋子是一張 inline SVG:真正的 Staunton 輪廓(球頭兵/城垛車/馬頭/主教冠/后冠/王十字),
   左→右漸層做「車床轉出來」的圓柱陰影,每個環節再畫一個頂面橢圓(假裝從上方看)。
   viewBox 100×170,所有棋子共用同一個底座(y 141~168),本體從 y=142 往上長;
   高度刻意分級:王 30 < 后 41 < 象/馬 45 < 車 64 < 兵 73(y 越小越高),一眼分得出誰大誰小。
   ★ 顏色不寫在 SVG 裡:根節點掛 .pc-w / .pc-b,填色規則在 styles.css。inline SVG 的 <style>
     是整份文件生效,32 顆會互相蓋掉(草稿時白棋全變藍的教訓)。
   ★ 漸層 <defs> 只放一份(#pieceDefs,ensurePieceDefs 注入 body),32 顆共用 url(#pgw) 等 id。 */
const PIECE_SVG_BASE =
  '<path class="b" d="M14 152 v10 a6 6 0 0 0 6 6 h60 a6 6 0 0 0 6 -6 v-10z"/>' +
  '<ellipse class="t" cx="50" cy="152" rx="36" ry="6.5"/>' +
  '<path class="b" d="M23 141 v10 h54 v-10z"/>' +
  '<ellipse class="t" cx="50" cy="141" rx="27" ry="5"/>';

const PIECE_SVG = {
  p:
    '<path class="b" d="M36 142 C37 126 40 116 40 108 h20 c0 8 3 18 4 34z"/>' +
    '<ellipse class="b" cx="50" cy="108" rx="15" ry="4.5"/><ellipse class="t" cx="50" cy="106.5" rx="15" ry="3.6"/>' +
    '<circle class="b" cx="50" cy="90" r="17"/>',
  r:
    '<path class="b" d="M34 142 C35 128 37 112 37 96 h26 c0 16 2 32 3 46z"/>' +
    '<path class="b" d="M29 90 v6 h42 v-6z"/><ellipse class="b" cx="50" cy="96" rx="21" ry="4.5"/><ellipse class="t" cx="50" cy="90" rx="21" ry="4.5"/>' +
    '<path class="b" d="M30 90 V66 h9 v9 h7 v-9 h8 v9 h7 v-9 h9 v24z"/>' +
    '<path class="t" d="M30 64 h9 v4 h-9z M46 64 h8 v4 h-8z M61 64 h9 v4 h-9z"/>',
  n:
    '<path class="b" d="M34 142 C35 134 37 126 40 118 L64 118 C66 126 66 134 66 142z"/>' +
    '<path class="b" d="M40 120 C34 108 28 96 32 80 C35 68 42 61 48 57 L46 47 L54 55 L59 45 L61 57 C68 61 76 68 81 76 C86 82 86 88 82 92 C79 96 73 96 69 94 C66 100 62 106 62 112 L64 120z"/>' +
    '<path class="m" d="M34 80 C40 76 44 72 48 66 C50 72 46 78 40 86 C38 90 36 94 36 98z"/>' +
    '<circle class="e" cx="63" cy="67" r="2.7"/><circle class="e" cx="79" cy="84" r="1.6"/>',
  b:
    '<path class="b" d="M35 142 C37 126 40 114 42 108 h16 c2 6 5 18 7 34z"/>' +
    '<ellipse class="b" cx="50" cy="108" rx="15" ry="4.5"/><ellipse class="t" cx="50" cy="106.5" rx="15" ry="3.6"/>' +
    '<path class="b" d="M50 56 C61 63 69 75 69 90 C69 99 61 105 50 105 C39 105 31 99 31 90 C31 75 39 63 50 56z"/>' +
    '<path class="e" d="M44 72 l11 14" stroke-width="3.2" stroke-linecap="round"/>' +
    '<circle class="b" cx="50" cy="51" r="5.5"/>',
  q:
    '<path class="b" d="M33 142 C35 120 39 104 42 92 h16 c3 12 7 28 9 50z"/>' +
    '<ellipse class="b" cx="50" cy="92" rx="16" ry="4.5"/><ellipse class="t" cx="50" cy="90.5" rx="16" ry="3.6"/>' +
    '<path class="b" d="M30 92 L25 62 L34 75 L38 53 L45 73 L50 48 L55 73 L62 53 L66 75 L75 62 L70 92z"/>' +
    '<circle class="b" cx="25" cy="59" r="3.4"/><circle class="b" cx="38" cy="50" r="3.4"/><circle class="b" cx="50" cy="45" r="3.6"/><circle class="b" cx="62" cy="50" r="3.4"/><circle class="b" cx="75" cy="59" r="3.4"/>',
  k:
    '<path class="b" d="M33 142 C35 118 39 100 42 86 h16 c3 14 7 32 9 56z"/>' +
    '<ellipse class="b" cx="50" cy="86" rx="16" ry="4.5"/><ellipse class="t" cx="50" cy="84.5" rx="16" ry="3.6"/>' +
    '<path class="b" d="M35 86 C35 72 40 62 50 60 C60 62 65 72 65 86z"/>' +
    '<path class="b" d="M47 30 h6 v10 h10 v6 h-10 v16 h-6 v-16 h-10 v-6 h10z"/>',
};

function ensurePieceDefs() {
  if (document.getElementById("pieceDefs")) {
    return;
  }

  const holder = document.createElement("div");
  holder.innerHTML =
    '<svg id="pieceDefs" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>' +
    // 本體:左→右漸層,亮點偏左 ⇒ 圓柱車床感(白=象牙色;黑=站上原本的海軍藍系)
    '<linearGradient id="pgw" x1="0" x2="1" y1="0" y2="0">' +
    '<stop offset="0" stop-color="#a8956f"/><stop offset=".16" stop-color="#e6dbc6"/><stop offset=".36" stop-color="#fffaf0"/>' +
    '<stop offset=".6" stop-color="#eee2cd"/><stop offset=".84" stop-color="#c4ae8c"/><stop offset="1" stop-color="#7d6749"/></linearGradient>' +
    '<linearGradient id="pgb" x1="0" x2="1" y1="0" y2="0">' +
    '<stop offset="0" stop-color="#0a1120"/><stop offset=".16" stop-color="#34496a"/><stop offset=".36" stop-color="#6d85a8"/>' +
    '<stop offset=".6" stop-color="#3b5170"/><stop offset=".84" stop-color="#18253c"/><stop offset="1" stop-color="#03070e"/></linearGradient>' +
    // 頂面:上→下,比本體亮(受光面)
    '<linearGradient id="ptw" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fffdf7"/><stop offset="1" stop-color="#e2d5bd"/></linearGradient>' +
    '<linearGradient id="ptb" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#7d95b8"/><stop offset="1" stop-color="#3f5677"/></linearGradient>' +
    "</defs></svg>";
  document.body.prepend(holder.firstElementChild);
}

function createPieceElement(piece, fileIndex, rank) {
  const displayMetrics = getPieceDisplayMetrics(fileIndex, rank);
  const knightFacingClass = getKnightFacingClass(piece, fileIndex);
  const pieceElement = document.createElement("span");
  const pieceShadow = document.createElement("span");
  const pieceCore = document.createElement("span");

  ensurePieceDefs();
  pieceElement.className = `piece piece-${piece.type} ${knightFacingClass} ${piece.color === "w" ? "white" : "black"}`.trim();
  pieceShadow.className = "piece-shadow";
  pieceCore.className = "piece-core";
  pieceElement.style.setProperty("--piece-height-scale", displayMetrics.heightScale.toFixed(3));
  pieceElement.style.setProperty("--piece-size-scale", displayMetrics.sizeScale.toFixed(3));
  pieceElement.style.setProperty("--piece-lift", `${displayMetrics.lift.toFixed(1)}px`);
  // 🎨 v17:棋子本體=一張 SVG(見 PIECE_SVG)。xMidYMax ⇒ 底座貼在 .piece-core 底部,高矮不同的棋子腳都在同一條線上。
  pieceCore.innerHTML =
    `<svg class="piece-svg pc-${piece.color}" viewBox="0 0 100 170" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">` +
    `<g class="body">${PIECE_SVG_BASE}${PIECE_SVG[piece.type] || ""}</g>` + pieceNameTag(piece.type) + "</svg>";
  pieceElement.append(pieceShadow, pieceCore);
  return pieceElement;
}

function getPieceKey(piece, fileIndex) {
  if (!piece) {
    return "";
  }

  return `${piece.color}:${piece.type}:${getKnightFacingClass(piece, fileIndex)}`;
}

function ensureBoardSquares() {
  if (boardSquares.size) {
    return;
  }

  const fragment = document.createDocumentFragment();

  for (let rank = 8; rank >= 1; rank -= 1) {
    for (let fileIndex = 0; fileIndex < FILES.length; fileIndex += 1) {
      const file = FILES[fileIndex];
      const squareName = `${file}${rank}`;
      const squareButton = document.createElement("button");

      squareButton.type = "button";
      squareButton.className = `square ${squareColor(fileIndex, rank)}`;
      squareButton.dataset.square = squareName;
      squareButton.dataset.pieceKey = "";
      squareButton.setAttribute("role", "gridcell");

      if (rank === 1) {
        const fileLabel = document.createElement("span");
        fileLabel.className = "coord file";
        fileLabel.textContent = file;
        squareButton.append(fileLabel);
      }

      if (fileIndex === 0) {
        const rankLabel = document.createElement("span");
        rankLabel.className = "coord rank";
        rankLabel.textContent = String(rank);
        squareButton.append(rankLabel);
      }

      boardSquares.set(squareName, squareButton);
      fragment.append(squareButton);
    }
  }

  boardElement.replaceChildren(fragment);
}

function renderBoard() {
  ensureBoardSquares();

  const displayGame = getDisplayedGame();
  const lastMove = getLastMove(displayGame);
  const checkSquare = findKingSquare(displayGame, displayGame.turn());
  const atLatest = !isViewingHistory();
  const isCheck = displayGame.isCheck();

  for (let rank = 8; rank >= 1; rank -= 1) {
    for (let fileIndex = 0; fileIndex < FILES.length; fileIndex += 1) {
      const file = FILES[fileIndex];
      const squareName = `${file}${rank}`;
      const piece = displayGame.get(squareName);
      const squareButton = boardSquares.get(squareName);
      const pieceKey = getPieceKey(piece, fileIndex);
      let pieceElement = squareButton.querySelector(".piece");

      squareButton.setAttribute("aria-label", describeSquare(squareName, piece));
      squareButton.className = `square ${squareColor(fileIndex, rank)}`;
      squareButton.classList.toggle(
        "selectable",
        atLatest && piece && piece.color === state.humanColor && displayGame.turn() === state.humanColor && !state.aiThinking,
      );
      squareButton.classList.toggle("selected", state.selectedSquare === squareName);
      squareButton.classList.toggle("legal", state.legalTargets.includes(squareName));
      /* 💡 提示只在「還站在最新局面」時畫得出來——回看歷史時盤上是舊局面,
         把當前局面算出來的建議畫上去等於指錯格子。 */
      const activeHint = getActiveHint();
      const isHintTo = Boolean(atLatest && activeHint && activeHint.to === squareName);
      squareButton.classList.toggle("hint-to", isHintTo);
      let hintBadge = squareButton.querySelector(".hint-badge");
      if (isHintTo && !hintBadge) {
        hintBadge = document.createElement("span");
        hintBadge.className = "hint-badge";
        hintBadge.textContent = "💡";
        hintBadge.setAttribute("aria-hidden", "true");
        squareButton.append(hintBadge);
      } else if (!isHintTo && hintBadge) {
        hintBadge.remove();
      }
      squareButton.classList.toggle(
        "last-move",
        Boolean(lastMove && (lastMove.from === squareName || lastMove.to === squareName)),
      );
      squareButton.classList.toggle("check", isCheck && checkSquare === squareName);

      if (!piece) {
        if (pieceElement) {
          pieceElement.remove();
        }

        squareButton.dataset.pieceKey = "";
        continue;
      }

      if (!pieceElement || squareButton.dataset.pieceKey !== pieceKey) {
        if (pieceElement) {
          pieceElement.remove();
        }

        pieceElement = createPieceElement(piece, fileIndex, rank);
        squareButton.prepend(pieceElement);
        squareButton.dataset.pieceKey = pieceKey;
      }

      pieceElement.classList.toggle("glimmer", lastMove?.to === squareName);
    }
  }
}

/* 🧊 v34:把「現在畫面上該有的局面」交給 3D 場景。跟 renderBoard() 讀同一批資料(getDisplayedGame / 選取 / 合法格 / 提示),
   所以 2D 與 3D 在結構上不可能各畫各的。動畫只在「上一次畫的局面 → 剛好走了這一手」時播;回看、悔棋、讀檔一律直接定位。 */
function render3d() {
  if (!chess3d || chess3d.lost) return;
  const displayGame = getDisplayedGame();
  const fen = displayGame.fen();
  const lastMove = getLastMove(displayGame);
  const atLatest = !isViewingHistory();
  const activeHint = getActiveHint();
  const animate = lastMove && lastMove.before === lastSyncedFen && lastMove.after === fen && fen !== lastSyncedFen ? lastMove : null;
  chess3d.sync({
    board: displayGame.board(),
    animate,
    selected: atLatest ? state.selectedSquare : null,
    legal: atLatest ? state.legalTargets : [],
    last: lastMove ? { from: lastMove.from, to: lastMove.to } : null,
    check: displayGame.isCheck() ? findKingSquare(displayGame, displayGame.turn()) : null,
    hint: atLatest && activeHint ? activeHint.to : null,
  });
  lastSyncedFen = fen;
}

/* 🧊 開 3D:動態載入(three CDN 沒到 / 不支援 WebGL / 模組壞掉 ⇒ 退回 2D,棋局不動、偏好不改寫) */
async function initGL() {
  if (!boardCanvasElement || chess3d) return;
  try {
    if (!globalThis.THREE) throw new Error("three.js 沒有載入");
    const { Chess3D } = await import("./js/chess3d.js");
    chess3d = new Chess3D(boardCanvasElement, {
      onTap: (sq) => { if (sq) handleSquareClick(sq); },
      onInput: () => pet?.noteInput(),
      onResize: () => { applyBoardView(); syncViewControls(); },   // 直 ↔ 橫:俯角下限跟著變,滑桿跟著顯示實際角度
      onDragStart: () => {
        state.dragState = { startRotation: state.cameraRotation, startTilt: state.cameraTilt, moved: false };
      },
      onDragMove: ({ dx, dy, angle }) => {
        if (!state.dragState) return;
        state.dragState.moved = true;
        /* 跟 2D 同一套手感(v21 / v29 使用者拍板):離中心夠遠用轉盤角度差(抓哪邊哪邊跟手),太靠近中心退回 0.12°/px;俯仰 0.05°/px */
        const rotation = angle != null ? state.dragState.startRotation + angle : state.dragState.startRotation - dx * 0.12;
        updateBoardView({ cameraRotation: rotation, cameraTilt: state.dragState.startTilt - dy * 0.05 });
      },
      onDragEnd: (moved) => {
        state.dragState = null;
        applyBoardView();
        if (moved) { saveAuto(); renderStatus(); }
      },
      onContextLost: () => {
        glFailed = true;
        setMessage(GL_FALLBACK_TEXT, 8000);
        render();
        syncPetHost();
      },
    });
    boardCanvasElement.addEventListener("webglcontextrestored", () => {
      /* 恢復了:依權威棋局重建(不重開一局);使用者現在選的是 3D 就直接回 3D */
      try { chess3d.dispose(); } catch { /* 已壞 */ }
      if (pet3d) { try { pet3d.dispose(); } catch { /* 已壞 */ } pet3d = null; }
      chess3d = null; glFailed = false; lastSyncedFen = "";
      initGL();
    }, { once: true });
    chess3d.setNames(namesOn);
    lastSyncedFen = "";
    render();
    syncPetHost();
  } catch (error) {
    console.warn("🧊 3D 沒開起來,改用 2D 平面:", error);
    chess3d = null;
    glFailed = true;
    if (state.boardMode === "3d") setMessage(GL_FALLBACK_TEXT, 8000);
    render();
  }
}

function buildStatusMessage(game, historyLength, displayPly) {
  if (isViewingHistory()) {
    return `目前正在回看第 ${displayPly} 手，共 ${historyLength} 手。可按「從這裡續玩」從這個局面繼續。`;
  }

  if (game.isCheckmate()) {
    const winner = game.turn() === "w" ? "b" : "w";
    return `將軍！${colorName(winner)}${state.daily ? "" : winner === state.humanColor ? "(你)" : "(AI)"}獲勝。`;
  }

  if (game.isStalemate()) {
    return "和局：僵局。";
  }

  if (game.isThreefoldRepetition()) {
    return "和局：三次重複局面。";
  }

  if (game.isInsufficientMaterial()) {
    return "和局：子力不足。";
  }

  if (game.isDraw()) {
    return "和局。";
  }

  if (state.aiThinking) {
    return `AI（${DIFFICULTY_PRESETS[state.difficulty].label}）正在思考中...`;
  }

  if (game.isCheck()) {
    return game.turn() === state.humanColor ? `${colorName(game.turn())}被將軍，請立即應對。` : `${colorName(game.turn())}被將軍，AI 正在尋找解法。`;
  }

  return game.turn() === state.humanColor ? `輪到${colorName(game.turn())}（你），請選擇棋子後再點目的地。` : `輪到${colorName(game.turn())}，AI 即將落子。`;
}

/* 📱 內建瀏覽器偵測(守門 #30):教會連結走 LINE 發,LINE 的 WebView 裝不了 APP——
   開場就講「換瀏覽器」那一條,別讓人按一顆沒反應的鈕。只提醒不擋,遊戲照玩。 */
const IN_APP_BROWSER = (() => {
  const ua = navigator.userAgent || "";
  if (/\bLine\//i.test(ua) || /\bLIFF\b/i.test(ua)) return { n: "LINE", m: "右上角「⋯」→「用其他瀏覽器開啟」" };
  if (/FBAN|FBAV|FB_IAB|FB4A/i.test(ua)) return { n: "Facebook", m: "右上角「⋯」→「在外部瀏覽器中開啟」" };
  if (/Instagram/i.test(ua)) return { n: "Instagram", m: "右上角「⋯」→「在瀏覽器中開啟」" };
  if (/MicroMessenger/i.test(ua)) return { n: "微信", m: "右上角「⋯」→「在瀏覽器中開啟」" };
  return null;
})();

function updateInstallState() {
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  if (IN_APP_BROWSER) {
    installButtonElement.hidden = true;
    installHintElement.textContent = `你正用 ${IN_APP_BROWSER.n} 內建瀏覽器開啟——要安裝 APP 請先點${IN_APP_BROWSER.m}。遊戲本身可以直接玩!`;
    return;
  }

  if (isStandalone) {
    installButtonElement.hidden = true;
    installHintElement.textContent = "已可當作 App 使用，之後可直接從主畫面開啟。";
    return;
  }

  if (state.deferredInstallPrompt) {
    installButtonElement.hidden = false;
    installButtonElement.textContent = "安裝 APP";
    installHintElement.textContent = "點擊「安裝 APP」即可加入主畫面。";
    return;
  }

  installButtonElement.hidden = false;
  installButtonElement.textContent = "安裝說明";

  if (isIos) {
    installHintElement.textContent = "iPhone / iPad 請用 Safari 開啟後，點分享，再選「加入主畫面」。";
    return;
  }

  if (!window.isSecureContext && !/localhost|127\.0\.0\.1/.test(window.location.hostname)) {
    installHintElement.textContent = "要安裝成 APP，需要用 HTTPS 網址開啟這個網站。";
    return;
  }

  installHintElement.textContent = "若瀏覽器尚未跳出安裝視窗，可先重新整理或用 HTTPS 網址開啟。";
}

function renderStatus() {
  const displayGame = getDisplayedGame();
  const history = getHistory();
  const displayPly = getDisplayPly();
  const lastMove = getLastMove(displayGame);
  const boardModeLabel = state.boardMode === "3d" ? "3D" : "2D";

  turnValueElement.textContent = colorName(displayGame.turn()) + (state.daily ? "" : displayGame.turn() === state.humanColor ? "(你)" : "(AI)");
  modeValueElement.textContent = isViewingHistory() ? `回看 ${displayPly}/${history.length} · ${boardModeLabel}` : `即時 · ${boardModeLabel}`;
  moveCountValueElement.textContent = String(displayPly);
  lastMoveValueElement.textContent = lastMove?.san ?? "尚未開始";
  statusTextElement.textContent = state.messageOverride || buildStatusMessage(displayGame, history.length, displayPly);

  // 📅 每日殘局的常駐狀態行(題名/目標步數/已走幾步)——放獨立元素,不跟訊息搶位子
  const dailyLine = document.querySelector("#dailyLine");
  if (dailyLine) {
    dailyLine.hidden = !state.daily;
    if (state.daily) {
      const prog = dailyProgress();
      dailyLine.textContent = `📅 ${state.daily.key} 第 ${state.daily.n + 1}/${prog ? prog.total : 1} 題`
        + `(今天已解 ${prog ? prog.done : 0} 題)「${state.daily.puzzle.name}」`
        + `・目標 ${state.daily.puzzle.mateIn} 步・已走 ${whiteMoveCount()} 步`;
    }
  }

  updateInstallState();
}

function renderHistory() {
  const history = getHistory();
  const activePly = getDisplayPly();
  const fragment = document.createDocumentFragment();

  if (!history.length) {
    const empty = document.createElement("p");
    empty.className = "slot-meta";
    empty.textContent = "尚未有步數。";
    historyListElement.replaceChildren(empty);
    return;
  }

  for (let index = 0; index < history.length; index += 2) {
    const row = document.createElement("div");
    const number = document.createElement("span");
    const whiteMoveButton = document.createElement("button");
    const blackMoveButton = document.createElement("button");

    row.className = "history-row";
    number.className = "history-number";
    number.textContent = `${Math.floor(index / 2) + 1}.`;

    whiteMoveButton.type = "button";
    whiteMoveButton.className = "move-button";
    whiteMoveButton.dataset.ply = String(index + 1);
    whiteMoveButton.textContent = history[index].san;

    if (activePly === index + 1) {
      whiteMoveButton.classList.add("active");
    }

    blackMoveButton.type = "button";
    blackMoveButton.className = "move-button";

    if (history[index + 1]) {
      blackMoveButton.dataset.ply = String(index + 2);
      blackMoveButton.textContent = history[index + 1].san;

      if (activePly === index + 2) {
        blackMoveButton.classList.add("active");
      }
    } else {
      blackMoveButton.disabled = true;
      blackMoveButton.textContent = " ";
    }

    row.append(number, whiteMoveButton, blackMoveButton);
    fragment.append(row);
  }

  historyListElement.replaceChildren(fragment);
}

function formatDate(value) {
  try {
    return new Intl.DateTimeFormat("zh-TW", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  } catch (error) {
    return "未記錄時間";
  }
}

function createSavePayload({ useVisiblePly = true } = {}) {
  const history = getHistory();
  const visiblePly = useVisiblePly ? getDisplayPly() : history.length;
  const visibleMoves = history.slice(0, visiblePly).map((move) => ({
    from: move.from,
    to: move.to,
    promotion: move.promotion ?? null,
  }));

  return {
    version: 1,
    savedAt: new Date().toISOString(),
    difficulty: state.difficulty,
    humanColor: state.humanColor,   // 🎲 0929:舊存檔沒有這欄 ⇒ 讀回來當 "w"(以前只能執白)
    boardMode: state.boardMode,
    cameraRotation: normalizeRotation(state.cameraRotation),
    cameraTilt: clamp(state.cameraTilt, TILT_MIN, TILT_MAX),
    moveCount: visibleMoves.length,
    moves: visibleMoves,
  };
}

function saveAuto() {
  /* 📅 每日殘局不進自動存檔:存檔格式是「從標準開局重播棋譜」,
     殘局是自訂 FEN 起手 ⇒ 重播會重建出完全不同的局面(靜默壞檔)。 */
  if (state.daily) return;
  try {
    localStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(createSavePayload({ useVisiblePly: false })));
  } catch (error) {
    console.error("Failed to save auto state", error);
  }
}

function loadSlot(slotId) {
  try {
    const raw = localStorage.getItem(`${SLOT_PREFIX}${slotId}`);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.error("Failed to parse slot", error);
    return null;
  }
}

function renderSaveSlots() {
  const fragment = document.createDocumentFragment();

  for (const slotId of SAVE_SLOT_IDS) {
    const slotData = loadSlot(slotId);
    const slotElement = document.createElement("article");
    const header = document.createElement("div");
    const titleWrap = document.createElement("div");
    const title = document.createElement("h3");
    const time = document.createElement("time");
    const meta = document.createElement("p");
    const actions = document.createElement("div");
    const saveButton = document.createElement("button");
    const loadButton = document.createElement("button");
    const deleteButton = document.createElement("button");

    slotElement.className = "save-slot";
    header.className = "save-slot-header";
    title.textContent = `存檔 ${slotId}`;

    if (slotData) {
      time.textContent = formatDate(slotData.savedAt);
      meta.className = "slot-meta";
      meta.textContent = `${slotData.moveCount} 手 | AI ${DIFFICULTY_PRESETS[slotData.difficulty]?.label ?? "標準"}`;
    } else {
      time.textContent = "尚未存檔";
      meta.className = "slot-meta";
      meta.textContent = "可存下目前局面，稍後再繼續。";
    }

    actions.className = "slot-actions";

    saveButton.type = "button";
    saveButton.dataset.action = "save";
    saveButton.dataset.slot = String(slotId);
    saveButton.textContent = "存檔";

    loadButton.type = "button";
    loadButton.dataset.action = "load";
    loadButton.dataset.slot = String(slotId);
    loadButton.textContent = "讀取";
    loadButton.disabled = !slotData;

    deleteButton.type = "button";
    deleteButton.dataset.action = "delete";
    deleteButton.dataset.slot = String(slotId);
    deleteButton.className = "delete-button";
    deleteButton.textContent = "清除";
    deleteButton.disabled = !slotData;

    titleWrap.append(title, time);
    header.append(titleWrap);
    actions.append(saveButton, loadButton, deleteButton);
    slotElement.append(header, meta, actions);
    fragment.append(slotElement);
  }

  saveSlotsElement.replaceChildren(fragment);
}

function renderControls() {
  const historyLength = getHistory().length;
  const displayPly = getDisplayPly();
  const viewingHistory = isViewingHistory();

  difficultySelectElement.value = state.difficulty;
  syncViewControls();
  undoButtonElement.disabled = historyLength === 0;
  prevMoveButtonElement.disabled = historyLength === 0 || displayPly === 0;
  nextMoveButtonElement.disabled = historyLength === 0 || displayPly === historyLength;
  latestMoveButtonElement.disabled = historyLength === 0 || !viewingHistory;
  continueFromHereButtonElement.disabled = !viewingHistory;
  jumpStartButtonElement.disabled = historyLength === 0;
  const retry = document.querySelector("#retryAiButton");
  if (retry) retry.hidden = !state.aiError;
}

function render() {
  // 📡 完賽 beacon:對局分出結果(將殺 / 和局)= 一次 -done。用 game 物件身分去重:同一局 render 再多次只發一次;新局(new Chess())自然重置。
  if (state.game.isGameOver() && state.psDoneFor !== state.game) {
    state.psDoneFor = state.game;
    try { if (window.psDone) window.psDone(); } catch (e) { /* 統計是配菜 */ }
  }
  renderBoard();
  render3d();
  applyBoardView();
  renderStatus();
  renderHistory();
  renderControls();
  syncPet();   // 🐾
}

function handleSquareClick(squareName) {
  if (state.suppressSquareClick) {
    state.suppressSquareClick = false;
    return;
  }

  if (state.aiThinking) {
    setMessage("AI 思考中，請稍候。");
    render();
    return;
  }

  if (isViewingHistory()) {
    setMessage("目前在回看步數，先按「回到最新」或「從這裡續玩」。");
    render();
    return;
  }

  if (state.game.turn() !== state.humanColor || state.game.isGameOver()) {
    render();
    return;
  }

  const clickedPiece = state.game.get(squareName);

  if (state.selectedSquare === squareName) {
    clearSelection();
    render();
    return;
  }

  if (state.selectedSquare && state.legalTargets.includes(squareName)) {
    const victim = state.game.get(squareName);   // 🐾 吃子了嗎(要在 move 之前看)
    const move = state.game.move({
      from: state.selectedSquare,
      to: squareName,
      promotion: "q",
    });

    clearSelection();

    if (!move) {
      setMessage("這步不合法，請重新選擇。");
      render();
      return;
    }

    state.displayPly = null;
    saveAuto();
    render();
    evaluateDaily();     // 📅 白方這一步若將死=記今天的成績
    maybeRunAiMove();
    petAfterPlayerMove(Boolean(victim));   // 🐾
    return;
  }

  if (clickedPiece?.color === state.humanColor) {
    const moves = state.game.moves({ square: squareName, verbose: true });
    state.selectedSquare = squareName;
    state.legalTargets = moves.map((move) => move.to);
    render();
    return;
  }

  clearSelection();
  render();
}

function maybeRunAiMove() {
  if (state.aiThinking || state.game.turn() !== aiColor() || state.game.isGameOver() || isViewingHistory()) {
    render();
    return;
  }

  cancelAiThink();
  state.aiThinking = true;
  render();
  if (pet) pet.think();   // 🐾 手托腮、頭歪(人聲每三手一次)

  /* v34:搜尋在 Worker(ai-worker.js,同一支 getBestMove、同樣深度 / 隨機比率);主執行緒只等。
     思考延遲照舊:至少 thinkTime 毫秒才落子(Worker 算得比這快也等滿,孩子才看得到牠在想)。
     落子前四道驗收:世代(ai-client 已擋)、局面、輪次、合法 —— 任何一道不過就不落。 */
  const fen = state.game.fen();
  const gen = ai.generation;
  const minWait = new Promise((resolve) => { state.aiTimerId = window.setTimeout(resolve, DIFFICULTY_PRESETS[state.difficulty].thinkTime); });
  Promise.all([ai.request(aiSnapshot("ai")), minWait]).then(([r]) => {
    if (!r || gen !== ai.generation) return;                       // 被悔棋 / 新局 / 讀檔作廢
    state.aiTimerId = 0;
    if (state.game.fen() !== fen || r.fen !== fen || state.game.turn() !== aiColor()) { state.aiThinking = false; render(); return; }
    if (!r.ok) {
      console.error("[ai] worker failed:", r.error);
      state.aiThinking = false;
      state.aiError = r.error || "failed";
      if (pet) pet.cancel();
      setMessage(AI_FAIL_TEXT, 600000);
      render();
      return;
    }
    const bestMove = r.move;
    const legal = bestMove && state.game.moves({ square: bestMove.from, verbose: true })
      .some((m) => m.to === bestMove.to && (!m.promotion || m.promotion === (bestMove.promotion ?? "q")));
    const victim = legal ? state.game.get(bestMove.to) : null;   // 🐾
    if (legal) {
      state.game.move({
        from: bestMove.from,
        to: bestMove.to,
        promotion: bestMove.promotion ?? "q",
      });
    } else if (bestMove) {
      console.error("[ai] worker move is not legal here:", bestMove);
      state.aiThinking = false;
      state.aiError = "illegal";
      setMessage(AI_FAIL_TEXT, 600000);
      render();
      return;
    }

    state.aiThinking = false;
    state.displayPly = null;
    saveAuto();
    render();
    petAfterAiMove(Boolean(victim));   // 🐾
  });
}

/** 「重試 AI」:把壞掉 / 卡住的 Worker 收掉,重派這一手 */
function retryAi() {
  state.aiError = "";
  state.messageOverride = "";
  ai.reset();
  maybeRunAiMove();
}

function undoRound() {
  cancelAiThink();
  clearSelection();
  state.displayPly = null;
  state.dailySaved = false;   // 📅 悔棋後重新將死可再記(取當日最少,不會灌水)

  const steps = state.game.turn() === state.humanColor ? 2 : 1;

  for (let index = 0; index < steps; index += 1) {
    if (!state.game.history().length) {
      break;
    }

    state.game.undo();
  }

  saveAuto();
  render();
  maybeRunAiMove();   // 🎲 你執黑、悔到開局 ⇒ 又輪到 AI 執白先走
}

function goToPly(ply) {
  clearSelection();

  const historyLength = getHistory().length;
  const bounded = Math.max(0, Math.min(ply, historyLength));
  state.displayPly = bounded === historyLength ? null : bounded;

  render();
}

function continueFromViewedPosition() {
  if (!isViewingHistory()) {
    return;
  }

  cancelAiThink();
  state.game = getDisplayedGame();
  state.displayPly = null;
  clearSelection();
  saveAuto();
  render();
  maybeRunAiMove();
}

function restoreFromPayload(payload) {
  if (!payload?.moves || !Array.isArray(payload.moves)) {
    return;
  }

  cancelAiThink();
  state.game = buildGameFromMoves(payload.moves);
  state.difficulty = DIFFICULTY_PRESETS[payload.difficulty] ? payload.difficulty : "medium";
  state.humanColor = payload.humanColor === "b" ? "b" : "w";
  state.displayPly = null;
  state.boardMode = payload.boardMode === "2d" ? "2d" : DEFAULT_BOARD_MODE;
  state.cameraRotation = Number.isFinite(payload.cameraRotation) ? normalizeRotation(payload.cameraRotation) : DEFAULT_CAMERA_ROTATION;
  state.cameraTilt = Number.isFinite(payload.cameraTilt) ? clamp(payload.cameraTilt, TILT_MIN, TILT_MAX) : DEFAULT_CAMERA_TILT;
  clearSelection();
}

function loadAuto() {
  try {
    const raw = localStorage.getItem(AUTO_SAVE_KEY);

    if (!raw) {
      return false;
    }

    restoreFromPayload(JSON.parse(raw));
    return true;
  } catch (error) {
    console.error("Failed to load auto save", error);
    return false;
  }
}

function saveSlot(slotId) {
  if (state.daily) {   // 📅 理由同 saveAuto:棋譜重播式存檔吃不下自訂 FEN 起手
    setMessage("每日殘局不用存檔——明天自動換新題,今天的最佳步數已另外記著!");
    return;
  }
  try {
    localStorage.setItem(`${SLOT_PREFIX}${slotId}`, JSON.stringify(createSavePayload()));
    setMessage(`已存到存檔 ${slotId}。`);
  } catch (error) {
    console.error("Failed to save slot", error);
    setMessage("存檔失敗，請稍後再試。");
  }

  renderSaveSlots();
  render();
}

function loadSlotIntoGame(slotId) {
  const payload = loadSlot(slotId);

  if (!payload) {
    setMessage("這個存檔目前是空的。");
    render();
    return;
  }

  restoreFromPayload(payload);
  saveAuto();
  setMessage(`已讀取存檔 ${slotId}。`);
  render();
  maybeRunAiMove();
}

function deleteSlot(slotId) {
  localStorage.removeItem(`${SLOT_PREFIX}${slotId}`);
  setMessage(`已清除存檔 ${slotId}。`);
  renderSaveSlots();
  render();
}

async function handleInstallClick() {
  if (!state.deferredInstallPrompt) {
    updateInstallState();
    return;
  }

  state.deferredInstallPrompt.prompt();
  const choice = await state.deferredInstallPrompt.userChoice;

  if (choice.outcome === "accepted") {
    installHintElement.textContent = "安裝程序已開始，完成後就能像 APP 一樣使用。";
  } else {
    installHintElement.textContent = "你可以稍後再按一次安裝。";
  }

  state.deferredInstallPrompt = null;
  render();
}

/* 🎲 這一局你執哪色(0929,skill dice-coin-toss):選了擲骰 / 擲硬幣才開浮層,贏的人執白(白先走)。
   ★ 浮層上的臉用「這一局要坐的那隻」(PET_LEVEL[難度]),不是 pet.kind —— 那可能是上一局的(每日殘局的 🦉;gomoku3d 實測)。
   ⚠ dice-toss.js 載不進來 ⇒ 靜默亂數,照樣分得出誰先。 */
async function pickHumanColor() {
  const pick = state.sidePick;
  if (pick === "w" || pick === "b") return pick;
  try {
    const [{ tossForOrder }, { ANIMALS }] = await Promise.all([import("./js/dice-toss.js"), import("./js/animals.js")]);
    const A = ANIMALS[PET_LEVEL[state.difficulty] || "cat"];
    const foe = pet && pet.mode !== "off" && A ? `${A.emoji} ${A.name}` : `🤖 AI(${DIFFICULTY_PRESETS[state.difficulty].label})`;
    const r = await tossForOrder({ players: ["你", foe], mode: pick, firstText: (name) => `${name} 先!執 ⚪ 白方` });
    return r.first === 0 ? "w" : "b";
  } catch (e) {
    console.warn("🎲 擲骰浮層沒載起來,改用亂數決定", e);
    return Math.random() < 0.5 ? "w" : "b";
  }
}

async function startNewGame() {
  const gen = ++state.newGameGen;
  cancelAiThink();
  const color = await pickHumanColor();
  if (gen !== state.newGameGen) return;   // 擲骰那幾秒又按了一次新局
  cancelAiThink();
  state.humanColor = color;
  state.game = new Chess();
  state.daily = null;        // 離開每日模式,回一般對局
  state.dailySaved = false;
  state.displayPly = null;
  clearSelection();
  updateBoardView({ cameraRotation: baseRotation() });   // 🎲 你那一邊轉到近端
  saveAuto();
  render();
  maybeRunAiMove();          // 🎲 你執黑 ⇒ AI 執白先走
}

/* ══ 📅 每日殘局(N 步殺)══
   每天一題、全世界同一題;題目的 mateIn 不是宣稱,是 test/daily.mjs 的窮舉證明。
   黑方=站上原本的 AI(任何難度都行:必殺樹涵蓋**所有**防守,照解法走一定 ≤N 步殺)。 */
/* ══ 戰績:{ "YYYY-MM-DD": { solved: { 題目id: 那題最少步數 } } } ══
   一天一組多題 ⇒ **每題分開記**(才知道今天解了幾題、哪題還沒解)。
   ⚠ 舊格式(單題版是 `日期: 步數`)讀進來沒有 solved ⇒ 視為未解、可重解;
     不炸、不誤報(這是刻意的寬鬆遷移:舊資料只有「今天」那一天,隔天自然消失)。 */
const DAILY_STORE_KEY = "3d-chess-co:daily:v1";
function loadDailyBook() {
  try { const s = JSON.parse(localStorage.getItem(DAILY_STORE_KEY) || "{}"); return s && typeof s === "object" ? s : {}; }
  catch { return {}; }
}
function dayRecord(book, key) {
  const d = book[key];
  return (d && typeof d === "object" && d.solved) ? d : { solved: {} };
}
function saveDailyResult(key, puzzleId, moves) {
  const all = loadDailyBook();
  const day = dayRecord(all, key);
  const prev = day.solved[puzzleId] | 0;
  const isNewBest = !prev || moves < prev;
  if (isNewBest) day.solved[puzzleId] = moves;
  all[key] = day;
  const days = Object.keys(all).sort();
  while (days.length > 60) delete all[days.shift()];   // 只留 60 天
  try { localStorage.setItem(DAILY_STORE_KEY, JSON.stringify(all)); } catch { /* 私密模式照玩 */ }
  return { best: day.solved[puzzleId], isNewBest, solvedCount: Object.keys(day.solved).length };
}
function whiteMoveCount() {
  return Math.ceil(state.game.history().length / 2);   // 悔棋/續玩都自動算對(從棋譜推,不另計數)
}
/** 今天這一組的進度 */
function dailyProgress() {
  if (!state.daily) return null;
  const solved = dayRecord(loadDailyBook(), state.daily.key).solved;
  const done = state.daily.set.puzzles.filter((p) => solved[p.id]).length;
  return { done, total: state.daily.set.puzzles.length, solved };
}
/** 還沒解、且不是現在這一題的下一題索引(-1=沒有了) */
function nextUnsolvedIndex() {
  const prog = dailyProgress();
  if (!prog) return -1;
  for (let i = 0; i < state.daily.set.puzzles.length; i += 1) {
    if (!prog.solved[state.daily.set.puzzles[i].id] && i !== state.daily.n) return i;
  }
  return -1;
}
/** 開今天那一組的第 n 題(不給=今天還沒解的第一題) */
function startDailyGame(n) {
  cancelAiThink();
  const key = dailyPuzzleKey();
  const set = puzzlesForDate(key);
  const solved = dayRecord(loadDailyBook(), key).solved;
  const idx = Number.isInteger(n)
    ? Math.max(0, Math.min(n, set.puzzles.length - 1))
    : Math.max(0, set.puzzles.findIndex((p) => !solved[p.id]));   // -1(全解完)→ 0,可重玩
  const puzzle = set.puzzles[idx];
  state.daily = { key, set, n: idx, puzzle };
  state.dailySaved = false;
  if (state.humanColor !== "w") {   // 🎲 殘局一律你執白(題目是白先殺)
    state.humanColor = "w";
    updateBoardView({ cameraRotation: baseRotation() });
  }
  state.game = new Chess(puzzle.fen);
  state.displayPly = null;
  clearSelection();
  const prog = dailyProgress();
  const best = prog.solved[puzzle.id] | 0;
  setMessage(`📅 ${key} 第 ${idx + 1}/${set.puzzles.length} 題(今天已解 ${prog.done} 題)`
    + `「${puzzle.name}」目標 ${puzzle.mateIn} 步——${puzzle.hint}`
    + (best ? `(這題你的最佳:${best} 步)` : ""), 8000);
  render();
}
/** 白方將死黑王的那一刻:記成績+講話(只在每日模式) */
function evaluateDaily() {
  if (!state.daily || state.dailySaved) return;
  if (state.game.isCheckmate() && state.game.turn() === "b") {
    state.dailySaved = true;
    const moves = whiteMoveCount();
    const { puzzle, set, key, n } = state.daily;
    const r = saveDailyResult(key, puzzle.id, moves);
    const total = set.puzzles.length;
    setMessage(`📅 第 ${n + 1} 題將死!${moves} 步`
      + (moves <= puzzle.mateIn ? "(滿分!)" : `(目標 ${puzzle.mateIn} 步)`)
      + (r.isNewBest ? " 新紀錄!" : "")
      + `・今天已解 ${r.solvedCount}/${total} 題`
      + (r.solvedCount >= total ? " —— 今天全解完了,明天有新的一組!" : "(按「📅 每日殘局」接下一題)"), 15000);
    render();
  }
}

function resetBoardView() {
  updateBoardView({
    boardMode: state.boardMode,
    cameraRotation: baseRotation(),   // 🎲 執黑 = 黑方在近端
    cameraTilt: DEFAULT_CAMERA_TILT,
    persist: true,
  });
  renderStatus();
}

function handleBoardPointerDown(event) {
  if (event.button !== undefined && event.button !== 0) {
    return;
  }

  /* v29 轉盤式旋轉(使用者:「橫式棋盤轉動是反方向」):v21 的「往右拖 ⇒ 近端往右」只在抓**近端**時對——
     棋盤放大到滿螢幕後手指常落在**遠端**,遠端往左走 = 反的。改成量「手指繞棋盤中心的角度差」:
     抓哪一邊,那一邊就跟著手指走(像用手撥轉盤),近端/遠端/左右都對。太靠近中心(半徑 <48px)角度不穩,退回舊的 deltaX 法。 */
  const boardRect = boardElement.getBoundingClientRect();
  state.dragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    centerX: boardRect.left + boardRect.width / 2,
    centerY: boardRect.top + boardRect.height / 2,
    startRotation: state.cameraRotation,
    startTilt: state.cameraTilt,
    moved: false,
  };

  state.suppressSquareClick = false;

  try {
    boardSceneElement.setPointerCapture?.(event.pointerId);
  } catch (error) {
    console.error("Failed to capture pointer", error);
  }

  applyBoardView();
}

function handleBoardPointerMove(event) {
  if (!state.dragState || state.dragState.pointerId !== event.pointerId) {
    return;
  }

  const deltaX = event.clientX - state.dragState.startX;
  const deltaY = event.clientY - state.dragState.startY;

  if (Math.abs(deltaX) + Math.abs(deltaY) > 6) {
    state.dragState.moved = true;
    state.suppressSquareClick = true;
  }

  /* 拖曳靈敏度(2026-09-07 使用者拍板「轉太快」):原本 0.65°/px,橫拖半個棋盤就轉了半圈;
     現在 0.25°/px ⇒ 拖過整個 720px 棋盤約轉半圈(180°),俯仰 0.08°/px ⇒ 拖滿 700px 才走完 20°~76° 全程。 */
  const d = state.dragState;
  const r0 = Math.hypot(d.startX - d.centerX, d.startY - d.centerY);
  let rotation;
  if (r0 >= 48) {
    /* 轉盤:手指相對棋盤中心的角度差(螢幕座標 y 朝下 ⇒ atan2 順時針為正 = CSS rotateZ 正向) */
    const a0 = Math.atan2(d.startY - d.centerY, d.startX - d.centerX);
    const a1 = Math.atan2(event.clientY - d.centerY, event.clientX - d.centerX);
    let da = (a1 - a0) * 180 / Math.PI;
    while (da > 180) da -= 360;
    while (da < -180) da += 360;
    rotation = d.startRotation + da;
  } else {
    rotation = d.startRotation - deltaX * 0.12;
  }
  updateBoardView({
    /* v21 使用者再退件:「還是太快、太靈敏;滑鼠往右棋盤往左轉是反的」。
       ① 0.25 → 0.12°/px(拖過整個 720px 棋盤約 86°,不到四分之一圈);俯仰 0.08 → 0.05。
       ② 方向取負:抓著近端棋盤邊往右拖,近端就往右走(像用手撥轉盤),不是鏡頭繞著棋盤走。
       v29:水平角改上面的轉盤式(抓遠端也對),這裡只留俯仰。 */
    cameraRotation: rotation,
    cameraTilt: state.boardMode === "3d"
      ? state.dragState.startTilt - deltaY * 0.05
      : state.cameraTilt,
  });
}

function finishBoardDrag(event) {
  if (!state.dragState || state.dragState.pointerId !== event.pointerId) {
    return;
  }

  const moved = state.dragState.moved;

  try {
    boardSceneElement.releasePointerCapture?.(event.pointerId);
  } catch (error) {
    console.error("Failed to release pointer capture", error);
  }

  state.dragState = null;
  applyBoardView();   // dragState 已清 ⇒ 這一次會排 fitBoard(拖曳中都沒量)

  if (moved) {
    saveAuto();
    renderStatus();
    window.setTimeout(() => {
      state.suppressSquareClick = false;
    }, 0);
    return;
  }

  if (event.type === "pointercancel") {
    state.suppressSquareClick = false;
    return;
  }

  const squareElement = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-square]");

  if (squareElement) {
    handleSquareClick(squareElement.dataset.square);
  }
}

function registerEvents() {
  boardElement.addEventListener("click", (event) => {
    if (event.detail !== 0) {
      return;
    }

    const target = event.target.closest("[data-square]");

    if (!target) {
      return;
    }

    handleSquareClick(target.dataset.square);
  });

  historyListElement.addEventListener("click", (event) => {
    const button = event.target.closest("[data-ply]");

    if (!button) {
      return;
    }

    goToPly(Number(button.dataset.ply));
  });

  saveSlotsElement.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");

    if (!button) {
      return;
    }

    const slotId = Number(button.dataset.slot);
    const action = button.dataset.action;

    if (action === "save") {
      saveSlot(slotId);
      return;
    }

    if (action === "load") {
      loadSlotIntoGame(slotId);
      return;
    }

    if (action === "delete") {
      deleteSlot(slotId);
    }
  });

  installButtonElement.addEventListener("click", handleInstallClick);
  newGameButtonElement.addEventListener("click", () => startNewGame());
  /* 🎲 執子四顆:只改選擇、按「重新開局」才生效(不砍掉進行中的棋)。
     ⚠ 試過「還沒下就直接開局」:一樣按 🎲,有時馬上跳浮層、有時不跳(看上一局有沒有人走過),反而難懂 ⇒ 一律等你按。 */
  const sideOpts = document.querySelectorAll("#sideRow .side-opt");
  const paintSide = () => sideOpts.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.side === state.sidePick)));
  sideOpts.forEach((b) => b.addEventListener("click", () => {
    state.sidePick = b.dataset.side;
    paintSide();
    setMessage("執子改好了,按「重新開局」就照這個開始。");
    render();
  }));
  paintSide();
  /* ★ 包一層:直接掛 startDailyGame 會把 click event 當成 n 參數傳進去
     (Number.isInteger(event) 是 false 所以剛好沒壞——但那是巧合,不留這種接線)。 */
  document.querySelector("#dailyButton")?.addEventListener("click", () => startDailyGame());
  undoButtonElement.addEventListener("click", undoRound);
  document.querySelector("#retryAiButton")?.addEventListener("click", retryAi);
  hintButtonElement.addEventListener("click", showHint);

  // 🏷️ 棋名牌開關(v21):預設開(看不懂棋子長相是新手最大的卡點),關掉記在 localStorage。
  //    狀態寫在鈕的文字上(開/關),不靠 title —— 手機沒有 hover。
  const PIECE_NAMES_KEY = "3d-chess-co.pieceNames";
  const pieceNamesButtonElement = document.querySelector("#pieceNamesButton");
  if (pieceNamesButtonElement) {
    try { namesOn = localStorage.getItem(PIECE_NAMES_KEY) !== "0"; } catch { /* 私密模式照玩 */ }
    const paintNames = () => {
      boardElement.classList.toggle("hide-names", !namesOn);
      chess3d?.setNames(namesOn);   // 🧊 3D 名牌(Sprite)同一個開關
      pieceNamesButtonElement.textContent = namesOn ? "🏷️ 棋名:開" : "🏷️ 棋名:關";
      pieceNamesButtonElement.setAttribute("aria-pressed", namesOn ? "true" : "false");
    };
    pieceNamesButtonElement.addEventListener("click", () => {
      namesOn = !namesOn;
      try { localStorage.setItem(PIECE_NAMES_KEY, namesOn ? "1" : "0"); } catch { /* 私密模式照玩 */ }
      paintNames();
    });
    paintNames();
  }

  // ▼ 收起選單 / ▲ 展開選單(v26):下棋中把旁邊那一欄控制面板(手機是下面那一長串)收起來,棋盤拿到整個寬度。
  //    切的是 body.menu-folded(藏什麼、棋盤放多大都在 styles.css);狀態記 localStorage。
  //    index.html <body> 開頭的小 script 會在第一幀先套上 class(不閃),這裡負責接鈕、同步鈕面文字與 aria-expanded。
  //    棋盤是純 CSS 尺寸,不用重算;resize 是補給有人聽的(艦隊慣例,和 mfs 放大鈕同一招)。
  const MENU_FOLD_KEY = "3d-chess-co.menuFolded";
  const menuFoldButtonElement = document.querySelector("#menuFoldButton");
  if (menuFoldButtonElement) {
    let folded = false;
    try { folded = localStorage.getItem(MENU_FOLD_KEY) === "1"; } catch { /* 私密模式照玩 */ }
    const paintFold = () => {
      document.body.classList.toggle("menu-folded", folded);
      menuFoldButtonElement.textContent = folded ? "▲ 展開選單" : "▼ 收起選單";
      menuFoldButtonElement.setAttribute("aria-expanded", folded ? "false" : "true");
      requestAnimationFrame(() => {
        try { window.dispatchEvent(new Event("resize")); } catch { /* 沒人聽也無妨 */ }
      });
    };
    menuFoldButtonElement.addEventListener("click", () => {
      folded = !folded;
      try { localStorage.setItem(MENU_FOLD_KEY, folded ? "1" : "0"); } catch { /* 私密模式照玩 */ }
      paintFold();
    });
    paintFold();
  }
  /* ⛶ fit-play 接線(v27):沉浸 class 是 index.html 的 mfs 段切的 ⇒ 用 MutationObserver 跟;手機橫向用 media query 跟;
     視窗大小變了棋盤要重量。「☰ 選單」切 body.panels-open。 */
  if (fitPlayMedia) {
    if (fitPlayMedia.addEventListener) fitPlayMedia.addEventListener("change", syncFitPlay);
    else if (fitPlayMedia.addListener) fitPlayMedia.addListener(syncFitPlay);
  }
  window.addEventListener("resize", () => requestAnimationFrame(syncFitPlay));
  new MutationObserver(() => {
    const on = document.body.classList.contains("immersive") || Boolean(fitPlayMedia && fitPlayMedia.matches);
    if (on !== document.body.classList.contains("fit-play")) syncFitPlay(); else fitBoard();
  }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  const toolsToggleButtonElement = document.querySelector("#toolsToggleButton");
  if (toolsToggleButtonElement) {
    toolsToggleButtonElement.addEventListener("click", () => {
      document.body.classList.toggle("tools-folded");
      syncFitPlay();
    });
  }
  const playMenuButtonElement = document.querySelector("#playMenuButton");
  if (playMenuButtonElement) {
    playMenuButtonElement.addEventListener("click", () => {
      document.body.classList.toggle("panels-open");
      syncFitPlay();
      window.scrollTo(0, 0);
    });
  }
  syncFitPlay();
  prevMoveButtonElement.addEventListener("click", () => goToPly(getDisplayPly() - 1));
  nextMoveButtonElement.addEventListener("click", () => goToPly(getDisplayPly() + 1));
  latestMoveButtonElement.addEventListener("click", () => goToPly(getHistory().length));
  continueFromHereButtonElement.addEventListener("click", continueFromViewedPosition);
  jumpStartButtonElement.addEventListener("click", () => goToPly(0));

  difficultySelectElement.addEventListener("change", () => {
    state.difficulty = difficultySelectElement.value;
    cancelAiThink();
    saveAuto();
    render();
    maybeRunAiMove();
  });

  displayModeSelectElement.addEventListener("change", () => {
    updateBoardView({
      boardMode: displayModeSelectElement.value,
      persist: true,
    });
    lastSyncedFen = "";   // 換畫面:直接定位,不補播動畫
    render();
    syncPetHost();         // 🐾 3D 場景那隻 ↔ 小窗那隻換手
  });

  /* 🎥 0920 六站視角工具列統一(view-kit.js 複製自 board3d-kit/assets,不要改複本):
     預設三段(斜俯視 58° / 正俯視 88° / 對局視角 34°)+ 水平旋轉 0–359° + 俯視角度 20–88° + 🔃 換邊 + 🎯 重置視角。
     本站相機是 CSS rotateX/rotateZ:kit 的 pitch(90° = 正上方)= 90 − tilt(rotateX);yaw 直接等於 cameraRotation。
     存檔:kit 的滑桿只有連續 input(舊滑桿放手才 change)⇒ 每次 set 後 400ms 去抖存一次自動存檔。 */
  if (viewKitMountElement) {
    let persistTimer = 0;
    const schedulePersist = () => { clearTimeout(persistTimer); persistTimer = setTimeout(() => saveAuto(), 400); };
    viewKit = mountViewKit(viewKitMountElement, {
      get: () => ({
        yaw: normalizeRotation(state.cameraRotation),
        pitch: effectivePitch(),   // v34:滑桿顯示實際相機角度(直向有下限)
      }),
      set: ({ yaw, pitch }) => {
        updateBoardView({ cameraRotation: yaw, cameraTilt: pitchToTilt(pitch) });
        renderStatus();
        schedulePersist();
      },
      reset: () => resetBoardView(),
      onChange: (cb) => { viewChangeListeners.add(cb); return () => viewChangeListeners.delete(cb); },
    });
    syncViewControls();   // 2D 模式時先把俯視相關控件灰掉
  }

  boardSceneElement.addEventListener("pointerdown", handleBoardPointerDown);
  boardSceneElement.addEventListener("pointermove", handleBoardPointerMove);
  boardSceneElement.addEventListener("pointerup", finishBoardDrag);
  boardSceneElement.addEventListener("pointercancel", finishBoardDrag);

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    render();
  });

  window.addEventListener("appinstalled", () => {
    state.deferredInstallPrompt = null;
    render();
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    return;
  }

  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.error("Failed to register service worker", error);
    });
  });
}

function boot() {
  loadAuto();
  state.sidePick = state.humanColor;   // 🎲 讀回來的那局執哪色,設定欄就亮哪顆
  registerEvents();
  registerServiceWorker();
  renderSaveSlots();
  render();
  maybeRunAiMove();
  /* 🔗 ?daily 深連結(0906,信友火花「今日挑戰」卡直達):等於代按「📅 每日殘局」。
     放在 boot 最後:startDailyGame 自己會 cancelAiThink(),上面 maybeRunAiMove 若替自動存檔的舊局排了 AI 思考也會被取消。 */
  if (/[?&]daily(?:=|&|$)/.test(location.search)) startDailyGame();
}

boot();

// 測試掛勾(驗收腳本用;艦隊慣例)——真人操作不經過它
window.__chess = {
  state, topFace: (el) => import("./js/dice-toss.js").then((m) => m.topFace(el)), startDailyGame, whiteMoveCount, handleSquareClick, startNewGame,
  get pet() { return pet; }, get scene() { return chess3d; }, ai, use3d, retryAi,
  get glFailed() { return glFailed; },
};
initGL().then(() => initPet());   // 🧊 先開 3D 場景,🐾 再決定動物坐哪一種宿主(dynamic import;three CDN 沒到就 2D + 沒動物)   // 🐾 最後才載(dynamic import;three CDN 沒到就沒動物)
