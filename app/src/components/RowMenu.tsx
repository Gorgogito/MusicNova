import { useEffect, useRef, useState } from 'react'

export interface MenuItem {
  label: string
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
}

/** Botón «⋯» con un menú de acciones (se maneja también con flechas, Intro y Esc). */
export function RowMenu({ label, items, disabled }: { label: string; items: MenuItem[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const [up, setUp] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLButtonElement>('[role=menuitem]:not(:disabled)')?.focus()
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return
    // Que el Estudio no reciba las teclas del menú (Espacio, flechas…).
    e.nativeEvent.stopImmediatePropagation()
    if (e.key === 'Escape') {
      setOpen(false)
      button.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const list = [...root.current!.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)')]
      const i = list.indexOf(document.activeElement as HTMLButtonElement)
      list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus()
    }
  }

  return (
    <div className="row-menu" ref={root} onKeyDown={onKeyDown}>
      <button
        ref={button}
        className="icon-btn small"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={(e) => {
          setUp(e.currentTarget.getBoundingClientRect().bottom > window.innerHeight - 260)
          setOpen(!open)
        }}
      >
        ⋯
      </button>
      {open && (
        <div className={`menu ${up ? 'up' : ''}`} role="menu">
          {items.map((i) => (
            <button
              key={i.label}
              role="menuitem"
              className={i.danger ? 'danger' : ''}
              disabled={i.disabled}
              onClick={() => {
                setOpen(false)
                i.onSelect()
              }}
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
