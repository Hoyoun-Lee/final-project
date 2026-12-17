import type { CoverZone, Rect, SmokeCloud, Vec2 } from './types';

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function distSq(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distPointToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return dist(p, a);
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq, 0, 1);
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

export function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function shortestAngleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
}

export function moveTowardsAngle(current: number, target: number, maxDelta: number): number {
  const diff = shortestAngleDiff(current, target);
  if (Math.abs(diff) <= maxDelta) return normalizeAngle(target);
  return normalizeAngle(current + Math.sign(diff) * maxDelta);
}

/**
 * Liang-Barsky parametric segment-vs-AABB intersection.
 * Returns normalized hit t in [0, 1] or null if no intersection.
 */
export function raySegmentAABB(p1: Vec2, p2: Vec2, rect: Rect): number | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;

  let tMin = 0;
  let tMax = 1;

  const edges = [
    [-dx, p1.x - rect.x],
    [dx, rect.x + rect.w - p1.x],
    [-dy, p1.y - rect.y],
    [dy, rect.y + rect.h - p1.y],
  ];

  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > tMax) return null;
        if (r > tMin) tMin = r;
      } else {
        if (r < tMin) return null;
        if (r < tMax) tMax = r;
      }
    }
  }

  return tMin <= tMax ? tMin : null;
}

/**
 * Segment vs Circle intersection (for smoke clouds blocking vision).
 */
export function raySegmentCircle(p1: Vec2, p2: Vec2, center: Vec2, radius: number): number | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const fx = p1.x - center.x;
  const fy = p1.y - center.y;

  const a = dx * dx + dy * dy;
  if (a < 1e-8) return null;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;

  if (c <= 0) return 0;

  let disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  disc = Math.sqrt(disc);

  const t1 = (-b - disc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  return null;
}

export function castVisionRay(
  origin: Vec2,
  angle: number,
  maxDist: number,
  walls: Rect[],
  smokes: SmokeCloud[] = []
): Vec2 {
  const end: Vec2 = {
    x: origin.x + Math.cos(angle) * maxDist,
    y: origin.y + Math.sin(angle) * maxDist,
  };
  let bestT = 1;

  for (const w of walls) {
    const t = raySegmentAABB(origin, end, w);
    if (t !== null && t < bestT) {
      bestT = t;
    }
  }

  for (const s of smokes) {
    const t = raySegmentCircle(origin, end, s.pos, s.radius);
    if (t !== null && t < bestT) {
      bestT = t;
    }
  }

  return {
    x: origin.x + (end.x - origin.x) * bestT,
    y: origin.y + (end.y - origin.y) * bestT,
  };
}

export function hasLineOfSight(
  from: Vec2,
  to: Vec2,
  walls: Rect[],
  smokes: SmokeCloud[] = []
): boolean {
  for (const w of walls) {
    const t = raySegmentAABB(from, to, w);
    if (t !== null && t > 0.001 && t < 0.999) {
      return false;
    }
  }
  for (const s of smokes) {
    const t = raySegmentCircle(from, to, s.pos, s.radius);
    if (t !== null && t < 0.999) {
      return false;
    }
  }
  return true;
}

export function computeVisionPolygon(
  origin: Vec2,
  facingRad: number,
  fovRad: number,
  range: number,
  walls: Rect[],
  smokes: SmokeCloud[] = [],
  sampleSteps = 34
): Vec2[] {
  const halfFov = fovRad / 2;
  const angles: number[] = [];

  for (let i = 0; i <= sampleSteps; i++) {
    angles.push(facingRad - halfFov + (fovRad * i) / sampleSteps);
  }

  const rangeSq = (range + 80) * (range + 80);
  for (const w of walls) {
    const corners: Vec2[] = [
      { x: w.x, y: w.y },
      { x: w.x + w.w, y: w.y },
      { x: w.x + w.w, y: w.y + w.h },
      { x: w.x, y: w.y + w.h },
    ];
    for (const c of corners) {
      if (distSq(origin, c) > rangeSq) continue;
      const a = Math.atan2(c.y - origin.y, c.x - origin.x);
      const rel = shortestAngleDiff(facingRad, a);
      if (Math.abs(rel) <= halfFov) {
        angles.push(facingRad + rel - 0.0015, facingRad + rel + 0.0015);
      }
    }
  }

  angles.sort((a, b) => shortestAngleDiff(facingRad, a) - shortestAngleDiff(facingRad, b));

  const points: Vec2[] = [{ x: origin.x, y: origin.y }];
  for (const angle of angles) {
    points.push(castVisionRay(origin, angle, range, walls, smokes));
  }
  return points;
}

