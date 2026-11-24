(() => {
  const planner = RoutePlanner;
  const model = FlightModel;
  const get = (id) => document.getElementById(id);
  const routePicker = get('flight-route');
  const speedPicker = get('flight-speed');
  const windPicker = get('flight-wind');
  const startButton = get('flight-start');
  const resetButton = get('flight-reset');
  const status = get('flight-status');
  const canvas = get('flight-map');
  const fieldMap = FieldMap.create(canvas, planner);
  const { paint, center } = fieldMap;
  const timeScale = 12;

  const params = new URLSearchParams(location.search);
  const world = {
    width: planner.width * planner.cellSize,
    height: planner.height * planner.cellSize,
    obstacles: planner.obstacles.map(({ x, y, width, height }) => ({
      x: x * planner.cellSize, y: y * planner.cellSize,
      width: width * planner.cellSize, height: height * planner.cellSize,
    })),
  };

  function importedWaypoints(value) {
    if (value === null) return null;
    const pairs = value === '' ? [] : value.split(',');
    if (pairs.length > planner.waypointLimit || pairs.some((pair) => !/^\d{1,2}:\d{1,2}$/.test(pair))) return null;
    const points = pairs.map((pair) => {
      const [x, y] = pair.split(':').map(Number);
      return { x, y };
    });
    const occupied = [planner.start, planner.goal, ...points];
    if (points.some((point) => !planner.isOpen(point)
      || occupied.filter((other) => planner.sameCell(point, other)).length !== 1)) return null;
    return points;
  }

  const transferred = params.get('route') === 'custom' ? importedWaypoints(params.get('points')) : null;
  const routes = {
    circle: planner.circle,
    eight: planner.figureEight,
    custom: transferred ?? planner.customExample,
  };
  const routeFromPlanner = Object.hasOwn(routes, params.get('route'));
  if (routeFromPlanner) routePicker.value = params.get('route');

  const format = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format;
  const toCell = ({ x, y }) => ({ x: x / planner.cellSize - .5, y: y / planner.cellSize - .5 });
  const metric = {
    speed: get('flight-actual-speed'), heading: get('flight-heading'), error: get('flight-error'),
    meanError: get('flight-mean-error'), maxError: get('flight-max-error'), time: get('flight-time'),
    progress: get('flight-progress'), progressText: get('flight-progress-text'),
  };

  let planned;
  let flight;
  let trail;
  let heading = null;
  let running = false;
  let frameId;
  let lastFrame;
  let lastTelemetry;
  let accumulator;

  function draw() {
    if (!paint || !flight) return;
    const actual = toCell(flight.position);
    const target = toCell(flight.reference);
    fieldMap.drawField();
    fieldMap.trace(planned.path, '#b9bdbf', 1.7, [6, 5]);
    fieldMap.trace([...trail, actual], '#94e1f0', 2.7);
    fieldMap.drawEndpoints();

    const [targetX, targetY] = center(target);
    paint.beginPath();
    paint.arc(targetX, targetY, 6, 0, Math.PI * 2);
    paint.lineWidth = 2;
    paint.strokeStyle = '#f2cd96';
    paint.stroke();

    const [x, y] = center(actual);
    paint.save();
    paint.translate(x, y);
    paint.rotate(heading ?? 0);
    paint.beginPath();
    paint.moveTo(0, -10);
    paint.lineTo(7, 8);
    paint.lineTo(0, 4);
    paint.lineTo(-7, 8);
    paint.closePath();
    paint.lineWidth = 1.7;
    paint.fillStyle = '#96e3f1';
    paint.strokeStyle = '#171d20';
    paint.fill();
    paint.stroke();
    paint.restore();
  }

  function updateMetrics() {
    const speed = Math.hypot(flight.velocity.x, flight.velocity.y);
    const degrees = heading === null ? null : Math.round((heading * 180 / Math.PI + 360) % 360) % 360;
    const elapsed = Math.floor(flight.elapsed + 1e-6);
    const progress = flight.segmentIndex === flight.segments.length
      ? 100 : Math.min(99, Math.floor(100 * flight.distance / flight.totalDistance));
    metric.speed.textContent = format(speed);
    metric.heading.textContent = degrees === null || speed < 0.1 ? '—' : `${degrees}°`;
    metric.error.textContent = format(flight.error);
    metric.meanError.textContent = format(flight.steps ? flight.errorSum / flight.steps : 0);
    metric.maxError.textContent = format(flight.maxError);
    metric.time.textContent = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
    metric.progress.value = progress;
    metric.progressText.textContent = `${progress}%`;
  }

  function stopAnimation() {
    running = false;
    if (frameId !== undefined) cancelAnimationFrame(frameId);
    frameId = undefined;
  }

  function reset() {
    stopAnimation();
    const id = routePicker.value;
    planned = planner.buildRoute(routes[id]);
    heading = null;
    const title = routePicker.selectedOptions[0].textContent;
    const inherited = routeFromPlanner && id === params.get('route') && (id !== 'custom' || transferred !== null);
    const source = inherited ? ' · выбран на этапе 2' : '';
    const points = id === 'custom' ? ` · промежуточных точек: ${routes[id].length}` : '';
    get('flight-route-info').textContent =
      `Учебный участок у села Бесагаш · 360 × 240 м · ${title} · ${format(planned.length)} м${points}${source}`;
    canvas.setAttribute('aria-label', `Карта учебного полёта. ${title}, ${format(planned.length)} м.`);
    flight = model.createSimulation(planned.path, planner.cellSize);
    trail = [toCell(flight.position)];
    status.textContent = 'Готов к запуску.';
    startButton.textContent = 'Запустить';
    resetButton.disabled = true;
    updateMetrics();
    draw();
  }

  const outcomes = {
    arrived: 'Полёт завершён. Дрон достиг цели.',
    boundary: 'Полёт прерван. Дрон вышел за границу поля.',
    obstacle: 'Полёт прерван. Дрон пересёк препятствие.',
    unstable: 'Полёт завершён. Дрон не стабилизировался у цели за 10 с.',
  };

  function animate(timestamp) {
    if (!running) return;
    const interval = lastFrame === undefined ? 0 : Math.min(0.12, (timestamp - lastFrame) / 1000);
    lastFrame = timestamp;
    accumulator += interval * timeScale;
    while (accumulator >= model.stepSeconds && flight.outcome === 'flying') {
      model.step(flight, Number(speedPicker.value), windPicker.value, world);
      accumulator -= model.stepSeconds;
      if (flight.steps % 5 === 0) trail.push(toCell(flight.position));
    }

    if (Math.hypot(flight.velocity.x, flight.velocity.y) >= 0.1) {
      heading = Math.atan2(flight.velocity.x, -flight.velocity.y);
    }
    draw();
    if (timestamp - lastTelemetry >= 115 || flight.outcome !== 'flying') {
      updateMetrics();
      lastTelemetry = timestamp;
    }

    if (flight.outcome !== 'flying') {
      stopAnimation();
      status.textContent = outcomes[flight.outcome];
      startButton.textContent = 'Повторить';
      return;
    }
    frameId = requestAnimationFrame(animate);
  }

  startButton.addEventListener('click', () => {
    if (running) {
      stopAnimation();
      updateMetrics();
      status.textContent = 'Полёт на паузе.';
      startButton.textContent = 'Продолжить';
      return;
    }
    if (flight.outcome !== 'flying') reset();

    running = true;
    lastFrame = undefined;
    lastTelemetry = -Infinity;
    accumulator = 0;
    startButton.textContent = 'Пауза';
    resetButton.disabled = false;
    status.textContent = 'Полёт выполняется.';
    frameId = requestAnimationFrame(animate);
  });

  resetButton.addEventListener('click', () => {
    reset();
    startButton.focus();
  });
  routePicker.addEventListener('change', reset);
  reset();
})();
