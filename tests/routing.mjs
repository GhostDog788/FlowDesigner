// Run with Node 22+ from the repository root: node tests/routing.mjs
import assert from 'node:assert/strict'
import { routeArrows, sceneBlocks, width, height, bounds, W, H } from '../web/graph/diagram.js'

const card = (id, x, y, extra = 0, kind) => ({ id, x, y, extra, kind })
const pair = [
  [0, 1],
  [1, 0],
]
let count = 0,
  diagrams = 0
const coords = (b) => {
  const hw = (b.kind === 'entry' ? 75 : b.kind === 'end' ? 66 : (b.width ?? W)) / 2,
    hh = b.kind ? 18 : 20
  return [
    [b.x - hw, b.x + hw],
    [b.y - hh, b.y + hh + b.extra],
  ]
}

// Both placements have room when collapsed. At reading width their rectangles
// would overlap by 20px and the rightmost would be pushed onto the pinned End.
const compact = {
  blocks: [
    { ...card(0, -205, 0, 0, 'entry'), pinned: true },
    card(1, 0, 0),
    card(2, 220, 0),
    card(3, 220, 184),
    { ...card(4, 425, 0, 0, 'end'), pinned: true },
  ],
  arrows: [],
}
const saved = structuredClone(compact)
const open = (ids) =>
  sceneBlocks(compact, (b) =>
    b.kind ? {} : ids.includes(b.id) ? { width: 240, extra: 172 } : { width: 120 },
  )
const closed = open([])
assert.equal(width(closed[1]), 120)
assert.equal(height(closed[1]), 40)
assert.equal(bounds([closed[1]]).w, 120)
for (const ids of [[1], [1, 2], [1, 2, 3]]) {
  const scene = open(ids)
  assert.deepEqual(scene[0], closed[0])
  assert.deepEqual(scene[4], closed[4])
  assert.equal(bounds([scene[1]]).h, 212)
  for (const [i, a] of scene.entries()) {
    for (const b of scene.slice(i + 1)) {
      const separated = coords(a).some(([lo, hi], axis) => {
        const [x, y] = coords(b)[axis]
        return hi < x || y < lo
      })
      assert.ok(separated, 'Expansion must not cover a card or pinned terminal')
    }
  }
}
assert.deepEqual(open([]), closed)
assert.deepEqual(compact, saved)

// Unpinned terminals follow their neighbors in the temporary scene only.
const free = {
  entry: 0,
  blocks: compact.blocks.map((b) => ({ ...b, pinned: false })),
  arrows: [
    { id: 'first', source: 0, target: 1 },
    { id: 'last', source: 2, target: 4, auto: true },
  ],
}
const spread = sceneBlocks(free, (b) => (b.kind ? {} : { width: 240, extra: 172 }))
assert.ok(spread[2].x > free.blocks[2].x)
assert.ok(spread[3].y > free.blocks[3].y)
assert.equal(spread[4].x - spread[2].x, free.blocks[4].x - free.blocks[2].x)
assert.equal(free.blocks[4].x, 425)

function segments(route) {
  return route.points
    .slice(1)
    .map((p, i) => [route.points[i], p])
    .filter(([a, b]) => a[0] !== b[0] || a[1] !== b[1])
}
function checkPort(block, p, q, tip) {
  const axis = p[0] === q[0] ? 1 : 0
  const sign = Math.sign(q[axis] - p[axis])
  const bounds = coords(block)
  assert.equal(p[axis], bounds[axis][Number(sign > 0)] + sign * tip)
  assert.ok(p[1 - axis] > bounds[1 - axis][0] && p[1 - axis] < bounds[1 - axis][1])
}
function check(blocks, links) {
  const arrows = links.map(([source, target], i) => ({ id: String(i), source, target }))
  const flow = { blocks, arrows }
  const before = JSON.stringify(flow)
  const routes = routeArrows(flow)
  diagrams++
  assert.equal(routes.length, arrows.length)
  assert.equal(JSON.stringify(flow), before)
  for (const [i, r] of routes.entries()) {
    count++
    assert.equal(r.arrow, arrows[i])
    assert.ok(r.points.flat().every(Number.isFinite))
    checkPort(r.a, r.points[0], r.points[1], 0)
    checkPort(r.b, r.points.at(-1), r.points.at(-2), 6)
    for (const [p, q] of segments(r)) {
      assert.ok(p[0] === q[0] || p[1] === q[1])
      for (const b of blocks) {
        const inside = coords(b).every(
          ([lo, hi], axis) => Math.min(p[axis], q[axis]) < hi && Math.max(p[axis], q[axis]) > lo,
        )
        if (inside)
          assert.fail(JSON.stringify({ diagrams, block: b, points: r.points, source: r.a, target: r.b }))
      }
    }
  }
  return routes
}
function disjoint(routes) {
  for (const [i, r] of routes.entries())
    for (const other of routes.slice(i + 1)) {
      for (const [p, q] of segments(r))
        for (const [u, v] of segments(other)) {
          const hit = [0, 1].every(
            (k) =>
              Math.min(p[k], q[k]) <= Math.max(u[k], v[k]) && Math.max(p[k], q[k]) >= Math.min(u[k], v[k]),
          )
          if (hit)
            assert.fail(JSON.stringify({ diagrams, a: r.a, b: r.b, first: r.points, second: other.points }))
        }
    }
}

