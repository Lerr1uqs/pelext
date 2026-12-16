import { parse, renderWithLayout } from './plugins/pele-layout.js';
import { applyLayout, sharedGroup } from './layout.js';

export const ports = { auto: '自动', top: '上', right: '右', bottom: '下', left: '左' };
const renderOptions = { padding: 32, links: false, images: false, responsive: false };

// 先解析一次。原生预览在用户选择时使用同一个模型渲染。
export function parseFlowchart(source) {
  const model = parse(source);
  if (model.type !== 'flowchart' || !model.mermaidType.startsWith('flowchart')) {
    throw new Error('此编辑器支持用 Pele 流程图描述组件关系，包括嵌套子图。');
  }
  return model;
}

export function drawAutomatic(model, container) {
  container.innerHTML = renderWithLayout(model, { ...renderOptions, idPrefix: 'auto' }).svg;
}

// 覆盖数据在 Pele 渲染器的布局阶段生效。DOM 只追加交互命中区及拖动把手。
export function drawEditable(model, editor, layout, previous, selection, viewBox) {
  let graph;
  editor.innerHTML = renderWithLayout(model, { ...renderOptions, idPrefix: 'edit' }, {
    adjustLayout(geometry) {
      graph = applyLayout(geometry, layout, previous);
    },
    sizes: layout.sizes ?? {},
    arrowScale(id) {
      const entry = Object.hasOwn(layout.edges, id) ? layout.edges[id] : undefined;
      const edge = model.edgeById.get(id);
      const scale = entry?.arrowScale;
      return Number.isFinite(scale) && scale >= 0.5 && scale <= 2.5 &&
        entry.from === edge?.start && entry.to === edge?.end ? scale : 1;
    },
  }).svg;
  const svg = editor.firstElementChild;
  if (viewBox) svg.setAttribute('viewBox', viewBox);

  for (const element of svg.querySelectorAll('.pele-node[data-id], .pele-cluster[data-id], .pele-cluster-title[data-id]')) {
    const { id } = element.dataset;
    element.classList.toggle('pinned', Boolean(graph.nodes.get(id).pinned) && !graph.blocked.includes(id));
  }

  const edges = new Map();
  const paths = new Map();
  for (const element of svg.querySelectorAll('.pele-edge[data-id]')) {
    const { id } = element.dataset;
    const edge = model.edgeById.get(id);
    edges.set(id, edge);
    const selected = selection?.type === 'edge' && selection.id === id;
    element.classList.toggle('selected', selected);
    const path = element.firstElementChild;
    paths.set(id, path);
    const hit = document.createElementNS(svg.namespaceURI, 'path');
    hit.classList.add('edge-hit');
    hit.setAttribute('d', path.getAttribute('d'));
    element.append(hit);

    if (selected && editableEdge(edge)) {
      drawRouteHandles(svg, graph, id, path, layout.edges[id]?.route);
    }
  }
  return { ...graph, svg, model, edges, paths };
}

// 选框取自 Pele 实际绘出的对象边界。纯视觉覆盖层不会挡住节点、连线和端口。
export function drawSelection(graph, ids) {
  const { svg } = graph;
  svg.querySelector('.selection-overlay')?.remove();
  if (!ids.length) return;

  const rectangles = ids.flatMap(id => {
    const node = graph.nodes.get(id);
    if (!node) return [];
    const selector = node.group ? '.pele-cluster' : '.pele-node';
    const element = svg.querySelector(`${selector}[data-id="${CSS.escape(id)}"]`);
    if (!element) return [];
    const { x, y, width, height } = element.getBBox();
    return [{ x: x + (node.group ? 0 : node.position.x), y: y + (node.group ? 0 : node.position.y), width, height }];
  });
  if (!rectangles.length) return;

  const scale = svg.getScreenCTM().a;
  const padding = 2 / scale;
  const length = 8 / scale;
  const left = Math.min(...rectangles.map(rect => rect.x)) - padding;
  const top = Math.min(...rectangles.map(rect => rect.y)) - padding;
  const right = Math.max(...rectangles.map(rect => rect.x + rect.width)) + padding;
  const bottom = Math.max(...rectangles.map(rect => rect.y + rect.height)) + padding;
  const layer = document.createElementNS(svg.namespaceURI, 'g');
  layer.setAttribute('class', 'selection-overlay');
  layer.setAttribute('aria-hidden', 'true');

  const outline = document.createElementNS(svg.namespaceURI, 'rect');
  outline.setAttribute('class', 'selection-outline');
  outline.setAttribute('x', left);
  outline.setAttribute('y', top);
  outline.setAttribute('width', right - left);
  outline.setAttribute('height', bottom - top);
  layer.append(outline);

  const corners = document.createElementNS(svg.namespaceURI, 'path');
  corners.setAttribute('class', 'selection-corners');
  corners.setAttribute('d', [
    `M ${left + length},${top} H ${left} v ${length}`,
    `M ${right - length},${top} H ${right} v ${length}`,
    `M ${left + length},${bottom} H ${left} v ${-length}`,
    `M ${right - length},${bottom} H ${right} v ${-length}`,
  ].join(' '));
  layer.append(corners);
  svg.append(layer);
}

