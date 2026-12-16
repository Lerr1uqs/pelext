import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { loadPeleLayoutPlugin } from './plugins/pele-layout/index.mjs';

const publicDir = new URL('./public/', import.meta.url);
const output = new URL('./dist/pelext/', import.meta.url);
const plugins = new URL('plugins/', output);

// 产物只包含 iframe 编辑器和宿主引导脚本。适配后的 Pele 一并托管，无需访问包 CDN。
await mkdir(plugins, { recursive: true });
const [html, runtime, assets] = await Promise.all([
  readFile(new URL('index.html', publicDir), 'utf8'),
  loadPeleLayoutPlugin(),
  readdir(publicDir),
]);
await Promise.all([
  writeFile(new URL('index.html', output), html.replace('<html ', '<html data-embed-only ')),
  writeFile(new URL('pele-runtime.js', plugins), runtime),
  copyFile(new URL('./LICENSE', import.meta.resolve('pele/package.json')), new URL('LICENSE-pele', output)),
  copyFile(new URL('./plugins/pele-layout/browser.js', import.meta.url), new URL('pele-layout.js', plugins)),
  ...assets.filter(name => /\.(js|css|d\.ts)$/.test(name))
    .map(name => copyFile(new URL(name, publicDir), new URL(name, output))),
]);
console.error('Pelext 嵌入版已生成至 dist/pelext/');
