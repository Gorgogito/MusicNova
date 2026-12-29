import { useCallback, useEffect, useMemo, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { api, errorMessage, type AppInfo, type ProjectSummary } from '../lib/api'
import { formatBytes, formatDate, formatDay } from '../lib/format'
import { Icon } from '../components/Icon'
import { BatchPanel } from '../components/BatchPanel'
import { RowMenu } from '../components/RowMenu'
import type { useBatch } from '../lib/useBatch'
import { dirName, useLibrary } from '../lib/useLibrary'
import { tr, plural } from '../i18n'

interface Props {
  info: AppInfo | null
  busy: string | null
  /** Audio, vídeo o paquetes .musicnova: un proyecto por archivo. */
  onImport: (paths: string[]) => void
  onImportLink: (url: string) => void
  onRename: (dir: string, name: string) => Promise<boolean>
  /** Devuelve la carpeta de la copia. */
  onDuplicate: (dir: string) => Promise<string | null>
  /** Devuelve las carpetas eliminadas. */
  onDelete: (list: ProjectSummary[]) => Promise<string[]>
  onClean: () => Promise<void>
  onCreate: (name: string) => void
  onOpen: (dir: string) => void
  onError: (msg: string) => void
  batch: ReturnType<typeof useBatch>
  workerReady: boolean
  onOpenModels: () => void
}

/** Le falta la separación o el análisis. */
const isPending = (p: ProjectSummary) => !p.has_stems || !p.has_analysis

export function ProjectsView({ info, busy, onImport, onImportLink, onRename, onDuplicate, onDelete, onClean, onCreate, onOpen, onError, batch, workerReady, onOpenModels }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [form, setForm] = useState<'link' | 'empty' | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [link, setLink] = useState('')
  const { library, update, forget } = useLibrary(onError)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'recent' | 'name' | 'bpm' | 'size'>('recent')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [stateFilter, setStateFilter] = useState<'all' | 'pending' | 'ready' | 'nostems'>('all')
  const [setlistId, setSetlistId] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editingTags, setEditingTags] = useState<string | null>(null)
  const [tagText, setTagText] = useState('')
  const [bulkTag, setBulkTag] = useState('')
  const [showBatch, setShowBatch] = useState(false)

  const refresh = useCallback(() => {
    api.listProjects().then(setProjects).catch((e) => onError(errorMessage(e)))
  }, [onError])
  useEffect(refresh, [busy, batch.running, refresh])

  const pickFiles = async () => {
    const audio = info?.supported_extensions ?? ['wav', 'mp3', 'flac']
    const paths = await open({
      multiple: true,
      directory: false,
      filters: [
        { name: tr('Canciones y proyectos'), extensions: [...audio, 'musicnova'] },
        { name: tr('Proyecto de MusicNova'), extensions: ['musicnova'] },
      ],
    })
    if (Array.isArray(paths) && paths.length > 0) onImport(paths)
  }

  const setlist = library.setlists.find((l) => l.id === setlistId) ?? null
  const allTags = useMemo(() => [...new Set(Object.values(library.tags).flat())].sort((a, b) => a.localeCompare(b)), [library.tags])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const tagsOf = (p: ProjectSummary) => library.tags[dirName(p.dir)] ?? []
    let list = (projects ?? []).filter((p) => {
      if (q && !p.name.toLowerCase().includes(q) && !tagsOf(p).some((t) => t.toLowerCase().includes(q))) return false
      if (tagFilter && !tagsOf(p).includes(tagFilter)) return false
      if (stateFilter === 'pending' && !isPending(p)) return false
      if (stateFilter === 'ready' && isPending(p)) return false
      if (stateFilter === 'nostems' && p.has_stems) return false
      return true
    })
    if (setlist) {
      const order = new Map(setlist.items.map((n, i) => [n, i]))
      list = list.filter((p) => order.has(dirName(p.dir))).sort((a, b) => order.get(dirName(a.dir))! - order.get(dirName(b.dir))!)
    } else if (sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name))
    else if (sort === 'bpm') list = [...list].sort((a, b) => (a.bpm ?? 1e9) - (b.bpm ?? 1e9))
    else if (sort === 'size') list = [...list].sort((a, b) => b.size_bytes - a.size_bytes)
    return list
  }, [projects, query, tagFilter, stateFilter, sort, setlist, library.tags])

  const toggle = (dir: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(dir)) n.delete(dir)
      else n.add(dir)
      return n
    })
  const chosen = (projects ?? []).filter((p) => selected.has(p.dir))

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

  const remove = async (list: ProjectSummary[]) => {
    const gone = await onDelete(list)
    if (gone.length === 0) return
    forget(gone)
    setSelected((s) => new Set([...s].filter((d) => !gone.includes(d))))
    refresh()
  }
  const duplicate = async (p: ProjectSummary) => {
    const copy = await onDuplicate(p.dir)
    const tags = library.tags[dirName(p.dir)]
    if (copy && tags?.length) update((l) => ({ ...l, tags: { ...l.tags, [dirName(copy)]: tags } }))
  }
  const rename = async (p: ProjectSummary, text: string) => {
    setRenaming(null)
    const next = text.trim()
    if (next && next !== p.name && (await onRename(p.dir, next))) refresh()
  }

  const blocked = !!busy || batch.running
  const all = projects ?? []
  const pending = all.filter(isPending)
  const totalSize = all.reduce((n, p) => n + p.size_bytes, 0)
  const tempSize = all.reduce((n, p) => n + p.temp_bytes, 0)
  return (
    <section className="projects">
      <header className="view-header">
        <div>
          <h1>{tr('Proyectos')}</h1>
          <p className="muted">
            {all.length > 0
              ? `${plural(all.length, '{n} canción', '{n} canciones')} · ${formatBytes(totalSize)}`
              : tr('Importa una canción o empieza un proyecto vacío para grabar. Todo se procesa en tu equipo.')}
          </p>
        </div>
        <div className="toolbar">
          <button className={`btn ${form === 'link' ? 'active' : ''}`} onClick={() => setForm(form === 'link' ? null : 'link')} disabled={blocked}>
            <Icon name="download" size={16} /> {tr('Desde un enlace')}
          </button>
          <button className={`btn ${form === 'empty' ? 'active' : ''}`} onClick={() => setForm(form === 'empty' ? null : 'empty')} disabled={blocked}>
            <Icon name="mic" size={16} /> {tr('Proyecto vacío')}
          </button>
          <button
            className="btn primary"
            onClick={pickFiles}
            disabled={blocked}
            title={tr('Audio, vídeo o proyectos compartidos (.musicnova). También puedes arrastrarlos a la ventana.')}
          >
            <Icon name="plus" size={16} /> {tr('Añadir canciones')}
          </button>
        </div>
      </header>

      {busy && <p className="small muted">{busy}</p>}
      {form === 'link' && (
        <>
          <form
            className="new-project"
            onSubmit={(e) => {
              e.preventDefault()
              if (link.trim()) onImportLink(link.trim())
              setLink('')
              setForm(null)
            }}
          >
            <input
              type="text"
              autoFocus
              placeholder={tr('Importar desde un enlace (https://…)')}
              value={link}
              onChange={(e) => setLink(e.target.value)}
              disabled={blocked || !info?.ytdlp_available}
            />
            <button className="btn" type="submit" disabled={blocked || !info?.ytdlp_available || !link.trim()}>
              <Icon name="download" size={16} /> {tr('Descargar')}
            </button>
          </form>
          <p className="small muted">
            {info && !info.ytdlp_available
              ? tr('Para importar desde un enlace instala yt-dlp desde «Modelos IA» → Herramientas.')
              : tr('Usa enlaces de contenido que tengas derecho a descargar (tuyo, de dominio público o con licencia que lo permita) y respeta las condiciones del sitio.')}
          </p>
        </>
      )}
      {form === 'empty' && (
        <form
          className="new-project"
          onSubmit={(e) => {
            e.preventDefault()
            onCreate(name)
            setName('')
            setForm(null)
          }}
        >
          <input
            type="text"
            autoFocus
            placeholder={tr('Nombre del proyecto nuevo')}
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            disabled={blocked}
          />
          <button className="btn" type="submit" disabled={blocked}>
            {tr('Crear')}
          </button>
        </form>
      )}

      {projects?.length === 0 && (
        <button className="dropzone" onClick={pickFiles} disabled={blocked}>
          <Icon name="music" size={36} />
          <strong>{tr('Añade tu primera canción')}</strong>
          <span className="muted">{tr('Haz clic o arrastra un archivo de audio o vídeo aquí')}</span>
          {info && !info.ffmpeg_available && (
            <span className="small muted">
              {tr('Para importar vídeo (MOV, AVI…) y formatos como Opus o WMA, instala FFmpeg desde «Modelos IA» → Herramientas.')}
            </span>
          )}
        </button>
      )}
      {tempSize > 200e6 && !blocked && (
        <div className="notice panel-row">
          <span className="grow">{tr('{size} son archivos temporales: se pueden borrar sin perder nada.', { size: formatBytes(tempSize) })}</span>
          <button className="btn small" onClick={onClean}>
            {tr('Liberar espacio')}
          </button>
        </div>
      )}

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
          <option value="size">{tr('Tamaño')}</option>
        </select>
        <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value as typeof stateFilter)} title={tr('Estado')}>
          <option value="all">{tr('Cualquier estado')}</option>
          <option value="pending">{tr('Por preparar')}</option>
          <option value="ready">{tr('Preparadas')}</option>
          <option value="nostems">{tr('Sin separar')}</option>
        </select>
        <button className="btn small" onClick={() => newSetlist(false)}>
          <Icon name="plus" size={14} /> {tr('Nuevo setlist')}
        </button>
        <button className={`btn small ${showBatch ? 'active' : ''}`} onClick={() => setShowBatch((v) => !v)}>
          <Icon name="model" size={14} /> {tr('Procesar por lotes')}
        </button>
        {pending.length > 0 && (
          <button
            className="btn small"
            disabled={blocked}
            title={tr('Elige todas las canciones sin separar o sin analizar y abre el lote para revisarlo antes de empezar')}
            onClick={() => {
              setSelected(new Set(pending.map((p) => p.dir)))
              setShowBatch(true)
            }}
          >
            <Icon name="sparkle" size={14} /> {tr('Preparar pendientes ({n})', { n: pending.length })}
          </button>
        )}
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
          <button className="btn ghost small" onClick={() => remove(chosen)} disabled={blocked}>
            <Icon name="trash" size={14} /> {tr('Eliminar')}
          </button>
          <button className="btn ghost small" onClick={() => setSelected(new Set())}>
            {tr('Quitar selección')}
          </button>
        </div>
      )}
      {(showBatch || batch.running || batch.items.length > 0) && (
        <BatchPanel info={info} selected={chosen} batch={batch} workerReady={workerReady} onOpenModels={onOpenModels} onError={onError} />
      )}
      {all.length === 0 ? null : visible.length === 0 ? (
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
                  {renaming === p.dir ? (
                    <input
                      type="text"
                      className="rename-input"
                      autoFocus
                      maxLength={80}
                      defaultValue={p.name}
                      aria-label={tr('Nombre del proyecto')}
                      onFocus={(e) => e.target.select()}
                      onBlur={(e) => rename(p, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') {
                          e.currentTarget.value = p.name
                          e.currentTarget.blur()
                        }
                      }}
                    />
                  ) : (
                    <button className="project-item" onClick={() => onOpen(p.dir)} disabled={blocked}>
                      <span className="project-name" title={p.name}>
                        {p.name}
                      </span>
                      <span className="muted small lib-meta">
                        {isPending(p)
                          ? p.has_stems
                            ? tr('Sin analizar')
                            : tr('Sin separar')
                          : [p.bpm ? `${Math.round(p.bpm)} BPM` : '', p.key ?? '', p.has_lyrics ? tr('letra') : ''].filter(Boolean).join(' · ')}
                      </span>
                      <span className="muted small num-cell">{formatBytes(p.size_bytes)}</span>
                      <span className="muted small num-cell" title={formatDate(p.modified)}>
                        {formatDay(p.modified)}
                      </span>
                    </button>
                  )}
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
                  <RowMenu
                    label={tr('Acciones de {name}', { name: p.name })}
                    disabled={blocked}
                    items={[
                      { label: tr('Abrir'), onSelect: () => onOpen(p.dir) },
                      { label: tr('Cambiar nombre'), onSelect: () => setRenaming(p.dir) },
                      { label: tr('Duplicar'), onSelect: () => duplicate(p) },
                      { label: tr('Mostrar en el Explorador'), onSelect: () => revealItemInDir(p.dir).catch((e) => onError(errorMessage(e))) },
                      { label: tr('Eliminar…'), danger: true, onSelect: () => remove([p]) },
                    ]}
                  />
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
