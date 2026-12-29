// Prueba de humo repetible de la interfaz, sobre la aplicación real y sin modelos de IA:
// importa un tono sintético, reproduce y pausa, recorre las pestañas del Estudio, silencia,
// divide y deshace, y exporta la mezcla con el diálogo nativo de guardar.
//
//   node scripts/ui-smoke.mjs [ruta\a\musicnova.exe]
//
// Sin argumento usa la compilación de depuración (target/debug) y, si no existe, la instalada.
// Necesita sesión de escritorio de Windows (WebView2 y diálogos nativos). Usa una biblioteca
// temporal propia, que se borra al terminar. Código de salida 0 si todo pasa, 1 si algo falla.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const driver = join(here, 'ui-driver.mjs')
const dialog = join(here, 'file-dialog.ps1')
const PORT = process.env.MN_CDP_PORT || '9222'
const work = mkdtempSync(join(tmpdir(), 'mn-smoke-'))
const name = `mn-smoke-${Date.now()}`
const wav = join(work, `${name}.wav`)
const out = join(work, 'mezcla.wav')
const pkg = join(work, 'paquete.musicnova')
// Biblioteca propia y vacía: la del usuario no se toca.
const library = join(work, 'biblioteca')

const candidates = [
  process.argv[2],
  join(here, '..', '..', 'target', 'debug', 'musicnova.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'Programs', 'MusicNova', 'musicnova.exe'),
].filter(Boolean)
const exe = candidates.find((p) => existsSync(p))
if (!exe) throw new Error('no se encontró musicnova.exe; pásalo como argumento')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const drive = (...args) => execFileSync('node', [driver, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, MN_CDP_PORT: PORT } }).trim()
const evalJs = (js) => JSON.parse(drive('eval', js) || 'null')
const text = () => evalJs('document.body.innerText')

const results = []
async function step(label, fn) {
  try {
    await fn()
    results.push([true, label])
    console.log(`  ok   ${label}`)
  } catch (e) {
    results.push([false, `${label}: ${e.message.split('\n')[0]}`])
    console.log(`  FALLA ${label}: ${e.message.split('\n')[0]}`)
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg)
}
async function until(cond, seconds, msg) {
  const end = Date.now() + seconds * 1000
  while (Date.now() < end) {
    if (await cond()) return
    await sleep(500)
  }
  throw new Error(msg)
}
const clock = () => {
  const m = /(\d+):(\d+\.\d+) \/ /.exec(text())
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
}

// 6 s de acordes sintéticos (La, Do♯, Mi) en mono de 16 bits.
function writeTone(path) {
  const sr = 44100
  const n = sr * 6
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF')
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24)
  b.writeUInt32LE(sr * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    const f = [220, 277.2, 329.6][Math.floor(t * 2) % 3]
    b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * f * t)), 44 + i * 2)
  }
  writeFileSync(path, b)
}

function pickFile(clickTarget, file) {
  // El clic abre un diálogo nativo que bloquea hasta cerrarse: se lanza sin esperar.
  spawn('node', [driver, 'click', clickTarget], { stdio: 'ignore', env: { ...process.env, MN_CDP_PORT: PORT } })
  return sleep(2000).then(() =>
    execFileSync('powershell', ['-NoProfile', '-File', dialog, '-Path', file, '-TimeoutSec', '15'], { encoding: 'utf8', timeout: 60000 }),
  )
}

console.log(`Prueba de humo con ${exe}`)
const app = spawn(exe, [], {
  stdio: 'ignore',
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
    WEBVIEW2_USER_DATA_FOLDER: join(work, 'wv2'),
    MUSICNOVA_PROJECTS: library,
    MUSICNOVA_UPDATE_URL: 'http://127.0.0.1:1/x', // sin avisos de actualización
  },
})

