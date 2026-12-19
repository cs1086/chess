# 棋聚測試

本機驗證使用 Node.js 26、Chrome、Java 17 與 Firebase Realtime Database Emulator 4.11.2。

## 不需連線的檢查

```sh
npm ci
npm test
npm run lint
npm run build
```

`npm test` 會用 esbuild 打包 `tests/*.test.ts`，再執行棋類、牌桌、房間與連線狀態的測試。產物放在 `tests/.build/`。

## 多人連線與瀏覽器測試

請用專供測試的本機資料庫模擬器。測試會建立多人房間、玩家和戰績，關閉模擬器後可丟棄。第一個終端機執行以下指令，已有模擬器 JAR 時可跳過下載。

```sh
curl --fail --location https://storage.googleapis.com/firebase-preview-drop/emulator/firebase-database-emulator-v4.11.2.jar -o /tmp/chess-db-emulator-4.11.2.jar
java -jar /tmp/chess-db-emulator-4.11.2.jar --host 127.0.0.1 --port 19037
```

第二個終端機啟動指向模擬器的開發站。

```sh
VITE_DB_EMULATOR_PORT=19037 npm run dev -- --host 127.0.0.1 --port 5390 --strictPort
```

第三個終端機執行以下測試。

```sh
npm run test:presence
npm run test:ui
```

- `test:presence` 用獨立 Firebase 用戶端測試同一 ID 換裝置、主動斷線、重連、多人同時入座和觀戰退出，使用 `demo-chess-presence`。
- `test:ui` 用已安裝的 Chrome 開啟多個獨立瀏覽環境，測試十款遊戲和多人流程。登入前會檢查開發站是否啟用模擬器。使用 `demo-chess-ui`，桌機與手機截圖保存在 `tests/.build/screens/`。
- 可以用 `MULTI_ONLY=1 npm run test:ui` 單跑多人流程，或用 `SOLO_ONLY=1 npm run test:ui` 測十款遊戲的電腦補位、規則畫面及觀戰重連。

測試完畢後，在啟動服務的終端機按 Ctrl+C 結束。正式建置不會啟用模擬器。這些測試不涵蓋正式 Firebase 規則、實機網路品質和所有遊戲變體。
