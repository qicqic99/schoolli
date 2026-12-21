const fs = require('node:fs');
const path = require('node:path');
const { buildSiteFonts } = require('./site-fonts.cjs');

function writeSiteShell(root, stage, { offline = false } = {}) {
  fs.cpSync(path.join(root, 'src/site'), path.join(stage, 'site'), {
    recursive: true,
    filter: file => !offline || path.basename(file) !== 'tgos-frame.js',
  });
  const fonts = buildSiteFonts(path.join(stage, 'site'));
  if (!offline) {
    // Share the TGOS API loader and frame markup with the frozen offline file.
    // The HTTP site loads its own viewport synchronization code.
    const frameTemplate = fs.readFileSync(path.join(root, 'src/tgos-frame.html'), 'utf8');
    const inlineScript = /<script>[\s\S]*?<\/script>/g;
    if (frameTemplate.match(inlineScript)?.length !== 1) throw new Error('Expected one inline TGOS frame controller');
    fs.writeFileSync(path.join(stage, 'site/tgos-frame.html'),
      frameTemplate.replace(inlineScript, '<script src="./tgos-frame.js"></script>'));
  }
  fs.renameSync(path.join(stage, 'site/index.html'), path.join(stage, 'index.html'));
  return fonts;
}
module.exports = { writeSiteShell };
