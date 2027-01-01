# 棋聚發布流程

## GitHub 交付

交付方式：自動交付

- 負責 bot ID：bot:c11e1c7b-b46e-4980-aa77-9d69c45e338c
- 獨立審查 bot ID：bot:547e6042-3475-4d91-8788-4f10efb91748

ID 填 `orca bot list` 的 `bot:<UUID>` 位址，不填名稱。指令從 repo 根目錄執行。

<!-- delivery -->
```json
{
  "check": "python3 -I .github/project.py check",
  "build": "python3 -I .github/project.py build",
  "output": "dist",
  "repository": "cs1086/chess",
  "branch": "gh-pages",
  "url": "https://cs1086.github.io/chess/",
  "smoke": "<title>棋聚 · 線上棋牌館</title>",
  "special": [
    "database.rules.json",
    "scripts/database-rules.ts",
    "src/firebase/accounts.ts",
    "src/firebase/authConnection.ts",
    "src/firebase/board.ts",
    "src/firebase/gameSync.ts",
    "src/firebase/voice.ts",
    "src/firebase/roomActions.ts",
    "src/firebase/setMatchStatus.ts",
    "src/firebase/subscriptions.ts",
    "src/types/index.ts",
    "src/firebase/config.ts",
    "src/firebase/presenceSession.ts",
    "src/firebase/roomLifecycle.ts",
    "src/firebase/roomPresence.ts",
    "src/hooks/useFirebase.ts",
    "src/hooks/usePlayerPresence.ts",
    "src/hooks/useRoomJanitor.ts",
    "src/games/common/stats.ts",
    "src/games/common/useBoardController.ts",
    "src/games/pool/PoolGame.tsx",
    "src/App.tsx"
  ]
}
```

依 `github-delivery` 執行。檢查差異，只提交本次修改，保留其他人的變更，不強制推送。所有變更經同庫 PR，`ci` 和 `independent-review` 都通過才可合併到 `main`。由 GitHub Actions 的 Release 發布到 `gh-pages`。

- 完整操作驗收與測試環境依 [tests/README.md](tests/README.md)。使用 Node.js 24 執行 `python3 -I .github/delivery.py check`，包含安裝、`npm run lint`、`npm test`、`npm run build`（含型別檢查）與敏感資料掃描。依修改範圍補測相關功能，多人測試只用本機模擬器。
- 發布後確認 Actions 和 Pages 成功，核對[正式站](https://cs1086.github.io/chess/)的 `version.json`、首頁全文、主要功能與瀏覽器錯誤，回報網址、版本和結果。受阻時說明原因與線上狀態。
- 特殊路徑由負責 bot 放行並留紀錄。每次須核對完整差異與完整 SHA，確認相容性及回復方法。版本前進須重新核對。
- `special` 清單中的變更若不影響玩家資料，由負責 bot 自行放行。若改變玩家資料結構、寫入、刪除或所連資料庫，或無法判斷影響，須先取得擁有者對該版本的同意。`AGENTS.md` 和 `.github/` 的異動一律須先取得擁有者對該版本的同意。
- 開站失敗按交付流程退回前版成品並重驗。資料異動須另獲授權，退回網站不會還原資料。
- 公開庫使用標準 runner 免費，Actions 額度提醒與本機備案門檻均不啟用。CI 與 Release 啟停執行者、本機 `ci` 狀態回填者也不啟用。
- 棋聚和其他遊戲同在 `cs1086.github.io`，共用瀏覽器儲存空間。體育大廳連到棋聚，正式網址不得更改。協調窗口為鼠祕書 `bot:de143072-5b48-40e7-9594-bb982ff41e90`，巡檢員建立後改由巡檢員負責。
- 試行期為前 10 個 PR，派工與試行期沒有其他差異。
