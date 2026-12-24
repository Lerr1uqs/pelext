import { containsPoint, crossings, drawAutomatic, drawEditable, drawSelection, editableEdge, fit, matchingLayout, parseFlowchart, ports } from './diagram.js';
import { capturePositions, movementIssue, relativePosition, sharedGroup } from './layout.js';
import { showGuides, snapBend, snapNode, snapSegment } from './alignment.js';
import { moveSegment } from './routes.js';
import { readLabel, replaceEdgeLabel } from './edge-label.js';
import { layoutEditingAvailable, parse } from './plugins/pele-layout.js';
import { connectHost } from './embed-frame.js';

const $ = id => document.getElementById(id);
const editor = $('editable-view');
const automatic = $('automatic-view');
const sourceInput = $('source');
const saveButton = $('save');
const params = new URLSearchParams(location.search);
const embedded = params.get('embed') === '1' || document.documentElement.hasAttribute('data-embed-only');
const autoSave = embedded && params.get('autoSave') === 'true';
const layoutOnly = embedded && params.get('layoutOnly') === 'true';
let locked = embedded && params.get('locked') === 'true';
const diagramId = params.get('diagram') ?? 'architecture';
const apiQuery = diagramId === 'architecture' ? '' : `?diagram=${encodeURIComponent(diagramId)}`;
document.documentElement.classList.toggle('embedded', embedded);
document.documentElement.classList.toggle('white-canvas', !embedded || params.get('background') === 'white');
let selectedNodes = new Set();
let copiedSize;
let savedSource = '';
let savedSourceText = '';
let appliedSource = '';
let savedLayout;
let layout;
let graph;
let selection;
let drag;
let saving = false;
let dirty = false;
let sourceTimer;
let host;
let propertiesOpen = false;
let hierarchyOpen = false;
let layoutOpen = false;
let automaticModel;
let fittedWidth = 1;
let spacePressed = false;
let autoSaveTimer;
let pendingSave;
let saveError = '';
document.documentElement.classList.toggle('layout-only', layoutOnly);

/** 新编辑允许再次尝试，保存失败不自动形成重试循环。 */
function scheduleSave() {
  clearTimeout(autoSaveTimer);
  if (autoSave && dirty && !drag && !saving) {
    autoSaveTimer = setTimeout(() => { void saveDocument(); }, 180);
  }
}

/** 锁定时结束当前手势并清除选择，已有合法修改继续自动保存。 */
function setLocked(value) {
  if (typeof value !== 'boolean') throw new TypeError('locked 必须是布尔值。');
  locked = value;
  document.documentElement.classList.toggle('editing-locked', locked);
  sourceInput.readOnly = locked || layoutOnly;
  $('edge-label-text').readOnly = locked || layoutOnly;
  if (locked) {
    if (drag && editor.hasPointerCapture(drag.pointerId)) editor.releasePointerCapture(drag.pointerId);
    drag = null;
    selection = null;
    selectedNodes.clear();
    propertiesOpen = false;
    if (graph) { updateDiagram(); refreshInspector(); }
  }
  scheduleSave();
}
setLocked(locked);

// 图层切换只更改显示状态，自动布局始终展示 Pele 的原始输出。
function showAutomatic(enabled, refit = false) {
  enabled ||= !layoutEditingAvailable;
  const switching = editor.hidden !== enabled;
  if (enabled && graph && automaticModel !== graph.model) {
    drawAutomatic(graph.model, automatic);
    automaticModel = graph.model;
  }
  editor.hidden = enabled;
  automatic.hidden = !enabled;
  $('automatic').setAttribute('aria-pressed', String(enabled));
  $('automatic').textContent = enabled ? '返回布局编辑' : '查看自动布局';
  $('automatic').disabled = !layoutEditingAvailable;
  if (graph) {
    if (switching || refit) fitActive();
    refreshInspector();
  }
}

// 增量渲染复用仍存在的节点位置。重新载入时，从布局文件恢复手工固定的节点。
function applySource(source, { reset = false, model = parseFlowchart(source) } = {}) {
  const previous = !reset && graph?.roots ? capturePositions(graph) : new Map();
  if (selection?.type === 'node' && !model.nodes.has(selection.id) && !model.subgraphLookup.has(selection.id)) selection = null;
  graph = layoutEditingAvailable ? drawEditable(model, editor, layout, previous, selection)
    : { model, nodes: model.nodes, edges: model.edgeById, blocked: [] };
  if (selection?.type === 'edge' && !graph.edges.has(selection.id)) selection = null;
  selectedNodes = new Set([...selectedNodes].filter(id => graph.nodes.get(id)?.resizable));
  appliedSource = source;
  buildHierarchy();
  showAutomatic(false, true);
}

// 重绘仍走 Pele。指针捕获挂在外层画布，重绘 SVG 时保持拖动连续。
function updateDiagram(previous = capturePositions(graph)) {
  graph = drawEditable(graph.model, editor, layout, previous, selection, graph.svg.getAttribute('viewBox'));
}

