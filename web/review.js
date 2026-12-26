import {
  $,
  bounds,
  esc,
  icon,
  clamp,
  routeArrows,
  drawingPaths,
  arrangeLabels,
  locationStyle,
  W,
  H,
} from './diagram.js'
import { terminals, operationKey } from './model.js'

const kinds = {
  added: ['Added', 'plus', 'green'],
  modified: ['Changed', 'pencil', 'violet'],
  removed: ['Removed', 'minus', 'danger'],
}
const word = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
const titleOf = (block, defs) =>
  block.kind ? terminals[block.kind] : block.ref ? defs.get(block.ref) : block
const tool = (id, symbol, title, label = '') =>
  `<button type="button" id="${id}" aria-label="${title}" title="${title}">${icon(symbol)}${label ? '<span>' + label + '</span>' : ''}</button>`

// Independent camera. Reviewing even a deeply nested flow never writes a saved view.
function camera(inspect) {
  const viewport = $('#review-viewport'),
    world = $('.review-world')
  const indicator = $('#review-percent')
  let x = 0,
    y = 0,
    zoom = 1,
    fitted = true,
    auto = true,
    box,
    attention
  function paint() {
    const dx = viewport.clientWidth / 2 - x * zoom,
      dy = viewport.clientHeight / 2 - y * zoom
    world.style.transform = `translate(${dx}px,${dy}px) scale(${zoom})`
    viewport.style.backgroundPosition = `${dx}px ${dy}px`
    const step = zoom * 24 * (zoom < 0.35 ? 4 : zoom < 0.68 ? 2 : 1)
    viewport.style.backgroundSize = `${step}px ${step}px`
    indicator.textContent = Math.round(100 * zoom) + '%'
  }
  function fit() {
    if (!box || !viewport.clientWidth || !viewport.clientHeight) return
    fitted = true
    x = (box.l + box.r) / 2
    y = (box.t + box.b) / 2
    zoom = clamp(
      Math.min(
        (viewport.clientWidth - 58) / (box.r - box.l),
        (viewport.clientHeight - 125) / (box.b - box.t),
      ),
      0.025,
      1.25,
    )
    // On phones an entire wide diagram can be illegible. Start near the
    // changes and leave an explicit Fit all available for the overview.
    if (auto && zoom < 0.5 && attention.length) {
      const area = bounds(attention)
      const readable = Math.min(
        (viewport.clientWidth - 30) / area.w,
        (viewport.clientHeight - 115) / area.h,
        1,
      )
      const distance = (p) => Math.hypot(p.x - area.x, p.y - area.y)
      const target = readable >= 0.6 ? area : attention.reduce((p, q) => (distance(p) < distance(q) ? p : q))
      zoom = clamp(readable, 0.73, 1)
      x = target.x
      y = target.y
    }
    paint()
  }
  function scale(z, dx = 0, dy = 0) {
    const next = clamp(z, 0.025, 4)
    x += dx * (1 / zoom - 1 / next)
    y += dy * (1 / zoom - 1 / next)
    zoom = next
    fitted = false
    paint()
  }
  function move(dx, dy) {
    x += dx / zoom
    y += dy / zoom
    fitted = false
    paint()
  }
  function focus(point) {
    if (!point) return
    x = point.x
    y = point.y
    zoom = Math.max(zoom, Math.min(1.08, (viewport.clientWidth - 36) / W))
    fitted = false
    paint()
  }
  const resize = new ResizeObserver(() => (fitted ? fit() : paint()))
  resize.observe(viewport)
  $('#review-plus').onclick = () => scale(zoom * 1.22)
  $('#review-minus').onclick = () => scale(zoom / 1.22)
  indicator.onclick = () => scale(1)
  const fitAll = () => {
    auto = false
    fit()
  }
  $('#review-fit').onclick = fitAll
  viewport.onwheel = (e) => {
    e.preventDefault()
    const r = viewport.getBoundingClientRect()
    scale(
      zoom * Math.exp(-clamp(e.deltaY * (e.deltaMode ? 18 : 1), -200, 200) * 0.002),
      e.clientX - r.left - r.width / 2,
      e.clientY - r.top - r.height / 2,
    )
  }
  viewport.onkeydown = (e) => {
    const shifts = { ArrowLeft: [-64, 0], ArrowRight: [64, 0], ArrowUp: [0, -64], ArrowDown: [0, 64] }
    if (shifts[e.key]) move(...shifts[e.key])
    else if (['+', '='].includes(e.key)) scale(zoom * 1.22)
    else if (e.key === '-') scale(zoom / 1.22)
    else if (['0', 'f', 'F'].includes(e.key)) fitAll()
    else return
    e.preventDefault()
  }
  // Track the center of the gesture so pinch and drag work together.
  const pointers = new Map()
  let start,
    dragged = false
  function gesture() {
    const [a, b = a] = pointers.values()
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }
  }
  viewport.onpointerdown = (e) => {
    if (e.button !== 0 && e.button !== 1) return
    if (!pointers.size) {
      start = { x: e.clientX, y: e.clientY }
      dragged = false
    } else dragged = true
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.target.setPointerCapture(e.pointerId)
    viewport.classList.add('panning')
  }
  viewport.onpointermove = (e) => {
    if (!pointers.has(e.pointerId)) return
    const a = gesture()
    if (!dragged && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return
    dragged = true
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const b = gesture()
    if (a.d && b.d) {
      const rect = viewport.getBoundingClientRect()
      scale((zoom * b.d) / a.d, a.x - rect.left - rect.width / 2, a.y - rect.top - rect.height / 2)
    }
    move(a.x - b.x, a.y - b.y)
  }
  viewport.onpointerup =
    viewport.onpointercancel =
    viewport.onlostpointercapture =
      (e) => {
        pointers.delete(e.pointerId)
        if (!pointers.size) viewport.classList.remove('panning')
      }
  viewport.onclick = (e) => {
    if (e.detail && dragged) return
    const target = e.target.closest('[data-key]')
    inspect(target?.dataset.key, !!e.target.closest('[data-enter]'))
  }
  return {
    frame(next, reset, points) {
      if (reset) auto = true
      attention = points
      box = next
      if (reset || fitted) fit()
      else paint()
    },
    focus,
    snapshot: () => ({ x, y, zoom, fitted, auto }),
    restore(saved) {
      ;({ x, y, zoom, fitted, auto } = saved)
      if (fitted) fit()
      else paint()
    },
    dispose: () => resize.disconnect(),
  }
}

