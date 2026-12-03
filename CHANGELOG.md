# Cambios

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
