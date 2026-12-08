# 3D 西洋棋 CO(repo `3d-chess-co`)

單機對 AI 的 3D 西洋棋 PWA。純靜態、零建置、可安裝、可離線;規則引擎用 `vendor/chess.js`。

## 線上網址(正版)

**https://3dchesscodex.pages.dev** —— Cloudflare Pages 專案 `3dchesscodex`。

- 德義作品集卡片:`3dchesscodex`「3D 西洋棋 CO」(棋類)。`sites.json` 棋類已登。
- 舊址 `3dchesscodex.netlify.app` 是 Netlify 時代的完整站副本,**2026-09-03 已停自動建置**(此前 push 會觸發重建燒點數);
  要不要改成 301 殼歸「減站清單」D 組,等使用者拍板。
- ⚠ **名字陷阱**:同家族另兩個西洋棋 repo 各自一張卡,別互相對賬——
  `3D-Chess` → `3dchess-an.pages.dev`(3D 幻影西洋棋);`3d-chess.pages.dev` 是德義另一個作品「3D 西洋棋(線上多人)」,
  源碼在另一顆硬碟、不在這台機的 Cloudflare 帳號(0903 使用者確認)。本 repo 的對賬/部署一律認 `3dchesscodex`。

## 功能

- 🧊 **真 3D**(v34 / sw v34;2026-09-29 做完、2026-12-09 接上主線上線;原自稱 v33,跟 10/13 按讚留言那版撞號所以改號;HFP 機・0929-西洋棋CO真3D-家裡 場;規格 `Documents/Codex/2026-09-28/0917-3d-11-3d-3d-3d/work/co-spec-draft.md`(Codex 產);skill `board3d-kit` 第四跑):
  「3D 立體」從 CSS `rotateX` 斜視的 DOM 換成**真的 WebGL 場景**:桌板 + 64 格 + 32 顆有體積的棋子 + 動物,同一個 renderer / scene / camera。
  「2D 平面」= 原本的 DOM 棋盤(平放,不再有 CSS 斜視那條路),也是 WebGL 失敗的退路。兩種畫面讀同一個 `state.game`,沒有第二份棋局。
  ① 底座 `js/board3d.js` **逐字取自 gomoku3d**(含動物讓位 `fitExtra`、`floorY`);three 維持 **r128**(CDN 全域),import map 改指 `js/three-site.js`
    (先過共用 shim 補 CapsuleGeometry,再把整個全域 THREE 轉成具名匯出;shim 本身不改)。renderer 開 `physicallyCorrectLights`,燈光數值才跟 three 0.177 的 gomoku3d 一樣亮;本站桌燈再調暗 35%(白子過曝)。
  ② 棋子 `js/pieces3d.js`:LatheGeometry 車床本體 + 零件(兵球頭 / 城堡 6 齒城垛 / 騎士擠出馬頭 / 主教斜槽 / 皇后 8 珠冠 / 國王十字),高度**從幾何量**(兵 0.61 < 城堡 0.69 < 騎士 0.78 < 主教 0.85 < 皇后 0.96 < 國王 1.07 格);
    騎士馬頭朝棋盤中央(a~d 朝右、e~h 朝左,跟 2D 版同一條)—— 朝對方的話玩家只看得到馬後腦。名牌是 Sprite(永遠正面、不進 raycast),🏷️ 鈕同一個開關。
  ③ `js/chess3d.js`:`sync()` 每次逐格對帳 app 給的 `game.board()` —— 動畫只是過程,結束位置永遠是引擎的位置(王車易位 / 過路兵 / 升變在結構上畫不錯);
    剛好「上一次畫的局面 → 走了這一手」才播動畫(`move.before/after` FEN 比對),回看 / 悔棋 / 讀檔直接定位。命中只打棋盤平面,**8×8 以外一律 null**(點盤框不會吸成 a1)。
    指標:單一手指 + pointer capture,超過 8px = 轉盤(跟 2D 同一套手感:轉盤角度差 / 0.12°·px⁻¹ / 俯仰 0.05°·px⁻¹),第二指 / pointercancel 不落子。
  ④ AI 與 💡 提示搬進 `ai-worker.js`(同一支 `ai.js`、同樣深度與隨機比率),`js/ai-client.js` 世代守門:悔棋 / 新局 / 讀檔 / 換題 / 續玩 / 改難度 ⇒ `ai.bump()`,
    在算的 Worker 直接收掉、晚到的回覆丟;請求從 `initialFen`(每日 = 題目 FEN)**完整重播棋譜**(三次重複才判得出);30 秒逾時 / 拋錯 ⇒「AI 暫時無法完成思考，棋局已保留。」+「重試 AI」。
    思考延遲照舊(至少 thinkTime 才落子)。主執行緒不再有任何同步搜尋。
  ⑤ 🐾 3D 模式動物坐進同一個場景(`js/opponent3d.js`,座位永遠在相機對面);2D 模式仍用原本的小窗(`js/opponent.js`)。切畫面時換手,同一局的「慶祝過了」一起交接。
  ⑥ WebGL 不支援 / context lost ⇒「這台裝置暫時無法顯示 3D，已切換為 2D 平面，棋局已保留。」、改畫 DOM 棋盤;偏好仍存 3d(不永久改寫);context 恢復 ⇒ 依權威棋局重建。
  ⑦ 順手修:`getDisplayedGame()` 回看歷史以前一律從標準開局重播 ⇒ 每日殘局回看畫錯局面;現在從 `initialFen()` 重播。
  ⚠ **已知取捨(如實寫)**:
  - 📱 **直向畫布俯角有下限**:34° + (1 − 長寬比) × 40°(最多 +22°;390×844 沉浸約 56°)——直向 34° 格子長寬比只剩 0.56(盤高 181px)。滑桿 / 說明文字顯示**實際**角度並註明「直向自動抬高」,存檔裡你選的角度不改,轉橫向就回來。
  - 🐾 **正俯視 88° 看不到動物的臉**(相機在正上方,只看得到頭頂 / 手);這個角度不為牠讓位(`PITCH_HIDE` 76°)。
  - 🐾 **又寬又矮的畫布(長寬比 > 1.6,手機橫向)動物縮成 0.8 倍**:原尺寸要相機退到 1.28 倍才放得下頭,盤高只剩 55%;縮了之後有 / 沒有動物盤高 257 / 258px。
  - check-fit ④ 舊門檻「盤高 ≥70% 螢幕」是 CSS 時代(動物在右上小窗)的量法;3D 下即使關掉動物,34° 透視也只到 69%。改用規格的判準:盤高 ≥55% + 開 / 關動物盤寬比 ≥0.75(實測 1.0)。
  - 只在無頭 Edge(SwiftShader)與三種模擬視口驗過,**沒有 iPhone / Android 實機驗收**。
  驗:npm test(daily 61 / ai 11 / worker 25 / board3d 9 / chess3d-geo 5)全過;browser-check 72/0、check-fit 43/0、check-fold 48/0、**check-3d 66/0**(對線上 v32 跑 ⇒ 0/1 必紅,反例成立)。
