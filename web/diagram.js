export const W = 206,
  H = 106
export const $ = (s) => document.querySelector(s)
export const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const icon = (name, size = 17) =>
  `<svg class="ico" width="${size}" height="${size}" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`
export const glyph = (item, size = 19) => `<span class="glyph ${item.icon}">${icon(item.icon, size)}</span>`
export const locationStyle = (x, y) => `left:${x}px;top:${y}px`
export const clamp = (n, min, max) => Math.max(min, Math.min(n, max))

export function bounds(blocks) {
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity
  for (const { x, y } of blocks) {
    l = Math.min(l, x - W / 2)
    r = Math.max(r, x + W / 2)
    t = Math.min(t, y - H / 2)
    b = Math.max(b, y + H / 2)
  }
  return { l, r, t, b, x: (l + r) / 2, y: (t + b) / 2, w: r - l, h: b - t }
}

export function fit(blocks) {
  if (!blocks.length) return { x: 0, y: 0, zoom: 1 }
  const { x, y, w, h } = bounds(blocks)
  const canvas = $('#canvas')
  return {
    x,
    y,
    zoom: clamp(Math.min((canvas.clientWidth - 80) / w, (canvas.clientHeight - 215) / h), 0.05, 1),
  }
}

export function cards(flow, resolve) {
  $('#nodes').innerHTML = flow.blocks
    .map((b) => {
      const d = resolve(b)
      return `<div class="node ${b.ref ? 'shared' : ''}" data-block="${b.id}" style="${locationStyle(b.x, b.y)}" title="${esc(d.name + (d.description ? '\n' + d.description : ''))}">
      ${flow.entry === b.id ? `<span class="entry">${icon('play', 11)}Entry</span>` : ''}
      <div class="node-title">${glyph(d, 20)}<strong>${esc(d.name)}</strong></div>
      <div class="node-foot">${b.ref ? `${icon('layers', 15)}Flow reference<button data-action="inside" title="Open shared flow">Open ${icon('arrow-up-right', 14)}</button>` : `${icon('box', 15)}Atomic block`}</div>
      ${['left', 'right', 'top', 'bottom'].map((p) => `<span class="port ${p}" data-port="${p}" title="Drag to connect"></span>`).join('')}
    </div>`
    })
    .join('')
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

function route(a, b, lane, blocks) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    sx = Math.sign(dx) || 1,
    sy = Math.sign(dy) || 1
  const mx = (a.x + b.x) / 2,
    my = (a.y + b.y) / 2
  if (a === b) {
    const x = a.x + W / 2,
      y = a.y - H / 2,
      d = 44 + lane * 42
    return {
      path: rounded([
        [x, a.y],
        [x + d, a.y],
        [x + d, y - d],
        [a.x, y - d],
        [a.x, y - 6],
      ]),
      x,
      y: y - d,
    }
  }
  // Keep a return arrow visible when it skips steps in a row or column.
  if (Math.abs(dy) < H / 2 && Math.abs(dx) > W * 2) {
    const middle = blocks.filter(
      (c) => c !== a && c !== b && Math.abs(c.x - mx) < Math.abs(dx) / 2 && Math.abs(c.y - my) < H,
    )
    if (middle.length) {
      const y = middle.reduce((v, c) => Math.min(v, c.y), Math.min(a.y, b.y)) - H / 2 - 55 - lane * 42
      return {
        path: rounded([
          [a.x, a.y - H / 2],
          [a.x, y],
          [b.x, y],
          [b.x, b.y - H / 2 - 6],
        ]),
        x: mx,
        y,
      }
    }
  }
  if (Math.abs(dx) < W / 2 && Math.abs(dy) > H * 2) {
    const middle = blocks.filter(
      (c) => c !== a && c !== b && Math.abs(c.y - my) < Math.abs(dy) / 2 && Math.abs(c.x - mx) < W,
    )
    if (middle.length) {
      const x = middle.reduce((v, c) => Math.max(v, c.x), Math.max(a.x, b.x)) + W / 2 + 74 + lane * 48
      return {
        path: rounded([
          [a.x + W / 2, a.y],
          [x, a.y],
          [x, b.y],
          [b.x + W / 2 + 6, b.y],
        ]),
        x,
        y: my,
      }
    }
  }
  if (Math.abs(dx) > W + 48 && (Math.abs(dy) < H + 55 || Math.abs(dx) > Math.abs(dy))) {
    const start = a.x + (sx * W) / 2,
      end = b.x - sx * (W / 2 + 6)
    if (lane) {
      const y = Math.min(a.y, b.y) - H / 2 - lane * 44
      return {
        path: rounded([
          [start, a.y],
          [start + sx * 23, a.y],
          [start + sx * 23, y],
          [end - sx * 20, y],
          [end - sx * 20, b.y],
          [end, b.y],
        ]),
        x: mx,
        y,
      }
    }
    return {
      path: rounded([
        [start, a.y],
        [mx, a.y],
        [mx, b.y],
        [end, b.y],
      ]),
      x: mx,
      y: my,
    }
  }
  const start = a.y + (sy * H) / 2,
    end = b.y - sy * (H / 2 + 6)
  if (lane || Math.abs(dy) < H + 45) {
    const x = Math.max(a.x, b.x) + W / 2 + 60 + lane * 48
    return {
      path: rounded([
        [a.x, start],
        [a.x, start + sy * 30],
        [x, start + sy * 30],
        [x, end - sy * 30],
        [b.x, end - sy * 30],
        [b.x, end],
      ]),
      x,
      y: my,
    }
  }
  return {
    path: rounded([
      [a.x, start],
      [a.x, my],
      [b.x, my],
      [b.x, end],
    ]),
    x: mx,
    y: my,
  }
}

