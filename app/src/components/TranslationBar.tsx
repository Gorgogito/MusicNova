import { useEffect, useRef, useState } from 'react'
import { api, errorMessage, type Lyrics, type ModelInfo } from '../lib/api'
import { languageName } from '../lib/lyrics'
import { jobWaiter } from '../lib/useBatch'
import { translationModels, TRANSLATION_TARGETS } from '../lib/translation'
import { Icon } from './Icon'
import { tr, trBackend } from '../i18n'

interface Props {
  lyrics: Lyrics
  workerReady: boolean
  onChange: (l: Lyrics) => void
  onOpenModels: () => void
  onError: (m: string) => void
}

/** Traduce la letra a otro idioma con modelos locales (Opus-MT) y guarda la traducción línea a línea. */
export function TranslationBar({ lyrics, workerReady, onChange, onOpenModels, onError }: Props) {
  const [target, setTarget] = useState(lyrics.translation_language ?? (lyrics.language === 'es' ? 'en' : 'es'))
  const [installed, setInstalled] = useState<Set<string> | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [job, setJob] = useState<{ id: string | null; progress: number; message: string } | null>(null)
  const cancelled = useRef(false)

  useEffect(() => {
    if (!workerReady || job) return
    api
      .worker<{ models: ModelInfo[] }>('models.list')
      .then((r) => {
        const mt = r.models.filter((m) => m.task === 'translation')
        setInstalled(new Set(mt.filter((m) => m.installed).map((m) => m.id)))
        setNames(Object.fromEntries(mt.map((m) => [m.id, m.name])))
      })
      .catch((e) => onError(errorMessage(e)))
  }, [workerReady, job, onError])

  const needed = translationModels(lyrics.language, target)
  const missing = needed?.filter((m) => !installed?.has(m)) ?? []
  const hasTranslation = lyrics.lines.some((l) => l.translation)

  const run = async () => {
    if (!needed || missing.length > 0) return
    cancelled.current = false
    setJob({ id: null, progress: 0, message: tr('preparando…') })
    const waiter = await jobWaiter()
    try {
      const { job_id } = await api.worker<{ job_id: string }>('tasks.run', {
        task: 'translate_lyrics',
        params: { lines: lyrics.lines.map((l) => l.text), source: lyrics.language, target },
      })
      setJob({ id: job_id, progress: 0, message: tr('preparando…') })
      const out = await waiter.wait(job_id, (p, m) => setJob({ id: job_id, progress: p, message: trBackend(m) }))
      if (out.kind === 'failed') throw new Error(trBackend(out.error))
      if (out.kind === 'done') {
        const result = out.result as { translations: string[] }
        onChange({
          ...lyrics,
          translation_language: target,
          lines: lyrics.lines.map((l, i) => ({ ...l, translation: result.translations[i]?.trim() || undefined })),
        })
      }
    } catch (e) {
      onError(errorMessage(e))
    } finally {
      waiter.dispose()
      setJob(null)
    }
  }

  const cancel = () => {
    if (job?.id) api.worker('jobs.cancel', { job_id: job.id }).catch(() => {})
  }

  if (job) {
    return (
      <div className="panel-row small">
        <strong>{tr('Traduciendo la letra')}</strong>
        <span className="muted">{job.message}</span>
        <button className="btn ghost small" onClick={cancel} disabled={!job.id}>
          <Icon name="x" size={14} /> {tr('Cancelar')}
        </button>
        <div className="progress" style={{ flex: 1, minWidth: 120 }}>
          <div style={{ width: `${job.progress * 100}%` }} />
        </div>
      </div>
    )
  }

  return (
    <div className="panel-row small translation-bar">
      <span className="muted">{tr('Traducir a')}</span>
      <select className="compact" value={target} onChange={(e) => setTarget(e.target.value)} aria-label={tr('Idioma de la traducción')}>
        {TRANSLATION_TARGETS.filter((c) => c !== lyrics.language).map((c) => (
          <option key={c} value={c}>
            {languageName(c)}
          </option>
        ))}
      </select>
      {needed === null ? (
        <span className="muted">{tr('No hay modelo para traducir desde {lang}.', { lang: languageName(lyrics.language) })}</span>
      ) : missing.length > 0 ? (
        <>
          <span className="muted">
            {tr('Faltan modelos: {names}', { names: missing.map((m) => trBackend(names[m] ?? m)).join(' · ') })}
          </span>
          <button className="btn small" onClick={onOpenModels}>
            <Icon name="download" size={14} /> {tr('Ver modelos')}
          </button>
        </>
      ) : (
        <button className="btn small" disabled={!workerReady} onClick={run}>
          <Icon name="lyrics" size={14} /> {hasTranslation ? tr('Volver a traducir') : tr('Traducir')}
        </button>
      )}
      {hasTranslation && (
        <button
          className="btn ghost small"
          onClick={() => onChange({ ...lyrics, translation_language: null, lines: lyrics.lines.map(({ translation: _t, ...l }) => l) })}
        >
          {tr('Quitar traducción')}
        </button>
      )}
    </div>
  )
}
