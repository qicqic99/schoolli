const fs = require('node:fs');
const path = require('node:path');

function writeSiteNotices(sourceRoot, outputDirectory) {
  const files = [
    'DATA-SOURCES.md',
    'docs/data-sources/addresses.md',
    'docs/data-sources/district-announcements.md',
    'DATA-LICENSE.md',
    'THIRD-PARTY-NOTICES.md',
    'PRIVACY.md',
    'LICENSE',
  ];
  const sections = files.map(file => {
    const content = fs.readFileSync(path.join(sourceRoot, file), 'utf8').trimEnd();
    return `--- ${file} ---\n\n${content}`;
  });
  const introduction = [
    '學區里 SchoolLi 資料來源、授權與隱私',
    '以下為專案原始文件的彙整。相對路徑以各原始文件在原始碼中的位置為基準。',
  ].join('\n\n');
  fs.writeFileSync(path.join(outputDirectory, 'notices.txt'), [introduction, ...sections].join('\n\n') + '\n', 'utf8');
}

module.exports = { writeSiteNotices };
