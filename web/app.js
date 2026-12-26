import { setupPanels } from './editor/panels.js'
import { setupEditing } from './editor/editing.js'
import { openReview } from './review/review.js'
import {
  operationGroups,
  COLUMN_GAP,
  ROW_PITCH,
  operationKey,
  operations,
  makeFlow,
  terminals,
  firstArrow,
  syncTerminals,
  positionTerminals,
  connectBlocks,
  uses,
  addBlock,
  removeBlocks,
  convert,
  extractionEntry,
  extract,
  independent,
  analyze,
} from './graph/model.js'
import {
  $,
  esc,
  icon,
  glyph,
  clamp,
  W,
  width,
  height,
  locationStyle,
  layoutCards,
  fit,
  cards,
  wires,
  minimap,
  paintGrid,
  bounds,
} from './graph/diagram.js'

const canvas = $('#canvas'),
  dialog = $('dialog'),
  menu = $('#menu')
for (const el of document.querySelectorAll('[data-icon]'))
  el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon))
const button = (action, symbol, label = '', title = label, arg = '') =>
  `<button type="button" data-action="${action}" data-arg="${esc(arg)}" title="${esc(title)}" class="${label ? '' : 'icon'}">${icon(symbol)}${esc(label)}</button>`
let workspace, project, flow, flows, view, report, scene, frame
let mode = 'select',
  source = null,
  edge = null,
  drag = null,
  space = false
let selected = new Set(),
  collapsed = new Set(),
  undo = [],
  redo = []
let dirty = false,
  timer,
  saving,
  busy = false,
  toastTimer
const blockById = (key) => connections(flow).get(key)?.b
const current = () => blockById(selected.values().next().value)
const definition = (block) => (block.kind ? terminals[block.kind] : block.ref ? flows.get(block.ref) : block)
const focusedArrow = () => flow.arrows.find((a) => a.id === edge)
const historyLimit = 60

function toast(message) {
  clearTimeout(toastTimer)
  $('#toast').textContent = message
  $('#toast').hidden = false
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 4200)
}

async function request(route, data) {
  const file = data instanceof File
  const response = await fetch(
    '/api/' + route,
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': file ? 'application/zip' : 'application/json' },
          body: file ? data : JSON.stringify(data),
        },
  )
  if (!response.ok) throw Object.assign(Error((await response.json()).error), { status: response.status })
  return ['export', 'recovery'].includes(route) ? response.blob() : response.json()
}

const themeButton = $('[data-action=theme]')
function applyTheme(theme) {
  const dark = theme === 'dark'
  document.documentElement.dataset.theme = theme
  themeButton.setAttribute('aria-pressed', String(dark))
  themeButton.title = dark ? 'Switch to light mode' : 'Switch to dark mode'
  themeButton.innerHTML = icon(dark ? 'sun' : 'moon', 18)
}
applyTheme(document.documentElement.dataset.theme)

async function toggleTheme() {
  const previous = document.documentElement.dataset.theme
  const theme = previous === 'dark' ? 'light' : 'dark'
  applyTheme(theme)
  themeButton.disabled = true
  try {
    await request('theme', { theme })
  } catch (error) {
    applyTheme(previous)
    toast('Could not save the theme. ' + error.message)
  } finally {
    themeButton.disabled = false
  }
}

let panelSave = Promise.resolve()
function savePanel(name, pixels) {
  panelSave = panelSave
    .then(() => request('panel', { name, pixels }))
    .catch(() => toast('Could not save panel size. Drag the divider to retry.'))
}

const key = () => ({ id: workspace.id, revision: workspace.revision })
function changed(delay = 0) {
  dirty = true
  clearTimeout(timer)
  timer = setTimeout(() => flush().catch(() => {}), delay)
}

async function flush() {
  clearTimeout(timer)
  if (saving) await saving
  if (!dirty) return
  saving = (async () => {
    while (dirty) {
      dirty = false
      try {
        const result = await request('save', { ...key(), project })
        workspace.revision = result.revision
      } catch (error) {
        dirty = true
        $('#workspace-error').innerHTML =
          (error.status === 409
            ? '<span>Newer version saved in another tab.</span><button data-action="reload">Reload saved version</button>'
            : '<button data-action="retry">Save failed · Retry</button>') +
          '<button data-action="recover">Download draft</button>'
        toast(error.message)
        throw error
      }
    }
    if ($('#workspace-error').firstChild) $('#workspace-error').replaceChildren()
  })().finally(() => (saving = null))
  return saving
}

