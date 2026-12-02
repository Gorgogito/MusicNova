import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorMessage, type Library } from './api'

const EMPTY: Library = { tags: {}, setlists: [] }

/** Nombre de carpeta de un proyecto: así lo identifican las etiquetas y los setlists. */
export const dirName = (dir: string) => dir.split(/[/\\]/).filter(Boolean).pop() ?? dir

/** Etiquetas y setlists de la biblioteca, guardados junto a los proyectos. */
export function useLibrary(onError: (m: string) => void) {
  const [library, setLibrary] = useState<Library>(EMPTY)
  const ref = useRef(library)
  useEffect(() => {
    api.libraryGet().then((l) => {
      ref.current = l
      setLibrary(l)
    }).catch((e) => onError(errorMessage(e)))
  }, [onError])

  /** Aplica un cambio de forma optimista y lo guarda; si falla, avisa. */
  const update = useCallback(
    (change: (l: Library) => Library) => {
      const next = change(ref.current)
      ref.current = next
      setLibrary(next)
      api.librarySet(next).catch((e) => onError(errorMessage(e)))
    },
    [onError],
  )
  return { library, update }
}
