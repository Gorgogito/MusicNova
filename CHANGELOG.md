# Cambios

## 0.3.0

- **Compartir proyectos**: «Exportar proyecto (.musicnova)» crea un único archivo con pistas, análisis, notas y letra (sin la caché); «Importar un proyecto compartido» en Proyectos lo abre como proyecto nuevo, sin pisar nada.
- **Voice Studio**: previsualización de 10 s del cambio de voz (original y nueva voz) antes de añadir la pista, sin tocar el proyecto.
- **Transcripción de bajo y piano ajustada con datos reales** (IDMT-SMT-Bass y Saarland Music Data): F1 del stem de bajo del 65,7 % al 71,1 % y del piano solo del 70,6 % al 78,1 %. El stem de piano de HTDemucs sigue recuperando pocas notas (límite de la separación).
- **Medidas de la guitarra dentro de una mezcla** y nuevos scripts de evaluación (`docs/TRANSCRIPCION.md`).
- **Pruebas**: la prueba de humo de la interfaz cubre ahora la exportación e importación de proyectos.

## 0.2.1

- **Transcripción de guitarra más exacta**: parámetros ajustados con GuitarSet. Los armónicos solo se descartan si son mucho más flojos que su fundamental, las notas mínimas bajan a 90 ms y el umbral de inicio sube 0,1. F1 de notas del 70,0 % al 74,1 % (71,0 % con la limpieza de la 0.2.0).
- **Pruebas**: prueba de humo repetible de la interfaz (`npm run ui:smoke`) e integración continua en GitHub Actions.

## 0.2.0

- **Partitura y tablatura**: notación a partir de las pistas, con exportación a MusicXML (se abre en MuseScore).
- **Biblioteca, setlists y cola por lotes**: procesa varias canciones; los lotes se pueden cancelar y los errores se muestran por elemento.
- **Importar por enlace** y **metrónomo inteligente**.
- **Traducción de letras** local con Opus-MT, con exportación LRC y SRT bilingüe.
- **Voice Studio**: cambio de voz con Seed-VC (entorno aparte, se instala desde la app), voces de referencia guardadas con nombre y avance real por trozos.
- **Transcripción más limpia**: rango por instrumento, descarte de armónicos y notas flojas, y máximo de voces simultáneas (guitarra, bajo, piano).
- **Batería**: la partitura ya no llena los compases de silencios de semicorchea.
