import { readFile } from 'node:fs/promises';

// Pele 私有调用集中在适配表中。测量、布局与箭头各自只接入所需的步骤。
const adapters = new Map([
  ['1.13.0', [
    ['}let G={nodeSep:rh(c,"nodeSpacing"', '}n.pelextSizeNodes?.(S,b);let G={nodeSep:rh(c,"nodeSpacing"'],
    ['Rr(S,L,H,z);let M=Math.ceil(oe+2*p),T=Math.ceil(K.height+Z+2*p)',
      'Rr(S,L,H,z);n.pelextAdjustLayout?.({nodes:S,edges:L,direction:x,semanticNodes:l.nodes,semanticEdges:v});let M=Math.ceil(oe+2*p),T=Math.ceil(K.height+Z+2*p)'],
    ['_t(te),Y)}else{let ue=Y.route.slice()', '_t(te)*(n.pelextArrowScale?.(ne.id)??1),Y)}else{let ue=Y.route.slice()'],
    ['Mn(ue,ne.curve,_t(J),_t(te),ce,he)', 'Mn(ue,ne.curve,_t(J)*(n.pelextArrowScale?.(ne.id)??1),_t(te)*(n.pelextArrowScale?.(ne.id)??1),ce,he)'],
    ['wt(J,se.sx,se.sy,se.sdx,se.sdy,P)+wt(te,se.ex,se.ey,se.edx,se.edy,P)',
      '(n.pelextArrow?.(ne.id,wt(J,se.sx,se.sy,se.sdx,se.sdy,P),se.sx,se.sy)??wt(J,se.sx,se.sy,se.sdx,se.sdy,P))+(n.pelextArrow?.(ne.id,wt(te,se.ex,se.ey,se.edx,se.edy,P),se.ex,se.ey)??wt(te,se.ex,se.ey,se.edx,se.edy,P))'],
  ]],
]);

// 按版本启用一处接入点。升级失败时提供原生 bundle，工作台仍可预览和编辑源码。
export function adaptPeleBundle(source, version) {
  const adapter = adapters.get(version);
  if (!adapter || adapter.some(([anchor]) => source.split(anchor).length !== 2)) {
    return { available: false, source: source + '\nexport const pelextLayoutApi = 0;\n' };
  }

  return {
    available: true,
    source: adapter.reduce((bundle, [anchor, replacement]) => bundle.replace(anchor, () => replacement), source) +
      '\nexport const pelextLayoutApi = 1;\n',
  };
}

// 读取实际安装的 Pele。补丁仅作用于本次服务向浏览器提供的模块。
export async function loadPeleLayoutPlugin() {
  const [source, manifest] = await Promise.all([
    readFile(new URL(import.meta.resolve('pele')), 'utf8'),
    readFile(new URL(import.meta.resolve('pele/package.json')), 'utf8'),
  ]);
  const { version } = JSON.parse(manifest);
  const adapted = adaptPeleBundle(source, version);
  if (!adapted.available) {
    console.warn(`Pele ${version} 的布局插件未启用。工作台继续提供原生布局预览。`);
  }
  return adapted.source;
}