// Keep review elements separate from the editor's selection and drag targets.
function drawDiagram(flow, defs, changes, changedFlows) {
  const byId = new Map(flow.blocks.map((b) => [b.id, b]))
  const status = new Map(changes.map((d) => [d.kind + ':' + d.id, d.action]))
  const centers = new Map()
  const svg = $('.review-map'),
    layer = $('.review-labels'),
    nodes = $('.review-nodes')
  const box = bounds(flow.blocks)
  const routes = routeArrows(flow)
  const { paths, segments } = drawingPaths(routes)
  const markers = ['plain', ...Object.keys(kinds)]
    .map(
      (k) =>
        `<marker id="review-tip-${k}" viewBox="0 0 10 10" markerWidth="7" markerHeight="7" refX="9" refY="5" orient="auto">
      <path d="M0 0L10 5L0 10L2 5Z" fill="var(--${kinds[k]?.[2] || 'wire'})"/></marker>`,
    )
    .join('')
  const labels = []
  const wires = routes.map(({ arrow: a, x, y, points }, i) => {
    for (const [px, py] of points) {
      box.l = Math.min(box.l, px)
      box.r = Math.max(box.r, px)
      box.t = Math.min(box.t, py)
      box.b = Math.max(box.b, py)
    }
    const key = 'arrow:' + a.id,
      type = status.get(key) || 'plain'
    const title = [
      kinds[type]?.[0],
      titleOf(byId.get(a.source), defs).name,
      a.label,
      titleOf(byId.get(a.target), defs).name,
    ]
      .filter(Boolean)
      .join(' → ')
    centers.set(key, { x, y })
    if (a.label)
      labels.push(
        `<button type="button" class="review-label ${type}" data-key="${key}" style="${locationStyle(x, y)}" title="${esc(a.label)}">${esc(a.label)}</button>`,
      )
    return `<g class="${type}" role="button" tabindex="0" aria-label="${esc(title)}" data-key="${key}" data-edge="${a.id}">
      <path d="${paths[i]}" class="review-hit"/><path class="review-line" d="${paths[i]}" marker-end="url(#review-tip-${type})"/></g>`
  })
  svg.innerHTML = '<defs>' + markers + '</defs>' + wires.join('')
  svg.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
  }
  layer.innerHTML = labels.join('')
  arrangeLabels(routes, flow.blocks, segments, layer, svg)
  for (const label of layer.children) {
    if (label.hidden) continue
    const x = label.offsetLeft,
      y = label.offsetTop
    centers.set(label.dataset.key, { x, y })
    box.l = Math.min(box.l, x - label.offsetWidth / 2)
    box.r = Math.max(box.r, x + label.offsetWidth / 2)
    box.t = Math.min(box.t, y - label.offsetHeight / 2)
    box.b = Math.max(box.b, y + label.offsetHeight / 2)
  }
  nodes.innerHTML = flow.blocks
    .map((b) => {
      const key = 'block:' + b.id,
        item = titleOf(b, defs)
      const type = status.get(key) || (changedFlows.has(b.ref) ? 'nested' : 'plain')
      centers.set(key, b)
      const mark = kinds[type]
      const detail = mark ? mark[0] + ' · ' : type === 'nested' ? 'Changes inside · ' : ''
      return `<div class="review-card ${type} ${b.kind || ''}" data-key="${key}" style="${locationStyle(b.x, b.y)};width:${b.kind ? 108 : W}px;height:${b.kind ? 52 : H}px">
      <button type="button" title="${esc(detail + item.name)}" aria-label="${esc(detail + item.name)}">${icon(b.kind ? item.icon : operationKey(item.icon), 17)}<span>${esc(item.name)}</span></button>
      ${b.ref ? `<button type="button" data-enter title="Open ${esc(item.name)}" aria-label="Open ${esc(item.name)}">${icon('arrow-up-right')}</button>` : ''}
      ${mark ? `<b>${icon(mark[1], 14)}</b>` : ''}</div>`
    })
    .join('')
  return { box, centers }
}