// 属性和层级树显示图上的主标题。副标题留在图形内，避免把 DSL 的换行标记显示给读者。
function nodeTitle(node) {
  const text = node.group ? graph.model.subgraphLookup.get(node.id)?.title
    : graph.model.nodes.get(node.id)?.text;
  return text?.split(/<br\s*\/?>|\r?\n/i)[0].trim() || node.id;
}

// 源码中的层级在侧栏展开。通过树选择被连线挡住的分组时，也能定位到相同的图形对象。
function buildHierarchy() {
  const hierarchy = $('hierarchy');
  hierarchy.replaceChildren();
  if (!graph.roots) return;

  function appendItems(list, nodes, direction) {
    const axis = direction === 'LR' || direction === 'RL' ? 'x' : 'y';
    const cross = axis === 'x' ? 'y' : 'x';
    const sign = direction === 'RL' || direction === 'BT' ? -1 : 1;
    const sorted = nodes.toSorted((a, b) => sign * (a.base[axis] - b.base[axis]) || a.base[cross] - b.base[cross]);
    for (const node of sorted) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.dataset.nodeId = node.id;
      button.classList.toggle('tree-group', node.group);
      button.textContent = nodeTitle(node);
      button.onclick = event => {
        showAutomatic(false);
        selectNode(node.id, event.shiftKey);
        updateDiagram();
        refreshInspector();
      };
      item.append(button);
      if (node.children.length) {
        const children = document.createElement('ul');
        appendItems(children, node.children, node.direction ?? direction);
        item.append(children);
      }
      list.append(item);
    }
  }
  appendItems(hierarchy, graph.roots, graph.direction);
}

// Shift 多选用于统一尺寸，单击仍可查看或移动单个对象。
function selectNode(id, extend) {
  const node = graph.nodes.get(id);
  if (!extend || !node.resizable) selectedNodes = new Set(node.resizable ? [id] : []);
  else if (selectedNodes.has(id)) selectedNodes.delete(id);
  else selectedNodes.add(id);
  selection = { type: 'node', id: extend && node.resizable ? [...selectedNodes].at(-1) : id };
  if (!selection.id) selection = null;
}

// 选择和缩放共用同一选框，缩放时角标仍保持屏幕尺寸。
function refreshSelection() {
  if (editor.hidden || !graph?.svg) return;
  const ids = selection?.type === 'node'
    ? selectedNodes.size > 1 ? [...selectedNodes] : [selection.id]
    : [];
  drawSelection(graph, ids);
}

