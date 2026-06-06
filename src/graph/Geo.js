/**
 * Haversine formula — great-circle distance between two lat/lon points.
 * Returns distance in metres.
 *
 * Used for:
 *  - Edge weight calculation during graph loading
 *  - A* heuristic (straight-line distance to target)
 */

const R = 6_371_000  // Earth radius in metres

export function haversineMeters(lat1, lon1, lat2, lon2) {
    const dLat = (lat2 - lat1) * Math.PI / 180
    const dLon = (lon2 - lon1) * Math.PI / 180
    const a    =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) *
        Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) ** 2
    return 2 * R * Math.asin(Math.sqrt(a))
}

/**
 * Faster approximate distance — good enough for A* heuristic.
 * Equirectangular projection. ~0.1% error within a country.
 * ~3x faster than haversine.
 */
export function approxMeters(lat1, lon1, lat2, lon2) {
    const x = (lon2 - lon1) * Math.cos((lat1 + lat2) * Math.PI / 360)
    const y = (lat2 - lat1)
    return R * Math.PI / 180 * Math.sqrt(x * x + y * y)
}