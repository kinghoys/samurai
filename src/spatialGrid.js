/**
 * 2D Spatial Hash Grid (16m x 16m buckets) for O(1) broadphase queries
 * across player physics, arrow raycasts, and enemy bot LOS/movement.
 * Huge world slabs (spanning > 24 cells) are stored in `globalColliders`
 * so they are checked once without polluting every grid bucket.
 */
export function createSpatialGrid(cellSize = 16) {
  const buckets = new Map();
  const globalColliders = [];
  let queryStamp = 1;

  function keyOf(gx, gz) {
    return ((gx + 2048) << 12) | ((gz + 2048) & 4095);
  }

  function insert(box) {
    if (!box) return;
    const minGx = Math.floor(box.minX / cellSize);
    const maxGx = Math.floor(box.maxX / cellSize);
    const minGz = Math.floor(box.minZ / cellSize);
    const maxGz = Math.floor(box.maxZ / cellSize);
    const spanCells = (maxGx - minGx + 1) * (maxGz - minGz + 1);
    if (spanCells > 24) {
      globalColliders.push(box);
      return;
    }
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const k = keyOf(gx, gz);
        let list = buckets.get(k);
        if (!list) {
          list = [];
          buckets.set(k, list);
        }
        list.push(box);
      }
    }
  }

  function rebuild(colliders) {
    buckets.clear();
    globalColliders.length = 0;
    if (!colliders) return;
    for (let i = 0; i < colliders.length; i++) {
      insert(colliders[i]);
    }
  }

  function query(minX, minZ, maxX, maxZ, outArr) {
    outArr.length = 0;
    const stamp = ++queryStamp;
    for (let i = 0; i < globalColliders.length; i++) {
      const g = globalColliders[i];
      if (g.maxX >= minX && g.minX <= maxX && g.maxZ >= minZ && g.minZ <= maxZ) {
        g._gs = stamp;
        outArr.push(g);
      }
    }
    const minGx = Math.floor(minX / cellSize);
    const maxGx = Math.floor(maxX / cellSize);
    const minGz = Math.floor(minZ / cellSize);
    const maxGz = Math.floor(maxZ / cellSize);
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const list = buckets.get(keyOf(gx, gz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (c._gs === stamp) continue;
          c._gs = stamp;
          if (c.maxX >= minX && c.minX <= maxX && c.maxZ >= minZ && c.minZ <= maxZ) {
            outArr.push(c);
          }
        }
      }
    }
    return outArr;
  }

  return {
    insert,
    rebuild,
    query,
  };
}
