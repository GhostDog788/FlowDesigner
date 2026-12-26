import {
  bounds,
  esc,
  icon,
  routeArrows,
  drawPorts,
  drawingPaths,
  arrangeLabels,
  locationStyle,
  width,
  height,
  blockCard,
  layoutCards,
  H,
} from '../graph/diagram.js'
import { operationKey } from '../graph/model.js'
import { kinds, titleOf } from './format.js'

const compactWidth = (b, defs) => width({ ...b, expanded: false }, titleOf(b, defs))

// Only the merged comparison includes removed branches. Make room for a
// deleted step even if its replacement occupies exactly the same position.
function changeGraph([before, after], edits, [original, proposed]) {
  if (!before || !after) return after || before
  const defs = new Map([...original, ...proposed])
  const blocks = [...after.blocks]
  const arrows = [...after.arrows]
  for (const { kind, action, before: old } of edits) {
    if (action !== 'removed') continue
    if (kind === 'arrow') arrows.push(old)
    if (kind !== 'block') continue
    const removed = { ...old }
    const span = compactWidth(old, original)
    const occupied = blocks.filter((b) => Math.abs(b.x - old.x) < (compactWidth(b, defs) + span) / 2 + 28)
    // Prefer the row above its replacement, following Before/After reading order.
    let row = 0
    while (occupied.some((b) => Math.abs(b.y - removed.y) < H + 24)) {
      row = row > 0 ? -row : 1 - row
      removed.y = old.y - row * (H + 84)
    }
    blocks.push(removed)
  }
  return { ...after, blocks, arrows }
}

// Collapse long empty stretches of canvas in a comparison. Use one mapping
// for both versions, so a new row doesn't shift unchanged items on one side.
function compactAxis(values, gap, reading) {
  const sorted = [...new Set(values)].sort((a, b) => a - b)
  let previous = sorted[0],
    position = previous
  const positions = new Map()
  for (const value of sorted) {
    position += reading?.has(previous) ? value - previous : Math.min(gap, value - previous)
    positions.set(value, position)
    previous = value
  }
  const offset = (sorted.at(-1) - position) / 2
  return (value) => positions.get(value) + offset
}

// In a narrow pane, fold a pair of unlabeled outer endpoints below their
// neighbors if both diagrams can do so without covering another step.
function bottomEndpoints(flow) {
  const steps = flow.blocks.filter((b) => !b.kind)
  const endpoints = flow.blocks.filter((b) => b.kind)
  if (steps.length < 2 || endpoints.length !== 2) return false
  const bottom = Math.max(...steps.map((b) => b.y))
  const targets = endpoints.map((b) => {
    const edges = flow.arrows.filter((a) => a.source === b.id || a.target === b.id)
    if (edges.length !== 1 || edges[0].label || b.y !== bottom) return
    const id = b.kind === 'entry' ? edges[0].target : edges[0].source
    return steps.find((step) => step.id === id && step.y === bottom)
  })
  if (!targets.every(Boolean) || Math.abs(targets[0].x - targets[1].x) < 120) return false
  return new Map(endpoints.map((b, i) => [b.id, targets[i]]))
}

export function comparisonGraphs(pair, edits, defs, mode, expanded) {
  const split = mode === 'split'
  const sources = split ? pair : [changeGraph(pair, edits, defs)]
  // Layout is itself the subject of these comparisons. Preserve all distances.
  if (
    edits.some(
      (d) =>
        d.kind === 'block' &&
        d.action === 'modified' &&
        ('x' in d.before || 'y' in d.before || 'pinned' in d.before),
    )
  )
    return sources
  const blocks = sources.flatMap((f) => f?.blocks || [])
  if (!blocks.length) return sources
  // Leave room below expanded descriptions in both versions.
  const reading = new Set(blocks.filter((b) => expanded?.get(b.id) ?? b.expanded).map((b) => b.y))
  const y = compactAxis(
    blocks.map((b) => b.y),
    150,
    reading,
  )
  const ends = split && sources.map((f) => f && bottomEndpoints(f))
  const fold =
    ends &&
    ends.every(Boolean) &&
    [...ends[0]].every(([id, b]) => !reading.has(b.y) && ends[1].get(id)?.id === b.id)
  const x = split
    ? compactAxis(
        blocks.map((b) => b.x),
        reading.size ? 318 : 284,
      )
    : (v) => v
  return sources.map(
    (f, i) =>
      f && {
        ...f,
        compactRows: true,
        blocks: f.blocks.map((b) => {
          const neighbor = fold && ends[i].get(b.id)
          return { ...b, x: x(neighbor ? neighbor.x : b.x), y: y(b.y) + (neighbor ? 100 : 0) }
        }),
      },
  )
}

