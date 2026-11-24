const FieldMap = (() => {
  function create(canvas, planner) {
    const canvasWidth = canvas.width;
    const canvasHeight = canvas.height;
    const density = 2;
    canvas.width = canvasWidth * density;
    canvas.height = canvasHeight * density;
    const paint = canvas.getContext('2d');
    paint?.scale(density, density);
    const unit = 20;
    const left = 48;
    const top = 36;
    const mapWidth = planner.width * unit;
    const mapHeight = planner.height * unit;
    const center = ({ x, y }) => [left + (x + .5) * unit, top + (y + .5) * unit];

    function drawGrid() {
      paint.strokeStyle = '#363c3e';
      paint.lineWidth = 1;
      paint.beginPath();
      for (let x = 0; x <= planner.width; x += 1) {
        paint.moveTo(left + x * unit, top);
        paint.lineTo(left + x * unit, top + mapHeight);
      }
      for (let y = 0; y <= planner.height; y += 1) {
        paint.moveTo(left, top + y * unit);
        paint.lineTo(left + mapWidth, top + y * unit);
      }
      paint.stroke();

      paint.fillStyle = '#c3c8cb';
      paint.font = '13px system-ui';
      paint.textAlign = 'center';
      paint.textBaseline = 'middle';
      for (const x of [1, 5, 10, 15, 20, 25, 30, 36]) {
        paint.fillText(String(x), left + (x - .5) * unit, 19);
      }
      for (const y of [1, 5, 10, 15, 20, 24]) {
        paint.fillText(String(y), 25, top + (y - .5) * unit);
      }
      paint.strokeStyle = '#878c8f';
      paint.strokeRect(left, top, mapWidth, mapHeight);
    }

    function drawObstacles() {
      paint.font = '600 11px system-ui';
      paint.textAlign = 'center';
      paint.textBaseline = 'middle';
      for (const box of planner.obstacles) {
        const x = left + box.x * unit;
        const y = top + box.y * unit;
        const width = box.width * unit;
        const height = box.height * unit;

        paint.fillStyle = '#434647';
        paint.fillRect(x, y, width, height);
        paint.save();
        paint.beginPath();
        paint.rect(x, y, width, height);
        paint.clip();
        paint.strokeStyle = '#626668';
        paint.beginPath();
        for (let offset = -height; offset < width; offset += 7) {
          paint.moveTo(x + offset, y + height);
          paint.lineTo(x + offset + height, y);
        }
        paint.stroke();
        paint.restore();

        paint.strokeStyle = '#a8adaf';
        paint.strokeRect(x, y, width, height);
        paint.fillStyle = '#1d2123';
        paint.fillRect(x, y + height / 2 - 10, width, 20);
        paint.fillStyle = '#e9e9e9';
        paint.fillText(box.name, x + width / 2, y + height / 2, width - 4);
      }
    }

    function drawMarker(point, label, color, diamond = false) {
      const [x, y] = center(point);
      paint.lineWidth = 2;
      paint.strokeStyle = '#16191b';
      paint.fillStyle = color;
      paint.beginPath();
      if (diamond) {
        paint.moveTo(x, y - 9);
        paint.lineTo(x + 9, y);
        paint.lineTo(x, y + 9);
        paint.lineTo(x - 9, y);
        paint.closePath();
      } else {
        paint.arc(x, y, 8, 0, 2 * Math.PI);
      }
      paint.fill();
      paint.stroke();

      paint.font = '650 13px system-ui';
      paint.textAlign = diamond ? 'right' : 'left';
      paint.textBaseline = 'middle';
      paint.strokeStyle = '#16191b';
      paint.lineWidth = 4;
      const textX = x + (diamond ? -14 : 14);
      paint.strokeText(label, textX, y);
      paint.fillText(label, textX, y);
    }

    function drawField(covered = [], { showObstacles = true } = {}) {
      if (!paint) return;
      paint.fillStyle = '#16191b';
      paint.fillRect(0, 0, canvasWidth, canvasHeight);
      paint.fillStyle = '#202526';
      paint.fillRect(left, top, mapWidth, mapHeight);
      paint.fillStyle = '#304a4e';
      for (const { x, y } of covered) paint.fillRect(left + x * unit, top + y * unit, unit, unit);
      drawGrid();
      if (showObstacles) drawObstacles();
    }

    function trace(points, color, thickness, dash = []) {
      if (points.length < 2) return;
      paint.save();
      paint.beginPath();
      paint.moveTo(...center(points[0]));
      for (let i = 1; i < points.length; i += 1) paint.lineTo(...center(points[i]));
      paint.lineJoin = 'round';
      paint.lineCap = 'round';
      paint.lineWidth = thickness;
      paint.strokeStyle = color;
      paint.setLineDash(dash);
      paint.stroke();
      paint.restore();
    }

    function drawEndpoints() {
      drawMarker(planner.start, 'Старт', '#a8e7cc');
      drawMarker(planner.goal, 'Цель', '#f1ce9d', true);
    }

    function cellAt(clientX, clientY) {
      const bounds = canvas.getBoundingClientRect();
      return {
        x: Math.floor(((clientX - bounds.left) * canvasWidth / bounds.width - left) / unit),
        y: Math.floor(((clientY - bounds.top) * canvasHeight / bounds.height - top) / unit),
      };
    }

    return { paint, center, drawField, trace, drawEndpoints, cellAt };
  }

  return { create };
})();
