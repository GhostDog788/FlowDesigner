import { operationKey, operations, positionTerminals } from './model.js'

export const W = 240,
  H = 40
export const height = (b) => b.height ?? (b.kind ? 36 : H)

// Scene copies carry their width so routing, selection and the minimap never
// need to measure DOM text. Raw placements resolve their title on first draw.
let ruler
export function width(b, definition = b) {
  if (b.kind) return b.kind === 'entry' ? 75 : 66
  if (b.width !== undefined) return b.width
  if (b.expanded || !definition?.name || typeof document === 'undefined') return W
  if (!ruler) {
    ruler = document.createElement('canvas').getContext('2d')
    ruler.font = '670 16px Roboto, sans-serif'
    ruler.letterSpacing = '-0.15px'
  }
  const title = ruler.measureText(definition.name.replace(/[ \t\r\n]+/g, ' ').trim())
  // Disclosure, glyph and its gap, then either the open-flow button or inset.
  return clamp(Math.ceil(title.width + 24 + 14 + 6 + (b.ref ? 28 : 14) + 1), 120, W)
}
export const $ = (s) => document.querySelector(s)
export const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const icon = (name, size = 17) =>
  `<svg class="ico" width="${size}" height="${size}" aria-hidden="true"><use href="/assets/icons.svg?v=3#${name}"/></svg>`
export function glyph(item, size = 19) {
  const key = operationKey(item.icon)
  const name = operations[key]?.[0]
  const meaning = name ? `title="${name}" role="img" aria-label="${name}"` : ''
  return `<span class="glyph ${key}" ${meaning}>${icon(key, size)}</span>`
}
export const locationStyle = (x, y) => `left:${x}px;top:${y}px`
export const clamp = (n, min, max) => Math.max(min, Math.min(n, max))

// Keep grid density and origin in sync with the graph at every zoom level.
export function paintGrid(canvas, dx, dy, zoom) {
  const gap = 24 * zoom * (zoom < 0.45 ? 4 : zoom < 0.75 ? 2 : 1)
  canvas.style.backgroundPosition = `${dx}px ${dy}px`
  canvas.style.backgroundSize = `${gap}px ${gap}px`
}

export function bounds(blocks) {
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity
  for (const block of blocks) {
    const { x, y, extra = 0 } = block
    const w = width(block),
      h = height(block)
    l = Math.min(l, x - w / 2)
    r = Math.max(r, x + w / 2)
    t = Math.min(t, y - h / 2)
    b = Math.max(b, y + h / 2 + extra)
  }
  return { l, r, t, b, x: (l + r) / 2, y: (t + b) / 2, w: r - l, h: b - t }
}

export function fit(blocks, canvas = $('#canvas'), routes = false) {
  if (!blocks.length) return { x: 0, y: 0, zoom: 1 }
  const box = bounds(blocks)
  if (routes) {
    const paths = $('#wires').getBBox()
    const extend = (x, y, w, h) => {
      box.l = Math.min(box.l, x)
      box.r = Math.max(box.r, x + w)
      box.t = Math.min(box.t, y)
      box.b = Math.max(box.b, y + h)
    }
    if (paths.width || paths.height) extend(paths.x - 10, paths.y - 10, paths.width + 20, paths.height + 20)
    for (const el of document.querySelectorAll('#labels .label:not([hidden])')) {
      extend(
        el.offsetLeft - el.offsetWidth / 2,
        el.offsetTop - el.offsetHeight / 2,
        el.offsetWidth,
        el.offsetHeight,
      )
    }
  }
  const w = box.r - box.l,
    h = box.b - box.t,
    x = (box.r + box.l) / 2,
    y = (box.b + box.t) / 2
  // Toolbars now sit outside the canvas. The phone view switch still floats
  // over its top edge, so give it a little more clearance.
  const vertical = canvas.clientWidth < 600 ? 112 : 80
  return {
    x,
    y,
    zoom: clamp(Math.min((canvas.clientWidth - 80) / w, (canvas.clientHeight - vertical) / h), 0.05, 1),
  }
}