- 📅 **每日殘局**:每天一組 5 題 N 步殺,全世界同一組、由易到難,16 題題庫全部經過電腦數學證明(v11 單題 → v12 一組,2026-08-31)。
  ★ 這是棋類每日殘局的**正本之一**,`3D-Chess` 的每日殘局就是從這裡垂直搬運的。
- 💡 **AI 提示**:借同一支 `getBestMove` 從玩家這邊算一手(2026-09-01,棋類批次 2/5)。 **2026-09-07 v24 提示品質**(自 3D-Chess v9 搬來):使用者退件「提示叫我吃、吃完被吃回=等價交換」。病因 ①提示借「當前難度」的隨機候選桶(輕鬆=深度 1+52% 隨機);②同分偏好吃子;③depth 3 奇數層 horizon。修法:`ai.js` 葉子前一層吃子/升變用 SEE(swap-list、含 x-ray、直接算在 0x88 `_board` 上,O(1))扣掉「算到底後少賺的」;提示改走 `getHintMove()`:固定高手深度、零隨機、兩段式(先安靜手,吃子要多賺 `HINT_TRADE_MARGIN`=50 才建議);AI 對手仍走 `getBestMove`。測試 `test/ai.mjs`(手工陷阱局面 + 30 隨機中局用獨立裁判驗「不虧、不等價」+ 耗時 <3s)。
  ⚡ 2026-09-07 提速(自 3D-Chess 搬來):高手檔中局一手 121s → 0.67s(180x)、標準檔 2.8s → 0.13s(22x)。
  病根是每個節點重複產生合法著法幾十次:①`orderMoves` 在 sort 比較函式裡對每手 `move()+isCheckmate()+undo()`
  ②每個葉子 `isGameOver()/isCheckmate()/isDraw()/moves()` 各自重算 ③chess.js 1.x 的 `move()`/verbose `moves()` 每手都 new Move(重算 SAN + 兩次 FEN)。
  修法:排序分一次算完;終局用「沒棋可走」判;搜尋樹內走 vendored chess.js 的底層 `_moves/_makeMove/_undoMove`
  (釘死 1.4.0 隨站出貨,少了就自動退回公開 API 路徑);三次重複計數鏡射公開 API。根層視窗收到「最佳−容忍度−1」,候選桶不變。
  ★ 差分測試(舊 vs 新,easy/medium 各 18 局面 + hard 抽測):根層每一手分數逐一相同 —— 只是快,不是變弱。
  提示按下先畫「💡 想一下…」、下一個 tick 才算(app.js showHint);browser-check 等 `state.hint` 出現而不賭毫秒。
