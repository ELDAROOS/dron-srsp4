const DecisionModel = (() => {
  const windowSize = 5;
  const sigmoid = (value) => 1 / (1 + Math.exp(-value));
  const clampIndex = (value) => Math.max(-0.995, Math.min(0.995, value));

  function ndvi(red, nir) {
    if (![red, nir].every((value) => Number.isFinite(value) && value >= 0 && value <= 1) || red + nir === 0) {
      return null;
    }
    return (nir - red) / (nir + red);
  }

  function dot(values, weights, column) {
    return values.reduce((total, value, i) => total + value * weights[i][column], 0);
  }

  function stressProbability(sequence) {
    if (sequence.length !== windowSize) return null;
    const { conv, convBias, kernel, recurrent, bias, head, intercept } = StressWeights.weights;
    const units = head.length;
    let hidden = Array(units).fill(0);
    let memory = Array(units).fill(0);
    for (let t = 0; t < sequence.length - 1; t += 1) {
      const pair = [...sequence[t], ...sequence[t + 1]].map((value) => (value - 0.4) * 3);
      const encoded = convBias.map((value, column) => Math.tanh(dot(pair, conv, column) + value));
      const gates = bias.map((value, column) => dot(encoded, kernel, column) + dot(hidden, recurrent, column) + value);
      memory = memory.map((value, i) => sigmoid(gates[units + i]) * value
        + sigmoid(gates[i]) * Math.tanh(gates[3 * units + i]));
      hidden = memory.map((value, i) => sigmoid(gates[2 * units + i]) * Math.tanh(value));
    }
    return sigmoid(hidden.reduce((total, value, i) => total + value * head[i], intercept[0]));
  }

  function updateForecast(previous, measurement, time) {
    if (!previous) {
      return { level: Math.atanh(clampIndex(measurement)), trend: 0, pp: 0.04, pv: 0, vv: 0.02, time };
    }

    // EKF estimates a latent level and trend. NDVI measures tanh(level).
    const dt = time - previous.time;
    const level = previous.level + dt * previous.trend;
    const pp = previous.pp + 2 * dt * previous.pv + dt * dt * previous.vv + 0.0015 * dt;
    const pv = previous.pv + dt * previous.vv;
    const vv = previous.vv + 0.00035 * dt;
    const predicted = Math.tanh(level);
    const jacobian = 1 - predicted * predicted;
    const variance = jacobian * jacobian * pp + 0.0016;
    const gainLevel = pp * jacobian / variance;
    const gainTrend = pv * jacobian / variance;
    const residual = measurement - predicted;
    const correctedLevel = level + gainLevel * residual;
    return {
      level: correctedLevel, trend: previous.trend + gainTrend * residual,
      pp: pp - gainLevel * jacobian * pp, pv: pv - gainLevel * jacobian * pv,
      vv: vv - gainTrend * jacobian * pv, time,
    };
  }

  function textureContrast(patch) {
    const mean = patch.reduce((total, value) => total + value, 0) / patch.length;
    const variance = patch.reduce((total, value) => total + (value - mean) ** 2, 0) / patch.length;
    return Math.min(1, 2 * Math.sqrt(variance));
  }

  function makePatch(contrast) {
    const rows = [0b01100101, 0b00110110, 0b11001001, 0b10110010, 0b01011001, 0b00101110, 0b11011000, 0b10000111];
    return rows.flatMap((row) => Array.from({ length: 8 }, (_, i) => 0.5 + ((row >> i & 1) ? 1 : -1) * contrast / 2));
  }

  function makeMission(path) {
    const sectors = [
      { id: 'A', name: 'Ровный растительный покров', from: 0.10,
        values: [0.62, 0.63, 0.61, 0.60, 0.62, 0.61], texture: [0.28, 0.29, 0.29, 0.27, 0.28, 0.30] },
      { id: 'B', name: 'Разреженный покров', from: 0.34,
        values: [0.33, 0.31, 0.30, null, 0.32, 0.31, 0.29], texture: [0.29, 0.30, 0.32, null, 0.31, 0.30, 0.32] },
      { id: 'C', name: 'Снижение NDVI и неоднородность', from: 0.63,
        values: [0.56, 0.50, 0.43, 0.37, 0.30, 0.24, 0.23], texture: [0.43, 0.47, 0.50, 0.55, 0.60, 0.69, 0.72] },
      { id: 'D', name: 'Техника рядом с маршрутом', from: 0.87, to: 1,
        values: [0.59, 0.58, 0.56, 0.54, 0.52, 0.51], texture: [0.27, 0.29, 0.28, 0.30, 0.34, 0.34] },
    ];
    let time = 0;
    return sectors.flatMap((sector) => {
      const offset = Math.floor(sector.from * (path.length - 1));
      const end = sector.to === undefined ? offset + sector.values.length - 1 : Math.round(sector.to * (path.length - 1));
      return sector.values.map((value, i) => {
        const pathIndex = Math.min(path.length - 1, Math.round(offset + (end - offset) * i / (sector.values.length - 1)));
        return {
          sector: sector.id, name: sector.name, time: ++time,
          red: value === null ? null : 0.4 * (1 - value),
          nir: value === null ? null : 0.4 * (1 + value),
          patch: sector.texture[i] === null ? null : makePatch(sector.texture[i]),
          pathIndex, cell: path[pathIndex],
          object: sector.id === 'D' && i === 3 ? 'Техника рядом с маршрутом' : null,
        };
      });
    });
  }

  function analyze(frames, settings) {
    const history = new Map();
    const photographed = new Set();

    return frames.map((frame) => {
      let state = history.get(frame.sector);
      if (!state) {
        state = { signals: [], filter: null };
        history.set(frame.sector, state);
      }

      const index = ndvi(frame.red, frame.nir);
      if (index === null || !frame.patch) {
        return { ...frame, index: null, contrast: null, probability: null, forecast: null, action: 'skip' };
      }

      const contrast = textureContrast(frame.patch);
      state.signals.push([index, contrast]);
      if (state.signals.length > windowSize) state.signals.shift();
      const probability = stressProbability(state.signals);
      state.filter = updateForecast(state.filter, index, frame.time);
      const forecast = Math.tanh(state.filter.level + state.filter.trend);
      let action = 'continue';
      if (frame.object) {
        action = 'pause';
      } else if (index < settings.ndvi && probability !== null && probability >= settings.stress) {
        action = photographed.has(frame.sector) ? 'scheduled' : 'capture';
        photographed.add(frame.sector);
      }

      return { ...frame, index, contrast, probability, forecast, action };
    });
  }

  return { ndvi, stressProbability, makeMission, analyze, windowSize };
})();