export type VisionTier = 'none' | 'outer' | 'near';

export function classifyPointInVisionCone(
  point: Vec2,
  origin: Vec2,
  facingRad: number,
  fovRad: number,
  range: number,
  nearRatio: number,
  walls: Rect[],
  smokes: SmokeCloud[] = []
): VisionTier {
  const d = dist(origin, point);
  if (d > range) return 'none';

  if (d >= 12) {
    const angleToPoint = Math.atan2(point.y - origin.y, point.x - origin.x);
    if (Math.abs(shortestAngleDiff(facingRad, angleToPoint)) > fovRad / 2) {
      return 'none';
    }
  }

  if (!hasLineOfSight(origin, point, walls, smokes)) {
    return 'none';
  }

  return d <= range * nearRatio ? 'near' : 'outer';
}

export function isPointInVisionCone(
  point: Vec2,
  origin: Vec2,
  facingRad: number,
  fovRad: number,
  range: number,
  walls: Rect[],
  smokes: SmokeCloud[] = []
): boolean {
  return classifyPointInVisionCone(point, origin, facingRad, fovRad, range, 0.54, walls, smokes) !== 'none';
}

export function isPointInCoverZone(point: Vec2, coverZones: CoverZone[]): boolean {
  for (const cz of coverZones) {
    if (distSq(point, cz.pos) <= cz.radius * cz.radius) {
      return true;
    }
  }
  return false;
}

export function resolveCircleWallCollision(
  pos: Vec2,
  radius: number,
  walls: Rect[],
  worldW: number,
  worldH: number
): Vec2 {
  let x = clamp(pos.x, radius + 14, worldW - radius - 14);
  let y = clamp(pos.y, radius + 14, worldH - radius - 14);

  for (let pass = 0; pass < 2; pass++) {
    for (const w of walls) {
      const closestX = clamp(x, w.x, w.x + w.w);
      const closestY = clamp(y, w.y, w.y + w.h);
      const dx = x - closestX;
      const dy = y - closestY;
      const d2 = dx * dx + dy * dy;

      if (d2 < radius * radius) {
        const d = Math.sqrt(d2);
        if (d > 1e-5) {
          const push = radius - d;
          x += (dx / d) * push;
          y += (dy / d) * push;
        } else {
          const leftDist = Math.abs(x - w.x);
          const rightDist = Math.abs(w.x + w.w - x);
          const topDist = Math.abs(y - w.y);
          const bottomDist = Math.abs(w.y + w.h - y);
          const minEdge = Math.min(leftDist, rightDist, topDist, bottomDist);
          if (minEdge === leftDist) x = w.x - radius;
          else if (minEdge === rightDist) x = w.x + w.w + radius;
          else if (minEdge === topDist) y = w.y - radius;
          else y = w.y + w.h + radius;
        }
      }
    }
  }

  return { x, y };
}

export function isPointWalkable(
  p: Vec2,
  walls: Rect[],
  clearance: number,
  worldW: number,
  worldH: number
): boolean {
  const margin = clearance + 14;
  if (p.x < margin || p.x > worldW - margin || p.y < margin || p.y > worldH - margin) {
    return false;
  }
  for (const w of walls) {
    const cx = clamp(p.x, w.x, w.x + w.w);
    const cy = clamp(p.y, w.y, w.y + w.h);
    const dx = p.x - cx;
    const dy = p.y - cy;
    if (dx * dx + dy * dy < clearance * clearance) {
      return false;
    }
  }
  return true;
}

export function hasThickLineOfSight(
  from: Vec2,
  to: Vec2,
  walls: Rect[],
  clearance: number
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return true;
  const px = (-dy / len) * clearance;
  const py = (dx / len) * clearance;
  return (
    hasLineOfSight(from, to, walls, []) &&
    hasLineOfSight({ x: from.x + px, y: from.y + py }, { x: to.x + px, y: to.y + py }, walls, []) &&
    hasLineOfSight({ x: from.x - px, y: from.y - py }, { x: to.x - px, y: to.y - py }, walls, [])
  );
}

/**
 * 20px-grid A* pathfinder with diagonal corner-cut prevention and LOS string-pulling smoothing.
 * Allows agents and guards to route cleanly around walls and pillars.
 */
