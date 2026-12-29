import { useEffect, useRef } from 'react'
import { tr } from '../i18n'
import { Icon } from './Icon'

const SECTIONS: { title: string; keys: [string, string][] }[] = [
  {
    title: tr('Reproducción'),
    keys: [
      [tr('Espacio'), tr('Reproducir o pausar')],
      [tr('Inicio'), tr('Volver al principio (o al del bucle)')],
      ['← →', tr('Saltar 5 s (con Mayús, 1 s)')],
      ['R', tr('Empezar o detener la grabación')],
    ],
  },
  {
    title: tr('Práctica'),
    keys: [
      ['[ ]', tr('Inicio y final del bucle en el cabezal')],
      ['L', tr('Activar o desactivar el bucle')],
      ['M', tr('Añadir un marcador')],
      ['K', tr('Metrónomo')],
      ['- =', tr('Más lento o más rápido')],
      [', .', tr('Bajar o subir un semitono')],
    ],
  },
  {
    title: tr('Edición'),
    keys: [
      ['S', tr('Dividir en el cabezal')],
      [tr('Supr'), tr('Eliminar el clip seleccionado')],
      ['Ctrl+Z', tr('Deshacer')],
      [tr('Ctrl+Mayús+Z'), tr('Rehacer')],
      ['Esc', tr('Soltar el clip o quitar el bucle')],
    ],
  },
  {
    title: tr('Ratón en la línea de tiempo'),
    keys: [
      [tr('Clic'), tr('Saltar a esa posición')],
      [tr('Arrastrar la regla'), tr('Crear un bucle')],
      [tr('Arrastrar un clip'), tr('Moverlo; por los bordes, recortarlo; por los tiradores de arriba, fundirlo')],
      ['Alt', tr('Mover sin ajustar a los pulsos')],
      [tr('Ctrl + rueda'), tr('Zoom')],
    ],
  },
]

/** Botón «?» con la lista de atajos y gestos del Estudio (también con la tecla ?). */
export function ShortcutsHelp() {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || (e.target as HTMLElement).closest('input[type="text"], input[type="number"], textarea, select')) return
      if (!dialog.current?.open) dialog.current?.showModal()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      <button className="icon-btn small" title={tr('Atajos de teclado (?)')} aria-label={tr('Atajos de teclado (?)')} onClick={() => dialog.current?.showModal()}>
        ?
      </button>
      <dialog
        ref={dialog}
        className="shortcuts"
        // Con la ayuda abierta, las teclas no actúan sobre el proyecto (Esc la cierra).
        onKeyDown={(e) => e.stopPropagation()}
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div>
          <header>
            <strong>{tr('Atajos y gestos')}</strong>
            <button className="icon-btn small" title={tr('Cerrar')} aria-label={tr('Cerrar')} onClick={() => dialog.current?.close()}>
              <Icon name="x" size={14} />
            </button>
          </header>
          <div className="shortcuts-grid">
            {SECTIONS.map((s) => (
              <section key={s.title}>
                <h3>{s.title}</h3>
                <dl>
                  {s.keys.map(([k, what]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{what}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      </dialog>
    </>
  )
}
