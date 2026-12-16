// 每个轴独立吸附。参考对象越近，越容易在不同对象之间选出稳定的对齐目标。
export function snapNode(graph, node, position, options) {
  const { enter, release, nearby, axes = ['x', 'y'] } = options;
  const result = { position: { ...position }, targets: [], held: {} };
  const others = node.siblings.filter(other => other !== node);
  // 叶节点可以对齐到其它分组中的叶节点。分组自己只和同层分组对齐。
  const references = node.group ? others.filter(other => other.group)
    : [...graph.nodes.values()].filter(other => other !== node && !other.group);
  for (const axis of axes) {
    const cross = axis === 'x' ? 'y' : 'x';
    const size = axis === 'x' ? 'width' : 'height';
    const crossSize = cross === 'x' ? 'width' : 'height';
    const half = node[size] / 2;
    const targets = [];
    for (const other of references) {
      const fixed = other.position[cross];
      const gap = Math.max(0, Math.abs(position[cross] - fixed) - (other[crossSize] + node[crossSize]) / 2);
      // 远处对象只参与延长已经命中的线，避免从画布另一端突然把节点拉过去。
      const referenceOnly = gap > nearby;
      // 边缘也可以对到另一个节点的中心。不同大小的节点常用这种对齐方式。
      for (const fixedSide of [0, -1, 1]) {
        const anchor = other.position[axis] + fixedSide * other[size] / 2;
        for (const movingSide of [0, -1, 1]) {
          // 等宽或等高时，已有两条边线说明对齐。省去穿过节点文字的中心线。
          const equalCenters = fixedSide === 0 && movingSide === 0 && Math.abs(other[size] - node[size]) < 0.01;
          targets.push({
            coordinate: anchor - movingSide * half,
            referenceOnly,
            guides: final => equalCenters ? [] : [guide(axis, anchor,
              Math.min(final[cross] - node[crossSize] / 2, fixed - other[crossSize] / 2),
              Math.max(final[cross] + node[crossSize] / 2, fixed + other[crossSize] / 2))],
            bias: (fixedSide === movingSide ? 0 : enter * 0.2) + (gap / nearby) * enter * 0.35,
          });
        }
      }
    }

    // 对齐一条边两端的端口，便于把由 Pele 保留的偏移端口排成直线。
    for (const edge of graph.edges.values()) {
      if (edge.start !== node.id && edge.end !== node.id) continue;
      const endpoints = graph.anchors.get(edge.id);
      if (!endpoints) continue;
      const [moving, fixed] = edge.start === node.id ? endpoints : [...endpoints].reverse();
      if (moving.axis !== cross || fixed.axis !== cross) continue;
      targets.push({
        coordinate: fixed[axis] - (moving[axis] - node.position[axis]),
        guides: final => [guide(axis, fixed[axis], moving[cross] + final[cross] - node.position[cross], fixed[cross])],
      });
    }

    targets.push(...spacingTargets(others, node, result.position, axis, cross, size, release));
    applyNearest(result, axis, targets, options);
  }
  addAlignedSpacing(result, node, others, references, release);
  return collectGuides(result);
}

// 节点中心或同名边缘贴近时，将其视为同行或同列。
function sharesRow(other, node, position, cross, crossSize, tolerance) {
  return [0, -1, 1].some(side =>
    Math.abs(other.position[cross] - position[cross] + side * (other[crossSize] - node[crossSize]) / 2) <= tolerance);
}

