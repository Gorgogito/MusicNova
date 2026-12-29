# Cambios

## 0.5.0

- **Estudio rediseñado**: la línea de tiempo está siempre visible, con la regla fija, y los paneles se abren debajo, en un panel de altura ajustable. Los 11 botones se agrupan en cinco secciones: Preparar, Crear, Mezclar, Practicar y Exportar.
- **Pistas compactas** para ver más a la vez, y **ayuda de atajos** en el botón «?» (o con la tecla ?).
- Primeras pruebas unitarias de la interfaz (`npm test`), también en la integración continua.
- **Preparar canción**: un clic en el Estudio separa los instrumentos, analiza y, si quieres, transcribe la letra, sin dejar de usar la aplicación.
- **Biblioteca**: renombrar, duplicar y eliminar proyectos (a la papelera de reciclaje), mostrar la carpeta, tamaño de cada uno, filtro «Por preparar» y botón «Preparar pendientes». Lista compacta y un solo botón para añadir canciones, vídeos y proyectos compartidos.
- **Espacio en disco**: el audio temporal de la separación (unos 100 MB por canción) se borra al terminar, y «Liberar espacio» elimina el acumulado.
- **Lotes**: opción de transcribir también la letra.
- No se puede abrir otro proyecto ni empezar un lote con un trabajo de IA en marcha: su resultado podía acabar en el proyecto equivocado.
- **Añadir audio a un proyecto**: botón «Añadir audio» en el Estudio, o arrastrando archivos sobre él. Fuera del Estudio cada archivo soltado crea un proyecto (ahora admite varios y paquetes `.musicnova`).
- **Paneles libres durante los trabajos de IA**: se puede usar Mezcla o Práctica mientras se separa o transcribe; al pulsar el trabajo en la barra lateral se vuelve a su panel. Solo se admite un trabajo a la vez, para no agotar la memoria de la GPU.
- **Deshacer se conserva** al salir del Estudio y volver.
- Corregido: los botones M y S anunciaban teclas que hacen otra cosa (añadir marcador y dividir).
- Corregido: eliminar un modelo pide confirmación.
- Corregido: las pistas generadas ya no cuentan como stems separados en la biblioteca y los lotes.
- Corregido: textos que salían en español con la interfaz en inglés; `npm run i18n:check` los detecta ahora.
- Corregido: si el aviso de que la IA está lista se perdía al arrancar, la interfaz se quedaba en «iniciando».
- La prueba de humo solo cierra la aplicación que abre ella.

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