// Explain edits in terms of the diagram, keeping storage fields out of the reading path.
function describe(change, pair, definitions) {
  const { kind, action, id, before, after } = change
  const index = after ? 1 : 0,
    f = pair[index],
    defs = definitions[index]
  const name = (key) =>
    titleOf(
      f.blocks.find((b) => b.id === key),
      defs,
    ).name
  const fields = Object.keys(after || before)
  const position = fields.every((k) => ['x', 'y', 'pinned'].includes(k))
  let title = f?.name || 'Project settings'
  let summary = kinds[action][0] + ' ' + (kind === 'block' ? 'step' : kind)
  if (kind === 'block') title = name(id)
  if (kind === 'arrow') {
    const a = f.arrows.find((a) => a.id === id)
    title = name(a.source) + ' → ' + name(a.target)
    if (a.label && action !== 'modified') summary += ' · ' + a.label
    if (a.auto) summary = action === 'removed' ? 'Replaced automatic exit' : 'Automatic exit'
  }
  if (action === 'modified') {
    if (position) summary = 'Moved'
    else if (fields.includes('name')) summary = 'Previously ' + before.name
    else if (fields.includes('label'))
      summary = (before.label || 'No label') + ' → ' + (after.label || 'No label')
    else if (fields.includes('description')) summary = 'Description changed'
    else if (fields.includes('source') || fields.includes('target')) summary = 'Rerouted'
    else if (fields.includes('view')) summary = 'View reset'
    else if (fields.includes('trail')) summary = 'Navigation updated'
  }
  const value = (data, i) => {
    const current = pair[i],
      names = definitions[i]
    const step = (key) =>
      titleOf(
        current.blocks.find((b) => b.id === key),
        names,
      ).name
    const parts = []
    if (position) {
      const block = current.blocks.find((b) => b.id === id)
      parts.push(`Position (${Math.round(block.x)}, ${Math.round(block.y)})`)
    }
    if ('name' in data) parts.push(data.name)
    if (data.ref) parts.push('Uses ' + names.get(data.ref).name)
    if ('source' in data || 'target' in data) {
      const arrow = current.arrows.find((a) => a.id === id)
      parts.push(step(arrow.source) + ' → ' + step(arrow.target))
    }
    if ('label' in data) parts.push(data.label ? '“' + data.label + '”' : 'No label')
    if ('description' in data) parts.push(data.description || 'No description')
    if ('icon' in data && action === 'modified') parts.push('Icon · ' + data.icon)
    if ('auto' in data) parts.push(data.auto ? 'Automatic exit' : 'Explicit exit')
    if ('pinned' in data) parts.push(data.pinned ? 'Pinned' : 'Follows steps')
    if ('view' in data)
      parts.push(data.view ? 'Saved zoom ' + Math.round(data.view.zoom * 100) + '%' : 'Automatic zoom')
    if (data.trail) parts.push(data.trail.map((s) => names.get(s.flow)?.name).join(' / '))
    return parts.map((t) => `<div>${esc(t)}</div>`).join('')
  }
  return {
    title,
    summary,
    detail: () =>
      [before, after]
        .map((data, i) =>
          data ? `<section><strong>${i ? 'After' : 'Before'}</strong>${value(data, i)}</section>` : '',
        )
        .join(''),
  }
}

// A display-only graph. Keep the proposed layout and route deleted branches
// alongside it. A replacement may occupy the old step's exact location.
function changeGraph([before, after], edits) {
  if (!before || !after) return after || before
  const blocks = [...after.blocks]
  const arrows = [...after.arrows]
  for (const { kind, action, before: old } of edits) {
    if (action !== 'removed') continue
    if (kind === 'arrow') arrows.push(old)
    if (kind !== 'block') continue
    const removed = { ...old }
    const occupied = blocks.filter((b) => Math.abs(b.x - old.x) < W + 18)
    let row = 0
    while (occupied.some((b) => Math.abs(b.y - removed.y) < H + 24)) {
      row = row > 0 ? -row : 1 - row
      removed.y = old.y + row * (H + 84)
    }
    blocks.push(removed)
  }
  return { ...after, blocks, arrows }
}

