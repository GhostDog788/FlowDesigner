import {
  icons,
  makeFlow,
  makeArrow,
  uses,
  addBlock,
  removeBlocks,
  convert,
  extractionEntry,
  extract,
  independent,
  analyze,
} from './model.js'
import {
  $,
  esc,
  icon,
  glyph,
  clamp,
  W,
  H,
  locationStyle,
  fit,
  cards,
  wires,
  minimap,
  bounds,
} from './diagram.js'

const canvas = $('#canvas'),
  dialog = $('dialog'),
  menu = $('#menu')
for (const el of document.querySelectorAll('[data-icon]'))
  el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon))
const button = (action, symbol, label = '', title = label, arg = '') =>
  `<button data-action="${action}" data-arg="${arg}" title="${esc(title)}" class="${label ? '' : 'icon'}">${icon(symbol)}${esc(label)}</button>`
let workspace, project, flow, flows, view, report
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
const blockById = (key) => flow.blocks.find((b) => b.id === key)
const current = () => blockById(selected.values().next().value)
const definition = (block) => (block.ref ? flows.get(block.ref) : block)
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
  if (!response.ok) throw Error((await response.json()).error)
  return route === 'export' ? response.blob() : response.json()
}

const key = () => ({ id: workspace.id, revision: workspace.revision })
function changed(delay = 0) {
  dirty = true
  $('#status').textContent = 'Saving…'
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
        $('#status').innerHTML = '<button data-action="retry">Save failed · Retry</button>'
        toast(error.message)
        throw error
      }
    }
    saved()
  })().finally(() => (saving = null))
  return saving
}