// Review shares the editor's block shape, contents and metrics. Only the
// controls and annotations differ. Preview ports have no editing actions.
export function blockCard(b, d, review) {
  const name = esc(d.name)
  const type = b.kind ? '' : b.ref ? 'Flow reference' : 'Atomic block'
  const title = review ? esc(review.title) : type ? name + ' · ' + type : name
  const classes = b.kind ? ' boundary ' + b.kind : b.ref ? ' shared' : ''
  const identity = review ? `data-key="block:${b.id}"` : `data-block="${b.id}"`
  const style = `${locationStyle(b.x, b.y)};--step-width:${width(b, d)}px;--step-height:${height(b)}px`
  const inspect = review ? 'role="button" tabindex="0"' : 'role="group"'
  const ports = ['left', 'right', 'top', 'bottom'].map((side) => {
    const attrs = review ? 'aria-hidden="true"' :
      `data-port="${side}" title="${b.kind === 'end' ? 'Connect to End' : 'Drag to connect'}"`
    return `<span class="port ${side}" ${attrs}></span>`
  }).join('')
  const extras = ports + (review?.notes || '')
  const root = `class="node${classes}${review ? ' review-card ' + review.type : ''}" ${identity} style="${style}" title="${title}" aria-label="${title}"`
  if (b.kind) return `<div ${root} ${inspect}>${icon(d.icon, 13)}${name}${extras}</div>`
  const toggle = b.expanded ? 'Collapse description' : 'Expand description'
  const description = `${review ? review.scope + '-' : ''}description-${b.id}`
  const empty = !d.description.trim()
  const text = empty ? (review ? 'No description' : 'Add description…') : d.description
  const disclosure = review ? '' : `tabindex="-1" data-action="description" data-arg="${b.id}"`
  const field = review
    ? `${inspect} aria-label="${title}"${review.inline ? ' class="review-new"' : ''}`
    : 'data-field="name"'
  const open = review ? 'data-enter' : 'tabindex="-1" data-action="inside"'
  const openName = review ? esc(review.open) : 'Open ' + name
  return `<div ${root} role="group">
    <div class="node-title">
      <button type="button" class="disclosure" ${disclosure} title="${toggle}" aria-label="${toggle} for ${name}" aria-controls="${description}" aria-expanded="${!!b.expanded}">
        ${icon(b.expanded ? 'chevron-down' : 'chevron-right', 15)}
      </button>
      ${glyph(d, 14)}<strong ${field} dir="auto">${name}</strong>
      ${b.ref ? `<button type="button" class="open-flow" ${open} title="Open shared flow" aria-label="${openName}">${icon('arrow-up-right', 17)}</button>` : ''}
    </div>
    <div id="${description}" ${review ? '' : 'data-field="description"'} class="inline-description${empty ? ' empty' : ''}" dir="auto" ${b.expanded ? 'tabindex="0"' : 'hidden'}>${b.expanded ? esc(text) : ''}</div>
    ${extras}
  </div>`
}

export function cards(flow, resolve) {
  $('#nodes').innerHTML = flow.blocks.map((b) => blockCard(b, resolve(b))).join('')
}

// Only the display copies move. An expanded card can now grow in both axes.
// Place earlier rows first, preserving the horizontal order within each row.
// Pinned terminals bound the available space even when they come last in the file.
export function sceneBlocks(flow, measure) {
  const blocks = flow.blocks.map((b) => ({ ...b, extra: 0, ...measure(b) }))
  const original = new Map(flow.blocks.map((b) => [b.id, b]))
  const placed = blocks.filter((b) => b.kind && b.pinned)
  const steps = blocks.filter((b) => !b.kind).sort((a, b) => a.y - b.y || a.x - b.x)
  let shifted = false
  for (const b of steps) {
    let y = b.y
    place: for (;;) {
      let left = -Infinity,
        right = Infinity,
        below = Infinity
      for (const a of placed) {
        const reading = !a.kind && (a.extra || b.extra)
        const gap = reading ? 84 : 24
        const bottom = a.y + height(a) / 2 + a.extra + gap + H / 2
        if (y >= bottom || y + H / 2 + b.extra + gap <= a.y - height(a) / 2) continue
        const distance = (width(a) + width(b)) / 2 + (reading ? 94 : 28)
        // If a card above grew into this row, move down its column.
        const saved = original.get(a.id)
        if (Math.abs(a.x - b.x) < distance && b.y - saved.y >= H) {
          y = bottom
          continue place
        }
        if (saved.x <= b.x) left = Math.max(left, a.x + distance)
        else right = Math.min(right, a.x - distance)
        below = Math.min(below, bottom)
      }
      if (left <= right) {
        const x = clamp(b.x, left, right)
        if (x !== b.x || y !== b.y) shifted = true
        b.x = x
        b.y = y
        break
      }
      // A pinned endpoint or a tall neighbor may close this entire gap.
      // Each pass clears at least one more obstacle.
      y = below
    }
    placed.push(b)
  }
  if (shifted && blocks.some((b) => b.kind === 'entry')) positionTerminals(flow, blocks)
  return blocks
}

// Block IDs can appear in the live editor and in both preview panes.
function cardElements(layer) {
  return new Map(Array.from(layer.children, (el) => [
    el.dataset.block ?? el.dataset.key.slice('block:'.length), el,
  ]))
}

export function layoutCards(flow, layer = $('#nodes')) {
  const nodes = cardElements(layer)
  const blocks = sceneBlocks(flow, (b) => {
    const el = nodes.get(b.id)
    return {
      width: parseFloat(el.style.getPropertyValue('--step-width')),
      extra: b.expanded ? Math.max(0, el.offsetHeight - H) : 0,
    }
  })
  for (const b of blocks) {
    const el = nodes.get(b.id)
    el.style.left = b.x + 'px'
    el.style.top = b.y + 'px'
  }
  return blocks
}

