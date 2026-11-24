(() => {
  const byId = (id) => document.getElementById(id);
  const red = byId('raster-red');
  const nir = byId('raster-nir');
  const canvas = byId('raster-map');
  const paint = canvas.getContext('2d');
  const figure = byId('raster-figure');
  const download = byId('raster-download');
  const status = byId('raster-status');
  const format = new Intl.NumberFormat('ru', { maximumFractionDigits: 3 }).format;
  let revision = 0;

  function render(width, height, bands, source) {
    canvas.width = width;
    canvas.height = height;
    const image = paint.createImageData(width, height);
    let count = 0;
    let sum = 0;
    for (let i = 0; i < width * height; i += 1) {
      const [r, n] = bands(i);
      const ndvi = DecisionModel.ndvi(r, n);
      if (ndvi === null) continue;
      const level = Math.round((ndvi + 1) * 127.5);
      image.data.fill(level, 4 * i, 4 * i + 3);
      image.data[4 * i + 3] = 255;
      count += 1;
      sum += ndvi;
    }
    if (!count) throw new Error('В паре нет пикселей с пригодным сигналом.');
    paint.putImageData(image, 0, 0);
    figure.hidden = false;
    download.href = canvas.toDataURL('image/png');
    download.hidden = false;
    status.textContent = `${source} · ${width} × ${height} пикселей. Средний NDVI ${format(sum / count)}. Валидных пикселей ${count}.`;
  }

  async function pixels(source) {
    const bitmap = await createImageBitmap(source, { colorSpaceConversion: 'none' });
    try {
      const { width, height } = bitmap;
      if (width * height > 4_000_000) throw new Error('Выберите изображения размером до 4 мегапикселей.');
      const buffer = document.createElement('canvas');
      buffer.width = width;
      buffer.height = height;
      const context = buffer.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      return { width, height, data: context.getImageData(0, 0, width, height).data };
    } finally {
      bitmap.close();
    }
  }

  async function loadPair(files, source) {
    const request = ++revision;
    figure.hidden = true;
    download.hidden = true;
    if (files.some((file) => !file)) {
      status.textContent = 'Выберите оба канала.';
      return;
    }
    status.textContent = 'Рассчитывается карта NDVI.';
    try {
      const [r, n] = await Promise.all(files.map(async (file) => {
        const blob = typeof file === 'string' ? await (await fetch(file)).blob() : file;
        return pixels(blob);
      }));
      if (request !== revision) return;
      if (r.width !== n.width || r.height !== n.height) throw new Error('Размеры Red и NIR должны совпадать.');
      render(r.width, r.height, (i) => {
        const offset = 4 * i;
        if (r.data[offset + 3] !== 255 || n.data[offset + 3] !== 255) return [];
        if ([r, n].some(({ data }) => data[offset] !== data[offset + 1] || data[offset] !== data[offset + 2])) {
          throw new Error('Загрузите два одноканальных изображения в градациях серого.');
        }
        return [r.data[offset] / 255, n.data[offset] / 255];
      }, source);
    } catch (error) {
      if (request === revision) status.textContent = error.message || 'Не удалось открыть пару изображений.';
    }
  }

  function loadUploadedPair() {
    return loadPair([red.files[0], nir.files[0]], 'Загруженные каналы');
  }

  red.addEventListener('change', loadUploadedPair);
  nir.addEventListener('change', loadUploadedPair);
  byId('raster-demo').addEventListener('click', () => {
    red.value = '';
    nir.value = '';
    loadPair([NdviSample.red, NdviSample.nir], 'USDA NAIP · 20.05.2022');
  });
})();