export function hasUnsavedChanges() {
  return dirty || Boolean(saving) || editing.pending()
}
window.addEventListener('beforeunload', (e) => {
  if (hasUnsavedChanges()) {
    e.preventDefault()
    e.returnValue = true
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flush().catch(() => {})
})

function download(blob, suffix = '') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = project.name.replace(/[<>:"/\\|?*]/g, '_') + suffix + '.flow'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

async function transfer(action, value) {
  if (busy) return
  editing.finish()
  busy = true
  $('main').inert = true
  try {
    await flush()
    const result = await request(action, action === 'workspace' ? undefined : (value ?? key()))
    if (action === 'export') {
      download(result)
      return
    }
    if (!workspace) {
      frame = setupPanels(result.panels, savePanel)
      // Read the frame only after the panel layout has handled a window resize.
      const observer = new ResizeObserver(resizeView)
      observer.observe($('main'))
      observer.observe(canvas)
      applyTheme(result.theme)
    }
    workspace = result
    previousView = null
    project = result.project
    let upgraded = false
    for (const f of project.flows) {
      if (f.blocks.some((b) => b.kind === 'entry')) continue
      const wasVisible = f.view && f.blocks.length && inFrame(f)
      syncTerminals(f)
      // Accommodate new endpoints only when the whole diagram was in view.
      if (wasVisible && !inFrame(f)) f.view = null
      upgraded = true
    }
    if (upgraded) changed()
    selected.clear()
    collapsed.clear()
    undo = []
    redo = []
    edge = null
    $('#search').value = ''
    render()
    if (action === 'import') toast('Imported as a new project')
  } catch (error) {
    toast(error.message)
    if (!workspace)
      $('#workspace-error').innerHTML = '<button data-action="reload">Unable to open · Reload</button>'
  } finally {
    busy = false
    $('main').inert = !workspace
  }
}
$('#file').onchange = (e) => {
  const file = e.target.files[0]
  if (file) transfer('import', file)
  e.target.value = ''
}

function snapshot(text = false) {
  undo.push({ project: structuredClone(project), text })
  if (undo.length > historyLimit) undo.shift()
  redo = []
}
function commit(edit, text = false) {
  snapshot(text)
  edit()
  if (text) {
    // No topology changed. Keep pinned and unpinned endpoints where they are.
    changed()
    refreshText()
    return
  }
  for (const f of project.flows) {
    if (f === flow || !flows.has(f.id)) syncTerminals(f)
  }
  // An edit reached through a cycle can invalidate an earlier breadcrumb.
  const parents = new Map(project.flows.map((f) => [f.id, f]))
  project.trail.forEach((step, i) => {
    if (!step.via) return
    const parent = parents.get(project.trail[i - 1]?.flow)
    if (!parent?.blocks.some((b) => b.id === step.via && b.ref === step.flow)) step.via = null
  })
  changed()
  render()
}
function history(from, to) {
  if (!from.length) return
  const entry = from.pop()
  const prior = new Map(project.flows.map((f) => [f.id, f]))
  to.push({ project, text: entry.text })
  if (entry.text) {
    // Text cannot remove any placement. Undo it in the reader's current view,
    // even when another use of the same flow has since been opened.
    entry.project.trail = structuredClone(project.trail)
    for (const f of entry.project.flows) f.view = prior.get(f.id).view
  }
  project = entry.project
  // Reading choices are independent of undoing an edit.
  for (const f of project.flows) {
    const previous = new Map(prior.get(f.id)?.blocks.map((b) => [b.id, b.expanded]))
    for (const b of f.blocks) {
      if (!previous.has(b.id)) continue
      if (previous.get(b.id)) b.expanded = true
      else delete b.expanded
    }
  }
  if (!entry.text) clearSelection()
  changed()
  render(entry.text)
}

// Index connections per placement, not per shared definition.
const indexes = new Map()
function connections(f) {
  if (!indexes.has(f)) {
    const map = new Map(f.blocks.map((b) => [b.id, { b, incoming: [], outgoing: [] }]))
    for (const a of f.arrows) {
      map.get(a.source).outgoing.push(a)
      map.get(a.target).incoming.push(a)
    }
    indexes.set(f, map)
  }
  return indexes.get(f)
}
const stepCount = (f) => f.blocks.filter((b) => !b.kind).length
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
const usesText = (f) => plural(report.counts.get(f.id) || 0, 'use')
function context(f, b) {
  const map = connections(f)
  const { incoming, outgoing } = map.get(b.id)
  const peer = (id) => definition(map.get(id).b).name
  const from =
    incoming.length === 1
      ? peer(incoming[0].source)
      : incoming.length
        ? plural(incoming.length, 'input')
        : 'Unconnected'
  const branch = (incoming.length === 1 && incoming[0].label) || from
  const next = outgoing.length === 1 ? peer(outgoing[0].target) : plural(outgoing.length, 'exit')
  return { from, branch, next, summary: branch + ' → ' + next }
}
function caller() {
  const { via } = project.trail.at(-1)
  const parent = flows.get(project.trail.at(-2)?.flow)
  const b = parent?.blocks.find((b) => b.id === via)
  return b && { parent, b, ...context(parent, b) }
}
function scope(f) {
  const n = report.counts.get(f.id)
  return n
    ? '<div class="scope">' +
        icon('layers') +
        '<span>Editing <b>' +
        esc(f.name) +
        '</b> affects ' +
        (n === 2 ? 'both uses' : plural(n, 'use')) +
        '.</span>' +
        button('uses', 'link-2', usesText(f), 'View uses', f.id) +
        '</div>'
    : ''
}
function tree() {
  const query = $('#search').value.trim().toLowerCase()
  const match = (s) => s?.toLowerCase().includes(query)
  const group = (f) => {
    const active = flow === f
    if (!active && !query && !collapsed.has(f.id) && f !== flows.get(project.main)) return row(f, false)
    const counts = new Map()
    for (const b of f.blocks) {
      const name = definition(b).name
      counts.set(name, (counts.get(name) || 0) + 1)
    }
    const items = []
    const tuples = new Map()
    for (const b of f.blocks) {
      const d = definition(b)
      const duplicate = counts.get(d.name) > 1
      const detail = duplicate ? context(f, b).summary : ''
      let snippet = detail
      const title = match(d.name)
      if (query && !title && !match(detail)) {
        if (!match(d.description)) continue
        snippet = excerpt(d.description, query)
      }
      const key = d.name + ' ' + detail
      if (duplicate) tuples.set(key, (tuples.get(key) || 0) + 1)
      items.push({ b, d, title, snippet, key })
    }
    const arrows = query ? f.arrows.filter((a) => match(a.label) || match(a.description)) : []
    if (query && !items.length && !arrows.length && !match(f.name) && !match(f.description)) return ''
    const expanded = query ? !!(items.length + arrows.length) : active !== collapsed.has(f.id)
    let html = row(f, expanded)
    if (!expanded) return html
    html += '<div class="children">'
    for (const { b, d, snippet, key } of items.sort((a, b) => Number(b.title) - Number(a.title))) {
      const hint =
        snippet + (tuples.get(key) > 1 ? ' · (' + Math.round(b.x) + ', ' + Math.round(b.y) + ')' : '')
      html += `<button data-action="locate" data-arg="${f.id}:${b.id}" class="${active && selected.has(b.id) ? 'highlight' : ''}" title="${esc(d.name)}">${glyph(d, 15)}<span>${esc(d.name)}${hint ? '<small>' + esc(hint) + '</small>' : ''}</span>${b.ref ? icon('arrow-up-right', 14) : ''}</button>`
    }
    for (const a of arrows) {
      const name = (id) => definition(connections(f).get(id).b).name
      html += `<button data-action="findArrow" data-arg="${f.id}:${a.id}">${icon('arrow-right')}<span>${esc(a.label || 'Unlabeled arrow')}<small>${esc(name(a.source) + ' → ' + name(a.target))}</small>${match(a.description) ? '<small>' + esc(excerpt(a.description, query)) + '</small>' : ''}</span></button>`
    }
    return html + '</div>'
  }
  function row(f, expanded) {
    return `<div class="tree-row ${flow === f ? 'active' : ''}">
     ${button('expand', expanded ? 'chevron-down' : 'chevron-right', '', expanded ? 'Collapse' : 'Expand', f.id)}
     <button data-action="visit" data-arg="${f.id}" title="${esc(f.name)}">${icon(f.id === project.main ? 'workflow' : 'layers')}<span>${esc(f.name)}</span></button>
     ${f.id !== project.main ? button('uses', 'link-2', usesText(f), 'Find all uses', f.id) : ''}
     ${button('flowMenu', 'ellipsis', '', 'Flow options', f.id)}</div>`
  }
  const root = group(flows.get(project.main))
  const library = project.flows
    .filter((f) => f.id !== project.main)
    .map(group)
    .join('')
  const old = document.activeElement
  const keep = $('#tree').contains(old) ? [old.dataset.action, old.dataset.arg] : null
  $('#tree').innerHTML =
    (root ? '<h3>Project</h3>' + root : '') +
    (library || !query
      ? '<h3>Reusable flows' +
        button('create', 'plus', '', 'New reusable flow') +
        '</h3>' +
        (library || '<p>Create a flow to use in multiple places.</p>')
      : '') +
    (!root && !library && query
      ? '<p>No matches for “' + esc(query) + '”</p>' + button('clearSearch', 'x', 'Clear search')
      : '')
  if (keep)
    $('#tree [data-action="' + keep[0] + '"][data-arg="' + keep[1] + '"]')?.focus({ preventScroll: true })
}
function excerpt(text, q) {
  const i = Math.max(0, text.toLowerCase().indexOf(q) - 16)
  return (i ? '…' : '') + text.slice(i, i + q.length + 38)
}

function navigation() {
  const trail = project.trail
  const start = trail.findLastIndex((s) => !s.via)
  const from = caller()
  const crumbs = []
  if (trail[start].flow !== project.main) crumbs.push('<span class="library">Reusable flows</span>')
  for (let i = start; i < trail.length; i++) {
    if (i > start && i < trail.length - 2) {
      if (i === start + 1) crumbs.push(button('ancestors', 'ellipsis', '', 'Earlier levels'))
      continue
    }
    const id = trail[i].flow
    crumbs.push(
      button(
        'crumb',
        id === project.main ? 'workflow' : 'layers',
        flows.get(id).name,
        flows.get(id).name,
        String(i),
      ),
    )
  }
  $('#trail').innerHTML =
    (trail.length > 1 ? button('back', 'arrow-left', '', 'Go back') : '') +
    '<div>' +
    crumbs.join(icon('chevron-right', 14)) +
    '</div>' +
    (from ? '<span class="via" title="' + esc(from.summary) + '">via ' + esc(from.branch) + '</span>' : '') +
    button('flowMenu', 'ellipsis', '', 'Flow options', flow.id)
  $('#trail div').scrollLeft = $('#trail div').scrollWidth
  $('#context').innerHTML = report.counts.has(flow.id)
    ? button('uses', 'layers', usesText(flow), 'Edits to this flow affect ' + usesText(flow), flow.id)
    : ''
  const ret = $('#return')
  ret.hidden = !from
  if (from) {
    const arrows = connections(from.parent).get(from.b.id).outgoing
    ret.innerHTML =
      '<button data-action="back" title="Return to ' +
      esc(from.parent.name + ' · ' + from.branch) +
      '">' +
      icon('arrow-left') +
      '<span>On return' +
      arrows
        .map(
          (a) =>
            '<small>' +
            esc(
              (a.label ? a.label + ' → ' : '') + definition(connections(from.parent).get(a.target).b).name,
            ) +
            '</small>',
        )
        .join('') +
      '</span></button>'
  }
}
function inFrame({ blocks, view: { x, y, zoom } }) {
  const box = bounds(blocks)
  return (
    Math.max(x - box.l, box.r - x) * zoom <= frame.clientWidth / 2 &&
    Math.max(y - box.t, box.b - y) * zoom <= frame.clientHeight / 2
  )
}

function updateHistory() {
  $('[data-action=undo]').disabled = !undo.length && !editing.pending()
  $('[data-action=redo]').disabled = !redo.length || editing.pending()
}
function render(keepView = false) {
  pendingText = false
  flows = new Map(project.flows.map((f) => [f.id, f]))
  flow = flows.get(project.trail.at(-1).flow)
  report = analyze(project)
  const n = report.issues.length
  $('#checks').innerHTML =
    icon(n ? 'circle-alert' : 'circle-check') +
    (n ? `${n} design issue${n === 1 ? '' : 's'}` : 'No issues') +
    icon('chevron-right', 15)
  $('#checks').className = n ? 'warning' : ''
  $('#project').innerHTML = '<span>' + esc(project.name) + '</span>' + icon('chevron-down', 15)
  document.title = project.name + ' · Flow Designer'
  updateHistory()
  indexes.clear()
  navigation()
  $('#quick-checks').innerHTML =
    icon(n ? 'circle-alert' : 'circle-check') + '<span>Checks' + (n ? ' · ' + n : '') + '</span>'
  $('#quick-checks').title = n ? plural(n, 'design issue') : 'Checks · No issues'
  $('#empty').hidden = !!firstArrow(flow)
  $('#empty').innerHTML =
    icon('workflow', 36) +
    '<h2>Add the first block</h2><p>Entry connects automatically.</p>' +
    button('add', 'plus', 'Add block') +
    (project.flows.length > 1
      ? button('insert', 'layers', 'Use flow')
      : button('createInsert', 'layers', 'Create reusable flow'))
  layoutFlow()
  if (keepView) selection()
  else {
    frame.prepare(bounds(scene).w)
    view = flow.view ?? initialView()
    setMode('select')
  }
  updateView()
}
function layoutFlow() {
  const blocks = flow.blocks.filter((b) => !b.kind)
  $('[data-action=expandAll]').disabled = !blocks.some((b) => !b.expanded)
  $('[data-action=collapseAll]').disabled = !blocks.some((b) => b.expanded)
  cards(flow, definition)
  scene = layoutCards(flow)
  for (const b of flow.blocks.filter((b) => b.ref)) {
    const control = $(`[data-block="${b.id}"] [data-action=inside]`)
    control.ariaLabel = 'Open ' + definition(b).name + ' via ' + context(flow, b).branch
  }
}

// Saved coordinates use the full camera frame. Only controls such as Fit
// and the minimap need the center of the currently visible part of it.
function origin() {
  return {
    x: frame.left + frame.clientWidth / 2 - canvas.getBoundingClientRect().left,
    y: frame.clientHeight / 2,
  }
}
function visibleView() {
  const center = origin()
  return {
    x: view.x + (canvas.clientWidth / 2 - center.x) / view.zoom,
    y: view.y + (canvas.clientHeight / 2 - center.y) / view.zoom,
    zoom: view.zoom,
  }
}
function centeredView({ x, y, zoom }) {
  const center = origin()
  return {
    x: x + (center.x - canvas.clientWidth / 2) / zoom,
    y: y + (center.y - canvas.clientHeight / 2) / zoom,
    zoom,
  }
}

const phone = matchMedia('(max-width:599px)')
let pathPreference = localStorage.getItem('reader'),
  mapVisible = false,
  previousView
function readingPath() {
  return (pathPreference ? pathPreference === 'path' : phone.matches) && firstArrow(flow) && mode === 'select'
}
function initialView() {
  const fitted = fit(scene, frame)
  if (fitted.zoom >= 0.9) return fitted
  const first = scene.find((b) => b.id === firstArrow(flow)?.target)
  if (!first) return fitted
  const box = bounds(scene)
  const half = frame.clientWidth / 2
  return {
    x: box.w <= frame.clientWidth ? box.x : clamp(first.x, box.l + half - 24, box.r - half + 24),
    y: box.h < frame.clientHeight - 80 ? box.y : first.y,
    zoom: 1,
  }
}
// Reading history is local to this session and never changes the diagram.
const visitedSteps = new WeakMap()
function displayPath() {
  const panel = $('#read-path')
  panel.hidden = !readingPath()
  document.body.classList.toggle('reading', !panel.hidden)
  for (const el of document.querySelectorAll('#views [data-action]'))
    el.setAttribute('aria-pressed', el.dataset.action === (panel.hidden ? 'canvas' : 'path'))
  canvas.inert = !panel.hidden
  if (panel.hidden) return
  const b = current() || blockById(focusedArrow()?.source || firstArrow(flow).target)
  const { incoming, outgoing } = connections(flow).get(b.id)
  const item = definition(b)
  if (!visitedSteps.has(flow)) visitedSteps.set(flow, new Set())
  const visited = visitedSteps.get(flow)
  visited.add(b.id)
  const pathButton = (a, next) => {
    const dest = blockById(next ? a.target : a.source)
    const seen = next && visited.has(dest.id)
    const label = a.label || (a.auto ? 'Automatic exit' : next ? 'Next' : 'From')
    return `<button data-action="follow" data-arg="${dest.id}" class="path-link ${next ? 'outgoing' : 'incoming'}">${icon(next ? (seen ? 'repeat' : 'arrow-right') : 'arrow-left')}<span>${esc(label)}${seen ? ' · Already visited' : ''}<b>${esc(definition(dest).name)}</b></span></button>`
  }
  const focus = panel.contains(document.activeElement)
  panel.innerHTML = `<div>${incoming.map((a) => pathButton(a, false)).join('')}
 <div class="path-item ${b.ref ? 'shared' : b.kind || ''}"><button data-action="locate" data-arg="${flow.id}:${b.id}" title="Show details">${glyph(item, 15)}${esc(item.name)}</button>
 ${b.ref ? button('openRef', 'arrow-up-right', 'Open', 'Open ' + item.name, b.id) : b.kind ? '' : button('editPath', 'pencil', 'Edit', 'Edit ' + item.name, b.id)}</div>
 ${item.description ? '<p>' + esc(item.description) + '</p>' : ''}
 ${outgoing.map((a) => pathButton(a, true)).join('')}
 ${!outgoing.length && caller() ? button('back', 'arrow-left', 'Return to ' + caller().parent.name) : ''}</div>`
  panel.scrollTop = Math.max(0, panel.querySelector('.path-item').offsetTop - 85)
  if (focus) panel.querySelector('.path-item button').focus({ preventScroll: true })
}
function updateView() {
  const { x, y, zoom: z } = view
  const percent = Math.round(z * 100)
  const mapView = percent < 25
  const center = origin()
  const dx = center.x - x * z,
    dy = center.y - y * z
  $('#world').style.transform = `translate(${dx}px,${dy}px) scale(${z})`
  paintGrid(canvas, dx, dy, z)
  canvas.dataset.level = mapView ? 'map' : z < 0.9 ? 'overview' : 'read'
  canvas.style.setProperty('--z', z)
  if (mapView) $('#zoom [data-action=reset]').title = 'Map view · Reset zoom'
  else $('#zoom [data-action=reset]').title = 'Reset zoom to 100%'
  $('#zoom [data-action=read]').hidden = z >= 0.9
  $('#zoom').classList.toggle('map-view', mapView)
  $('#map').hidden = !mapVisible
  const box = bounds(scene)
  const clippedLeft = dx + box.l * z < 0,
    clippedRight = dx + box.r * z > canvas.clientWidth
  const count = stepCount(flow)
  const expanded = flow.blocks.filter((b) => b.expanded).length
  $('#count').textContent =
    (clippedLeft ? '←  ' : '') +
    (mapView ? 'Map view · ' : '') +
    (count ? expanded + ' of ' + count + ' expanded' : '0 steps') +
    (clippedRight ? '  →' : '')
  $('[data-action=reset]').textContent = percent + '%'
  if (mapVisible) minimap(scene, visibleView(), canvas)
  editing.position()
  positionSelection()
  showPreview()
}
function showPreview(item) {
  const el = $('#preview')
  const a = focusedArrow(),
    b = current()
  el.hidden = !!readingPath() || (!item && (!inspector.inert || view.zoom >= 0.9 || (!a && !b)))
  el.textContent = item || (a ? arrowName(a) : b ? definition(b).name : '')
}
function arrowName(a) {
  return [definition(blockById(a.source)).name, a.label, definition(blockById(a.target)).name]
    .filter(Boolean)
    .join(' → ')
}
function camera(next) {
  flow.view = view = next
  updateView()
  changed(220)
}
function zoom(factor, anchor = visibleView()) {
  if (readingPath()) return
  const z = clamp(factor, 0.05, 4)
  camera({
    zoom: z,
    x: anchor.x + ((view.x - anchor.x) * view.zoom) / z,
    y: anchor.y + ((view.y - anchor.y) * view.zoom) / z,
  })
}
let frameWidth, frameHeight
function resizeView() {
  if (!flow) return
  // Changing the visible clip alone must never trigger a new automatic fit.
  if (frameWidth !== frame.clientWidth || frameHeight !== frame.clientHeight) {
    frameWidth = frame.clientWidth
    frameHeight = frame.clientHeight
    if (!flow.view) view = initialView()
  }
  if ($('#read-path').hidden === !!readingPath()) selection()
  updateView()
}
$('#map').addEventListener('navigate', (e) => camera(centeredView({ ...view, ...e.detail })))

function openFlow(fid, via = null) {
  if (fid === flow.id && !via) return
  if (
    via &&
    project.trail.slice(project.trail.findLastIndex((step) => !step.via)).some((s) => s.flow === fid)
  )
    toast('Recursive reference in this path')
  project.trail.at(-1).view = readingPath() ? flow.view : { ...view }
  previousView = null
  project.trail.push({ flow: fid, via, view: null })
  clearSelection()
  collapsed.clear()
  changed()
  render()
}
function back(index) {
  if (index < 0 || index >= project.trail.length - 1) return
  previousView = null
  const via = project.trail[index + 1].via
  project.trail.length = index + 1
  const step = project.trail[index]
  flows.get(step.flow).view = step.view
  step.view = null
  collapsed.clear()
  clearSelection()
  if (via) selected.add(via)
  changed()
  render()
}
function locate(fid, bid, inspect = true) {
  openFlow(fid)
  if (bid) {
    $('#status').textContent = definition(blockById(bid)).name + ' · ' + context(flow, blockById(bid)).summary
    const { x, y } = scene.find((b) => b.id === bid)
    selected = new Set([bid])
    edge = null
    if (!readingPath()) camera(centeredView({ x, y, zoom: Math.max(view.zoom, 1) }))
    if (!inspect) closeInspector()
    setMode('select')
    if (inspect) inspectSelection()
  }
  if (frame.compact.matches) frame.toggle(false)
  if (readingPath()) $('#read-path .path-item button')?.focus({ preventScroll: true })
}

const inspector = $('#inspector')
const panelButton = $('[data-action=detailsPanel]')
let inspectionTimer,
  revealSelection = false

// Committing on blur may precede the click on another card, a disclosure or
// the next Details field. Save immediately but keep the target mounted through
// that gesture. A full render (e.g. navigation) also consumes the pending work.
let pressing = false,
  pendingText = false
function repaintText() {
  if (!pendingText || pressing || drag || canvas.contains(editing.active())) return
  render(true)
  editing.rebind()
}
function refreshText() {
  pendingText = true
  setTimeout(repaintText, 0)
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!editing.active() || e.target === editing.active()) return
    pressing = true
    editing.finish()
  },
  true,
)
for (const name of ['pointerup', 'pointercancel', 'blur'])
  window.addEventListener(name, () => {
    if (!pressing) return
    pressing = false
    setTimeout(repaintText, 0)
  })

const editing = setupEditing({
  updateHistory() {
    updateHistory()
    if (pendingText && !editing.active()) setTimeout(repaintText, 0)
  },
  notify: toast,
  target(field) {
    const arrow = focusedArrow()
    const b = selected.size === 1 && current()
    if (!arrow && (!b || b.kind)) return
    const placements = arrow
      ? []
      : b.ref
        ? flow.blocks.filter((p) => p.ref === b.ref).map((p) => p.id)
        : [b.id]
    return {
      project,
      flow,
      arrow,
      placements,
      id: (arrow || b).id,
      record: arrow || definition(b),
      anchor: field === 'label' && drawnRoutes.find((route) => route.arrow === arrow),
    }
  },
  save(binding, field, value) {
    if (binding.project !== project || binding.flow !== flow) return
    const { arrow, record } = binding
    commit(() => {
      if (arrow && field === 'description' && !value) delete arrow.description
      else record[field] = value
      if (arrow?.auto && value) {
        delete arrow.auto
        // Tab can leave the next field focused while the canvas repaints.
        // Remove the stale action without remounting the focused field.
        $('#inspector .automatic-exit')?.remove()
      }
    }, true)
  },
})

function beginInline(field, point) {
  clearTimeout(inspectionTimer)
  if (readingPath() || canvas.dataset.level === 'map') {
    inspectSelection()
    $('#inspector [name="' + field + '"]')?.focus()
    return
  }
  window.getSelection()?.removeAllRanges()
  editing.inline(field, point)
}

function detailFields(item, arrow, ref) {
  const owner = ref ? item : flow
  const n = report.counts.get(owner.id)
  const scope = ref
    ? 'Edits apply to ' + (n === 2 ? 'both uses.' : usesText(owner) + '.')
    : n
      ? 'Part of ' + owner.name + ' · ' + usesText(owner)
      : ''
  return `<div class="detail-fields">
    <label class="detail-field">${arrow ? 'Condition' : 'Name'}
      <input dir="auto" type="text" autocomplete="off" ${arrow ? 'name="label" placeholder="Add condition…"' : 'name="name" required maxlength="200"'} value="${esc(arrow ? item.label : item.name)}">
    </label>
    ${descriptionField(item.description)}
    ${scope ? '<div class="detail-scope">' + icon('layers', 14) + '<span>' + esc(scope) + '</span></div>' : ''}
  </div>`
}

function branchName(b) {
  const links = connections(flow).get(b.id).incoming
  return links.length > 1
    ? links.map((a) => a.label || definition(blockById(a.source)).name).join(' / ')
    : context(flow, b).branch
}
function placementName(id) {
  const b = blockById(id)
  return definition(b).name + (b.ref ? ' · ' + branchName(b) : '')
}
function localReferences(block) {
  const local = flow.blocks.filter((b) => b.ref === block.ref)
  const list =
    local.length < 2
      ? ''
      : local
          .map((b) => {
            const active = b === block
            return `<button data-action="locate" data-arg="${flow.id}:${b.id}" aria-current="${active}">
      <span>${esc(branchName(b))}</span>${active ? icon('check', 14) : ''}</button>`
          })
          .join('')
  return (
    '<div class="shared-row"><b>' +
    (list ? 'Uses in this flow' : 'This use · ' + esc(branchName(block))) +
    '</b>' +
    button('uses', 'link-2', usesText(definition(block)), 'Find all uses', block.ref) +
    '</div>' +
    (list ? '<div class="reference-list">' + list + '</div>' : '')
  )
}

async function closeInspector() {
  clearTimeout(inspectionTimer)
  if (inspector.inert) return
  panelButton.setAttribute('aria-expanded', 'false')
  panelButton.title = 'Show details'
  // Keep the panel rendered until its edge has moved offscreen. Setting
  // hidden at the start cancels the transition in Firefox and LibreWolf.
  inspector.inert = true
  const slides = inspector.getAnimations()
  if (slides.length) await Promise.allSettled(slides.map((slide) => slide.finished))
  if (!inspector.inert) return // Reopened mid-slide.
  inspector.hidden = true
  frame.layout()
  updateView()
}
function inspectSelection() {
  clearTimeout(inspectionTimer)
  const arrow = focusedArrow()
  const block = selected.size === 1 && current()
  if (!arrow && !block) return closeInspector()
  if (editing.active()) return
  const item = arrow || definition(block)
  const name = item.name
  const type = arrow ? 'Arrow' : block.kind ? 'Flow boundary' : block.ref ? 'Flow reference' : 'Atomic block'
  const link = (id) => button('locate', 'crosshair', placementName(id), 'Select block', flow.id + ':' + id)
  const list = (items, next) =>
    items
      .map((a) => {
        const id = next ? a.target : a.source
        const label = a.label || (a.auto ? 'Automatic exit' : next ? 'Continue' : 'From')
        const peer = definition(blockById(id)).name
        return `<div class="connection" data-route="${a.id}">
    <button data-action="locate" data-arg="${flow.id}:${id}" aria-label="${esc(arrowName(a))}"><span><small>${esc(label)}</small>${esc(peer)}</span>${icon(next ? 'arrow-right' : 'arrow-left')}</button>
    ${button('inspectArrow', 'move-up-right', '', 'Inspect arrow · ' + arrowName(a), a.id)}</div>`
      })
      .join('')
  const auto = (a) =>
    a?.auto
      ? '<div class="automatic-exit"><p>This exit disappears when you connect another step.</p>' +
        button('keep', 'check', 'Keep this exit', 'Keep exit', a.id) +
        '</div>'
      : ''
  let content = '',
    actions = ''
  if (arrow) {
    content = '<h3>From</h3>' + link(arrow.source) + '<h3>To</h3>' + link(arrow.target) + auto(arrow)
  } else {
    const { incoming, outgoing } = connections(flow).get(block.id)
    content =
      (outgoing.length
        ? '<h3>Next in ' +
          esc(flow.name) +
          '</h3>' +
          list(outgoing, true) +
          auto(outgoing.find((a) => a.auto))
        : '') + (incoming.length ? '<h3>Incoming (' + incoming.length + ')</h3>' + list(incoming, false) : '')
    if (block.ref) {
      content = localReferences(block) + content
      actions = button('openRef', 'arrow-up-right', 'Open flow', 'Open ' + name, block.id)
    }
    if (!block.kind) {
      const operation = operationKey(item.icon)
      actions +=
        button('edit', operation, operations[operation][0], 'Change operation') +
        button('start', 'corner-down-right', 'Connect', 'Draw arrow from here')
    }
    if (block.kind === 'entry' && outgoing.length)
      actions = button('start', 'move-up-right', 'Choose first block')
  }
  const active = document.activeElement
  const restore = inspector.contains(active) && active.dataset.action
  const key = flow.id + (arrow ? ':arrow:' + arrow.id : ':block:' + block.id)
  const scroll = inspector.dataset.shown === key ? $('.inspector-body')?.scrollTop || 0 : 0
  inspector.dataset.shown = key
  $('#properties-content').innerHTML =
    `<div class="side-title">Details<div class="spacer"></div><small class="detail-kind">${type}</small>${button('more', 'ellipsis', '', 'More actions')}${button('closeInspector', 'x', '', 'Close details')}</div>
  <div class="inspector-body">
  ${
    block?.kind
      ? '<div class="inspector-title">' +
        glyph(item) +
        '<h2>' +
        esc(name) +
        '</h2></div><p>' +
        esc(item.description) +
        '</p>'
      : detailFields(item, arrow, block?.ref)
  }
  ${actions ? '<div class="inspector-actions">' + actions + '</div>' : ''}
  ${content}
  </div>`
  $('.inspector-body').scrollTop = scroll
  panelButton.setAttribute('aria-expanded', 'true')
  panelButton.title = 'Hide details'
  if (!inspector.inert) editing.sizeDescription()
  if (restore) {
    const target = $(`#inspector [data-action="${restore}"][data-arg="${active.dataset.arg}"]`)
    if (target) {
      target.focus({ preventScroll: true })
    } else $('#inspector [data-action=closeInspector]').focus()
  }
  if (inspector.inert || revealSelection) {
    revealSelection = false
    inspector.hidden = false
    inspector.inert = false
    frame.layout()
    editing.sizeDescription()
    // Reveal the selection without changing zoom or the stored view.
    updateView()
    if (readingPath()) return
    const target = block
      ? $(`[data-block="${block.id}"]`)
      : $(`.label[data-edge="${edge}"]:not([hidden])`) || $(`.wire[data-edge="${edge}"]`)
    const rect = target.getBoundingClientRect(),
      area = canvas.getBoundingClientRect()
    const dx = frame.visibleWidth / 2 - (rect.left + rect.width / 2 - area.left)
    const dy = frame.visibleHeight / 2 - (rect.top + rect.height / 2 - area.top)
    const mx = Math.max(0, (frame.visibleWidth - rect.width) / 2 - 18)
    const my = Math.max(0, (frame.visibleHeight - rect.height) / 2 - 24)
    let x = view.x - (dx - clamp(dx, -mx, mx)) / view.zoom
    // On an automatic view, keep a single immediate continuation in frame
    // when the inspector would clip it and both cards can fit at this scale.
    if (block && !block.kind && !flow.view && !frame.compact.matches) {
      const next = connections(flow).get(block.id).outgoing
      const dest = next.length === 1 && scene.find((b) => b.id === next[0].target)
      if (dest && !dest.kind) {
        const pair = bounds(scene.filter((b) => b.id === block.id || b.id === dest.id))
        if (pair.w * view.zoom + 64 <= frame.visibleWidth) {
          const left = origin().x + (pair.l - x) * view.zoom
          const right = left + pair.w * view.zoom
          if (right > frame.visibleWidth) x += (right - frame.visibleWidth + 32) / view.zoom
          if (left < 0) x += (left - 32) / view.zoom
        }
      }
    }
    const y = view.y - (dy - clamp(dy, -my, my)) / view.zoom
    if (x !== view.x || y !== view.y) {
      view = { ...view, x, y }
      updateView()
    }
  }
}
// Let the second click of a double-click land before resizing the canvas.
function queueInspection() {
  clearTimeout(inspectionTimer)
  if (!inspector.inert) inspectSelection()
  else inspectionTimer = setTimeout(inspectSelection, 260)
}

function clearSelection() {
  selected.clear()
  edge = null
  source = null
}
function setMode(next) {
  source = null
  $('#status').textContent =
    next === 'hand' ? 'Pan mode' : next === 'connect' ? 'Connect mode' : 'Select mode'
  canvas.dataset.mode = mode = next
  for (const b of document.querySelectorAll('#tools button'))
    b.classList.toggle('active', b.dataset.action === mode)
  if (mode !== 'select') clearSelection()
  selection()
}
function selection() {
  panelButton.disabled = !edge && selected.size !== 1
  if (!edge && selected.size !== 1) closeInspector()
  else if (!inspector.inert) inspectSelection()
  tree()
  displayPath()
  showPreview()
  drawWires()
  for (const node of canvas.querySelectorAll('.node')) {
    node.classList.remove('invalid')
    node.classList.toggle('selected', selected.has(node.dataset.block))
    node.classList.toggle('source', node.dataset.block === source)
  }
  highlight()
  const group = selected.size > 1 && !readingPath()
  canvas.classList.toggle('multiple', group)
  $('#group-frame').hidden = !group || drag?.type === 'box'
  $('#hint').hidden = mode !== 'connect' && mode !== 'move'
  $('#hint').innerHTML =
    mode === 'move'
      ? 'Click to place · Esc to cancel'
      : mode === 'connect'
        ? button('choose', 'search', source ? 'Choose destination' : 'Choose source') + ' · Esc to cancel'
        : ''
  const bar = $('#selection')
  bar.hidden = !group
  if (!group) return
  bar.innerHTML =
    button(
      'move',
      'grip-vertical',
      'Move ' + selected.size + ' steps',
      'Drag the selection or click to place it',
    ) +
    '<i></i>' +
    button('extract', 'group', 'Extract…', 'Extract ' + selected.size + ' steps into a flow') +
    button('more', 'ellipsis', '', 'More actions')
  positionSelection()
}
// Selection and hover only change emphasis. Recalculate geometry after
// layoutCards produces a new scene, including moves and disclosure changes.
let drawnScene, drawnRoutes
function drawWires() {
  if (drawnScene === scene) return
  drawnRoutes = wires(
    { blocks: scene, arrows: flow.arrows },
    arrowName,
    drag?.type === 'move' ? drawnRoutes : undefined,
  )
  drawnScene = scene
}
function highlight(id) {
  const focused = document.activeElement?.closest('[data-route],[data-edge]')
  const focusId = focused?.dataset.route || focused?.dataset.edge
  id ||= focusId
  const trace = new Set(
    id
      ? [id]
      : edge
        ? [edge]
        : selected.size === 1
          ? flow.arrows.filter((a) => a.source === current().id || a.target === current().id).map((a) => a.id)
          : [],
  )
  for (const el of document.querySelectorAll('#world [data-edge]')) {
    const on = el.dataset.edge === edge
    const focus = el.dataset.edge === focusId
    el.classList.toggle('on', on)
    el.classList.toggle('focused', focus)
    const hovered = el.dataset.edge === id
    el.classList.toggle('trace', trace.has(el.dataset.edge))
    el.classList.toggle('hovered', hovered)
    if (el.matches('.wire'))
      el.lastChild.setAttribute('marker-end', 'url(#tip' + (on || focus ? 1 : hovered ? 2 : 0) + ')')
  }
  const peer = flow.arrows.find((a) => a.id === id)
  for (const node of canvas.querySelectorAll('.node'))
    node.classList.toggle('peer', !!peer && [peer.target, peer.source].includes(node.dataset.block))
}
for (const area of [canvas, inspector]) {
  for (const event of ['mouseover', 'focusin', 'mouseout', 'focusout']) {
    area.addEventListener(event, (e) => {
      if (!flow || !e.target.closest('[data-route],[data-edge]')) return
      const el = event.endsWith('out') ? e.relatedTarget : e.target
      const route = el?.closest?.('[data-route],[data-edge]')?.dataset
      highlight(route?.route || route?.edge)
    })
  }
}
function selectionBounds() {
  return bounds(scene.filter((b) => selected.has(b.id)))
}
function positionSelection() {
  const bar = $('#selection')
  const frame = $('#group-frame')
  const box = selected.size && selectionBounds()
  if (!frame.hidden && box) {
    const pad = 12 / view.zoom
    frame.style.cssText =
      locationStyle(box.l - pad, box.t - pad) + `;width:${box.w + 2 * pad}px;height:${box.h + 2 * pad}px`
  }
  if (bar.hidden) return
  const rect = canvas.getBoundingClientRect()
  const center = origin()
  let x = rect.width / 2,
    y = 66
  if (box) {
    const gap = frame.hidden ? 12 : 23
    x = center.x + (box.x - view.x) * view.zoom
    y = center.y + (box.t - view.y) * view.zoom - bar.offsetHeight - gap
    if (y < 8) y = center.y + (box.b - view.y) * view.zoom + gap
  }
  bar.style.left = clamp(x - bar.offsetWidth / 2, 8, rect.width - bar.offsetWidth - 8) + 'px'
  bar.style.top = clamp(y, 8, rect.height - bar.offsetHeight - 8) + 'px'
}

let menuAnchor
function dismissMenu(restore = false) {
  if (menu.hidden) return
  menu.hidden = true
  if (menuAnchor !== canvas) menuAnchor.setAttribute('aria-expanded', 'false')
  if (restore) menuAnchor.focus({ preventScroll: true })
}
function popup(anchor, html) {
  anchor.setAttribute('aria-expanded', 'true')
  menu.innerHTML = html
  showMenu(anchor, anchor.getBoundingClientRect())
}
function showMenu(anchor, r) {
  menuAnchor = anchor
  menu.classList.toggle('canvas-menu', anchor === canvas)
  menu.hidden = false
  const right = innerWidth - menu.offsetWidth - 8
  const left = anchor === canvas && r.left > right ? r.left - menu.offsetWidth : r.left
  menu.style.left = clamp(left, 8, right) + 'px'
  menu.style.top =
    (r.bottom + menu.offsetHeight + 10 > innerHeight
      ? Math.max(8, r.top - menu.offsetHeight - 6)
      : r.bottom + 6) + 'px'
  menu.querySelector('button:enabled')?.focus({ preventScroll: true })
}
function modal(title, body, submit, apply, destructive = false) {
  dialog.innerHTML = `<form><div class="heading"><h2 id="dialog-title">${esc(title)}</h2>${button('close', 'x', '', 'Close')}</div>
    <div class="dialog-body">${body}</div>${
      submit
        ? `<footer><button type="button" data-action="close">Cancel</button>
    <button type="submit" class="${destructive ? 'danger' : 'primary'}">${esc(submit)}</button></footer>`
        : ''
    }</form>`
  dialog.querySelector('form').onsubmit = (e) => {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.target))
    if (data.name !== undefined) {
      data.name = data.name.trim()
      if (!data.name) {
        e.target.querySelector('input').focus()
        return
      }
    }
    dialog.close()
    apply(data)
  }
  dialog.showModal()
  dialog.querySelector('input[type=text]')?.select()
}
function nameField(name = '', label = 'Name', placeholder = '') {
  return `<label class="detail-field">${label}<input type="text" dir="auto" required name="name" maxlength="200" pattern=".*\\S.*" autocomplete="off" placeholder="${esc(placeholder)}" value="${esc(name)}"></label>`
}
function descriptionField(value = '') {
  return `<label class="detail-field">Description
    <textarea class="full-description" dir="auto" name="description" rows="3" placeholder="Add description…">${esc(value ?? '')}</textarea>
  </label>`
}
function operationPicker(initial) {
  const option = ([key, [label, hint]]) =>
    `<label title="${label}"><input type="radio" name="icon" value="${key}" aria-label="${label}" aria-description="${hint}" ${key === initial ? 'checked' : ''}>${icon(key, 15)}${label}</label>`
  const groups = Object.entries(operationGroups).map(
    ([group, choices]) =>
      `<div class="operation-group" role="group" aria-label="${group}"><span>${group}</span>${Object.entries(choices).map(option).join('')}</div>`,
  )
  return `<button type="button" id="change-op" aria-expanded="false" aria-controls="picker"></button>
    <fieldset id="picker" hidden><legend class="sr">Operation</legend>
      <div class="operation-groups">${groups.join('')}</div>
      <div class="operation-hint"></div>
    </fieldset>`
}