function rounded(points) {
  let path = 'M' + points[0]
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i]
    const toward = ([tx, ty]) => {
      const ratio = Math.min(0.5, 18 / Math.hypot(tx - x, ty - y))
      return [x + (tx - x) * ratio, y + (ty - y) * ratio]
    }
    path += ' L' + toward(points[i - 1]) + ' Q' + points[i] + ' ' + toward(points[i + 1])
  }
  return path + ' L' + points.at(-1)
}

// Orthogonal routing. Coordinates are in diagram units, independent of zoom.
// Axis 0 goes through the left/right faces, axis 1 through the top/bottom.
const sideNames = [
  ['left', 'right'],
  ['top', 'bottom'],
]
const tipGap = 6
function face(b, axis, sign) {
  return axis === 0
    ? b.x + (sign * width(b)) / 2
    : b.y + (sign * height(b)) / 2 + (sign > 0 ? b.extra || 0 : 0)
}
function port(block, axis, sign) {
  return { block, axis, sign, side: sideNames[axis][Number(sign > 0)], shift: 0 }
}
function endpoint(p, distance = 0) {
  const xy = [p.block.x, p.block.y]
  xy[p.axis] = face(p.block, p.axis, p.sign) + p.sign * distance
  xy[1 - p.axis] += p.shift
  return xy
}
function obstacle(b, margin) {
  return {
    b,
    x: face(b, 0, -1) - margin,
    y: face(b, 1, -1) - margin,
    w: width(b) + margin * 2,
    h: height(b) + (b.extra || 0) + margin * 2,
  }
}
function intersects([x, y], [u, v], box) {
  return (
    Math.max(x, u) > box.x &&
    Math.min(x, u) < box.x + box.w &&
    Math.max(y, v) > box.y &&
    Math.min(y, v) < box.y + box.h
  )
}
function blocked(points, boxes, a, b) {
  return boxes.some(
    (o) => o.b !== a && o.b !== b && points.some((p, i) => i && intersects(points[i - 1], p, o)),
  )
}
function at(axis, along, across) {
  return axis ? [across, along] : [along, across]
}
function channelPath(from, to, channel) {
  const { axis } = from
  const a = endpoint(from),
    b = endpoint(to, tipGap)
  return [a, at(axis, channel, a[1 - axis]), at(axis, channel, b[1 - axis]), b]
}

// Plan both directions together. Order the parallel runs by the slope of
// the pair, so that the inner run never cuts through the other one's elbow.
function facingPorts(group, boxes, compactRows) {
  const { a, b } = group[0]
  if (a === b) return
  const dx = b.x - a.x,
    dy = b.y - a.y
  // In compact previews leave the side ports for links within each row.
  const preferred = compactRows && Math.abs(dy) >= 96 ? 1 : Math.abs(dx) >= Math.abs(dy) ? 0 : 1
  for (const axis of [preferred, 1 - preferred]) {
    const sign = Math.sign(axis ? dy : dx) || 1
    const start = face(a, axis, sign),
      end = face(b, axis, -sign)
    const gap = (end - start) * sign
    const across = Math.abs(axis ? dx : dy)
    // Aligned ports need only an arrowhead. A stair-step needs space
    // for two elbows plus separation between the parallel runs.
    const requiredGap =
      across <= 4 ? 26 : group.length === 1 || across <= 16 ? 46 : 52 + 14 * (group.length - 1)
    if (gap < requiredGap) continue
    const middle = (start + end) / 2
    const spacing =
      across <= 16 ? 0 : Math.min(104, gap / (group.length + 1), (gap - 52) / Math.max(1, group.length - 1))
    const slope = Math.sign(dx) * Math.sign(dy)
    for (const [i, r] of group.entries()) {
      if (r.from) continue
      const direction = r.a === a ? sign : -sign
      const from = port(r.a, axis, direction),
        to = port(r.b, axis, -direction)
      const rank = i - (group.length - 1) / 2
      const channel = middle - rank * slope * Math.max(0, spacing)
      if (!blocked(channelPath(from, to, channel), boxes, a, b)) Object.assign(r, { from, to, channel })
    }
    if (group.every((r) => r.from)) break
  }
}

