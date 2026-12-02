import { useMemo, useRef, useState } from 'react'
import { save } from '@tauri-apps/plugin-dialog'
import { api, errorMessage, type ProjectView, type TrackNotes, type TrackView } from '../lib/api'
import { buildScore, defaultInstrument, INSTRUMENTS, toMusicXml, type InstrumentId } from '../lib/score'
import { ScoreView } from './ScoreView'
import { Icon } from './Icon'
import { tr } from '../i18n'

interface Props {
  project: ProjectView
  track: TrackView
  notes: TrackNotes
  onClose: () => void
  onError: (m: string) => void
}

const LABEL: Record<InstrumentId, string> = {
  piano: tr('Piano (dos pentagramas)'),
  melody: tr('Melodía (un pentagrama)'),
  guitar: tr('Guitarra con tablatura'),
  guitar_drop_d: tr('Guitarra Drop D con tablatura'),
  bass: tr('Bajo con tablatura'),
  ukulele: tr('Ukelele con tablatura'),
  drums: tr('Batería (percusión)'),
}

/** Partitura y tablatura de las notas transcritas de una pista. */
export function ScorePanel({ project, track, notes, onClose, onError }: Props) {
  const drums = notes.mode === 'drums'
  const [instrument, setInstrument] = useState<InstrumentId>(defaultInstrument(track.kind, notes.mode))
  const [status, setStatus] = useState<string | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const analysis = project.analysis
  const practice = project.project.practice

  const score = useMemo(
    () =>
      buildScore({
        notes: notes.notes,
        drums,
        instrument: drums ? 'drums' : instrument,
        beats: analysis?.beats ?? [],
        downbeats: analysis?.downbeats ?? [],
        beatsPerBar: analysis?.beats_per_bar ?? practice.beats_per_bar,
        bpm: analysis?.bpm ?? practice.bpm,
        key: analysis?.key ?? null,
      }),
    [notes, drums, instrument, analysis, practice.beats_per_bar, practice.bpm],
  )

  const title = `${project.project.name} · ${track.name}`
  const exportAs = async (kind: 'musicxml' | 'svg') => {
    try {
      const path = await save({
        defaultPath: `${title}.${kind}`,
        filters: [kind === 'svg' ? { name: 'SVG', extensions: ['svg'] } : { name: 'MusicXML', extensions: ['musicxml'] }],
      })
      if (!path) return
      const content =
        kind === 'musicxml' ? toMusicXml(score, project.project.name, track.name) : svg.current?.outerHTML.replace(/^<svg /, '<svg xmlns="http://www.w3.org/2000/svg" ') ?? ''
      setStatus(tr('Guardado en {path}', { path: await api.scoreExport(path, content) }))
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  return (
    <section className="tx-section score-panel">
      <div className="panel-row">
        <h3 style={{ margin: 0 }}>
          <Icon name="music" size={16} /> {tr('Partitura y tablatura')} · {track.name}
        </h3>
        {!drums && (
          <label className="field">
            <span className="small muted">{tr('Instrumento')}</span>
            <select value={instrument} onChange={(e) => setInstrument(e.target.value as InstrumentId)}>
              {(Object.keys(INSTRUMENTS) as InstrumentId[])
                .filter((i) => i !== 'drums')
                .map((i) => (
                  <option key={i} value={i}>
                    {LABEL[i]}
                  </option>
                ))}
            </select>
          </label>
        )}
        <button className="btn small" onClick={() => exportAs('musicxml')} title={tr('Para abrir en MuseScore, Finale, Sibelius…')}>
          <Icon name="download" size={14} /> MusicXML
        </button>
        <button className="btn ghost small" onClick={() => exportAs('svg')}>
          <Icon name="download" size={14} /> SVG
        </button>
        <button className="btn ghost small" onClick={onClose}>
          <Icon name="x" size={14} /> {tr('Cerrar')}
        </button>
      </div>
      <p className="small muted">
        {tr('Se escribe en rejilla de semicorcheas sobre los pulsos detectados, a una voz por pentagrama (los acordes se agrupan). Revisa las notas en el piano roll antes de exportar.')}
        {!analysis && ' ' + tr('Sin análisis: se usa el tempo manual del proyecto.')}
      </p>
      {score.folded > 0 && (
        <p className="small muted">{tr('{n} notas quedaban fuera del alcance del instrumento y se movieron de octava.', { n: score.folded })}</p>
      )}
      {score.truncated && <p className="small muted">{tr('La partitura se limitó a los primeros compases.')}</p>}
      {notes.notes.length === 0 ? (
        <span className="small muted">{tr('Esta pista no tiene notas.')}</span>
      ) : (
        <div className="score-scroll">
          <ScoreView ref={svg} score={score} title={title} />
        </div>
      )}
      {status && <div className="small muted">{status}</div>}
    </section>
  )
}
