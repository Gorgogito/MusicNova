import { expect, test } from 'vitest'
import { clampDock, GROUPS, groupOf, MIN_DOCK, MIN_TIMELINE } from './panels'

test('cada panel está en un solo grupo', () => {
  const all = GROUPS.flatMap((g) => g.panels)
  expect(new Set(all).size).toBe(all.length)
  expect(all).toHaveLength(11)
  for (const p of all) expect(groupOf(p).panels).toContain(p)
})

test('el panel inferior nunca deja la línea de tiempo por debajo de su mínimo', () => {
  expect(clampDock(300, 700)).toBe(300)
  expect(clampDock(900, 700)).toBe(700 - MIN_TIMELINE)
  expect(clampDock(10, 700)).toBe(MIN_DOCK)
  expect(clampDock(300, 200)).toBe(MIN_DOCK)
})
