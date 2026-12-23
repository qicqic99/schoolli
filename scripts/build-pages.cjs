// 將已建置的網站轉成 GitHub Pages 版本。JSON 改存 gzip，由瀏覽器解開，讓整站低於 1 GB。
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');

const root = path.resolve(__dirname, '..');
const LIMIT = 1_000_000_000;

function main() {
  const { values } = parseArgs({ options: {
    'input-dir': { type: 'string', default: path.join(root, '.build/public-site') },
    'output-dir': { type: 'string' },
    archive: { type: 'string' },
  } });
  const input = path.resolve(values['input-dir']);
  const output = path.resolve(values['output-dir'] ?? path.join(root, '.build/pages/schoolli'));
  if (values['output-dir'] && fs.existsSync(output)) throw new Error(`輸出目錄已存在：${output}`);
  if (values.archive && fs.existsSync(values.archive)) throw new Error(`封存檔已存在：${values.archive}`);
  if (!fs.existsSync(path.join(input, 'index.html'))) throw new Error(`找不到已建置的網站：${input}`);
  fs.rmSync(output, { recursive: true, force: true });

  let total = 0;
  const files = fs.readdirSync(input, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
  for (const entry of files) {
    const source = path.join(entry.parentPath, entry.name);
    let target = path.join(output, path.relative(input, source));
    let bytes = fs.readFileSync(source);
    if (entry.name.endsWith('.json')) {
      bytes = zlib.gzipSync(bytes, { level: 9 });
      target += '.gz';
    } else if (source === path.join(input, 'index.html')) {
      const html = bytes.toString().replace(/<html(?=[\s>])/, '<html data-gzip');
      if (!html.includes('data-gzip')) throw new Error('index.html 缺少 html 標籤');
      bytes = Buffer.from(html);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    total += bytes.length;
  }
  if (total > LIMIT) throw new Error(`網站共 ${total.toLocaleString()} 位元組，超過 GitHub Pages 的 1 GB 上限`);
  console.log(`${path.relative(root, output)}：${files.length} 個檔案，${total.toLocaleString()} 位元組`);
  if (values.archive) {
    execFileSync('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '--mode=u=rwX,go=rX',
      '-cf', path.resolve(values.archive), '-C', output, '.']);
    console.log(values.archive);
  }
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