- 對 AI 三檔、棋譜回放、存讀檔、📱 安裝 APP(PWA)。
- ▼ **收起選單**(v26,2026-09-14,使用者拍板):棋盤上方一顆「▼ 收起選單 / ▲ 展開選單」鈕(`#menuFoldButton`,在 `.board-panel` 頂端的 `.fold-bar`,不在會被收掉的面板裡,桌機手機都按得到)。
  按下切 `body.menu-folded`:CSS 藏掉 `aside.control-column`(對戰設定/對局資訊/棋盤顯示/存檔區/步數回看)與標題文字 `.hero-copy`,`.layout` 變單欄、`.board` 上限 720→840px(桌機棋盤真的變大;手機本來就滿寬,好處是頁面短很多)。
  重新開局/每日殘局那排鈕與棋盤下方工具列(提示/悔棋/上一步…)都留著。狀態記 localStorage `3d-chess-co.menuFolded`(讀寫包 try/catch),
  `index.html` `<body>` 開頭一支小 script 第一幀先套 class 不閃;切換後補發一次 `resize`。`aria-expanded` 跟著切。驗收:`scripts/check-fold.mjs`。
- 🎲 **執子 + 擲骰 / 擲硬幣決定先後**(v32 / sw v32,2026-09-29,HFP 機・0929-骰2骰3-家裡 場;skill `dice-coin-toss`,大表骰3):
  ★ 大表原寫「已有選邊 = S」不成立 —— 本站玩家寫死執白 ⇒ 先做「可執黑、AI 執白先走」。對戰設定 `#sideRow` 四顆(⚪ 白 / ⚫ 黑 / 🎲 / 🪙),**只改選擇、按「重新開局」才生效**
  (試過「還沒下就直接開局」,同一顆鈕有時跳浮層有時不跳,反而難懂)。`state.humanColor`('w'|'b')取代所有寫死的 "w"/"b"(點擊、可選格、AI 接手、悔棋步數、名牌、狀態文字、動物等你 / 將死反應);
  `startNewGame` 改 async(`newGameGen` 丟掉擲骰期間的重複按)、執黑 ⇒ `cameraRotation` 180 + AI 先走;悔到開局 AI 再走;🎯 重置視角回 `baseRotation()`;每日殘局一律執白;
  存檔 / 自動存檔多 `humanColor`(舊檔沒有 ⇒ "w")。浮層臉用 `PET_LEVEL[難度]`(browser-check 刻意接在每日 🦉 之後擲,驗印的是 🐱)。`js/dice-toss.js` = skill 正本同一份。
  驗:npm test 全綠;browser-check **71/0**(🎲 段 +13,兩跑);執黑截圖目視。
