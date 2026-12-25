export const id = () => crypto.randomUUID()
export const icons = [
  'box',
  'terminal',
  'file-spreadsheet',
  'eye',
  'database',
  'layers',
  'list-checks',
  'file-text',
  'settings',
  'code-xml',
  'globe',
  'mail',
  'user',
  'shield-check',
  'zap',
  'workflow',
]
export const makeFlow = (details) => ({
  id: id(),
  ...details,
  blocks: [],
  arrows: [],
  entry: null,
  view: null,
})
export const makeArrow = (source, target, label = '') => ({ id: id(), source, target, label })

export function uses(project, ref) {
  return project.flows.flatMap((flow) =>
    flow.blocks.filter((b) => b.ref === ref).map((block) => ({ flow, block })),
  )
}

export function addBlock(flow, item, point) {
  const block = { id: id(), ...item, ...point }
  flow.blocks.push(block)
  flow.entry ??= block.id
  return block
}

export function removeBlocks(flow, selected) {
  flow.blocks = flow.blocks.filter((b) => !selected.has(b.id))
  flow.arrows = flow.arrows.filter((a) => !selected.has(a.source) && !selected.has(a.target))
  if (selected.has(flow.entry)) flow.entry = flow.blocks[0]?.id ?? null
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
  if (selected.has(flow.entry)) targets.add(flow.entry)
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
  flow.arrows = flow.arrows.filter((a) => {
    if (selected.has(a.source) && selected.has(a.target)) {
      child.arrows.push(a)
      return false
    }
    if (selected.has(a.source)) a.source = ref.id
    if (selected.has(a.target)) a.target = ref.id
    return true
  })
  if (selected.has(flow.entry)) flow.entry = ref.id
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
    if (!flow.entry) issues.push({ flow, reason: 'Empty flow' })
    const refs = flow.blocks.filter((b) => b.ref)
    references.set(
      flow.id,
      refs.map((b) => b.ref),
    )
    for (const b of refs) counts.set(b.ref, (counts.get(b.ref) ?? 0) + 1)
    for (const block of flow.blocks) {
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
