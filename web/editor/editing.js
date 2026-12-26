// One draft bridges Details and the graph. Only the commit callback may update a
// project, which keeps an unrelated background save out of unfinished typing.
import { $, clamp, locationStyle } from '../graph/diagram.js'

export function setupEditing({ target, save, notify, updateHistory }) {
  const canvas = $('#canvas')
  const inspector = $('#inspector')
  let draft = null

  // Older Firefox versions do not support field-sizing:content yet.
  function sizeDescription() {
    if (CSS.supports('field-sizing', 'content')) return
    const area = inspector.querySelector('textarea')
    if (!area || inspector.inert) return
    area.style.height = 'auto'
    area.style.height = area.scrollHeight + 2 + 'px'
  }

  function pending() {
    return !!draft && draft.input.value !== draft.initial
  }

  function mirror(value) {
    const { field, copies, peer } = draft
    if (peer) peer.value = value
    if (field === 'description') sizeDescription()
    for (const { el } of copies) {
      if (field === 'label' && !draft.inline) el.hidden = !value
      el.textContent = field === 'description' && !value.trim() ? 'Add description…' : value
      el.classList.toggle('empty', field === 'description' && !value.trim())
    }
  }

  function graphCopies({ arrow, placements, anchor }, field, inline) {
    const copies = []
    if (field === 'label') {
      let el = $('.label[data-edge="' + arrow.id + '"]')
      if (!el && anchor && !inline) {
        el = document.createElement('div')
        el.className = 'label on'
        el.dataset.edge = arrow.id
        el.style.cssText = locationStyle(anchor.x, anchor.y)
        $('#labels').append(el)
        el.hidden = true
        el.dataset.temporary = 'true'
      }
      if (el) copies.push({ el, hidden: el.hidden })
    } else if (!arrow) {
      for (const id of placements) {
        const el = $(`[data-block="${id}"] [data-field="${field}"]`)
        if (el && !el.hidden) copies.push({ el })
      }
    }
    for (const copy of copies) {
      const { el } = copy
      copy.text = el.textContent
      copy.empty = el.classList.contains('empty')
      copy.height = el.style.height
      // Keep the original body height until the layout pass on commit.
      if (field === 'description') el.style.height = el.offsetHeight + 'px'
    }
    return copies
  }

  // Tabbing into another Details field may precede the previous field's
  // layout pass. Its draft must mirror into the freshly rendered cards.
  function rebind() {
    if (!draft || draft.inline) return
    draft.copies = graphCopies(target(draft.field), draft.field, false)
    if (pending()) mirror(draft.input.value)
  }

  function begin(input, inline, point) {
    const field = input.name
    const binding = target(field)
    if (!binding || draft) return
    const { record } = binding
    const peer = inline && !inspector.inert && inspector.querySelector('[name="' + field + '"]')
    const copies = graphCopies(binding, field, inline)
    const original = record[field] ?? ''
    if (input.value !== original) input.value = original
    draft = { input, binding, field, original, initial: input.value, copies, peer, inline, point }
    if (inline) {
      const source =
        field === 'label' ? copies[0]?.el : $(`[data-block="${binding.id}"] [data-field="${field}"]`)
      if (source && !source.hidden) {
        draft.source = source
        source.style.opacity = 0
      }
      canvas.append(input)
      position()
      input.focus({ preventScroll: true })
      input.select()
    }
  }

  function position() {
    if (!draft?.inline) return
    const { input, field, source, binding, point } = draft
    const frame = canvas.getBoundingClientRect()
    const rect = source?.getBoundingClientRect()
    const description = field === 'description'
    let x, y
    if (rect && rect.width) {
      x = rect.left - frame.left + rect.width / 2
      y = rect.top - frame.top + rect.height / 2
    } else {
      const p = point || binding.anchor
      if (!p) return
      const world = new DOMMatrix(getComputedStyle($('#world')).transform)
      ;({ x, y } = world.transformPoint(p))
    }
    const preferred =
      field === 'label'
        ? clamp(input.value.length * 8 + 30, 112, 250)
        : Math.max(description ? 200 : 48, (rect?.width || 0) + (description ? 0 : 8))
    const w = Math.min(preferred, frame.width - 8)
    const h = Math.min(description ? Math.max(72, rect.height) : 32, frame.height - 8)
    // A short or empty description grows down, leaving its name and controls exposed.
    const top = description ? rect.top - frame.top : y - h / 2
    Object.assign(input.style, {
      position: 'absolute',
      width: w + 'px',
      height: h + 'px',
      left: clamp(x - w / 2, 4, frame.width - w - 4) + 'px',
      top: clamp(top, 4, frame.height - h - 4) + 'px',
    })
  }

  function inline(field, point) {
    if (draft) finish()
    const input = document.createElement(field === 'description' ? 'textarea' : 'input')
    input.name = field
    input.className = 'inline-editor edit-' + field
    input.dir = 'auto'
    input.autocomplete = 'off'
    input.setAttribute('aria-label', { label: 'Condition', name: 'Name', description: 'Description' }[field])
    if (field === 'name') input.maxLength = 200
    begin(input, true, point)
  }

  function finish(cancel = false, restoreFocus = false) {
    if (!draft) return
    const { input, binding, field, original, copies, peer, inline, source } = draft
    let value = cancel || !pending() ? original : input.value
    if (field === 'name' && value !== original) {
      value = value.trim()
      if (!value) {
        value = original
        notify('A name is required. The previous name was kept.')
      }
    }
    draft = null
    if (source) source.style.opacity = ''
    if (inline) input.remove()
    else {
      input.value = value
      input.removeAttribute('aria-invalid')
      if (input === document.activeElement) input.blur()
    }
    if (peer) peer.value = value
    if (field === 'description') sizeDescription()
    for (const { el, text, height, hidden, empty } of copies) {
      if (el.dataset.temporary) {
        el.remove()
        continue
      }
      el.textContent = text
      el.style.height = height
      el.classList.toggle('empty', empty)
      if (hidden !== undefined) el.hidden = hidden
    }
    if (value !== original) save(binding, field, value)
    updateHistory()
    if (restoreFocus) {
      const dest = canvas.inert ? $('#read-path .path-item button') : canvas
      dest?.focus({ preventScroll: true })
    }
  }

  inspector.addEventListener('focusin', (event) => {
    if (event.target.matches('.detail-field [name]')) begin(event.target, false)
  })
  document.addEventListener('focusout', (event) => {
    if (draft && draft.input === event.target) finish()
  })
  document.addEventListener('input', (event) => {
    if (!draft || draft.input !== event.target) return
    const { input, field } = draft
    if (field === 'name') input.setAttribute('aria-invalid', String(!input.value.trim()))
    mirror(input.value)
    position()
    updateHistory()
  })
  document.addEventListener('keydown', (event) => {
    if (!draft || draft.input !== event.target || event.isComposing) return
    if (
      event.key === 'Escape' ||
      (event.key === 'Enter' && !(event.shiftKey && draft.field === 'description'))
    ) {
      event.preventDefault()
      finish(event.key === 'Escape', true)
    }
  })
  return { inline, position, finish, pending, rebind, sizeDescription, active: () => draft?.input }
}