try {
  writeTone(wav)
  await step('arranca y muestra Proyectos', async () => {
    await until(() => {
      try {
        return text().includes('Añadir canciones')
      } catch {
        return false
      }
    }, 60, 'la interfaz no apareció')
    // Registra errores no capturados de la página para revisarlos al final.
    drive('eval', "window.__errs=[];addEventListener('error',e=>__errs.push(e.message));addEventListener('unhandledrejection',e=>__errs.push(String(e.reason)));1")
  })

  await step('recorre Modelos IA y Sistema', async () => {
    drive('click', 'texto=Modelos IA')
    await until(() => text().includes('HTDemucs'), 10, 'Modelos IA no lista HTDemucs')
    drive('click', 'texto=Sistema')
    await until(() => /Actualizaciones|actualizaciones/.test(text()), 10, 'Sistema no muestra las actualizaciones')
    drive('click', 'texto=Proyectos')
  })

  await step('importa un audio con el diálogo nativo', async () => {
    await pickFile('texto=Añadir canciones', wav)
    await until(() => text().includes('1 pista') && text().includes('0:06.00'), 30, 'el proyecto no se creó')
    expect(text().includes(name), 'el proyecto no lleva el nombre del archivo')
  })

  /** Abre una pestaña del panel inferior (volver a pulsar su sección lo cerraría). */
  const openPanel = (section, tab) => {
    const open = evalJs("document.querySelector('.sections .active')?.innerText.trim() ?? ''")
    if (open !== section) drive('click', `texto=${section}`)
    const tabs = evalJs("[...document.querySelectorAll('.dock-tabs button')].map((b) => b.innerText.trim())")
    expect(tabs.includes(tab), `no está la pestaña ${tab} en ${section}: ${tabs}`)
    drive('click', '.dock-tabs button', String(tabs.indexOf(tab)))
  }

  await step('reproduce y pausa con Espacio', async () => {
    drive('key', 'Space')
    await sleep(2000)
    const a = clock()
    expect(a > 0.8, `el tiempo no avanza (${a})`)
    drive('key', 'Space')
    await sleep(500)
    const b = clock()
    await sleep(800)
    expect(clock() === b, 'no se detuvo al pausar')
    expect(b >= a, 'el tiempo retrocedió')
  })

  await step('abre cada pestaña del Estudio sin errores', async () => {
    const sections = {
      Preparar: ['Separar stems', 'Análisis', 'Letra', 'Transcripción'],
      Crear: ['Grabar', 'Instrumentos', 'IA generativa'],
      Mezclar: ['Mezcla', 'Máster'],
      Practicar: ['Práctica'],
      Exportar: ['Exportar'],
    }
    for (const [section, tabs] of Object.entries(sections)) {
      for (const tab of tabs) {
        openPanel(section, tab)
        await sleep(300)
        const body = evalJs("document.querySelector('.dock-body').innerText")
        expect(body.length > 20, `la pestaña ${tab} quedó vacía`)
        expect(!/Error:|falló|no se pudo/i.test(body), `la pestaña ${tab} muestra un error`)
        const lanes = evalJs("Math.round(document.querySelector('.lanes-scroll').getBoundingClientRect().height)")
        expect(lanes >= 150, `con ${tab} la línea de tiempo queda en ${lanes} px`)
      }
    }
  })

  await step('cambia la altura del panel y lo cierra', async () => {
    const height = () => evalJs("Math.round(document.querySelector('.dock')?.getBoundingClientRect().height ?? 0)")
    const before = height()
    drive('drag', '.dock-resize', '0', '-80')
    await sleep(300)
    const after = height()
    expect(Math.abs(after - before - 80) <= 6, `el panel pasó de ${before} a ${after} px`)
    drive('drag', '.dock-resize', '0', '-700')
    await sleep(300)
    const lanes = evalJs("Math.round(document.querySelector('.lanes-scroll').getBoundingClientRect().height)")
    expect(lanes >= 150, `la línea de tiempo quedó en ${lanes} px`)
    drive('dblclick', '.dock-resize')
    drive('click', '[aria-label="Cerrar el panel"]')
    await sleep(300)
    expect(height() === 0, 'el panel no se cerró')
  })

  await step('silencia, divide en el cabezal y deshace', async () => {
    drive('click', 'titulo=Silenciar', '0')
    drive('click', 'titulo=Silenciar', '0')
    const clips = () => evalJs("document.querySelectorAll('.clip').length")
    const before = clips()
    expect(before >= 1, 'no hay clips en la línea de tiempo')
    drive('click', '.clip')
    await sleep(300)
    drive('key', 's')
    await sleep(500)
    const split = clips()
    expect(split === before + 1, `dividir no dejó ${before + 1} clips (hay ${split})`)
    // El historial sobrevive a salir del Estudio y volver.
    drive('click', 'texto=Sistema')
    await sleep(400)
    drive('click', 'texto=Estudio')
    await sleep(600)
    drive('key', 'z', 'ctrl')
    await sleep(500)
    expect(clips() === before, 'Ctrl+Z no deshizo la división al volver al Estudio')
  })

  await step('añade un audio como pista del proyecto abierto', async () => {
    await pickFile('texto=Añadir audio', wav)
    await until(() => text().includes('2 pistas'), 30, 'la pista no se añadió')
    const dir = join(library, name)
    const saved = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'))
    const added = saved.tracks.find((t) => t.file.startsWith('audio/imported/'))
    expect(added && added.clips.length === 1 && existsSync(join(dir, added.file)), 'la pista no quedó guardada en el proyecto')
  })

  await step('exporta la mezcla a WAV', async () => {
    openPanel('Exportar', 'Exportar')
    await sleep(500)
    await pickFile('texto=Exportar mezcla', out)
    await until(() => existsSync(out), 30, 'no se creó el archivo exportado')
    await sleep(1000)
    const size = readFileSync(out).length
    // 6 s a 48 kHz, estéreo de 24 bits ≈ 1,7 MB.
    expect(size > 1_000_000 && size < 3_000_000, `tamaño inesperado: ${size} bytes`)
  })

  await step('exporta el proyecto y lo importa como copia', async () => {
    await pickFile('texto=Exportar proyecto (.musicnova)', pkg)
    await until(() => existsSync(pkg), 30, 'no se creó el paquete')
    await sleep(1000)
    drive('click', 'texto=Proyectos')
    await sleep(500)
    await pickFile('texto=Añadir canciones', pkg)
    await until(() => text().includes(name) && text().includes('2 pistas') && existsSync(join(library, `${name} (2)`, 'project.json')), 30, 'la copia importada no se creó')
  })

  await step('renombra y duplica desde la biblioteca', async () => {
    drive('click', 'texto=Proyectos')
    await until(() => text().includes(name), 10, 'la biblioteca no muestra el proyecto')
    const menu = (item) => {
      drive('click', `[aria-label="Acciones de ${name}"]`)
      drive('click', `texto=${item}`)
    }
    menu('Cambiar nombre')
    drive('type', `${name} renombrado`)
    drive('key', 'Enter')
    // La copia importada conserva el nombre original; uno de los dos cambia.
    await until(() => text().includes(`${name} renombrado`), 10, 'el nombre nuevo no aparece')
    menu('Duplicar')
    await until(() => text().includes(`${name} (copia)`), 20, 'la copia no aparece')
  })

  await step('la página no registró errores', async () => {
    const errs = evalJs('JSON.stringify(window.__errs || [])')
    expect(JSON.parse(errs).length === 0, `errores: ${errs}`)
  })
} finally {
  try {
    // Solo la aplicación que abrió la prueba (y sus procesos hijos), nunca otra que esté en uso.
    execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' })
  } catch {}
  app.kill()
  await sleep(1500)
  rmSync(work, { recursive: true, force: true })
}

const failed = results.filter(([ok]) => !ok)
console.log(`\n${results.length - failed.length}/${results.length} pasos correctos`)
process.exit(failed.length ? 1 : 0)
