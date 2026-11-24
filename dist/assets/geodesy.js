const Geodesy = (() => {
  // WGS 84 uses a semi-major axis of 6378137 m and inverse flattening 298.257223563.
  const wgs84Axis = 6378137;
  const flattening = 1 / 298.257223563;
  const eccentricitySquared = flattening * (2 - flattening);
  const sphereRadius = 6371008.8;
  const rad = Math.PI / 180;

  function cartesian({ lat, lon, height }, axis, e2) {
    const latitude = lat * rad;
    const longitude = lon * rad;
    const sinLat = Math.sin(latitude);
    const cosLat = Math.cos(latitude);
    const primeVertical = axis / Math.sqrt(1 - e2 * sinLat ** 2);
    return {
      x: (primeVertical + height) * cosLat * Math.cos(longitude),
      y: (primeVertical + height) * cosLat * Math.sin(longitude),
      z: (primeVertical * (1 - e2) + height) * sinLat,
    };
  }

  function geodetic({ x, y, z }, originLongitude) {
    const distanceFromAxis = Math.hypot(x, y);
    if (Math.hypot(distanceFromAxis, z) < 1e-6) {
      throw new Error('В центре Земли широта, долгота и высота не определены однозначно.');
    }
    if (distanceFromAxis < 1e-8) {
      return {
        lat: z > 0 ? 90 : -90,
        lon: originLongitude,
        height: Math.abs(z) - wgs84Axis * (1 - flattening),
      };
    }

    let latitude = Math.atan2(z, distanceFromAxis * (1 - eccentricitySquared));
    for (let iteration = 0; iteration < 35; iteration += 1) {
      const sinLat = Math.sin(latitude);
      const n = wgs84Axis / Math.sqrt(1 - eccentricitySquared * sinLat ** 2);
      const next = Math.atan2(z + eccentricitySquared * n * sinLat, distanceFromAxis);
      if (Math.abs(next - latitude) < 1e-14) {
        const sin = Math.sin(next);
        const height = distanceFromAxis * Math.cos(next) + z * sin
          - wgs84Axis * Math.sqrt(1 - eccentricitySquared * sin ** 2);
        return { lat: next / rad, lon: Math.atan2(y, x) / rad, height };
      }
      latitude = next;
    }
    throw new Error('Обратное преобразование не сошлось. Проверьте локальные смещения.');
  }

  function localFrame(origin) {
    const latitude = origin.lat * rad;
    const longitude = origin.lon * rad;
    const sinLat = Math.sin(latitude);
    const cosLat = Math.cos(latitude);
    const sinLon = Math.sin(longitude);
    const cosLon = Math.cos(longitude);
    const center = cartesian(origin, wgs84Axis, eccentricitySquared);
    const sphereCenter = cartesian(origin, sphereRadius, 0);

    // Rotate ECEF offsets into the tangent frame. The inverse uses the transposed rotation.
    function project(point, from) {
      const x = point.x - from.x;
      const y = point.y - from.y;
      const z = point.z - from.z;
      const radial = cosLon * x + sinLon * y;
      return { east: -sinLon * x + cosLon * y, north: -sinLat * radial + cosLat * z, up: cosLat * radial + sinLat * z };
    }

    function forward(point) {
      return project(cartesian(point, wgs84Axis, eccentricitySquared), center);
    }

    function reverse({ east, north, up }) {
      const radial = -sinLat * north + cosLat * up;
      return geodetic({
        x: center.x - sinLon * east + cosLon * radial,
        y: center.y + cosLon * east + sinLon * radial,
        z: center.z + cosLat * north + sinLat * up,
      }, origin.lon);
    }

    function onSphere(point) {
      return project(cartesian(point, sphereRadius, 0), sphereCenter);
    }

    return { forward, reverse, onSphere };
  }

  return { localFrame };
})();
