import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { loadPeleLayoutPlugin } from './plugins/pele-layout/index.mjs';

const diagrams = new Set(['architecture', 'worker-regions']);
const peleModule = await loadPeleLayoutPlugin();
const assets = new Map([
  ['/', ['./public/index.html', 'text/html']],
  ['/markdown', ['./public/markdown.html', 'text/html']],
  ['/styles.css', ['./public/styles.css', 'text/css']],
  ['/app.js', ['./public/app.js', 'text/javascript']],
  ['/embed.js', ['./public/embed.js', 'text/javascript']],
  ['/embed-frame.js', ['./public/embed-frame.js', 'text/javascript']],
  ['/diagram.js', ['./public/diagram.js', 'text/javascript']],
  ['/layout.js', ['./public/layout.js', 'text/javascript']],
  ['/alignment.js', ['./public/alignment.js', 'text/javascript']],
  ['/routes.js', ['./public/routes.js', 'text/javascript']],
  ['/edge-label.js', ['./public/edge-label.js', 'text/javascript']],
  ['/plugins/pele-layout.js', ['./plugins/pele-layout/browser.js', 'text/javascript']],
]);

// 工作台通过固定示例 ID 读取文件。布局与源码各自保留独立的存储路径。
async function handleRequest(request, response) {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  if (request.method === 'GET' && pathname === '/plugins/pele-runtime.js') {
    send(response, 200, 'text/javascript', peleModule);
    return;
  }
  if (pathname.startsWith('/api/')) {
    const id = searchParams.get('diagram') ?? 'architecture';
    if (!diagrams.has(id)) {
      send(response, 404, 'text/plain', '示例不存在。');
      return;
    }
    await handleDiagram(request, response, pathname, id);
    return;
  }
  const asset = assets.get(pathname);
  if (request.method === 'GET' && asset) {
    const [file, type] = asset;
    // 只有宿主引导脚本需要跨域导入。工作台的文件接口使用同源请求。
    if (pathname === '/embed.js') response.setHeader('Access-Control-Allow-Origin', '*');
    send(response, 200, type, await readFile(new URL(file, import.meta.url)));
    return;
  }
  send(response, 404, 'text/plain', 'Not found');
}

// 每个示例有各自的 DSL 和布局文件，保存操作使用当前示例的 ID。
async function handleDiagram(request, response, pathname, id) {
  const sourceFile = new URL(`./diagrams/${id}.mmd`, import.meta.url);
  const layoutFile = new URL(`./.pele/${id}.layout.json`, import.meta.url);
  if (request.method === 'GET' && pathname === '/api/diagram') {
    const [source, layout] = await Promise.all([
      readFile(sourceFile, 'utf8'),
      readFile(layoutFile, 'utf8'),
    ]);
    send(response, 200, 'application/json', JSON.stringify({ source, layout: JSON.parse(layout) }));
    return;
  }

  if (request.method === 'PUT' && (pathname === '/api/source' || pathname === '/api/layout')) {
    const body = await new Response(request).text();
    if (pathname === '/api/source') {
      await writeFile(sourceFile, body, 'utf8');
    } else {
      const layout = JSON.parse(body);
      await writeFile(layoutFile, JSON.stringify(layout, null, 2) + '\n', 'utf8');
    }
    response.writeHead(204).end();
    return;
  }

  send(response, 404, 'text/plain', 'Not found');
}

// 开发环境不缓存文件，刷新即可读取工作区里最新的 DSL 和布局。
function send(response, status, type, body) {
  response.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(body);
}

const port = Number(process.env.PORT ?? 4173);
createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    console.error(error);
    send(response, 500, 'text/plain', '读取或保存工作区失败，请查看终端。');
  });
}).listen(port, '127.0.0.1', () => console.log(`Pelext · http://127.0.0.1:${port}`));
