# Issue tracker: Local Markdown

## 工作票配置

- 每個功能使用 `.scratch/<feature-slug>/`。
- 每張工作票獨立存於 `issues/<NN>-<slug>.md`，從 01 依相依順序編號。
- 功能規格入口為 `spec.md`；已有正式規格時，以連結引用原文件。
- 每票包含 What to build、Blocked by、Status 與可勾選的驗收條件。
- Status 使用 `triage-labels.md` 定義的分類標籤。
- State 使用 open、in-progress、done 表示執行進度，與分類標籤分開。
- Blocked by 列出前置工作票的編號及標題；無前置票時寫 None。
- 前置票全部完成驗收且 State 為 done，才能開始被阻擋的工作。
- 討論附加於票尾的 Comments；完成時記錄驗證結果，再改為 done。

## 技能操作對應

- 發布工作票：在功能目錄內建立一票一檔。
- 讀取工作票：讀取指定檔案及其阻擋票。
- 選取下一票：從未完成且無阻擋的工作票中，依編號選取。
- 執行前將 State 改為 in-progress，避免重複領取。
