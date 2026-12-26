import { esc, icon } from '../graph/diagram.js'
import { terminals, operationKey, operations } from '../graph/model.js'

export const kinds = {
  added: ['Added', 'plus'],
  modified: ['Changed', 'pencil'],
  removed: ['Removed', 'minus'],
}
export const titleOf = (block, defs) =>
  block.kind ? terminals[block.kind] : block.ref ? defs.get(block.ref) : block
export const tool = (id, symbol, title, label = '') =>
  `<button type="button" id="${id}" aria-label="${title}" title="${title}">${icon(symbol)}${label ? '<span>' + label + '</span>' : ''}</button>`

// Explain edits in terms of the diagram, keeping storage fields out of the reading path.
export function describe(change, pair, definitions) {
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
    else if (kind === 'block' && (fields.includes('name') || fields.includes('ref'))) {
      const previous = pair[0].blocks.find((block) => block.id === id)
      summary = 'Previously ' + titleOf(previous, definitions[0]).name
    } else if (fields.includes('name')) summary = 'Previously ' + before.name
    else if (fields.includes('label'))
      summary = (before.label || 'No label') + ' → ' + (after.label || 'No label')
    else if (fields.includes('description')) summary = 'Description changed'
    else if (fields.includes('source') || fields.includes('target')) summary = 'Rerouted'
    else if (fields.includes('view')) summary = 'View reset'
    else if (fields.includes('trail')) summary = 'Navigation updated'
  }
  return { title, summary }
}

const coordinates = ({ x, y }) => `(${x}, ${y})`
const viewText = (view) =>
  view ? `Zoom ${Number((view.zoom * 100).toFixed(6))}% · Center ${coordinates(view)}` : 'Automatic view'

function trailText(trail, defs) {
  return trail
    .map((step, i) => {
      const via = step.via && defs.get(trail[i - 1].flow).blocks.find((b) => b.id === step.via)
      const use = via ? ' at ' + coordinates(via) : ''
      const view = step.view ? ' · ' + viewText(step.view) : ''
      return defs.get(step.flow).name + use + view
    })
    .join(' / ')
}

// Modified records only contain the changed keys. Look up each endpoint,
// placement and definition in its own version, including the unchanged fields
// needed to identify it. Never read a position from the merged review scene.
function sideContent({ kind, action, id }, data, flow, defs) {
  const parts = []
  const modified = action === 'modified'
  const step = (key) => flow.blocks.find((b) => b.id === key)
  const stepName = (key) => {
    const b = step(key)
    const name = titleOf(b, defs).name
    const repeated = flow.blocks.some((p) => p !== b && titleOf(p, defs).name === name)
    return repeated ? name + ' · ' + coordinates(b) : name
  }
  let item = data
  if (kind === 'block') {
    const b = step(id)
    item = titleOf(b, defs)
    if (data.ref) {
      const repeated = [...defs.values()].some((other) => other !== item && other.name === item.name)
      parts.push('Shared flow reference' + (repeated ? ' · ' + data.ref : ''))
    }
    if ('expanded' in data) parts.push(b.expanded ? 'Expanded' : 'Collapsed')
    if ('x' in data || 'y' in data) parts.push('Position ' + coordinates(b))
    if ('pinned' in data) parts.push(b.pinned ? 'Pinned' : 'Follows steps')
  } else if (kind === 'arrow') {
    const a = flow.arrows.find((arrow) => arrow.id === id)
    item = { name: stepName(a.source) + ' → ' + stepName(a.target), icon: 'move-up-right' }
    if ('label' in data) parts.push(a.label ? 'Condition · ' + a.label : 'No condition')
    if ('auto' in data) parts.push(a.auto ? 'Automatic exit' : 'Explicit connection')
  } else if (kind === 'flow') {
    item = flow
    if (modified && 'entry' in data)
      parts.push(flow.entry ? 'Starts at ' + stepName(flow.entry) : 'No starting block')
    if ('view' in data && (modified || data.view)) parts.push(viewText(flow.view))
  } else {
    item = { name: data.name || 'Project settings', icon: 'workflow' }
    if (data.main) parts.push('Main flow · ' + defs.get(data.main).name)
    if (data.trail) parts.push(trailText(data.trail, defs))
  }
  const symbol = operationKey(item.icon)
  const operation = kind === 'project' ? 'Project' : operations[symbol]?.[0]
  if (modified && data.icon && !('description' in data)) parts.unshift('Operation · ' + operation)
  if ('description' in data && !data.ref && (modified || data.description)) {
    const description = data.description || 'No description'
    if (kind === 'arrow') parts.push(description)
    else parts.unshift(description)
  }
  const meaning = operation ? ` role="img" aria-label="${esc(operation)}" title="${esc(operation)}"` : ''
  const title = `<span${meaning}>${icon(symbol, 17)}</span><strong dir="auto">${esc(item.name)}</strong>`
  const fields = parts.map((text) => `<div dir="auto">${esc(text)}</div>`).join('')
  return { title, fields }
}

export function changeDetail(change, pair, defs) {
  return [change.before, change.after]
    .map((data, i) => {
      const label = i ? 'After' : 'Before'
      const { title, fields } = data
        ? sideContent(change, data, pair[i], defs[i])
        : { title: '<span class="change-missing">Not present</span>' }
      const body = fields
        ? `<div class="change-values">${icon(i ? 'plus' : 'minus', 15)}<div>${fields}</div></div>`
        : ''
      return `<section tabindex="0" aria-label="${label}">
        <div class="change-name"><span>${label}</span>${title}</div>${body}</section>`
    })
    .join('')
}
