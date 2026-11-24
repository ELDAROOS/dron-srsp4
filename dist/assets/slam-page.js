(() => {
  const planner = RoutePlanner;
  const byId = (id) => document.getElementById(id);
  const canvas = byId('slam-map');
  const fieldMap = FieldMap.create(canvas, planner);
  const { paint, center } = fieldMap;
  const route = byId('slam-route');
  const observations = byId('slam-observations');
  const reference = byId('slam-reference');
  const play = byId('slam-play');
  const step = byId('slam-step');
  const reset = byId('slam-reset');
  const timeline = byId('slam-timeline');
  const ledger = byId('slam-landmarks');
  const status = byId('slam-status');
  const coordinateLinks = document.querySelectorAll('a[href="06-koordinaty.html"]');
  const streams = { circle: planner.circle, eight: planner.figureEight, custom: planner.customExample };
  const format = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format;
  const toCell = ({ x, y }) => ({ x: x / planner.cellSize - .5, y: y / planner.cellSize - .5 });
  const objects = MissionModel.readObjects();
  const importNote = byId('slam-import');
  importNote.hidden = !objects.length;
  importNote.textContent = 'Оранжевые точки — объекты YOLOv8, перенесённые из сквозного прогона по учебной геопривязке.';
  let survey;
  let index = 0;
  let timer;

  function drawPath(field, color, width, dash) {
    const points = survey.frames.slice(0, index + 1).map((frame) => toCell(frame[field]));
    fieldMap.trace(points, color, width, dash);
  }

  function drawMarker(point) {
    const [x, y] = center(toCell(point));
    paint.save();
    paint.translate(x, y);
    paint.fillStyle = '#f0c479';
    paint.strokeStyle = '#15191b';
    paint.lineWidth = 1.8;
    paint.beginPath();
    paint.moveTo(0, -9);
    paint.lineTo(9, 0);
    paint.lineTo(0, 9);
    paint.lineTo(-9, 0);
    paint.closePath();
    paint.fill();
    paint.stroke();
    paint.font = '700 9px system-ui';
    paint.textAlign = 'center';
    paint.textBaseline = 'middle';
    paint.fillStyle = '#16191b';
    paint.fillText(String(point.id), 0, 0);
    paint.restore();
  }

  function draw(frame) {
    if (!paint) return;

    fieldMap.drawField([], { showObstacles: false });
    if (reference.checked) drawPath('truth', '#b8bec2', 1.6, [2, 4]);
    drawPath('odometry', '#e8a96d', 2, [5, 5]);
    if (observations.checked) drawPath('position', '#93e3f0', 2.7, []);
    for (const point of frame.landmarks) drawMarker(point);
    objects.forEach(([label, x, y], index) => {
      const [px, py] = center(toCell({ x, y }));
      paint.fillStyle = '#ffad74';
      paint.fillRect(px - 5, py - 5, 10, 10);
      paint.font = '600 13px system-ui';
      paint.textBaseline = 'middle';
      paint.fillText(`${index + 1}. ${label}`, px + 9, py);
    });

    const [x, y] = center(toCell(frame.position));
    paint.save();
    paint.translate(x, y);
    paint.rotate(frame.heading + Math.PI / 2);
    paint.fillStyle = observations.checked ? '#93e3f0' : '#e8a96d';
    paint.strokeStyle = '#171d20';
    paint.lineWidth = 1.6;
    paint.beginPath();
    paint.moveTo(0, -10);
    paint.lineTo(7, 7);
    paint.lineTo(0, 4);
    paint.lineTo(-7, 7);
    paint.closePath();
    paint.fill();
    paint.stroke();
    paint.restore();
  }

  function renderLandmarks(landmarks) {
    if (!landmarks.length) {
      const row = document.createElement('tr');
      const cell = row.insertCell();
      cell.colSpan = 5;
      cell.textContent = observations.checked ? 'Ориентиры появятся после первых наблюдений.' : 'Наблюдения ориентиров отключены.';
      ledger.replaceChildren(row);
      return;
    }

    ledger.replaceChildren(...landmarks.map((item) => {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = `${item.id}. ${item.name}`;
      row.append(heading);
      for (const value of [format(item.x), format(item.y), item.sightings, format(item.sigma)]) {
        row.insertCell().textContent = value;
      }
      return row;
    }));
  }

  function render() {
    const frame = survey.frames[index];
    const last = survey.frames.length - 1;
    timeline.value = index;
    timeline.setAttribute('aria-valuetext', `${index} из ${last}, ${format(frame.time)} секунд`);
    byId('slam-index').value = `${index} / ${last} · ${format(frame.time)} с`;
    byId('slam-count').textContent = `${frame.landmarks.length} / ${survey.landmarkCount}`;
    byId('slam-corrections').textContent = frame.corrections;
    byId('slam-odometry-error').textContent = format(frame.odometryRmse);
    byId('slam-estimate-error').textContent = observations.checked ? format(frame.slamRmse) : '—';
    canvas.setAttribute('aria-label',
      `Карта траекторий, измерение ${index} из ${last}. Ориентиров: ${frame.landmarks.length}.`);
    step.disabled = index === last;
    reset.disabled = index === 0 && timer === undefined;
    renderLandmarks(frame.landmarks);
    const landmarks = frame.landmarks.map(({ name, x, y }) => [name, Number(x.toFixed(3)), Number(y.toFixed(3))]);
    const points = [...landmarks, ...objects.map(([name, x, y]) => [`YOLOv8 · ${name}`, x, y])];
    const query = points.length ? '?' + new URLSearchParams({ landmarks: JSON.stringify(points) }) : '';
    for (const link of coordinateLinks) link.href = '06-koordinaty.html' + query;
    draw(frame);
  }

  function stop() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }

  function finish() {
    stop();
    play.textContent = 'Повторить';
    const final = survey.frames.at(-1);
    const end = survey.outcome === 'arrived' ? 'Маршрут завершён.' : 'Моделирование полёта прервалось.';
    status.textContent = observations.checked
      ? `${end} Ориентиров на карте: ${final.landmarks.length}. RMSE SLAM: ${format(final.slamRmse)} м.`
      : `${end} RMSE одометрии: ${format(final.odometryRmse)} м.`;
  }

  function jump(next, message) {
    index = next;
    if (index === survey.frames.length - 1) {
      finish();
    } else if (timer === undefined) {
      play.textContent = index ? 'Продолжить' : 'Запустить';
      status.textContent = message || (index ? 'Просмотр измерений.' : 'Готов к запуску.');
    }
    render();
  }

  function rebuild() {
    stop();
    const plan = planner.buildRoute(streams[route.value]);
    survey = SlamModel.buildSurvey(planner, FlightModel, plan, observations.checked);
    timeline.max = survey.frames.length - 1;
    jump(0);
  }

  play.addEventListener('click', () => {
    if (timer !== undefined) {
      stop();
      jump(index, 'Пауза.');
      return;
    }

    if (index === survey.frames.length - 1) index = 0;
    play.textContent = 'Пауза';
    status.textContent = 'Строится карта по измерениям.';
    timer = setInterval(() => jump(index + 1), 78);
    render();
  });

  step.addEventListener('click', () => {
    stop();
    jump(Math.min(index + 1, survey.frames.length - 1));
  });
  reset.addEventListener('click', () => {
    stop();
    jump(0);
    play.focus();
  });
  timeline.addEventListener('input', () => {
    stop();
    jump(timeline.valueAsNumber);
  });
  route.addEventListener('change', rebuild);
  observations.addEventListener('change', () => {
    const previous = index;
    rebuild();
    jump(previous);
  });
  reference.addEventListener('change', render);
  rebuild();
})();
