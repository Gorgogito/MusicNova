import { useRef, useState, type ReactNode } from 'react'
import { clampDock, groupOf, GROUPS, type GroupId, type Panel } from '../lib/panels'
import { tr } from '../i18n'
import { Icon } from './Icon'

const GROUP_LABEL: Record<GroupId, { label: string; hint: string }> = {
  prepare: { label: tr('Preparar'), hint: tr('Separar instrumentos, analizar, letra y transcripción') },
  create: { label: tr('Crear'), hint: tr('Grabar, tocar instrumentos y generar con IA') },
  mix: { label: tr('Mezclar'), hint: tr('Efectos, volumen y masterización') },
  practice: { label: tr('Practicar'), hint: tr('Tempo, tono, bucles, metrónomo y marcadores') },
  export: { label: tr('Exportar'), hint: tr('Guardar la mezcla, los stems o el proyecto') },
}

const PANEL_LABEL: Record<Panel, string> = {
  separate: tr('Separar stems'),
  analysis: tr('Análisis'),
  lyrics: tr('Letra'),
  transcription: tr('Transcripción'),
  record: tr('Grabar'),
  instruments: tr('Instrumentos'),
  generate: tr('IA generativa'),
  mix: tr('Mezcla'),
  master: tr('Máster'),
  practice: tr('Práctica'),
  export: tr('Exportar'),
}

/** Botones de sección de la cabecera. `running`: panel con un trabajo de IA en marcha. */
export function StudioSections({ panel, running, locked, onToggle }: { panel: Panel | null; running: Panel | null; locked: boolean; onToggle: (g: GroupId) => void }) {
  const active = panel && groupOf(panel).id
  return (
    <nav className="sections" aria-label={tr('Secciones del Estudio')}>
      {GROUPS.map((g) => (
        <button
          key={g.id}
          className={`btn ${active === g.id ? 'active' : ''}`}
          aria-expanded={active === g.id}
          title={GROUP_LABEL[g.id].hint}
          disabled={locked}
          onClick={() => onToggle(g.id)}
        >
          <Icon name={g.icon} size={16} /> {GROUP_LABEL[g.id].label}
          {running && groupOf(running).id === g.id && <span className="busy-dot" />}
        </button>
      ))}
    </nav>
  )
}

const DEFAULT_HEIGHT = 300
const KEY = 'musicnova.dockHeight'

function savedHeight(): number {
  try {
    return Number(localStorage.getItem(KEY)) || DEFAULT_HEIGHT
  } catch {
    return DEFAULT_HEIGHT
  }
}

interface DockProps {
  panel: Panel
  running: Panel | null
  /** Grabando: no se puede cambiar ni cerrar. */
  locked: boolean
  onPanel: (p: Panel) => void
  onClose: () => void
  children: ReactNode
}

/** Panel inferior: pestañas de la sección, contenido con su propio desplazamiento y borde para cambiar la altura. */
export function StudioDock({ panel, running, locked, onPanel, onClose, children }: DockProps) {
  const [height, setHeight] = useState(savedHeight)
  const root = useRef<HTMLDivElement>(null)

  const resize = (h: number) => {
    const el = root.current
    const timeline = el?.previousElementSibling
    if (!el || !timeline) return
    const next = clampDock(h, el.offsetHeight + (timeline as HTMLElement).offsetHeight)
    setHeight(next)
    try {
      localStorage.setItem(KEY, String(next))
    } catch {
      // Sin almacenamiento local: la altura dura hasta cerrar la app.
    }
  }

  const group = groupOf(panel)
  return (
    <div className="dock" ref={root} style={{ flexBasis: height }}>
      <div
        className="dock-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label={tr('Altura del panel')}
        aria-valuenow={height}
        tabIndex={0}
        title={tr('Arrastra para cambiar la altura (doble clic: la original)')}
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(root.current!.getBoundingClientRect().bottom - e.clientY)
        }}
        onDoubleClick={() => resize(DEFAULT_HEIGHT)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          resize(root.current!.offsetHeight + (e.key === 'ArrowUp' ? 24 : -24))
        }}
      />
      <div className="dock-head">
        <div className="dock-tabs" role="tablist" aria-label={GROUP_LABEL[group.id].label}>
          {group.panels.map((p) => (
            <button key={p} role="tab" aria-selected={p === panel} className={p === panel ? 'on' : ''} disabled={locked} onClick={() => onPanel(p)}>
              {PANEL_LABEL[p]}
              {running === p && <span className="busy-dot" />}
            </button>
          ))}
        </div>
        <button className="icon-btn small" title={tr('Cerrar el panel')} aria-label={tr('Cerrar el panel')} disabled={locked} onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="dock-body" key={panel}>
        {children}
      </div>
    </div>
  )
}