// 给同一行或列的三个节点显示两段等距标记。节点可以位于两者之间或外侧。
function spacingTargets(others, node, position, axis, cross, size, tolerance) {
  const crossSize = cross === 'x' ? 'width' : 'height';
  const half = node[size] / 2;
  const row = others.filter(other => sharesRow(other, node, position, cross, crossSize, tolerance))
    .sort((a, b) => a.position[axis] - b.position[axis]);
  const targets = [];
  for (let i = 1; i < row.length; i++) {
    const first = row[i - 1];
    const last = row[i];
    const firstMin = first.position[axis] - first[size] / 2;
    const firstMax = first.position[axis] + first[size] / 2;
    const lastMin = last.position[axis] - last[size] / 2;
    const lastMax = last.position[axis] + last[size] / 2;
    const gap = lastMin - firstMax;
    if (gap < 6) continue;
    // 线段放在真实的边缘间隔内，宽度不同的节点也按可见空隙等距。
    function distance(start, end, final) {
      const low = Math.max(final[cross] - node[crossSize] / 2,
        first.position[cross] - first[crossSize] / 2, last.position[cross] - last[crossSize] / 2);
      const high = Math.min(final[cross] + node[crossSize] / 2,
        first.position[cross] + first[crossSize] / 2, last.position[cross] + last[crossSize] / 2);
      return { axis: cross, coordinate: (low + high) / 2, start, end, spacing: true };
    }
    const left = firstMin - gap - half;
    const right = lastMax + gap + half;
    // 已有对象夹在两段间距里时，不能拿被隔开的节点当作相邻对象。
    if (i < 2 || row[i - 2].position[axis] + row[i - 2][size] / 2 <= left - half) {
      targets.push({ coordinate: left, guides: final => [distance(left + half, firstMin, final), distance(firstMax, lastMin, final)] });
    }
    if (i + 1 === row.length || row[i + 1].position[axis] - row[i + 1][size] / 2 >= right + half) {
      targets.push({ coordinate: right, guides: final => [distance(firstMax, lastMin, final), distance(lastMax, right - half, final)] });
    }
    if (gap >= node[size] + 12) {
      const middle = (firstMax + lastMin) / 2;
      targets.push({
        coordinate: middle,
        guides: final => [distance(firstMax, middle - half, final), distance(middle + half, lastMin, final)],
      });
    }
  }
  return targets;
}

// 同一行跨过多个分组时，分别标出每组内部重复的间距。组与组之间的空白不计入等距。
function addAlignedSpacing(result, node, siblings, references, tolerance) {
  const { position, held, targets } = result;
  for (const axis of ['x', 'y']) {
    const cross = axis === 'x' ? 'y' : 'x';
    if (held[axis] === undefined && held[cross] === undefined) continue;
    const size = axis === 'x' ? 'width' : 'height';
    const crossSize = cross === 'x' ? 'width' : 'height';
    const matches = spacingTargets(siblings, node, position, axis, cross, size, tolerance)
      .filter(target => Math.abs(target.coordinate - position[axis]) < 0.01);
    if (!matches.length) continue;
    targets.push(...matches);
    const lengths = matches.flatMap(target => target.guides(position)).map(item => item.end - item.start);
    const groups = Map.groupBy(references.filter(other => other.parent !== node.parent &&
      sharesRow(other, node, position, cross, crossSize, 0.01)), other => other.parent);
    const guides = [];
    for (const group of groups.values()) {
      group.sort((a, b) => a.position[axis] - b.position[axis]);
      for (let i = 1; i < group.length; i++) {
        const first = group[i - 1];
        const last = group[i];
        const start = first.position[axis] + first[size] / 2;
        const end = last.position[axis] - last[size] / 2;
        if (!lengths.some(length => Math.abs(length - (end - start)) < 0.01)) continue;
        const coordinate = (first.position[cross] + last.position[cross]) / 2;
        guides.push({ axis: cross, coordinate, start, end, spacing: true });
      }
    }
    if (guides.length) targets.push({ guides: () => guides });
  }
}

// 拐点对齐到边的两端。在端口已经对齐时，操作只需瞄准这一条参考线。
export function snapBend(endpoints, position, options) {
  const result = { position: { ...position }, targets: [], held: {} };
  for (const axis of options.axes ?? ['x', 'y']) {
    const cross = axis === 'x' ? 'y' : 'x';
    const targets = endpoints.map(point => ({
      coordinate: point[axis],
      guides: final => [guide(axis, point[axis], final[cross], point[cross])],
    }));
    if (Math.abs(endpoints[0][axis] - endpoints[1][axis]) < 0.001) {
      targets.unshift({
        coordinate: endpoints[0][axis],
        guides: final => {
          const values = [final[cross], ...endpoints.map(point => point[cross])];
          return [guide(axis, endpoints[0][axis], Math.min(...values), Math.max(...values))];
        },
      });
    }
    applyNearest(result, axis, targets, options);
  }
  return collectGuides(result);
}

