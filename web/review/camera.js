import { $, bounds, clamp, paintGrid } from '../graph/diagram.js'

// A single center and scale keep split comparisons aligned. Nothing here
// writes to either project's saved view.
export function camera(panes, inspect, selectedPoints) {
  const viewport = panes[0]
  const indicator = $('#review-percent')
  let x = 0,
    y = 0,
    zoom = 1,
    fitted = true,
    auto = true,
    box,
    attention
  function paint() {
    for (const pane of panes) {
      if (pane.hidden) continue
      const dx = pane.clientWidth / 2 - x * zoom,
        dy = pane.clientHeight / 2 - y * zoom
      const world = pane.querySelector('.review-world')
      if (world) world.style.transform = `translate(${dx}px,${dy}px) scale(${zoom})`
      paintGrid(pane, dx, dy, zoom)
    }
    indicator.textContent = Math.round(100 * zoom) + '%'
  }
  function fit() {
    if (!box || !viewport.clientWidth || !viewport.clientHeight) return
    fitted = true
    x = (box.l + box.r) / 2
    y = (box.t + box.b) / 2
    zoom = clamp(
      Math.min((viewport.clientWidth - 48) / (box.r - box.l), (viewport.clientHeight - 50) / (box.b - box.t)),
      0.025,
      1.25,
    )
    // On phones an entire wide diagram can be illegible. Start near the
    // changes and leave an explicit Fit all available for the overview.
    if (auto && zoom < 0.48 && attention.length) {
      const area = bounds(attention)
      const readable = Math.min(
        (viewport.clientWidth - 30) / area.w,
        (viewport.clientHeight - 42) / area.h,
        1,
      )
      const target = readable >= 0.6 ? area : selectedPoints()[0] || attention[0]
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
  // Keep the overview still when the selection is already visible. A moved
  // block can have two distinct positions in the linked Before/After panes.
  function reveal(points) {
    if (!points.length) return
    const area = bounds(points)
    const w = Math.max(1, viewport.clientWidth - 30)
    const h = Math.max(1, viewport.clientHeight - 36)
    if ((Math.abs(area.x - x) * 2 + area.w) * zoom <= w && (Math.abs(area.y - y) * 2 + area.h) * zoom <= h)
      return
    x = area.x
    y = area.y
    zoom = clamp(Math.min(zoom, w / area.w, h / area.h), 0.025, 4)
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
  for (const pane of panes) {
    pane.onwheel = (e) => {
      const body = e.target.closest('.inline-description')
      if (body && body.scrollHeight > body.clientHeight && !e.ctrlKey) return
      e.preventDefault()
      const r = pane.getBoundingClientRect()
      scale(
        zoom * Math.exp(-clamp(e.deltaY * (e.deltaMode ? 18 : 1), -200, 200) * 0.002),
        e.clientX - r.left - r.width / 2,
        e.clientY - r.top - r.height / 2,
      )
    }
    pane.onkeydown = (e) => {
      if (e.defaultPrevented || e.target.closest('.inline-description')) return
      if (
        ['Enter', ' '].includes(e.key) &&
        e.target.matches('.review-card[role=button], .review-card [role=button]')
      ) {
        e.preventDefault()
        e.target.click()
        return
      }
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
    pane.onpointerdown = (e) => {
      if ((e.button !== 0 && e.button !== 1) || e.target.closest('.inline-description')) return
      if (!pointers.size) {
        start = { x: e.clientX, y: e.clientY }
        dragged = false
      } else dragged = true
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      e.target.setPointerCapture(e.pointerId)
      pane.classList.add('panning')
    }
    pane.onpointermove = (e) => {
      if (!pointers.has(e.pointerId)) return
      const a = gesture()
      if (!dragged && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return
      dragged = true
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const b = gesture()
      if (a.d && b.d) {
        const rect = pane.getBoundingClientRect()
        scale((zoom * b.d) / a.d, a.x - rect.left - rect.width / 2, a.y - rect.top - rect.height / 2)
      }
      move(a.x - b.x, a.y - b.y)
    }
    pane.onpointerup =
      pane.onpointercancel =
      pane.onlostpointercapture =
        (e) => {
          pointers.delete(e.pointerId)
          if (!pointers.size) pane.classList.remove('panning')
        }
    pane.onclick = (e) => {
      if ((e.detail && dragged) || e.target.closest('.inline-description')) return
      const target = e.target.closest('[data-key]')
      inspect(pane, target?.dataset.key, e.target.closest('button'))
    }
  }
  return {
    frame(next, reset, points) {
      if (reset) auto = true
      attention = points
      box = next
      if (!box) return
      if (reset || fitted) fit()
      else paint()
    },
    reveal,
    snapshot: () => ({ x, y, zoom, fitted, auto }),
    restore(saved) {
      ;({ x, y, zoom, fitted, auto } = saved)
      if (fitted) fit()
      else paint()
    },
    dispose: () => resize.disconnect(),
  }
}
