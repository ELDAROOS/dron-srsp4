const MissionModel = (() => {
  const origin = { lat: 43.303, lon: 77.041, height: 700 };
  const camera = { width: 24, height: 18, altitude: 35 };
  const vehicles = new Set([0, 1, 2, 3, 5, 7]);
  const toCell = ({ x, y }) => ({ x: x / RoutePlanner.cellSize - .5, y: y / RoutePlanner.cellSize - .5 });
  const field = {
    width: RoutePlanner.width * RoutePlanner.cellSize,
    height: RoutePlanner.height * RoutePlanner.cellSize,
    obstacles: RoutePlanner.obstacles.map(({ x, y, width, height }) => ({
      x: x * RoutePlanner.cellSize, y: y * RoutePlanner.cellSize,
      width: width * RoutePlanner.cellSize, height: height * RoutePlanner.cellSize,
    })),
  };

  function create() {
    const plan = RoutePlanner.buildRoute(RoutePlanner.circle);
    const flight = FlightModel.createSimulation(plan.path, RoutePlanner.cellSize);
    let distance = 0;
    const distances = plan.path.map((point, index) => {
      if (index) distance += Math.hypot(point.x - plan.path[index - 1].x, point.y - plan.path[index - 1].y) * RoutePlanner.cellSize;
      return distance;
    });
    return {
      plan, flight, transform: Geodesy.localFrame(origin),
      packets: DecisionModel.makeMission(plan.path).map((row, i) => ({
        id: i + 1, ...row, distance: distances[row.pathIndex], photo: i === 23,
        object: null, command: null,
      })),
    };
  }

  function advance(mission, speed, steps) {
    for (let i = 0; i < steps && mission.flight.outcome === 'flying'; i += 1) {
      FlightModel.step(mission.flight, speed, 'calm', field);
    }
  }

  function join(mission, packet, observations) {
    const { flight, transform } = mission;
    const gps = transform.reverse({ east: flight.position.x, north: -flight.position.y, up: camera.altitude });
    const pose = transform.forward(gps);
    const image = packet.photo ? observations.image : null;
    const detections = image ? observations.boxes.map((box) => {
      const x = pose.east + ((box.left + box.right) / (2 * image.naturalWidth) - .5) * camera.width;
      const y = -pose.north + (box.bottom / image.naturalHeight - .5) * camera.height;
      const { lon, lat, height } = transform.reverse({ east: x, north: -y, up: 0 });
      return { box, label: YoloDetector.labels[box.category], x, y, lat, lon, height };
    }) : [];
    const obstacle = detections.find(({ box, x, y }) => vehicles.has(box.category)
      && Math.hypot(x - pose.east, y + pose.north) <= 15);
    return {
      ...packet, gps, pose, time: flight.elapsed, flightTime: flight.elapsed, image, detections,
      object: obstacle?.label ?? null,
    };
  }

  function geoJSON(frames) {
    const features = frames.flatMap((frame) => {
      const properties = { frame: frame.id, time_s: Number(frame.flightTime.toFixed(2)), action: frame.action };
      return [{
        type: 'Feature', geometry: { type: 'Point', coordinates: [frame.gps.lon, frame.gps.lat, frame.gps.height] },
        properties: { ...properties, layer: 'drone', ndvi: frame.index, stress: frame.probability, speed: frame.command },
      }, ...frame.detections.map((point) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [point.lon, point.lat, point.height] },
        properties: { ...properties, layer: 'object', name: point.label, confidence: point.box.score, east_m: point.x, north_m: -point.y },
      }))];
    });
    if (frames.length > 1) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: frames.map(({ gps }) => [gps.lon, gps.lat, gps.height]) },
        properties: { layer: 'track', source: 'simulated GPS' },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  function readObjects() {
    const value = new URLSearchParams(location.search).get('objects');
    if (!value || value.length > 1600) return [];
    try {
      const data = JSON.parse(value);
      if (!Array.isArray(data) || data.length > 12) return [];
      return data.filter((point) => Array.isArray(point) && point.length === 3
        && typeof point[0] === 'string' && point[0].trim().length > 0 && point[0].length <= 45
        && Number.isFinite(point[1]) && point[1] >= 0 && point[1] <= field.width
        && Number.isFinite(point[2]) && point[2] >= 0 && point[2] <= field.height);
    } catch {
      return [];
    }
  }

  return { create, advance, join, geoJSON, readObjects, toCell, origin };
})();
