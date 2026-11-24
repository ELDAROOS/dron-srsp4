(() => {
  const byId = (id) => document.getElementById(id);
  const [play, reset, exportMap, exportData] = ['mission-play', 'mission-reset', 'mission-export', 'mission-data'].map(byId);
  const missionMap = FieldMap.create(byId('mission-map'), RoutePlanner);
  const camera = byId('mission-camera');
  const cameraPaint = camera.getContext('2d');
  const log = byId('mission-log');
  const status = byId('mission-status');
  const number = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 }).format;
  const actions = { skip: 'Кадр пропущен', continue: 'Продолжить', pause: 'Зависнуть', capture: 'Повторить съёмку', scheduled: 'Участок уже отмечен' };
  let mission;
  let frames;
  let trail;
  let remainingSlow;
  let nextPacket;
  let requestedPhoto;
  let paused;
  let timer;
  let observations;

  function redraw() {
    const { paint, center } = missionMap;
    missionMap.drawField();
    missionMap.trace(mission.plan.path, '#889394', 1.4, [4, 6]);
    missionMap.trace(trail, '#8cdeed', 2.6);
    missionMap.drawEndpoints();
    for (const frame of frames) {
      if (frame.action === 'capture') {
        const [x, y] = center(MissionModel.toCell({ x: frame.pose.east, y: -frame.pose.north }));
        paint.fillStyle = '#a8e7cc';
        paint.fillRect(x - 4, y - 4, 8, 8);
      }
      for (const point of frame.detections) {
        const [x, y] = center(MissionModel.toCell(point));
        paint.fillStyle = '#f0a570';
        paint.fillRect(x - 4, y - 4, 8, 8);
      }
    }
    const [x, y] = center(MissionModel.toCell(mission.flight.position));
    paint.fillStyle = '#eaf9ff';
    paint.beginPath();
    paint.arc(x, y, 5, 0, 2 * Math.PI);
    paint.fill();
    byId('mission-speed').textContent = number(Math.hypot(mission.flight.velocity.x, mission.flight.velocity.y));
    const repeats = frames.length - nextPacket;
    byId('mission-count').textContent = `${nextPacket} из ${mission.packets.length}${repeats ? ` + ${repeats} повтор` : ''}`;
  }

  function showCamera(frame) {
    const { width, height } = camera;
    cameraPaint.fillStyle = '#171b1c';
    cameraPaint.fillRect(0, 0, width, height);
    if (frame?.image) {
      const { image } = frame;
      const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
      const left = (width - image.naturalWidth * scale) / 2;
      const top = (height - image.naturalHeight * scale) / 2;
      cameraPaint.drawImage(image, left, top, image.naturalWidth * scale, image.naturalHeight * scale);
      cameraPaint.lineWidth = 3;
      cameraPaint.strokeStyle = '#ffbf7c';
      for (const { box } of frame.detections) {
        cameraPaint.strokeRect(left + box.left * scale, top + box.top * scale,
          (box.right - box.left) * scale, (box.bottom - box.top) * scale);
      }
    } else if (frame?.patch) {
      const size = height / 8;
      const offset = (width - height) / 2;
      for (const [i, value] of frame.patch.entries()) {
        const level = Math.round(value * 255);
        cameraPaint.fillStyle = `rgb(${level} ${level} ${level})`;
        cameraPaint.fillRect(offset + i % 8 * size, Math.floor(i / 8) * size, size, size);
      }
    }
    byId('mission-camera-note').textContent = frame?.image ? 'Архивный кадр и рамка YOLOv8'
      : frame?.patch ? 'Синтетическая текстура участка' : frame ? 'Кадр не поступил' : 'Ожидание кадра';
  }

  function appendRow(frame, feedback) {
    if (frames.length === 1) log.replaceChildren();
    const row = log.insertRow(0);
    const readings = [
      `${frame.id} · ${number(frame.flightTime)} с`,
      `${frame.gps.lat.toFixed(6)}, ${frame.gps.lon.toFixed(6)}`,
      frame.index === null ? '—' : number(frame.index),
      frame.probability === null ? '—' : `${number(frame.probability * 100)}%`,
      frame.forecast === null ? '—' : number(frame.forecast),
      actions[frame.action], feedback,
    ];
    for (const reading of readings) row.insertCell().textContent = reading;
  }

  function updateLinks() {
    const points = frames.flatMap((frame) => frame.detections.map(({ label, x, y }) => [label, +x.toFixed(3), +y.toFixed(3)]))
      .filter(([, x, y]) => x >= 0 && x <= 360 && y >= 0 && y <= 240).slice(0, 12);
    const map = byId('mission-slam');
    map.hidden = !points.length;
    if (points.length) map.href = '05-karta.html?' + new URLSearchParams({ objects: JSON.stringify(points) }) + '#slam-map';
    exportMap.disabled = !frames.length;
    exportData.disabled = !frames.length;
  }

  function record(packet) {
    const frame = MissionModel.join(mission, packet, observations);
    const readings = DecisionModel.analyze([...frames, frame], { ndvi: .35, stress: .60 });
    const result = readings.at(-1);
    let feedback = 'Уставка движения 7 м/с.';
    if (packet.repeat) {
      feedback = `Внеплановый кадр получен. NDVI ${number(result.index)}.`;
    }
    if (result.action === 'capture') {
      requestedPhoto = { frame: packet, due: mission.flight.elapsed + 1.5 };
      remainingSlow = 90;
      feedback = 'PID получает уставку 3 м/с. Запрошен повторный замер.';
    } else if (result.action === 'pause') {
      paused = true;
      const detection = result.detections.find(({ label }) => label === result.object);
      feedback = `YOLOv8: ${detection.label}, ${number(detection.box.score * 100)}%. PID получает уставку 0 м/с.`;
      status.textContent = 'Обнаружена техника. Симулятор тормозит до зависания.';
    } else if (result.action === 'skip') {
      feedback = 'Запись GPS сохранена. Кадр отсутствует, модель его пропустила.';
    }
    result.command = paused ? 0 : remainingSlow ? 3 : 7;
    frames.push(result);
    showCamera(result);
    appendRow(result, feedback);
    updateLinks();
  }

  function tick() {
    for (let i = 0; i < 8 && mission.flight.outcome === 'flying'; i += 1) {
      MissionModel.advance(mission, paused ? 0 : remainingSlow ? 3 : 7, 1);
      remainingSlow = Math.max(0, remainingSlow - 1);
      if (paused) continue;
      const packet = mission.packets[nextPacket];
      if (requestedPhoto && mission.flight.elapsed >= requestedPhoto.due) {
        const capture = requestedPhoto.frame;
        requestedPhoto = null;
        record({
          ...capture, id: `${capture.id}R`, repeat: true, photo: false,
          red: capture.red * 1.02, nir: capture.nir * .98,
        });
      } else if (packet && mission.flight.distance >= packet.distance - 0.0001) {
        nextPacket += 1;
        record(packet);
      }
    }
    trail.push(MissionModel.toCell(mission.flight.position));
    redraw();
    if (mission.flight.outcome !== 'flying' || (paused && Math.hypot(mission.flight.velocity.x, mission.flight.velocity.y) < .15)) {
      stop();
      if (mission.flight.outcome === 'arrived') status.textContent = 'Полёт завершён. Файлы доступны для выгрузки.';
      else if (mission.flight.outcome !== 'flying') status.textContent = 'Прогон остановлен автопилотом. Можно сохранить обработанные данные.';
      else status.textContent = 'Скорость ниже 0,15 м/с. Продолжите прогон после подтверждения.';
      play.disabled = mission.flight.outcome !== 'flying';
      play.textContent = paused ? 'Подтвердить и продолжить' : 'Запустить';
    }
  }

  function stop() {
    clearInterval(timer);
    timer = undefined;
  }

  function clear() {
    stop();
    mission = MissionModel.create();
    frames = [];
    trail = [MissionModel.toCell(mission.flight.position)];
    remainingSlow = 0;
    nextPacket = 0;
    requestedPhoto = null;
    paused = false;
    play.disabled = false;
    play.textContent = 'Запустить';
    reset.disabled = true;
    log.innerHTML = '<tr><td colspan="7">Журнал заполнится во время прогона.</td></tr>';
    status.textContent = 'Готово к запуску.';
    showCamera();
    redraw();
    updateLinks();
  }

  async function recognize() {
    const image = new Image();
    image.src = dronSampleFrame;
    await image.decode();
    const boxes = await YoloDetector.detect(image, () => {
      status.textContent = 'YOLOv8 анализирует архивный кадр.';
    });
    return { image, boxes: boxes.filter(({ score }) => score >= .30).slice(0, 12) };
  }

  play.addEventListener('click', async () => {
    if (timer !== undefined) {
      stop();
      play.textContent = paused ? 'Продолжить торможение' : 'Продолжить';
      status.textContent = 'Воспроизведение приостановлено.';
      return;
    }
    if (!observations) {
      play.disabled = true;
      reset.disabled = true;
      status.textContent = 'Загружается локальная модель YOLOv8.';
      try {
        observations = await recognize();
      } catch (error) {
        status.textContent = error instanceof DOMException ? 'Не удалось декодировать архивный кадр.' : error.message;
        play.disabled = false;
        return;
      }
      play.disabled = false;
    }
    if (paused && Math.hypot(mission.flight.velocity.x, mission.flight.velocity.y) < .15) paused = false;
    reset.disabled = false;
    play.textContent = 'Пауза';
    status.textContent = paused ? 'Симулятор завершает торможение.' : 'PID ведёт дрон по маршруту. Данные привязаны к GPS.';
    timer = setInterval(tick, 45);
  });

  function download(name, type, content) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([content], { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  reset.addEventListener('click', clear);
  exportMap.addEventListener('click', () => download('dron-mission.geojson', 'application/geo+json',
    JSON.stringify(MissionModel.geoJSON(frames), null, 2)));
  exportData.addEventListener('click', () => {
    const lines = ['time_s,latitude,longitude,red,nir'];
    for (const frame of frames) {
      lines.push([frame.flightTime.toFixed(2), frame.gps.lat.toFixed(8), frame.gps.lon.toFixed(8), frame.red, frame.nir].join(','));
    }
    download('dron-telemetry.csv', 'text/csv', lines.join('\n') + '\n');
  });
  clear();
})();
