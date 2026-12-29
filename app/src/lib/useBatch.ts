import { useCallback, useRef, useState } from 'react'
import { api, errorMessage, events, type ProjectView, type SeparationResult } from './api'
import { tr, trBackend } from '../i18n'

// Cola por lotes: abre (o importa) cada canción de una en una y le aplica la separación y el
// análisis. Vive en App para seguir trabajando al cambiar de pantalla.

export type BatchStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed' | 'cancelled'

export interface BatchItem {
  id: string
  label: string
  /** Proyecto existente… */
  dir?: string
  /** …o archivo de audio por importar. */
  file?: string
  status: BatchStatus
  message: string
  progress: number
}

export interface BatchOptions {
  separate: boolean
  analyze: boolean
  lyrics: boolean
  modelId: string
  lyricsModelId?: string
  device: string
  /** Omitir lo que el proyecto ya tiene (stems y análisis). */
  skipDone: boolean
}

export type Outcome = { kind: 'done'; result: unknown } | { kind: 'failed'; error: string } | { kind: 'cancelled' }

/** Espera el final de trabajos del proceso de IA por su identificador. */
export async function jobWaiter() {
  const outcomes = new Map<string, Outcome>()
  const waiting = new Map<string, (o: Outcome) => void>()
  const progress = new Map<string, (p: number, m: string) => void>()
  const unlisten = await events.worker((ev) => {
    if (!('job_id' in ev.data)) return
    const id = ev.data.job_id
    if (ev.event === 'job.progress') {
      progress.get(id)?.(ev.data.progress, ev.data.message)
      return
    }
    const o: Outcome | null =
      ev.event === 'job.done'
        ? { kind: 'done', result: ev.data.result }
        : ev.event === 'job.failed'
          ? { kind: 'failed', error: ev.data.error }
          : ev.event === 'job.cancelled'
            ? { kind: 'cancelled' }
            : null
    if (!o) return
    const w = waiting.get(id)
    if (w) {
      waiting.delete(id)
      w(o)
    } else outcomes.set(id, o)
  })
  return {
    wait: (id: string, onProgress: (p: number, m: string) => void) =>
      new Promise<Outcome>((ok) => {
        const done = outcomes.get(id)
        if (done) return ok(done)
        progress.set(id, onProgress)
        waiting.set(id, ok)
      }),
    dispose: () => unlisten(),
  }
}

const hasStems = (p: ProjectView) => p.tracks.some((t) => t.file.startsWith('audio/stems/'))

export function useBatch(onFinished: () => void, onError: (m: string) => void) {
  const [items, setItems] = useState<BatchItem[]>([])
  const [running, setRunning] = useState(false)
  const cancelled = useRef(false)
  const currentJob = useRef<string | null>(null)

  const patch = useCallback((id: string, p: Partial<BatchItem>) => {
    setItems((list) => list.map((i) => (i.id === id ? { ...i, ...p } : i)))
  }, [])

  const run = useCallback(
    async (queue: BatchItem[], options: BatchOptions) => {
      if (running || queue.length === 0) return
      cancelled.current = false
      setItems(queue.map((i) => ({ ...i, status: 'pending', message: '', progress: 0 })))
      setRunning(true)
      const waiter = await jobWaiter()
      try {
        await api.pause().catch(() => {})
        for (const item of queue) {
          if (cancelled.current) {
            patch(item.id, { status: 'cancelled', message: tr('Cancelado') })
            continue
          }
          patch(item.id, { status: 'running', message: tr('Abriendo proyecto…'), progress: 0 })
          try {
            let project = item.file ? await api.importAudio(item.file) : await api.openProject(item.dir!)
            let did = 0
            const runJob = async (start: () => Promise<{ job_id: string }>, label: string) => {
              patch(item.id, { message: label, progress: 0 })
              const { job_id } = await start()
              currentJob.current = job_id
              const o = await waiter.wait(job_id, (p, m) => patch(item.id, { progress: p, message: `${label} · ${trBackend(m)}` }))
              currentJob.current = null
              if (o.kind === 'failed') throw new Error(o.error)
              return o.kind === 'done' ? o.result : null
            }
            if (options.separate && !(options.skipDone && hasStems(project))) {
              const result = (await runJob(() => api.separateStart(options.modelId, options.device), tr('Separando'))) as SeparationResult | null
              if (result) {
                project = await api.separateApply(result.stems)
                did++
              }
            }
            if (options.analyze && !cancelled.current && !(options.skipDone && project.analysis)) {
              const result = await runJob(() => api.analyzeStart(options.device), tr('Analizando'))
              if (result) {
                await api.analysisApply()
                did++
              }
            }
            if (options.lyrics && !cancelled.current && !(options.skipDone && project.lyrics)) {
              const result = await runJob(() => api.lyricsStart(options.lyricsModelId, 'auto', options.device), tr('Transcribiendo la letra'))
              if (result) {
                await api.lyricsApply()
                did++
              }
            }
            if (cancelled.current && did === 0) patch(item.id, { status: 'cancelled', message: tr('Cancelado') })
            else patch(item.id, { status: did > 0 ? 'done' : 'skipped', message: did > 0 ? tr('Listo') : tr('Ya estaba hecho'), progress: 1 })
          } catch (e) {
            patch(item.id, { status: 'failed', message: errorMessage(e) })
          }
        }
      } catch (e) {
        onError(errorMessage(e))
      } finally {
        waiter.dispose()
        setRunning(false)
        onFinished()
      }
    },
    [running, patch, onFinished, onError],
  )

  const cancel = useCallback(() => {
    cancelled.current = true
    const id = currentJob.current
    if (id) api.worker('jobs.cancel', { job_id: id }).catch(() => {})
  }, [])

  const clear = useCallback(() => setItems([]), [])

  return { items, running, run, cancel, clear }
}