- 🐾 **動物對手坐到你對面**(v31 / sw v31,2026-09-28,HFP 機・0928-3D動物對手-象棋家族-家裡 場;skill `animal-opponent-kit` 象棋家族六站同一場接,本站是「**CSS 斜視站的透明 WebGL 小窗**」範式):
  輕鬆 🐰 白兔 / 標準 🐱 橘貓 / 高手 🐻 棕熊;📅 每日殘局 🦉 貓頭鷹守黑方;本站永遠白方玩家 vs 黑方 AI,所以只有「會說話 / 不出聲 / 關」三段(對戰設定卡,localStorage `3d-chess-co-pet`)。
  ① 本站棋盤是 CSS `perspective + rotateX` 的 DOM、沒有 three 場景 ⇒ 牠住在 `<canvas id="petCanvas">`(WebGL alpha)裡,疊在棋盤遠端正上方;
    `js/opponent.js` 每次版面變(applyBoardView / resize / fitBoard 之後每 0.5s)量棋盤**投影框**(`getBoundingClientRect` 含棋子與棋名標籤聯集):
    上面有空位 ⇒ 正上方置中(高 = 空位 ÷ 0.78,可壓進投影框 22%,寬 = 高 × 1.1、≤ 棋盤寬 45%);沒有(手機橫向 fit-play)⇒ 右上;都 < 64px ⇒ 藏。
    小窗 z-index 在 `.board-scene` **底下** ⇒ 牠的下半身被桌子 / 棋子自然遮住 = 坐在桌子後面;`pointer-events:none` 永遠不擋點擊;拖曳棋盤中不量版面(v29 LAG 教訓)。
    直向手機棋盤寬度卡住、上面本來只剩幾十 px ⇒ `body.pet-on:not(.fit-play) .scene-wrap { padding-top:100px }`(一般長頁本來就會捲;fit-play 一屏不留)。
  ② three r128 從 CDN 載成全域(跟象棋家族同一支,`sw.js` 快取)+ import map `three → ./js/three-shim.js`(全域 → 具名匯出 + 補 CapsuleGeometry);
    `app.js` 用 **dynamic import()** 載 `js/opponent.js` / `js/voice.js`:CDN 沒載到(離線第一次開)或舊瀏覽器 ⇒ `pet = null`、棋照下、一行 warn。
  ③ 小窗相機:fov 35、從前上方 15° 看牠的胸口,二分距離讓「凳面 → 耳尖(+0.55)」在 NDC ±0.93 內;自己的 scene + 環境光 + 主光 + 補光;rAF 只在牠可見時跑、分頁背景暫停。
  ④ 反應跟 AI 流程同一個分岔:牠開算 `think()`(人聲每三手)/ 走完 place・吃子 reach・將你的軍 hop+「將軍!」/ 你吃牠的子・將牠的軍 gasp+「哇」(放在 maybeRunAiMove 之後,才不會被 think 蓋掉)/
    將死 win・被將死 lose・和局 shrug+「平手」(一局一次,用 `state.game` 身分去重,跟 psDone 同一招;開場讀到已結束的存檔不慶祝);等你太久閒聊 15s / 30s、一回合兩句。
  ⑤ 人聲照 baked-voice 三件套:`npm run voice`(= `gen-voice.mjs --phrases js/voicePhrases.js --out voice --sw sw.js`)⇒ `voice/` 36 支 mp3 + manifest,`sw.js` 的 voice:begin~end 段照目錄重生。
  ⑥ 驗:`browser-check` +30(檔案對賬 / 引擎與 skill 逐位元同一份 / 三段開關 / 小窗在棋盤本體上方不蓋格子 / e4・e8 elementFromPoint 不是小窗 / 頭在小窗裡 ×3 視口 / 臉沒被 HUD 蓋 /
    figs.log 有 think+place / 姿勢手動推時間 / off・mute / 人聲 runtime / 每日 🦉)⇒ **58/0**;check-fit 42/0、check-fold 48/0、npm test 全綠;四張截圖目視(桌機 / 收起選單 / 手機橫向 / 直向)。
  ⚠ 姿勢一律 `pet.figs.update(0.4)` 手動推時間(無頭 fps 低);`pet.probe()` 回小窗座標的頭頂 NDC + 頁面 px 的頭框與小窗框。
