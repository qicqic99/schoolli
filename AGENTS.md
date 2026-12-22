# 學區里 SchoolLi 開發說明

- 工作目標是讓民眾用門牌查到公告學區，並讓研究者檢查缺乏官方鄰界時可推估的範圍。先讀 README.md 掌握資料版本與已知缺口。
- 修改來源在 src/ 和 scripts/。沒有正式資料時，用 `npm run test:code` 與 `npm run build:demo`、`npm run test:demo` 驗證。
- 正式資料放在本機 `data/`，不進版本管理。`npm run check:tree` 會攔下誤加的資料、本機路徑與電子郵件。發行流程見 `docs/data-release.md`。
- 具備完整 `data/` 時，執行 `npm run build` 產生全國網站與斗六單檔 HTML，再用 `npm test` 驗證。
- 呈現時區分官方里界、門牌登記鄰別與推估鄰界。維持同址跨鄰、界外點、自由學區與道路條件的可見性。
- 斗六市文化里是回歸案例。各縣市統計與來源版本記在 docs/coverage-and-research.md；資料換版時核對產物內文、測試與 README 的數字。
- TGOS 線上圖磚尚待實機查驗。離線資料已測通，測試結果應分開記錄。

## Agent skills

### Issue tracker

工作票使用本機 Markdown。建立、讀取或更新工作票前，先讀 `docs/agents/issue-tracker.md`。

### Triage labels

使用五個預設分類標籤。分類或變更工作票狀態前，先讀 `docs/agents/triage-labels.md`。

### Domain docs

採 single-context。探索程式或記錄領域決策前，先讀 `docs/agents/domain.md`。
