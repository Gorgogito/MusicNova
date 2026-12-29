/** Paneles del Estudio. Se abren en el panel inferior, agrupados por lo que se quiere hacer. */
export type Panel = 'separate' | 'export' | 'practice' | 'analysis' | 'lyrics' | 'mix' | 'master' | 'record' | 'transcription' | 'generate' | 'instruments'

export type GroupId = 'prepare' | 'create' | 'mix' | 'practice' | 'export'

export const GROUPS: { id: GroupId; icon: string; panels: Panel[] }[] = [
  { id: 'prepare', icon: 'model', panels: ['separate', 'analysis', 'lyrics', 'transcription'] },
  { id: 'create', icon: 'mic', panels: ['record', 'instruments', 'generate'] },
  { id: 'mix', icon: 'sliders', panels: ['mix', 'master'] },
  { id: 'practice', icon: 'music', panels: ['practice'] },
  { id: 'export', icon: 'download', panels: ['export'] },
]

export const groupOf = (panel: Panel) => GROUPS.find((g) => g.panels.includes(panel))!

/** Altura mínima del panel inferior y de la línea de tiempo (px). */
export const MIN_DOCK = 140
export const MIN_TIMELINE = 150

/** Altura del panel inferior sin que la línea de tiempo baje de su mínimo. `available`: lo que se reparten. */
export function clampDock(height: number, available: number): number {
  return Math.round(Math.max(MIN_DOCK, Math.min(height, available - MIN_TIMELINE)))
}