- 🎥 **視角工具列跟其他五款 3D 棋類長一樣**(v30,2026-09-20,使用者拍板「兩邊都做,六款 3D 棋類的視角工具列長一樣:預設三段 + 滑桿微調 + 換邊 + 重置」):
  `view-kit.js` **逐字複製自** skill `board3d-kit/assets/view-kit.js`(**不要改複本**,要改就改 skill 那份再抄回來),`app.js` init 段用 `mountViewKit(#viewKitMount, adapter)` 掛進「棋盤顯示」卡。
  內容:預設三段(斜俯視 58° / 正俯視 88° / 對局視角 34°)+ 水平旋轉 0–359° + 俯視角度 20–88° 兩條滑桿 + 🔃 換邊(轉 180°,兩人同機)+ 🎯 重置視角。
  ★ 本站相機是 CSS `rotateX`(tilt,0° = 正上方往下看),kit 的共用語彙是「俯視角度 pitch」(90° = 正上方)⇒ **pitch = 90 − tilt**(`tiltToPitch/pitchToTilt`);
  state/存檔仍存 tilt,範圍 20–76 改成 **2–70**(= 俯視 88°–20°),預設 58 → **56** 好讓開場/重置剛好是「對局視角」那顆亮。
  舊的「向左/向右轉 45°」鈕與 `#rotationRange/#tiltRange/#rotateResetButton` 拆掉(併進滑桿);2D 模式時俯視滑桿與三顆預設灰掉,換邊/水平旋轉照用。
  存檔:kit 滑桿只有連續 `input` ⇒ `set()` 後 400ms 去抖 `saveAuto()`。驗收:`scripts/browser-check.mjs` 末段(真點擊三顆預設/換邊/重置,等滑桿到位不賭毫秒)。

## 檔案

