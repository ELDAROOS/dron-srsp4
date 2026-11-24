(() => {
  const byId = (id) => document.getElementById(id);
  const planner = RoutePlanner;
  const path = planner.buildRoute(planner.circle).path;
  const frames = DecisionModel.makeMission(path);
  const map = byId('decision-map');
  const field = FieldMap.create(map, planner);
  const play = byId('decision-play');
  const step = byId('decision-step');
  const reset = byId('decision-reset');
  const timeline = byId('decision-timeline');
  const status = byId('decision-status');
  const ndviLimit = byId('decision-ndvi-threshold');
  const stressLimit = byId('decision-stress-threshold');
  const reading = byId('decision-reading');
  const chart = byId('decision-chart');
  const patch = byId('decision-patch');
  const log = byId('decision-log');
  const number = new Intl.NumberFormat('ru', { maximumFractionDigits: 3 }).format;
  const percent = new Intl.NumberFormat('ru', { style: 'percent', maximumFractionDigits: 1 }).format;
  const actions = {
    continue: 'Продолжить обследование',
    skip: 'Кадр пропущен',
    capture: 'Назначить дополнительную съёмку',
    scheduled: 'Продолжить, съёмка уже назначена',
    pause: 'Пауза для проверки объекта',
  };
  const feedback = {
    skip: 'Ожидание следующего кадра.',
    capture: 'Сектор отмечен для повторного снимка.',
    pause: 'Уведомление записано. Для продолжения требуется команда оператора.',
  };
  let filtered;
  let index = -1;
  let timer;

  function settings() {
    return { ndvi: Number(ndviLimit.value), stress: Number(stressLimit.value) / 100 };
  }

  function explain(frame) {
    if (frame.action === 'skip') return 'Спектральные данные кадра отсутствуют. Анализ и обновление прогноза пропущены.';
    if (frame.action === 'pause') return frame.object + '. Симуляция приостановлена для проверки.';
    if (frame.action === 'capture') return 'NDVI ниже порога, оценка стресса достигла порога. Сектор добавлен в журнал повторной съёмки.';
    if (frame.action === 'scheduled') return 'Оба условия по-прежнему выполнены. Дополнительная съёмка для этого сектора уже назначена.';
    if (frame.index >= Number(ndviLimit.value)) return 'NDVI равен порогу или выше него.';
    if (frame.probability === null) return 'NDVI ниже порога. Для CNN‑LSTM нужно пять валидных измерений в этом секторе.';
    return 'NDVI ниже порога, но оценка стресса ниже своего порога.';
  }

  function drawMap(current) {
    const { paint, center } = field;
    if (!paint) return;
    field.drawField();
    field.trace(path, '#aab4b7', 1.5, [5, 5]);
    const live = current ? path.slice(0, current.pathIndex + 1) : [planner.start];
    field.trace(live, '#9ce4f0', 2.8);
    field.drawEndpoints();

    for (const entry of filtered.slice(0, index + 1)) {
      if (entry.action !== 'capture' && entry.action !== 'pause') continue;
      const [x, y] = center(entry.cell);
      paint.fillStyle = entry.action === 'capture' ? '#fed29a' : '#ee9284';
      paint.strokeStyle = '#16191b';
      paint.lineWidth = 1.8;
      paint.beginPath();
      if (entry.action === 'capture') {
        paint.arc(x, y, 8, 0, Math.PI * 2);
      } else {
        paint.moveTo(x, y - 9);
        paint.lineTo(x + 9, y);
        paint.lineTo(x, y + 9);
        paint.lineTo(x - 9, y);
        paint.closePath();
      }
      paint.fill();
      paint.stroke();
    }

    const point = live.at(-1);
    const adjacent = live.at(-2);
    const heading = adjacent ? Math.atan2(point.x - adjacent.x, adjacent.y - point.y) : 0;
    const [x, y] = center(point);
    paint.save();
    paint.translate(x, y);
    paint.rotate(heading);
    paint.fillStyle = '#e8f9fa';
    paint.strokeStyle = '#203033';
    paint.lineWidth = 1.7;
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

  function drawPatch(current) {
    const paint = patch.getContext('2d');
    if (!paint) return;
    paint.fillStyle = '#edf0f1';
    paint.fillRect(0, 0, patch.width, patch.height);
    if (!current.patch) return;
    for (const [i, cell] of current.patch.entries()) {
      const brightness = Math.round(cell * 255);
      paint.fillStyle = `rgb(${brightness}, ${brightness}, ${brightness})`;
      paint.fillRect(i % 8 * 8, Math.floor(i / 8) * 8, 8, 8);
    }
  }

  function drawChart(current) {
    const paint = chart.getContext('2d');
    if (!paint) return;
    const size = { width: chart.width, height: chart.height, left: 58, top: 15, right: 30, bottom: 32 };
    const visible = filtered.slice(0, index + 1).filter((entry) => entry.sector === current.sector);
    const first = visible[0].time;
    const last = Math.max(first + 2, current.time + 1);
    const x = (time) => size.left + (time - first) / (last - first) * (size.width - size.left - size.right);
    const y = (value) => size.top + (1 - value) * (size.height - size.top - size.bottom);
    paint.fillStyle = '#fff';
    paint.fillRect(0, 0, size.width, size.height);
    paint.font = '14px system-ui';
    paint.strokeStyle = '#d9e0e3';
    paint.fillStyle = '#505a61';
    paint.lineWidth = 1;
    paint.textAlign = 'right';
    paint.textBaseline = 'middle';
    for (const value of [0, 0.25, 0.5, 0.75, 1]) {
      paint.beginPath();
      paint.moveTo(size.left, y(value));
      paint.lineTo(size.width - size.right, y(value));
      paint.stroke();
      paint.fillText(number(value), size.left - 8, y(value));
    }

    paint.textAlign = 'center';
    for (let time = first; time <= last; time += 1) paint.fillText(`${time} с`, x(time), size.height - 13);

    paint.save();
    paint.strokeStyle = '#a67640';
    paint.setLineDash([5, 4]);
    paint.beginPath();
    paint.moveTo(x(first), y(Number(ndviLimit.value)));
    paint.lineTo(x(last), y(Number(ndviLimit.value)));
    paint.stroke();
    paint.restore();

    paint.lineWidth = 2.7;
    paint.strokeStyle = '#21657d';
    paint.fillStyle = '#21657d';
    let previous = null;
    for (const entry of visible) {
      if (entry.index === null) {
        previous = null;
        continue;
      }
      if (previous) {
        paint.beginPath();
        paint.moveTo(x(previous.time), y(previous.index));
        paint.lineTo(x(entry.time), y(entry.index));
        paint.stroke();
      }
      paint.beginPath();
      paint.arc(x(entry.time), y(entry.index), 4, 0, Math.PI * 2);
      paint.fill();
      previous = entry;
    }

    if (current.forecast !== null) {
      paint.save();
      paint.setLineDash([5, 5]);
      paint.beginPath();
      paint.moveTo(x(current.time), y(current.index));
      paint.lineTo(x(current.time + 1), y(current.forecast));
      paint.stroke();
      paint.restore();
      paint.beginPath();
      paint.arc(x(current.time + 1), y(current.forecast), 4, 0, Math.PI * 2);
      paint.stroke();
    }
  }

  function renderLog() {
    const events = filtered.slice(0, index + 1).filter((frame) => Object.hasOwn(feedback, frame.action));
    log.replaceChildren();
    if (!events.length) {
      const cell = log.insertRow().insertCell();
      cell.colSpan = 4;
      cell.textContent = 'Пока событий нет.';
      return;
    }
    for (const frame of events) {
      const row = log.insertRow();
      const time = document.createElement('th');
      time.scope = 'row';
      time.textContent = frame.time;
      row.append(time);
      for (const value of [frame.sector, actions[frame.action], feedback[frame.action]]) row.insertCell().textContent = value;
    }
  }

  function render() {
    const current = filtered[index];
    byId('decision-count').value = `${index + 1} / ${frames.length}`;
    timeline.value = index + 1;
    timeline.setAttribute('aria-valuetext', `${index + 1} из ${frames.length} кадров`);
    reset.disabled = index < 0 && timer === undefined;
    step.disabled = index === frames.length - 1;
    map.setAttribute('aria-label', current ? `Карта обследования. Кадр ${current.time}, сектор ${current.sector}.` : 'Карта учебного обследования. Полёт ещё не начался.');
    drawMap(current);
    renderLog();

    reading.hidden = !current;
    byId('decision-sector').textContent = current
      ? `Кадр ${current.time} · Сектор ${current.sector} · ${current.name}`
      : 'Запустите обследование или перейдите к следующему кадру.';
    if (!current) return;

    byId('decision-outcome').dataset.action = current.action;
    byId('decision-action').textContent = actions[current.action];
    byId('decision-reason').textContent = explain(current);
    for (const [id, value] of Object.entries({
      red: current.red, nir: current.nir, ndvi: current.index, contrast: current.contrast, forecast: current.forecast,
    })) byId(`decision-${id}`).textContent = value === null ? '—' : number(value);
    byId('decision-probability').textContent = current.probability === null ? '—' : percent(current.probability);
    patch.setAttribute('aria-label', current.patch ? 'Учебный фрагмент текстуры' : 'Текстура недоступна, кадр пропущен.');
    drawPatch(current);
    drawChart(current);
  }

  function stop() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }

  function setPlayback(message) {
    play.textContent = index === frames.length - 1 ? 'Повторить' : index < 0 ? 'Запустить' : 'Продолжить';
    status.textContent = message;
  }

  function advance() {
    index += 1;
    const current = filtered[index];
    if (current.action === 'pause') {
      stop();
      setPlayback('Пауза. Проверьте отметку в журнале и нажмите «Продолжить».');
    } else if (index === frames.length - 1) {
      stop();
      const photos = filtered.filter((frame) => frame.action === 'capture').length;
      setPlayback(`Обследование завершено. Секторов для повторной съёмки: ${photos}.`);
    } else if (timer === undefined) {
      setPlayback('Просмотр измерений.');
    }
    render();
  }

  play.addEventListener('click', () => {
    if (timer !== undefined) {
      stop();
      setPlayback('Обследование на паузе.');
      render();
      return;
    }
    if (index === frames.length - 1) index = -1;
    play.textContent = 'Пауза';
    status.textContent = 'Обследование выполняется.';
    timer = setInterval(advance, 470);
    advance();
  });

  step.addEventListener('click', () => {
    stop();
    advance();
  });
  reset.addEventListener('click', () => {
    stop();
    index = -1;
    setPlayback('Готово к запуску.');
    render();
    play.focus();
  });
  timeline.max = frames.length;
  timeline.addEventListener('input', () => {
    stop();
    index = timeline.valueAsNumber - 1;
    setPlayback(index < 0 ? 'Готово к запуску.' : 'Просмотр измерений.');
    render();
  });

  function manualNDVI() {
    const parse = (input) => {
      const text = input.value.trim().replace(',', '.');
      return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
    };
    const red = parse(byId('decision-manual-red'));
    const nir = parse(byId('decision-manual-nir'));
    const indexValue = DecisionModel.ndvi(red, nir);
    byId('decision-manual-result').textContent = indexValue === null
      ? 'Укажите два значения от 0 до 1 с ненулевой суммой.'
      : `NDVI = ${number(indexValue)}. Индекс ${indexValue < Number(ndviLimit.value) ? 'ниже порога' : 'на уровне порога или выше'} (${number(Number(ndviLimit.value))}).`;
  }

  function updateThresholds() {
    const current = settings();
    byId('decision-ndvi-value').value = number(current.ndvi);
    byId('decision-stress-value').value = percent(current.stress);
    filtered = DecisionModel.analyze(frames, current);
    if (index >= 0) {
      stop();
      setPlayback('Решения пересчитаны по новым порогам.');
    }
    if (byId('decision-manual-result').textContent) manualNDVI();
    render();
  }

  ndviLimit.addEventListener('input', updateThresholds);
  stressLimit.addEventListener('input', updateThresholds);
  byId('decision-manual').addEventListener('submit', (event) => {
    event.preventDefault();
    manualNDVI();
  });

  const training = StressWeights.metrics;
  byId('decision-train-count').textContent = training.trainCount;
  byId('decision-test-count').textContent = training.testCount;
  byId('decision-accuracy').textContent = percent(training.accuracy);
  byId('decision-recall').textContent = percent(training.recall);
  byId('decision-training-note').textContent =
    `За ${training.epochs} эпох функция потерь на обучении снизилась с ${number(training.initialLoss)} до ${number(training.trainLoss)}. На проверке при пороге ${percent(training.threshold)} модель нашла ${training.tp} из ${training.tp + training.fn} случаев стресса и дала ${training.fp} ложных срабатывания.`;
  updateThresholds();
})();