function details(title, initial, submit, apply, note = '') {
  modal(
    title,
    (note || (initial !== flow ? scope(flow) : '')) +
      nameField(initial.name, 'Name', title === 'Add block' ? 'e.g. Check columns' : '') +
      descriptionField(initial.description) +
      operationPicker(operationKey(initial.icon)),
    submit,
    apply,
  )
  const picker = $('#picker')
  const toggle = $('#change-op')
  const hint = picker.querySelector('.operation-hint')
  const selectedOperation = () => picker.querySelector(':checked')
  const explain = (input = selectedOperation()) => {
    const [label, description] = operations[input.value]
    hint.innerHTML = `<strong>${label}</strong> ${description}`
  }
  const showSelection = () => {
    const input = selectedOperation()
    explain(input)
    toggle.innerHTML = `<span>Operation</span>${icon(input.value, 15)}${esc(operations[input.value][0])}
      <span class="op-action">${picker.hidden ? 'Change' : 'Done'}</span>${icon('chevron-down', 15)}`
  }
  toggle.onclick = () => {
    picker.hidden = !picker.hidden
    toggle.setAttribute('aria-expanded', String(!picker.hidden))
    showSelection()
    if (picker.hidden) toggle.focus()
    else selectedOperation().focus()
  }
  picker.onpointerover = (event) => {
    explain(event.target.closest('label')?.querySelector('input'))
  }
  picker.onpointerleave = () => explain()
  picker.onchange = showSelection
  picker.onfocusin = (event) => {
    explain(event.target)
    event.target.scrollIntoView({ block: 'nearest' })
  }
  showSelection()
}
function pointForBlock(w, center = visibleView()) {
  let candidate = { x: center.x, y: center.y }
  const free = ({ x, y }) =>
    scene.every(
      (b) =>
        Math.abs(b.x - x) >= (w + width(b)) / 2 + COLUMN_GAP ||
        Math.abs(b.y + b.extra / 2 - y) >= ROW_PITCH + b.extra / 2,
    )
  for (let d = 0; !free(candidate); d++) {
    const radius = 1 + Math.floor(d / 4)
    const [x, y] = [
      [0, -1],
      [0, 1],
      [1, 0],
      [-1, 0],
    ][d % 4]
    candidate = { x: center.x + x * radius * (w + COLUMN_GAP), y: center.y + y * radius * ROW_PITCH }
  }
  return candidate
}
function place(item, point) {
  clearSelection()
  const w = width(item, item.ref ? project.flows.find((f) => f.id === item.ref) : item)
  const b = addBlock(flow, item, point ?? pointForBlock(w))
  selected.add(b.id)
  const center = visibleView()
  if (
    flow.view &&
    (Math.abs(center.x - b.x) + w / 2 > canvas.clientWidth / 2 / view.zoom ||
      Math.abs(center.y - b.y) + height(b) / 2 > canvas.clientHeight / 2 / view.zoom)
  )
    flow.view = null
}
function newBlock(point) {
  details('Add block', { name: '', icon: 'box' }, 'Add block', (data) => commit(() => place(data, point)))
}
function newFlow(insert) {
  details('New reusable flow', { name: '', icon: 'box' }, 'Create flow', (data) => {
    const f = makeFlow(data)
    commit(() => {
      project.flows.push(f)
      if (insert) place({ ref: f.id })
    })
    if (!insert) openFlow(f.id)
  })
}
function edit(item) {
  if (edge && !item) return beginInline('label')
  if ((item ?? current()).kind) return inspectSelection()
  const d = item ?? definition(current())
  const shared = flows.get(d.id) === d
  details(
    shared ? 'Edit shared details' : 'Edit block',
    d,
    'Save',
    (data) => {
      if (Object.keys(data).some((key) => data[key] !== d[key])) commit(() => Object.assign(d, data), true)
    },
    shared ? scope(d) : '',
  )
}
function canRemove() {
  if (edge) return focusedArrow() !== firstArrow(flow) && !focusedArrow().auto
  return selected.size && !current().kind
}
function remove() {
  if (!canRemove()) return
  commit(() => {
    if (edge) flow.arrows = flow.arrows.filter((a) => a.id !== edge)
    else removeBlocks(flow, selected)
    clearSelection()
  })
}
function showLocations(title, items) {
  const ambiguous = new Map()
  for (const { flow: f, block: b, reason } of items) {
    if (reason) continue
    const key = f.name + ' · ' + context(f, b).summary
    ambiguous.set(key, (ambiguous.get(key) || 0) + 1)
  }
  const row = ({ flow: f, block: b, reason }) => {
    const info = b?.ref && context(f, b)
    const name = reason ? (b ? definition(b).name : f.name) : info.summary
    const desc = reason
      ? reason + (b ? ' · ' + f.name : '')
      : f.name +
        ' · from ' +
        info.from +
        (ambiguous.get(f.name + ' · ' + info.summary) > 1
          ? ' · (' + Math.round(b.x) + ', ' + Math.round(b.y) + ')'
          : '')
    return `<button type="button" data-action="locate" data-arg="${f.id}:${b?.id || ''}">${icon(reason ? 'circle-alert' : 'corner-down-right')}<span>${esc(name)}<small>${esc(desc)}</small></span>${icon('chevron-right')}</button>`
  }
  const urgent = ({ reason }) => ['Unreachable block', 'Recursive reference'].includes(reason)
  const group = (label, rows) => (rows.length ? '<h3>' + label + '</h3>' + rows.map(row).join('') : '')
  const html = items[0]?.reason
    ? group('Needs attention', items.filter(urgent)) +
      group(
        'To finish',
        items.filter((item) => !urgent(item)),
      )
    : items.map(row).join('')
  modal(title, '<div class="locations">' + (html || '<p>No references found.</p>') + '</div>')
}
function chooseEndpoint() {
  const choices = flow.blocks.filter((b) =>
    source ? b.kind !== 'entry' && !(source === flow.entry && b.kind) : b.kind !== 'end',
  )
  modal(
    source ? 'Choose destination' : 'Choose source',
    '<input type="text" aria-label="Filter blocks" placeholder="Filter blocks"><div class="locations">' +
      choices
        .map((b) =>
          button(
            'pick',
            'crosshair',
            definition(b).name + (b.ref ? ' · ' + context(flow, b).summary : ''),
            'Choose block',
            b.id,
          ),
        )
        .join('') +
      '</div>',
  )
  const input = dialog.querySelector('input')
  input.oninput = () => {
    for (const b of dialog.querySelectorAll('.locations button'))
      b.hidden = !b.textContent.toLowerCase().includes(input.value.toLowerCase())
  }
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      dialog.querySelector('.locations button:not([hidden])')?.click()
    }
  }
}
function moveBy(dx, dy) {
  revealSelection = !inspector.inert && selected.size === 1
  commit(() => {
    flow.view = { ...view }
    for (const id of selected) {
      const b = blockById(id)
      if (b.kind) b.pinned = true
      b.x += Math.round(dx)
      b.y += Math.round(dy)
    }
  })
  canvas.focus()
}
let letters = localStorage.getItem('letters') !== 'off'
function shortcuts() {
  const rows = [
    ['Select', 'V'],
    ['Pan', 'H / Space + drag'],
    ['Add a block', 'B / Double-click canvas'],
    ['Draw an arrow', 'C / Drag a port'],
    ['Select multiple', 'Shift + click / Drag a box'],
    ['Select in Explorer', 'Shift + Enter'],
    ['Extract selected steps', 'Enter on canvas'],
    ['Follow blocks / arrows', '← → / ↑ ↓'],
    ['Move selection', 'Drag inside frame / Shift + arrows'],
    ['Open selection menu', 'Shift + F10'],
    ['Edit or open selection', 'Enter'],
    ['Open shared flow', '↗ or Enter on reference'],
    ['Edit name or condition', 'F2 or double-click text'],
    ['Save text / add description line', 'Enter / Shift + Enter'],
    ['Go back', 'Alt + ←'],
    ['Zoom', 'Wheel / + / −'],
    ['Fit to view', 'F'],
    ['Undo / redo', 'Ctrl + Z / Ctrl + Shift + Z'],
    ['Delete', 'Delete'],
    ['Search', '/'],
    ['Cancel', 'Esc'],
  ]
  modal(
    'Keyboard shortcuts',
    '<label><input type="checkbox" id="letters" ' +
      (letters ? 'checked' : '') +
      '> Single-key shortcuts</label>' +
      rows.map(([label, key]) => `<div class="shortcut">${label}<kbd>${key}</kbd></div>`).join(''),
  )
  $('#letters').onchange = (e) => {
    letters = e.target.checked
    localStorage.setItem('letters', letters ? 'on' : 'off')
  }
}

