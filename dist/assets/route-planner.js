const RoutePlanner = (() => {
  const width = 36;
  const height = 24;
  const cellSize = 10;
  const cameraRadius = 20;
  const start = { x: 2, y: 20 };
  const goal = { x: 33, y: 3 };
  const obstacles = [
    { x: 9, y: 6, width: 3, height: 5, name: 'Лесополоса' },
    { x: 17, y: 13, width: 4, height: 4, name: 'Постройка' },
    { x: 27, y: 7, width: 3, height: 4, name: 'Водоём' },
  ];
  const waypointLimit = 12;
  const customExample = [
    { x: 5, y: 5 }, { x: 13, y: 5 }, { x: 13, y: 18 },
    { x: 24, y: 18 }, { x: 24, y: 5 }, { x: 31, y: 17 },
  ];

  const index = ({ x, y }) => y * width + x;
  const coordinates = (id) => ({ x: id % width, y: Math.floor(id / width) });
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const sameCell = (a, b) => a.x === b.x && a.y === b.y;
  const cells = Array.from({ length: width * height }, (_, id) => coordinates(id));

  function isOpen({ x, y }) {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < width && y >= 0 && y < height
      && !obstacles.some((box) => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height);
  }

  const openCells = cells.filter(isOpen);
  const moves = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];

  function shortestPath(from, to) {
    if (!isOpen(from) || !isOpen(to)) return null;
    const origin = index(from);
    const destination = index(to);
    const frontier = new Set([origin]);
    const previous = new Int32Array(cells.length).fill(-1);
    const cost = new Float64Array(cells.length).fill(Infinity);
    cost[origin] = 0;

    // Euclidean distance is a lower bound for the eight-neighbor movement cost.
    while (frontier.size) {
      let current;
      let best = Infinity;
      for (const id of frontier) {
        const estimate = cost[id] + distance(cells[id], to);
        if (estimate < best) {
          current = id;
          best = estimate;
        }
      }
      if (current === destination) {
        const path = [];
        for (let id = destination; id !== -1; id = previous[id]) path.push(cells[id]);
        return path.reverse();
      }

      frontier.delete(current);
      const { x, y } = cells[current];
      for (const [dx, dy] of moves) {
        const next = { x: x + dx, y: y + dy };
        if (!isOpen(next)) continue;
        // A diagonal move cannot cut across the corner of a blocked cell.
        if (dx && dy && (!isOpen({ x: x + dx, y }) || !isOpen({ x, y: y + dy }))) continue;
        const nextId = index(next);
        const candidate = cost[current] + Math.hypot(dx, dy);
        if (candidate >= cost[nextId]) continue;
        cost[nextId] = candidate;
        previous[nextId] = current;
        frontier.add(nextId);
      }
    }
    return null;
  }

  function loopWaypoints(pointAtAngle) {
    return Array.from({ length: 25 }, (_, step) => {
      const desired = pointAtAngle(step * Math.PI / 12);
      const point = { x: Math.round(desired.x), y: Math.round(desired.y) };
      if (isOpen(point)) return point;
      return openCells.reduce((nearest, cell) => distance(cell, desired) < distance(nearest, desired) ? cell : nearest);
    });
  }

  const circle = loopWaypoints((angle) => ({
    x: 17 - 9 * Math.cos(angle),
    y: 11 - 9 * Math.sin(angle),
  }));
  const figureEight = loopWaypoints((angle) => ({
    x: 17 + 13 * Math.sin(angle),
    y: 11 + 7 * Math.sin(2 * angle),
  }));

  function distanceToSegment(point, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
    return distance(point, { x: a.x + t * dx, y: a.y + t * dy });
  }

  function buildRoute(waypoints) {
    const controls = [start, ...waypoints, goal];
    const path = [start];

    for (let i = 1; i < controls.length; i += 1) {
      const segment = shortestPath(controls[i - 1], controls[i]);
      if (!segment) return null;
      path.push(...segment.slice(1));
    }

    const segments = path.slice(1).map((point, i) => [path[i], point]);
    const diagonals = segments.filter(([a, b]) => a.x !== b.x && a.y !== b.y).length;
    const length = (segments.length - diagonals + diagonals * Math.SQRT2) * cellSize;
    const radius = cameraRadius / cellSize;
    const covered = openCells.filter((cell) => segments.some(([a, b]) => distanceToSegment(cell, a, b) <= radius));
    return { path, length, covered, coverage: 100 * covered.length / openCells.length };
  }

  function recommend(routes, criterion) {
    const reachable = routes.filter(({ result }) => result);
    const compareLength = (a, b) => a.result.length - b.result.length;
    const compareCoverage = (a, b) => b.result.covered.length - a.result.covered.length;
    const compare = criterion === 'length'
      ? (a, b) => compareLength(a, b) || compareCoverage(a, b)
      : (a, b) => compareCoverage(a, b) || compareLength(a, b);
    return reachable.sort(compare)[0] ?? null;
  }

  return {
    width, height, cellSize, cameraRadius, start, goal, obstacles, waypointLimit,
    circle, figureEight, customExample, isOpen, sameCell, buildRoute, recommend,
  };
})();