function portSpan(p) {
  const faceSize = p.axis ? width(p.block) : height(p.block)
  return Math.min(72, faceSize / 2 - 6)
}
const portKey = (p) => p.block.id + ':' + p.side
function distributePorts(routes) {
  const groups = new Map()
  function attach(p, other) {
    const key = portKey(p)
    if (!groups.has(key)) groups.set(key, [])
    const delta = p.axis ? other.x - p.block.x : other.y - p.block.y
    groups.get(key).push({ p, delta })
  }
  for (const { a, b, from, to } of routes)
    if (from) {
      attach(from, b)
      attach(to, a)
    }
  for (const ends of groups.values()) {
    if (ends.length < 2) continue
    ends.sort((a, b) => a.delta - b.delta)
    const span = portSpan(ends[0].p)
    const step = Math.min(44, (2 * span) / (ends.length - 1))
    ends.forEach(({ p }, i) => (p.shift = (i - (ends.length - 1) / 2) * step))
    // Preserve a straight continuation alongside a diverging branch.
    if (ends.length === 2 && span >= 24 && ends[1].delta - ends[0].delta > 2 * span) {
      if (Math.abs(ends[0].delta) <= span) {
        ends[0].p.shift = 0
        ends[1].p.shift = span
      } else if (Math.abs(ends[1].delta) <= span) {
        ends[0].p.shift = -span
        ends[1].p.shift = 0
      }
    }
  }
}

// A crossing is sometimes necessary. Sharing a stretch of line is much
// harder to follow, so pay a larger penalty for overlapping parallel paths.
function wireCost(p, q, segments) {
  const axis = p[0] === q[0] ? 1 : 0,
    cross = 1 - axis
  const lo = Math.min(p[axis], q[axis]),
    hi = Math.max(p[axis], q[axis])
  if (lo === hi) return 0
  let cost = 0
  for (const [a, b] of segments) {
    if (a[axis] === b[axis]) {
      if (a[axis] > lo && a[axis] <= hi && (a[cross] - p[cross]) * (b[cross] - p[cross]) < 0) cost += 200
    } else if (Math.abs(a[cross] - p[cross]) < 12) {
      const overlap = Math.min(hi, Math.max(a[axis], b[axis])) - Math.max(lo, Math.min(a[axis], b[axis]))
      if (overlap >= 0) cost += 400 + overlap
    }
  }
  return cost
}

function directRoute(r, boxes, segments) {
  const { a, b, from, to, channel } = r
  const axis = from.axis
  const gap = Math.abs(endpoint(from)[axis] - endpoint(to)[axis])
  const choices = [channel]
  // A blocked central segment or another branch may leave a clear lane
  // closer to one of the cards. Do not change the attachment points.
  const min = Math.min(endpoint(from)[axis], endpoint(to)[axis]) + 26
  if (gap > 60) for (const t of [0.5, 0.25, 0.75, 0, 1]) choices.push(min + (gap - 52) * t)
  let best,
    score = Infinity
  for (const x of new Set(choices)) {
    const points = channelPath(from, to, x)
    if (blocked(points, boxes, a, b)) continue
    const cost = points.slice(1).reduce((s, p, i) => s + wireCost(points[i], p, segments), 0)
    if (cost < score) {
      score = cost
      best = points
    }
    if (!cost) break
  }
  return { points: best, score }
}

// A small binary heap for the obstacle search. The common case above
// requires neither a grid nor a search.
function enqueue(heap, node) {
  let i = heap.length
  while (i > 0) {
    const parent = (i - 1) >> 1
    if (heap[parent].priority <= node.priority) break
    heap[i] = heap[parent]
    i = parent
  }
  heap[i] = node
}
function dequeue(heap) {
  const first = heap[0],
    last = heap.pop()
  if (heap.length) {
    let i = 0
    while (i * 2 + 1 < heap.length) {
      let child = 2 * i + 1
      if (child + 1 < heap.length && heap[child + 1].priority < heap[child].priority) child++
      if (heap[child].priority >= last.priority) break
      heap[i] = heap[child]
      i = child
    }
    heap[i] = last
  }
  return first
}

function openPorts(block, used, alternatives = false) {
  const result = []
  for (const axis of [0, 1])
    for (const sign of [1, -1]) {
      const p = port(block, axis, sign)
      const existing = used.get(portKey(p)) || []
      const span = portSpan(p)
      const choices = [0, -span, span, ...existing.slice(1).map((s, i) => (existing[i] + s) / 2)]
      const space = (v) => existing.reduce((d, s) => Math.min(d, Math.abs(v - s)), 24)
      p.shift = choices.sort((u, v) => space(v) - space(u))[0]
      // Include the distance to the face so a wide card does not make
      // leaving sideways plus two additional bends seem artificially cheap.
      const reach = axis ? height(block) / 2 + (sign > 0 ? block.extra || 0 : 0) : width(block) / 2
      p.penalty = reach + (space(p.shift) < 10 ? 220 : existing.length * 6)
      result.push(p)
      // Either side of an occupied port can be the clear way out.
      if (alternatives && existing.length) {
        for (const shift of choices.slice(1)) {
          if (space(shift) >= 12) result.push({ ...p, shift, penalty: reach + existing.length * 6 + 3 })
        }
      }
    }
  return result
}

