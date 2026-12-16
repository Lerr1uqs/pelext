import { attachRoute, detourRoute, orthogonalPoints } from './routes.js';

// 按父级保存局部坐标。整组移动时，子项和组内拐点沿用原来的相对位置。
export function relativePosition(position, parent) {
  return parent ? { x: position.x - parent.position.x, y: position.y - parent.position.y, parent: parent.id } : { ...position };
}

// 同一 ID 被改挂到另一组后，旧坐标失去参照系，交给 Pele 重新放置。
export function capturePositions(graph) {
  return new Map([...graph.nodes.values()].map(node => [node.id, relativePosition(node.position, node.parent)]));
}

// 拐点使用两端共同所属的最内层分组作为参照系。
export function sharedGroup(source, target) {
  const scopes = new Set();
  for (let scope = source.parent; scope; scope = scope.parent) scopes.add(scope);
  for (let scope = target.parent; scope; scope = scope.parent) {
    if (scopes.has(scope)) return scope;
  }
  return undefined;
}

// 将保存的局部坐标还原为图纸坐标。根节点沿用原有的绝对坐标格式。
function worldPosition(position, parent) {
  return parent ? { x: position.x + parent.position.x, y: position.y + parent.position.y } : { x: position.x, y: position.y };
}

// 位置只受分组边界和同层间距约束。箭头方向由连接端点决定。
export function movementIssue(node, position) {
  const parent = node.parent;
  if (parent) {
    const dx = position.x - parent.position.x;
    const dy = position.y - parent.position.y;
    const nativeTop = node.base.y - parent.base.y - node.height / 2 + parent.height / 2;
    const nativeBottom = parent.height / 2 - (node.base.y - parent.base.y + node.height / 2);
    const nativeSide = (parent.width - node.width) / 2 - Math.abs(node.base.x - parent.base.x);
    const fuzz = 0.01;
    if (Math.abs(dx) + node.width / 2 > parent.width / 2 - Math.min(nativeSide, 6) + fuzz ||
        dy - node.height / 2 < -parent.height / 2 + Math.min(nativeTop, parent.titleInset) - fuzz ||
        dy + node.height / 2 > parent.height / 2 - Math.min(nativeBottom, 6) + fuzz) {
      return '请把对象留在所属分组内。';
    }
  }

  if (node.siblings.some(other => other !== node &&
      Math.abs(position.x - other.position.x) < (node.width + other.width) / 2 + 6 &&
      Math.abs(position.y - other.position.y) < (node.height + other.height) / 2 + 6)) {
    return '同层对象需要留出间距。';
  }
  return '';
}

