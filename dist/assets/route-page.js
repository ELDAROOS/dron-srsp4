(() => {
  const planner = RoutePlanner;
  const map = document.querySelector('#route-map');
  const fieldMap = FieldMap.create(map, planner);
  const { paint, center } = fieldMap;
  const editor = document.querySelector('#waypoint-editor');
  const form = document.querySelector('#waypoint-form');
  const list = document.querySelector('#waypoint-list');
  const status = document.querySelector('#waypoint-status');
  const remove = document.querySelector('#remove-waypoint');
  const clear = document.querySelector('#clear-waypoints');
  const restore = document.querySelector('#reset-waypoints');
  const criterion = document.querySelector('#route-criterion');
  const options = [...document.querySelectorAll('input[name="route"]')];
  const showRecommended = document.querySelector('#show-recommended');
  const flightLinks = document.querySelectorAll('a[href="03-upravlenie.html"]');
  const routes = [
    { id: 'circle', name: 'Круговая', result: planner.buildRoute(planner.circle) },
    { id: 'eight', name: 'Восьмёрка', result: planner.buildRoute(planner.figureEight) },
    { id: 'custom', name: 'Произвольная', result: planner.buildRoute(planner.customExample) },
  ];
  const custom = routes[2];
  let waypoints = [...planner.customExample];
  let selected = options.find((option) => option.checked).value;

  const format = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format;
  const hectares = new Intl.NumberFormat('ru', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
  const area = (result) => result.covered.length * planner.cellSize ** 2 / 10000;

  function drawRoute(route) {
    if (!paint) return;
    const result = route.result;
    fieldMap.drawField(result?.covered);
    if (result) {
      fieldMap.trace(result.path, '#182124', 5);
      fieldMap.trace(result.path, '#a7e8f2', 2.6);
    }

    if (route.id === 'custom') {
      waypoints.forEach((point, i) => {
        const [x, y] = center(point);
        paint.beginPath();
        paint.arc(x, y, 9, 0, 2 * Math.PI);
        paint.fillStyle = '#e1edf0';
        paint.fill();
        paint.fillStyle = '#202526';
        paint.font = '700 10px system-ui';
        paint.textAlign = 'center';
        paint.textBaseline = 'middle';
        paint.fillText(String(i + 1), x, y);
      });
    }
    fieldMap.drawEndpoints();
  }

  function updateSelected() {
    const route = routes.find(({ id }) => id === selected);
    for (const option of options) option.checked = option.value === selected;
    editor.hidden = selected !== 'custom';
    map.classList.toggle('is-editable', selected === 'custom');
    drawRoute(route);
    const flightParams = new URLSearchParams({ route: selected });
    if (selected === 'custom') flightParams.set('points', waypoints.map(({ x, y }) => `${x}:${y}`).join(','));
    for (const link of flightLinks) link.href = `03-upravlenie.html?${flightParams}`;

    const { result } = route;
    const message = result
      ? `${route.name} · ${format(result.length)} м · ${format(result.coverage)}% поля · ${hectares(area(result))} га`
      : `${route.name} · путь между заданными точками не найден.`;
    document.querySelector('#selected-route-summary').textContent = message;
    map.setAttribute('aria-label', `Учебная карта. ${message}`);

    list.textContent = waypoints.length
      ? 'Столбец / строка: ' + waypoints.map(({ x, y }, i) => `${i + 1}. ${x + 1}/${y + 1}`).join(' · ')
      : 'Промежуточных точек нет. Показан путь от старта к цели.';
    remove.disabled = clear.disabled = waypoints.length === 0;
    restore.disabled = waypoints.length === planner.customExample.length
      && waypoints.every((point, i) => planner.sameCell(point, planner.customExample[i]));
  }

  function updateComparison() {
    const best = planner.recommend(routes, criterion.value);
    const table = document.querySelector('#route-comparison');
    table.replaceChildren(...routes.map(({ id, name, result }) => {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = name;
      row.append(heading);
      for (const value of result ? [format(result.length), format(result.coverage), hectares(area(result))] : ['—', '—', '—']) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      row.classList.toggle('is-recommended', id === best?.id);
      return row;
    }));

    const recommendation = document.querySelector('#route-recommendation');
    recommendation.textContent = best
      ? `Рекомендуемый вариант — ${best.name.toLowerCase()}. ${criterion.value === 'length'
        ? `Минимальная длина — ${format(best.result.length)} м.`
        : `Максимальный охват — ${format(best.result.coverage)}% поля.`}`
      : 'Рассчитать рекомендацию не удалось.';
    showRecommended.disabled = !best;
  }

  function updateWaypoints(points, message) {
    waypoints = points;
    custom.result = planner.buildRoute(waypoints);
    status.textContent = message;
    updateSelected();
    updateComparison();
  }

  function addWaypoint(point) {
    if (!planner.isOpen(point)) {
      status.textContent = 'Выберите свободную клетку внутри поля.';
    } else if ([planner.start, planner.goal, ...waypoints].some((other) => planner.sameCell(point, other))) {
      status.textContent = 'Эта клетка уже отмечена.';
    } else if (waypoints.length >= planner.waypointLimit) {
      status.textContent = 'Достигнут предел в 12 точек. Удалите одну или очистите список.';
    } else {
      updateWaypoints([...waypoints, point], `Добавлена точка ${point.x + 1}/${point.y + 1}.`);
      return true;
    }
    return false;
  }

  for (const option of options) {
    option.addEventListener('change', () => {
      selected = option.value;
      status.textContent = '';
      updateSelected();
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const x = document.querySelector('#waypoint-x').valueAsNumber - 1;
    const y = document.querySelector('#waypoint-y').valueAsNumber - 1;
    if (addWaypoint({ x, y })) form.reset();
  });

  map.addEventListener('click', (event) => {
    if (selected !== 'custom') return;
    addWaypoint(fieldMap.cellAt(event.clientX, event.clientY));
  });

  remove.addEventListener('click', () => updateWaypoints(waypoints.slice(0, -1), 'Последняя точка удалена.'));
  clear.addEventListener('click', () => updateWaypoints([], 'Промежуточные точки удалены.'));
  restore.addEventListener('click', () => updateWaypoints([...planner.customExample], 'Точки примера восстановлены.'));
  criterion.addEventListener('change', updateComparison);
  showRecommended.addEventListener('click', () => {
    const best = planner.recommend(routes, criterion.value);
    if (!best) return;
    selected = best.id;
    status.textContent = '';
    updateSelected();
    options.find(({ value }) => value === selected).focus();
  });

  updateSelected();
  updateComparison();
})();