// 线段只沿法向移动，吸到相邻折线或端口的同一坐标时可以消掉台阶。
export function snapSegment(route, index, position, axis, options) {
  const along = axis === 'x' ? 'y' : 'x';
  const start = route[index];
  const end = route[index + 1];
  const result = { position: { ...position }, targets: [], held: {} };
  const references = route.filter((_, i) => i !== index && i !== index + 1 || i === 0 || i === route.length - 1);
  const targets = references.map(point => ({
    coordinate: point[axis],
    guides: () => [guide(axis, point[axis], Math.min(start[along], end[along], point[along]),
      Math.max(start[along], end[along], point[along]))],
  }));
  applyNearest(result, axis, targets, options);
  return collectGuides(result);
}

// 吸附和脱离使用不同距离。拖过参考线附近时，优先留在已经吸住的同一条线上。
function applyNearest(result, axis, targets, { enter, release, held }) {
  const position = result.position[axis];
  const previous = held?.[axis];
  let closest = Math.abs(position - previous) <= release
    ? targets.find(target => !target.referenceOnly && Math.abs(target.coordinate - previous) < 0.01)
    : undefined;
  let score = Infinity;
  if (!closest) {
    for (const target of targets) {
      if (target.referenceOnly) continue;
      const delta = Math.abs(target.coordinate - position);
      const candidate = delta + (target.bias ?? 0);
      if (delta > enter || candidate >= score) continue;
      closest = target;
      score = candidate;
    }
  }
  if (closest) {
    result.position[axis] = closest.coordinate;
    result.held[axis] = closest.coordinate;
    result.targets.push(...targets.filter(target => Math.abs(target.coordinate - closest.coordinate) < 0.01));
  }
}

// 落点一致时合并同轴线段，同时保留已经对齐的其他边和两段等距标记。
function collectGuides({ position, held, targets }) {
  const lines = new Map();
  for (const target of targets) {
    for (const item of target.guides(position)) {
      const key = JSON.stringify([item.axis, Math.round(item.coordinate * 100), item.spacing ? item.start : null, item.spacing ? item.end : null]);
      const prior = lines.get(key);
      if (prior) {
        prior.start = Math.min(prior.start, item.start);
        prior.end = Math.max(prior.end, item.end);
      } else lines.set(key, item);
    }
  }
  return { position, held, guides: [...lines.values()] };
}
// 参考线略微延伸到被比较的对象外面。
function guide(axis, coordinate, a, b) {
  return { axis, coordinate, start: Math.min(a, b) - 12, end: Math.max(a, b) + 12 };
}

// 参考线仅存在于拖动界面，不进入 Pele 或布局文件。
export function showGuides(svg, guides) {
  svg.querySelector('.snap-guides')?.remove();
  if (guides.length === 0) return;
  const layer = document.createElementNS(svg.namespaceURI, 'g');
  layer.classList.add('snap-guides');
  layer.setAttribute('aria-hidden', 'true');
  for (const { axis, coordinate, start, end, spacing } of guides) {
    const [x1, y1, x2, y2] = axis === 'x'
      ? [coordinate, start, coordinate, end]
      : [start, coordinate, end, coordinate];
    const path = document.createElementNS(svg.namespaceURI, 'path');
    let d = `M${x1} ${y1}L${x2} ${y2}`;
    if (spacing) {
      d += axis === 'x'
        ? `M${x1 - 4} ${y1}h8 M${x2 - 4} ${y2}h8`
        : `M${x1} ${y1 - 4}v8 M${x2} ${y2 - 4}v8`;
      path.classList.add('spacing-guide');
    }
    path.setAttribute('d', d);
    layer.append(path);
  }
  svg.append(layer);
}
