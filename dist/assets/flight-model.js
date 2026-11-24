const FlightModel = (() => {
  const stepSeconds = 0.05;
  const gains = { p: 1.8, i: 0.25, d: 2.6 };
  const planningAcceleration = 2;
  const maxAcceleration = 6;
  const maxIntegral = 10;
  const zero = () => ({ x: 0, y: 0 });
  const minus = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const magnitude = ({ x, y }) => Math.hypot(x, y);
  const limit = (value, bound) => Math.max(-bound, Math.min(bound, value));

  function preparePath(cells, cellSize) {
    const points = cells.map(({ x, y }) => ({ x: (x + .5) * cellSize, y: (y + .5) * cellSize }));
    const vertices = [points[0]];
    for (let i = 1; i < points.length - 1; i += 1) {
      const before = minus(points[i], points[i - 1]);
      const after = minus(points[i + 1], points[i]);
      if (before.x !== after.x || before.y !== after.y) vertices.push(points[i]);
    }
    vertices.push(points.at(-1));

    return vertices.slice(0, -1).map((from, i) => {
      const to = vertices[i + 1];
      const delta = minus(to, from);
      const length = magnitude(delta);
      return { from, to, length, direction: { x: delta.x / length, y: delta.y / length } };
    });
  }

  function createSimulation(cells, cellSize) {
    const segments = preparePath(cells, cellSize);
    const totalDistance = segments.reduce((sum, segment) => sum + segment.length, 0);
    const start = segments[0].from;

    return {
      segments, totalDistance, position: { ...start }, reference: { ...start },
      velocity: zero(), integral: zero(), speed: 0, distance: 0, elapsed: 0,
      segmentIndex: 0, segmentOffset: 0, error: 0, errorSum: 0, maxError: 0,
      steps: 0, settleTime: 0, outcome: 'flying',
    };
  }

  function moveReference(state, cruiseSpeed) {
    if (state.segmentIndex >= state.segments.length) return zero();

    const here = state.segments[state.segmentIndex];
    const next = state.segments[state.segmentIndex + 1];
    const angle = next ? here.direction.x * next.direction.x + here.direction.y * next.direction.y : -1;
    const turnSpeed = next ? cruiseSpeed * Math.sqrt(Math.max(0.08, (1 + angle) / 2)) : 0;
    const remaining = here.length - state.segmentOffset;
    const targetSpeed = Math.min(cruiseSpeed, Math.sqrt(turnSpeed ** 2 + 2 * planningAcceleration * remaining));
    state.speed += limit(targetSpeed - state.speed, planningAcceleration * stepSeconds);
    let advance = state.speed * stepSeconds;

    while (advance > 0 && state.segmentIndex < state.segments.length) {
      const current = state.segments[state.segmentIndex];
      const moved = Math.min(advance, current.length - state.segmentOffset);
      advance -= moved;
      state.distance += moved;
      state.segmentOffset += moved;

      if (current.length - state.segmentOffset < 1e-9) {
        state.reference = current.to;
        state.segmentIndex += 1;
        state.segmentOffset = 0;
      } else {
        state.reference = {
          x: current.from.x + current.direction.x * state.segmentOffset,
          y: current.from.y + current.direction.y * state.segmentOffset,
        };
      }
    }

    const current = state.segments[state.segmentIndex];
    return current ? { x: state.speed * current.direction.x, y: state.speed * current.direction.y } : zero();
  }

  function windAcceleration(mode, time) {
    if (mode !== 'gusts') return zero();
    return {
      x: 0.3 + 0.55 * Math.sin(time * 0.89),
      y: -0.85 + 0.9 * Math.sin(time * 1.43),
    };
  }

  function crossesBox(start, finish, box) {
    let entry = 0;
    let exit = 1;
    for (const [axis, side] of [['x', 'width'], ['y', 'height']]) {
      const delta = finish[axis] - start[axis];
      const low = box[axis];
      const high = low + box[side];
      if (delta === 0) {
        if (start[axis] < low || start[axis] > high) return false;
        continue;
      }
      const a = (low - start[axis]) / delta;
      const b = (high - start[axis]) / delta;
      entry = Math.max(entry, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      if (entry > exit) return false;
    }
    return true;
  }

  function step(state, cruiseSpeed, windMode, field) {
    if (state.outcome !== 'flying') return;
    state.elapsed += stepSeconds;
    const referenceVelocity = moveReference(state, cruiseSpeed);
    const initialError = minus(state.reference, state.position);
    const relativeVelocity = minus(referenceVelocity, state.velocity);
    const wind = windAcceleration(windMode, state.elapsed);
    const previous = { ...state.position };
    const control = zero();
    for (const axis of ['x', 'y']) {
      state.integral[axis] = limit(state.integral[axis] + initialError[axis] * stepSeconds, maxIntegral);
      control[axis] = gains.p * initialError[axis] + gains.i * state.integral[axis] + gains.d * relativeVelocity[axis];
    }
    const scale = Math.min(1, maxAcceleration / magnitude(control));
    for (const axis of ['x', 'y']) {
      state.velocity[axis] += (control[axis] * scale + wind[axis]) * stepSeconds;
      state.position[axis] += state.velocity[axis] * stepSeconds;
    }
    state.error = magnitude(minus(state.reference, state.position));
    state.errorSum += state.error;
    state.maxError = Math.max(state.maxError, state.error);
    state.steps += 1;

    const { x, y } = state.position;
    if (x < 0 || x > field.width || y < 0 || y > field.height) {
      state.outcome = 'boundary';
      return;
    }
    if (field.obstacles.some((box) => crossesBox(previous, state.position, box))) {
      state.outcome = 'obstacle';
      return;
    }

    if (state.segmentIndex === state.segments.length) {
      state.settleTime += stepSeconds;
      if (state.error <= 1 && magnitude(state.velocity) <= 0.8) state.outcome = 'arrived';
      else if (state.settleTime >= 10) state.outcome = 'unstable';
    }
  }

  return { stepSeconds, gains, createSimulation, step };
})();