// 侧栏直显准备写入的覆盖数据，方便核对拖动是否影响了 DSL。
function refreshInspector() {
  const snapshot = matchingLayout(layout, graph);
  const json = JSON.stringify(snapshot, null, 2);
  if (layoutOpen) $('layout-preview').textContent = json;
  const changed = sourceInput.value !== savedSource || json !== JSON.stringify(savedLayout, null, 2);
  if (dirty !== changed) {
    dirty = changed;
    host?.dirty(dirty);
    if (dirty && (!$('status').textContent || $('status').textContent === '已保存')) {
      $('status').textContent = '未保存';
    }
  }
  saveButton.disabled = saving || !dirty || sourceInput.value !== appliedSource || graph.blocked.length > 0;
  saveButton.hidden = autoSave && !saveError;
  if (!saving) saveButton.textContent = autoSave && saveError ? '重试保存' : '保存';
  if (dirty) scheduleSave();
  for (const button of $('hierarchy').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(selectedNodes.has(button.dataset.nodeId) ||
      (selection?.type === 'node' && selection.id === button.dataset.nodeId)));
  }
  const hasSelection = Boolean(selection) && !editor.hidden;
  if (!selection) propertiesOpen = false;
  const showProperties = propertiesOpen && hasSelection;
  $('toggle-properties').disabled = locked || !hasSelection;
  $('toggle-properties').setAttribute('aria-expanded', String(showProperties));
  $('hierarchy-panel').hidden = !hierarchyOpen || !graph.roots;
  $('sidecar').hidden = !layoutOpen;
  $('properties-panel').hidden = !showProperties;
  $('selection-details').hidden = !showProperties;
  $('inspector-panel').hidden = !showProperties && $('hierarchy-panel').hidden && !layoutOpen;
  $('layout-title').textContent = showProperties ? '属性' : hierarchyOpen ? '层级' : '布局';
  refreshSelection();
  if (!showProperties) return;

  const node = selection.type === 'node' ? graph.nodes.get(selection.id) : undefined;
  const edge = selection.type === 'edge' ? graph.edges.get(selection.id) : undefined;
  $('selection-kind').textContent = node ? (node.group ? '分组' : '节点') : '连线';
  $('selection-id').textContent = node ? nodeTitle(node) : `${nodeTitle(graph.nodes.get(edge.start))} → ${nodeTitle(graph.nodes.get(edge.end))}`;
  $('node-properties').hidden = !node;
  $('edge-properties').hidden = !editableEdge(edge);
  $('edge-no-id').hidden = !edge || editableEdge(edge);
  $('edge-no-id').textContent = edge?.start === edge?.end
    ? '自环走线由 Pele 生成。'
    : '给这条边添加显式 ID 后即可编辑，例如 A edge_id@--> B。';
  if (node) {
    $('node-parent').textContent = node.parent
      ? `所属分组 · ${nodeTitle(node.parent)}`
      : '根层级';
    $('node-position').textContent = graph.blocked.includes(node.id)
      ? '已存坐标与当前图冲突，拖动节点或取消固定。'
      : `X ${Math.round(node.position.x)} · Y ${Math.round(node.position.y)}`;
    $('unpin').disabled = !Object.hasOwn(snapshot.nodes, node.id);
    $('size-properties').hidden = !node.resizable;
    $('match-sizes').hidden = selectedNodes.size < 2;
    if (node.resizable) {
      for (const dimension of ['width', 'height']) {
        const input = $('node-' + dimension);
        input.min = node.minimum[dimension];
        input.value = Math.round(node.dimensions[dimension] * 100) / 100;
      }
      $('paste-size').disabled = !copiedSize;
    }
  }
  if (edge) {
    const entry = Object.hasOwn(snapshot.edges, edge.id) ? snapshot.edges[edge.id] : undefined;
    $('source-port').value = entry?.sourcePort ?? 'auto';
    $('target-port').value = entry?.targetPort ?? 'auto';
    $('arrow-size-field').hidden = !graph.paths.get(edge.id)?.parentElement.querySelector('.pele-marker');
    $('arrow-size').value = Math.round((entry?.arrowScale ?? 1) * 100);
    $('reset-edge').disabled = !entry?.bend && !entry?.route && !entry?.sourcePort && !entry?.targetPort;
    const anchors = graph.anchors.get(edge.id);
    $('straighten-edge').disabled = !anchors;
    const straight = anchors && anchors[0].axis === anchors[1].axis &&
      Math.abs(anchors[0][anchors[0].axis === 'x' ? 'y' : 'x'] - anchors[1][anchors[0].axis === 'x' ? 'y' : 'x']) < 0.01;
    $('straighten-edge').textContent = straight ? '拉直' : '简化走线';
    const field = $('edge-label-text');
    const label = readLabel(edge.text);
    if (field.dataset.edge !== edge.id || field.dataset.applied !== label) {
      field.dataset.edge = edge.id;
      field.dataset.applied = label;
      field.value = label;
    }
    $('apply-edge-label').disabled = field.value === label;
  }
}

// 显式边 ID 在源码重排后仍可定位同一条连线。
function editEdge(edge, property, value) {
  if (locked || layoutOnly && property === 'arrowScale') return false;
  const scope = sharedGroup(graph.nodes.get(edge.start), graph.nodes.get(edge.end));
  const occupied = property === 'bend' && [...graph.nodes.values()].find(node => !node.group && containsPoint(node, value));
  if (occupied) {
    $('status').textContent = `拐点不能放进节点 ${occupied.id}。`;
    return false;
  }
  const before = crossings(graph, edge.id);
  const previousEdges = layout.edges;
  const current = Object.hasOwn(layout.edges, edge.id) ? layout.edges[edge.id] : undefined;
  const entry = current?.from === edge.start && current.to === edge.end
    ? { ...current }
    : { from: edge.start, to: edge.end };
  if (value === undefined) delete entry[property];
  else if (property === 'bend') {
    if (scope && !containsPoint(scope, value)) {
      $('status').textContent = '请把拐点留在两端共用的分组内。';
      return false;
    }
    entry.bend = relativeOverride(value, scope);
    delete entry.route;
  } else if (property === 'route') {
    if (scope && value.some(point => !containsPoint(scope, point))) {
      $('status').textContent = '请把折线留在两端共用的分组内。';
      return false;
    }
    const options = scope ? { parent: scope.id } : {};
    entry.route = { ...options, points: value.map(point => {
      const { x, y } = relativeOverride(point, scope);
      return { x, y };
    }) };
    delete entry.bend;
  } else entry[property] = value;
  if (entry.sourcePort || entry.targetPort || entry.bend || entry.route || entry.arrowScale) {
    layout.edges = { ...layout.edges, [edge.id]: entry };
  } else {
    layout.edges = { ...layout.edges };
    delete layout.edges[edge.id];
  }
  return validateRedraw(before, 'edges', previousEdges, edge.id);
}

