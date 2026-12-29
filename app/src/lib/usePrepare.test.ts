import { expect, test } from 'vitest'
import type { ProjectView } from './api'
import { missingSteps } from './usePrepare'

const project = (files: string[], analysis: unknown, lyrics: unknown) => ({ tracks: files.map((file) => ({ file })), analysis, lyrics }) as unknown as ProjectView

test('solo quedan los pasos que faltan, en orden', () => {
  expect(missingSteps(project(['audio/original.wav'], null, null), true)).toEqual(['separate', 'analyze', 'lyrics'])
  expect(missingSteps(project(['audio/original.wav'], null, null), false)).toEqual(['separate', 'analyze'])
  expect(missingSteps(project(['audio/stems/x/vocals.flac'], {}, null), true)).toEqual(['lyrics'])
  expect(missingSteps(project(['audio/stems/x/vocals.flac'], {}, {}), true)).toEqual([])
})

test('una pista generada no cuenta como separación', () => {
  expect(missingSteps(project(['audio/generated/x.wav'], {}, null), false)).toEqual(['separate'])
})