function comparison(panel, project, proposed, flow, changes, issues) {
  const dialog = panel.closest('dialog')
  const defs = [project, proposed].map((p) => new Map(p.flows.map((f) => [f.id, f])))
  const versions = { before: defs[0], changes: new Map([...defs[0], ...defs[1]]), after: defs[1] }
  const groups = new Map()
  for (const change of changes) {
    if (!groups.has(change.flow)) groups.set(change.flow, [])
    groups.get(change.flow).push(change)
  }
  const keys = [...groups.keys()].sort((a, b) => Number(a === null) - Number(b === null))
  const all = [...keys, ...new Set([...defs[0].keys(), ...defs[1].keys()].filter((k) => !groups.has(k)))]
  const changedFlows = new Set(keys)
  const flowNumbers = new Map(all.map((id, n) => [id, n]))
  const select = $('#review-flow'),
    drawer = $('#review-drawer'),
    toggle = $('#show-changes')
  const tabs = [...panel.querySelectorAll('#compare button')]
  const viewport = $('#review-viewport')
  const expand = $('#full-preview'),
    heading = dialog.querySelector('.heading')
  const actions = $('#review-actions')
  const stack = []
  let fid = keys.includes(flow.id) ? flow.id : keys[0],
    version = 'changes',
    selected,
    full = false
  let centers = new Map(),
    pair,
    list,
    displayed
  const cam = camera(inspect)
  const label = (id) =>
    id === null ? 'Project settings' : (versions[version].get(id) || versions.changes.get(id)).name
  const option = (id) => `<option value="${flowNumbers.get(id)}">${esc(label(id))}</option>`
  function updatePicker() {
    select.innerHTML =
      '<optgroup label="With changes">' +
      keys.map(option).join('') +
      '</optgroup>' +
      (all.length > keys.length
        ? `<optgroup label="Other flows">${all.slice(keys.length).map(option).join('')}</optgroup>`
        : '')
    select.value = String(flowNumbers.get(fid))
  }
  const controls = $('#review-tools')
  function fullscreen(next) {
    full = next
    panel.classList.toggle('full-preview', full)
    heading.hidden = actions.hidden = full
    if (full) controls.append(expand)
    else heading.insertBefore(expand, heading.querySelector('[data-action="close"]'))
    expand.innerHTML =
      icon(full ? 'panel-top-open' : 'maximize-2') +
      '<span>' +
      (full ? 'Exit preview' : 'Full preview') +
      '</span>'
    expand.title = full ? 'Exit full preview (Esc)' : 'Enter full preview'
    expand.setAttribute('aria-label', expand.title)
    expand.setAttribute('aria-pressed', String(full))
    if (full) viewport.focus({ preventScroll: true })
  }
  fullscreen(false)
  expand.onclick = () => {
    fullscreen(!full)
    if (!full) expand.focus()
  }
  function cancelPreview(e) {
    if (!full) return
    e.preventDefault()
    fullscreen(false)
    expand.focus()
  }
  dialog.addEventListener('cancel', cancelPreview)
  function dispose() {
    cam.dispose()
    expand.remove()
    dialog.removeEventListener('cancel', cancelPreview)
    dialog.removeEventListener('close', dispose)
    heading.hidden = false
  }
  dialog.addEventListener('close', dispose)
  function showDrawer(open) {
    drawer.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (!open) {
      selected = null
      collapse()
      mark()
    }
  }
  function collapse() {
    const opened = $('#review-list button[aria-expanded=true]')
    if (opened) {
      opened.setAttribute('aria-expanded', 'false')
      opened.nextElementSibling.hidden = true
    }
  }
  function mark() {
    for (const el of viewport.querySelectorAll('[data-key]'))
      el.classList.toggle('focused', el.dataset.key === selected)
  }
  function renderVersion(reset) {
    const highlight = version === 'changes'
    const definitions = versions[version]
    displayed = highlight ? changeGraph(pair, list) : definitions.get(fid)
    panel.dataset.version = version
    for (const button of tabs) {
      const target = button.dataset.version
      button.disabled = !versions[target].has(fid)
      button.setAttribute('aria-pressed', String(target === version))
    }
    $('#review-legend').hidden = !highlight || !list.length || fid === null
    if (issues.length) $('#review-warnings').hidden = !highlight
    if (displayed?.blocks.length) {
      const scene = drawDiagram(
        displayed,
        definitions,
        highlight ? list : [],
        highlight ? changedFlows : new Set(),
      )
      centers = scene.centers
      const points = list.map((d) => centers.get(d.kind + ':' + d.id)).filter(Boolean)
      cam.frame(
        scene.box,
        reset,
        points.length ? points : [displayed.blocks.find((b) => !b.kind) || displayed.blocks[0]],
      )
    } else {
      $('.review-map').replaceChildren()
      $('.review-labels').replaceChildren()
      $('.review-nodes').replaceChildren()
      centers = new Map()
    }
    $('#empty-comparison').hidden = !!displayed?.blocks.length || fid === null
    mark()
  }
  function navigate(next, remember = false) {
    if (remember) stack.push({ fid, version, view: cam.snapshot() })
    fid = next
    $('#review-back').hidden = !stack.length
    pair = defs.map((m) => m.get(fid))
    if (!versions[version].has(fid)) version = 'changes'
    updatePicker()
    selected = null
    list = groups.get(fid) || []
    const special =
      version === 'changes' &&
      (fid === null || (list.length && list.every((d) => d.kind === 'flow' && d.action === 'modified')))
    $('#review-stage').hidden = fid === null
    $('#compare').hidden = fid === null
    toggle.hidden = fid === null
    toggle.innerHTML = icon('list-tree') + 'Details <b>' + list.length + '</b>'
    const uses = proposed.flows.flatMap((f) => f.blocks.filter((b) => b.ref === fid).map(() => f.name))
    const shared = $('#review-uses')
    shared.hidden = uses.length < 2
    shared.textContent = `Shared by ${uses.length} placements in ${[...new Set(uses)].join(', ')}`
    $('#review-legend').innerHTML = Object.entries(kinds)
      .map(([action, [title, symbol]]) => {
        const count = list.filter((d) => d.action === action).length
        return count
          ? `<button type="button" class="${action}" data-jump="${action}" title="Show ${title.toLowerCase()} items">${icon(symbol, 14)}${count} ${title.toLowerCase()}</button>`
          : ''
      })
      .join('')
    showDrawer(!!special)
    $('#drawer-close').hidden = fid === null
    $('#review-info').hidden = true
    $('#review-issues').hidden = true
    $('#review-list').hidden = false
    $('#review-list').innerHTML = list.length
      ? list
          .map((d, i) => {
            const { title, summary } = describe(d, pair, defs)
            return `<li class="${d.action}"><button type="button" data-item="${i}" aria-expanded="false">${icon(kinds[d.action][1], 16)}<span>${esc(title)}<small>${esc(summary)}</small></span>${icon('chevron-down', 14)}</button><div class="review-detail" hidden></div></li>`
          })
          .join('')
      : '<li><p>No direct changes in this flow.</p></li>'
    renderVersion(true)
    drawer.scrollTop = 0
    if (special) choose(0)
  }
  function choose(i) {
    const d = list[i]
    const row = $('#review-list').children[i]
    showDrawer(true)
    $('#review-issues').hidden = $('#review-info').hidden = true
    $('#review-list').hidden = false
    collapse()
    row.firstElementChild.setAttribute('aria-expanded', 'true')
    row.lastElementChild.hidden = false
    row.lastElementChild.innerHTML = describe(d, pair, defs).detail()
    drawer.scrollTop = row.offsetTop - drawer.querySelector('.drawer-title').offsetHeight
    selected = d.kind + ':' + d.id
    mark()
    cam.focus(centers.get(selected))
  }
  function inspect(key, enter) {
    if (!key) {
      showDrawer(false)
      return
    }
    const [kind, id] = key.split(':')
    const f = displayed
    const item = f[kind === 'block' ? 'blocks' : 'arrows'].find((v) => v.id === id)
    if (enter && item.ref) return navigate(item.ref, true)
    const index = list.findIndex((d) => d.kind === kind && d.id === id)
    if (version === 'changes' && index >= 0) return choose(index)
    const info = $('#review-info')
    const data = kind === 'block' ? titleOf(item, versions[version]) : item
    const name = (k) =>
      titleOf(
        f.blocks.find((b) => b.id === k),
        versions[version],
      ).name
    info.innerHTML =
      `<strong>${esc(data.name || data.label || name(item.source) + ' → ' + name(item.target))}</strong>
      <p>${esc(data.description || 'No description')}</p>` +
      (item.ref
        ? '<button type="button" class="border">Open flow ' + icon('arrow-up-right') + '</button>'
        : '')
    if (item.ref) info.querySelector('button').onclick = () => navigate(item.ref, true)
    collapse()
    selected = key
    showDrawer(true)
    mark()
    cam.focus(centers.get(key))
    $('#review-list').hidden = $('#review-issues').hidden = true
    info.hidden = false
  }
  for (const button of tabs) {
    button.onclick = () => {
      if (version === button.dataset.version) return
      version = button.dataset.version
      showDrawer(false)
      updatePicker()
      renderVersion(false)
    }
  }
  select.onchange = () => {
    stack.length = 0
    navigate(all[Number(select.value)])
  }
  $('#review-back').onclick = () => {
    const last = stack.pop()
    version = last.version
    navigate(last.fid)
    cam.restore(last.view)
  }
  toggle.onclick = () => {
    const open = drawer.hidden || $('#review-list').hidden
    showDrawer(open)
    if (open) {
      $('#review-info').hidden = $('#review-issues').hidden = true
      $('#review-list').hidden = false
    }
  }
  $('#drawer-close').onclick = () => showDrawer(false)
  $('#review-legend').onclick = (e) => {
    const action = e.target.closest('[data-jump]')?.dataset.jump
    if (!action) return
    const current = list.findIndex((d) => d.kind + ':' + d.id === selected)
    const next = list.findIndex((d, i) => i > current && d.action === action)
    choose(next === -1 ? list.findIndex((d) => d.action === action) : next)
  }
  $('#review-list').onclick = (e) => {
    const item = e.target.closest('[data-item]')
    if (!item) return
    if (item.getAttribute('aria-expanded') === 'true') {
      item.setAttribute('aria-expanded', 'false')
      item.nextElementSibling.hidden = true
      selected = null
      collapse()
      mark()
    } else choose(Number(item.dataset.item))
  }
  if (issues.length) {
    $('#review-warnings').onclick = () => {
      if (!$('#review-issues').hidden && !drawer.hidden) {
        if (fid === null) navigate(fid)
        else showDrawer(false)
        return
      }
      showDrawer(true)
      $('#review-list').hidden = $('#review-info').hidden = true
      $('#review-issues').hidden = false
    }
  }
  navigate(fid)
  return dispose
}
const cancel = '<button type="button" data-action="close">Cancel</button>'
const errorBox = '<p class="batch-error" role="alert" hidden></p>'