// 保留上一次通过检查的拖动状态。已有的相交不阻塞其它位置的编辑。
function validateRedraw(before, field, previous, edgeId) {
  const previousGraph = graph;
  updateDiagram();
  const crossing = [...crossings(graph, edgeId)].find(([key]) => !before.has(key));
  const refusedRoute = field === 'edges' && graph.detours.has(edgeId) && !previousGraph.detours.has(edgeId);
  if (crossing || refusedRoute) {
    layout[field] = previous;
    graph = previousGraph;
    updateDiagram();
    showLayoutStatus(crossing ? `这一步会让连线穿过节点 ${crossing[1]}。` : '这一段会穿过节点，请拖到节点外侧。');
  } else {
    showLayoutStatus();
  }
  refreshInspector();
  return !crossing && !refusedRoute;
}

// 将屏幕指针转换为 SVG 坐标，缩放后仍可准确拖动。
function diagramPoint(event, inverse) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
}

// 空格加拖动或中键平移，缩放后的节点和连线仍可以用原来的编辑手势操作。
document.querySelector('.stage').addEventListener('pointerdown', event => {
  const stage = event.currentTarget;
  if (!event.target.closest('button')) stage.focus({ preventScroll: true });
  const touchPan = event.pointerType === 'touch' && stage.classList.contains('camera-zoomed') &&
    !event.target.closest('.pele-node, .pele-cluster, .pele-edge, .pele-edge-label, .segment-handle, .bend-handle, button');
  if ((!spacePressed && event.button !== 1 && !touchPan) || !activeSvg() || drag) return;
  const svg = activeSvg();
  const { x, y, width, height } = svg.viewBox.baseVal;
  const inverse = svg.getScreenCTM().inverse();
  drag = { type: 'pan', pointerId: event.pointerId, inverse,
    point: diagramPoint(event, inverse), viewport: { x, y, width, height } };
  event.currentTarget.setPointerCapture(event.pointerId);
  svg.parentElement.classList.add('panning');
  event.preventDefault();
}, { capture: true });
document.querySelector('.stage').addEventListener('pointermove', event => {
  if (drag?.type !== 'pan' || drag.pointerId !== event.pointerId) return;
  const point = diagramPoint(event, drag.inverse);
  const { x, y, width, height } = drag.viewport;
  activeSvg().setAttribute('viewBox', `${x + drag.point.x - point.x} ${y + drag.point.y - point.y} ${width} ${height}`);
});
document.querySelector('.stage').addEventListener('lostpointercapture', () => {
  if (drag?.type !== 'pan') return;
  activeSvg().parentElement.classList.remove('panning');
  drag = null;
});

