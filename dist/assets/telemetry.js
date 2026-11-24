const DEMO_CSV = `time_s,latitude,longitude,red,nir
0,43.200010,76.900007,0.24,0.53
1,43.200043,76.900025,0.22,0.51
2,43.200023,76.900013,0.26,0.54
3,,,0.24,0.51
4,43.200056,76.900031,0.30,0.38
5,43.200047,76.900025,0.21,0.50
6,43.200066,76.900041,0.23,0.55
7,43.200072,76.900043,0.28,0.45`;
const FIELDS = ['time_s', 'latitude', 'longitude', 'red', 'nir'];
const PREVIEW_LIMIT = 100;

function readNumber(field, separator) {
  let value = (field ?? '').trim().replace(/^"([^"]*)"$/, '$1').trim();
  if (separator === ';') value = value.replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseTelemetry(csv) {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).filter((line) => line.trim());
  const header = lines.shift() ?? '';
  const separator = header.includes(';') ? ';' : ',';
  const headings = header.split(separator).map((cell) => cell.trim().replace(/^"([^"]*)"$/, '$1'));
  const columns = FIELDS.map((field) => headings.indexOf(field));
  if (columns.includes(-1) || new Set(headings).size !== headings.length) {
    throw new Error('В заголовке CSV должны быть поля time_s, latitude, longitude, red и nir.');
  }
  if (!lines.length || lines.length > 10000) {
    throw new Error('Добавьте от 1 до 10 000 строк измерений.');
  }

  return lines.map((line) => {
    const cells = line.split(separator);
    const values = columns.map((column) => readNumber(cells[column], separator));
    return {
      ...Object.fromEntries(FIELDS.map((field, index) => [field, values[index]])),
      correctWidth: cells.length === headings.length,
    };
  });
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function longitudeDelta(degrees) {
  if (degrees > 180) return degrees - 360;
  if (degrees < -180) return degrees + 360;
  return degrees;
}

function prepareTelemetry(rows) {
  const times = new Set();
  const valid = rows.filter((row) => {
    const possible = row.correctWidth && FIELDS.every((field) => Number.isFinite(row[field]))
      && row.time_s >= 0 && Math.abs(row.latitude) <= 90 && Math.abs(row.longitude) <= 180
      && row.red >= 0 && row.red <= 1 && row.nir >= 0 && row.nir <= 1;
    if (!possible || times.has(row.time_s)) return false;
    times.add(row.time_s);
    return true;
  }).sort((left, right) => left.time_s - right.time_s);

  const red = valid.map((row) => row.red);
  const min = red.length ? Math.min(...red) : null;
  const max = red.length ? Math.max(...red) : null;
  const cleaned = valid.map((row, index) => {
    // Ignore measurements across a gap in the nominal 1 Hz series.
    const nearby = valid.slice(Math.max(0, index - 1), index + 2)
      .filter(({ time_s }) => Math.abs(time_s - row.time_s) <= 1);
    const offset = median(nearby.map(({ longitude }) => longitudeDelta(longitude - row.longitude)));
    return {
      ...row,
      latitude: median(nearby.map((point) => point.latitude)),
      longitude: longitudeDelta(row.longitude + offset),
      red_normalized: max === min ? 0 : (row.red - min) / (max - min),
    };
  });

  return { cleaned, removed: rows.length - cleaned.length };
}

function csvForRows(rows) {
  const columns = [...FIELDS, 'red_normalized'];
  return columns.join(',') + '\n'
    + rows.map((row) => columns.map((field) => row[field]).join(',')).join('\n') + '\n';
}

function downloadCsv(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const selectTelemetry = (selector) => document.querySelector(selector);
const numberFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 6 });
const formatValue = (value) => Number.isFinite(value) ? numberFormat.format(value) : '—';
const processButton = selectTelemetry('#process');
const tableBody = selectTelemetry('#telemetry');
const input = selectTelemetry('#telemetry-file');
const exportButton = selectTelemetry('#export-telemetry');
const inputStatus = selectTelemetry('#telemetry-input-status');
let rawRows = [];
let prepared;
let processed = false;

function setTelemetry(csv, label) {
  const parsed = parseTelemetry(csv);
  rawRows = parsed;
  prepared = prepareTelemetry(rawRows);
  processed = false;
  selectTelemetry('#dataset-name').textContent = label;
  inputStatus.textContent = '';
  renderTelemetry();
}

function renderTelemetry() {
  const rows = processed ? prepared.cleaned : rawRows;
  selectTelemetry('#normalized-heading').hidden = !processed;
  tableBody.replaceChildren(...rows.slice(0, PREVIEW_LIMIT).map((point) => {
    const row = document.createElement('tr');
    const columns = processed ? [...FIELDS, 'red_normalized'] : FIELDS;
    for (const field of columns) {
      const cell = document.createElement('td');
      cell.textContent = formatValue(point[field]);
      row.append(cell);
    }
    return row;
  }));

  selectTelemetry('#row-count').textContent = rows.length;
  selectTelemetry('#discard-count').textContent = processed ? prepared.removed : '—';
  selectTelemetry('#preview-count').textContent = Math.min(rows.length, PREVIEW_LIMIT);
  selectTelemetry('#processing-status').textContent = processed
    ? (rows.length ? 'Координаты сглажены. Исходные значения Red и NIR сохранены в результате.'
      : 'Нет корректных записей. Проверьте координаты, время измерения и значения Red и NIR.')
    : 'Показаны исходные данные. Знак «—» обозначает пропуск или некорректное число.';
  processButton.textContent = processed ? 'Показать исходные данные' : 'Обработать данные';
  exportButton.disabled = !processed || !rows.length;
}

input.addEventListener('change', async () => {
  const file = input.files[0];
  if (!file) return;
  try {
    if (file.size > 1024 * 1024) throw new Error('Выберите CSV размером до 1 МБ.');
    const text = await file.text();
    if (input.files[0] === file) setTelemetry(text, file.name);
  } catch (error) {
    if (input.files[0] === file) {
      inputStatus.textContent = error.message || 'Не удалось прочитать CSV.';
      input.value = '';
    }
  }
});

selectTelemetry('#demo-telemetry').addEventListener('click', () => {
  input.value = '';
  setTelemetry(DEMO_CSV, 'Синтетический набор · 8 измерений с шагом 1 с');
});
selectTelemetry('#download-example').addEventListener('click', () => downloadCsv('srsp4-example.csv', DEMO_CSV + '\n'));
processButton.addEventListener('click', () => {
  processed = !processed;
  renderTelemetry();
});
exportButton.addEventListener('click', () => downloadCsv('srsp4-cleaned.csv', csvForRows(prepared.cleaned)));

setTelemetry(DEMO_CSV, 'Синтетический набор · 8 измерений с шагом 1 с');
