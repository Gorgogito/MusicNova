import { useCallback, useEffect, useState } from 'react'
import type { ProjectView } from './api'

// «Preparar canción»: separa los stems, analiza y, si se pide, transcribe la letra, uno detrás de
// otro. Vive en App y usa los mismos trabajos que los paneles, así que se ven y se cancelan igual.

export type PrepareStep = 'separate' | 'analyze' | 'lyrics'

/** Pasos que le faltan a una canción. */
export function missingSteps(p: ProjectView, withLyrics: boolean): PrepareStep[] {
  const out: PrepareStep[] = []
  if (!p.tracks.some((t) => t.file.startsWith('audio/stems/'))) out.push('separate')
  if (!p.analysis) out.push('analyze')
  if (withLyrics && !p.lyrics) out.push('lyrics')
  return out
}

interface Plan {
  dir: string
  lyrics: boolean
  total: number
  current: PrepareStep | null
}

export interface PrepareState {
  /** Paso en curso (desde 1) y total; `null` si no se está preparando. */
  progress: { step: number; total: number } | null
}

/**
 * `busy`: hay un trabajo en marcha. `run` lanza el trabajo de un paso. Si un paso termina sin dejar
 * su resultado (falló o se canceló) la preparación se detiene: el trabajo ya mostró el motivo.
 */
export function usePrepare(project: ProjectView | null, busy: boolean, run: (step: PrepareStep) => void, onDone: (name: string) => void) {
  const [plan, setPlan] = useState<Plan | null>(null)

  useEffect(() => {
    if (!plan || busy) return
    const missing = project && project.dir === plan.dir ? missingSteps(project, plan.lyrics) : null
    const next = missing?.[0]
    if (!missing || (plan.current && missing.includes(plan.current))) {
      // La cola avanza al terminar cada trabajo, que es un suceso externo.
      // oxlint-disable-next-line react/set-state-in-effect
      setPlan(null)
    } else if (!next) {
      setPlan(null)
      onDone(project!.project.name)
    } else {
      setPlan({ ...plan, current: next })
      run(next)
    }
  }, [plan, busy, project, run, onDone])

  const start = useCallback(
    (lyrics: boolean) => {
      if (project) setPlan({ dir: project.dir, lyrics, total: missingSteps(project, lyrics).length, current: null })
    },
    [project],
  )

  const left = plan && project ? missingSteps(project, plan.lyrics).length : 0
  return {
    progress: plan ? { step: Math.min(plan.total, plan.total - left + 1), total: plan.total } : null,
    start,
  }
}
