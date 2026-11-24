(() => {
  const byId = (id) => document.getElementById(id);
  const form = byId('coordinates-form');
  const geographicFields = byId('coordinate-geographic');
  const localFields = byId('coordinate-local');
  const results = byId('coordinate-result');
  const status = byId('coordinate-status');
  const table = byId('coordinate-controls');
  const radios = [...form.querySelectorAll('input[name="coordinate-direction"]')];
  const geographicKeys = ['lat', 'lon', 'height'];
  const localKeys = ['east', 'north', 'up'];
  const resultLabels = ['first', 'second', 'third'];
  const meters = new Intl.NumberFormat('ru', { maximumFractionDigits: 3 }).format;
  const degrees = new Intl.NumberFormat('ru', { minimumFractionDigits: 8, maximumFractionDigits: 8 }).format;
  const defaults = {
    'origin-lat': '43.303000', 'origin-lon': '77.041000', 'origin-height': '700',
    'point-lat': '43.302100', 'point-lon': '77.043100', 'point-height': '706',
    'point-east': '100', 'point-north': '-25', 'point-up': '0',
  };
  const example = [
    ['Начало карты', 0, 0],
    ['100 м к востоку', 100, 0],
    ['100 м к югу', 0, 100],
    ['Противоположный угол', 360, 240],
  ];
  let mode = 'forward';

  function importedPoints() {
    const value = new URLSearchParams(location.search).get('landmarks');
    if (!value || value.length > 4096) return null;
    try {
      const points = JSON.parse(value);
      if (!Array.isArray(points) || !points.length || points.length > 18) return null;
      if (points.every((point) => Array.isArray(point) && point.length === 3
        && typeof point[0] === 'string' && point[0].trim().length > 0 && point[0].length <= 80
        && Number.isFinite(point[1]) && Number.isFinite(point[2]))) return points;
    } catch {
      return null;
    }
    return null;
  }

  const imported = importedPoints();
  const points = imported ?? example;

  function inputNumber(input, key) {
    const text = input.value.trim().replace(',', '.');
    const value = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
    const bounds = key === 'lat' ? 90 : key === 'lon' ? 180 : Infinity;
    if (!Number.isFinite(value) || Math.abs(value) > bounds) {
      const label = input.labels[0].textContent.trim();
      const details = Number.isFinite(bounds) ? `число от −${bounds} до ${bounds}` : 'конечное число';
      const subject = input.id.startsWith('origin-') ? 'Точка отсчёта' : 'Входная точка';
      const error = new Error(`${subject}. Поле «${label}» должно содержать ${details}.`);
      error.field = input;
      throw error;
    }
    return value;
  }

  function read(prefix, keys) {
    return Object.fromEntries(keys.map((key) => [key, inputNumber(byId(`${prefix}-${key}`), key)]));
  }

  function meterText(value) {
    return meters(Math.abs(value) < .0005 ? 0 : value);
  }

  function closureError(frame, local, geographic = frame.reverse(local)) {
    const repeated = frame.forward(geographic);
    const error = Math.hypot(repeated.east - local.east, repeated.north - local.north, repeated.up - local.up);
    return error < 1e-6 ? '< 0,001 мм' : `${meters(error * 1000)} мм`;
  }

  function convertPoint(frame) {
    const input = read('point', mode === 'forward' ? geographicKeys : localKeys);
    const geographic = mode === 'forward' ? input : frame.reverse(input);
    const local = mode === 'forward' ? frame.forward(input) : input;
    if (![...Object.values(geographic), ...Object.values(local)].every(Number.isFinite)) {
      throw new Error('Смещения слишком велики для расчёта. Проверьте входные данные.');
    }
    return { geographic, local };
  }

  function renderResult(frame, geographic, local) {
    const sphere = frame.onSphere(geographic);
    const information = mode === 'forward'
      ? [['Восток E, м', meterText(local.east)], ['Север N, м', meterText(local.north)], ['Верх U, м', meterText(local.up)]]
      : [['Широта, °', degrees(geographic.lat)], ['Долгота, °', degrees(geographic.lon)], ['Высота, м', meterText(geographic.height)]];
    for (const [i, [label, value]] of information.entries()) {
      byId(`result-label-${resultLabels[i]}`).textContent = label;
      byId(`result-${resultLabels[i]}`).textContent = value;
    }
    byId('coordinate-system').textContent = mode === 'forward' ? 'ENU' : 'WGS‑84';
    byId('coordinate-distance').textContent = `${meterText(Math.hypot(local.east, local.north))} м`;
    byId('coordinate-approximation').textContent =
      `${meterText(Math.hypot(local.east - sphere.east, local.north - sphere.north))} м`;
    byId('coordinate-roundtrip').textContent = closureError(frame, local, mode === 'reverse' ? geographic : undefined);
    results.hidden = false;
  }

  function clearControlRows(message) {
    table.replaceChildren();
    const cell = table.insertRow().insertCell();
    cell.colSpan = 7;
    cell.textContent = message;
  }

  function renderControlRows(frame) {
    table.replaceChildren(...points.map(([name, x, y]) => {
      const local = { east: x, north: -y, up: 0 };
      const geographic = frame.reverse(local);
      const row = document.createElement('tr');
      const label = document.createElement('th');
      label.scope = 'row';
      label.textContent = name;
      row.append(label);
      const values = [meterText(local.east), meterText(local.north), degrees(geographic.lat), degrees(geographic.lon),
        meterText(geographic.height), closureError(frame, local, geographic)];
      for (const value of values) row.insertCell().textContent = value;
      return row;
    }));
  }

  function calculate(focusInvalid = false, announce = true) {
    for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
    results.hidden = true;
    try {
      const frame = Geodesy.localFrame(read('origin', geographicKeys));
      try {
        renderControlRows(frame);
      } catch {
        clearControlRows('Контрольные точки не удалось привязать к выбранной точке отсчёта.');
      }
      const { geographic, local } = convertPoint(frame);
      renderResult(frame, geographic, local);
      status.textContent = announce ? 'Координаты рассчитаны.' : '';
    } catch (error) {
      if (error.field?.id.startsWith('origin-')) clearControlRows('Проверьте значения точки отсчёта.');
      status.textContent = error.message;
      error.field?.setAttribute('aria-invalid', 'true');
      if (focusInvalid) error.field?.focus();
    }
  }

  function showMode() {
    geographicFields.hidden = mode !== 'forward';
    geographicFields.disabled = geographicFields.hidden;
    localFields.hidden = mode !== 'reverse';
    localFields.disabled = localFields.hidden;
    for (const radio of radios) radio.checked = radio.value === mode;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    calculate(true);
  });
  form.addEventListener('input', (event) => {
    if (event.target.type === 'radio') return;
    event.target.removeAttribute('aria-invalid');
    results.hidden = true;
    status.textContent = 'Нажмите «Преобразовать», чтобы обновить результат.';
    if (event.target.id.startsWith('origin-')) clearControlRows('Пересчитайте точки для нового начала координат.');
  });

  for (const radio of radios) {
    radio.addEventListener('change', () => {
      try {
        const frame = Geodesy.localFrame(read('origin', geographicKeys));
        const conversion = convertPoint(frame);
        const output = mode === 'forward' ? conversion.local : conversion.geographic;
        for (const [key, value] of Object.entries(output)) {
          const digits = key === 'lat' || key === 'lon' ? 10 : 6;
          byId(`point-${key}`).value = Number(value.toFixed(digits));
        }
      } catch {
        // When the current input is incomplete, keep the last entries of the other direction.
      }
      mode = radio.value;
      showMode();
      calculate(false, false);
    });
  }

  byId('coordinate-example').addEventListener('click', () => {
    for (const [id, value] of Object.entries(defaults)) byId(id).value = value;
    mode = 'forward';
    showMode();
    calculate(false, false);
  });

  byId('coordinate-control-source').textContent = imported
    ? `Точек из этапа 5: ${imported.length}. В таблице показана их учебная привязка к заданной точке отсчёта.`
    : 'Четыре учебные точки участка. Чтобы преобразовать ориентиры SLAM или объекты YOLOv8, откройте «Следующий этап» с карты, на которой они уже появились.';
  showMode();
  calculate(false, false);
})();
