(() => {
  const byId = (id) => document.getElementById(id);
  const run = byId('detection-run');
  const file = byId('detection-file');
  const demo = byId('detection-demo');
  const threshold = byId('detection-threshold');
  const thresholdValue = byId('detection-threshold-value');
  const status = byId('detection-status');
  const source = byId('detection-source');
  const credit = byId('detection-credit');
  const canvas = byId('detection-canvas');
  const paint = canvas.getContext('2d');
  const results = byId('detection-results');
  const calibration = byId('detection-calibrate');
  const mapControls = byId('detection-map-controls');
  const widthInput = byId('detection-ground-width');
  const heightInput = byId('detection-ground-height');
  const mapWrap = byId('detection-map-wrap');
  const map = byId('detection-map');
  const extent = byId('detection-map-extent');
  const localHeading = byId('detection-local-heading');
  const calibrationNote = byId('detection-map-caption');
  const format = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format;
  const vehicles = new Set([1, 2, 3, 5, 6, 7, 8]);

  let frame;
  let isDemo = false;
  let busy = false;
  let detections = null;

  function buttons() {
    file.disabled = busy;
    run.disabled = busy || !frame;
    demo.disabled = busy || isDemo;
  }

  function dimensions() {
    if (!calibration.checked || !widthInput.value || !heightInput.value
      || !widthInput.validity.valid || !heightInput.validity.valid) return null;
    return { width: widthInput.valueAsNumber, height: heightInput.valueAsNumber };
  }

  function objectCenter(box) {
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  }

  function draw(visible) {
    if (!frame) return;
    const scale = Math.min(1, 1440 / Math.max(frame.naturalWidth, frame.naturalHeight));
    canvas.width = Math.max(1, Math.round(frame.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(frame.naturalHeight * scale));
    const sx = canvas.width / frame.naturalWidth;
    const sy = canvas.height / frame.naturalHeight;
    paint.fillStyle = '#222';
    paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.drawImage(frame, 0, 0, canvas.width, canvas.height);

    const fontSize = Math.max(10, Math.min(23, Math.round(canvas.width / 39)));
    paint.font = `650 ${fontSize}px system-ui`;
    paint.textBaseline = 'middle';
    paint.lineWidth = Math.max(1, fontSize / 7);
    for (const [index, box] of visible.entries()) {
      const x = box.left * sx;
      const y = box.top * sy;
      const color = vehicles.has(box.category) ? '#ffd79a' : '#a1ecf3';
      paint.strokeStyle = color;
      paint.strokeRect(x, y, (box.right - box.left) * sx, (box.bottom - box.top) * sy);
      const label = `${index + 1} · ${YoloDetector.labels[box.category]} ${Math.round(box.score * 100)}%`;
      const tagWidth = Math.min(canvas.width, paint.measureText(label).width + 12);
      const left = Math.max(0, Math.min(x, canvas.width - tagWidth));
      const top = Math.max(0, Math.min(y - fontSize - 7, canvas.height - fontSize - 7));
      paint.fillStyle = color;
      paint.fillRect(left, top, tagWidth, fontSize + 7);
      paint.fillStyle = '#171a1c';
      paint.fillText(label, left + 6, top + (fontSize + 7) / 2, Math.max(1, tagWidth - 12));
    }
  }

  function render() {
    const minimum = Number(threshold.value);
    const visible = (detections ?? []).filter(({ score }) => score >= minimum / 100);
    const ground = dimensions();
    thresholdValue.value = `${minimum}%`;
    localHeading.hidden = !ground;
    mapControls.hidden = !calibration.checked;
    mapWrap.hidden = !ground || !frame;
    calibrationNote.textContent = ground
      ? (isDemo ? 'Для учебного кадра размеры области условные.' : 'Масштаб применяется к центрам рамок.')
      : 'Введите ширину и высоту области больше нуля.';

    draw(visible);
    canvas.setAttribute('aria-label', `Кадр для распознавания. ${detections === null ? 'Анализ ещё не запущен.' : `Объектов при текущем пороге: ${visible.length}.`}`);
    results.replaceChildren();
    map.replaceChildren();
    if (ground) {
      writeMap(visible, ground);
    }

    if (!visible.length) {
      const row = results.insertRow();
      const cell = row.insertCell();
      cell.colSpan = ground ? 6 : 5;
      cell.textContent = detections === null ? 'Запустите распознавание.' : 'При выбранном пороге объектов не найдено.';
      return;
    }

    for (const [index, box] of visible.entries()) {
      const row = results.insertRow();
      const number = document.createElement('th');
      number.scope = 'row';
      number.textContent = index + 1;
      row.append(number);
      const center = objectCenter(box);
      const values = [YoloDetector.labels[box.category], `${format(box.score * 100)}%`,
        `${Math.round(center.x)} / ${Math.round(center.y)}`];
      if (ground) {
        values.push(`${format(center.x / frame.naturalWidth * ground.width)} / ${format((1 - center.y / frame.naturalHeight) * ground.height)}`);
      }
      values.push(vehicles.has(box.category) ? 'Возможное препятствие' : 'Объект');
      for (const value of values) row.insertCell().textContent = value;
    }
  }

  function writeMap(visible, ground) {
    extent.textContent = `${format(ground.width)} × ${format(ground.height)} м`;
    map.setAttribute('aria-label', `Локальная карта ${extent.textContent}. Отмечено объектов: ${visible.length}.`);
    for (const [index, box] of visible.entries()) {
      const pin = document.createElement('span');
      const center = objectCenter(box);
      pin.className = 'detection-pin';
      pin.style.left = `${center.x / frame.naturalWidth * 100}%`;
      pin.style.top = `${center.y / frame.naturalHeight * 100}%`;
      pin.textContent = index + 1;
      map.append(pin);
    }
  }

  async function setFrame(url, name, sample) {
    busy = true;
    buttons();
    status.textContent = 'Открывается кадр…';
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (image.naturalWidth * image.naturalHeight > 32_000_000) {
        throw new Error('Кадр больше 32 мегапикселей.');
      }
      frame = image;
      isDemo = sample;
      detections = null;
      credit.hidden = !isDemo;
      calibration.checked = isDemo;
      widthInput.value = isDemo ? '68' : '';
      heightInput.value = isDemo ? '51' : '';
      source.textContent = `${name} · ${frame.naturalWidth} × ${frame.naturalHeight} px`;
      status.textContent = 'Кадр готов к распознаванию.';
      render();
    } catch (error) {
      console.error(error);
      status.textContent = 'Не удалось открыть кадр. Выберите PNG, JPEG или WebP до 32 мегапикселей.';
    } finally {
      busy = false;
      buttons();
    }
  }

  function sample() {
    return setFrame(dronSampleFrame, 'Учебный аэрофотоснимок', true);
  }

  file.addEventListener('change', async () => {
    const selected = file.files[0];
    if (!selected) return;
    file.value = '';
    if (selected.size > 15 * 1024 * 1024) {
      status.textContent = 'Выберите файл размером до 15 МБ.';
      return;
    }
    const url = URL.createObjectURL(selected);
    try {
      await setFrame(url, selected.name, false);
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  run.addEventListener('click', async () => {
    if (!frame || busy) return;
    busy = true;
    buttons();
    status.textContent = 'Подготовка YOLOv8n…';
    try {
      detections = await YoloDetector.detect(frame, () => {
        status.textContent = 'YOLOv8n анализирует кадр…';
      });
      render();
      status.textContent = 'Распознавание завершено. Порог уверенности можно изменить.';
    } catch (error) {
      console.error(error);
      status.textContent = error.message || 'Распознавание не удалось.';
    } finally {
      busy = false;
      buttons();
    }
  });

  demo.addEventListener('click', sample);
  for (const input of [threshold, calibration, widthInput, heightInput]) input.addEventListener('input', render);
  sample();
})();