function simplePath(points) {
  const out = []
  for (const p of points) {
    const b = out.at(-1),
      a = out.at(-2)
    if (b && b[0] === p[0] && b[1] === p[1]) continue
    if (a && ((a[0] === b[0] && b[0] === p[0]) || (a[1] === b[1] && b[1] === p[1]))) out.pop()
    out.push(p)
  }
  return out
}

// A* on the horizontal and vertical lines through free ports and padded
// card edges. Remember arrival direction so a bend costs more than going
// straight. Only allocate visited states, never a canvas-sized pixel grid.
function searchRoute(r, used, blocks, segments, margin) {
  const { a, b } = r
  const boxes = blocks.map((block) => obstacle(block, margin))
  const exits = (block) =>
    openPorts(block, used, true).filter((p) => {
      const start = endpoint(p),
        end = endpoint(p, margin)
      if (blocked([start, end], boxes, block)) return false
      p.penalty += wireCost(start, end, segments)
      return true
    })
  const starts = exits(a),
    ends = exits(b)
  if (!starts.length || !ends.length) return
  const lines = [new Set(), new Set()]
  for (const box of boxes) {
    lines[0].add(box.x).add(box.x + box.w)
    lines[1].add(box.y).add(box.y + box.h)
  }
  // Nearby card edges often differ by only a few pixels. Search a
  // coarser set of corridors first, keeping every port and the exterior.
  // The tighter passes retain all coordinates for narrow gaps.
  if (margin >= 30 && blocks.length > 12) {
    for (const line of lines) {
      const values = [...line].sort((x, y) => x - y)
      line.clear()
      let last = -Infinity
      for (const v of values)
        if (v - last >= 40) {
          line.add(v)
          last = v
        }
      line.add(values.at(-1))
    }
  }
  for (const p of starts.concat(ends)) {
    const [x, y] = endpoint(p, margin)
    lines[0].add(x)
    lines[1].add(y)
  }
  const [xs, ys] = lines.map((s) => Array.from(s).sort((x, y) => x - y))
  const pointId = (x, y) => y * xs.length + x
  const endsAt = new Map()
  const goals = ends.map((p) => {
    const xy = endpoint(p, margin)
    endsAt.set(pointId(xs.indexOf(xy[0]), ys.indexOf(xy[1])), p)
    return xy
  })
  const queue = [],
    distances = new Map()
  // Inspect each grid edge at most once, regardless of arrival direction.
  // Filter a row or column only when the search actually visits it.
  const costs = new Map(),
    rows = [new Map(), new Map()]
  function edgeCost(node, next, axis, key) {
    if (costs.has(key)) return costs.get(key)
    const coord = node.xy[1 - axis]
    const cache = rows[axis]
    if (!cache.has(coord)) {
      cache.set(coord, {
        boxes: boxes.filter((o) =>
          axis ? coord > o.x && coord < o.x + o.w : coord > o.y && coord < o.y + o.h,
        ),
        wires: segments.filter(([p, q]) => {
          const i = 1 - axis
          return Math.min(p[i], q[i]) - 12 <= coord && Math.max(p[i], q[i]) + 12 >= coord
        }),
      })
    }
    const row = cache.get(coord)
    const cost = row.boxes.some((o) => intersects(node.xy, next, o))
      ? Infinity
      : Math.abs(next[axis] - node.xy[axis]) + wireCost(node.xy, next, row.wires)
    costs.set(key, cost)
    return cost
  }
  const turn = 45
  let best
  function add(x, y, axis, sign, cost, prev, from) {
    const id = pointId(x, y)
    const key = id * 4 + axis * 2 + Number(sign > 0)
    if (cost >= (distances.get(key) ?? Infinity)) return
    const xy = [xs[x], ys[y]]
    let estimate = Infinity
    for (const g of goals) estimate = Math.min(estimate, Math.abs(g[0] - xy[0]) + Math.abs(g[1] - xy[1]))
    if (cost + estimate >= (best?.cost ?? Infinity)) return
    distances.set(key, cost)
    enqueue(queue, {
      x,
      y,
      xy,
      id,
      key,
      axis,
      sign,
      cost,
      priority: cost + estimate * (blocks.length > 12 ? 1.2 : 1),
      prev,
      from,
    })
  }
  for (const p of starts) {
    const [x, y] = endpoint(p, margin)
    add(xs.indexOf(x), ys.indexOf(y), p.axis, p.sign, p.penalty, null, p)
  }
  while (queue.length) {
    const node = dequeue(queue)
    if (node.priority >= (best?.cost ?? Infinity)) break
    if (node.cost > distances.get(node.key)) continue
    const to = endsAt.get(node.id)
    if (to && !(to.axis === node.axis && to.sign === node.sign) && (a !== b || to.side !== node.from.side)) {
      const cost = node.cost + to.penalty + (node.axis === to.axis ? 0 : turn)
      if (cost < (best?.cost ?? Infinity)) best = { node, to, cost }
    }
    for (const axis of [0, 1])
      for (const sign of [-1, 1]) {
        if (axis === node.axis && sign !== node.sign) continue
        const x = node.x + (axis ? 0 : sign),
          y = node.y + (axis ? sign : 0)
        if (xs[x] === undefined || ys[y] === undefined) continue
        const next = [xs[x], ys[y]]
        const key = (sign === 1 ? node.id : pointId(x, y)) * 2 + axis
        const cost = node.cost + (node.axis === axis ? 0 : turn) + edgeCost(node, next, axis, key)
        add(x, y, axis, sign, cost, node, node.from)
      }
  }
  if (!best) return
  const { node, to } = best
  const reversed = [endpoint(to, tipGap)]
  for (let n = node; n; n = n.prev) reversed.push(n.xy)
  reversed.push(endpoint(node.from))
  return { from: node.from, to, points: simplePath(reversed.reverse()) }
}