function review(mode) {
  editing.finish()
  openReview({
    mode,
    modal,
    project,
    flow,
    request,
    prepare: async () => {
      await flush()
      return key()
    },
    apply: async (base, operations, proposed) => {
      if (hasUnsavedChanges() || base.id !== workspace.id || base.revision !== workspace.revision)
        throw Error('This project changed. Open the preview again.')
      const result = await request('patch', { ...base, operations })
      snapshot()
      workspace.revision = result.revision
      workspace.project = project = proposed
      clearSelection()
      previousView = null
      render()
      if (operations.some((o) => o.op === 'layout' && (!o.flow || o.flow === flow.id))) {
        view = centeredView(fit(scene, canvas, true))
        updateView()
      }
      toast('Changes applied. Use Undo to restore the previous version.')
    },
  })
}

function openDescriptions(expand, control) {
  const blocks = flow.blocks.filter((b) => !b.kind && Boolean(b.expanded) !== expand)
  if (!blocks.length) return
  for (const b of blocks) {
    if (expand) b.expanded = true
    else delete b.expanded
  }
  const keyboard = control === document.activeElement
  changed()
  layoutFlow()
  selection()
  updateView()
  if (keyboard)
    $(expand ? '[data-action=collapseAll]' : '[data-action=expandAll]').focus({ preventScroll: true })
}