// 指针捕获让拖动跨越图形和标签时仍保持连续。
editor.addEventListener('pointerdown', event => {
  if (locked || event.button !== 0 || !graph || drag?.type === 'pan') return;
  const node = event.target.closest('.pele-node, .pele-cluster, .pele-cluster-title');
  const edge = event.target.closest('.pele-edge, .pele-edge-label');
  const matrix = graph.svg.getScreenCTM();
  const inverse = matrix.inverse();
  const point = diagramPoint(event, inverse);
  if (event.target.classList.contains('segment-handle')) {
    const route = graph.routes.get(selection.id);
    const index = Number(event.target.dataset.segment);
    const axis = event.target.classList.contains('segment-horizontal') ? 'y' : 'x';
    drag = { type: 'segment', point, position: route[index], route, index, axis };
  } else if (event.target.classList.contains('bend-handle')) {
    drag = { type: 'bend', point, position: { x: Number(event.target.getAttribute('cx')), y: Number(event.target.getAttribute('cy')) } };
  } else if (node) {
    const id = node.dataset.id;
    if (!event.shiftKey) selectNode(id, false);
    drag = { type: 'node', id, point, position: graph.nodes.get(id).position, pendingSelection: event.shiftKey };
  } else if (edge && graph.edges.has(edge.dataset.id)) {
    selectedNodes.clear();
    selection = { type: 'edge', id: edge.dataset.id };
  } else {
    selectedNodes.clear();
    selection = null;
  }
  if (drag) {
    drag.pointerId = event.pointerId;
    drag.inverse = inverse;
    const scale = Math.hypot(matrix.a, matrix.b);
    drag.snap = { enter: 6 / scale, release: 10 / scale, nearby: 220 / scale };
    drag.startDistance = 3 / scale;
    editor.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  updateDiagram();
  refreshInspector();
});

editor.addEventListener('pointermove', event => {
  if (!drag || drag.type === 'pan' || drag.pointerId !== event.pointerId) return;
  const point = diagramPoint(event, drag.inverse);
  const dx = point.x - drag.point.x;
  const dy = point.y - drag.point.y;
  if (!drag.moved && Math.hypot(dx, dy) < drag.startDistance) return;
  if (drag.pendingSelection) {
    selectNode(drag.id, false);
    drag.pendingSelection = false;
  }
  drag.moved = true;
  const raw = { x: drag.position.x + dx, y: drag.position.y + dy };
  // Shift 单击仍用于多选，拖动超过起步距离后按主位移方向锁定另一轴。
  if (event.shiftKey) {
    drag.fixedAxis ??= Math.abs(dx) >= Math.abs(dy) ? 'y' : 'x';
    raw[drag.fixedAxis] = (drag.lastPosition ?? drag.position)[drag.fixedAxis];
  } else {
    drag.fixedAxis = undefined;
  }
  const axes = drag.fixedAxis ? [drag.fixedAxis === 'x' ? 'y' : 'x'] : ['x', 'y'];
  const snap = { ...drag.snap, axes, held: drag.held };
  let result = { position: raw, guides: [], held: {} };
  let applied;

  if (drag.type === 'node') {
    const node = graph.nodes.get(selection.id);
    if (!event.altKey) result = snapNode(graph, node, raw, snap);
    // 双轴同时对齐受阻时，先保留仍可采用的一轴。
    if (result.guides.length && movementIssue(node, result.position)) {
      const alternatives = axes.map(axis => snapNode(graph, node, raw, { ...snap, axes: [axis] }));
      result = alternatives.find(candidate => candidate.guides.length && !movementIssue(node, candidate.position))
        ?? { position: raw, guides: [], held: {} };
    }
    const position = precisePosition(result.position);
    const issue = movementIssue(node, position);
    if (issue) {
      $('status').textContent = issue;
      drag.held = {};
      showGuides(graph.svg, []);
      return;
    }
    if (Math.hypot(position.x - node.position.x, position.y - node.position.y) < 0.005) {
      applied = true;
    } else {
      const before = crossings(graph);
      const previous = layout.nodes;
      layout.nodes = { ...layout.nodes, [selection.id]: relativeOverride(position, node.parent) };
      applied = validateRedraw(before, 'nodes', previous);
    }
  } else if (drag.type === 'bend') {
    const endpoints = graph.anchors.get(selection.id);
    if (!event.altKey && endpoints) result = snapBend(endpoints, raw, snap);
    applied = editEdge(graph.edges.get(selection.id), 'bend', precisePosition(result.position));
  } else {
    if (!event.altKey) result = snapSegment(drag.route, drag.index, raw, drag.axis, snap);
    const route = moveSegment(drag.route, drag.index, result.position[drag.axis]);
    if (route === drag.route && !Object.hasOwn(layout.edges[selection.id] ?? {}, 'route')) {
      applied = true;
    } else {
      applied = editEdge(graph.edges.get(selection.id), 'route', route.slice(1, -1));
    }
  }
  drag.held = applied ? result.held : {};
  if (applied) drag.lastPosition = result.position;
  showGuides(graph.svg, applied ? result.guides : []);
});

// 坐标保留小数，吸附到 Pele 以小数表示的节点位置或端口时保持精度。
function precisePosition({ x, y }) {
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
}

// 只对写入文件的坐标取整，避免父子坐标相减时把浮点尾数写入 JSON。
function relativeOverride(position, parent) {
  const relative = relativePosition(position, parent);
  return { ...relative, ...precisePosition(relative) };
}

editor.addEventListener('lostpointercapture', () => {
  drag = null;
  if (graph?.svg) showGuides(graph.svg, []);
  scheduleSave();
});

editor.addEventListener('pointerup', event => {
  if (drag?.pointerId !== event.pointerId || !drag.pendingSelection) return;
  selectNode(drag.id, true);
  updateDiagram();
  refreshInspector();
});

// 两个视图共享缩放控件，100% 对应当前画布的适应状态。
function activeSvg() {
  return editor.hidden ? automatic.firstElementChild : graph?.svg;
}

function fitActive() {
  const svg = activeSvg();
  if (!svg) return;
  fit(svg);
  fittedWidth = svg.viewBox.baseVal.width;
  refreshZoom();
}

function refreshZoom() {
  const width = activeSvg()?.viewBox.baseVal.width;
  const ratio = width ? fittedWidth / width : 1;
  $('fit').textContent = `${Math.round(ratio * 100)}%`;
  $('zoom-in').disabled = !width || ratio >= 3.99;
  $('zoom-out').disabled = !width || ratio <= 0.34;
  document.querySelector('.stage').classList.toggle('camera-zoomed', ratio > 1.01);
}

function zoomCanvas(factor, event) {
  const svg = activeSvg();
  if (!svg) return;
  const { x, y, width, height } = svg.viewBox.baseVal;
  const nextWidth = Math.max(fittedWidth / 4, Math.min(fittedWidth * 3, width / factor));
  const actual = nextWidth / width;
  const anchor = event ? diagramPoint(event, svg.getScreenCTM().inverse()) : { x: x + width / 2, y: y + height / 2 };
  svg.setAttribute('viewBox', `${anchor.x + (x - anchor.x) * actual} ${anchor.y + (y - anchor.y) * actual} ${nextWidth} ${height * actual}`);
  refreshZoom();
  refreshSelection();
}

// 关闭面板时保留选中对象。画布已经空出的情况下，Escape 才清除选框。
function closeInspector({ clearSelection = false } = {}) {
  if (drag) return;
  propertiesOpen = false;
  hierarchyOpen = false;
  layoutOpen = false;
  $('toggle-hierarchy').setAttribute('aria-pressed', 'false');
  $('toggle-layout').setAttribute('aria-pressed', 'false');
  if (clearSelection) {
    selection = null;
    selectedNodes.clear();
    if (graph?.svg && !editor.hidden) updateDiagram();
  }
  if (graph) refreshInspector();
}

$('toggle-source').onclick = () => {
  const panel = $('source-panel');
  panel.hidden = !panel.hidden;
  $('toggle-source').setAttribute('aria-expanded', String(!panel.hidden));
};
$('toggle-hierarchy').onclick = () => {
  hierarchyOpen = !hierarchyOpen;
  $('toggle-hierarchy').setAttribute('aria-pressed', String(hierarchyOpen));
  if (graph) refreshInspector();
};
$('toggle-layout').onclick = () => {
  layoutOpen = !layoutOpen;
  $('toggle-layout').setAttribute('aria-pressed', String(layoutOpen));
  if (graph) refreshInspector();
};
$('toggle-properties').onclick = () => {
  propertiesOpen = !propertiesOpen;
  refreshInspector();
};
$('close-inspector').onclick = () => closeInspector();
$('automatic').onclick = () => showAutomatic(!editor.hidden);
$('fit').onclick = fitActive;
$('zoom-in').onclick = () => zoomCanvas(1.25);
$('zoom-out').onclick = () => zoomCanvas(0.8);
document.querySelector('.stage').addEventListener('wheel', event => {
  if (!event.ctrlKey && !event.metaKey || !activeSvg()) return;
  event.preventDefault();
  zoomCanvas(event.deltaY < 0 ? 1.12 : 1 / 1.12, event);
}, { passive: false });
$('view-menu').addEventListener('click', event => {
  if (event.target.closest('button')) $('view-menu').open = false;
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#view-menu')) $('view-menu').open = false;
});

for (const [id, property] of [['source-port', 'sourcePort'], ['target-port', 'targetPort']]) {
  const select = $(id);
  for (const [value, label] of Object.entries(ports)) select.add(new Option(label, value));
  select.onchange = () => editEdge(graph.edges.get(selection.id), property, select.value === 'auto' ? undefined : select.value);
}

$('unpin').onclick = () => {
  if (locked) return;
  delete layout.nodes[selection.id];
  const previous = capturePositions(graph);
  previous.delete(selection.id);
  updateDiagram(previous);
  fitActive();
  refreshInspector();
  showLayoutStatus();
};

$('reset-edge').onclick = () => {
  if (locked) return;
  const { from, to, arrowScale } = layout.edges[selection.id];
  if (arrowScale) layout.edges[selection.id] = { from, to, arrowScale };
  else delete layout.edges[selection.id];
  updateDiagram();
  refreshInspector();
};

$('straighten-edge').onclick = () => editEdge(graph.edges.get(selection.id), 'route', []);

// 视觉标签编辑只补丁当前显式边，Pele 重新解析确认端点、箭头与文本，再更新源码草稿。
$('edge-label-text').oninput = event => {
  $('apply-edge-label').disabled = event.target.value === event.target.dataset.applied;
};
$('apply-edge-label').onclick = () => {
  if (locked || layoutOnly) return;
  const edge = graph.edges.get(selection.id);
  const value = $('edge-label-text').value;
  try {
    const next = replaceEdgeLabel(sourceInput.value, edge.id, value);
    const parsed = parse(next).edgeById?.get(edge.id);
    if (!parsed || parsed.start !== edge.start || parsed.end !== edge.end || parsed.type !== edge.type ||
        parsed.stroke !== edge.stroke || readLabel(parsed.text).trim() !== value.trim()) {
      throw new Error('无法把文字安全地写回这条连线。可直接修改左侧源码。');
    }
    sourceInput.value = next;
    previewSource();
  } catch (error) {
    $('status').textContent = error.message;
  }
};

$('arrow-size').onchange = () => {
  const input = $('arrow-size');
  const value = input.valueAsNumber;
  if (!Number.isFinite(value) || value < 50 || value > 250) {
    refreshInspector();
    $('status').textContent = '箭头大小可设为 50% 至 250%。';
    return;
  }
  editEdge(graph.edges.get(selection.id), 'arrowScale', value === 100 ? undefined : value / 100);
};

// 校验整批尺寸后再一起应用。Pele 重新测量分组，固定位置冲突时保留上一次布局。
function setSizes(nodes, dimensions) {
  if (locked || layoutOnly) return;
  const tooSmall = nodes.find(node => Object.entries(dimensions).some(([key, value]) =>
    !Number.isFinite(value) || value + 0.005 < node.minimum[key]));
  if (tooSmall) {
    refreshInspector();
    $('status').textContent = `${tooSmall.id} 的文字需要更大的节点。`;
    return;
  }
  const previousSizes = layout.sizes;
  const previousGraph = graph;
  layout.sizes = { ...layout.sizes };
  for (const node of nodes) layout.sizes[node.id] = { ...layout.sizes[node.id], ...dimensions };
  updateDiagram(new Map());
  const conflict = graph.blocked.find(id => !previousGraph.blocked.includes(id));
  if (conflict) {
    layout.sizes = previousSizes;
    graph = previousGraph;
    updateDiagram();
    showLayoutStatus(`调整尺寸需要为 ${conflict} 留出更多空间。`);
  } else {
    fitActive();
    showLayoutStatus('已更新尺寸');
  }
  refreshInspector();
}

for (const dimension of ['width', 'height']) {
  const input = $('node-' + dimension);
  input.onchange = () => setSizes([graph.nodes.get(selection.id)], { [dimension]: input.valueAsNumber });
}

$('copy-size').onclick = () => {
  const { width, height } = graph.nodes.get(selection.id).dimensions;
  copiedSize = { width, height };
  refreshInspector();
  showLayoutStatus('已复制宽度和高度');
};
$('paste-size').onclick = () => setSizes(
  [...selectedNodes].map(id => graph.nodes.get(id)), copiedSize);

for (const button of $('match-sizes').querySelectorAll('button')) {
  button.onclick = () => {
    const nodes = [...selectedNodes].map(id => graph.nodes.get(id));
    const dimensions = {};
    for (const dimension of ['width', 'height']) {
      if (button.dataset.dimension === dimension || button.dataset.dimension === 'both') {
        dimensions[dimension] = Math.max(...nodes.map(node => node.dimensions[dimension]));
      }
    }
    setSizes(nodes, dimensions);
  };
}

// 源码输入暂停片刻就更新画布，语法错误时保留上一次有效预览。
sourceInput.oninput = event => {
  clearTimeout(sourceTimer);
  if (graph) refreshInspector();
  if (!event.isComposing) sourceTimer = setTimeout(previewSource, 180);
};
sourceInput.addEventListener('compositionend', () => {
  clearTimeout(sourceTimer);
  sourceTimer = setTimeout(previewSource, 180);
});

// 语法错误留在文本框中供修正，上一次成功生成的画面继续可用。
function previewSource() {
  clearTimeout(sourceTimer);
  if ((locked || layoutOnly) && sourceInput.value !== savedSource) {
    sourceInput.value = savedSource;
    refreshInspector();
    $('status').textContent = '当前模式只允许调整布局坐标，源码保持不变。';
    return false;
  }
  try {
    if (sourceInput.value !== appliedSource) applySource(sourceInput.value);
    sourceInput.removeAttribute('aria-invalid');
    showLayoutStatus();
    return true;
  } catch (error) {
    sourceInput.setAttribute('aria-invalid', 'true');
    $('status').textContent = error.message;
    return false;
  }
}

// 源码变化可能让已有固定坐标与当前图冲突。提示发生冲突的节点，等用户修正坐标。
function showLayoutStatus(message = '') {
  if (!layoutEditingAvailable) {
    $('status').textContent = [message, '当前 Pele 版本仅可预览原生布局'].filter(Boolean).join(' · ');
    return;
  }
  $('status').textContent = graph.blocked.length
    ? `固定位置冲突：${graph.blocked.join('、')}`
    : message || (dirty ? '未保存' : '');
}

$('simulate').onclick = () => {
  const source = sourceInput.value.trimEnd();
  if (!graph.nodes.has('instance_manager') && !source.includes('instance_manager') && graph.nodes.has('dispatcher')) {
    const worker = /^([ \t]+worker_b\["Worker B"\])[ \t]*$/m;
    const declaration = 'instance_manager["Instance Manager"]';
    sourceInput.value = graph.model.subgraphLookup.get('pool')?.nodes.includes('worker_b') && worker.test(source)
      ? source.replace(worker, `$1\n            ${declaration}`) + '\n    dispatcher manage@--> instance_manager\n'
      : source + `\n    dispatcher manage@--> ${declaration}\n`;
  }
  previewSource();
};

// 独立工作台只写有变化的文件。内嵌模式将完整快照交回 Markdown 宿主。
async function saveFile(path, content, type) {
  const response = await fetch(path + apiQuery, { method: 'PUT', headers: { 'Content-Type': type }, body: content });
  if (!response.ok) throw new Error(await response.text());
}

async function saveDocument() {
  clearTimeout(autoSaveTimer);
  if (pendingSave) return pendingSave;
  if (!graph || !previewSource() || !dirty || graph.blocked.length) return;
  pendingSave = persistDocument();
  await pendingSave;
  pendingSave = undefined;
}

/** 单次提交保存快照；保存期间继续编辑的内容保持 dirty，成功后再提交下一版。 */
async function persistDocument() {
  const draft = appliedSource;
  // 文本框使用 LF。保留宿主传入的原文和常用的 CRLF 文件格式。
  const source = draft === savedSource ? savedSourceText
    : savedSourceText.includes('\r\n') ? draft.replace(/\n/g, '\r\n') : draft;
  const snapshot = { source, layout: matchingLayout(layout, graph) };
  saving = true;
  saveError = '';
  saveButton.textContent = '保存中';
  refreshInspector();
  $('status').textContent = '';
  let failure;
  try {
    if (host) {
      await host.save(snapshot);
      savedSource = draft;
      savedSourceText = snapshot.source;
      savedLayout = snapshot.layout;
    } else {
      if (draft !== savedSource) {
        await saveFile('/api/source', snapshot.source, 'text/plain');
        savedSource = draft;
        savedSourceText = snapshot.source;
      }
      if (JSON.stringify(snapshot.layout) !== JSON.stringify(savedLayout)) {
        await saveFile('/api/layout', JSON.stringify(snapshot.layout), 'application/json');
        savedLayout = snapshot.layout;
      }
    }
  } catch (error) {
    failure = error.message;
  } finally {
    saving = false;
    saveError = failure || '';
    saveButton.textContent = '保存';
    refreshInspector();
    showLayoutStatus(failure || (dirty ? '' : '已保存'));
    // 失败等待用户重试或下一次编辑，不重复调用宿主持久化。
    if (failure) clearTimeout(autoSaveTimer);
  }
}

/** 切换文档前等到所有修改提交完成，失败时保留原画板供重试。 */
async function flush() {
  if (drag && drag.type !== 'pan') throw new Error('拖动尚未结束，请松开指针后再切换文档。');
  do {
    await saveDocument();
    if (saveError) throw new Error(saveError);
    if (dirty && (sourceInput.value !== appliedSource || graph?.blocked.length)) throw new Error('当前图表有无效输入或布局冲突，尚未保存。');
  } while (dirty);
}

saveButton.onclick = () => { void saveDocument(); };
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    saveDocument();
  }
  if (event.key === 'Escape') {
    if ($('view-menu').open) $('view-menu').open = false;
    else closeInspector({ clearSelection: $('inspector-panel').hidden });
  }
  if (event.code === 'Space' && !event.target.closest('input, textarea, select, button, summary, a, [contenteditable]')) {
    spacePressed = true;
    event.preventDefault();
  }
});
document.addEventListener('keyup', event => { if (event.code === 'Space') spacePressed = false; });
window.addEventListener('blur', () => { spacePressed = false; });
window.addEventListener('beforeunload', event => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

// 校验外部快照后再替换画板，切换文档时从该块自己的布局开始。
function loadDocument({ source, layout: incoming = { version: 1, nodes: {}, edges: {} } }) {
  if (saving) throw new Error('当前图表正在保存。');
  if (typeof source !== 'string') throw new Error('图表源码需要是文本。');
  const editorSource = source.replace(/\r\n?/g, '\n');
  const model = parseFlowchart(editorSource);
  if (incoming?.version !== 1 || !incoming.nodes || !incoming.edges) {
    throw new Error('布局文件需要 version 1、nodes 和 edges。');
  }
  clearTimeout(sourceTimer);
  clearTimeout(autoSaveTimer);
  saveError = '';
  selection = null;
  selectedNodes.clear();
  savedSource = editorSource;
  savedSourceText = source;
  layout = structuredClone(incoming);
  sourceInput.value = editorSource;
  sourceInput.removeAttribute('aria-invalid');
  savedLayout = incoming;
  applySource(editorSource, { reset: true, model });
  showLayoutStatus();
}

if (embedded) {
  $('simulate').hidden = true;
  $('toggle-layout').hidden = true;
  $('source-path').textContent = 'Markdown 代码块';
  if (window.parent === window || !params.get('parentOrigin')) {
    $('status').textContent = '等待 Markdown 宿主连接';
  } else {
    host = await connectHost(params.get('parentOrigin'), loadDocument, { setLocked, flush });
    host.start();
  }
} else {
  try {
    $('diagram-title').textContent = diagramId === 'worker-regions' ? 'Worker Region' : '分层架构';
    $('simulate').hidden = diagramId !== 'architecture';
    document.querySelector(`.examples a[href="${diagramId === 'architecture' ? '/' : '/?diagram=worker-regions'}"]`)
      ?.setAttribute('aria-current', 'page');
    $('source-path').textContent = `diagrams/${diagramId}.mmd`;
    $('layout-path').textContent = `.pele/${diagramId}.layout.json`;
    const response = await fetch('/api/diagram' + apiQuery);
    if (!response.ok) throw new Error(await response.text());
    loadDocument(await response.json());
  } catch (error) {
    $('status').textContent = error.message;
    $('simulate').disabled = true;
  }
}
