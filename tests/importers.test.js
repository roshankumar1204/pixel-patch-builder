const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../src/importers.js');

test('points CSV with header, sorted by index', () => {
  const r = I.parsePointsCSV('led,x,y,z\n2,5,5,1\n0,0,0,0\n1,1,2,0\n');
  assert.deepEqual(r.points, [[0, 0, 0], [1, 2, 0], [5, 5, 1]]);
  assert.equal(r.hasZ, true);
});

test('points CSV without header, semicolons and tabs', () => {
  assert.deepEqual(I.parsePointsCSV('10;20\n30;40').points, [[10, 20], [30, 40]]);
  assert.deepEqual(I.parsePointsCSV('0\t1\t2\t3\n1\t4\t5\t6').points, [[1, 2, 3], [4, 5, 6]]);
});

test('fitPoints scales to width and moves to origin', () => {
  const p = I.fitPoints([[100, 100], [200, 150]], 10, 2, 3);
  assert.deepEqual(p, [[2, 3], [12, 8]]);
});

test('parseTransform handles translate, scale, rotate', () => {
  const m = I.parseTransform('translate(10,5) scale(2)');
  assert.deepEqual(m, [2, 0, 0, 2, 10, 5]);
  const r = I.parseTransform('rotate(90)');
  assert.ok(Math.abs(r[1] - 1) < 1e-9 && Math.abs(r[2] + 1) < 1e-9);
});

test('basic SVG shapes become path data', () => {
  const attrs = (o) => (k) => o[k];
  assert.equal(I.shapeToPathD('line', attrs({ x1: 0, y1: 0, x2: 5, y2: 0 })), 'M0,0 L5,0');
  assert.match(I.shapeToPathD('rect', attrs({ x: 0, y: 0, width: 4, height: 2 })), /Z$/);
  assert.equal(I.shapeToPathD('rect', attrs({ width: 0, height: 2 })), '');
  assert.match(I.shapeToPathD('polygon', attrs({ points: '0,0 4,0 4,4' })), /^M0,0 L4,0 L4,4 Z$/);
});

test('SVG shapes are scaled to the target width and split at move-to', () => {
  const shapes = [
    { tag: 'path', attr: (k) => ({ d: 'M0,0 L100,0 M0,50 L100,50' })[k] },
    { tag: 'circle', attr: (k) => ({ cx: 50, cy: 25, r: 10 })[k] },
  ];
  const paths = I.svgShapesToPaths(shapes, 40, 0, 0);
  assert.equal(paths.length, 3);
  const xs = paths.flatMap((p) => p.points.map((q) => q[0]));
  assert.ok(Math.abs(Math.max(...xs) - 40) < 0.01);
  assert.equal(paths[2].closed, true);
  assert.equal(paths[0].points.length, 2); // straight line simplified to its ends
});

test('image mask: transparent logos use alpha, others use darkness', () => {
  const rgba = (px) => new Uint8ClampedArray(px.flat());
  const alpha = I.maskFromRGBA(rgba([[0, 0, 0, 0], [0, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 255]]), 2, 2);
  assert.deepEqual(alpha.mask, ['01', '01']);
  const dark = I.maskFromRGBA(rgba([[255, 255, 255, 255], [0, 0, 0, 255], [255, 255, 255, 255], [255, 255, 255, 255]]), 2, 2);
  assert.deepEqual(dark.mask, ['01', '00']);
});

// ---------- Missing LED indices (gaps) ----------
test('points CSV: a missing index keeps its place as a blank (null)', () => {
  const r = I.parsePointsCSV('index,x,y\n0,0,0\n1,1,0\n3,3,0\n');
  assert.deepEqual(r.points, [[0, 0], [1, 0], null, [3, 0]]);
  assert.equal(r.missing, 1);
});

test('points CSV: gaps are filled even when rows are out of order', () => {
  const r = I.parsePointsCSV('led,x,y\n5,5,0\n2,2,0\n');
  assert.deepEqual(r.points, [[2, 0], null, null, [5, 0]]);
  assert.equal(r.missing, 2);
});

test('points CSV: numbering that starts at 1 gets no blank in front', () => {
  const r = I.parsePointsCSV('id,x,y\n1,1,1\n2,2,2\n');
  assert.deepEqual(r.points, [[1, 1], [2, 2]]);
  assert.equal(r.missing, 0);
});

