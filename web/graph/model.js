export const id = () => crypto.randomUUID()
// Pick the operation by its main result. The fill independently conveys block type.
export const operationGroups = {
  Interaction: {
    user: ['User input', 'Ask the user for a value, choice or confirmation.'],
    eye: ['Display', 'Show information on the current screen.'],
    mail: ['Messaging', 'Deliver a message to a person by email, chat or notification.'],
    terminal: ['Command line', 'Read a command or run a shell process.'],
  },
  Resources: {
    'file-text': ['Disk file', 'Work with files and folders on disk, including CSV files.'],
    database: ['App storage', 'Read or update persistent application records.'],
    globe: ['Network', 'Open a connection or exchange data with a remote service.'],
    plug: ['Device', 'Read a sensor or control connected hardware.'],
  },
  Data: {
    search: ['Search', 'Find or filter items that match a condition.'],
    'code-xml': ['Transform', 'Parse, format or convert data into another representation.'],
    calculator: ['Calculation', 'Compute a number, total or statistic.'],
    'list-checks': ['Validation', 'Check whether data follows the required rules.'],
  },
  'Flow control': {
    split: ['Decision', 'Choose which path to follow based on a condition.'],
    repeat: ['Repeat', 'Run a step for each item or while a condition holds.'],
    hourglass: ['Wait', 'Pause until a deadline, signal or condition is reached.'],
    zap: ['Event', 'Publish or handle a signal that triggers work.'],
  },
  Runtime: {
    settings: ['Settings', 'Read or change options that configure the application.'],
    flag: ['State', 'Read or change a temporary value in the running application.'],
    workflow: ['Coordination', 'Start tasks together or synchronize their results.'],
    power: ['Lifecycle', 'Initialize a component or shut it down and release its resources.'],
  },
  Support: {
    'shield-check': ['Access control', 'Verify identity or check permission to perform an action.'],
    'triangle-alert': ['Recovery', 'Handle a failure, retry or switch to a fallback.'],
    activity: ['Logging', 'Record diagnostic events, errors or performance measurements.'],
    box: ['General', 'Use for a step whose specific purpose is still undecided.'],
  },
}
export const operations = Object.assign({}, ...Object.values(operationGroups))

// Resolve older project icons without rewriting a saved project on open.
export function operationKey(key) {
  if (key === 'file-spreadsheet') return 'file-text'
  if (key === 'layers') return 'repeat'
  return key
}

export const makeFlow = (details) => ({
  id: id(),
  ...details,
  blocks: [],
  arrows: [],
  entry: null,
  view: null,
})
const makeArrow = (source, target) => ({ id: id(), source, target, label: '' })

export const terminals = {
  entry: {
    name: 'Entry',
    icon: 'play',
    description: 'The flow starts here. Draw an arrow to the block that should run first.',
  },
  end: {
    name: 'End',
    icon: 'square',
    description: 'The flow finishes here. Multiple branches can lead to this block.',
  },
}

export const firstArrow = (flow) => flow.arrows.find((a) => a.source === flow.entry)

// Nominal edge-to-edge and row-center spacing, in sync with flow_designer/layout.py.
export const COLUMN_GAP = 100
export const ROW_PITCH = 184

// Older flows store the first step directly in entry. Keep that choice as the
// destination of the new Entry arrow, including when extracting a subflow.
export function syncTerminals(flow) {
  let entry = flow.blocks.find((b) => b.kind === 'entry')
  if (!entry) {
    entry = { id: id(), kind: 'entry' }
    flow.blocks.unshift(entry)
    flow.blocks.push({ id: id(), kind: 'end' })
    if (flow.entry) flow.arrows.push(makeArrow(entry.id, flow.entry))
    flow.entry = entry.id
  }
  const end = flow.blocks.find((b) => b.kind === 'end')
  const steps = flow.blocks.filter((b) => !b.kind)
  if (steps.length && !firstArrow(flow)) flow.arrows.push(makeArrow(entry.id, steps[0].id))

  // Only implicit exits disappear when another transition is drawn. Explicit
  // End branches (including labeled ones) are part of the user's design.
  const connected = new Set(flow.arrows.filter((a) => !a.auto).map((a) => a.source))
  flow.arrows = flow.arrows.filter((a) => {
    if (!a.auto) return true
    if (connected.has(a.source)) return false
    connected.add(a.source)
    return true
  })
  for (const b of steps) {
    if (!connected.has(b.id)) flow.arrows.push({ ...makeArrow(b.id, end.id), auto: true })
  }
  positionTerminals(flow)
}

