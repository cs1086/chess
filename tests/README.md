# 棋聚測試

本機驗證使用 Node.js 24、Chrome、Java 17 與 Firebase Realtime Database Emulator 4.11.2。

## 不需連線到 Firebase 的檢查

從 repo 根目錄執行以下指令，Windows 使用 Git for Windows 的 Git Bash。請使用沒有本機環境設定檔的工作副本。

```sh
python3 -I .github/delivery.py check
```

這會掃描原始碼，依序執行以下步驟，再掃描成品。`npm run build` 包含 `tsc -b` 型別檢查。檢查時會產生假的 Firebase 網頁設定供建置使用，驗證掃描器能辨識這次建置的公開設定。

```sh
npm ci
npm run lint
npm test
npm run build
```

`npm test` 會用 esbuild 打包 `tests/*.test.ts`，再執行棋類、牌桌、撞球、狼人殺、貓哥（透視與提示）、房間與連線狀態的測試。產物放在 `tests/.build/`。狼人殺的測試會讓電腦打完 6～12 人各種設定的整局，並檢查女巫、守衛、獵人、白痴、警長、PK、自爆、勝負、逾時代打與 Firebase 讀回。

`npm test` 也會執行 `auth.test.ts`。測試用 esbuild 打包正式登入流程與瀏覽器版 Firebase SDK，再用 Node.js 的 `vm` 模擬共用登入資料的多個分頁。登入端點、選帳號視窗和資料庫連線都由測試提供，不連外。案例涵蓋恢復登入期間登出或換帳號、多頁同時核對、背景分頁漏接通知、彈窗開啟時切換登入版本、清空本機儲存後重新登入，以及登出時關閉連線的順序。

本機儲存已滿時，`auth.test.ts` 會讓另一頁停在核對中，確認登出騰出空間後能重試更新版本，核對成功、網路失敗或換帳號都不會恢復舊登入。另測儲存完全無法寫入、兩種網站儲存都被封鎖時的登出提示。`rooms.test.ts` 會檢查登入時的儲存錯誤提示、網站儲存被封鎖時的讀寫，以及分頁儲存已滿時接手標記的讀取、清除與寫入。

升級 Firebase 時，除了 `npm test`，也要用本機資料庫模擬器重跑 `npm run test:presence` 和 `npm run test:rooms`。資料庫能在撤掉身分前先斷線，依賴 Auth SDK 依訂閱順序通知權杖變更。模擬器測試會確認伺服器確實執行斷線登記。

`clients.ts` 的 `holdTransaction` 會在 `_repoInternal.server_.sendRequest` 暫停單一測試裝置的下一筆指定交易。升級後須確認 SDK 此時已將交易登記在 `outstandingPuts_` 並標為已送出。重連途中再次斷線的案例會檢查 SDK 以 `disconnect` 取消這筆交易一次並移出佇列，再確認下次連線和登出都生效。

## 多人連線與瀏覽器測試

請用專供測試的本機資料庫模擬器。測試會建立多人房間、玩家和戰績，關閉模擬器後可丟棄。第一個終端機執行以下指令，已有模擬器 JAR 時可跳過下載。

```sh
curl --fail --location https://storage.googleapis.com/firebase-preview-drop/emulator/firebase-database-emulator-v4.11.2.jar -o /tmp/chess-db-emulator-4.11.2.jar
java -Xmx512m -jar /tmp/chess-db-emulator-4.11.2.jar --host 127.0.0.1 --port 19037
```

### 資料庫權限規則

啟動上方的模擬器後，在 repo 根目錄另開終端機執行以下指令。已安裝相依套件時可省略 `npm ci`，不需啟動網站或登入服務。

```sh
npm ci
npm run test:rules
```

測試固定使用 `127.0.0.1` 和 `demo-chess-rules`，預設埠為 `19037`。改埠時，模擬器的 `--port` 和測試的 `CHESS_EMULATOR_PORT` 要相同。若已設定 `FIREBASE_DATABASE_EMULATOR_HOST`，它必須與這個本機位址及埠完全相符。

測試會載入根目錄的 `database.rules.json`，用模擬器管理權限在每個案例前重建該測試專案的全部資料。請勿與其他測試共用這個專案或同時跑兩份。多個 Firebase 用戶端以 `mockUserToken` 模擬不同登入方式和玩家，測試取名、斷線、房間、十二款遊戲的交易、語音訊號、計分與管理權限。這些案例檢查資料庫讀寫，未涵蓋 Google 登入畫面或實際語音傳輸。

修改 `scripts/database-rules.ts` 後，先執行 `npm run rules` 產生規則檔並記下版本。`npm test` 不需模擬器，會檢查規則結構、檔案是否與腳本輸出一致，以及計分棋種是否與網站相符。維護與發布步驟見[資料庫權限](../docs/database.md)。若只測規則，完成後可在模擬器終端機按 Ctrl+C。

### 帳號與房間流程

在模擬器啟動後執行下列指令。兩支測試分別使用 `demo-chess-presence` 和 `demo-chess-rooms`，埠設定與規則測試相同。每支都會用模擬器管理權限載入 `database.rules.json`、重建自己的測試資料。不需要 Authentication 模擬器。

```sh
npm run test:presence
npm run test:rooms
```

