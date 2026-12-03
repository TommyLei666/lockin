/* Bounded, data-only Canvas2D Studio brushes. Classic script; no DOM or pixels read.
 * Call only on Studio's isolated paint/glaze layer: erase affects this context alone.
 * Geometry uses 1200x750 reference pixels, scaled to the supplied target dimensions.
 * save/restore preserves drawing state/transform/clip, not Canvas's current path.
 */
(function (global) {
  'use strict';
  const REF_WIDTH = 1200, REF_HEIGHT = 750;
  const MAX_POINTS = 20000, MAX_ANCHORS = 256, MAX_SAMPLES = 768;
  const TOOLS = ['ink', 'erase', 'dim', 'tint'];
  const BRUSHES = ['round', 'pencil', 'marker', 'soft'];
  const METHODS = ['save', 'restore', 'scale', 'beginPath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'arc', 'closePath', 'fill'];
  const SOFT_SHELLS = 32, MAX_SOFT_POINTS = 96, SOFT_EXTENT = .75;
  // Equal coverage steps, not equal radius steps: <= 1/32 of center opacity per
  // contour. The ideal truncated Gaussian uses the old 0.75 * width extent;
  // half-step quantization omits its faintest tail and shrinks the flat core.
  const SOFT_TAIL = Math.exp(-4.5);
  const SOFT_LEVELS = Array.from({ length: SOFT_SHELLS }, (_, i) => {
    const boundary = (i + .5) / SOFT_SHELLS;
    return { radius: Math.sqrt(-Math.log(SOFT_TAIL + (1 - SOFT_TAIL) * boundary) / 4.5), coverage: (i + 1) / SOFT_SHELLS };
  });
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const mix = (a, b, t) => a + (b - a) * t;
  const midpoint = (a, b) => ({ x: mix(a.x, b.x, .5), y: mix(a.y, b.y, .5), p: mix(a.p, b.p, .5) });
  // A zero-pressure pen still has a controllable hairline. Mouse/legacy is full width.
  const pressureWidth = pressure => .25 + .75 * pressure;

  function valid(stroke) {
    if (!stroke || !TOOLS.includes(stroke.tool) || typeof stroke.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(stroke.color) ||
        !finite(stroke.width) || stroke.width < 1 || stroke.width > 96 ||
        (stroke.brush !== undefined && !BRUSHES.includes(stroke.brush)) ||
        (stroke.renderVersion !== undefined && stroke.renderVersion !== 2) ||
        (stroke.opacity !== undefined && (!finite(stroke.opacity) || stroke.opacity < .02 || stroke.opacity > 1)) ||
        !Array.isArray(stroke.points) || !stroke.points.length || stroke.points.length > MAX_POINTS) return false;
    const pressures = stroke.pressures;
    if (pressures !== undefined && (!Array.isArray(pressures) || pressures.length !== stroke.points.length)) return false;
    for (let i = 0; i < stroke.points.length; i++) {
      const point = stroke.points[i];
      if (!Array.isArray(point) || point.length !== 2 || !finite(point[0]) || !finite(point[1]) ||
          point[0] < 0 || point[0] > 1 || point[1] < 0 || point[1] > 1 ||
          (pressures !== undefined && (!finite(pressures[i]) || pressures[i] < 0 || pressures[i] > 1))) return false;
    }
    return true;
  }

  function anchor(stroke, index) {
    return { x: stroke.points[index][0] * REF_WIDTH, y: stroke.points[index][1] * REF_HEIGHT,
      p: stroke.pressures === undefined ? 1 : stroke.pressures[index] };
  }

  function anchorsFor(stroke) {
    const count = stroke.points.length, anchors = [];
    if (count <= MAX_ANCHORS) {
      for (let i = 0; i < count; i++) anchors.push(anchor(stroke, i));
    } else {
      // Arc-length decimation, including both endpoints, before any interpolation.
      // Extremely long/high-frequency input intentionally trades tiny details for a hard budget.
      let total = 0, previous = anchor(stroke, 0), maxPressure = previous.p;
      for (let i = 1; i < count; i++) {
        const point = anchor(stroke, i);
        total += Math.hypot(point.x - previous.x, point.y - previous.y);
        maxPressure = Math.max(maxPressure, point.p); previous = point;
      }
      if (total < 1e-6) return [{ x: previous.x, y: previous.y, p: maxPressure }];
      anchors.push(anchor(stroke, 0));
      let index = 1, travelled = 0, start = anchor(stroke, 0), end = anchor(stroke, 1);
      let distance = Math.hypot(end.x - start.x, end.y - start.y);
      for (let i = 1; i < MAX_ANCHORS - 1; i++) {
        const target = total * i / (MAX_ANCHORS - 1);
        while (index < count - 1 && travelled + distance < target) {
          travelled += distance; start = end; end = anchor(stroke, ++index);
          distance = Math.hypot(end.x - start.x, end.y - start.y);
        }
        const t = distance > 0 ? Math.max(0, Math.min(1, (target - travelled) / distance)) : 0;
        anchors.push({ x: mix(start.x, end.x, t), y: mix(start.y, end.y, t), p: mix(start.p, end.p, t) });
      }
      anchors.push(anchor(stroke, count - 1));
    }
    // Coalesce stationary samples instead of building degenerate ribbons. A stationary
    // pressure increase uses its maximum; we never change the caller's arrays/objects.
    const result = [];
    for (const point of anchors) {
      const previous = result[result.length - 1];
      if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 1e-6) previous.p = Math.max(previous.p, point.p);
      else result.push(point);
    }
    return result;
  }

  function samplesFor(anchors, width) {
    if (anchors.length === 1) return anchors;
    // Midpoint quadratic smoothing rounds the input corners. All curve coordinates
    // and pressure stay in the convex hull; unlike Catmull-Rom there is no overshoot.
    const curves = [];
    let start = anchors[0];
    for (let i = 1; i < anchors.length - 1; i++) {
      const end = midpoint(anchors[i], anchors[i + 1]);
      curves.push({ a: start, c: anchors[i], b: end }); start = end;
    }
    const last = anchors[anchors.length - 1];
    curves.push({ a: start, c: midpoint(start, last), b: last });
    const spacing = Math.max(.65, width * .16);
    let desired = 0;
    for (const curve of curves) {
      const length = Math.hypot(curve.c.x - curve.a.x, curve.c.y - curve.a.y) + Math.hypot(curve.b.x - curve.c.x, curve.b.y - curve.c.y);
      curve.extra = Math.max(0, Math.ceil(length / spacing) - 1); desired += curve.extra;
    }
    const room = MAX_SAMPLES - 1 - curves.length, result = [anchors[0]];
    for (const curve of curves) {
      const steps = 1 + (desired <= room ? curve.extra : Math.floor(curve.extra * room / desired));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const x = mix(mix(curve.a.x, curve.c.x, t), mix(curve.c.x, curve.b.x, t), t);
        const y = mix(mix(curve.a.y, curve.c.y, t), mix(curve.c.y, curve.b.y, t), t);
        const p = mix(mix(curve.a.p, curve.c.p, t), mix(curve.c.p, curve.b.p, t), t);
        result.push({ x, y, p });
      }
    }
    return result;
  }

  function framesFor(samples) {
    return samples.map((point, index) => {
      const before = samples[Math.max(0, index - 1)], after = samples[Math.min(samples.length - 1, index + 1)];
      let dx = after.x - before.x, dy = after.y - before.y;
      if (Math.hypot(dx, dy) < 1e-6) {
        // A reversal can cancel its central difference. Prefer a real adjacent
        // tangent to division by zero, then a stable horizontal dot fallback.
        dx = point.x - before.x; dy = point.y - before.y;
        if (Math.hypot(dx, dy) < 1e-6) { dx = after.x - point.x; dy = after.y - point.y; }
      }
      const length = Math.hypot(dx, dy);
      const tx = length > 1e-6 ? dx / length : 1, ty = length > 1e-6 ? dy / length : 0;
      return { x: point.x, y: point.y, p: point.p, tx, ty, nx: -ty, ny: tx, grain: 1 };
    });
  }

  function edge(ctx, points) {
    for (let i = 1; i < points.length - 1; i++) {
      ctx.quadraticCurveTo(points[i].x, points[i].y, mix(points[i].x, points[i + 1].x, .5), mix(points[i].y, points[i + 1].y, .5));
    }
    const last = points[points.length - 1]; ctx.lineTo(last.x, last.y);
  }

  function tube(ctx, frames, width) {
    const radius = point => width * .5 * pressureWidth(point.p) * point.grain;
    const first = frames[0];
    ctx.beginPath();
    if (frames.length === 1) {
      ctx.arc(first.x, first.y, radius(first), 0, Math.PI * 2); ctx.fill(); return;
    }
    const left = [], right = [];
    for (const point of frames) {
      const r = radius(point);
      left.push({ x: point.x + point.nx * r, y: point.y + point.ny * r });
      right.push({ x: point.x - point.nx * r, y: point.y - point.ny * r });
    }
    ctx.moveTo(left[0].x, left[0].y); edge(ctx, left);
    const last = frames[frames.length - 1], endAngle = Math.atan2(last.ty, last.tx);
    ctx.arc(last.x, last.y, radius(last), endAngle + Math.PI / 2, endAngle - Math.PI / 2, true);
    right.reverse(); edge(ctx, right);
    const startAngle = Math.atan2(first.ty, first.tx);
    ctx.arc(first.x, first.y, radius(first), startAngle - Math.PI / 2, startAngle + Math.PI / 2, true);
    ctx.closePath(); ctx.fill();
  }

  // Integer noise is repeatable. No Math.random, wall clock, frame seed, or bitmap.
  function grain(index, strand) {
    let value = Math.imul(index + 1, 374761393) ^ Math.imul(strand + 11, 668265263);
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
  }

  function pencil(ctx, frames, width, opacity) {
    const offsets = [0, -.18, .17], widths = [.30, .13, .11], alphas = [.48, .28, .20];
    for (let strand = 0; strand < 3; strand++) {
      ctx.globalAlpha = opacity * alphas[strand];
      let run = [];
      const flush = () => { if (run.length) tube(ctx, run, width * widths[strand]); run = []; };
      for (let i = 0; i < frames.length; i++) {
        // Short dry gaps plus three irregular narrow fibers, rather than a second
        // round brush with another color/alpha. The main fiber always keeps ends.
        const gap = frames.length > 2 && i > 0 && i < frames.length - 1 &&
          grain(Math.floor(i / 5), strand + 7) < (strand === 0 ? .10 : .25);
        if (gap) { flush(); continue; }
        const point = frames[i], noise = grain(i, strand);
        const offset = width * pressureWidth(point.p) * (offsets[strand] + (noise - .5) * .065);
        run.push({ ...point, x: point.x + point.nx * offset, y: point.y + point.ny * offset, grain: .72 + noise * .40 });
      }
      flush();
    }
  }

  function marker(ctx, frames, width, opacity) {
    ctx.globalAlpha = opacity * .38; ctx.beginPath();
    const diagonal = Math.SQRT1_2, first = frames[0];
    if (frames.length === 1) {
      const size = width * pressureWidth(first.p), ax = diagonal * size * .72, ay = -ax;
      const bx = diagonal * size * .13, by = bx;
      ctx.moveTo(first.x + ax + bx, first.y + ay + by);
      ctx.lineTo(first.x - ax + bx, first.y - ay + by);
      ctx.lineTo(first.x - ax - bx, first.y - ay - by);
      ctx.lineTo(first.x + ax - bx, first.y + ay - by);
    } else {
      const left = [], right = [];
      for (const point of frames) {
        // Support of a fixed -45-degree broad nib, with a nonzero minor axis.
        // Direction changes alter its apparent width; flat/slanted ends stay distinct.
        const size = width * pressureWidth(point.p), major = size * .72, minor = size * .13;
        const along = diagonal * (point.nx - point.ny), across = diagonal * (point.nx + point.ny);
        const denominator = Math.hypot(major * along, minor * across);
        const a = major * major * along / denominator, b = minor * minor * across / denominator;
        const dx = diagonal * (a + b), dy = diagonal * (-a + b);
        left.push({ x: point.x + dx, y: point.y + dy });
        right.push({ x: point.x - dx, y: point.y - dy });
      }
      ctx.moveTo(left[0].x, left[0].y); edge(ctx, left); right.reverse();
      ctx.lineTo(right[0].x, right[0].y); edge(ctx, right);
    }
    ctx.closePath(); ctx.fill();
  }

  function softPointsFor(anchors, width) {
    // Best-first polyline simplification considers BOTH position and radius.
    // Collinear dense/coarse input is identical; significant pressure extrema
    // and turns are retained subject to the hard point budget.
    // No event-index-dependent midpoint smoothing here: it moved sparse turns
    // much farther than dense ones. Round swept-disc joins do the smoothing.
    // 96 points bound 32 shells to <18.4k Canvas calls, even at 20k input points.
    if (anchors.length <= 2) return anchors;
    const tolerance = Math.max(.20, width * .0125), tolerance2 = tolerance * tolerance;
    const span = (first, last) => {
      const a = anchors[first], b = anchors[last], dx = b.x - a.x, dy = b.y - a.y;
      const length2 = dx * dx + dy * dy;
      let error = -1, split = first;
      for (let i = first + 1; i < last; i++) {
        const point = anchors[i];
        const t = length2 > 1e-12 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2)) : 0;
        const ex = point.x - mix(a.x, b.x, t), ey = point.y - mix(a.y, b.y, t);
        const er = SOFT_EXTENT * width * .75 * (point.p - mix(a.p, b.p, t));
        const distance2 = ex * ex + ey * ey + er * er;
        if (distance2 > error) { error = distance2; split = i; }
      }
      return { first, last, error, split };
    };
    const spans = [span(0, anchors.length - 1)];
    while (spans.length < MAX_SOFT_POINTS - 1) {
      let best = -1, error = tolerance2;
      for (let i = 0; i < spans.length; i++) if (spans[i].error > error) { best = i; error = spans[i].error; }
      if (best < 0) break;
      const part = spans[best];
      spans.splice(best, 1, span(part.first, part.split), span(part.split, part.last));
    }
    return [anchors[0], ...spans.map(part => anchors[part.last])];
  }

  function softSegmentsFor(points, width) {
    const discs = points.map(point => ({ x: point.x, y: point.y, r: SOFT_EXTENT * width * pressureWidth(point.p) }));
    if (discs.length === 1) return [{ a: discs[0], b: discs[0], length: 0, angle: 0 }];
    return discs.slice(1).map((b, i) => {
      const a = discs[i], dx = b.x - a.x, dy = b.y - a.y;
      return { a, b, length: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) };
    });
  }

  function softHull(ctx, segment, scale) {
    const { a, b, length, angle } = segment, ra = a.r * scale, rb = b.r * scale;
    // Convex hull of two discs = exact sweep of a linearly varying radius.
    // A faster pressure change than travel is a contained disc, not a miter,
    // crossed ribbon, NaN acos, or protruding triangular pressure artifact.
    if (length <= Math.abs(rb - ra) + 1e-9) {
      const point = rb > ra ? b : a, radius = Math.max(ra, rb);
      ctx.moveTo(point.x + radius, point.y); ctx.arc(point.x, point.y, radius, 0, Math.PI * 2); ctx.closePath(); return;
    }
    const spread = Math.acos(Math.max(-1, Math.min(1, (ra - rb) / length)));
    const low = angle - spread, high = angle + spread;
    ctx.moveTo(a.x + Math.cos(low) * ra, a.y + Math.sin(low) * ra);
    ctx.lineTo(b.x + Math.cos(low) * rb, b.y + Math.sin(low) * rb);
    ctx.arc(b.x, b.y, rb, low, high);
    ctx.lineTo(a.x + Math.cos(high) * ra, a.y + Math.sin(high) * ra);
    ctx.arc(a.x, a.y, ra, high, low + Math.PI * 2); ctx.closePath();
  }

  function soft(ctx, segments, opacity) {
    // All segment hulls wind in the SAME direction and share ONE nonzero fill
    // per shell. Their union cannot cancel at a reversal, darken at a join or
    // accumulate alpha with pointer-event density; these are NOT stamp fills.
    // Nested unions and solved source alpha bound even a self-crossing center:
    // 1 - product(1 - layerAlpha) == requested opacity, never above it.
    let previous = 0;
    for (const level of SOFT_LEVELS) {
      const coverage = opacity * level.coverage;
      ctx.globalAlpha = (coverage - previous) / (1 - previous);
      ctx.beginPath();
      for (const segment of segments) softHull(ctx, segment, level.radius);
      ctx.fill(); previous = coverage;
    }
  }

  // Version 2 is opt-in for NEW ink only. The legacy pencil/marker above and
  // their sampling pipeline deliberately remain unchanged for saved artwork.
  const MAX_GRAPHITE_SITES = 512, GRAPHITE_LANES = 4;

  function chiselCorners(point, width) {
    const size = width * pressureWidth(point.p), a = Math.SQRT1_2 * size * .72, b = Math.SQRT1_2 * size * .13;
    return [
      { x: point.x + a + b, y: point.y - a + b },
      { x: point.x - a + b, y: point.y + a + b },
      { x: point.x - a - b, y: point.y + a - b },
      { x: point.x + a - b, y: point.y - a - b }
    ];
  }

  function chiselHull(ctx, a, b, width) {
    // Convex hull of two homothetic rectangular nibs is the exact linear sweep,
    // including a sudden pressure change. At most eight candidate vertices.
    // Monotone-chain construction gives every subpath the SAME positive winding
    // regardless of movement direction (unlike a left/right support ribbon).
    const vertices = chiselCorners(a, width).concat(chiselCorners(b, width));
    vertices.sort((p, q) => p.x - q.x || p.y - q.y);
    const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const half = points => {
      const result = [];
      for (const point of points) {
        while (result.length > 1 && cross(result[result.length - 2], result[result.length - 1], point) <= 0) result.pop();
        result.push(point);
      }
      result.pop(); return result;
    };
    const hull = half(vertices).concat(half(vertices.slice().reverse()));
    ctx.moveTo(hull[0].x, hull[0].y);
    for (let i = 1; i < hull.length; i++) ctx.lineTo(hull[i].x, hull[i].y);
    ctx.closePath();
  }

  function naturalMarker(ctx, points, width, opacity) {
    ctx.globalAlpha = opacity * .32; ctx.beginPath();
    if (points.length === 1) chiselHull(ctx, points[0], points[0], width);
    else for (let i = 1; i < points.length; i++) chiselHull(ctx, points[i - 1], points[i], width);
    // ONE nonzero fill for the whole stroke: joins/retracing/crossings are a
    // union, never repeated translucent dabs. Separate strokes still layer.
    ctx.fill();
  }

  function graphitePath(points, width) {
    let total = 0;
    const path = points.map((point, i) => {
      if (i) total += Math.hypot(point.x - points[i - 1].x, point.y - points[i - 1].y);
      return { ...point, s: total };
    });
    const taperLength = Math.min(width * 1.4, total * .12);
    const taper = s => taperLength > 1e-9 ? .74 + .26 * Math.min(1, s / taperLength, (total - s) / taperLength) : 1;
    // Insert taper shoulders by physical distance, not pointer-event count.
    // This adds at most two points to the existing 96-point geometry budget.
    const tapered = [path[0]];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      for (const s of [taperLength, total - taperLength]) if (s > a.s + 1e-9 && s < b.s - 1e-9) {
        const t = (s - a.s) / (b.s - a.s);
        tapered.push({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), p: mix(a.p, b.p, t), s });
      }
      tapered.push(b);
    }
    const radius = point => width * .24 * pressureWidth(point.p) * taper(point.s);
    return { path, tapered, total, taper, radius };
  }

  function graphiteBody(ctx, points, radius, scale) {
    const disc = point => ({ x: point.x, y: point.y, r: radius(point) });
    ctx.beginPath();
    if (points.length === 1) {
      const a = disc(points[0]); softHull(ctx, { a, b: a, length: 0, angle: 0 }, scale);
    } else for (let i = 1; i < points.length; i++) {
      const a = disc(points[i - 1]), b = disc(points[i]);
      softHull(ctx, { a, b, length: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) }, scale);
    }
    ctx.fill();
  }

  function naturalPencil(ctx, points, width, opacity) {
    const { path, tapered, total, radius } = graphitePath(points, width);
    // A quiet continuous graphite bed prevents conspicuous event-index gaps.
    // Two positive-wound sweeps give a restrained, non-ropey soft-edged core.
    ctx.globalAlpha = opacity * .16; graphiteBody(ctx, tapered, radius, 1);
    ctx.globalAlpha = opacity * .14; graphiteBody(ctx, tapered, radius, .64);
    const nominal = Math.max(.75, Math.min(2, width * .12));
    // Spatial stations, with an integer stride only for very long input. No
    // distance-proportional allocation: <=512 stations, four flecks per station.
    const step = nominal * Math.max(1, Math.ceil(total / (nominal * (MAX_GRAPHITE_SITES - 1))));
    const count = total > 1e-9 ? Math.min(MAX_GRAPHITE_SITES, Math.floor(total / step) + 1) : 1;
    const particles = [[], []];
    let segment = 0;
    for (let i = 0; i < count; i++) {
      const s = i * step;
      while (segment < path.length - 2 && path[segment + 1].s < s) segment++;
      const a = path[segment], b = path[Math.min(segment + 1, path.length - 1)];
      const length = b.s - a.s, t = length > 1e-9 ? Math.max(0, Math.min(1, (s - a.s) / length)) : 0;
      const point = { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), p: mix(a.p, b.p, t), s };
      const tx = length > 1e-9 ? (b.x - a.x) / length : 1, ty = length > 1e-9 ? (b.y - a.y) / length : 0;
      const r = radius(point);
      for (let lane = 0; lane < GRAPHITE_LANES; lane++) {
        // Noise is keyed by reference-space location, not event/sample ordinal,
        // time or Math.random. The lanes only distribute irregular paper grains;
        // they are never long parallel ribbons/strands.
        const cellX = Math.floor((point.x - ty * r * (lane - 1.5) / 2) * 2);
        const cellY = Math.floor((point.y + tx * r * (lane - 1.5) / 2) * 2);
        const n = grain(cellX, cellY), m = grain(cellY + 37, cellX - 19);
        if (n > .64 + point.p * .30) continue;
        const across = ((lane - 1.5) * .40 + (m - .5) * .25) * r;
        const along = (n - .5) * Math.min(step * .65, r * .5);
        const x = point.x - ty * across + tx * along, y = point.y + tx * across + ty * along;
        const rx = Math.min(nominal * (.22 + m * .20), r * .30), ry = r * (.055 + n * .065);
        particles[n < .46 ? 0 : 1].push({ x, y, tx, ty, rx, ry });
      }
    }
    for (let layer = 0; layer < particles.length; layer++) {
      if (!particles[layer].length) continue;
      ctx.globalAlpha = opacity * (layer === 0 ? .23 : .36); ctx.beginPath();
      for (const p of particles[layer]) {
        ctx.moveTo(p.x + p.tx * p.rx, p.y + p.ty * p.rx);
        ctx.lineTo(p.x - p.ty * p.ry, p.y + p.tx * p.ry);
        ctx.lineTo(p.x - p.tx * p.rx, p.y - p.ty * p.rx);
        ctx.lineTo(p.x + p.ty * p.ry, p.y - p.tx * p.ry); ctx.closePath();
      }
      ctx.fill();
    }
  }

  function drawStroke(ctx, stroke, width, height) {
    let saved = false, rendered = false;
    try {
      if (!ctx || METHODS.some(method => typeof ctx[method] !== 'function') || !valid(stroke) ||
          !finite(width) || !finite(height) || width <= 0 || height <= 0) return false;
      const sx = width / REF_WIDTH, sy = height / REF_HEIGHT;
      if (!finite(sx) || !finite(sy) || sx <= 0 || sy <= 0) return false;
      const brush = stroke.brush === undefined ? 'round' : stroke.brush;
      const feather = stroke.tool === 'dim' || stroke.tool === 'tint' || brush === 'soft';
      const anchors = anchorsFor(stroke);
      const natural = stroke.renderVersion === 2 && stroke.tool === 'ink' && (brush === 'pencil' || brush === 'marker');
      const frames = feather || natural ? null : framesFor(samplesFor(anchors, stroke.width));
      const segments = feather ? softSegmentsFor(softPointsFor(anchors, stroke.width), stroke.width) : null;
      const naturalPoints = natural ? softPointsFor(anchors, stroke.width) : null;
      const opacity = stroke.opacity === undefined ? 1 : stroke.opacity;
      ctx.save(); saved = true;
      if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      ctx.globalCompositeOperation = stroke.tool === 'erase' ? 'destination-out' : 'source-over';
      ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
      ctx.shadowColor = 'rgba(0,0,0,0)';
      // Do not create an unsaved expando on older Canvas2D implementations.
      if ('filter' in ctx) ctx.filter = 'none';
      ctx.fillStyle = stroke.tool === 'dim' || stroke.tool === 'erase' ? '#000000' : stroke.color;
      if (stroke.tool === 'dim' || stroke.tool === 'tint') soft(ctx, segments, Math.min(.45, opacity));
      else if (stroke.tool === 'erase') {
        if (brush === 'soft') soft(ctx, segments, opacity);
        else { ctx.globalAlpha = opacity; tube(ctx, frames, stroke.width); }
      } else if (brush === 'pencil') {
        if (natural) naturalPencil(ctx, naturalPoints, stroke.width, opacity);
        else pencil(ctx, frames, stroke.width, opacity);
      } else if (brush === 'marker') {
        if (natural) naturalMarker(ctx, naturalPoints, stroke.width, opacity);
        else marker(ctx, frames, stroke.width, opacity);
      }
      else if (brush === 'soft') soft(ctx, segments, opacity * .80);
      else { ctx.globalAlpha = opacity; tube(ctx, frames, stroke.width); }
      rendered = true;
    } catch (_) {
      // Invalid/broken contexts are a failed draw, not an editor-wide exception.
      rendered = false;
    } finally {
      if (saved) { try { ctx.restore(); } catch (_) { rendered = false; } }
    }
    return rendered;
  }

  global.LockInStudioBrushes = Object.freeze({
    drawStroke,
    limits: Object.freeze({ maxPoints: MAX_POINTS, maxAnchors: MAX_ANCHORS, maxSamples: MAX_SAMPLES })
  });
})(window);
