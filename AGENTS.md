# 棋聚發布流程

每次完成使用者要求的網站或遊戲修改後，預設自動更新 GitHub Pages，無需另行確認。若使用者另有指示，依當次指示操作。

1. 執行 `npm run lint`、`npm test`、`npm run build`，並依修改內容參照 `tests/README.md` 驗證相關功能。
2. 檢查差異，只提交本次修改。測試通過後推送到 `origin/main`，由 `.github/workflows/deploy.yml` 自動發布。保留其他人的變更，不要強制推送。
3. 確認 GitHub Actions 和 Pages 部署成功，再驗證 [正式網站](https://cs1086.github.io/chess/) 已載入本次版本。回報網址和驗證結果，若發布受阻則說明原因。