- `test:presence` 使用 Firebase Auth SDK，先載入 `mockIdentity.ts` 模擬登入端點，只連本機資料庫模擬器。測取名、重名、換裝置接手、斷線重連、上線和補登失敗重試、本頁與跨分頁登出和直接換帳號。管理員測兩台裝置依不同順序離線與重連、三台裝置同時有兩台補登，以及最後一台離線。另用本機臨時埠將伺服器回應延遲四秒，檢查上線或補登尚未確認就登出仍會離線。
- `test:rooms` 用 `mockUserToken` 建立各玩家的測試身分，測密碼、搶位、準備、設定、請出、交棒、逾時整理、監聽取消、開局衝突、換局、六種棋的計分與補記、管理員操作。入座時分別核對滿座和已開局的提示。整理時測試寫入排隊期間重連、管理員補登後保住房主和座位、交棒前後同時整理、整批拒絕後重新整理，以及逾時和手動請出的提示。關房案例包含訂閱大廳時有人剛入座、管理員依舊名單整理，以及房主和多位觀戰者同時離開。

### 多人流程與畫面

在另一個終端機啟動指向模擬器的開發站。

```sh
VITE_DB_EMULATOR_PORT=19037 npm run dev -- --host 127.0.0.1 --port 5390 --strictPort
```

第三個終端機依序執行以下測試。五支都會載入 `database.rules.json` 並重建本機 `demo-chess-ui`，請勿同時執行。開發站和測試的模擬器埠必須一致。

開發模式設定 `VITE_DB_EMULATOR_PORT` 後，按「使用 Google 登入」會建立一個只供模擬器使用的 uid，第一次登入要取玩家 ID。重新整理沿用同一個 uid。登出會移除 uid 並斷線，直接回到登入頁。再按登入時會產生新的 uid 並重新載入。測試第二台裝置時只複製該 uid 到隔離的瀏覽器環境。測試保留名稱時會在模擬器設定對應的測試 uid。

```sh
npm run test:ui
npm run test:pool
npm run test:werewolf
npm run test:cheat
npm run test:connection
```

- `test:ui` 用已安裝的 Chrome 開啟多個獨立瀏覽環境，測試登入、取名、內建瀏覽器提示、跨分頁登出後保留座位、斷線裝置登出後另一台仍在房內、背景分頁首次可見才接手、十款遊戲和多人流程。換裝置時確認舊分頁手動重新整理後仍顯示接手提示，登出再登入能回到原房間或大廳。另測分頁儲存已滿時舊頁會停在提示畫面，按「在這裡繼續」後才接手。每款在開局後由瀏覽器呼叫遊戲控制器走一步，核對模擬器中的牌局變化。登入前會檢查開發站是否啟用模擬器。使用 `demo-chess-ui`，桌機與手機截圖保存在 `tests/.build/screens/`。
- `test:pool` 使用同一個模擬器，測試雙人對戰、觀戰權限、自由球、重新載入、斷線續局、三方球位同步、再戰、單機電腦與同機雙人。線上電腦桌另測網站儲存被封鎖時仍能瞄準、出桿並收到電腦回擊。直接開啟 [單機球桌](http://127.0.0.1:5390/chess/?practice=pool) 也可以免登入試打。
- `test:werewolf` 測試狼人殺電腦補到 12 人開局、預設不計時和不開放觀戰、規則、手機重新載入、觀戰的上帝視角。網站儲存被封鎖時仍能關閉身分牌、切換語音，重新載入後會再顯示身分牌並預設開啟語音。角色圖只在知道身分時翻開（自己、狼隊友，觀戰者和結果畫面看得到全部，按「隱藏身分」連自己的座位也蓋牌）。再由兩位真人和電腦在 6 人局打完整局（夜晚行動、上警、發言、投票、遺言），檢查發言互相看得到、結果畫面、再來一局和中途離開由電腦接手。最後用 Chrome 的假麥克風測試語音，兩位玩家和一位觀戰者互相連線，關掉再開、重新載入都會重新連上。輪到發言的人按住說話時，另外兩人確實收到聲音並看到「說話中」，沒輪到的人沒有按鈕、聲音也不會播放。全部約 4～7 分鐘，截圖以 `ww-` 開頭。`VOICE_ONLY=1 npm run test:werewolf` 只跑語音。
- `test:cheat` 測貓哥：用 `人馬王` 登入十二款遊戲，確認作弊預設關閉。點貓哥後，暗棋、陸軍棋（佈陣草稿）、大老二、牌七、梭哈（底牌與下一張）、台灣麻將（手牌與牌牆）、狼人殺（上帝視角，重新整理後仍開著）會出現透視；象棋、西洋棋、五子棋、圍棋會出現電腦建議的一步，撞球會出現建議出桿和「貓哥瞄準」。再點一次全部消失。也確認一般玩家點貓哥只會喵一聲，並在 360px 手機寬度檢查標題列。約 3 分鐘，截圖以 `cat-` 開頭；可以用 `CAT_ONLY=梭哈,圍棋 npm run test:cheat` 只跑指定遊戲。這個測試固定使用 `人馬王` 這個 ID，所以只能對本機模擬器執行。
- 可以用 `MULTI_ONLY=1 npm run test:ui` 單跑多人流程，或用 `SOLO_ONLY=1 npm run test:ui` 測登入及十款遊戲的電腦補位、規則畫面與觀戰重連。登入流程也會暫時將模擬器的測試帳號改為房外身分，確認五次離房寫入都遭拒時仍留在原房並顯示提示，恢復身分後能再次按下離開。

測試完畢後，在啟動服務的終端機按 Ctrl+C 結束。正式建置不會啟用模擬器。這些測試不涵蓋真正的 Google 彈窗、實機網路品質和所有遊戲變體。


## 連線錯誤畫面

`npm run test:connection` 使用相同的本機開發站。先在測試專案暫停讀寫，確認帳號頁會自動重試並恢復，再攔截資料庫連線和 `v2/version/probe` 探測，模擬資料庫停用、一般 423 回應和恢復時的 401 `Permission denied`，並確認能從暫停頁進入同機雙人。結束時恢復測試規則。
