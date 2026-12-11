const fs = require('node:fs');
const path = require('node:path');

/** Copies only the two published weights' Unicode slices and license from the locked dependency.
 * Writes fonts.css beside fonts/; URLs are relative so deployments under a subpath work.
 */
function buildSiteFonts(siteDirectory) {
  const source = path.dirname(require.resolve('@fontsource/noto-sans-tc/package.json'));
  const destination = path.join(siteDirectory, 'fonts');
  fs.mkdirSync(destination, { recursive: true });
  const files = new Set();
  const css = [400, 700].map(weight => {
    const sheet = fs.readFileSync(path.join(source, `${weight}.css`), 'utf8');
    return sheet.replace(/src:\s*url\(([^)]+\.woff2)\)[^;]*;/g, (_, relativePath) => {
      const name = path.basename(relativePath);
      fs.copyFileSync(path.join(source, relativePath), path.join(destination, name));
      files.add(name);
      return `src: url(./fonts/${name}) format('woff2');`;
    });
  }).join('\n');
  fs.writeFileSync(path.join(siteDirectory, 'fonts.css'), css);
  fs.copyFileSync(path.join(source, 'LICENSE'), path.join(destination, 'LICENSE'));
  return { files: files.size, bytes: [...files].reduce((sum, name) => sum + fs.statSync(path.join(destination, name)).size, 0) };
}
module.exports = { buildSiteFonts };
