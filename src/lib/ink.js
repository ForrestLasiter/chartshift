// Marks drawn on the page by hand: a highlighter that shows the print through
// it, and a pen. A mark is a piece like any other (it moves, copies, erases
// and prints): { kind: 'ink', points: [x, y, …] as fractions of its box,
// color, width, marker }.
export const INK_STYLES = {
  highlight: { color: '#ffe14d', width: 14, marker: true },
  pen: { color: '#c81e1e', width: 2, marker: false },
};
export const INK_COLORS = {
  highlight: [['#ffe14d', 'Yellow'], ['#9be870', 'Green'], ['#8fd3ff', 'Blue'], ['#ffb3d1', 'Pink'], ['#ffc56b', 'Orange']],
  pen: [['#c81e1e', 'Red'], ['#1d4ed8', 'Blue'], ['#0f7a52', 'Green'], ['#111827', 'Black']],
};
export const INK_WIDTHS = {
  highlight: [[8, 'Thin'], [14, 'Medium'], [22, 'Thick']],
  pen: [[1, 'Thin'], [2, 'Medium'], [4, 'Thick']],
};
export const MAX_INK_POINTS = 4000;

/** Drops points that add nothing, so a long stroke stays small (Douglas–Peucker). */
export function simplify(points, tolerance) {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a], [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const d = len ? Math.abs(dy * (px - ax) - dx * (py - ay)) / len : Math.hypot(px - ax, py - ay);
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0 && worst > tolerance) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

/** A stroke in page points -> an ink piece (without an id). */
export function inkPiece(stroke, { color, width, marker }) {
  const points = simplify(stroke, marker ? 0.6 : 0.25).slice(0, MAX_INK_POINTS);
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const pad = width / 2;
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  const w = Math.max(...xs) + pad - x, h = Math.max(...ys) + pad - y;
  const round = (n) => Math.round(n * 1e5) / 1e5;
  return { kind: 'ink', x, y, w, h, points: points.flatMap(([px, py]) => [round((px - x) / w), round((py - y) / h)]), color, width, marker: !!marker };
}

/** Draws a stroke given as page points [[x, y], …]. */
export function drawStroke(ctx, points, { color, width, marker }) {
  if (!points.length) return;
  ctx.save();
  if (marker) ctx.globalCompositeOperation = 'multiply';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = marker ? 'butt' : 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (points.length === 1) {
    const [x, y] = points[0];
    if (marker) ctx.rect(x - width / 2, y - width / 2, width, width); else ctx.arc(x, y, width / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(points[0][0], points[0][1]);
    // Through the midpoints, so a hand-drawn line looks smooth.
    for (let i = 1; i < points.length - 1; i++) {
      const [x, y] = points[i], [nx, ny] = points[i + 1];
      ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawInk(ctx, p) {
  const points = [];
  for (let i = 0; i + 1 < p.points.length; i += 2) points.push([p.x + p.points[i] * p.w, p.y + p.points[i + 1] * p.h]);
  drawStroke(ctx, points, p);
}
