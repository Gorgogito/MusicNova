// Traducción de letras: qué modelos Opus-MT hacen falta para ir de un idioma a otro.
// Debe coincidir con ai-worker/musicnova_ai/tasks/translation.py.

/** Idiomas de destino que se ofrecen. */
export const TRANSLATION_TARGETS = ['es', 'en', 'fr', 'de', 'it', 'pt'] as const

const DIRECT = new Set(['en-es', 'es-en', 'en-fr', 'fr-en', 'en-de', 'de-en'])
const ROMANCE_SOURCES = new Set(['es', 'fr', 'it', 'pt', 'ca', 'gl', 'ro'])
const ROMANCE_TARGETS = new Set(['es', 'fr', 'it', 'pt'])

/** Modelos que hay que encadenar de `src` a `tgt`; null si no hay forma, [] si son el mismo idioma. */
export function translationModels(src: string, tgt: string): string[] | null {
  if (src === tgt) return []
  const up: string[] | null = src === 'en' ? [] : DIRECT.has(`${src}-en`) ? [`opus_mt_${src}_en`] : ROMANCE_SOURCES.has(src) ? ['opus_mt_romance_en'] : null
  const down: string[] | null = tgt === 'en' ? [] : DIRECT.has(`en-${tgt}`) ? [`opus_mt_en_${tgt}`] : ROMANCE_TARGETS.has(tgt) ? ['opus_mt_en_romance'] : null
  return up && down ? [...up, ...down] : null
}