| 檔 | 用途 |
|---|---|
| `index.html` / `styles.css` | 殼層與版面(`#verTag` 版本簡歷在 index.html) |
| `app.js` | 唯一的棋局(`state.game`)、UI 接線、對局流程、2D DOM 棋盤;3D 只交快照給 chess3d |
| `js/chess3d.js` | 真 3D 棋盤:64 格磚 / 盤緣座標 / 高亮 / 棋子逐格對帳與動畫 / 指標手勢 / context lost / 驗收用 `summary()` `boardScreenBox()` `measuredPitch()` |
| `js/board3d.js` | 平面棋盤 3D 底座(桌 / 燈 / 相機取景 / 點到哪一格),**逐字取自 gomoku3d,不要在這裡改** |
| `js/pieces3d.js` | 六種立體棋子幾何 + 名牌 Sprite;高度表從幾何量 |
| `js/three-site.js` | import map 的 `three` 入口:過共用 shim 後把全域 r128 整包轉成具名匯出 |
| `js/opponent3d.js` | 3D 模式的動物(坐進同一個場景、相機讓位、probe) |
| `ai-worker.js` / `js/ai-client.js` | AI 與提示的背景執行緒 / 主執行緒端派工(世代守門、逾時、重試) |
| `view-kit.js` | 六站共用「視角工具列」(預設三段/兩條滑桿/換邊/重置),**逐字複製自 skill board3d-kit/assets,不要在這裡改** |
| `ai.js` | AI(`getBestMove` / `getHintMove`);v34 起只在 Worker 裡跑 |
| `puzzles.js` | 每日殘局題庫(16 題,含證明步數) |
| `vendor/chess.js` | 規則引擎(不要改成 CDN,離線要能玩) |
| `js/animals.js` `js/voice.js` `js/three-shim.js` | 🐾 動物引擎 / 🗣 人聲 runtime / 全域 THREE→ESM shim(與 skill animal-opponent-kit/assets **同一份,不要在這裡改**;browser-check 逐位元對賬) |
| `js/opponent.js` `js/voicePhrases.js` | 2D 模式的動物接線(透明小窗 / 量投影框放哪 / 小窗相機 / 反應 / 閒聊 / probe)與四隻的唸稿;`scripts/gen-voice.mjs` 烤 mp3 → `voice/`(npm run voice) |
| `sw.js` | Service Worker,`CACHE_NAME = "3d-chess-co-v34"`(改殼層檔必 +1;**名單/退路不可有 index.html,只認 `./`**;跨站請求(hfpc-feedback 等)一律不進快取,只有同源走 cache-first(1013);verTag 版本簡歷同步改,v13=AI 提示、v14=統計、v15=?daily、v16=手機不溢出、v17=棋子 SVG 重畫、v18=手機放大鈕、v19=3D 旋轉修正、v20=AI 提速、v21=棋名改主教/城堡/騎士、v22=棋名牌+拖曳方向/轉速、v23=題庫題名改城堡/騎士(兩站同步、v24=提示不建議等價交換(SEE+半兵門檻)、v25=版本簡歷可收合(別場 0907 批次)、v26=收起選單(棋盤上方 ▼/▲ 鈕,0914)、v27=fit-play、v28=SW index.html 地雷、v29=拖曳不 LAG、v30=view-kit、v31=🐾 動物對手(0928)、v32=🎲 執子 + 擲骰(0929)、v33=👍 按讚+兩種留言(like-comment-kit,1013)、v34=🧊 真 3D(0929 做、1209 接上主線)) |
| `manifest.webmanifest` / `assets/` | PWA 與圖示 |
| `test/daily.mjs` / `test/ai.mjs` | `npm test`:每日殘局資料檢查 + 提示品質/AI 可走 |
| `test/worker.mjs` / `test/board3d.test.mjs` / `test/chess3d-geo.mjs` | Worker 契約與世代守門(含反例)/ 底座取景(skill 原測試)/ 64 格映射、方位、取景含動物讓位、棋子有體積 |
| `scripts/check-3d.mjs` | 真 3D 真瀏覽器驗收(真指標點格、拖曳、特殊棋步畫面 = 引擎、2D↔3D、v31 存檔、Worker 作廢、context lost、無 WebGL、手機觸控、離線重載) |
| `scripts/browser-check.mjs` | 真瀏覽器冒煙檢查(playwright-core + 系統 Edge/Chrome) |
| `scripts/check-fold.mjs` | 「▼ 收起選單」真點擊驗收:桌機 1200×800 + 手機直向 390×844 各一輪(鈕看得見/面板 offsetParent 變 null/棋盤不變小/再按展開/reload 記得住/零 pageerror) |

## 跑起來 / 測試

```bash
npm install
npm run serve          # py -m http.server 4174;直接雙擊 index.html 會讓 SW 失效
npm test               # daily / ai / worker / board3d / chess3d-geo
# 三支(+ check-3d)一律顯式打 4174,別測錯站
CHECK_URL=http://localhost:4174 node scripts/browser-check.mjs
CHECK_URL=http://localhost:4174 node scripts/check-fit.mjs
CHECK_URL=http://localhost:4174 node scripts/check-3d.mjs    # SHOT_DIR=<資料夾> 另存 0°/90°/180° 側視截圖
node scripts/check-fold.mjs                                   # 收起選單驗收;預設打 localhost:4174(先 npm run serve)
CHECK_URL=https://3dchesscodex.pages.dev node scripts/check-fold.mjs   # 部署後對線上再跑一次
```

## 部署(手動,push 不會上線)

```bash
npx wrangler pages deploy . --project-name 3dchesscodex --branch main   # --branch main 必帶,否則進 Preview
# ⚠ 本 repo 部署要加 PII_OK=1:zero-pii-guard 會咬到 vendor/chess.js 授權標頭的作者 email(開源署名,不是個資)。
#   而且 commit/push 與 deploy 不可串同一條指令 —— 守門攔的是整條,串在一起 commit 也會一起被擋(2026-09-07 實測)。
#   PII_OK=1 npx wrangler pages deploy . --project-name 3dchesscodex --branch main --commit-dirty=true
curl -s "https://3dchesscodex.pages.dev/sw.js?b=$RANDOM" | grep CACHE_NAME   # 要是新版號
```

改了 `index.html` / CSS / manifest / assets 任何殼層檔,先把 `sw.js` 的 `CACHE_NAME` 版本 +1 再部署,
否則已安裝的 PWA 永遠看到舊版。

⚠ **SW 快取名單與離線退路不可以有 `index.html`(0914 全艦隊修,sw v28)**:Cloudflare Pages 把 `/index.html` 308 到 `/`,
名單裡有它 install 就存到 redirected 回應,裝成 App 打開就 ERR_FAILED(3D-Chess 幻影版實錘)。一律只認 `./`;install 逐一 add+catch 不用 addAll。
補丁來源:skill `static-pwa-ship/patches/patch-sw-index.mjs`;線上重演 `scripts/check-sw-nav-fleet.mjs <url>` 要 🟢。

## 帳本 / 待補

- 作品集已收、`sites.json` 已登。新功能上線後照 skill `portfolio-ledger-guard` 收尾。
- ✅ **統計打點已接(0905)**:`index.html` 三層(開啟 / `-done` / `-dwell`),站名 `3dchesscodex`;`-done` 在 `app.js` 的 `render()` 以 game 物件身分去重(同一局只發一次)。hfpc-play-stats 的 `NAMES` 已登顯示名。
- ✅ **拔掉「index.html 進 SW 快取名單」地雷(0914 全艦隊,sw v28 / verTag v28)**:`APP_SHELL` 拔 `./index.html`、退路 `caches.match("./")` 只給導覽請求、`addAll` → 逐一 `add().catch()`;線上 `check-sw-nav-fleet.mjs` 🟢(開 /index.html 兩次不 ERR_FAILED、快取無 redirected、離線回殼層)。見上面「部署」段的 ⚠。
- ✅ **收起選單已上線(0914,sw v26)**:見「功能」段。線上驗法:`CHECK_URL=https://3dchesscodex.pages.dev node scripts/check-fold.mjs`。
- ✅ **⛶ 放大真的放大 + 桌機 ⛶ + 手機橫向自動滿版(0914,sw v27)**:`body.fit-play`(app.js `syncFitPlay`/`fitBoard`,styles.css 檔尾)—— 沉浸或手機橫向時整頁一屏、棋盤用真投影框逐步縮放到剛好裝進棋盤區(`--fit-board-w`),工具列橫向改直排在右;`#mfsExit` 是看得見的出口(同一個 toggle);「☰ 選單」= `body.panels-open` 暫回一般版面。線上驗法:`CHECK_URL=https://3dchesscodex.pages.dev node scripts/check-fit.mjs`。
- ✅ **v29(0915,sw v29)三件**:🐢 拖曳不再 LAG——v27 在 `applyBoardView` 同步跑 `fitBoard`(300 個 rect × 5 輪),pointermove 每下都經過 ⇒ 沉浸/橫向 30 下 pointermove 2.6~3.0 秒(直向 2ms);現在 `state.dragState` 在就不量,放手 `scheduleFitBoard()` 去抖 200ms + 550ms 補量,且 `fitBoard` 加快取 key。🔄 轉盤式旋轉——`handleBoardPointerMove` 量手指繞棋盤中心的角度差(半徑 <48px 退回 deltaX 法),抓遠端也跟手。🧰 沉浸預設 `body.tools-folded`(進沉浸那一刻套、退出拿掉;`#toolsToggleButton` 右下角切),工具列藏、狀態縮成左下小藥丸。check-fit.mjs 加 ⑨(拖曳耗時 <300ms、近端/遠端轉向)。

---
GitHub:`summer09201017-cloud/3d-chess-co`。本 README 2026-09-03 補(此前文件沒寫網址,作品集對賬只能靠名字猜到本 repo)。
- ✅ **🐾 動物對手已上線(0928,sw v31 / verTag v31)**:見「功能」段第一條。象棋家族六站同一場接;本站是 CSS 站「透明 WebGL 小窗」接法的範式,通則回寫 skill `animal-opponent-kit`(主線負責)。
- ✅ **🎥 視角工具列統一(view-kit)已上線(0920,sw v30 / verTag v30)**:見「功能」段。六站同修(3D-Xiangqi / 3d-chinese-chess / 3D-Chess / xiangqi-arena / gomoku3d 各自接線),共用檔正本在 skill `board3d-kit/assets/view-kit.js`。