export function positionTerminals(flow, blocks = flow.blocks) {
  const entry = blocks.find((b) => b.kind === 'entry')
  const end = blocks.find((b) => b.kind === 'end')
  if (entry.pinned && end.pinned) return
  const start = firstArrow(flow)
  const exits = flow.arrows.filter((a) => a.target === end.id)
  const sources = new Set(exits.map((a) => a.source))
  // Keep the distance independent of a step's title. Even a 240 px open
  // block leaves 47 px of wire to Entry. See boundaries() in flow_designer/layout.py.
  const gap = (labeled) => (labeled ? 360 : 205)
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const b of blocks) {
    if (b.kind) continue
    left = Math.min(left, b.x)
    right = Math.max(right, b.x)
    if (sources.has(b.id)) {
      top = Math.min(top, b.y)
      bottom = Math.max(bottom, b.y)
    }
  }
  if (!entry.pinned) {
    entry.x = start ? left - gap(start.label) : -260
    entry.y = blocks.find((b) => b.id === start?.target)?.y ?? 0
  }
  if (!end.pinned) {
    end.x = start ? right + gap(exits.some((a) => a.label)) : 260
    end.y = exits.length ? (top + bottom) / 2 : entry.y
  }
}

export function connectBlocks(flow, source, target) {
  if (source === flow.entry) {
    const first = firstArrow(flow)
    first.target = target
    return first
  }
  const existing = flow.arrows.find((a) => a.auto && a.source === source && a.target === target)
  if (existing) {
    delete existing.auto
    return existing
  }
  const arrow = makeArrow(source, target)
  flow.arrows.push(arrow)
  return arrow
}

export function uses(project, ref) {
  return project.flows.flatMap((flow) =>
    flow.blocks.filter((b) => b.ref === ref).map((block) => ({ flow, block })),
  )
}

export function addBlock(flow, item, point) {
  const block = { id: id(), ...item, ...point }
  flow.blocks.splice(
    flow.blocks.findIndex((b) => b.kind === 'end'),
    0,
    block,
  )
  return block
}

export function removeBlocks(flow, selected) {
  flow.blocks = flow.blocks.filter((b) => !selected.has(b.id))
  flow.arrows = flow.arrows.filter((a) => !selected.has(a.source) && !selected.has(a.target))
}

export function convert(project, block) {
  const { name, description, icon } = block
  const flow = makeFlow({ name, description, icon })
  project.flows.push(flow)
  delete block.name
  delete block.description
  delete block.icon
  block.ref = flow.id
  return flow
}

// A single entry point cannot represent multiple distinct incoming destinations.
export function extractionEntry(flow, selected) {
  const targets = new Set(
    flow.arrows.filter((a) => selected.has(a.target) && !selected.has(a.source)).map((a) => a.target),
  )
  if (targets.size > 1) return null
  return targets.values().next().value ?? selected.values().next().value
}