// If the author has placed cards on top of each other, even a port can
// be enclosed. Keep a selectable path while the cards are being moved.
function outsideRoute(a, b, used) {
  const from = openPorts(a, used)[0],
    to = openPorts(b, used)[0]
  const right = Math.max(face(a, 0, 1), face(b, 0, 1)) + 44
  if (endpoint(from)[1] !== endpoint(to)[1]) return { from, to, points: channelPath(from, to, right) }
  const top = openPorts(b, used)[3],
    y = Math.min(face(a, 1, -1), face(b, 1, -1)) - 44
  const p = endpoint(from),
    q = endpoint(top, tipGap)
  return { from, to: top, points: [p, [right, p[1]], [right, y], [q[0], y], q] }
}

// While dragging, reuse unobstructed detours between stationary cards.
// Rebuild from scratch on drop so the final layout is history-independent.
function reusable(old, r, boxes, used) {
  const fixed = (a, b) =>
    a.x === b.x && a.y === b.y && a.extra === b.extra && a.kind === b.kind && width(a) === width(b)
  const free = (p) => !used.get(portKey(p))?.includes(p.shift)
  return (
    old?.arrow === r.arrow &&
    fixed(old.a, r.a) &&
    fixed(old.b, r.b) &&
    free(old.from) &&
    free(old.to) &&
    !blocked(old.points, boxes, r.a, r.b)
  )
}

export function routeArrows({ blocks, arrows, compactRows }, previous) {
  const byId = new Map(blocks.map((b) => [b.id, b]))
  const boxes = blocks.map((b) => obstacle(b, 12))
  const pairs = new Map()
  const routes = arrows.map((arrow) => {
    const key = [arrow.source, arrow.target].sort().join(':')
    const r = { arrow, a: byId.get(arrow.source), b: byId.get(arrow.target) }
    if (!pairs.has(key)) pairs.set(key, [])
    pairs.get(key).push(r)
    return r
  })
  for (const group of pairs.values()) facingPorts(group, boxes, compactRows)
  distributePorts(routes)
  const segments = [],
    used = new Map()
  function accept(r, { from, to, points }) {
    for (const p of [from, to]) {
      const key = portKey(p)
      if (!used.has(key)) used.set(key, [])
      used.get(key).push(p.shift)
      used.get(key).sort((x, y) => x - y)
    }
    points.slice(1).forEach((p, i) => segments.push([points[i], p, r.arrow.id]))
    const i = Math.floor((points.length - 1) / 2)
    const x = (points[i][0] + points[i + 1][0]) / 2,
      y = (points[i][1] + points[i + 1][1]) / 2
    Object.assign(r, { from, to, points, x, y })
  }
  // Reserve the short direct runs first. Detours can then take them into
  // account even when an imported project lists its long arrows first.
  const pending = []
  for (const [index, r] of routes.entries()) {
    if (r.from) {
      const { points, score } = directRoute(r, boxes, segments)
      if (points && score < 400) {
        accept(r, { from: r.from, to: r.to, points })
        continue
      }
    }
    const old = previous?.[index]
    if (reusable(old, r, boxes, used)) accept(r, old)
    else pending.push(r)
  }
  for (const r of pending) {
    let result
    for (const margin of [r.a === r.b ? 46 : 30, 14, 7]) {
      result = searchRoute(r, used, blocks, segments, margin)
      if (result) break
    }
    accept(r, result || outsideRoute(r.a, r.b, used))
  }
  return routes
}

export function drawPorts(routes, layer = $('#nodes')) {
  const nodes = cardElements(layer)
  for (const el of layer.querySelectorAll('.port.extra')) el.remove()
  for (const el of layer.querySelectorAll('.port.used')) {
    el.classList.remove('used')
    el.style.transform = ''
  }
  for (const { from, to } of routes)
    for (const p of [from, to]) {
      const base = nodes.get(p.block.id).querySelector(`.port.${p.side}`)
      let handle = base
      if (base.classList.contains('used')) {
        handle = base.cloneNode(false)
        handle.classList.add('extra')
        base.after(handle)
      }
      handle.classList.add('used')
      handle.style.transform = p.axis ? `translateX(${p.shift}px)` : `translateY(${p.shift}px)`
    }
}