const actions = {
  expandAll: (_, control) => openDescriptions(true, control),
  collapseAll: (_, control) => openDescriptions(false, control),
  detailsPanel: () => (inspector.inert ? inspectSelection() : actions.closeInspector()),
  review: () => review('batch'),
  outline: () => review('text'),
  layout: () => review('layout'),
  recover: async () => {
    try {
      download(await request('recovery', { project }), '-draft')
      toast('Draft downloaded. Import it as a separate project.')
    } catch (error) {
      toast(error.message)
    }
  },
  follow: (id) => locate(flow.id, id, false),
  editPath: (id) => edit(blockById(id)),
  path: () => {
    if (!firstArrow(flow)) return toast('Add the first block to read a path.')
    closeInspector()
    localStorage.setItem('reader', (pathPreference = 'path'))
    setMode('select')
    $('#read-path .path-item button')?.focus()
  },
  canvas: () => {
    const fromPath = readingPath()
    localStorage.setItem('reader', (pathPreference = 'canvas'))
    displayPath()
    revealSelection = true
    if (fromPath && inspector.inert && (edge || selected.size === 1)) inspectSelection()
    selection()
    updateView()
  },
  read: () => {
    if (readingPath()) actions.canvas()
    const b = scene.find((b) => b.id === current()?.id) || scene.find((b) => b.id === focusedArrow()?.target)
    const center = b || visibleView()
    previousView = { ...view }
    camera(centeredView({ x: center.x, y: center.y, zoom: Math.max(1, view.zoom) }))
  },
  viewMenu: (_, b) =>
    popup(
      b,
      (inspector.inert && (edge || selected.size === 1)
        ? button('more', 'ellipsis', 'More actions for selection') + '<hr>'
        : '') +
      (readingPath()
        ? button('canvas', 'workflow', 'Show canvas')
        : button('path', 'list-tree', 'Read path') +
          button('fit', 'scan', 'Fit all') +
          button('read', 'zoom-in', 'Read selection') +
          (previousView ? button('previous', 'undo-2', 'Previous view') : '') +
          button('reset', 'crosshair', 'Reset zoom') +
          button('map', 'panel-top-open', mapVisible ? 'Hide minimap' : 'Show minimap')) +
        button('layout', 'network', 'Auto layout…') +
        button('checks', 'circle-check', 'Checks') +
        button('help', 'keyboard', 'Keyboard shortcuts'),
    ),
  previous: () => {
    camera(previousView)
    previousView = null
  },
  map: () => {
    mapVisible = !mapVisible
    updateView()
  },
  more: (_, b) => {
    const item = current()
    let html = button('read', 'zoom-in', 'Read selection')
    if (item) {
      if (!item.kind && selected.size === 1)
        html += button(
          'description',
          'chevron-down',
          item.expanded ? 'Collapse description' : 'Expand description',
          'Toggle description',
          item.id,
        )
      if (item.ref && selected.size === 1)
        html +=
          button('uses', 'link-2', 'Find all uses', 'Find all uses', item.ref) +
          button('copy', 'copy', 'Make this use independent…')
      else if (!item.kind && selected.size === 1) html += button('convert', 'layers', 'Convert to flow')
      if (selected.size === 1 && item.kind !== 'end' && firstArrow(flow))
        html += button(
          'keyboardConnect',
          'corner-down-right',
          item.kind ? 'Choose first block' : 'Connect to…',
        )
      if (selected.size === 1) html += button('move', 'crosshair', 'Move…')
    }
    if (canRemove())
      html +=
        '<hr>' +
        button('remove', 'trash-2', item?.ref && selected.size === 1 ? 'Remove this use' : 'Delete selection')
    popup(menu.contains(b) ? menuAnchor : b, html)
  },
  move: () => {
    if (readingPath()) actions.canvas()
    mode = 'move'
    canvas.dataset.mode = mode
    selection()
    canvas.focus()
  },
  choose: chooseEndpoint,
  keyboardConnect: () => {
    actions.start()
    chooseEndpoint()
  },
  pick: (id) => {
    if (source) connect(source, id)
    else {
      source = id
      selection()
      chooseEndpoint()
    }
  },
  keep: (id) =>
    commit(() => {
      delete flow.arrows.find((a) => a.id === id).auto
    }, true),
  openRef: (id) => openFlow(blockById(id).ref, id),
  findArrow: (arg) => {
    const [fid, id] = arg.split(':')
    locate(fid)
    actions.inspectArrow(id)
    if (!readingPath()) actions.read()
  },
  clearSearch: () => {
    $('#search').value = ''
    tree()
    $('#search').focus()
  },
  ancestors: (_, b) =>
    popup(
      b,
      project.trail
        .map((step, i) =>
          i >= project.trail.findLastIndex((s) => !s.via) && i < project.trail.length - 1
            ? button('crumb', 'layers', flows.get(step.flow).name, flows.get(step.flow).name, String(i))
            : '',
        )
        .join(''),
    ),

  theme: toggleTheme,
  reload: () => location.reload(),
  retry: () => flush().catch(() => {}),
  projects: (_, b) =>
    popup(
      b,
      '<h3>Projects</h3>' +
        workspace.projects
          .map((p) =>
            button(
              'switch',
              p.id === workspace.id ? 'check' : 'folder',
              p.id === workspace.id ? project.name : p.name,
              p.name,
              p.id,
            ),
          )
          .join('') +
        '<hr>' +
        button('new', 'plus', 'New project') +
        button('rename', 'pencil', 'Rename project') +
        '<hr>' +
        button('outline', 'file-text', 'Text outline…') +
        button('review', 'git-branch', 'Review changes…') +
        '<hr>' +
        button('import', 'download', 'Import project…') +
        button('export', 'upload', 'Export .flow') +
        '<hr>' +
        button('delete', 'trash-2', 'Delete project'),
    ),
  switch: (arg) => {
    if (+arg !== workspace.id) transfer('open', { id: +arg })
  },
  new: () => modal('New project', nameField('', 'Project name'), 'Create', (data) => transfer('new', data)),
  rename: () =>
    modal('Rename project', nameField(project.name, 'Project name'), 'Save', (data) =>
      commit(() => (project.name = data.name), true),
    ),
  delete: () =>
    modal(
      'Delete project?',
      `<p>Delete “${esc(project.name)}” and all its flows? This cannot be undone.</p>`,
      'Delete',
      () => transfer('delete'),
      true,
    ),
  import: () => $('#file').click(),
  export: () => transfer('export'),
  undo: () => history(undo, redo),
  redo: () => history(redo, undo),
  toggle: () => {
    frame.toggle($('header [data-action=toggle]').getAttribute('aria-expanded') !== 'true')
    resizeView()
  },
  expand: (arg) => {
    if (collapsed.has(arg)) collapsed.delete(arg)
    else collapsed.add(arg)
    tree()
  },
  visit: (arg) => {
    if (arg === flow.id && caller()) {
      project.trail.at(-1).view = readingPath() ? flow.view : { ...view }
      project.trail.push({ flow: arg, via: null, view: null })
      clearSelection()
      changed()
      render()
    }
    locate(arg)
  },
  locate: (arg) => locate(...arg.split(':')),
  crumb: (arg) => back(+arg),
  back: () => back(project.trail.length - 2),
  create: () => newFlow(false),
  createInsert: () => newFlow(true),
  flowMenu: (arg, b) =>
    popup(
      b,
      '<h3>' +
        plural(flows.get(arg).blocks.length, 'block') +
        ' · ' +
        plural(flows.get(arg).arrows.length, 'arrow') +
        '</h3>' +
        button(
          'editFlow',
          'pencil',
          arg === project.main ? 'Edit flow' : 'Edit shared details',
          'Edit flow',
          arg,
        ) +
        button('uses', 'link-2', 'Find all uses', 'Find all uses', arg) +
        (arg === project.main
          ? ''
          : button('reference', 'plus', 'Insert on canvas', 'Insert on canvas', arg) +
            button('deleteFlow', 'trash-2', 'Delete shared flow', 'Delete shared flow', arg)),
    ),
  editFlow: (arg) => edit(flows.get(arg)),
  uses: (arg) => showLocations(usesText(flows.get(arg)) + ' of ' + flows.get(arg).name, uses(project, arg)),
  deleteFlow: (arg) => {
    const refs = uses(project, arg).filter((item) => item.flow.id !== arg)
    if (refs.length) return showLocations('Remove these references first', refs)
    modal(
      'Delete flow?',
      `<p>Remove “${esc(flows.get(arg).name)}” from this project?</p>`,
      'Delete',
      () =>
        commit(() => {
          project.flows = project.flows.filter((f) => f.id !== arg)
          project.trail = project.trail.filter((s) => s.flow !== arg)
          if (!project.trail.length) project.trail.push({ flow: project.main, via: null, view: null })
          clearSelection()
        }),
      true,
    )
  },
  checks: () =>
    report.issues.length
      ? showLocations('Design checks', report.issues)
      : modal(
          'No issues found',
          '<p>All blocks are reachable and described. Every flow is in use, with no empty flows or recursive references.</p>',
        ),
  help: shortcuts,
  select: () => setMode('select'),
  hand: () => setMode('hand'),
  connect: () => setMode('connect'),
  start: () => {
    const b = current()
    setMode('connect')
    source = b.id
    selection()
  },
  add: (arg) => newBlock(arg ? JSON.parse(arg) : undefined),
  insert: (_, b) =>
    popup(
      b,
      '<h3>Use a shared flow</h3><p>Each use links to the same definition.</p>' +
        project.flows
          .filter((f) => f.id !== project.main)
          .map((f) => button('reference', 'layers', f.name, f.name, f.id))
          .join('') +
        button('createInsert', 'plus', 'Create and insert flow…'),
    ),
  reference: (arg) => commit(() => place({ ref: arg })),
  minus: () => zoom(view.zoom / 1.2),
  plus: () => zoom(view.zoom * 1.2),
  reset: () => zoom(1),
  fit: () => {
    if (readingPath()) actions.canvas()
    previousView = { ...view }
    camera(centeredView(fit(scene, canvas, true)))
  },
  closeInspector: () => {
    closeInspector()
    if (readingPath()) $('#read-path .path-item button')?.focus()
    else canvas.focus({ preventScroll: true })
  },
  inspectArrow: (arg) => {
    clearSelection()
    edge = arg
    revealSelection = true
    setMode('select')
    inspectSelection()
  },
  description: (arg) => {
    const b = blockById(arg)
    if (b.expanded) delete b.expanded
    else b.expanded = true
    changed()
    layoutFlow()
    selection()
    updateView()
    const control = $(`[data-block="${arg}"] .disclosure`)
    control.focus({ preventScroll: true })
    const body = control.closest('.node').querySelector('.inline-description')
    if (b.expanded) {
      const room = canvas.getBoundingClientRect().bottom - 16
      const overflow = body.getBoundingClientRect().bottom - room
      if (overflow > 0) {
        view = {
          ...view,
          y:
            view.y +
            Math.min(
              overflow,
              Math.max(0, control.getBoundingClientRect().top - canvas.getBoundingClientRect().top - 60),
            ) /
              view.zoom,
        }
        updateView()
      }
    }
  },
  edit: () => edit(),
  inside: (_, b) => {
    const item = blockById(b.closest('.node').dataset.block)
    openFlow(item.ref, item.id)
  },
  remove,
  convert: () => commit(() => convert(project, current())),
  copy: () => {
    const b = current()
    modal(
      'Make independent copy',
      nameField((definition(b).name + ' copy').slice(0, 200)) +
        '<p>Copy ' +
        esc(definition(b).name) +
        ' and its nested flows for ' +
        esc(context(flow, b).branch) +
        '. Other uses keep the original.</p>',
      'Make copy',
      (data) => commit(() => independent(project, b, data.name)),
    )
  },
  extract: () => {
    if (!extractionEntry(flow, selected)) {
      for (const a of flow.arrows) {
        if (!selected.has(a.source) && selected.has(a.target))
          $(`[data-block="${a.target}"]`).classList.add('invalid')
      }
      return toast(
        'Incoming arrows must reach one selected step. Include their common source or select fewer steps.',
      )
    }
    details(
      'Extract reusable flow',
      { name: '', icon: 'box' },
      'Extract',
      (data) =>
        commit(() => {
          const ref = extract(project, flow, selected, data)
          selected = new Set([ref.id])
        }),
      '<p>' +
        plural(selected.size, 'step') +
        ' · Starts with ' +
        esc(definition(blockById(extractionEntry(flow, selected))).name) +
        ' · ' +
        plural(
          flow.arrows.filter((a) => selected.has(a.source) && !selected.has(a.target)).length,
          'outgoing arrow',
        ) +
        '</p>' +
        scope(flow),
    )
  },
  close: () => dialog.close(),
}
document.addEventListener('pointerdown', (e) => {
  if (!menu.contains(e.target)) dismissMenu()
})
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]')
  if (!b || b.disabled || busy || (!project && b.dataset.action !== 'reload')) return
  editing.finish()
  e.preventDefault()
  dismissMenu(true)
  if (dialog.open && b.dataset.action === 'uses') {
    const info = dialog.querySelector('.inline-uses')
    if (info) {
      info.remove()
      return
    }
    b.closest('.scope').insertAdjacentHTML(
      'afterend',
      '<div class="inline-uses">' +
        uses(project, b.dataset.arg)
          .map(({ flow: f, block }) => '<p>' + esc(f.name + ' · ' + context(f, block).summary) + '</p>')
          .join('') +
        '</div>',
    )
    return
  }
  if (dialog.open) dialog.close()
  if (b.dataset.action === 'locate' && e.shiftKey && b.closest('#tree')) {
    const [fid, id] = b.dataset.arg.split(':')
    if (fid === flow.id && !blockById(id).kind) {
      if (readingPath()) actions.canvas()
      if (current()?.kind) clearSelection()
      edge = null
      if (selected.has(id)) selected.delete(id)
      else selected.add(id)
      selection()
      return
    }
  }
  if (b.dataset.action === 'connect' && e.detail === 0 && selected.size === 1 && current().kind !== 'end')
    actions.start()
  else actions[b.dataset.action](b.dataset.arg, b)
  if (b.dataset.action === 'connect' || b.dataset.action === 'start') $('#hint button')?.focus()
  if (b.dataset.action === 'openRef' || b.dataset.action === 'inside' || b.dataset.action === 'back') {
    const target = readingPath() ? $('#read-path .path-item button') : canvas
    target?.focus({ preventScroll: true })
  }
})
$('#search').oninput = tree