// Each project/flow pair owns one newest-first list. Store snapshots as blobs
// so rendering the filenames doesn't require reading three files into memory.
function recentFiles(scope, update) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('flow-designer-reviews', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('files')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('files', update ? 'readwrite' : 'readonly')
      db.close()
      const store = tx.objectStore('files')
      const read = store.get(scope)
      let files
      read.onsuccess = () => {
        files = read.result || []
        if (update) {
          files = update(files)
          if (files.length) store.put(files, scope)
          else store.delete(scope)
        }
      }
      tx.oncomplete = () => resolve(files)
      tx.onabort = () => reject(tx.error)
    }
  })
}

export function openReview({ mode, modal, project, flow, prepare, request, apply }) {
  const heading = mode === 'text' ? 'Text outline' : mode === 'layout' ? 'Auto layout' : 'Review changes'
  modal(heading, '<section id="review"><p>Loading project…</p></section>')
  const panel = $('#review')
  const dialog = panel.closest('dialog')
  let key
  function fail(error) {
    if (!panel.isConnected) return
    if (!panel.querySelector('.batch-error')) panel.innerHTML = errorBox
    const alert = panel.querySelector('.batch-error')
    alert.hidden = false
    alert.textContent = error.message
    alert.scrollIntoView({ block: 'nearest' })
  }
  const run = (fn) => async (e) => {
    const button = e?.currentTarget
    if (button) button.disabled = true
    try {
      await fn()
    } catch (error) {
      fail(error)
    } finally {
      if (button) button.disabled = false
    }
  }
  function textView() {
    panel.innerHTML = `<div class="review-controls">
        <select aria-label="Outline scope"><option value="current">Current flow</option><option value="all">Entire project</option></select>
        <label><input type="checkbox"> Descriptions</label></div>
      <textarea aria-label="Flow outline" readonly rows="15" wrap="off"></textarea>${errorBox}
      <footer><button type="button" data-action="close">Close</button>
        <button type="button" class="primary">${icon('copy')} Copy text</button></footer>`
    const input = panel.querySelector('textarea')
    const copy = panel.querySelector('.primary')
    let sequence = 0
    const load = run(async () => {
      const n = ++sequence
      copy.disabled = true
      const all = panel.querySelector('select').value === 'all'
      const data = await request('text', {
        ...key,
        flow: all ? null : flow.id,
        details: panel.querySelector('input').checked,
      })
      if (n !== sequence) return
      input.value = data.text
      copy.disabled = false
      copy.innerHTML = icon('copy') + ' Copy text'
    })
    copy.onclick = run(async () => {
      input.select()
      await navigator.clipboard.writeText(input.value)
      copy.innerHTML = icon('check') + ' Copied'
    })
    panel.onchange = () => load()
    load()
  }
  function editor(raw = '', source = '') {
    panel.innerHTML = `<div id="proposal-picker">
      <p>Compare a proposal with <strong>${esc(project.name)}</strong>.</p>
      <input type="file" accept=".json,application/json" hidden>
      <div id="proposal-options">
        <button type="button" id="choose-edits" aria-label="Choose proposal file" aria-describedby="drop-hint">
          <svg class="proposal-art" viewBox="0 0 80 60" aria-hidden="true">
            <g stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
              <rect x="15" y="12" width="34" height="42" rx="5" transform="rotate(-14 32 33)" fill="var(--tint)" opacity=".52"/>
              <rect x="31" y="12" width="34" height="42" rx="5" transform="rotate(14 48 33)" fill="var(--tint)" opacity=".52"/>
              <path d="M27 4h19l12 12v31a5 5 0 0 1-5 5H27a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Z" fill="var(--raised)"/>
              <path d="M46 4v8a4 4 0 0 0 4 4h8Z" fill="var(--tint)"/>
              <g stroke-width="2" fill="none" stroke-linecap="round">
                <path d="M36 23c-6 0 0 8-6 8 6 0 0 8 6 8m8-16c6 0 0 8 6 8-6 0 0 8-6 8"/>
              </g>
            </g>
          </svg>
          <span>Choose proposal file</span>
          <small id="drop-hint">or drop a JSON file here</small>
        </button>
        <button type="button" id="paste-edits">${icon('code-xml')} Paste JSON</button>
        <section id="recent-proposals" aria-labelledby="recent-title" hidden>
          <div><strong id="recent-title">Recent files</strong>
            <button type="button" id="clear-recent" title="Forget saved copies for this flow">Clear list</button>
          </div>
          <div id="recent-list"></div>
        </section>
      </div>
      <div id="proposal-selection" hidden>
        ${icon('file-text', 22)}
        <div role="status"><strong id="proposal-source"></strong><small id="proposal-size"></small></div>
        ${tool('clear-edits', 'x', 'Remove proposal from preview')}
      </div>
      <label id="proposal-code" hidden>Proposal JSON<textarea rows="8" placeholder="Paste your JSON array here" spellcheck="false"></textarea></label>
      ${errorBox}
      <footer class="proposal-actions" hidden>
        <button type="button" id="proposal-switch"></button>
        ${cancel}<button type="button" class="primary">Preview changes ${icon('arrow-right', 15)}</button>
      </footer></div>`
    const picker = $('#proposal-picker')
    const input = picker.querySelector('textarea')
    const file = picker.querySelector('input')
    const choose = $('#choose-edits')
    const recent = $('#recent-proposals')
    const list = $('#recent-list')
    const scope = [key.id, flow.id]
    const submit = picker.querySelector('.primary')
    const toggle = $('#proposal-switch')
    const options = $('#proposal-options')
    const selection = $('#proposal-selection')
    const code = $('#proposal-code')
    const error = picker.querySelector('.batch-error')
    function renderRecent(files) {
      recent.hidden = !files.length
      list.replaceChildren()
      for (const entry of files) {
        const row = document.createElement('button')
        row.type = 'button'
        row.title = `Reopen the saved copy of ${entry.name}`
        row.innerHTML = `${icon('file-text')}<span>${esc(entry.name)}</span>
          <small>${word(entry.count, 'operation')}</small>${icon('chevron-right', 15)}`
        row.onclick = () => load(entry.file, true)
        list.append(row)
      }
    }
    recentFiles(scope).then(renderRecent).catch(() => {
      // Choosing a local file still works when browser storage is unavailable.
      recent.hidden = true
    })
    $('#clear-recent').onclick = run(async () => {
      renderRecent(await recentFiles(scope, () => []))
      choose.focus()
    })
    let savedCopy = false
    function operations() {
      let batch
      try {
        batch = JSON.parse(input.value)
      } catch {
        throw Error('Invalid JSON. Check the proposal or choose another file.')
      }
      if (!Array.isArray(batch)) throw Error('A proposal must contain a JSON array of edits.')
      return batch
    }
    function show(editing) {
      const choosing = !editing && !source
      options.hidden = !choosing
      selection.hidden = !source
      code.hidden = !editing
      picker.querySelector('footer').hidden = choosing
      picker.querySelector('[data-action="close"]').hidden = !source
      toggle.innerHTML = editing ? icon('arrow-left') + ' Back' : icon('code-xml') + ' Edit JSON'
      submit.disabled = !input.value.trim()
      error.hidden = true
      $('#proposal-source').textContent = source
      if (source) {
        try {
          $('#proposal-size').textContent = word(operations().length, 'operation') +
            (savedCopy ? ' · Saved copy' : '')
        } catch (error) {
          $('#proposal-size').textContent = 'Invalid proposal'
          submit.disabled = true
          fail(error)
        }
      }
      dialog.scrollTop = 0
      if (editing) input.focus()
      else if (choosing) choose.focus()
      else if (submit.disabled) toggle.focus()
      else submit.focus()
    }
    function setProposal(text, name, editing = false) {
      input.value = text
      input.setSelectionRange(0, 0)
      input.scrollTop = 0
      source = name
      show(editing)
    }
    setProposal(raw, source, !!raw)
    $('#clear-edits').onclick = () => setProposal('', '')
    $('#paste-edits').onclick = () => show(true)
    toggle.onclick = () => show(code.hidden)
    input.oninput = () => {
      error.hidden = true
      submit.disabled = !input.value.trim()
      if (source) $('#proposal-size').textContent = 'Edited'
    }
    choose.onclick = () => file.click()
    async function load(selected, fromHistory = false) {
      options.inert = true
      try {
        const text = await selected.text()
        if (!picker.isConnected || !dialog.open) return
        if (!text.trim()) throw Error('This file is empty. Choose a proposal with edits.')
        savedCopy = fromHistory
        setProposal(text, selected.name)
        if (submit.disabled) return
        const batch = operations()
        if (!batch.length || !batch.every(edit => typeof edit?.op === 'string')) return
        const entry = {
          name: selected.name,
          count: batch.length,
          file: fromHistory ? selected : new File([text], selected.name, { type: 'application/json' }),
        }
        const remember = files => [entry, ...files.filter(f => f.name !== entry.name)].slice(0, 3)
        recentFiles(scope, remember).then(renderRecent).catch(() => {
          if (picker.isConnected && source === entry.name)
            fail(Error('This file is ready to preview, but the browser could not save a recent copy.'))
        })
      } catch (error) {
        fail(error)
      } finally {
        options.inert = false
        if (picker.isConnected && dialog.open && !options.hidden) choose.focus()
      }
    }
    function readFiles(files) {
      const [file] = files
      if (files.length !== 1 || !(/\.json$/i.test(file.name) || file.type === 'application/json'))
        return fail(Error('Choose one JSON file.'))
      load(file)
    }
    file.onchange = () => {
      if (file.files.length) readFiles([...file.files])
      file.value = ''
    }
    choose.ondragover = (event) => {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      choose.classList.add('drag-over')
    }
    choose.ondragleave = () => choose.classList.remove('drag-over')
    choose.ondrop = (event) => {
      event.preventDefault()
      choose.classList.remove('drag-over')
      readFiles([...event.dataTransfer.files])
    }
    submit.onclick = run(() => preview(operations(), source))
  }
  async function preview(operations, source = '') {
    const result = await request('preview', { ...key, operations })
    if (!panel.isConnected || !dialog.open) return
    const { changes, issues, project: proposed } = result
    const changedFlows = new Set(changes.map((c) => c.flow).filter(Boolean))
    const submit =
      mode === 'layout' ? 'Apply layout' : changedFlows.size > 1 ? 'Apply all changes' : 'Apply changes'
    panel.innerHTML =
      (changes.length
        ? `
      <div id="review-tools">
        <div class="review-picker">
          ${tool('review-back', 'arrow-left', 'Back to parent')}
          ${icon('workflow', 17)}
          <select id="review-flow" aria-label="Choose flow"></select>${icon('chevron-down', 15)}
        </div>
        <div id="compare" role="group" aria-label="Compare versions">
          <button type="button" data-version="before">Before</button>
          <button type="button" data-version="changes">Changes</button>
          <button type="button" data-version="after">After</button>
        </div>
        <button id="show-changes" type="button" aria-controls="review-drawer"></button>
      </div>
      <div id="review-body">
        <div id="review-stage">
          <div id="review-viewport" tabindex="0" aria-label="Diagram preview. Drag to pan, scroll to zoom, F to fit.">
            <div class="review-world">
              <svg class="review-map" width="1" height="1" aria-label="Flow connections"></svg>
              <div class="review-labels"></div><div class="review-nodes"></div>
            </div>
            <p id="empty-comparison" hidden>Empty flow</p>
          </div>
          <div id="review-zoom">
            ${tool('review-minus', 'minus', 'Zoom out')}
            <button type="button" title="Reset zoom" id="review-percent">100%</button>
            ${tool('review-plus', 'plus', 'Zoom in')}<i></i>${tool('review-fit', 'scan', 'Fit all')}
          </div>
          <div id="review-legend"></div>
        </div>
        <section id="review-drawer" hidden>
          <div class="drawer-title"><strong>Details</strong>${tool('drawer-close', 'x', 'Close details')}</div>
          <div id="review-info" hidden></div>
          <div id="review-issues" hidden><strong>Design warnings</strong>${issues.map((s) => `<p>${esc(s)}</p>`).join('')}</div>
          <ol id="review-list" class="change-list"></ol>
        </section>
      </div>`
        : '<p>No changes to apply.</p>') +
      errorBox +
      `
      <footer id="review-actions">
        ${mode === 'layout' ? '' : tool('edit-batch', 'code-xml', 'Edit JSON')}
        ${issues.length && changes.length ? `<button type="button" id="review-warnings">${icon('triangle-alert')}${word(issues.length, 'warning')}</button>` : ''}
        <div class="review-note">${changedFlows.size > 1 ? '<span>' + word(changedFlows.size, 'flow') + ' affected</span>' : mode === 'layout' ? '<span>Entry and End will follow the steps automatically.</span>' : ''}<span id="review-uses" hidden></span></div>
        ${cancel}<button type="button" class="primary" ${changes.length ? '' : 'disabled'}>${submit}</button></footer>`
    let dispose = () => {}
    if (changes.length) {
      const heading = dialog.querySelector('.heading')
      heading.insertAdjacentHTML(
        'beforeend',
        tool('full-preview', 'maximize-2', 'Enter full preview', 'Full preview'),
      )
      dispose = comparison(panel, project, proposed, flow, changes, issues)
    }
    if ($('#edit-batch'))
      $('#edit-batch').onclick = () => {
        dispose()
        editor(JSON.stringify(operations, null, 2), source)
      }
    dialog.scrollTop = 0
    panel.querySelector('.primary').onclick = run(async () => {
      dialog.inert = true
      const hold = (event) => event.preventDefault()
      dialog.addEventListener('cancel', hold)
      try {
        await apply(key, operations, proposed)
        dialog.close()
      } finally {
        dialog.inert = false
        dialog.removeEventListener('cancel', hold)
      }
    })
  }
  run(async () => {
    key = await prepare()
    if (!panel.isConnected || !dialog.open) return
    if (mode === 'text') return textView()
    if (mode === 'layout') return preview([{ op: 'layout', flow: flow.id }])
    editor()
  })()
}
