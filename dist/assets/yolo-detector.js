const YoloDetector = (() => {
  const inputWidth = 640;
  const inputHeight = 480;
  const lowScore = 0.1;
  const labels = [
    'Человек', 'Велосипед', 'Автомобиль', 'Мотоцикл', 'Самолёт', 'Автобус', 'Поезд', 'Грузовик',
    'Лодка', 'Светофор', 'Гидрант', 'Знак «Стоп»', 'Паркомат', 'Скамейка', 'Птица', 'Кошка',
    'Собака', 'Лошадь', 'Овца', 'Корова', 'Слон', 'Медведь', 'Зебра', 'Жираф', 'Рюкзак', 'Зонт',
    'Сумка', 'Галстук', 'Чемодан', 'Фрисби', 'Лыжи', 'Сноуборд', 'Мяч', 'Воздушный змей',
    'Бейсбольная бита', 'Бейсбольная перчатка', 'Скейтборд', 'Доска для сёрфинга', 'Теннисная ракетка',
    'Бутылка', 'Бокал', 'Чашка', 'Вилка', 'Нож', 'Ложка', 'Миска', 'Банан', 'Яблоко', 'Сэндвич',
    'Апельсин', 'Брокколи', 'Морковь', 'Хот-дог', 'Пицца', 'Пончик', 'Торт', 'Стул', 'Диван',
    'Растение в горшке', 'Кровать', 'Обеденный стол', 'Туалет', 'Телевизор', 'Ноутбук', 'Мышь',
    'Пульт', 'Клавиатура', 'Телефон', 'Микроволновка', 'Духовка', 'Тостер', 'Раковина', 'Холодильник',
    'Книга', 'Часы', 'Ваза', 'Ножницы', 'Плюшевый медведь', 'Фен', 'Зубная щётка',
  ];
  let sessionPromise;

  function loadScript(path) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = path;
      script.onload = () => {
        script.remove();
        resolve();
      };
      script.onerror = () => {
        script.remove();
        reject(new Error('Не удалось прочитать локальные файлы модели.'));
      };
      document.head.append(script);
    });
  }

  async function decompress(base64) {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (byte) => byte.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function initialize() {
    if (typeof DecompressionStream !== 'function' || typeof WebAssembly !== 'object') {
      throw new Error('Для модели требуется современный браузер с поддержкой WebAssembly и gzip.');
    }
    await Promise.all([
      loadScript('../assets/vendor/yolo/ort-1.17.3.wasm.min.js'),
      loadScript('../assets/vendor/yolo/yolov8-data.js'),
    ]);

    const packed = window.dronYoloData;
    delete window.dronYoloData;
    if (!packed || !window.ort) throw new Error('Локальная модель или среда запуска отсутствует.');
    const [wasm, model] = await Promise.all([decompress(packed.wasm), decompress(packed.model)]);
    const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
    const runtime = window.ort;
    runtime.env.wasm.numThreads = 1;
    runtime.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': wasmUrl };
    try {
      return { runtime, session: await runtime.InferenceSession.create(model, { executionProviders: ['wasm'] }) };
    } catch (error) {
      console.error(error);
      throw new Error('Не удалось запустить модель. Проверьте поддержку WebAssembly SIMD в браузере.');
    } finally {
      URL.revokeObjectURL(wasmUrl);
    }
  }

  function session() {
    if (!sessionPromise) {
      sessionPromise = initialize().catch((error) => {
        sessionPromise = null;
        throw error;
      });
    }
    return sessionPromise;
  }

  function imageTensor(image) {
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const scale = Math.min(inputWidth / width, inputHeight / height);
    const resizedWidth = Math.max(1, Math.round(width * scale));
    const resizedHeight = Math.max(1, Math.round(height * scale));
    const left = Math.floor((inputWidth - resizedWidth) / 2);
    const top = Math.floor((inputHeight - resizedHeight) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = inputWidth;
    canvas.height = inputHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#727272';
    ctx.fillRect(0, 0, inputWidth, inputHeight);
    ctx.drawImage(image, left, top, resizedWidth, resizedHeight);
    const rgba = ctx.getImageData(0, 0, inputWidth, inputHeight).data;
    const plane = inputWidth * inputHeight;
    const rgb = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i += 1) {
      const index = i * 4;
      rgb[i] = rgba[index] / 255;
      rgb[plane + i] = rgba[index + 1] / 255;
      rgb[2 * plane + i] = rgba[index + 2] / 255;
    }
    return { rgb, width, height, left, top, scaleX: resizedWidth / width, scaleY: resizedHeight / height };
  }

  function intersectionOverUnion(a, b) {
    const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const overlap = width * height;
    const area = (box) => (box.right - box.left) * (box.bottom - box.top);
    return overlap / (area(a) + area(b) - overlap);
  }

  function decode(output, frame) {
    const [batch, rows, predictions] = output.dims;
    if (batch !== 1 || rows !== labels.length + 4 || !predictions) {
      throw new Error('Модель вернула неподдерживаемый формат результатов.');
    }
    const data = output.data;
    const clamp = (value, max) => Math.max(0, Math.min(value, max));
    const candidates = [];

    for (let i = 0; i < predictions; i += 1) {
      let score = lowScore;
      let category = -1;
      for (let c = 0; c < labels.length; c += 1) {
        const value = data[(4 + c) * predictions + i];
        if (value > score) {
          score = value;
          category = c;
        }
      }
      if (category === -1) continue;

      const cx = data[i];
      const cy = data[predictions + i];
      const halfWidth = data[2 * predictions + i] / 2;
      const halfHeight = data[3 * predictions + i] / 2;
      const box = {
        left: clamp((cx - halfWidth - frame.left) / frame.scaleX, frame.width),
        right: clamp((cx + halfWidth - frame.left) / frame.scaleX, frame.width),
        top: clamp((cy - halfHeight - frame.top) / frame.scaleY, frame.height),
        bottom: clamp((cy + halfHeight - frame.top) / frame.scaleY, frame.height),
      };
      if (box.left < box.right && box.top < box.bottom) candidates.push({ ...box, category, score });
    }

    const detections = [];
    candidates.sort((a, b) => b.score - a.score);
    for (const candidate of candidates) {
      if (detections.some((hit) => hit.category === candidate.category && intersectionOverUnion(hit, candidate) > 0.45)) continue;
      detections.push(candidate);
      if (detections.length === 100) break;
    }
    return detections;
  }

  async function detect(image, onReady) {
    const { runtime, session: model } = await session();
    onReady();
    const frame = imageTensor(image);
    const tensor = new runtime.Tensor('float32', frame.rgb, [1, 3, inputHeight, inputWidth]);
    let output;
    try {
      const result = await model.run({ [model.inputNames[0]]: tensor });
      output = result[model.outputNames[0]];
      return decode(output, frame);
    } finally {
      tensor.dispose();
      output?.dispose();
    }
  }

  return { detect, labels };
})();