// 每条直角段给出一个垂直于拖动方向的手柄。旧布局的单拐点仍可继续拖动。
function drawRouteHandles(svg, graph, id, path, savedRoute) {
  const route = graph.routes.get(id) ?? [];
  const bend = savedRoute ? undefined : graph.bends.get(id) ?? path.getPointAtLength(path.getTotalLength() / 2);
  for (let i = 1; i < route.length; i++) {
    const from = route[i - 1];
    const to = route[i];
    const horizontal = Math.abs(from.y - to.y) < 0.01;
    const length = horizontal ? Math.abs(from.x - to.x) : Math.abs(from.y - to.y);
    if (length < 4) continue;
    const handle = document.createElementNS(svg.namespaceURI, 'rect');
    let fraction = 0.5;
    if (bend && Math.hypot(bend.x - (from.x + to.x) / 2, bend.y - (from.y + to.y) / 2) < 15) {
      // 拐点和线段手柄靠得太近时，手柄移到较远的一侧，两种抓取仍可单独操作。
      const fromGap = Math.hypot(bend.x - from.x, bend.y - from.y);
      const toGap = Math.hypot(bend.x - to.x, bend.y - to.y);
      fraction = fromGap >= toGap ? 0.25 : 0.75;
    }
    const middleX = from.x + (to.x - from.x) * fraction;
    const middleY = from.y + (to.y - from.y) * fraction;
    const long = Math.min(18, length);
    const width = horizontal ? long : 8;
    const height = horizontal ? 8 : long;
    handle.classList.add('segment-handle', horizontal ? 'segment-horizontal' : 'segment-vertical');
    handle.dataset.segment = i - 1;
    handle.setAttribute('x', middleX - width / 2);
    handle.setAttribute('y', middleY - height / 2);
    handle.setAttribute('width', width);
    handle.setAttribute('height', height);
    handle.setAttribute('rx', '4');
    svg.append(handle);
  }

  if (!bend) return;
  const handle = document.createElementNS(svg.namespaceURI, 'circle');
  handle.classList.add('bend-handle');
  handle.setAttribute('r', '6');
  handle.setAttribute('cx', bend.x);
  handle.setAttribute('cy', bend.y);
  svg.append(handle);
}

// 检查 Pele 实际画出的曲线，防止手工走线穿过无关节点的内部。
export function crossings(graph, edgeId) {
  const found = new Map();
  const edges = edgeId ? [graph.edges.get(edgeId)] : graph.edges.values();
  for (const edge of edges) {
    const path = graph.paths.get(edge.id);
    const length = path.getTotalLength();
    const candidates = [...graph.nodes.values()].filter(node => !node.group && node.id !== edge.start && node.id !== edge.end);
    for (let at = 0; at <= length; at += 5) {
      const point = path.getPointAtLength(at);
      for (const node of candidates) {
        if (containsPoint(node, point)) found.set(JSON.stringify([edge.id, node.id]), node.id);
      }
    }
  }
  return found;
}

// 路径可贴着轮廓走。留出 2px 的边界，只有进入布局盒内部才视为穿过。
export function containsPoint(node, point) {
  return Math.abs(point.x - node.position.x) < node.width / 2 - 2 &&
    Math.abs(point.y - node.position.y) < node.height / 2 - 2;
}

// 自环由 Pele 维护专用路由，普通可见边使用显式 ID 关联手工覆盖数据。
export function editableEdge(edge) {
  return Boolean(edge?.isUserDefinedId && edge.start !== edge.end && edge.stroke !== 'invisible');
}

// 拟合实际绘制的图形，使移动到原生视窗之外的节点也能被看见。
export function fit(svg) {
  const box = svg.getBBox();
  const width = Math.max(660, box.width + 120);
  const height = Math.max(380, box.height + 120);
  svg.setAttribute('viewBox', `${box.x + (box.width - width) / 2} ${box.y + (box.height - height) / 2} ${width} ${height}`);
}

// 旧边 ID 被复用到不同端点时，原来的手工路径失效。
export function matchingLayout(layout, graph) {
  const { model } = graph;
  if (!graph.roots) return layout;
  const nodes = Object.fromEntries(Object.entries(layout.nodes).filter(([id, entry]) => {
    const node = graph.nodes.get(id);
    return node && node.parentId === entry.parent;
  }));
  const edges = Object.fromEntries(Object.entries(layout.edges).flatMap(([id, entry]) => {
    const edge = model.edgeById.get(id);
    if (!editableEdge(edge) || edge.start !== entry.from || edge.end !== entry.to) return [];
    const scope = sharedGroup(graph.nodes.get(edge.start), graph.nodes.get(edge.end));
    const matched = Object.fromEntries(Object.entries(entry).filter(([key, value]) =>
      key !== 'bend' && key !== 'route' || value.parent === scope?.id));
    return matched.sourcePort || matched.targetPort || matched.arrowScale || matched.bend || matched.route ? [[id, matched]] : [];
  }));
  const sizes = Object.fromEntries(Object.entries(layout.sizes ?? {}).filter(([id]) => graph.nodes.get(id)?.resizable));
  return { version: 1, nodes, edges, ...(Object.keys(sizes).length ? { sizes } : {}) };
}