// 把 Pele 的扁平布局数据接成层级树。分组大小由原生布局计算，人工编辑只平移。
export function applyLayout({ nodes: geometryNodes, edges, direction }, layout, previous) {
  const nodes = new Map(geometryNodes.map(item => {
    const base = { x: item.x, y: item.y };
    const stored = Object.hasOwn(layout.nodes, item.id) ? layout.nodes[item.id] : undefined;
    const pinned = stored && stored.parent === item.parentId ? stored : undefined;
    const prior = previous.get(item.id);
    const preferred = pinned ?? (prior?.parent === item.parentId ? prior : undefined);
    return [item.id, { ...item, base, children: [], preferred, pinned, position: base }];
  }));
  const roots = [];
  for (const node of nodes.values()) {
    node.parent = nodes.get(node.parentId);
    node.siblings = node.parent?.children ?? roots;
    node.siblings.push(node);
  }
  const axisOf = dir => dir === 'LR' || dir === 'RL' ? 'x' : 'y';
  const axis = axisOf(direction);

  // 总是先定位父框，再把组内局部坐标投影到同一个图纸坐标系。
  const ordered = [];
  function place(node) {
    ordered.push(node);
    node.flowDirection = node.direction ?? node.parent?.flowDirection ?? direction;
    const fallback = { x: node.base.x - (node.parent?.base.x ?? 0), y: node.base.y - (node.parent?.base.y ?? 0) };
    node.position = worldPosition(node.preferred ?? fallback, node.parent);
    node.children.forEach(place);
  }
  roots.forEach(place);
  const links = edges.map(edge => {
    const source = nodes.get(edge.start);
    const target = nodes.get(edge.end);
    const scope = sharedGroup(source, target);
    const stored = Object.hasOwn(layout.edges, edge.id) ? layout.edges[edge.id] : undefined;
    const saved = edge.isUserDefinedId && edge.start !== edge.end &&
      stored?.from === edge.start && stored.to === edge.end ? stored : undefined;
    return { edge, source, target, scope, saved };
  });
  const graph = { nodes, roots, direction, blocked: [], anchors: new Map(), bends: new Map(), routes: new Map(), detours: new Set() };

  // 只对新增的根节点沿主方向的垂直轴腾位置。子图已有 Pele 分配的内框。
  const crossAxis = axis === 'x' ? 'y' : 'x';
  for (const node of roots) {
    if (node.preferred || previous.size === 0) continue;
    const step = (axis === 'x' ? node.height : node.width) + 16;
    let position = node.position;
    while (movementIssue(node, position)) position = { ...position, [crossAxis]: position[crossAxis] + step };
    translate(node, position);
  }

  if (ordered.some(node => node.preferred && movementIssue(node, node.position))) {
    // 当新 DSL 改变层级或间距时，从原生布局出发逐项恢复合法的覆盖。
    for (const node of ordered) node.position = node.base;
    function restore(siblings) {
      const priority = siblings.toSorted((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
      for (const node of priority) {
        if (!node.preferred) continue;
        const position = worldPosition(node.preferred, node.parent);
        if (!movementIssue(node, position)) translate(node, position);
        else if (node.pinned) graph.blocked.push(node.id);
      }
      for (const node of siblings) restore(node.children);
    }
    restore(roots);
  }

  for (const item of geometryNodes) Object.assign(item, nodes.get(item.id).position);
  const moved = ordered.some(node => node.position.x !== node.base.x || node.position.y !== node.base.y);
  const nodeBoxes = ordered.filter(node => !node.group).map(bounds);
  for (const { edge, source, target, scope, saved } of links) {
    let override;
    if (saved) {
      const bend = saved.bend && saved.bend.parent === scope?.id ? worldPosition(saved.bend, scope) : undefined;
      const route = saved.route && saved.route.parent === scope?.id
        ? saved.route.points.map(point => worldPosition(point, scope))
        : undefined;
      if (bend) graph.bends.set(edge.id, bend);
      if (route || bend || saved.sourcePort || saved.targetPort) override = { ...saved, bend, route };
    }
    const from = edge.points[0];
    const to = edge.points.at(-1);
    reroute(edge, source, target, override, axisOf(scope?.flowDirection ?? direction));
    if (edge.start !== edge.end && edge.points.length >= 2) {
      if (moved || override) {
        const start = endpoint(source, from, override?.sourcePort, override?.sourceOffset);
        const end = endpoint(target, to, override?.targetPort, override?.targetOffset);
        const groupBoxes = [source, target].filter(node => node.group).map(bounds);
        const obstacles = nodeBoxes.concat(groupBoxes);
        const detour = detourRoute(edge.points, edge.curve, start, end, obstacles);
        if (detour) {
          edge.points = detour;
          positionRouteLabel(edge, obstacles);
          graph.bends.delete(edge.id);
          graph.detours.add(edge.id);
        }
      }
      graph.anchors.set(edge.id, [edge.points[0], edge.points.at(-1)]);
      graph.routes.set(edge.id, orthogonalPoints(edge.points, edge.curve));
    }
  }
  return graph;
}

// 走线经过分组时允许穿过组框。只有作为端点的分组才按障碍物处理。
function bounds(node) {
  const { x, y } = node.position;
  return { left: x - node.width / 2, right: x + node.width / 2, top: y - node.height / 2, bottom: y + node.height / 2 };
}

// 位移不改变组的尺寸，所有后代共享当前分组的位移量。
function translate(node, position) {
  const dx = position.x - node.position.x;
  const dy = position.y - node.position.y;
  node.position = position;
  for (const child of node.children) translate(child, { x: child.position.x + dx, y: child.position.y + dy });
}

// 原生位置未变时保留原生路由。两端一起平移时，整条路由和标签也一起平移。
function reroute(edge, source, target, override, axis) {
  const dx = source.position.x - source.base.x;
  const dy = source.position.y - source.base.y;
  if (!override && dx === target.position.x - target.base.x && dy === target.position.y - target.base.y) {
    if (dx || dy) {
      edge.points = edge.points.map(({ x, y, axis }) => ({ x: x + dx, y: y + dy, axis }));
      edge.label.x += dx;
      edge.label.y += dy;
    }
    return;
  }
  if (edge.points.length < 2) return;

  const start = endpoint(source, edge.points[0], override?.sourcePort, override?.sourceOffset);
  const end = endpoint(target, edge.points.at(-1), override?.targetPort, override?.targetOffset);
  if (override?.route) {
    edge.points = attachRoute(start, end, override.route);
    positionRouteLabel(edge);
    return;
  }
  const middle = override?.bend;
  // 两端都走上下端口且拐点对齐起点时，直接生成水平主段，避免台阶插值再补一折。
  const directTurn = middle && start.point.axis === 'y' && end.point.axis === 'y' &&
    Math.abs(middle.x - start.point.x) < 0.01 &&
    Math.sign(middle.y - end.point.y) === Math.sign(end.outside.y - end.point.y) &&
    Math.abs(middle.y - end.point.y) >= 16;
  if (directTurn) end.outside.y = middle.y;
  // 提供走线意图，曲线、裁边和箭头仍由 Pele 推导。
  edge.points = [start.point, { ...start.outside, axis: start.point.axis }];
  if (middle) edge.points.push({ ...middle, axis });
  edge.points.push({ ...end.outside, axis }, end.point);
  const vertical = !middle && Math.abs(start.point.x - end.point.x) < 0.01;
  const labelX = directTurn ? (middle.x + end.outside.x) / 2 : middle?.x ?? (start.outside.x + end.outside.x) / 2;
  edge.label.x = labelX + (vertical ? edge.label.width / 2 + 8 : 0);
  edge.label.y = (middle?.y ?? (start.outside.y + end.outside.y) / 2) - (vertical ? 0 : edge.label.height / 2 + 4);
}

// 标签优先跟随较长的线段。自动绕行后选择没有被节点挡住的一侧。
function positionRouteLabel(edge, obstacles = []) {
  const { width, height } = edge.label;
  const candidates = [];
  for (let i = 1; i < edge.points.length; i++) {
    const start = edge.points[i - 1];
    const end = edge.points[i];
    const dx = Math.abs(end.x - start.x);
    const dy = Math.abs(end.y - start.y);
    const x = (start.x + end.x) / 2;
    const y = (start.y + end.y) / 2;
    const offsets = dy > dx ? { x: width / 2 + 8, y: 0 } : { x: 0, y: -height / 2 - 4 };
    for (const side of [1, -1]) {
      candidates.push({ x: x + side * offsets.x, y: y + side * offsets.y, length: dx + dy });
    }
  }
  candidates.sort((a, b) => b.length - a.length);
  const chosen = candidates.find(({ x, y }) => !obstacles.some(box =>
    x + width / 2 > box.left && x - width / 2 < box.right &&
    y + height / 2 > box.top && y - height / 2 < box.bottom)) ?? candidates[0];
  if (chosen) {
    edge.label.x = chosen.x;
    edge.label.y = chosen.y;
  }
}

// 默认沿用原生端口及其沿边偏移。指定端口时使用该侧中点，Pele 随后裁到真实形状轮廓。
function endpoint(node, original, side, offset = 0) {
  const halfWidth = node.width / 2;
  const halfHeight = node.height / 2;
  let x = original.x - node.base.x;
  let y = original.y - node.base.y;
  if (side) {
    x = side === 'left' ? -halfWidth : side === 'right' ? halfWidth : Math.max(-halfWidth + 5, Math.min(halfWidth - 5, offset));
    y = side === 'top' ? -halfHeight : side === 'bottom' ? halfHeight : Math.max(-halfHeight + 5, Math.min(halfHeight - 5, offset));
  }
  const vertical = Math.abs(Math.abs(y) - halfHeight) < 0.5;
  const point = { x: node.position.x + x, y: node.position.y + y, axis: vertical ? 'y' : 'x' };
  return {
    point,
    outside: { x: point.x + (vertical ? 0 : Math.sign(x) * 16), y: point.y + (vertical ? Math.sign(y) * 16 : 0) },
  };
}
