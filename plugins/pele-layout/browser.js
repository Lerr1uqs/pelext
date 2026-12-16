import { parse, render, pelextLayoutApi } from './pele-runtime.js';

export { parse };
export const layoutEditingAvailable = pelextLayoutApi === 1;

// 工作台面向稳定的插件接口。布线和绘制沿用 Pele 的渲染管线。
export function renderWithLayout(model, options, overrides) {
  if (overrides && !layoutEditingAvailable) {
    throw new Error('当前 Pele 版本仅可预览原生布局。');
  }
  return render(model, {
    ...options,
    pelextAdjustLayout: overrides && (native => runLayoutHook(native, overrides.adjustLayout)),
    pelextSizeNodes: overrides && ((nodes, views) => sizeNodes(nodes, views, overrides.sizes)),
    pelextArrowScale: overrides?.arrowScale,
    pelextArrow: overrides && ((id, svg, x, y) => scaleArrow(svg, x, y, overrides.arrowScale(id))),
  });
}

// 在 Pele 计算分组和走线前提供尺寸。内容的原生测量值作为下限，形状和文字保持原生绘制。
function sizeNodes(nodes, views, sizes) {
  views.forEach((view, index) => {
    const node = nodes[index];
    const { id } = view.node;
    node.pelextSize = ['rect', 'rounded'].includes(view.shape);
    if (!node.pelextSize) return;
    const { width, height } = Object.hasOwn(sizes, id) ? sizes[id] : {};
    node.pelextMinimum = { width: view.w, height: view.h };
    const w = Math.max(view.w, Number.isFinite(width) ? width : view.w);
    const h = Math.max(view.h, Number.isFinite(height) ? height : view.h);
    node.w += w - view.w;
    node.h += h - view.h;
    view.w = w;
    view.h = h;
    node.pelextDimensions = { width: w, height: h };
  });
}

// 围绕 Pele 提供的尖端缩放，端点仍贴在节点边界。路径裁剪使用同一个比例。
function scaleArrow(svg, x, y, scale) {
  return !svg || scale === 1 ? svg
    : `<g transform="translate(${x} ${y}) scale(${scale}) translate(${-x} ${-y})">${svg}</g>`;
}

// 将 Pele 的 CNode/CEdge 和路由三元组转换成插件自己的布局接口。
function runLayoutHook(native, adjustLayout) {
  const nodes = native.nodes.map(({ x, y, w, h, parent, isGroup, dir, padTop, pelextSize, pelextMinimum, pelextDimensions }, index) => ({
    id: native.semanticNodes[index].id, x, y, width: w, height: h,
    parentId: native.semanticNodes[parent]?.id, group: isGroup, direction: dir,
    titleInset: padTop,
    resizable: pelextSize, minimum: pelextMinimum, dimensions: pelextDimensions,
  }));
  const edges = native.edges.map(({ route, labelX, labelY, labelW, labelH }, index) => {
    const { id, start, end, isUserDefinedId, curve } = native.semanticEdges[index];
    const points = [];
    for (let i = 0; i < route.length; i += 3) {
      points.push({ x: route[i], y: route[i + 1], axis: route[i + 2] === 0 ? 'y' : 'x' });
    }
    return { id, start, end, isUserDefinedId, curve, points, label: { x: labelX, y: labelY, width: labelW, height: labelH } };
  });
  const originalPoints = edges.map(edge => edge.points);

  adjustLayout({ nodes, edges, direction: native.direction });

  nodes.forEach(({ x, y }, index) => Object.assign(native.nodes[index], { x, y }));
  edges.forEach(({ points, label }, index) => {
    const edge = native.edges[index];
    if (points !== originalPoints[index]) {
      edge.route = points.flatMap(point => [point.x, point.y, point.axis === 'y' ? 0 : 1]);
    }
    edge.labelX = label.x;
    edge.labelY = label.y;
  });
}
