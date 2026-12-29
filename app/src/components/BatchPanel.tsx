import { useEffect, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { api, errorMessage, type AppInfo, type ModelInfo, type ProjectSummary } from '../lib/api'
import type { BatchItem, BatchStatus, useBatch } from '../lib/useBatch'
import { Icon } from './Icon'
import { tr, plural, trBackend } from '../i18n'

interface Props {
  info: AppInfo | null
  selected: ProjectSummary[]
  batch: ReturnType<typeof useBatch>
  workerReady: boolean
  onOpenModels: () => void
  onError: (m: string) => void
}

const STATUS_LABEL: Record<BatchStatus, string> = {
  pending: tr('En cola'),
  running: tr('Procesando'),
  done: tr('Listo'),
  skipped: tr('Omitido'),
  failed: tr('Falló'),
  cancelled: tr('Cancelado'),
}

const fileName = (p: string) => p.split(/[/\\]/).pop() ?? p

/** Cola por lotes: separar y analizar varias canciones, de una en una. */
export function BatchPanel({ info, selected, batch, workerReady, onOpenModels, onError }: Props) {
  const [files, setFiles] = useState<string[]>([])
  const [models, setModels] = useState<ModelInfo[] | null>(null)
  const [modelId, setModelId] = useState('')
  const [device, setDevice] = useState('auto')
  const [separate, setSeparate] = useState(true)
  const [analyze, setAnalyze] = useState(true)
  const [lyrics, setLyrics] = useState(false)
  const [lyricsModelId, setLyricsModelId] = useState<string | undefined>()
  const [skipDone, setSkipDone] = useState(true)

  useEffect(() => {
    if (!workerReady) return
    api
      .worker<{ models: ModelInfo[] }>('models.list')
      .then((r) => {
        const installed = r.models.filter((m) => m.task === 'separation' && m.installed)
        setModels(installed)
        setLyricsModelId(
          r.models.filter((m) => m.task === 'lyrics' && m.installed).sort((a, b) => Number(b.priority ?? 0) - Number(a.priority ?? 0))[0]?.id,
        )
        setModelId((cur) => (installed.some((m) => m.id === cur) ? cur : (installed[0]?.id ?? '')))
      })
      .catch((e) => onError(errorMessage(e)))
  }, [workerReady, onError])

  const addFiles = async () => {
    const picked = await open({
      multiple: true,
      directory: false,
      filters: [{ name: tr('Audio'), extensions: info?.supported_extensions ?? ['wav', 'mp3', 'flac'] }],
    })
    if (Array.isArray(picked)) setFiles((f) => [...new Set([...f, ...picked])])
  }

  const queue: BatchItem[] = [
    ...selected.map((p) => ({ id: `p:${p.dir}`, label: p.name, dir: p.dir, status: 'pending' as const, message: '', progress: 0 })),
    ...files.map((f) => ({ id: `f:${f}`, label: fileName(f), file: f, status: 'pending' as const, message: '', progress: 0 })),
  ]
  const needsModel = separate && !modelId
  const canStart = workerReady && queue.length > 0 && (separate || analyze || (lyrics && !!lyricsModelId)) && !needsModel && !batch.running

  const { items, running } = batch
  return (
    <div className="panel batch-panel">
      <div className="panel-row">
        <strong>{tr('Procesar por lotes')}</strong>
        <span className="small muted">
          {tr('Separa y analiza las canciones elegidas una tras otra. No uses el Estudio mientras dura.')}
        </span>
      </div>
      {!workerReady && <span className="muted small">{tr('El proceso de IA se está iniciando…')}</span>}
      {separate && models && models.length === 0 && (
        <div className="panel-row">
          <span className="small">{tr('Para separar stems necesitas descargar un modelo de separación (una sola vez).')}</span>
          <button className="btn small" onClick={onOpenModels}>
            <Icon name="download" size={14} /> {tr('Ver modelos')}
          </button>
        </div>
      )}
      {!running && items.length === 0 && (
        <>
          <div className="panel-row">
            <label className="check">
              <input type="checkbox" checked={separate} onChange={(e) => setSeparate(e.target.checked)} /> {tr('Separar stems')}
            </label>
            <label className="field">
              <span className="small muted">{tr('Modelo')}</span>
              <select value={modelId} disabled={!separate} onChange={(e) => setModelId(e.target.value)}>
                {models?.map((m) => (
                  <option key={m.id} value={m.id}>
                    {trBackend(m.name)}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={analyze} onChange={(e) => setAnalyze(e.target.checked)} /> {tr('Analizar')}
            </label>
            <label className="check" title={lyricsModelId ? undefined : tr('Descarga antes un modelo de letras en «Modelos IA»')}>
              <input type="checkbox" checked={lyrics && !!lyricsModelId} disabled={!lyricsModelId} onChange={(e) => setLyrics(e.target.checked)} /> {tr('Letra')}
            </label>
            <label className="field">
              <span className="small muted">{tr('Procesar con')}</span>
              <select value={device} onChange={(e) => setDevice(e.target.value)}>
                <option value="auto">{tr('Automático (GPU si está disponible)')}</option>
                <option value="cpu">CPU</option>
              </select>
            </label>
            <label className="check" title={tr('No repite la separación ni el análisis en proyectos que ya los tienen')}>
              <input type="checkbox" checked={skipDone} onChange={(e) => setSkipDone(e.target.checked)} /> {tr('Omitir lo ya hecho')}
            </label>
          </div>
          <div className="panel-row">
            <button className="btn small" onClick={addFiles}>
              <Icon name="plus" size={14} /> {tr('Añadir archivos…')}
            </button>
            <span className="small muted">
              {plural(selected.length, '{n} proyecto', '{n} proyectos')} · {plural(files.length, '{n} archivo nuevo', '{n} archivos nuevos')}
            </span>
            {files.length > 0 && (
              <button className="btn ghost small" onClick={() => setFiles([])}>
                {tr('Quitar archivos')}
              </button>
            )}
            <button
              className="btn primary"
              disabled={!canStart}
              onClick={() => batch.run(queue, { separate, analyze, lyrics: lyrics && !!lyricsModelId, modelId, lyricsModelId, device, skipDone })}
            >
              <Icon name="play" size={16} /> {tr('Empezar')}
            </button>
          </div>
        </>
      )}
      {items.length > 0 && (
        <>
          <ul className="batch-list">
            {items.map((i) => (
              <li key={i.id} className={`batch-item ${i.status}`}>
                <span className="ellipsis">{i.label}</span>
                <span className="small muted ellipsis" title={i.message}>{i.message}</span>
                <span className={`badge ${i.status}`}>{STATUS_LABEL[i.status]}</span>
                {i.status === 'running' && (
                  <div className="progress batch-progress">
                    <div style={{ width: `${i.progress * 100}%` }} />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="panel-row">
            {running ? (
              <button className="btn ghost small" onClick={batch.cancel}>
                <Icon name="x" size={14} /> {tr('Cancelar lote')}
              </button>
            ) : (
              <button
                className="btn small"
                onClick={() => {
                  batch.clear()
                  setFiles([])
                }}
              >
                {tr('Terminar')}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
