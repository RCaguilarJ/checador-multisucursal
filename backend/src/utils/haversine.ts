interface Coordinates {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function calculateDistanceMeters(
  origin: Coordinates,
  target: Coordinates
): number {
  const dLat = toRadians(target.latitude - origin.latitude);
  const dLng = toRadians(target.longitude - origin.longitude);

  const lat1 = toRadians(origin.latitude);
  const lat2 = toRadians(target.latitude);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

function isWithinGeofence(
  current: Coordinates,
  branch: Coordinates,
  radiusMeters: number
): { distanceMeters: number; withinGeofence: boolean } {
  const distanceMeters = calculateDistanceMeters(current, branch);
  return {
    distanceMeters,
    withinGeofence: distanceMeters <= radiusMeters,
  };
}

export {
  calculateDistanceMeters,
  isWithinGeofence,
};