// Add a small rounded bridge only for a proper perpendicular crossing.
function bridges(points, segments) {
  const result = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1],
      q = points[i]
    const axis = p[0] === q[0] ? 1 : 0,
      other = 1 - axis
    const sign = Math.sign(q[axis] - p[axis])
    const crossings = []
    for (const [a, b] of segments) {
      if (
        a[axis] !== b[axis] ||
        Math.min(a[other], b[other]) + 14 >= p[other] ||
        Math.max(a[other], b[other]) - 14 <= p[other]
      )
        continue
      if ((a[axis] - p[axis]) * sign > 24 && (q[axis] - a[axis]) * sign > 24) crossings.push(a[axis])
    }
    let last = -Infinity
    for (const v of crossings.sort((a, b) => (a - b) * sign)) {
      if (Math.abs(last - v) < 20) continue
      for (const [offset, lift] of [
        [-9, 0],
        [-5, -8],
        [5, -8],
        [9, 0],
      ]) {
        const pt = p.slice()
        pt[axis] = v + offset * sign
        pt[other] += lift
        result.push(pt)
      }
      last = v
    }
    result.push(q)
  }
  return result
}

export function arrangeLabels(routes, blocks, segments, layer, svg) {
  const boxes = blocks.map((b) => obstacle(b, 8))
  const labels = [...layer.children]
  const dimensions = labels.map((el) => [el.offsetWidth, el.offsetHeight])
  let index = 0
  for (const { arrow, points, x, y } of routes) {
    if (!arrow.label) continue
    const el = labels[index]
    let [w, h] = dimensions[index++]
    const options = []
    function candidate(cx, cy, inline = false, clearance = 0) {
      // The middle label in a three-way branch has 14 px on either
      // side before the next wire. Allow a full line and a 2 px buffer.
      const box = { x: cx - w / 2 - 2, y: cy - h / 2 - 2, w: w + 4, h: h + 4 }
      if (boxes.some((o) => intersects([box.x, box.y], [box.x + box.w, box.y + box.h], o))) return
      // A caption between parallel lines can look like it belongs to either one.
      const buffer = clearance ? { ...box, y: box.y - clearance, h: box.h + 2 * clearance } : box
      if (
        segments.some(([p, q, id]) =>
          id === arrow.id ? !inline && intersects(p, q, box) : intersects(p, q, buffer),
        )
      )
        return
      options.push({ cx, cy, box })
    }
    const tryPositions = () => {
      // Treat a small jog between facing ports as one horizontal run.
      if (
        points.length === 4 &&
        points[0][1] === points[1][1] &&
        Math.abs(points[1][1] - points[2][1]) <= Math.max(24, h + 12)
      ) {
        const room = Math.min(Math.abs(x - points[0][0]), Math.abs(points[3][0] - x))
        const jog = Math.abs(points[1][1] - points[2][1])
        // Leave visible line on both sides of an inline caption. Otherwise
        // try the open side of the arrow before the tighter fallbacks.
        if (jog <= 10 && room >= w / 2 + Math.max(24, w / 2)) candidate(x, y, true, 12)
        if (options.length) return
        const offset = (jog + h) / 2 + 7
        candidate(x, y - offset, false, 12)
        if (!options.length) candidate(x, y + offset, false, 12)
        // If neither side is clear, try straddling the bend. A neighboring
        // branch may leave room on just one of the two horizontal segments.
        if (!options.length && room >= w / 2 + 4) {
          candidate(x, y, true)
          if (jog > 0) {
            candidate(x, points[0][1], true)
            candidate(x, points[3][1], true)
          }
        }
        if (options.length) return
      }
      const flat = points.every((p) => p[0] === points[0][0]) || points.every((p) => p[1] === points[0][1])
      const parts = flat
        ? [{ p: points[0], q: points.at(-1) }]
        : points.slice(1).map((q, i) => ({ p: points[i], q }))
      parts.sort(
        (u, v) =>
          Math.hypot((u.p[0] + u.q[0]) / 2 - x, (u.p[1] + u.q[1]) / 2 - y) -
          Math.hypot((v.p[0] + v.q[0]) / 2 - x, (v.p[1] + v.q[1]) / 2 - y),
      )
      for (const inline of [true, false])
        for (const { p, q } of parts) {
          const horizontal = p[1] === q[1]
          const len = Math.hypot(q[0] - p[0], q[1] - p[1])
          if (len < 32 || (inline && len < (horizontal ? w : h) + 12)) continue
          // In compact layouts adjacent labels can share a short run
          // if one shifts toward the end. Keep both arrowheads clear.
          for (const t of [0.5, 0.35, 0.65, 0.25, 0.75, 0.2, 0.8]) {
            const cx = p[0] + (q[0] - p[0]) * t,
              cy = p[1] + (q[1] - p[1]) * t
            if (inline) {
              if (Math.min(t, 1 - t) * len >= (horizontal ? w : h) / 2 + 6) candidate(cx, cy, true)
            } else
              for (const sign of [-1, 1])
                candidate(
                  cx + (horizontal ? 0 : sign * (w / 2 + 9)),
                  cy + (horizontal ? sign * (h / 2 + 9) : 0),
                )
            if (options.length) return
          }
        }
    }
    for (const size of [null, 116, 72]) {
      if (size) {
        el.style.maxWidth = size + 'px'
        w = el.offsetWidth
        h = el.offsetHeight
      }
      tryPositions()
      if (options.length) break
    }
    if (!options.length) {
      el.textContent = '…'
      w = el.offsetWidth
      h = el.offsetHeight
      tryPositions()
    }
    const best = options[0]
    if (best) {
      el.style.cssText += ';' + locationStyle(best.cx, best.cy)
      boxes.push(best.box)
    } else {
      // A crowded crossing may have no room even for an ellipsis. The wire
      // remains selectable and its full condition is available in Details.
      el.hidden = true
      const line = svg.querySelector(`[data-edge="${arrow.id}"]`)
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title')
      title.textContent = arrow.label
      line.prepend(title)
    }
    el.setAttribute('aria-label', arrow.label)
  }
}
// Both canvases use the same rounded paths, crossing bridges and label clearances.
export function drawingPaths(routes) {
  const segments = []
  const paths = routes.map(({ arrow, points }) => {
    const path = rounded(bridges(points, segments))
    points.slice(1).forEach((p, i) => segments.push([points[i], p, arrow.id]))
    return path
  })
  return { paths, segments }
}
export function wires(flow, arrowName, previous) {
  const markers = ['var(--wire)', 'var(--track)', 'var(--wire-hover)']
    .map(
      (color, i) =>
        `<marker id="tip${i}" viewBox="0 0 10 10" markerWidth="7" markerHeight="7" refX="9" refY="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10L2 5Z" fill="${color}"/></marker>`,
    )
    .join('')
  const labels = [],
    paths = []
  const routes = routeArrows(flow, previous)
  drawPorts(routes)
  const geometry = drawingPaths(routes)
  for (const [index, { arrow, x, y }] of routes.entries()) {
    const path = geometry.paths[index]
    paths.push(
      `<g class="wire${arrow.auto ? ' auto' : ''}" role="img" aria-label="${esc(arrowName(arrow))}" data-edge="${arrow.id}"><path d="${path}" class="hit"/><path d="${path}" marker-end="url(#tip0)"/></g>`,
    )
    if (arrow.label)
      labels.push(
        `<div class="label" data-field="label" data-edge="${arrow.id}" title="${esc(arrow.label)}" style="${locationStyle(x, y)}">${esc(arrow.label)}</div>`,
      )
  }
  $('#wires').innerHTML =
    `<defs>${markers}</defs>` + paths.join('') + '<path id="draft" marker-end="url(#tip1)"/>'
  $('#labels').innerHTML = labels.join('')
  arrangeLabels(routes, flow.blocks, geometry.segments, $('#labels'), $('#wires'))
  return routes
}