// Unequal and odd widths must keep the tips on the real edges in both
// directions. A narrow card must also contain every top and bottom port.
for (const w of [120, 153, 191, 240])
  for (const other of [120, 145, 189, 240]) {
    const source = { ...card(0, 0, 0), width: w }
    const target = { ...card(1, (w + other) / 2 + 100, 0), width: other }
    const across = check([source, target], pair)
    disjoint(across)
    assert.equal(across[0].points[0][0], w / 2)
    assert.equal(across[0].points.at(-1)[0], w / 2 + 100 - 6)
    disjoint(check([source, { ...target, x: 0, y: 184 }], [...pair, ...pair]))
  }

// The reported pair, reflected and transposed. Moving across the former
// 24px threshold must never create an excursion around the outside.
for (const horizontal of [true, false])
  for (const dx of [-1, 1])
    for (const dy of [-1, 1])
      for (const d of [0, 1, 12, 16, 17, 23, 24, 25, 26, 40, 44, 65, 105, 170, 208, 248])
        for (const gap of [12, 18, 24, 26, 30, 36, 40, 44, 46, 50, 56, 60, 66, 72, 104, 144, 194, 274])
          for (const extra of [0, 64]) {
            const x = horizontal ? W + gap : d
            const y = horizontal ? d : H + gap + extra
            if (!horizontal && x > y) continue
            const blocks = [card(0, 0, 0, extra), card(1, dx * x, dy * y, extra)]
            const routes = check(blocks, pair)
            disjoint(routes)
            if (gap < 66 && (gap < 26 || d > 4)) continue
            for (const r of routes) {
              assert.ok(r.points.length <= 4)
              for (let k = 0; k < 2; k++) {
                const lo = Math.min(r.points[0][k], r.points.at(-1)[k])
                const hi = Math.max(r.points[0][k], r.points.at(-1)[k])
                assert.ok(r.points.every((p) => p[k] >= lo && p[k] <= hi))
              }
            }
          }
console.log('Clear paired arrows:', diagrams, 'layouts')
for (const n of [2, 3, 4, 5])
  for (const dy of [-160, -80, 0, 80, 160]) {
    disjoint(
      check(
        [card(0, 0, 0), card(1, 420, dy)],
        Array.from({ length: n }, (_, i) => pair[i % 2]),
      ),
    )
  }
for (const vertical of [true, false]) {
  const blocks = Array.from({ length: 6 }, (_, i) =>
    card(i, vertical ? 0 : i * 360, vertical ? i * 200 : 0, (i % 2) * 64),
  )
  const routes = check(blocks, [
    [0, 5],
    [5, 0],
  ])
  disjoint(routes)
}
const row = [card(0, 0, 0), card(1, 360, 0, 120), card(2, 720, 0)]
const skip = check(row, [[0, 2]])
assert.equal(skip[0].points.length, 4)
const loops = check(
  [card(0, 0, 0, 128)],
  [
    [0, 0],
    [0, 0],
  ],
)
disjoint(loops)
const maze = [
  card(0, 0, 0),
  card(1, 315, -120, 222),
  card(2, 650, 95, 192),
  card(3, 960, -120, 220),
  card(4, 1240, 0),
  card(5, 610, -175, 60),
]
const links = [
  [0, 4],
  [4, 0],
  [1, 3],
  [5, 2],
  [0, 0],
  [3, 3],
  [1, 2],
  [3, 2],
  [4, 3],
]
assert.deepEqual(check(maze, links), check(maze, links))
console.log('Parallel lanes, self-loops, long returns and obstacle routing passed')

// Reproducible mixed layouts: expanded cards, pinned boundaries, cycles,
// self-edges, dense forks, and arbitrary placements on a jittered grid.
let seed = 67127
function rand(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return Math.floor((seed / 2 ** 32) * n)
}
for (let trial = 0; trial < 500; trial++) {
  const n = 6 + rand(15)
  const blocks = Array.from({ length: n }, (_, i) =>
    card(
      i,
      (i % 5) * 310 + rand(72),
      Math.floor(i / 5) * 240 + rand(45),
      i < 2 ? 0 : rand(109),
      i === 0 ? 'entry' : i === 1 ? 'end' : undefined,
    ),
  )
  const links = Array.from({ length: n + 4 }, () => [rand(n), rand(n)])
  check(blocks, links)
  check(
    blocks.map((b) => (b.kind || b.extra > 54 ? b : { ...b, width: 120 + (b.x % 121), extra: 0 })),
    links,
  )
}
// A drag can push a previously clear detour through another card. The
// cached route must be discarded even though its endpoints did not move.
const moving = { blocks: [...row, card(3, 360, 400)], arrows: [{ id: 'skip', source: 0, target: 2 }] }
const prior = routeArrows(moving)
const resized = { ...moving, blocks: moving.blocks.map((b) => (b.id === 0 ? { ...b, width: 120 } : b)) }
assert.deepEqual(routeArrows(resized, prior), routeArrows(resized))
const dragged = { ...moving, blocks: [...row, card(3, 360, prior[0].points[1][1] - H / 2 - 8)] }
const revised = routeArrows(dragged, prior)
assert.notDeepEqual(revised[0].points, prior[0].points)
assert.deepEqual(revised, routeArrows(dragged))
const dense = Array.from({ length: 100 }, (_, i) =>
  card(i, (i % 10) * 300 + i * 3, Math.floor(i / 10) * 200 + i * 2, (i % 3) * 21),
)
check(
  dense,
  dense.map((b) => [b.id, (b.id * 3 + 7) % dense.length]),
)
console.log('Validated', count, 'arrows in', diagrams, 'layouts')