function worldPoint(e) {
  const rect = canvas.getBoundingClientRect()
  const center = origin()
  return {
    x: view.x + (e.clientX - rect.left - center.x) / view.zoom,
    y: view.y + (e.clientY - rect.top - center.y) / view.zoom,
  }
}
function connect(from, to) {
  if (blockById(from).kind === 'end' || to === flow.entry || (from === flow.entry && blockById(to).kind)) {
    setMode('select')
    return toast('Connect Entry to a step, or a step to End.')
  }
  const apply = (data) =>
    commit(() => {
      const arrow = connectBlocks(flow, from, to)
      if (data) {
        arrow.label = data.label
        if (data.description) arrow.description = data.description
      }
      clearSelection()
      edge = arrow.id
    })
  if (from === flow.entry) return apply()
  setMode('select')
  const a = scene.find((b) => b.id === from),
    b = scene.find((b) => b.id === to)
  $('#draft').setAttribute('d', a === b ? `M${a.x} ${a.y}h150v-95h-150Z` : `M${a.x} ${a.y} L${b.x} ${b.y}`)
  const replaces = flow.arrows.some((a) => a.source === from && a.auto)
  modal(
    'Add arrow',
    scope(flow) +
      '<p class="arrow-endpoints" dir="auto">' +
      esc(definition(blockById(from)).name + ' → ' + definition(blockById(to)).name) +
      '</p>' +
      (replaces ? '<p>This replaces the automatic exit to End.</p>' : '') +
      '<label class="detail-field">Condition (optional)<input type="text" dir="auto" name="label" placeholder="e.g. File is valid"></label>' +
      descriptionField(),
    'Add arrow',
    apply,
  )
  dialog.addEventListener('close', () => $('#draft')?.removeAttribute('d'), { once: true })
}
canvas.addEventListener('pointerover', (e) => {
  if (!view || view.zoom >= 0.9 || drag) return
  const node = e.target.closest('[data-block]')
  const arrow = e.target.closest('[data-edge]')
  if (node) showPreview(definition(blockById(node.dataset.block)).name)
  else if (arrow) showPreview(arrowName(flow.arrows.find((a) => a.id === arrow.dataset.edge)))
  else showPreview()
})
canvas.addEventListener('pointerleave', () => showPreview())
canvas.addEventListener('focusin', (e) => {
  // Pointer focus happens between down and up. Moving the graph here would
  // move the disclosure or Open button out from under the pointer mid-click.
  if (canvas.classList.contains('pointer')) return
  const node = e.target.closest('[data-block]')
  if (!node) return
  const b = scene.find((b) => b.id === node.dataset.block)
  if (!b) return
  const rect = e.target.getBoundingClientRect(),
    area = canvas.getBoundingClientRect()
  if (
    rect.left < area.left + 4 ||
    rect.right > area.right - 4 ||
    rect.top < area.top + 64 ||
    rect.bottom > area.bottom - 110
  ) {
    canvas.scrollTop = canvas.scrollLeft = 0
    view = centeredView({ x: b.x, y: b.y, zoom: view.zoom })
    updateView()
  }
  if (view.zoom < 0.9) showPreview(definition(b).name)
})
function pointerStart(e) {
  return { x: e.clientX, y: e.clientY, point: worldPoint(e), view: { ...view }, pointer: e.pointerId }
}
canvas.oncontextmenu = (e) => {
  if (!flow || busy || e.target.closest('input,textarea')) return
  e.preventDefault()
  if (drag) return
  clearTimeout(inspectionTimer)
  const point = worldPoint(e)
  // A right-click on a card should never stack another block on top of it.
  const placement = e.target.closest('[data-block]') ? pointForBlock(W, point) : point
  menu.innerHTML =
    button('back', 'arrow-left', 'Go back') +
    button('add', 'square-plus', 'Create block', 'Create block', JSON.stringify(placement))
  menu.querySelector('[data-action=back]').disabled = project.trail.length < 2
  showMenu(canvas, new DOMRect(e.clientX, e.clientY))
}
$('#selection').onpointerdown = (e) => {
  if (drag || e.button !== 0 || !e.target.closest('[data-action=move]')) return
  drag = { ...pointerStart(e), type: 'move' }
}
canvas.onpointerdown = (e) => {
  canvas.classList.add('pointer')
  if (e.target.closest('button,input,textarea') || e.button > 1 || drag || !flow) return
  if (mode === 'move') {
    const pos = worldPoint(e)
    const anchor = selected.size > 1 ? selectionBounds() : current()
    moveBy(pos.x - anchor.x, pos.y - anchor.y)
    return
  }
  clearTimeout(inspectionTimer)
  const additive = e.shiftKey || e.ctrlKey || e.metaKey
  if (
    mode === 'select' &&
    !space &&
    !additive &&
    e.button === 0 &&
    e.target.closest('.inline-description') &&
    !e.target.closest('.multiple .node.selected')
  ) {
    edge = null
    selected = new Set([e.target.closest('.node').dataset.block])
    selection()
    queueInspection()
    return
  }
  e.preventDefault()
  canvas.focus({ preventScroll: true })
  const node = e.target.closest('.node'),
    bid = node?.dataset.block,
    kind = bid && blockById(bid).kind
  const arrow = e.target.closest('[data-edge]')
  const start = pointerStart(e)
  if (space || mode === 'hand' || e.button === 1) {
    drag = { ...start, type: 'pan' }
    canvas.classList.add('panning')
  } else if (e.target.id === 'group-frame' && !additive) {
    drag = { ...start, type: 'move' }
  } else if (mode === 'connect' && bid && source) {
    return connect(source, bid)
  } else if (kind === 'end' && mode === 'connect') {
    return toast('Choose a starting block. End only accepts incoming arrows.')
  } else if (bid && kind !== 'end' && (e.target.closest('.port') || mode === 'connect')) {
    clearSelection()
    source = bid
    drag = { ...start, type: 'arrow' }
    selection()
  } else if (bid) {
    edge = null
    if (kind || current()?.kind) selected = new Set([bid])
    else if (additive) {
      // A modifier-click removes a member. Dragging it keeps the group intact.
      if (selected.has(bid)) start.toggleOff = bid
      else selected.add(bid)
    } else if (!selected.has(bid)) selected = new Set([bid])
    selection()
    drag = { ...start, type: 'move' }
  } else if (arrow) {
    // Keep the target mounted for the browser's double-click event.
    if (edge === arrow.dataset.edge) return queueInspection()
    clearSelection()
    edge = arrow.dataset.edge
    setMode('select')
    queueInspection()
  } else {
    if (mode === 'connect') {
      setMode('select')
      return
    }
    if (!additive || current()?.kind) clearSelection()
    drag = { ...start, type: 'box', before: new Set(selected) }
    selection()
  }
}
window.addEventListener('pointermove', (e) => {
  if (!drag || drag.pointer !== e.pointerId) return
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y
  if (!drag.moved && Math.hypot(dx, dy) < 4) return
  const { x, y } = worldPoint(e)
  if (drag.type === 'pan') {
    camera({ ...view, x: drag.view.x - dx / view.zoom, y: drag.view.y - dy / view.zoom })
  } else if (drag.type === 'move') {
    if (!drag.moved) {
      canvas.setPointerCapture(e.pointerId)
      canvas.classList.add('moving')
      $('#selection').hidden = true
      $('#preview').hidden = true
    }
    // Preview on copies. The project, autosave and undo see only the drop.
    drag.dx = Math.round(dx / drag.view.zoom)
    drag.dy = Math.round(dy / drag.view.zoom)
    const blocks = flow.blocks.map((b) => {
      if (!selected.has(b.id)) return b.kind ? { ...b } : b
      const copy = { ...b, x: b.x + drag.dx, y: b.y + drag.dy }
      if (b.kind) copy.pinned = true
      return copy
    })
    positionTerminals(flow, blocks)
    scene = layoutCards({ ...flow, blocks })
    drawWires()
    highlight()
    positionSelection()
    if (mapVisible) minimap(scene, visibleView(), canvas)
  } else if (drag.type === 'arrow') {
    if (!drag.moved) canvas.setPointerCapture(e.pointerId)
    $('#draft').setAttribute('d', `M${drag.point.x} ${drag.point.y} L${x} ${y}`)
  } else {
    const rect = canvas.getBoundingClientRect()
    const box = $('#marquee')
    box.hidden = false
    box.style.cssText =
      locationStyle(Math.min(e.clientX, drag.x) - rect.left, Math.min(e.clientY, drag.y) - rect.top) +
      `;width:${Math.abs(dx)}px;height:${Math.abs(dy)}px`
    selected = new Set(drag.before)
    for (const b of scene) {
      if (b.kind) continue
      if (
        b.x + width(b) / 2 >= Math.min(x, drag.point.x) &&
        b.x - width(b) / 2 <= Math.max(x, drag.point.x) &&
        b.y + height(b) / 2 + b.extra >= Math.min(y, drag.point.y) &&
        b.y - height(b) / 2 <= Math.max(y, drag.point.y)
      )
        selected.add(b.id)
    }
    selection()
    $('#selection').hidden = true
  }
  drag.moved = true
})
function endDrag(e) {
  if (!drag || (e && drag.pointer !== e.pointerId)) return
  const { type, moved, dx, dy, toggleOff, pointer } = drag
  drag = null
  if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer)
  canvas.classList.remove('panning', 'moving')
  $('#marquee').hidden = true
  if (type === 'move' && moved) {
    if (e?.type === 'pointerup' && (dx || dy)) moveBy(dx, dy)
    else {
      scene = layoutCards(flow)
      selection()
      updateView()
    }
  } else if (type === 'move' && e?.type === 'pointerup') {
    if (toggleOff) {
      selected.delete(toggleOff)
      selection()
    } else if (selected.size === 1) queueInspection()
  } else if (type === 'arrow') {
    // Selection changes reuse the wire SVG. Clear the drag line before
    // connect() draws its own preview for a valid destination.
    $('#draft').removeAttribute('d')
    const target =
      e?.type === 'pointerup' && document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-block]')
    if (target && moved) connect(source, target.dataset.block)
    else if (moved || mode !== 'connect' || e?.type !== 'pointerup') setMode('select')
    else selection()
  } else if (type === 'box' && moved) selection()
}
window.addEventListener('pointerup', endDrag)
window.addEventListener('pointercancel', endDrag)
window.addEventListener('blur', () => {
  endDrag()
  dismissMenu()
  space = false
  canvas.classList.remove('space')
})
canvas.ondblclick = (e) => {
  if (
    mode !== 'select' ||
    e.target.closest('button,.port,input,textarea') ||
    space ||
    e.shiftKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.button !== 0
  )
    return
  const node = e.target.closest('.node')
  if (node) {
    const b = blockById(node.dataset.block)
    const field = e.target.closest('[data-field]')?.dataset.field
    if (!b.kind && field && selected.size === 1 && current() === b) beginInline(field)
  } else if (e.target === canvas) newBlock(worldPoint(e))
  else if (edge && e.target.closest('[data-edge]')?.dataset.edge === edge) beginInline('label', worldPoint(e))
}
canvas.addEventListener(
  'wheel',
  (e) => {
    if (e.target.closest('input,textarea')) return
    dismissMenu()
    const text = e.target.closest('.inline-description')
    if (text && text.scrollHeight > text.clientHeight && !e.ctrlKey) return
    e.preventDefault()
    if (drag || !flow) return
    zoom(view.zoom * Math.exp(-clamp(e.deltaY, -120, 120) * 0.0018), worldPoint(e))
  },
  { passive: false },
)

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing) return
  canvas.classList.remove('pointer')
  if (dialog.open && e.key === 'Escape' && $('#picker:not([hidden])')) {
    e.preventDefault()
    $('#change-op').click()
    return
  }
  if ((drag?.type === 'move' || drag?.type === 'arrow') && e.key === 'Escape') {
    e.preventDefault()
    endDrag()
    return
  }
  if (busy || dialog.open || !project || drag) return
  if (!menu.hidden) {
    const choices = [...menu.querySelectorAll('button:enabled')]
    if (e.key === 'Escape') {
      e.preventDefault()
      dismissMenu(true)
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      choices[
        (choices.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
      ].focus()
    }
    if (e.key === 'Tab') dismissMenu(true)
    return
  }
  if (e.target.matches('input,textarea')) {
    if (e.key === 'Escape' && e.target.id === 'search') {
      $('#search').value = ''
      e.target.blur()
      tree()
    }
    return
  }
  const k = e.key.toLowerCase()
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z' || k === 'y') {
      e.preventDefault()
      ;(k === 'y' || e.shiftKey ? actions.redo : actions.undo)()
    }
    return
  }
  if (e.altKey && k === 'arrowleft') {
    e.preventDefault()
    actions.back()
    return
  }
  if (e.altKey) return
  if (e.target === canvas && e.key === 'Tab' && e.shiftKey === false && !inspector.inert) {
    e.preventDefault()
    const field = $('#inspector .detail-field input') || $('#inspector [data-action=more]')
    field.focus()
    return
  }
  if (!letters && k.length === 1 && k !== ' ') return
  if (k === 'backspace' || k === 'delete') {
    if (!e.target.closest('#canvas,#inspector,#selection,#tree,#read-path') && e.target !== document.body)
      return
  }
  if (e.target === canvas && e.key.startsWith('Arrow')) {
    e.preventDefault()
    const dx = Number(k === 'arrowright') - Number(k === 'arrowleft'),
      dy = Number(k === 'arrowdown') - Number(k === 'arrowup')
    if (e.shiftKey && selected.size) {
      moveBy(dx * 10, dy * 10)
      return
    }
    const a = focusedArrow()
    if (mode === 'connect' || mode === 'move') return
    if (a && dx) locate(flow.id, dx > 0 ? a.target : a.source)
    else if (!current() && !a) locate(flow.id, flow.entry)
    else {
      const b = current() || blockById(a.source)
      const { incoming, outgoing } = connections(flow).get(b.id)
      const options = dx < 0 ? incoming : outgoing
      const base = options.indexOf(a)
      const next =
        options[
          base < 0
            ? dy === -1
              ? options.length - 1
              : 0
            : (base + (dy || 1) + options.length) % options.length
        ]
      if (next) {
        actions.inspectArrow(next.id)
        $('#status').textContent = arrowName(next)
      }
    }
    canvas.focus({ preventScroll: true })
    return
  }
  if (k === 'f2' && mode === 'select' && (edge || (selected.size === 1 && !current().kind))) {
    e.preventDefault()
    beginInline(edge ? 'label' : 'name')
    return
  }
  if (k === 'f10' && e.shiftKey && (edge || current())) {
    e.preventDefault()
    const anchor = inspector.inert
      ? $('#selection:not([hidden]) [data-action=more]')
      : $('#inspector [data-action=more]')
    const viewMenu = $(readingPath() ? '#views [data-action=viewMenu]' : '#zoom [data-action=viewMenu]')
    actions.more('', anchor || viewMenu)
    return
  }
  if (e.shiftKey && k === 'enter' && e.target.closest('#tree [data-action=locate]')) {
    e.preventDefault()
    e.target.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    return
  }
  if ((k === 'enter' || k === ' ') && e.target.closest('button')) return
  const fn = {
    v: actions.select,
    h: actions.hand,
    c: () => {
      if (selected.size === 1 && current().kind !== 'end') actions.start()
      else actions.connect()
      $('#hint button').focus()
    },
    b: actions.add,
    f: actions.fit,
    delete: remove,
    backspace: remove,
    enter: () => {
      if (selected.size > 1) return actions.extract()
      if (current()?.ref) {
        actions.openRef(current().id)
        canvas.focus({ preventScroll: true })
      } else if (current()?.kind) inspectSelection()
      else if (edge || selected.size === 1) beginInline(edge ? 'label' : 'name')
    },
    '+': actions.plus,
    '=': actions.plus,
    '-': actions.minus,
    0: actions.reset,
    '?': shortcuts,
    '/': () => {
      frame.toggle(true)
      $('#search').focus()
    },
    ' ': () => {
      space = true
      canvas.classList.add('space')
    },
    escape: () => {
      if (document.body.classList.contains('show')) {
        frame.toggle(false)
        return
      }
      clearSelection()
      setMode('select')
    },
  }[k]
  if (fn) {
    e.preventDefault()
    if (!e.repeat || k === '+' || k === '-') {
      menu.hidden = true
      fn()
    }
  }
})
document.addEventListener('keyup', (e) => {
  if (e.key === ' ') {
    space = false
    canvas.classList.remove('space')
  }
})
Promise.allSettled([document.fonts.load('670 16px Roboto'), document.fonts.load('400 14px Roboto')]).then(
  () => transfer('workspace'),
)
