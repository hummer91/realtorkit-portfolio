export const directions = new Map([
  ['SS', '남향'], ['EE', '동향'], ['ES', '남동향'], ['WS', '남서향'], ['WW', '서향'], ['EN', '북동향'], ['NN', '북향'], ['WN', '북서향'],
])

const labels = new Set(directions.values())

export function directionLabel(value) {
  return directions.get(value) ?? (labels.has(value) ? value : `향 미확인(${value})`)
}