export function computePath(
  from: Vec2,
  to: Vec2,
  walls: Rect[],
  clearance = 16,
  worldW = 1280,
  worldH = 720
): Vec2[] {
  const goal = resolveCircleWallCollision(to, clearance, walls, worldW, worldH);
  if (dist(from, goal) < 8) return [goal];
  if (hasThickLineOfSight(from, goal, walls, Math.max(4, clearance - 2))) {
    return [goal];
  }

  const cell = 20;
  const cols = Math.floor(worldW / cell);
  const rows = Math.floor(worldH / cell);
  const total = cols * rows;

  const walkable = new Uint8Array(total);
  for (let r = 0; r < rows; r++) {
    const cy = r * cell + cell * 0.5;
    for (let c = 0; c < cols; c++) {
      const cx = c * cell + cell * 0.5;
      walkable[r * cols + c] = isPointWalkable({ x: cx, y: cy }, walls, clearance, worldW, worldH) ? 1 : 0;
    }
  }

  const findNearestCell = (pt: Vec2): number => {
    const sc = clamp(Math.floor(pt.x / cell), 0, cols - 1);
    const sr = clamp(Math.floor(pt.y / cell), 0, rows - 1);
    if (walkable[sr * cols + sc]) return sr * cols + sc;
    let bestIdx = -1;
    let bestD2 = Infinity;
    for (let rad = 1; rad <= 4; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          const nr = sr + dr;
          const nc = sc + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const idx = nr * cols + nc;
          if (!walkable[idx]) continue;
          const d2 = dr * dr + dc * dc;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = idx;
          }
        }
      }
      if (bestIdx >= 0) return bestIdx;
    }
    return sr * cols + sc;
  };

  const startIdx = findNearestCell(from);
  const goalIdx = findNearestCell(goal);
  if (startIdx === goalIdx) return [goal];

  const goalC = goalIdx % cols;
  const goalR = Math.floor(goalIdx / cols);

  const gScore = new Float32Array(total).fill(Infinity);
  const fScore = new Float32Array(total).fill(Infinity);
  const parent = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const open: number[] = [startIdx];

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(goalC - (startIdx % cols), goalR - Math.floor(startIdx / cols));

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.4142],
    [1, -1, 1.4142],
    [-1, 1, 1.4142],
    [-1, -1, 1.4142],
  ];

  let found = false;
  while (open.length > 0) {
    let bestPos = 0;
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestPos]]) {
        bestPos = i;
      }
    }
    const curr = open[bestPos];
    open[bestPos] = open[open.length - 1];
    open.pop();

    if (curr === goalIdx) {
      found = true;
      break;
    }
    if (closed[curr]) continue;
    closed[curr] = 1;

    const cc = curr % cols;
    const cr = Math.floor(curr / cols);

    for (const [dc, dr, cost] of dirs) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (closed[nIdx] || !walkable[nIdx]) continue;

      if (dc !== 0 && dr !== 0) {
        if (!walkable[cr * cols + nc] || !walkable[nr * cols + cc]) continue;
      }

      const tentativeG = gScore[curr] + cost;
      if (tentativeG < gScore[nIdx]) {
        parent[nIdx] = curr;
        gScore[nIdx] = tentativeG;
        fScore[nIdx] = tentativeG + Math.hypot(goalC - nc, goalR - nr);
        open.push(nIdx);
      }
    }
  }

  if (!found) {
    return [goal];
  }

  const rawPoints: Vec2[] = [];
  let trace = goalIdx;
  while (trace !== -1 && trace !== startIdx) {
    const tc = trace % cols;
    const tr = Math.floor(trace / cols);
    rawPoints.push({ x: tc * cell + cell * 0.5, y: tr * cell + cell * 0.5 });
    trace = parent[trace];
  }
  rawPoints.reverse();
  if (rawPoints.length > 0) {
    rawPoints[rawPoints.length - 1] = goal;
  } else {
    rawPoints.push(goal);
  }

  // String-pulling smoothing for natural obstacle-hugging paths
  const smoothed: Vec2[] = [];
  let anchor: Vec2 = { ...from };
  let idx = 0;
  const smoothClear = Math.max(4, clearance - 2);
  while (idx < rawPoints.length) {
    let farthest = idx;
    for (let j = rawPoints.length - 1; j > idx; j--) {
      if (hasThickLineOfSight(anchor, rawPoints[j], walls, smoothClear)) {
        farthest = j;
        break;
      }
    }
    smoothed.push(rawPoints[farthest]);
    anchor = rawPoints[farthest];
    idx = farthest + 1;
  }

  return smoothed.length > 0 ? smoothed : [goal];
}
