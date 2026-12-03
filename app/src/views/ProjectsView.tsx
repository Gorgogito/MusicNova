import { useEffect, useMemo, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { api, errorMessage, type AppInfo, type ProjectSummary } from '../lib/api'
import { formatDate } from '../lib/format'
import { Icon } from '../components/Icon'
import { BatchPanel } from '../components/BatchPanel'
import type { useBatch } from '../lib/useBatch'
import { dirName, useLibrary } from '../lib/useLibrary'
import { tr, plural } from '../i18n'

interface Props {
  info: AppInfo | null
  busy: string | null
  onImport: (path: string) => void
  onImportLink: (url: string) => void
  onImportPackage: (path: string) => void
  onCreate: (name: string) => void
  onOpen: (dir: string) => void
  onError: (msg: string) => void
  batch: ReturnType<typeof useBatch>
  workerReady: boolean
  onOpenModels: () => void
}

export function ProjectsView({ info, busy, onImport, onImportLink, onImportPackage, onCreate, onOpen, onError, batch, workerReady, onOpenModels }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [name, setName] = useState('')
  const [link, setLink] = useState('')
  const { library, update } = useLibrary(onError)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'recent' | 'name' | 'bpm'>('recent')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [stemsFilter, setStemsFilter] = useState<'all' | 'with' | 'without'>('all')
  const [setlistId, setSetlistId] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editingTags, setEditingTags] = useState<string | null>(null)
  const [tagText, setTagText] = useState('')
  const [bulkTag, setBulkTag] = useState('')
  const [showBatch, setShowBatch] = useState(false)

  useEffect(() => {
    api.listProjects().then(setProjects).catch((e) => onError(errorMessage(e)))
  }, [busy, batch.running, onError])

  const pickFile = async () => {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: tr('Audio'), extensions: info?.supported_extensions ?? ['wav', 'mp3', 'flac'] }],
    })
    if (typeof path === 'string') onImport(path)
  }

  const pickPackage = async () => {
    const path = await open({ multiple: false, directory: false, filters: [{ name: tr('Proyecto de MusicNova'), extensions: ['musicnova'] }] })
    if (typeof path === 'string') onImportPackage(path)
  }

  const setlist = library.setlists.find((l) => l.id === setlistId) ?? null
  const allTags = useMemo(() => [...new Set(Object.values(library.tags).flat())].sort((a, b) => a.localeCompare(b)), [library.tags])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const tagsOf = (p: ProjectSummary) => library.tags[dirName(p.dir)] ?? []
    let list = projects.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q) && !tagsOf(p).some((t) => t.toLowerCase().includes(q))) return false
      if (tagFilter && !tagsOf(p).includes(tagFilter)) return false
      if (stemsFilter === 'with' && !p.has_stems) return false
      if (stemsFilter === 'without' && p.has_stems) return false
      return true
    })
    if (setlist) {
      const order = new Map(setlist.items.map((n, i) => [n, i]))
      list = list.filter((p) => order.has(dirName(p.dir))).sort((a, b) => order.get(dirName(a.dir))! - order.get(dirName(b.dir))!)
    } else if (sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name))
    else if (sort === 'bpm') list = [...list].sort((a, b) => (a.bpm ?? 1e9) - (b.bpm ?? 1e9))
    return list
  }, [projects, query, tagFilter, stemsFilter, sort, setlist, library.tags])

  const toggle = (dir: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(dir)) n.delete(dir)
      else n.add(dir)
      return n
    })
  const chosen = projects.filter((p) => selected.has(p.dir))

  const addTag = (dir: string) => {
    const t = tagText.trim()
    setTagText('')
    setEditingTags(null)
    if (!t) return
    update((l) => ({ ...l, tags: { ...l.tags, [dirName(dir)]: [...(l.tags[dirName(dir)] ?? []), t] } }))
  }
  const removeTag = (dir: string, t: string) =>
    update((l) => ({ ...l, tags: { ...l.tags, [dirName(dir)]: (l.tags[dirName(dir)] ?? []).filter((x) => x !== t) } }))
  const tagSelected = () => {
    const t = bulkTag.trim()
    if (!t || chosen.length === 0) return
    setBulkTag('')
    update((l) => {
      const tags = { ...l.tags }
      for (const p of chosen) tags[dirName(p.dir)] = [...(tags[dirName(p.dir)] ?? []), t]
      return { ...l, tags }
    })
  }
  const newSetlist = (fromSelection: boolean) => {
    const id = crypto.randomUUID()
    const items = fromSelection ? chosen.map((p) => dirName(p.dir)) : []
    update((l) => ({ ...l, setlists: [...l.setlists, { id, name: tr('Setlist {n}', { n: l.setlists.length + 1 }), items }] }))
    setSetlistId(id)
  }
  const addToSetlist = (id: string) =>
    update((l) => ({
      ...l,
      setlists: l.setlists.map((s) =>
        s.id === id ? { ...s, items: [...s.items, ...chosen.map((p) => dirName(p.dir)).filter((n) => !s.items.includes(n))] } : s,
      ),
    }))
  const editSetlist = (change: (items: string[]) => string[]) =>
    update((l) => ({ ...l, setlists: l.setlists.map((s) => (s.id === setlistId ? { ...s, items: change(s.items) } : s)) }))
  const moveItem = (n: string, d: -1 | 1) =>
    editSetlist((items) => {
      const i = items.indexOf(n)
      const j = i + d
      if (i < 0 || j < 0 || j >= items.length) return items
      const out = [...items]
      ;[out[i], out[j]] = [out[j], out[i]]
      return out
    })

  const blocked = !!busy || batch.running
  return (
    <section className="projects">
      <header className="view-header">
        <div>
          <h1>{tr('Proyectos')}</h1>
          <p className="muted">{tr('Importa una canción o empieza un proyecto vacío para grabar. Todo se procesa en tu equipo.')}</p>
        </div>
      </header>

      <button className="dropzone" onClick={pickFile} disabled={blocked}>
        <Icon name="music" size={36} />
        <strong>{busy ?? tr('Importar audio o vídeo')}</strong>
        <span className="muted">
          {tr('Haz clic o arrastra un archivo aquí')} ·{' '}
          {(info?.supported_extensions ?? []).filter((e) => !['wave', 'oga'].includes(e)).join(', ').toUpperCase()}
        </span>
      </button>

      <form
        className="new-project"
        onSubmit={(e) => {
          e.preventDefault()
          if (link.trim()) onImportLink(link.trim())
          setLink('')
        }}
      >
        <input
          type="text"
          placeholder={tr('Importar desde un enlace (https://…)')}
          value={link}
          onChange={(e) => setLink(e.target.value)}
          disabled={blocked || !info?.ytdlp_available}
        />
        <button className="btn" type="submit" disabled={blocked || !info?.ytdlp_available || !link.trim()}>
          <Icon name="download" size={16} /> {tr('Descargar')}
        </button>
      </form>
      <div className="new-project">
        <button className="btn" onClick={pickPackage} disabled={blocked}>
          <Icon name="download" size={16} /> {tr('Importar un proyecto compartido (.musicnova)')}
        </button>
      </div>
      <p className="small muted">
        {info && !info.ytdlp_available
          ? tr('Para importar desde un enlace instala yt-dlp desde «Modelos IA» → Herramientas.')
          : tr('Usa enlaces de contenido que tengas derecho a descargar (tuyo, de dominio público o con licencia que lo permita) y respeta las condiciones del sitio.')}
      </p>

      <form
        className="new-project"
        onSubmit={(e) => {
          e.preventDefault()
          onCreate(name)
          setName('')
        }}
      >
        <input
          type="text"
          placeholder={tr('Nombre del proyecto nuevo')}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          disabled={blocked}
        />
        <button className="btn" type="submit" disabled={blocked}>
          <Icon name="mic" size={16} /> {tr('Proyecto vacío')}
        </button>
      </form>

      {info && !info.ffmpeg_available && (
        <p className="small muted">
          {tr('Para importar vídeo (MOV, AVI…) y formatos como Opus o WMA, instala FFmpeg desde «Modelos IA» → Herramientas.')}
        </p>
      )}

      <h2>{tr('Biblioteca')}</h2>
      <div className="library-bar">
        <input type="text" placeholder={tr('Buscar por nombre o etiqueta')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={setlistId} onChange={(e) => setSetlistId(e.target.value)} title={tr('Setlist')}>
          <option value="">{tr('Toda la biblioteca')}</option>
          {library.setlists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.items.length})
            </option>
          ))}
        </select>
        <select value={sort} disabled={!!setlist} onChange={(e) => setSort(e.target.value as typeof sort)} title={tr('Ordenar')}>
          <option value="recent">{tr('Más recientes')}</option>
          <option value="name">{tr('Nombre')}</option>
          <option value="bpm">{tr('Tempo')}</option>
        </select>
        <select value={stemsFilter} onChange={(e) => setStemsFilter(e.target.value as typeof stemsFilter)}>
          <option value="all">{tr('Con o sin stems')}</option>
          <option value="with">{tr('Con stems')}</option>
          <option value="without">{tr('Sin separar')}</option>
        </select>
        <button className="btn small" onClick={() => newSetlist(false)}>
          <Icon name="plus" size={14} /> {tr('Nuevo setlist')}
        </button>
        <button className={`btn small ${showBatch ? 'active' : ''}`} onClick={() => setShowBatch((v) => !v)}>
          <Icon name="model" size={14} /> {tr('Procesar por lotes')}
        </button>
      </div>
      {allTags.length > 0 && (
        <div className="tag-row">
          {allTags.map((t) => (
            <button key={t} className={`chip ${tagFilter === t ? 'active' : ''}`} onClick={() => setTagFilter(tagFilter === t ? null : t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      {setlist && (
        <div className="panel-row setlist-head">
          <input
            type="text"
            value={setlist.name}
            maxLength={80}
            onChange={(e) => update((l) => ({ ...l, setlists: l.setlists.map((s) => (s.id === setlist.id ? { ...s, name: e.target.value } : s)) }))}
          />
          <span className="small muted">{plural(setlist.items.length, '{n} canción', '{n} canciones')}</span>
          <button
            className="btn ghost small"
            onClick={() => {
              update((l) => ({ ...l, setlists: l.setlists.filter((s) => s.id !== setlist.id) }))
              setSetlistId('')
            }}
          >
            <Icon name="trash" size={14} /> {tr('Borrar setlist')}
          </button>
        </div>
      )}
      {selected.size > 0 && (
        <div className="panel-row selection-bar">
          <strong>{plural(selected.size, '{n} elegida', '{n} elegidas')}</strong>
          <input
            type="text"
            placeholder={tr('Etiqueta para las elegidas')}
            value={bulkTag}
            maxLength={30}
            onChange={(e) => setBulkTag(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && tagSelected()}
          />
          <button className="btn small" onClick={tagSelected} disabled={!bulkTag.trim()}>
            {tr('Etiquetar')}
          </button>
          <select
            value=""
            onChange={(e) => {
              if (e.target.value === '__new') newSetlist(true)
              else if (e.target.value) addToSetlist(e.target.value)
            }}
          >
            <option value="">{tr('Añadir a un setlist…')}</option>
            {library.setlists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
            <option value="__new">{tr('Nuevo setlist con estas')}</option>
          </select>
          <button className="btn ghost small" onClick={() => setSelected(new Set())}>
            {tr('Quitar selección')}
          </button>
        </div>
      )}
      {(showBatch || batch.running || batch.items.length > 0) && (
        <BatchPanel info={info} selected={chosen} batch={batch} workerReady={workerReady} onOpenModels={onOpenModels} onError={onError} />
      )}
      {projects.length === 0 ? (
        <p className="muted">{tr('Aún no hay proyectos en')} {info?.projects_root ?? tr('la carpeta de música')}.</p>
      ) : visible.length === 0 ? (
        <p className="muted">{tr('Ningún proyecto coincide con el filtro.')}</p>
      ) : (
        <>
          <div className="small muted">
            {plural(visible.length, '{n} proyecto', '{n} proyectos')}
            {visible.length > 1 && (
              <button
                className="btn ghost small"
                onClick={() => setSelected((s) => (visible.every((p) => s.has(p.dir)) ? new Set() : new Set([...s, ...visible.map((p) => p.dir)])))}
              >
                {visible.every((p) => selected.has(p.dir)) ? tr('Quitar las visibles') : tr('Elegir las visibles')}
              </button>
            )}
          </div>
          <ul className="project-list">
            {visible.map((p) => {
              const n = dirName(p.dir)
              return (
                <li key={p.dir} className={`lib-row ${selected.has(p.dir) ? 'selected' : ''}`}>
                  <input type="checkbox" checked={selected.has(p.dir)} onChange={() => toggle(p.dir)} aria-label={tr('Elegir {name}', { name: p.name })} />
                  <button className="project-item" onClick={() => onOpen(p.dir)} disabled={blocked}>
                    <Icon name="folder" />
                    <span className="project-name">{p.name}</span>
                    <span className="muted small lib-meta">
                      {[p.bpm ? `${Math.round(p.bpm)} BPM` : '', p.key ?? '', p.has_stems ? tr('stems') : ''].filter(Boolean).join(' · ')}
                    </span>
                    <span className="muted small">{formatDate(p.modified)}</span>
                  </button>
                  <div className="lib-tags">
                    {(library.tags[n] ?? []).map((t) => (
                      <span key={t} className="chip small">
                        {t}
                        <button className="chip-x" onClick={() => removeTag(p.dir, t)} title={tr('Quitar etiqueta')}>
                          ×
                        </button>
                      </span>
                    ))}
                    {editingTags === p.dir ? (
                      <input
                        type="text"
                        className="tag-input"
                        autoFocus
                        maxLength={30}
                        value={tagText}
                        onChange={(e) => setTagText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') addTag(p.dir)
                          if (e.key === 'Escape') {
                            setEditingTags(null)
                            setTagText('')
                          }
                        }}
                        onBlur={() => addTag(p.dir)}
                      />
                    ) : (
                      <button
                        className="chip small ghost"
                        onClick={() => {
                          setEditingTags(p.dir)
                          setTagText('')
                        }}
                        title={tr('Añadir etiqueta')}
                      >
                        +
                      </button>
                    )}
                    {setlist && (
                      <>
                        <button className="icon-btn" onClick={() => moveItem(n, -1)} title={tr('Subir')}>
                          ↑
                        </button>
                        <button className="icon-btn" onClick={() => moveItem(n, 1)} title={tr('Bajar')}>
                          ↓
                        </button>
                        <button className="icon-btn" onClick={() => editSetlist((items) => items.filter((x) => x !== n))} title={tr('Quitar del setlist')}>
                          <Icon name="x" size={14} />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