export function minimap(blocks, view, canvas) {
  const map = $('#map')
  map.hidden = !blocks.length
  if (!blocks.length) return
  const w = canvas.clientWidth / view.zoom,
    h = canvas.clientHeight / view.zoom
  const box = bounds(blocks)
  const scale = Math.min(146 / Math.max(box.w, w), 80 / Math.max(box.h, h))
  const dx = 85 - box.x * scale,
    dy = 52 - box.y * scale
  map.innerHTML = `<svg width="170" height="104"><g transform="translate(${dx},${dy}) scale(${scale})">
  <rect x="${view.x - w / 2}" y="${view.y - h / 2}" width="${w}" height="${h}" rx="24" fill="var(--map-viewport)" fill-opacity=".5" stroke="var(--map-edge)" stroke-width="1" vector-effect="non-scaling-stroke"/>
  ${blocks.map((b) => `<rect x="${b.x - width(b) / 2}" y="${b.y - height(b) / 2}" width="${width(b)}" height="${height(b) + b.extra}" rx="22" fill="${b.ref ? 'var(--map-shared)' : 'var(--map-block)'}"/>`).join('')}</g></svg>`
  map.onclick = (e) => {
    const rect = map.querySelector('svg').getBoundingClientRect()
    map.dispatchEvent(
      new CustomEvent('navigate', {
        detail: { x: (e.clientX - rect.left - dx) / scale, y: (e.clientY - rect.top - dy) / scale },
      }),
    )
  }
}
