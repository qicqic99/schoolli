const fs = require('node:fs');

// 程式庫不附正式資料。沒有 data/ 時略過這些案例，其餘測試照常執行。
// data/ 存在但不完整時仍會執行並失敗，避免把缺檔當成通過。
module.exports = fs.existsSync('data') ? {} : { skip: '需要正式資料，見 docs/data-release.md' };