function saved() {
  $('#status').innerHTML = icon('cloud-check', 16) + 'Saved'
}
window.addEventListener('beforeunload', (e) => {
  if (dirty || saving) {
    e.preventDefault()
    e.returnValue = true
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flush().catch(() => {})
})

async function transfer(action, value) {
  if (busy) return
  busy = true
  $('main').inert = true
  try {
    await flush()
    const result = await request(action, action === 'workspace' ? undefined : (value ?? key()))
    if (action === 'export') {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(result)
      a.download = project.name.replace(/[<>:"/\\|?*]/g, '_') + '.flow'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      return
    }
    workspace = result
    project = result.project
    selected.clear()
    collapsed.clear()
    undo = []
    redo = []
    edge = null
    $('#search').value = ''
    saved()
    render()
    if (action === 'import') toast('Imported as a new project')
  } catch (error) {
    toast(error.message)
    if (!workspace) $('#status').innerHTML = '<button data-action="reload">Unable to open · Reload</button>'
  } finally {
    busy = false
    $('main').inert = false
  }
}
$('#file').onchange = (e) => {
  const file = e.target.files[0]
  if (file) transfer('import', file)
  e.target.value = ''
}

function snapshot() {
  undo.push(structuredClone(project))
  if (undo.length > historyLimit) undo.shift()
  redo = []
}
function commit(edit) {
  snapshot()
  edit()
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
  to.push(project)
  project = from.pop()
  clearSelection()
  changed()
  render()
}

function tree() {
  const search = $('#search').value.trim().toLowerCase()
  const main = flows.get(project.main)
  const group = (f) => {
    const active = flow === f,
      matched = f.name.toLowerCase().includes(search)
    const blocks = f.blocks.filter((b) => {
      const d = definition(b)
      return !search || (d.name + ' ' + d.description).toLowerCase().includes(search)
    })
    if (!matched && !blocks.length && !f.description.toLowerCase().includes(search)) return ''
    const expanded = search ? !!blocks.length : active ? !collapsed.has(f.id) : collapsed.has(f.id)
    return `<div class="tree-row ${active ? 'active' : ''}">
      <button data-action="expand" data-arg="${f.id}" title="${expanded ? 'Collapse' : 'Expand'}">${icon(expanded ? 'chevron-down' : 'chevron-right', 15)}</button>
      <button data-action="visit" data-arg="${f.id}" title="${esc(f.name)}">${icon(f === main ? 'workflow' : 'layers', 17)}
      <span>${esc(f.name)}</span>${f === main ? '' : `<small title="References">${report.counts.get(f.id) || 0}</small>`}</button>
      <button data-action="flowMenu" data-arg="${f.id}" title="Flow options">${icon('ellipsis')}</button></div>
      ${
        expanded
          ? `<div class="children">${blocks
              .map(
                (
                  b,
                ) => `<button data-action="locate" data-arg="${f.id}:${b.id}" class="${active && selected.has(b.id) ? 'highlight' : ''}" title="${esc(definition(b).name)}">
        ${glyph(definition(b), 15)}<span>${esc(definition(b).name)}</span>${b.ref ? icon('arrow-up-right', 14) : ''}</button>`,
              )
              .join('')}</div>`
          : ''
      }`
  }
  const root = group(main)
  const library = project.flows
    .filter((f) => f !== main)
    .map(group)
    .join('')
  $('#tree').innerHTML =
    (root ? `<h3>Project</h3>${root}` : '') +
    (library || !search
      ? `<h3>Reusable flows${button('create', 'plus', '', 'New reusable flow')}</h3>${library || '<p>Create a flow to use in multiple places.</p>'}`
      : '') +
    (!root && !library && search ? '<p>No results found.</p>' : '')
}

function render() {
  flows = new Map(project.flows.map((f) => [f.id, f]))
  flow = flows.get(project.trail.at(-1).flow)
  view = flow.view ?? fit(flow.blocks)
  report = analyze(project)
  const n = report.issues.length
  $('#checks').innerHTML =
    icon(n ? 'circle-alert' : 'circle-check') +
    (n ? `${n} design issue${n === 1 ? '' : 's'}` : 'No issues') +
    icon('chevron-right', 15)
  $('#checks').className = n ? 'warning' : ''
  $('#project').innerHTML =
    icon('folder', 18) + '<span>' + esc(project.name) + '</span>' + icon('chevron-down', 15)
  document.title = project.name + ' · Flow Designer'
  $('[data-action=undo]').disabled = !undo.length
  $('[data-action=redo]').disabled = !redo.length
  $('#trail').innerHTML =
    button('toggle', 'panel-left', '', 'Show explorer') +
    (project.trail.length > 1 ? button('back', 'arrow-left', '', 'Go back') : '') +
    '<div>' +
    project.trail
      .map(
        (s, i) =>
          `<button data-action="crumb" data-arg="${i}" title="${esc(flows.get(s.flow).name)}">${icon(s.flow === project.main ? 'workflow' : 'layers')}${esc(flows.get(s.flow).name)}</button>`,
      )
      .join(icon('chevron-right', 14)) +
    '</div>' +
    button('flowMenu', 'ellipsis', '', 'Flow options', flow.id)
  $('#trail div').scrollLeft = $('#trail div').scrollWidth
  const count = (items, label) => items.length + ' ' + label + (items.length === 1 ? '' : 's')
  $('#count').textContent = count(flow.blocks, 'block') + '  ·  ' + count(flow.arrows, 'arrow')
  $('#empty').hidden = !!flow.blocks.length
  $('#empty').innerHTML =
    icon('workflow', 36) +
    '<h2>Start this flow</h2><p>The first block becomes your entry point.</p>' +
    button('add', 'plus', 'Add block') +
    button('insert', 'layers', 'Use a flow')
  cards(flow, definition)
  setMode('select')
  updateView()
}

function updateView() {
  const { x, y, zoom: z } = view
  const dx = canvas.clientWidth / 2 - x * z,
    dy = canvas.clientHeight / 2 - y * z
  $('#world').style.transform = `translate(${dx}px,${dy}px) scale(${z})`
  canvas.style.backgroundPosition = `${dx}px ${dy}px`
  const gap = 22 * z * (z < 0.45 ? 4 : z < 0.75 ? 2 : 1)
  canvas.style.backgroundSize = `${gap}px ${gap}px`
  $('[data-action=reset]').textContent = Math.round(z * 100) + '%'
  minimap(flow.blocks, view, canvas)
  positionSelection()
}
function camera(next) {
  flow.view = view = next
  updateView()
  changed(220)
}
function zoom(factor, anchor = view) {
  const z = clamp(factor, 0.05, 4)
  camera({
    zoom: z,
    x: anchor.x + ((view.x - anchor.x) * view.zoom) / z,
    y: anchor.y + ((view.y - anchor.y) * view.zoom) / z,
  })
}
new ResizeObserver(() => {
  if (flow) {
    if (!flow.view) view = fit(flow.blocks)
    updateView()
  }
}).observe(canvas)
$('#map').addEventListener('navigate', (e) => camera({ ...view, ...e.detail }))

function openFlow(fid, via = null) {
  if (fid === flow.id && !via) return
  if (via && project.trail.some((s) => s.flow === fid)) toast('Recursive reference in this path')
  project.trail.at(-1).view = { ...view }
  project.trail.push({ flow: fid, via, view: null })
  clearSelection()
  collapsed.clear()
  changed()
  render()
}
function back(index) {
  if (index < 0 || index >= project.trail.length - 1) return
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
function locate(fid, bid) {
  openFlow(fid)
  if (bid) {
    const { x, y } = blockById(bid)
    selected = new Set([bid])
    edge = null
    camera({ x, y, zoom: Math.max(view.zoom, 0.85) })
    setMode('select')
  }
  if (matchMedia('(max-width:760px)').matches) document.body.classList.remove('show')
}

function clearSelection() {
  selected.clear()
  edge = null
  source = null
}
function setMode(next) {
  source = null
  canvas.dataset.mode = mode = next
  for (const b of document.querySelectorAll('#tools button'))
    b.classList.toggle('active', b.dataset.action === mode)
  if (mode !== 'select') clearSelection()
  selection()
}
function selection() {
  tree()
  wires(flow, edge)
  for (const node of document.querySelectorAll('.node')) {
    node.classList.toggle('selected', selected.has(node.dataset.block))
    node.classList.toggle('source', node.dataset.block === source)
  }
  $('#hint').hidden = mode !== 'connect'
  $('#hint').textContent =
    (source ? 'Choose the destination' : 'Choose the starting block') + ' · Esc to cancel'
  const bar = $('#selection'),
    b = current()
  bar.hidden = !edge && !selected.size
  if (bar.hidden) return
  let items = ''
  if (edge) items = button('edit', 'pencil', 'Edit arrow')
  else if (selected.size > 1) items = button('extract', 'group', 'Extract flow')
  else {
    items = button('edit', 'pencil', 'Edit') + button('start', 'move-up-right', '', 'Draw arrow from here')
    if (b.ref)
      items +=
        button('copy', 'copy', '', 'Make independent copy') +
        button('uses', 'link-2', '', 'Find all uses', b.ref)
    else items += button('convert', 'layers', '', 'Convert to flow')
    if (flow.entry !== b.id) items += button('entry', 'play', '', 'Set as entry point')
  }
  bar.innerHTML = items + '<i></i>' + button('remove', 'trash-2', '', 'Delete')
  positionSelection()
}
function positionSelection() {
  const bar = $('#selection')
  if (bar.hidden) return
  const rect = canvas.getBoundingClientRect()
  let x = rect.width / 2,
    y = 66
  if (selected.size) {
    const box = bounds(flow.blocks.filter((b) => selected.has(b.id)))
    x += (box.x - view.x) * view.zoom
    y = rect.height / 2 + (box.t - view.y) * view.zoom - 58 - (selected.has(flow.entry) ? 31 * view.zoom : 0)
    if (y < 56) y = rect.height / 2 + (box.b - view.y) * view.zoom + 12
  }
  bar.style.left = clamp(x - bar.offsetWidth / 2, 8, rect.width - bar.offsetWidth - 8) + 'px'
  bar.style.top = clamp(y, 56, rect.height - 142) + 'px'
}

function popup(anchor, html) {
  const r = anchor.getBoundingClientRect()
  menu.innerHTML = html
  menu.hidden = false
  menu.style.left = clamp(r.left, 8, innerWidth - menu.offsetWidth - 8) + 'px'
  menu.style.top =
    (r.bottom + menu.offsetHeight + 10 > innerHeight
      ? Math.max(8, r.top - menu.offsetHeight - 6)
      : r.bottom + 6) + 'px'
}
function modal(title, body, submit, apply, destructive = false) {
  dialog.innerHTML = `<form><div class="heading"><h2>${esc(title)}</h2>${button('close', 'x', '', 'Close')}</div>
    ${body}${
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
function nameField(name = '', label = 'Name') {
  return `<label>${label}<input type="text" required name="name" maxlength="200" pattern=".*\\S.*" autocomplete="off" value="${esc(name)}"></label>`
}
function details(title, initial, submit, apply, note = '') {
  modal(
    title,
    note +
      nameField(initial.name) +
      `
    <label>Description<textarea name="description" rows="4" placeholder="Describe what happens here…">${esc(initial.description ?? '')}</textarea></label>
    <fieldset><legend>Icon</legend>${icons.map((i) => `<label title="${i}"><input type="radio" name="icon" value="${i}" ${i === initial.icon ? 'checked' : ''}>${glyph({ icon: i })}</label>`).join('')}</fieldset>`,
    submit,
    apply,
  )
}
function pointForBlock() {
  // Prefer open space near the center of the current view.
  let candidate = { x: view.x, y: view.y }
  const free = ({ x, y }) =>
    flow.blocks.every((b) => Math.abs(b.x - x) > W + 20 || Math.abs(b.y - y) > H + 30)
  for (let d = 0; !free(candidate); d++) {
    const radius = 1 + Math.floor(d / 4)
    const [x, y] = [
      [0, -1],
      [0, 1],
      [1, 0],
      [-1, 0],
    ][d % 4]
    candidate = { x: view.x + x * radius * 270, y: view.y + y * radius * 158 }
  }
  return candidate
}
function place(item, point = pointForBlock()) {
  clearSelection()
  const b = addBlock(flow, item, point)
  selected.add(b.id)
  if (
    flow.view &&
    (Math.abs(view.x - b.x) + W / 2 > canvas.clientWidth / 2 / view.zoom ||
      Math.abs(view.y - b.y) + H / 2 > canvas.clientHeight / 2 / view.zoom)
  )
    flow.view = fit(flow.blocks)
}
function newBlock(point) {
  details('Add block', { name: '', icon: 'box' }, 'Add block', (data) => commit(() => place(data, point)))
}
function newFlow(insert) {
  details('New reusable flow', { name: '', icon: 'layers' }, 'Create flow', (data) => {
    const f = makeFlow(data)
    commit(() => {
      project.flows.push(f)
      if (insert) place({ ref: f.id })
    })
    if (!insert) openFlow(f.id)
  })
}
function edit(item) {
  if (edge && !item) {
    const a = focusedArrow()
    modal(
      'Edit arrow',
      `<p>${esc(definition(blockById(a.source)).name)} → ${esc(definition(blockById(a.target)).name)}</p>
      <label>Label<input type="text" name="label" value="${esc(a.label)}" placeholder="When does this happen?"></label>`,
      'Save',
      (data) => commit(() => (a.label = data.label)),
    )
    return
  }
  const d = item ?? definition(current())
  const shared = flows.get(d.id) === d
  details(
    shared ? 'Edit flow' : 'Edit block',
    d,
    'Save',
    (data) => commit(() => Object.assign(d, data)),
    shared && report.counts.has(d.id) ? '<p>Changes apply to every reference to this flow.</p>' : '',
  )
}
function remove() {
  if (!edge && !selected.size) return
  commit(() => {
    if (edge) flow.arrows = flow.arrows.filter((a) => a.id !== edge)
    else removeBlocks(flow, selected)
    clearSelection()
  })
}
function showLocations(title, items) {
  modal(
    title,
    `<div class="locations">${
      items
        .map(({ flow: f, block: b, reason }) => {
          const name = b ? definition(b).name : f.name
          const detail = reason
            ? reason + (b ? ' · ' + f.name : '')
            : f.name + ' · Block ' + (f.blocks.indexOf(b) + 1)
          return `<button type="button" data-action="locate" data-arg="${f.id}:${b?.id ?? ''}">${icon(reason ? 'circle-alert' : 'corner-down-right')}<span>${esc(name)}<small>${esc(detail)}</small></span>${icon('chevron-right')}</button>`
        })
        .join('') || '<p>No references found.</p>'
    }</div>`,
  )
}
function shortcuts() {
  const rows = [
    ['Select', 'V'],
    ['Pan', 'H / Space + drag'],
    ['Add a block', 'B / Double-click canvas'],
    ['Draw an arrow', 'C / Drag a port'],
    ['Select multiple', 'Shift + click / Drag a box'],
    ['Edit selection', 'Enter'],
    ['Open flow', 'Double-click reference'],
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
    rows.map(([label, key]) => `<div class="shortcut">${label}<kbd>${key}</kbd></div>`).join(''),
  )
}

const actions = {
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
        button('delete', 'trash-2', 'Delete project'),
    ),
  switch: (arg) => {
    if (+arg !== workspace.id) transfer('open', { id: +arg })
  },
  new: () => modal('New project', nameField('', 'Project name'), 'Create', (data) => transfer('new', data)),
  rename: () =>
    modal('Rename project', nameField(project.name, 'Project name'), 'Save', (data) =>
      commit(() => (project.name = data.name)),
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
  toggle: () => document.body.classList.toggle(matchMedia('(max-width:760px)').matches ? 'show' : 'hide'),
  expand: (arg) => {
    if (collapsed.has(arg)) collapsed.delete(arg)
    else collapsed.add(arg)
    tree()
  },
  visit: (arg) => locate(arg),
  locate: (arg) => locate(...arg.split(':')),
  crumb: (arg) => back(+arg),
  back: () => back(project.trail.length - 2),
  create: () => newFlow(false),
  createInsert: () => newFlow(true),
  flowMenu: (arg, b) =>
    popup(
      b,
      button('editFlow', 'pencil', 'Edit flow', 'Edit flow', arg) +
        button('uses', 'link-2', 'Find all uses', 'Find all uses', arg) +
        (arg === project.main
          ? ''
          : button('reference', 'plus', 'Insert on canvas', 'Insert on canvas', arg) +
            button('deleteFlow', 'trash-2', 'Delete flow', 'Delete flow', arg)),
    ),
  editFlow: (arg) => edit(flows.get(arg)),
  uses: (arg) => showLocations('Uses of ' + flows.get(arg).name, uses(project, arg)),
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
  add: () => newBlock(),
  insert: (_, b) =>
    popup(
      b,
      '<h3>Insert flow</h3>' +
        project.flows
          .filter((f) => f.id !== project.main)
          .map((f) => button('reference', 'layers', f.name, f.name, f.id))
          .join('') +
        button('createInsert', 'plus', 'New reusable flow'),
    ),
  reference: (arg) => commit(() => place({ ref: arg })),
  minus: () => zoom(view.zoom / 1.2),
  plus: () => zoom(view.zoom * 1.2),
  reset: () => zoom(1),
  fit: () => camera(fit(flow.blocks)),
  edit: () => edit(),
  inside: (_, b) => {
    const item = blockById(b.closest('.node').dataset.block)
    openFlow(item.ref, item.id)
  },
  entry: () => commit(() => (flow.entry = current().id)),
  remove,
  convert: () => commit(() => convert(project, current())),
  copy: () => {
    const b = current()
    modal(
      'Make independent copy',
      nameField((definition(b).name + ' copy').slice(0, 200)) +
        '<p>Only this reference will use the new flow and its copied subflows.</p>',
      'Make copy',
      (data) => commit(() => independent(project, b, data.name)),
    )
  },
  extract: () => {
    if (!extractionEntry(flow, selected)) return toast('Choose blocks with a single incoming destination.')
    details('Extract reusable flow', { name: '', icon: 'layers' }, 'Extract', (data) =>
      commit(() => {
        const ref = extract(project, flow, selected, data)
        selected = new Set([ref.id])
      }),
    )
  },
  close: () => dialog.close(),
}
document.addEventListener('pointerdown', (e) => {
  if (!menu.contains(e.target)) menu.hidden = true
})
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]')
  if (!b || b.disabled || busy || (!project && b.dataset.action !== 'reload')) return
  e.preventDefault()
  menu.hidden = true
  if (dialog.open) dialog.close()
  actions[b.dataset.action](b.dataset.arg, b)
})
$('#search').oninput = tree

function worldPoint(e) {
  const rect = canvas.getBoundingClientRect()
  return {
    x: view.x + (e.clientX - rect.left - rect.width / 2) / view.zoom,
    y: view.y + (e.clientY - rect.top - rect.height / 2) / view.zoom,
  }
}
function connect(from, to) {
  const arrow = makeArrow(from, to)
  commit(() => {
    flow.arrows.push(arrow)
    clearSelection()
    edge = arrow.id
  })
  edit()
}
canvas.onpointerdown = (e) => {
  if (e.target.closest('button') || e.button > 1 || drag || !flow) return
  e.preventDefault()
  canvas.focus({ preventScroll: true })
  const node = e.target.closest('.node'),
    bid = node?.dataset.block
  const arrow = e.target.closest('[data-edge]')
  const start = { x: e.clientX, y: e.clientY, point: worldPoint(e), view: { ...view }, pointer: e.pointerId }
  if (space || mode === 'hand' || e.button === 1) {
    drag = { ...start, type: 'pan' }
    canvas.classList.add('panning')
  } else if (mode === 'connect' && bid && source) {
    return connect(source, bid)
  } else if (bid && (e.target.closest('.port') || mode === 'connect')) {
    clearSelection()
    source = bid
    drag = { ...start, type: 'arrow' }
    selection()
  } else if (bid) {
    edge = null
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      if (selected.has(bid)) selected.delete(bid)
      else selected.add(bid)
    } else if (!selected.has(bid)) selected = new Set([bid])
    selection()
    if (selected.has(bid)) {
      const origins = flow.blocks.filter((b) => selected.has(b.id)).map((b) => ({ b, x: b.x, y: b.y }))
      drag = { ...start, type: 'move', origins }
    }
  } else if (arrow) {
    // Keep the target mounted for the browser's double-click event.
    if (edge === arrow.dataset.edge) return
    clearSelection()
    edge = arrow.dataset.edge
    setMode('select')
  } else {
    if (mode === 'connect') {
      setMode('select')
      return
    }
    if (!e.shiftKey) clearSelection()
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
      snapshot()
      flow.view = { ...view }
      $('#selection').hidden = true
    }
    for (const orig of drag.origins) {
      const b = orig.b
      b.x = Math.round(orig.x + dx / view.zoom)
      b.y = Math.round(orig.y + dy / view.zoom)
      $(`[data-block="${b.id}"]`).style.cssText = locationStyle(b.x, b.y)
    }
    wires(flow, edge)
    minimap(flow.blocks, view, canvas)
  } else if (drag.type === 'arrow') {
    $('#draft').setAttribute('d', `M${drag.point.x} ${drag.point.y} L${x} ${y}`)
  } else {
    const rect = canvas.getBoundingClientRect()
    const box = $('#marquee')
    box.hidden = false
    box.style.cssText =
      locationStyle(Math.min(e.clientX, drag.x) - rect.left, Math.min(e.clientY, drag.y) - rect.top) +
      `;width:${Math.abs(dx)}px;height:${Math.abs(dy)}px`
    selected = new Set(drag.before)
    for (const b of flow.blocks) {
      if (
        b.x + W / 2 >= Math.min(x, drag.point.x) &&
        b.x - W / 2 <= Math.max(x, drag.point.x) &&
        b.y + H / 2 >= Math.min(y, drag.point.y) &&
        b.y - H / 2 <= Math.max(y, drag.point.y)
      )
        selected.add(b.id)
    }
    selection()
    $('#selection').hidden = true
  }
  drag.moved = true
})
function endDrag(e) {
  if (!drag) return
  const { type, moved } = drag
  drag = null
  canvas.classList.remove('panning')
  $('#marquee').hidden = true
  if (type === 'move' && moved) {
    changed()
    render()
  } else if (type === 'arrow') {
    const target =
      e?.type === 'pointerup' && document.elementFromPoint(e.clientX, e.clientY)?.closest('.node')
    if (target && moved) connect(source, target.dataset.block)
    else if (moved || mode !== 'connect') setMode('select')
    else selection()
  } else if (type === 'box' && moved) selection()
}
window.addEventListener('pointerup', endDrag)
window.addEventListener('pointercancel', endDrag)
window.addEventListener('blur', () => {
  endDrag()
  space = false
  canvas.classList.remove('space')
})
canvas.ondblclick = (e) => {
  if (mode !== 'select' || e.target.closest('button,.port')) return
  const node = e.target.closest('.node')
  if (node) {
    const b = blockById(node.dataset.block)
    if (b.ref) openFlow(b.ref, b.id)
    else edit(b)
  } else if (e.target === canvas) newBlock(worldPoint(e))
  else if (e.target.closest('[data-edge]')) edit()
}
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    if (drag || !flow) return
    zoom(view.zoom * Math.exp(-clamp(e.deltaY, -120, 120) * 0.0018), worldPoint(e))
  },
  { passive: false },
)

document.addEventListener('keydown', (e) => {
  if (busy || dialog.open || !project || drag) return
  if (e.target.matches('input,textarea')) {
    if (e.key === 'Escape') {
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
  if (k === 'enter' && e.target.closest('button')) return
  const fn = {
    v: actions.select,
    h: actions.hand,
    c: actions.connect,
    b: actions.add,
    f: actions.fit,
    delete: remove,
    backspace: remove,
    enter: () => {
      if (edge || selected.size === 1) edit()
    },
    '+': actions.plus,
    '=': actions.plus,
    '-': actions.minus,
    0: actions.reset,
    '?': shortcuts,
    '/': () => {
      document.body.classList.remove('hide')
      document.body.classList.add('show')
      $('#search').focus()
    },
    ' ': () => {
      space = true
      canvas.classList.add('space')
    },
    escape: () => {
      menu.hidden = true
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
transfer('workspace')
