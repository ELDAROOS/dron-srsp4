const SlamModel = (() => {
  const rangeVariance = 1.8 ** 2;
  const bearingVariance = (1.6 * Math.PI / 180) ** 2;
  const motionVariance = 0.95 ** 2;
  const sensorRange = 76;
  const sampleSteps = 20;
  const observationInterval = 2;

  const wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
  const newMatrix = (size) => Array.from({ length: size }, () => new Float64Array(size));

  function createFilter(start) {
    const covariance = newMatrix(2);
    covariance[0][0] = covariance[1][1] = 0.01;
    return { state: [start.x, start.y], covariance, landmarks: new Map(), corrections: 0 };
  }

  function predict(filter, deltaX, deltaY) {
    filter.state[0] += deltaX;
    filter.state[1] += deltaY;
    filter.covariance[0][0] += motionVariance;
    filter.covariance[1][1] += motionVariance;
  }

  function initializeLandmark(filter, observation, heading) {
    const { state, covariance } = filter;
    const index = state.length;
    const angle = heading + observation.bearing;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const xOffset = observation.range * cosine;
    const yOffset = observation.range * sine;
    const expanded = newMatrix(index + 2);
    for (let row = 0; row < index; row += 1) {
      expanded[row].set(covariance[row]);
      expanded[index][row] = expanded[row][index] = covariance[0][row];
      expanded[index + 1][row] = expanded[row][index + 1] = covariance[1][row];
    }

    // Augment all cross-covariances. Range/bearing noise is mapped into x/y by the observation Jacobian.
    expanded[index][index] = covariance[0][0] + cosine ** 2 * rangeVariance + yOffset ** 2 * bearingVariance;
    expanded[index + 1][index + 1] = covariance[1][1] + sine ** 2 * rangeVariance + xOffset ** 2 * bearingVariance;
    expanded[index][index + 1] = expanded[index + 1][index] =
      covariance[0][1] + cosine * sine * rangeVariance - xOffset * yOffset * bearingVariance;

    filter.covariance = expanded;
    state.push(state[0] + xOffset, state[1] + yOffset);
    filter.landmarks.set(observation.id, { index, sightings: 1 });
  }

  function observe(filter, observation, heading) {
    const landmark = filter.landmarks.get(observation.id);
    if (!landmark) {
      initializeLandmark(filter, observation, heading);
      return;
    }

    const { state, covariance } = filter;
    const { index } = landmark;
    const size = state.length;
    const dx = state[index] - state[0];
    const dy = state[index + 1] - state[1];
    const q = dx * dx + dy * dy;
    if (q < 1e-8) return;

    const range = Math.sqrt(q);
    const deltaRange = observation.range - range;
    const deltaBearing = wrapAngle(observation.bearing - (Math.atan2(dy, dx) - heading));
    const hx = [dx / range, dy / range];
    const hb = [-dy / q, dx / q];

    // The Jacobian is nonzero only for the vehicle and the observed landmark.
    const covarianceColumn = (jacobian) => covariance.map((row) =>
      jacobian[0] * (row[index] - row[0]) + jacobian[1] * (row[index + 1] - row[1]));
    const pr = covarianceColumn(hx);
    const pb = covarianceColumn(hb);
    const dotJacobian = ([x, y], column) => x * (column[index] - column[0]) + y * (column[index + 1] - column[1]);
    const srr = dotJacobian(hx, pr) + rangeVariance;
    const sbb = dotJacobian(hb, pb) + bearingVariance;
    const srb = dotJacobian(hx, pb);
    const determinant = srr * sbb - srb * srb;
    if (determinant < 1e-12) return;
    const inverseRR = sbb / determinant;
    const inverseRB = -srb / determinant;
    const inverseBB = srr / determinant;

    const gainRange = pr.map((value, row) => value * inverseRR + pb[row] * inverseRB);
    const gainBearing = pb.map((value, row) => pr[row] * inverseRB + value * inverseBB);
    for (let row = 0; row < size; row += 1) {
      state[row] += gainRange[row] * deltaRange + gainBearing[row] * deltaBearing;
      for (let col = 0; col <= row; col += 1) {
        const updated = covariance[row][col] - gainRange[row] * pr[col] - gainBearing[row] * pb[col];
        covariance[row][col] = covariance[col][row] = updated;
      }
    }
    landmark.sightings += 1;
    filter.corrections += 1;
  }

  function makeNoise() {
    let seed = 130503;
    function sample() {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return (seed + 1) / 4294967297;
    }
    return () => Math.sqrt(-2 * Math.log(sample())) * Math.cos(2 * Math.PI * sample());
  }

  function landmarksFor(planner) {
    const mapped = planner.obstacles.map(({ x, y, width, height, name }) => ({
      name, x: (x + width / 2) * planner.cellSize, y: (y + height / 2) * planner.cellSize,
    }));
    return [
      { name: 'Репер у старта', x: 62, y: 181 },
      ...mapped,
      { name: 'Опора', x: 230, y: 43 },
      { name: 'Репер у цели', x: 311, y: 32 },
    ].map((point, index) => ({ ...point, id: index + 1 }));
  }

  function buildSurvey(planner, flightModel, route, withLandmarks) {
    const scale = planner.cellSize;
    const world = {
      width: planner.width * scale, height: planner.height * scale,
      obstacles: planner.obstacles.map(({ x, y, width, height }) =>
        ({ x: x * scale, y: y * scale, width: width * scale, height: height * scale })),
    };
    const landmarks = landmarksFor(planner);
    const flight = flightModel.createSimulation(route.path, scale);
    const initial = { ...flight.position };
    const filter = createFilter(initial);
    const noise = makeNoise();
    let odometry = { ...initial };
    let previous = initial;
    let heading = 0;
    let slamSquaredError = 0;
    let odometrySquaredError = 0;
    const frames = [];

    function record() {
      const { state, covariance } = filter;
      const position = { x: state[0], y: state[1] };
      const mapped = landmarks.flatMap(({ id, name }) => {
        const item = filter.landmarks.get(id);
        if (!item) return [];
        const { index, sightings } = item;
        return [{
          id, name, sightings, x: state[index], y: state[index + 1],
          sigma: Math.sqrt(Math.max(0, covariance[index][index] + covariance[index + 1][index + 1])),
        }];
      });
      const error = (point) => (point.x - flight.position.x) ** 2 + (point.y - flight.position.y) ** 2;
      slamSquaredError += error(position);
      odometrySquaredError += error(odometry);
      frames.push({
        position, odometry: { ...odometry }, truth: { ...flight.position }, landmarks: mapped,
        heading, time: flight.elapsed, corrections: filter.corrections,
        slamRmse: Math.sqrt(slamSquaredError / (frames.length + 1)),
        odometryRmse: Math.sqrt(odometrySquaredError / (frames.length + 1)),
      });
    }

    record();
    while (flight.outcome === 'flying' && flight.steps < 9000) {
      flightModel.step(flight, 7, 'calm', world);
      if (flight.steps % sampleSteps !== 0 && flight.outcome === 'flying') continue;

      const dx = flight.position.x - previous.x;
      const dy = flight.position.y - previous.y;
      if (Math.hypot(dx, dy) > 0.05) heading = Math.atan2(dy, dx);
      previous = { ...flight.position };

      const deltaX = dx * 1.015 + 0.13 + 0.58 * noise();
      const deltaY = dy * 1.015 - 0.09 + 0.58 * noise();
      odometry.x += deltaX;
      odometry.y += deltaY;
      predict(filter, deltaX, deltaY);

      if (frames.length % observationInterval === 0) {
        for (const point of landmarks) {
          const lx = point.x - flight.position.x;
          const ly = point.y - flight.position.y;
          const range = Math.hypot(lx, ly);
          if (range < 3 || range > sensorRange) continue;
          const noisyRange = Math.max(0.1, range + Math.sqrt(rangeVariance) * noise());
          const bearing = wrapAngle(Math.atan2(ly, lx) - heading + Math.sqrt(bearingVariance) * noise());
          if (!withLandmarks) continue;
          observe(filter, { id: point.id, range: noisyRange, bearing }, heading);
        }
      }

      record();
    }

    return { frames, landmarkCount: landmarks.length, outcome: flight.outcome };
  }

  return { buildSurvey };
})();