// Inline differences live outside the block. The proposed title stays in
// the same position, font and color as it would have on the editable canvas.
function annotations(block, change, context) {
  const { definitions, original, groups, mode, side, oldBlocks } = context
  const action = change?.action
  const item = titleOf(block, action === 'removed' ? original : definitions)
  const inside = mode !== 'plain' && side !== 'before' && (!action || action === 'modified')
  const count = inside && block.ref && groups.get(block.ref)?.length
  const type = action || (count ? 'nested' : 'plain')
  const inline = mode === 'inline' && action === 'modified' && !block.kind
  const title = [action && kinds[action][0], item.name]
  let notes = action ? `<b class="review-mark" aria-hidden="true">${icon(kinds[action][1], 14)}</b>` : ''
  if (inline) {
    const before = change.before
    if ('name' in before || 'icon' in before || 'ref' in before) {
      const old = titleOf(oldBlocks.get(block.id), original)
      title.push('Previously ' + old.name)
      notes += `<span class="review-note-tag review-old" aria-hidden="true">${icon('minus', 13)}${icon(operationKey(old.icon), 13)}<span dir="auto">${esc(old.name)}</span></span>`
    }
    const summary = []
    if ('description' in before) summary.push('Description changed')
    if ('x' in before || 'y' in before || 'pinned' in before) summary.push('Moved')
    if ('expanded' in before) summary.push(change.after.expanded ? 'Expanded' : 'Collapsed')
    if (summary.length) {
      const text = summary.join(' · ')
      title.push(text)
      notes += `<span class="review-note-tag review-summary" aria-hidden="true">${icon('pencil', 12)}${text}</span>`
    }
  }
  if (count) {
    title.push('Changes inside')
    const text = count + (count === 1 ? ' change inside' : ' changes inside')
    notes += `<b class="review-note-tag review-inside" aria-hidden="true">${icon('layers', 14)}${text}</b>`
  }
  const open = 'Open ' + item.name + (count ? ' · Changes inside' : '')
  return { item, type, notes, inline, open, title: title.filter(Boolean).join(' · ') }
}

function edgeLabel(arrow, change, mode) {
  if (mode === 'inline' && change?.action === 'modified' && 'label' in change.before) {
    const old = change.before.label || 'No label'
    const next = change.after.label || 'No label'
    return {
      title: old + ' → ' + next,
      content: `<span class="review-old">${icon('minus', 13)}<span>${esc(old)}</span></span>
        <span class="review-new">${icon('plus', 13)}<span>${esc(next)}</span></span>`,
    }
  }
  const sign = change && mode === 'inline'
  return { title: arrow.label, content: (sign ? icon(kinds[change.action][1], 13) : '') + esc(arrow.label) }
}

// Both split panes coexist. SVG marker references are document-wide, while
// selection, text measurements and routing must stay local to this pane.
function drawEdges(pane, flow, context, centers, box) {
  const { definitions, original, oldBlocks, status, mode } = context
  const byId = new Map(flow.blocks.map((b) => [b.id, b]))
  const svg = pane.querySelector('.review-map')
  const layer = pane.querySelector('.review-labels')
  const routes = routeArrows(flow)
  drawPorts(routes, pane.querySelector('.review-nodes'))
  const { paths, segments } = drawingPaths(routes)
  const tip = (type) => pane.id + '-tip-' + type
  const colors = { plain: 'wire', added: 'review-add', modified: 'review-change', removed: 'review-remove' }
  const markers = Object.entries(colors).map(
    ([type, color]) =>
      `<marker id="${tip(type)}" viewBox="0 0 12 12" markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" refX="11" refY="6" orient="auto">
      <path d="M0 0L12 6L0 12L3 6Z" fill="var(--${color})"/></marker>`,
  )
  const labels = []
  const wires = routes.map((route, i) => {
    const { arrow, x, y, points } = route
    for (const [px, py] of points) {
      box.l = Math.min(box.l, px)
      box.r = Math.max(box.r, px)
      box.t = Math.min(box.t, py)
      box.b = Math.max(box.b, py)
    }
    const key = 'arrow:' + arrow.id
    const change = status.get(key)
    const type = change?.action || 'plain'
    const label = edgeLabel(arrow, change, mode)
    const step = (id) =>
      type === 'removed' ? titleOf(oldBlocks.get(id), original).name : titleOf(byId.get(id), definitions).name
    const title = [kinds[type]?.[0], step(arrow.source), label.title, step(arrow.target)]
      .filter(Boolean)
      .join(' → ')
    centers.set(key, { x, y, width: 48, height: 24 })
    if (label.title) {
      // A cleared condition still needs a comparison even though the
      // proposed arrow is bare. Only replace the router's display copy.
      if (arrow.label !== label.title) route.arrow = { ...arrow, label: label.title }
      labels.push(
        `<button type="button" class="review-label ${type}" data-key="${esc(key)}" style="${locationStyle(x, y)}" title="${esc(label.title)}">${label.content}</button>`,
      )
    }
    return `<g class="${type}${arrow.auto ? ' auto' : ''}" role="button" tabindex="0" aria-label="${esc(title)}" data-key="${esc(key)}" data-edge="${esc(arrow.id)}">
      <path d="${paths[i]}" class="review-hit"/><path class="review-line" d="${paths[i]}" marker-end="url(#${tip(type)})"/></g>`
  })
  svg.innerHTML = '<defs>' + markers.join('') + '</defs>' + wires.join('')
  svg.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
  }
  layer.innerHTML = labels.join('')
  arrangeLabels(routes, flow.blocks, segments, layer, svg)
  const occupied = segments.map(([[x, y], [u, v]]) => ({
    l: Math.min(x, u),
    r: Math.max(x, u),
    t: Math.min(y, v),
    b: Math.max(y, v),
  }))
  for (const label of layer.children) {
    if (label.hidden) continue
    const x = label.offsetLeft,
      y = label.offsetTop
    const dx = label.offsetWidth / 2,
      dy = label.offsetHeight / 2
    centers.set(label.dataset.key, { x, y, width: dx * 2, height: dy * 2 })
    occupied.push({ l: x - dx, r: x + dx, t: y - dy, b: y + dy })
    box.l = Math.min(box.l, x - dx)
    box.r = Math.max(box.r, x + dx)
    box.t = Math.min(box.t, y - dy)
    box.b = Math.max(box.b, y + dy)
  }
  return occupied
}

