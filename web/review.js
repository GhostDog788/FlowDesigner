import { $, esc, icon } from './diagram.js'
import { camera } from './review-camera.js'
import { comparisonGraphs, drawDiagram } from './review-graph.js'
import { changeDetail, describe, kinds, titleOf, tool } from './review-format.js'

const word = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
const changeKey = (change) => change.kind + ':' + change.id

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
  const flowNumbers = new Map(all.map((id, n) => [id, n]))
  const select = $('#review-flow'),
    drawer = $('#review-drawer'),
    toggle = $('#show-changes')
  const tabs = [...panel.querySelectorAll('#compare button')]
  const layouts = [...panel.querySelectorAll('#review-layout button')]
  const stage = $('#review-stage')
  const panes = [$('#review-viewport'), $('#review-after')]
  const scenes = new Map()
  // Disclosure choices last for this review only and apply to both panes.
  const expansions = new Map()
  const expand = $('#full-preview'),
    heading = dialog.querySelector('.heading')
  const actions = $('#review-actions')
  const stack = []
  let fid = keys.includes(flow.id) ? flow.id : keys[0],
    version = 'changes',
    layout = 'selected',
    index = 0,
    full = false
  let pair, list
  const cam = camera(panes, inspect, selectedPoints)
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
  const controls = $('#review-options')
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
    if (full) (stage.hidden ? select : panes[0]).focus({ preventScroll: true })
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
    for (const pane of panes) pane.replaceChildren()
    expand.remove()
    dialog.removeEventListener('cancel', cancelPreview)
    dialog.removeEventListener('close', dispose)
    heading.hidden = false
  }
  dialog.addEventListener('close', dispose)
  function showDrawer(open, section = 'list') {
    drawer.hidden = !open
    toggle.setAttribute('aria-expanded', String(open && section === 'list'))
    for (const name of ['list', 'info', 'issues']) $('#review-' + name).hidden = name !== section
    mark()
  }
  function mark(key = version === 'changes' && list[index] && changeKey(list[index])) {
    for (const el of stage.querySelectorAll('[data-key]'))
      el.classList.toggle('focused', el.dataset.key === key)
  }
  function selection() {
    const change = list[index]
    const detail = $('#selected-change')
    detail.hidden = version !== 'changes' || !change
    if (detail.hidden) return
    const [title, symbol] = kinds[change.action]
    const name = $('#change-type')
    name.className = change.action
    name.innerHTML = icon(symbol, 16) + esc(title + ' ' + change.kind)
    $('#change-count').textContent = index + 1 + ' of ' + list.length
    $('#change-prev').disabled = $('#change-next').disabled = list.length === 1
    $('#change-columns').innerHTML = changeDetail(change, pair, defs)
    for (const row of $('#review-list').querySelectorAll('button'))
      row.setAttribute('aria-current', String(Number(row.dataset.item) === index))
  }
  function renderVersion(reset) {
    const highlight = version === 'changes'
    const mode = highlight ? layout : 'plain'
    const split = mode === 'split'
    panel.dataset.version = version
    for (const button of tabs) {
      const target = button.dataset.version
      button.disabled = !versions[target].has(fid)
      button.setAttribute('aria-pressed', String(target === version))
    }
    for (const button of layouts)
      button.setAttribute('aria-pressed', String(button.dataset.layout === layout))
    $('#review-layout').hidden = !highlight
    $('#review-legend').hidden = !highlight || !list.length
    if (issues.length) $('#review-warnings').hidden = !highlight
    scenes.clear()
    if (fid === null) {
      for (const pane of panes) pane.replaceChildren()
      return
    }

    // The two halves use the actual versions. Only a single combined diagram
    // needs to merge deleted paths into the proposal.
    $('#review-sides').hidden = panes[1].hidden = !split
    const expanded = expansions.get(fid)
    const sources = highlight
      ? comparisonGraphs(pair, list, defs, mode, expanded)
      : [versions[version].get(fid)]
    let box
    const targets = []
    for (const [i, pane] of panes.entries()) {
      pane.replaceChildren()
      if (pane.hidden) continue
      const side = split ? (i ? 'after' : 'before') : version
      const definitions = versions[side]
      const source = sources[i]
      pane.dataset.side = side === 'changes' ? 'merged' : side
      pane.setAttribute(
        'aria-label',
        (side === 'changes' ? 'Changes' : side === 'after' ? 'After' : 'Before') +
          ' diagram. Drag to pan, scroll to zoom, F to fit.',
      )
      if (!source?.blocks.length) {
        const message = source ? 'Empty flow' : i ? 'Flow removed' : 'Flow added'
        pane.innerHTML = `<p class="empty-comparison">${message}</p>`
        continue
      }
      pane.innerHTML = `<div class="review-world">
        <svg class="review-map" width="1" height="1" aria-label="Flow connections"></svg>
        <div class="review-labels"></div><div class="review-nodes"></div>
      </div>`
      const scene = drawDiagram(pane, source, highlight ? list : [], {
        definitions,
        original: defs[0],
        expanded,
        groups,
        mode,
      })
      scenes.set(pane, { source, definitions, centers: scene.centers })
      if (!box) box = { ...scene.box }
      else {
        box.l = Math.min(box.l, scene.box.l)
        box.t = Math.min(box.t, scene.box.t)
        box.r = Math.max(box.r, scene.box.r)
        box.b = Math.max(box.b, scene.box.b)
      }
      const points = list.map((d) => scene.centers.get(changeKey(d))).filter(Boolean)
      targets.push(...(points.length ? points : [scene.first]))
    }
    cam.frame(box, reset, targets)
    mark()
  }
  function navigate(next, remember = false, selectedIndex = 0) {
    if (remember) stack.push({ fid, version, layout, index, view: cam.snapshot() })
    fid = next
    $('#review-back').hidden = !stack.length
    pair = defs.map((m) => m.get(fid))
    if (!versions[version].has(fid)) version = 'changes'
    updatePicker()
    index = selectedIndex
    list = groups.get(fid) || []
    stage.hidden = $('#review-strip').hidden = $('#compare').hidden = toggle.hidden = fid === null
    toggle.innerHTML = icon('list-tree') + 'Details <b>' + list.length + '</b>'
    const uses = proposed.flows.flatMap((f) => f.blocks.filter((b) => b.ref === fid).map(() => f.name))
    const shared = $('#review-uses')
    shared.hidden = uses.length < 2
    shared.textContent = `Shared by ${uses.length} placements in ${[...new Set(uses)].join(', ')}`
    $('#review-legend').innerHTML = Object.entries(kinds)
      .map(([action, [title, symbol]]) => {
        const count = list.filter((d) => d.action === action).length
        return count
          ? `<button type="button" class="${action}" data-jump="${action}" title="Show ${title.toLowerCase()} items">${icon(symbol, 14)}${count}<span>${title.toLowerCase()}</span></button>`
          : ''
      })
      .join('')
    $('#drawer-close').hidden = fid === null
    $('#review-list').innerHTML = list.length
      ? list
          .map((d, i) => {
            const { title, summary } = describe(d, pair, defs)
            return `<li class="${d.action}"><button type="button" data-item="${i}">${icon(kinds[d.action][1], 16)}<span>${esc(title)}<small>${esc(summary)}</small></span></button></li>`
          })
          .join('')
      : '<li><p>No direct changes in this flow.</p></li>'
    showDrawer(fid === null)
    drawer.scrollTop = 0
    selection()
    renderVersion(true)
  }
  function choose(i) {
    index = i
    if (!drawer.hidden) {
      showDrawer(!$('#review-list').hidden || fid === null)
      if (!drawer.hidden) {
        const row = $('#review-list').children[i]
        const top = drawer.querySelector('.drawer-title').offsetHeight
        if (
          row.offsetTop < drawer.scrollTop + top ||
          row.offsetTop + row.offsetHeight > drawer.scrollTop + drawer.clientHeight
        )
          drawer.scrollTop = row.offsetTop - top
      }
    }
    selection()
    mark()
    cam.reveal(selectedPoints())
  }
  function pointsFor(key) {
    return [...scenes.values()].map((s) => s.centers.get(key)).filter(Boolean)
  }
  function selectedPoints() {
    return list[index] ? pointsFor(changeKey(list[index])) : []
  }
  function inspect(pane, key, button) {
    if (!key) return showDrawer(false)
    const { source, definitions, centers } = scenes.get(pane)
    const [kind, id] = key.split(':')
    const item = source[kind === 'block' ? 'blocks' : 'arrows'].find((v) => v.id === id)
    if (button?.hasAttribute('data-enter') && item.ref) return navigate(item.ref, true)
    if (button?.classList.contains('disclosure')) {
      if (!expansions.has(fid)) expansions.set(fid, new Map())
      const open = button.getAttribute('aria-expanded') !== 'true'
      expansions.get(fid).set(id, open)
      renderVersion(false)
      const control = pane.querySelector(`[data-key="${key}"] .disclosure`)
      control.focus({ preventScroll: true })
      cam.reveal(pointsFor(key))
      return
    }
    const i = list.findIndex((d) => changeKey(d) === key)
    if (version === 'changes' && i >= 0) return choose(i)
    const info = $('#review-info')
    const data = kind === 'block' ? titleOf(item, definitions) : item
    const name = (k) =>
      titleOf(
        source.blocks.find((b) => b.id === k),
        definitions,
      ).name
    info.innerHTML =
      `<strong>${esc(data.name || data.label || name(item.source) + ' → ' + name(item.target))}</strong>
      <p>${esc(data.description || 'No description')}</p>` +
      (item.ref
        ? '<button type="button" class="border">Open flow ' + icon('arrow-up-right') + '</button>'
        : '')
    if (item.ref) info.querySelector('button').onclick = () => navigate(item.ref, true)
    showDrawer(true, 'info')
    mark(key)
    cam.reveal([centers.get(key)])
  }
  $('#change-prev').onclick = () => choose((index + list.length - 1) % list.length)
  $('#change-next').onclick = () => choose((index + 1) % list.length)
  for (const button of tabs) {
    button.onclick = () => {
      if (version === button.dataset.version) return
      version = button.dataset.version
      showDrawer(false)
      updatePicker()
      selection()
      renderVersion(false)
    }
  }
  for (const button of layouts) {
    button.onclick = () => {
      if (layout === button.dataset.layout) return
      layout = button.dataset.layout
      if ($('#review-list').hidden) showDrawer(false)
      renderVersion(false)
      cam.reveal(selectedPoints())
    }
  }
  select.onchange = () => {
    stack.length = 0
    navigate(all[Number(select.value)])
  }
  $('#review-back').onclick = () => {
    const last = stack.pop()
    version = last.version
    layout = last.layout
    navigate(last.fid, false, last.index)
    cam.restore(last.view)
  }
  toggle.onclick = () => showDrawer(drawer.hidden || $('#review-list').hidden)
  $('#drawer-close').onclick = () => showDrawer(false)
  $('#review-legend').onclick = (e) => {
    const action = e.target.closest('[data-jump]')?.dataset.jump
    if (!action) return
    const next = list.findIndex((d, i) => i > index && d.action === action)
    choose(next === -1 ? list.findIndex((d) => d.action === action) : next)
  }
  $('#review-list').onclick = (e) => {
    const item = e.target.closest('[data-item]')
    if (item) choose(Number(item.dataset.item))
  }
  if (issues.length) {
    $('#review-warnings').onclick = () => {
      if (!drawer.hidden && !$('#review-issues').hidden) showDrawer(fid === null)
      else showDrawer(true, 'issues')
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
          <span class="review-project">${esc(project.name)}</span>${icon('chevron-right', 14)}
          <select id="review-flow" aria-label="Choose flow"></select>${icon('chevron-down', 15)}
        </div>
        <div id="compare" role="group" aria-label="Compare versions">
          <button type="button" data-version="before">Before</button>
          <button type="button" data-version="changes">Changes</button>
          <button type="button" data-version="after">After</button>
        </div>
        <div id="review-options">
          <button id="show-changes" type="button" aria-controls="review-drawer"></button>
        </div>
      </div>
      <div id="review-body">
        <div id="review-stage">
          <div id="review-sides" hidden><span>Before</span><span>After</span></div>
          <div id="review-panes">
            <div class="review-pane" id="review-viewport" tabindex="0"></div>
            <div class="review-pane" id="review-after" tabindex="0" hidden></div>
          </div>
        </div>
        <section id="review-drawer" hidden>
          <div class="drawer-title"><strong>Details</strong>${tool('drawer-close', 'x', 'Close details')}</div>
          <div id="review-info" hidden></div>
          <div id="review-issues" hidden><strong>Design warnings</strong>${issues.map((s) => `<p>${esc(s)}</p>`).join('')}</div>
          <ol id="review-list" class="change-list"></ol>
        </section>
      </div>
      <section id="selected-change" aria-label="Selected change" hidden>
        <div id="change-heading">
          <strong id="change-type"></strong>
          <div>
            ${tool('change-prev', 'chevron-left', 'Previous change')}
            <span id="change-count" aria-live="polite"></span>
            ${tool('change-next', 'chevron-right', 'Next change')}
          </div>
        </div>
        <div id="change-columns"></div>
      </section>
      <div id="review-strip">
        <div id="review-zoom">
          ${tool('review-minus', 'minus', 'Zoom out')}
          <button type="button" title="Reset zoom" id="review-percent">100%</button>
          ${tool('review-plus', 'plus', 'Zoom in')}<i></i>${tool('review-fit', 'scan', 'Fit all', 'Fit all')}
        </div>
        <div id="review-layout" role="group" aria-label="Comparison layout">
          <button type="button" data-layout="selected" title="Highlight the selected change">Basic</button>
          <button type="button" data-layout="inline" title="Show edits on the diagram">Detailed</button>
          <button type="button" data-layout="split" title="Compare diagrams with linked pan and zoom">Side by side</button>
        </div>
        <div id="review-legend"></div>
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