test('points CSV: without an index column there are no gaps', () => {
  const r = I.parsePointsCSV('x,y\n1,1\n2,2\n');
  assert.deepEqual(r.points, [[1, 1], [2, 2]]);
  assert.equal(r.missing, 0);
});

test('points CSV: a huge index jump is rejected instead of making millions of blanks', () => {
  assert.throws(() => I.parsePointsCSV('index,x,y\n0,0,0\n90000000,1,1\n'), /gap/i);
});

test('fitPoints keeps blanks in place and ignores them for size', () => {
  assert.deepEqual(I.fitPoints([[100, 100], null, [200, 150]], 10, 2, 3), [[2, 3], null, [12, 8]]);
});

// ---------- SVG paths with several sub-shapes ----------
const pathShape = (d) => [{ tag: 'path', attr: (k) => ({ d })[k] }];
const corners = (pts) => pts.map((p) => p.map((v) => Math.round(v)));
const hasDuplicateCorner = (pts) => new Set(corners(pts).map(String)).size !== pts.length;

test('simplify keeps the corners of a loop that ends where it starts', () => {
  assert.deepEqual(I.simplify([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], 0.15), [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
});

test('splitSubpaths splits at move-to, makes everything absolute and keeps Z per sub-shape', () => {
  const s = I.splitSubpaths('m0,0 h10 v10 h-10 z m20,0 h10 v10 h-10 z M50,0 l5,5');
  assert.equal(s.length, 3);
  assert.deepEqual(s.map((x) => x.closed), [true, true, false]);
  assert.match(s[1].d, /^M20,0 /); // relative m after z is measured from the previous start point
  assert.match(s[2].d, /^M50,0 L55,5$/);
});

test('splitSubpaths reads compact arc flags and implicit line-tos', () => {
  const s = I.splitSubpaths('M0 0a5 5 0 1010 0 M20 0 30 0 40 0');
  assert.equal(s.length, 2);
  assert.match(s[0].d, /A5,5 0 1,0 10,0$/);
  assert.equal(s[1].d, 'M20,0 L30,0 L40,0');
});

test('SVG square with a square hole keeps both outlines, each closed with 4 corners', () => {
  const paths = I.svgShapesToPaths(pathShape('M0,0 H100 V100 H0 Z M30,30 H70 V70 H30 Z'), 100, 0, 0);
  assert.equal(paths.length, 2);
  paths.forEach((p) => { assert.equal(p.closed, true); assert.equal(p.points.length, 4); assert.ok(!hasDuplicateCorner(p.points)); });
  assert.deepEqual(corners(paths[0].points), [[0, 0], [100, 0], [100, 100], [0, 100]]);
  assert.deepEqual(corners(paths[1].points), [[30, 30], [70, 30], [70, 70], [30, 70]]);
});

test('SVG with two separate squares in one path: no extra LED where an outline closes', () => {
  const paths = I.svgShapesToPaths(pathShape('M0,0 H40 V40 H0 Z M60,0 H100 V40 H60 Z'), 100, 0, 0);
  assert.equal(paths.length, 2);
  paths.forEach((p) => { assert.equal(p.closed, true); assert.equal(p.points.length, 4); });
  assert.deepEqual(corners(paths[1].points), [[60, 0], [100, 0], [100, 40], [60, 40]]);
});

test('SVG relative sub-paths (letter-style "m ... z m ... z") land in the right place', () => {
  const paths = I.svgShapesToPaths(pathShape('m0,0 h100 v100 h-100 z m30,30 h40 v40 h-40 z'), 100, 0, 0);
  assert.equal(paths.length, 2);
  assert.deepEqual(corners(paths[1].points), [[30, 30], [70, 30], [70, 70], [30, 70]]);
});

test('SVG outline that returns to its start without Z counts as closed', () => {
  const paths = I.svgShapesToPaths(pathShape('M0,0 L100,0 L100,100 L0,100 L0,0'), 100, 0, 0);
  assert.equal(paths.length, 1);
  assert.equal(paths[0].closed, true);
  assert.equal(paths[0].points.length, 4);
});

test('SVG imported loop gives LEDs with no doubled pixel at the seam', () => {
  const Core = require('../src/core.js');
  const [p] = I.svgShapesToPaths(pathShape('M0,0 H10 V10 H0 Z'), 10, 0, 0);
  const px = Core.generatePixels(Core.createElement('path', { points: p.points, closed: p.closed, spacing: 1 }));
  assert.equal(px.length, 40);
  assert.equal(new Set(px.map((q) => q.x + ',' + q.y)).size, px.length);
});