// Attach extra information to free space around a card. Prefer its left
// edge, then try the other side of any nearby connector or arrow label.
function placeNotes(tags, centers, occupied, box) {
  for (const tag of tags) {
    const card = centers.get(tag.parentElement.dataset.key)
    const w = tag.offsetWidth,
      h = tag.offsetHeight
    const edge = card.x - width(card) / 2
    const top = card.y - height(card) / 2
    const below = height(card) + card.extra + 8
    const above = -h - 8
    const offsets = [0, 8, 16, h + 6].flatMap((gap) =>
      tag.matches('.review-summary') ? [below + gap, above - gap] : [above - gap, below + gap],
    )
    tag.hidden = true
    for (const offset of offsets) {
      const t = top + offset,
        b = t + h
      const obstacles = occupied.filter(
        (a) => a.t < b + 4 && a.b > t - 4 && a.l < edge + width(card) + w && a.r > edge - w,
      )
      const starts = [edge, edge + width(card) - w, ...obstacles.flatMap((a) => [a.l - w - 6, a.r + 6])]
      const l = starts.find(
        (x) =>
          x + w >= edge + 24 &&
          x <= edge + width(card) - 24 &&
          !obstacles.some((a) => a.l < x + w + 4 && a.r > x - 4),
      )
      if (l === undefined) continue
      tag.style.cssText = locationStyle(l - edge, offset)
      tag.hidden = false
      occupied.push({ l, r: l + w, t, b })
      box.l = Math.min(box.l, l)
      box.r = Math.max(box.r, l + w)
      box.t = Math.min(box.t, t)
      box.b = Math.max(box.b, b)
      break
    }
  }
}

export function drawDiagram(pane, source, changes, { definitions, original, groups, mode, expanded }) {
  pane.dataset.mode = mode
  const status = new Map(changes.map((d) => [d.kind + ':' + d.id, d]))
  const oldBlocks = new Map(original.get(source.id)?.blocks.map((b) => [b.id, b]))
  const context = { definitions, original, oldBlocks, groups, mode, side: pane.dataset.side, status }
  const nodes = pane.querySelector('.review-nodes')
  const flow = {
    ...source,
    blocks: source.blocks.map((b) => ({ ...b, expanded: expanded?.get(b.id) ?? b.expanded })),
  }
  nodes.innerHTML = flow.blocks
    .map((b) => {
      const review = annotations(b, status.get('block:' + b.id), context)
      return blockCard(b, review.item, { ...review, scope: pane.id })
    })
    .join('')
  const blocks = layoutCards(flow, nodes)
  const box = bounds(blocks)
  const centers = new Map()
  const occupied = drawEdges(pane, { ...flow, blocks }, context, centers, box)
  for (const b of blocks) {
    const key = 'block:' + b.id
    centers.set(key, b)
    const rect = bounds([b])
    occupied.push(rect)
    if (status.has(key)) {
      occupied.push({ l: rect.r - 16, r: rect.r + 5, t: rect.t - 16, b: rect.t + 5 })
      box.t = Math.min(box.t, rect.t - 16)
    }
  }
  placeNotes(nodes.querySelectorAll('.review-note-tag'), centers, occupied, box)
  return { box, centers, first: blocks.find((b) => !b.kind) || blocks[0] }
}
