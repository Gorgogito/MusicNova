import { describe, expect, test } from 'vitest'
import type { Clip } from './api'
import { clipEnd, moveClip, setFadeIn, snapTo, splitAt, splitClip, trimEnd, trimStart } from './clips'

const clip = (patch: Partial<Clip> = {}): Clip => ({ id: 'a', start: 2, source_start: 1, length: 4, fade_in: 0.5, fade_out: 0.5, ...patch }) as Clip

describe('dividir', () => {
  test('las dos mitades cubren el mismo audio, sin huecos', () => {
    const [l, r] = splitClip([clip()], 'a', 3)!
    expect(clipEnd(l)).toBe(r.start)
    expect(r.source_start).toBe(l.source_start + l.length)
    expect(l.length + r.length).toBe(4)
    expect([l.fade_in, l.fade_out, r.fade_in, r.fade_out]).toEqual([0.5, 0, 0, 0.5])
    expect(r.id).not.toBe(l.id)
  })
  test('fuera del clip o en su borde no hace nada', () => {
    for (const at of [1, 2, 6, 9]) expect(splitClip([clip()], 'a', at)).toBeNull()
  })
  test('sin selección divide todos los clips bajo el cabezal', () => {
    const list = [clip(), clip({ id: 'b' }), clip({ id: 'c', start: 20 })]
    expect(splitAt(list, 3)).toHaveLength(5)
    expect(splitAt(list, 3, 'b')).toHaveLength(4)
  })
})

describe('mover y recortar', () => {
  test('no se sale del principio de la canción', () => expect(moveClip(clip(), -3).start).toBe(0))
  test('el borde izquierdo no pasa del principio del audio', () => {
    const c = trimStart(clip(), 0)
    expect([c.start, c.source_start, c.length]).toEqual([1, 0, 5])
  })
  test('el borde derecho no pasa del final del audio', () => expect(clipEnd(trimEnd(clip(), 99, 6))).toBe(7))
  test('los fundidos no se solapan', () => expect(setFadeIn(clip(), 10).fade_in).toBe(3.5))
})

test('ajusta al pulso más cercano solo si está a tiro', () => {
  expect(snapTo([0, 1, 2], 1.1, 0.2)).toBe(1)
  expect(snapTo([0, 1, 2], 1.4, 0.2)).toBe(1.4)
  expect(snapTo([], 1.4, 0.2)).toBe(1.4)
})
