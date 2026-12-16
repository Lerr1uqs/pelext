const epsilon = 0.01;

// 路径点用图纸坐标表示。删除重复点和同一直线上的转折后，每个线段只保留一个触点。
export function compactRoute(points) {
  const route = [];
  for (const point of points) {
    const last = route.at(-1);
    if (last && Math.abs(point.x - last.x) < epsilon && Math.abs(point.y - last.y) < epsilon) continue;
    const before = route.at(-2);
    if (before && ['x', 'y'].some(axis =>
      Math.abs(before[axis] - last[axis]) < epsilon && Math.abs(point[axis] - last[axis]) < epsilon)) {
      route.pop();
    }
    route.push(point);
  }
  return route;
}

// 从 Pele 的走线还原直角拐点。step、stepBefore、stepAfter 的折转位置与原生路径一致。
export function orthogonalPoints(points, curve) {
  const result = [];
  for (const point of points) {
    const last = result.at(-1);
    if (last && Math.abs(last.x - point.x) >= epsilon && Math.abs(last.y - point.y) >= epsilon) {
      const axis = point.axis === 'y' ? 'y' : 'x';
      const cross = axis === 'x' ? 'y' : 'x';
      const at = curve === 'stepBefore' ? last[axis] : curve === 'stepAfter' ? point[axis] : (last[axis] + point[axis]) / 2;
      result.push({ [axis]: at, [cross]: last[cross] }, { [axis]: at, [cross]: point[cross] });
    }
    result.push({ x: point.x, y: point.y });
  }
  return compactRoute(result);
}

// 线段沿垂直方向移动。首尾段移动时从端口引出一小段，保持箭头贴在原节点上。
export function moveSegment(points, index, coordinate) {
  const start = points[index];
  const end = points[index + 1];
  const along = Math.abs(start.y - end.y) < epsilon ? 'x' : 'y';
  const across = along === 'x' ? 'y' : 'x';
  if (Math.abs(start[across] - coordinate) < epsilon) return points;
  const lead = Math.min(16, Math.abs(end[along] - start[along]) / 3);
  const direction = Math.sign(end[along] - start[along]);
  const from = { ...start, [across]: coordinate };
  const to = { ...end, [across]: coordinate };
  const prefix = points.slice(0, index);
  const suffix = points.slice(index + 2);
  if (index === 0) {
    from[along] += direction * lead;
    prefix.push(start, { ...from, [across]: start[across] });
  }
  if (index === points.length - 2) {
    to[along] -= direction * lead;
    suffix.unshift({ ...to, [across]: end[across] }, end);
  }
  return compactRoute([...prefix, from, to, ...suffix]);
}

// 节点随后被拖动时，用端口的出入方向接回保存的拐点。
export function attachRoute(start, end, interior) {
  const points = [start.point];
  if (interior.length === 0) {
    points.push(...orthogonalPoints([start.outside, { ...end.outside, axis: end.point.axis }, end.point]));
  } else {
    const first = interior[0];
    const last = interior.at(-1);
    const startAxis = start.point.axis;
    const endAxis = end.point.axis;
    points.push({ ...start.point, [startAxis]: first[startAxis] }, ...interior);
    points.push({ ...end.point, [endAxis]: last[endAxis] }, end.point);
  }
  return withAxes(orthogonalPoints(points));
}

// 直角走线复用 Pele 的点格式，箭头和转角仍由渲染器绘制。
function withAxes(points) {
  return points.map((point, index, route) => {
    const neighbor = index === 0 ? route[1] : route[index - 1];
    return { ...point, axis: neighbor && Math.abs(point.y - neighbor.y) < epsilon ? 'x' : 'y' };
  });
}

// 优先保留原走线。碰到节点时，在节点四周找一条短的直角绕行，保留指定端口和箭头方向。
export function detourRoute(points, curve, start, end, boxes) {
  const intersects = route => route.some((point, i) => {
    if (!i) return false;
    const previous = route[i - 1];
    if (Math.abs(previous.y - point.y) < epsilon) {
      return boxes.some(box => point.y > box.top + epsilon && point.y < box.bottom - epsilon &&
        Math.max(previous.x, point.x) > box.left + epsilon && Math.min(previous.x, point.x) < box.right - epsilon);
    }
    return boxes.some(box => point.x > box.left + epsilon && point.x < box.right - epsilon &&
      Math.max(previous.y, point.y) > box.top + epsilon && Math.min(previous.y, point.y) < box.bottom - epsilon);
  });
  if (!intersects(orthogonalPoints(points, curve))) return undefined;

  const a = start.outside;
  const b = end.outside;
  // 两个出入口之间尝试水平和垂直走廊。边界留空，给 Pele 绘制的圆角腾出余量。
  const xChannels = new Set([a.x, b.x, (a.x + b.x) / 2]);
  const yChannels = new Set([a.y, b.y, (a.y + b.y) / 2]);
  for (const box of boxes) {
    xChannels.add(box.left - 16).add(box.right + 16);
    yChannels.add(box.top - 16).add(box.bottom + 16);
  }
  const candidates = [
    ...[...xChannels].map(x => [{ x, y: a.y }, { x, y: b.y }]),
    ...[...yChannels].map(y => [{ x: a.x, y }, { x: b.x, y }]),
  ];
  let best;
  let bestScore = Infinity;
  for (const corners of candidates) {
    const route = compactRoute([start.point, a, ...corners, b, end.point]);
    if (intersects(route)) continue;
    const distance = route.reduce((sum, point, i) => i
      ? sum + Math.abs(point.x - route[i - 1].x) + Math.abs(point.y - route[i - 1].y)
      : sum, 0);
    const score = distance + route.length * 12;
    if (score < bestScore) {
      bestScore = score;
      best = route;
    }
  }
  return best && withAxes(best);
}
