(function (global) {
  "use strict";

  function transformPolygon(localVerts, x, y, angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const out = new Array(localVerts.length);
    for (let i = 0; i < localVerts.length; i++) {
      const v = localVerts[i];
      out[i] = {
        x: x + v.x * cos - v.y * sin,
        y: y + v.x * sin + v.y * cos
      };
    }
    return out;
  }

  function createBoxPolygon(x, y, halfLength, halfWidth, angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const lx = halfLength * cos;
    const ly = halfLength * sin;
    const wx = -halfWidth * sin;
    const wy = halfWidth * cos;
    return [
      { x: x + lx - wx, y: y + ly - wy },
      { x: x + lx + wx, y: y + ly + wy },
      { x: x - lx + wx, y: y - ly + wy },
      { x: x - lx - wx, y: y - ly - wy }
    ];
  }

  function getPolygonCenter(poly) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < poly.length; i++) {
      sx += poly[i].x;
      sy += poly[i].y;
    }
    const inv = 1 / (poly.length || 1);
    return { x: sx * inv, y: sy * inv };
  }

  function projectPolygon(poly, ax, ay) {
    let min = poly[0].x * ax + poly[0].y * ay;
    let max = min;
    for (let i = 1; i < poly.length; i++) {
      const p = poly[i].x * ax + poly[i].y * ay;
      if (p < min) min = p;
      if (p > max) max = p;
    }
    return { min, max };
  }

  function collectAxes(poly, axes) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        axes.push({ x: -dy / len, y: dx / len });
      }
    }
  }

  function findDeepestContact(polyA, polyB, nx, ny) {
    // Support vertex on A most aligned with -normal (deepest into B)
    let bestA = polyA[0];
    let bestProjA = bestA.x * nx + bestA.y * ny;
    for (let i = 1; i < polyA.length; i++) {
      const p = polyA[i].x * nx + polyA[i].y * ny;
      if (p < bestProjA) {
        bestProjA = p;
        bestA = polyA[i];
      }
    }

    // Support vertex on B most aligned with +normal
    let bestB = polyB[0];
    let bestProjB = bestB.x * nx + bestB.y * ny;
    for (let i = 1; i < polyB.length; i++) {
      const p = polyB[i].x * nx + polyB[i].y * ny;
      if (p > bestProjB) {
        bestProjB = p;
        bestB = polyB[i];
      }
    }

    return {
      x: (bestA.x + bestB.x) * 0.5,
      y: (bestA.y + bestB.y) * 0.5
    };
  }

  /**
   * Separating Axis Theorem collision between two convex polygons.
   * Returns MTV { nx, ny, depth, contactX, contactY } pushing polyA out of polyB, or null.
   */
  function polygonVsPolygon(polyA, polyB) {
    const axes = [];
    collectAxes(polyA, axes);
    collectAxes(polyB, axes);

    let minOverlap = Infinity;
    let bestAx = 0;
    let bestAy = 0;

    for (let i = 0; i < axes.length; i++) {
      const ax = axes[i].x;
      const ay = axes[i].y;
      const projA = projectPolygon(polyA, ax, ay);
      const projB = projectPolygon(polyB, ax, ay);

      if (projA.max <= projB.min || projB.max <= projA.min) {
        return null;
      }

      const overlap = Math.min(projA.max, projB.max) - Math.max(projA.min, projB.min);
      if (overlap < minOverlap) {
        minOverlap = overlap;
        bestAx = ax;
        bestAy = ay;
      }
    }

    const centerA = getPolygonCenter(polyA);
    const centerB = getPolygonCenter(polyB);
    const dirX = centerA.x - centerB.x;
    const dirY = centerA.y - centerB.y;
    if (dirX * bestAx + dirY * bestAy < 0) {
      bestAx = -bestAx;
      bestAy = -bestAy;
    }

    const contact = findDeepestContact(polyA, polyB, bestAx, bestAy);
    return {
      nx: bestAx,
      ny: bestAy,
      depth: minOverlap,
      contactX: contact.x,
      contactY: contact.y
    };
  }

  function isPointInConvexPolygon(px, py, poly) {
    let sign = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const cross = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
      if (Math.abs(cross) > 1e-6) {
        const s = cross > 0 ? 1 : -1;
        if (sign === 0) sign = s;
        else if (sign !== s) return false;
      }
    }
    return true;
  }

  /**
   * Exact collision between a convex polygon and a circle.
   * Returns MTV { nx, ny, depth, contactX, contactY } pushing poly out of circle, or null.
   */
  function polygonVsCircle(poly, cx, cy, radius) {
    let closestX = poly[0].x;
    let closestY = poly[0].y;
    let minDistSq = Infinity;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const lenSq = abx * abx + aby * aby || 1;
      const t = Math.max(0, Math.min(1, ((cx - a.x) * abx + (cy - a.y) * aby) / lenSq));
      const qx = a.x + abx * t;
      const qy = a.y + aby * t;
      const dx = cx - qx;
      const dy = cy - qy;
      const dSq = dx * dx + dy * dy;
      if (dSq < minDistSq) {
        minDistSq = dSq;
        closestX = qx;
        closestY = qy;
      }
    }

    const inside = isPointInConvexPolygon(cx, cy, poly);
    const dist = Math.sqrt(minDistSq);
    if (!inside && dist >= radius) {
      return null;
    }

    let nx = 0;
    let ny = 0;
    let depth = 0;
    if (inside) {
      if (dist > 1e-5) {
        nx = (cx - closestX) / dist;
        ny = (cy - closestY) / dist;
      } else {
        const center = getPolygonCenter(poly);
        const dx = center.x - cx;
        const dy = center.y - cy;
        const cLen = Math.hypot(dx, dy) || 1;
        nx = dx / cLen;
        ny = dy / cLen;
      }
      depth = radius + dist;
    } else if (dist > 1e-5) {
      nx = (closestX - cx) / dist;
      ny = (closestY - cy) / dist;
      depth = radius - dist;
    } else {
      const center = getPolygonCenter(poly);
      const dx = center.x - cx;
      const dy = center.y - cy;
      const cLen = Math.hypot(dx, dy) || 1;
      nx = dx / cLen;
      ny = dy / cLen;
      depth = radius;
    }

    return {
      nx,
      ny,
      depth,
      contactX: closestX,
      contactY: closestY
    };
  }

  global.Collision = {
    transformPolygon,
    createBoxPolygon,
    polygonVsPolygon,
    polygonVsCircle
  };
})(window);