export function extract(project, flow, selected, details) {
  const entry = extractionEntry(flow, selected)
  if (!entry) throw new Error('Choose a selection with one entry point.')
  const child = makeFlow(details)
  child.entry = entry
  child.blocks = flow.blocks.filter((b) => selected.has(b.id))
  const { x, y } = child.blocks.find((b) => b.id === entry)
  const ref = addBlock(flow, { ref: child.id }, { x, y })
  flow.blocks = flow.blocks.filter((b) => !selected.has(b.id))
  const departures = flow.arrows.filter((a) => selected.has(a.source) && !selected.has(a.target))
  // If one branch ends here and another continues in the caller, the
  // reference needs both paths. Preserve a single implicit exit as explicit.
  const exitSteps = new Set(departures.map((a) => a.source))
  const earlyExit = departures.find((a) => a.auto)
  if (earlyExit && departures.some((a) => !a.auto)) delete earlyExit.auto
  flow.arrows = flow.arrows.filter((a) => {
    if (selected.has(a.source) && selected.has(a.target)) {
      child.arrows.push(a)
      return false
    }
    if (selected.has(a.source)) a.source = ref.id
    if (selected.has(a.target)) a.target = ref.id
    return true
  })
  syncTerminals(child)
  const end = child.blocks.find((b) => b.kind === 'end')
  const finished = new Set(child.arrows.filter((a) => a.target === end.id).map((a) => a.source))
  for (const source of exitSteps) {
    if (!finished.has(source)) child.arrows.push(makeArrow(source, end.id))
  }
  project.flows.push(child)
  return ref
}

// Copy the entire reachable subgraph once, including cycles and shared descendants.
export function independent(project, block, name) {
  const original = new Map(project.flows.map((f) => [f.id, f]))
  const copies = new Map()
  function reserve(key) {
    if (!copies.has(key)) copies.set(key, { ...structuredClone(original.get(key)), id: id() })
    return copies.get(key)
  }
  const root = reserve(block.ref)
  root.name = name
  for (const flow of copies.values()) {
    for (const b of flow.blocks) if (b.ref) b.ref = reserve(b.ref).id
    project.flows.push(flow)
  }
  block.ref = root.id
}

function reachable(start, edges) {
  const found = new Set([start])
  for (const key of found) for (const next of edges.get(key) ?? []) found.add(next)
  return found
}

export function analyze(project) {
  const issues = []
  const references = new Map()
  const counts = new Map()
  for (const flow of project.flows) {
    const edges = new Map(flow.blocks.map((b) => [b.id, []]))
    for (const a of flow.arrows) edges.get(a.source).push(a.target)
    const reached = reachable(flow.entry, edges)
    if (!firstArrow(flow)) issues.push({ flow, reason: 'Empty flow' })
    const refs = flow.blocks.filter((b) => b.ref)
    references.set(
      flow.id,
      refs.map((b) => b.ref),
    )
    for (const b of refs) counts.set(b.ref, (counts.get(b.ref) ?? 0) + 1)
    for (const block of flow.blocks) {
      if (block.kind) continue
      if (!reached.has(block.id)) issues.push({ flow, block, reason: 'Unreachable block' })
      if (!block.ref && !block.description.trim()) issues.push({ flow, block, reason: 'Missing description' })
    }
  }
  const used = reachable(project.main, references)
  // Iterative DFS keeps the containment check independent of arrow loops and call stack limits.
  const active = new Set(),
    done = new Set()
  const byId = new Map(project.flows.map((f) => [f.id, f]))
  for (const flow of project.flows) {
    if (!used.has(flow.id)) issues.push({ flow, reason: 'Unused flow' })
    const stack = [{ flow }]
    while (stack.length) {
      const item = stack.pop(),
        key = item.flow.id
      if (item.exit) {
        active.delete(key)
        done.add(key)
      } else if (active.has(key)) {
        issues.push({ flow: item.parent, block: item.block, reason: 'Recursive reference' })
      } else if (!done.has(key)) {
        active.add(key)
        stack.push({ flow: item.flow, exit: true })
        for (const b of item.flow.blocks) {
          if (b.ref) stack.push({ flow: byId.get(b.ref), parent: item.flow, block: b })
        }
      }
    }
  }
  return { issues, counts }
}
