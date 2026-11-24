const selectFrame = (selector) => document.querySelector(selector);
const beforeFrame = selectFrame('#frame-before');
const afterFrame = selectFrame('#frame-after');
const frameStatus = selectFrame('#frame-status');
const frameInput = selectFrame('#frame-file');
const framePair = selectFrame('#frame-pair');
const liveVideo = selectFrame('#camera-preview');
const cameraButton = selectFrame('#camera-toggle');
const captureButton = selectFrame('#camera-capture');

let cvLoading;
let stream;
let cameraRequest = 0;
let frameRequest = 0;

function loadOpenCv() {
  if (!cvLoading) {
    cvLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'assets/vendor/opencv-4.13.0.js';
      const fail = () => {
        script.remove();
        reject(new Error('Не удалось загрузить OpenCV.js. Проверьте наличие файла библиотеки в проекте.'));
      };
      const timeout = setTimeout(fail, 15000);
      script.onerror = () => {
        clearTimeout(timeout);
        fail();
      };
      script.onload = () => {
        if (typeof window.cv?.then !== 'function') {
          clearTimeout(timeout);
          fail();
          return;
        }
        window.cv.then((api) => {
          clearTimeout(timeout);
          // OpenCV 4.13 exposes a thenable module. The wrapper keeps it from being adopted again.
          resolve({ api });
        });
      };
      document.head.append(script);
    }).catch((error) => {
      cvLoading = null;
      throw error;
    });
  }
  return cvLoading;
}

async function processFrame(source, width, height, label, request) {
  const scale = Math.min(1, 960 / Math.max(width, height));
  beforeFrame.width = Math.max(1, Math.round(width * scale));
  beforeFrame.height = Math.max(1, Math.round(height * scale));
  beforeFrame.getContext('2d').drawImage(source, 0, 0, beforeFrame.width, beforeFrame.height);
  beforeFrame.hidden = false;
  afterFrame.hidden = true;
  framePair.hidden = false;
  frameStatus.textContent = 'Обработка кадра в OpenCV.js…';

  const { api } = await loadOpenCv();
  if (request !== frameRequest) return;

  const original = api.imread(beforeFrame);
  let filtered;
  try {
    filtered = new api.Mat();
    api.medianBlur(original, filtered, 3);
    api.imshow(afterFrame, filtered);
    afterFrame.hidden = false;
    frameStatus.textContent = `${label} · ${beforeFrame.width} × ${beforeFrame.height} · медианный фильтр 3 × 3`;
  } finally {
    filtered?.delete();
    original.delete();
  }
}

function reportFrameError(error, request) {
  if (request === frameRequest) {
    frameStatus.textContent = error.message || 'Не удалось обработать кадр.';
  }
}

function makeDemoFrame() {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 270;
  const drawing = canvas.getContext('2d');
  drawing.fillStyle = '#576737';
  drawing.fillRect(0, 0, canvas.width, canvas.height);
  for (let row = -260; row < 560; row += 35) {
    drawing.beginPath();
    drawing.moveTo(row, 0);
    drawing.lineTo(row + 160, 270);
    drawing.lineWidth = 19;
    drawing.strokeStyle = row % 70 === 20 ? '#a4ab50' : '#7e943e';
    drawing.stroke();
  }
  let random = 119;
  for (let i = 0; i < 4600; i += 1) {
    random = (16807 * random) % 2147483647;
    const x = random % canvas.width;
    random = (16807 * random) % 2147483647;
    const y = random % canvas.height;
    drawing.fillStyle = i % 2 ? '#f6f4de' : '#171a10';
    drawing.fillRect(x, y, 1, 1);
  }
  return canvas;
}

selectFrame('#demo-frame').addEventListener('click', async () => {
  const request = ++frameRequest;
  frameInput.value = '';
  try {
    const sample = makeDemoFrame();
    await processFrame(sample, sample.width, sample.height, 'Синтетический кадр', request);
  } catch (error) {
    reportFrameError(error, request);
  }
});

frameInput.addEventListener('change', async () => {
  const file = frameInput.files[0];
  if (!file) return;
  const request = ++frameRequest;
  let url;
  try {
    if (file.size > 15 * 1024 * 1024) throw new Error('Выберите изображение размером до 15 МБ.');
    url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error('Не удалось открыть изображение. Выберите файл PNG, JPEG или WebP.');
    }
    if (request !== frameRequest) return;
    await processFrame(image, image.naturalWidth, image.naturalHeight, file.name, request);
  } catch (error) {
    reportFrameError(error, request);
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (request === frameRequest) frameInput.value = '';
  }
});

function stopCamera() {
  cameraRequest += 1;
  delete cameraButton.dataset.pending;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  liveVideo.srcObject = null;
  liveVideo.hidden = true;
  captureButton.disabled = true;
  cameraButton.textContent = 'Включить камеру';
}

cameraButton.addEventListener('click', async () => {
  if (stream || cameraButton.dataset.pending) {
    stopCamera();
    selectFrame('#camera-status').textContent = 'Камера выключена.';
    return;
  }

  const status = selectFrame('#camera-status');
  if (!navigator.mediaDevices?.getUserMedia) {
    status.textContent = 'Камера недоступна в этой вкладке. Откройте приложение на localhost или загрузите кадр.';
    return;
  }

  const request = ++cameraRequest;
  cameraButton.dataset.pending = 'true';
  cameraButton.textContent = 'Отменить';
  status.textContent = 'Ожидание разрешения браузера…';
  try {
    const opened = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    if (request !== cameraRequest) {
      opened.getTracks().forEach((track) => track.stop());
      return;
    }

    stream = opened;
    liveVideo.srcObject = opened;
    liveVideo.hidden = false;
    await liveVideo.play();
    if (request !== cameraRequest) return;
    captureButton.disabled = false;
    cameraButton.textContent = 'Выключить камеру';
    status.textContent = 'Камера включена. Сделайте кадр для обработки.';
  } catch {
    if (request === cameraRequest) {
      stopCamera();
      status.textContent = 'Не удалось включить камеру. Проверьте подключение и разрешение браузера.';
    }
  } finally {
    if (request === cameraRequest) delete cameraButton.dataset.pending;
  }
});

captureButton.addEventListener('click', async () => {
  if (!liveVideo.videoWidth) return;
  const request = ++frameRequest;
  try {
    await processFrame(liveVideo, liveVideo.videoWidth, liveVideo.videoHeight, 'Кадр с камеры', request);
  } catch (error) {
    reportFrameError(error, request);
  }
});
window.addEventListener('pagehide', stopCamera);