export function wires(flow, selected) {
  const blocks = new Map(flow.blocks.map((b) => [b.id, b]))
  const markers = ['#8793a8', '#6652eb']
    .map(
      (color, i) =>
        `<marker id="tip${i}" viewBox="0 0 10 10" markerWidth="7" markerHeight="7" refX="9" refY="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10L2 5Z" fill="${color}"/></marker>`,
    )
    .join('')
  const labels = [],
    paths = [],
    lanes = new Map()
  for (const arrow of flow.arrows) {
    const key = [arrow.source, arrow.target].sort().join(':')
    const lane = lanes.get(key) || 0
    lanes.set(key, lane + 1)
    const { path, x, y } = route(blocks.get(arrow.source), blocks.get(arrow.target), lane, flow.blocks)
    const active = selected === arrow.id
    paths.push(
      `<g class="wire ${active ? 'on' : ''}" data-edge="${arrow.id}"><path d="${path}" class="hit"/><path d="${path}" marker-end="url(#tip${+active})"/></g>`,
    )
    if (arrow.label)
      labels.push(
        `<div class="label ${active ? 'on' : ''}" data-edge="${arrow.id}" title="${esc(arrow.label)}" style="${locationStyle(x, y)}">${esc(arrow.label)}</div>`,
      )
  }
  $('#wires').innerHTML =
    `<defs>${markers}</defs>` + paths.join('') + '<path id="draft" marker-end="url(#tip1)"/>'
  $('#labels').innerHTML = labels.join('')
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
  <rect x="${view.x - w / 2}" y="${view.y - h / 2}" width="${w}" height="${h}" rx="24" fill="#eceafd" fill-opacity=".5" stroke="#aba4ef" stroke-width="1" vector-effect="non-scaling-stroke"/>
  ${blocks.map((b) => `<rect x="${b.x - W / 2}" y="${b.y - H / 2}" width="${W}" height="${H}" rx="22" fill="${b.ref ? '#9989f6' : '#bbc4d4'}"/>`).join('')}</g></svg>`
  map.onclick = (e) => {
    const rect = map.querySelector('svg').getBoundingClientRect()
    map.dispatchEvent(
      new CustomEvent('navigate', {
        detail: { x: (e.clientX - rect.left - dx) / scale, y: (e.clientY - rect.top - dy) / scale },
      }),
    )
  }
}
