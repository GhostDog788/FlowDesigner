import { $, clamp } from '../graph/diagram.js'

// Preferences belong to the workspace. Keep the preferred sizes when a small
// viewport temporarily constrains them, and use a separate bottom-sheet height.
export function setupPanels(preferences, save) {
  const main = $('main')
  const tools = $('#bar')
  const inspector = $('#inspector')
  const compact = matchMedia('(max-width: 1080px)')
  const left = $('#explorer-divider')
  const right = $('#properties-divider')
  const limits = new Map()
  // The camera occupies the whole area to the right of Explorer. Details
  // only clips that area, even if it temporarily limits Explorer's width.
  const frame = { layout, compact }
  // A user choice takes precedence over the initial automatic fold.
  let preferred = localStorage.getItem('explorer')
  frame.toggle = (open) => {
    if (compact.matches) document.body.classList.toggle('show', open)
    else {
      preferred = open ? 'open' : 'closed'
      localStorage.setItem('explorer', preferred)
    }
    layout()
  }
  frame.prepare = (span) => {
    frame.span = span
    layout()
  }

  function size(handle, name, min, max, value, horizontal = false) {
    const panel = handle.parentElement
    const pixels = Math.round(clamp(value, min, max))
    panel.style[horizontal ? 'width' : 'height'] = ''
    panel.style[horizontal ? 'height' : 'width'] = pixels + 'px'
    if (panel === inspector) {
      panel.style.setProperty('--away-x', horizontal ? '0px' : -pixels + 'px')
      panel.style.setProperty('--away-y', horizontal ? -pixels + 'px' : '0px')
    }
    handle.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical')
    handle.setAttribute('aria-valuemin', min)
    handle.setAttribute('aria-valuemax', max)
    handle.setAttribute('aria-valuenow', pixels)
    limits.set(handle, { name, min, max, pixels, horizontal })
  }

  function layout() {
    const width = main.clientWidth
    const height = main.clientHeight - tools.offsetHeight
    // Selection visibility uses the settled size during panel transitions.
    frame.visibleWidth = width
    frame.visibleHeight = height
    frame.clientHeight = height
    frame.clientWidth = width
    frame.left = 0
    const desiredLeft = preferences.explorer ?? 244
    const autoFold = !preferences.explorer && width - desiredLeft < Math.min(970 + 310, frame.span + 80)
    const hide = preferred
      ? preferred === 'closed'
      : autoFold || (!preferences.explorer && width < 1620 && frame.span > 970)
    document.body.classList.toggle('hide', !compact.matches && hide)
    $('header [data-action=toggle]').setAttribute(
      'aria-expanded',
      compact.matches ? document.body.classList.contains('show') : !hide,
    )
    if (compact.matches) {
      const maxWidth = Math.max(0, width - 40)
      const maxHeight = Math.max(100, height - 225)
      size(left, 'explorer', Math.min(190, maxWidth), maxWidth, desiredLeft)
      size(
        right,
        'bottom',
        Math.min(140, maxHeight),
        maxHeight,
        preferences.bottom ?? Math.min(height * 0.44, 350),
        true,
      )
      frame.visibleHeight -= limits.get(right).pixels
      return
    }

    const room = width - 380 // Keep the canvas toolbar accessible.
    const leftOpen = !document.body.classList.contains('hide')
    frame.left = leftOpen ? clamp(desiredLeft, 190, room) : 0
    frame.clientWidth = width - frame.left
    const leftWidth = clamp(desiredLeft, 190, room - (inspector.hidden ? 0 : 220))
    const maxRight = room - (leftOpen ? leftWidth : 0)
    const rightWidth = clamp(preferences.properties ?? 310, 220, maxRight)
    size(left, 'explorer', 190, room - (inspector.hidden ? 0 : Math.round(rightWidth)), leftWidth)
    size(right, 'properties', 220, maxRight, rightWidth)
    frame.visibleWidth -= (leftOpen ? leftWidth : 0) + Math.round(rightWidth)
  }

  function reset(handle) {
    const { name } = limits.get(handle)
    delete preferences[name]
    layout()
    save(name, null)
  }

  function bind(handle, direction) {
    let drag
    handle.onpointerdown = (event) => {
      if (event.button !== 0 || drag) return
      event.preventDefault()
      handle.focus({ preventScroll: true })
      handle.setPointerCapture(event.pointerId)
      const state = limits.get(handle)
      drag = {
        ...state,
        id: event.pointerId,
        start: state.horizontal ? event.clientY : event.clientX,
        previous: preferences[state.name],
      }
      handle.classList.add('dragging')
    }
    handle.onpointermove = (event) => {
      if (drag?.id !== event.pointerId) return
      const at = drag.horizontal ? event.clientY : event.clientX
      const next = clamp(Math.round(drag.pixels + direction * (at - drag.start)), drag.min, drag.max)
      if (next === limits.get(handle).pixels || drag.name !== limits.get(handle).name) return
      preferences[drag.name] = next
      layout()
    }
    function finish(event) {
      if (drag?.id !== event.pointerId) return
      const { name, previous, pixels } = drag
      drag = null
      handle.classList.remove('dragging')
      if (event.type !== 'pointerup' || preferences[name] === pixels) {
        preferences[name] = previous
        layout()
      } else if (previous !== preferences[name]) save(name, preferences[name])
    }
    handle.onpointerup = handle.onlostpointercapture = handle.onpointercancel = finish
    handle.ondblclick = () => reset(handle)
    handle.onkeydown = (event) => {
      if (drag) return
      const { name, min, max, pixels, horizontal } = limits.get(handle)
      const keys = horizontal ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
      if (event.key !== 'Enter' && !keys.includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Enter') return reset(handle)
      const delta = (event.key === keys[0] ? -1 : 1) * (event.shiftKey ? 40 : 10)
      const next = clamp(pixels + direction * delta, min, max)
      if (pixels === next) return
      preferences[name] = next
      layout()
      save(name, next)
    }
  }

  bind(left, 1)
  bind(right, -1)
  layout()
  const resize = new ResizeObserver(layout)
  resize.observe(main)
  resize.observe(tools)
  compact.addEventListener('change', layout)
  return frame
}
