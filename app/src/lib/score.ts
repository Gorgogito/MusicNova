// Notación a partir de las notas transcritas: cuantización a la rejilla de pulsos, compases,
// ligaduras, digitación de tablatura y exportación MusicXML. Sin dependencias (solo tipos), para
// poder probarlo con Node.
import type { Note } from './api'

/** Divisiones por negra: cada «tick» es una semicorchea. */
export const TICKS_PER_BEAT = 4

export type InstrumentId = 'piano' | 'melody' | 'guitar' | 'guitar_drop_d' | 'bass' | 'ukulele' | 'drums'

export interface InstrumentDef {
  id: InstrumentId
  /** Cuerdas de grave a agudo (nota MIDI sonora); vacío = sin tablatura. */
  strings: number[]
  maxFret: number
  /** Los instrumentos que suenan una octava más grave de lo escrito. */
  writtenShift: number
  staves: StaffKind[]
}

export type StaffKind = 'treble' | 'bass' | 'perc'

export const INSTRUMENTS: Record<InstrumentId, InstrumentDef> = {
  piano: { id: 'piano', strings: [], maxFret: 0, writtenShift: 0, staves: ['treble', 'bass'] },
  melody: { id: 'melody', strings: [], maxFret: 0, writtenShift: 0, staves: ['treble'] },
  guitar: { id: 'guitar', strings: [40, 45, 50, 55, 59, 64], maxFret: 22, writtenShift: 12, staves: ['treble'] },
  guitar_drop_d: { id: 'guitar_drop_d', strings: [38, 45, 50, 55, 59, 64], maxFret: 22, writtenShift: 12, staves: ['treble'] },
  bass: { id: 'bass', strings: [28, 33, 38, 43], maxFret: 20, writtenShift: 12, staves: ['bass'] },
  // Ukelele re-entrante (sol alto): de la 4.ª a la 1.ª cuerda, G4 C4 E4 A4.
  ukulele: { id: 'ukulele', strings: [67, 60, 64, 69], maxFret: 15, writtenShift: 0, staves: ['treble'] },
  drums: { id: 'drums', strings: [], maxFret: 0, writtenShift: 0, staves: ['perc'] },
}

export interface Spelled {
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B'
  alter: number
  octave: number
  /** Cabeza de nota: «x» para platos y charles. */
  head: 'normal' | 'x'
  /** Mostrar la alteración delante de la nota. */
  accidental: boolean
}

export interface ScEvent {
  /** Tick dentro del compás. */
  start: number
  dur: number
  rest: boolean
  /** Alturas escritas (ya transportadas), de grave a agudo. */
  spelled: Spelled[]
  /** Alturas MIDI sonoras, en el mismo orden. */
  pitches: number[]
  tieStart: boolean
  tieStop: boolean
  /** Cuerda (0 = la más aguda) y traste por nota; solo con tablatura. */
  tab?: { string: number; fret: number }[]
}

export interface ScMeasure {
  number: number
  /** Eventos de cada pentagrama. */
  staves: ScEvent[][]
}

export interface Score {
  instrument: InstrumentDef
  beatsPerBar: number
  ticksPerBar: number
  fifths: number
  bpm: number
  measures: ScMeasure[]
  /** Notas fuera del alcance del instrumento que hubo que transportar de octava. */
  folded: number
  /** Notas que no se pudieron incluir porque faltaban compases (límite). */
  truncated: boolean
}

export interface ScoreInput {
  notes: Note[]
  drums: boolean
  instrument: InstrumentId
  beats: number[]
  downbeats: number[]
  beatsPerBar: number
  bpm: number
  key?: { tonic: number; mode: 'major' | 'minor' } | null
  title?: string
}

export const MAX_MEASURES = 300

// ---- Tiempo → pulsos ----------------------------------------------------------------

/** Posición en pulsos (0 = primer pulso detectado) de un instante; extrapola fuera del rango. */
export function makeBeatMap(beats: number[], bpm: number): (t: number) => number {
  if (beats.length < 2) {
    const spb = 60 / Math.max(20, bpm)
    return (t) => t / spb
  }
  const first = beats[0]
  const last = beats.length - 1
  const headLen = beats[1] - beats[0]
  const tailLen = beats[last] - beats[last - 1]
  return (t) => {
    if (t <= first) return (t - first) / headLen
    if (t >= beats[last]) return last + (t - beats[last]) / tailLen
    let lo = 0
    let hi = last
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (beats[mid] <= t) lo = mid
      else hi = mid
    }
    return lo + (t - beats[lo]) / (beats[hi] - beats[lo])
  }
}

// ---- Ortografía ---------------------------------------------------------------------

const SHARP_SPELL: [Spelled['step'], number][] = [
  ['C', 0], ['C', 1], ['D', 0], ['D', 1], ['E', 0], ['F', 0], ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['A', 1], ['B', 0],
]
const FLAT_SPELL: [Spelled['step'], number][] = [
  ['C', 0], ['D', -1], ['D', 0], ['E', -1], ['E', 0], ['F', 0], ['G', -1], ['G', 0], ['A', -1], ['A', 0], ['B', -1], ['B', 0],
]
const STEPS: Spelled['step'][] = ['C', 'D', 'E', 'F', 'G', 'A', 'B']

/** Índice diatónico absoluto (C0 = 0): sirve para colocar la nota en el pentagrama. */
export const diatonic = (s: Pick<Spelled, 'step' | 'octave'>) => s.octave * 7 + STEPS.indexOf(s.step)

const MAJOR_FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5]

/** Armadura (nº de sostenidos, o bemoles en negativo). */
export function keyFifths(key: ScoreInput['key']): number {
  if (!key) return 0
  const tonic = ((key.mode === 'minor' ? key.tonic + 3 : key.tonic) % 12 + 12) % 12
  const f = MAJOR_FIFTHS[tonic]
  // Para Fa♯/Sol♭ mayor se prefiere la de menos alteraciones: ambas tienen 6.
  return f
}

const SHARP_ORDER: Spelled['step'][] = ['F', 'C', 'G', 'D', 'A', 'E', 'B']
const FLAT_ORDER: Spelled['step'][] = ['B', 'E', 'A', 'D', 'G', 'C', 'F']

/** Alteración que la armadura impone a cada nota. */
export function keyAlters(fifths: number): Record<string, number> {
  const out: Record<string, number> = {}
  if (fifths > 0) SHARP_ORDER.slice(0, fifths).forEach((s) => (out[s] = 1))
  if (fifths < 0) FLAT_ORDER.slice(0, -fifths).forEach((s) => (out[s] = -1))
  return out
}

/** Escribe una nota MIDI con la ortografía de la armadura. */
export function spell(pitch: number, fifths: number): Spelled {
  const pc = ((pitch % 12) + 12) % 12
  const [step, alter] = (fifths < 0 ? FLAT_SPELL : SHARP_SPELL)[pc]
  return { step, alter, octave: Math.floor(pitch / 12) - 1, head: 'normal', accidental: false }
}

/** Posición de una nota de batería GM en el pentagrama de percusión. */
const DRUM_STAFF: Record<number, { step: Spelled['step']; octave: number; head: 'normal' | 'x' }> = {
  35: { step: 'F', octave: 4, head: 'normal' },
  36: { step: 'F', octave: 4, head: 'normal' },
  37: { step: 'C', octave: 5, head: 'x' },
  38: { step: 'C', octave: 5, head: 'normal' },
  39: { step: 'C', octave: 5, head: 'x' },
  40: { step: 'C', octave: 5, head: 'normal' },
  41: { step: 'A', octave: 4, head: 'normal' },
  43: { step: 'A', octave: 4, head: 'normal' },
  45: { step: 'D', octave: 5, head: 'normal' },
  47: { step: 'D', octave: 5, head: 'normal' },
  48: { step: 'E', octave: 5, head: 'normal' },
  50: { step: 'E', octave: 5, head: 'normal' },
  42: { step: 'G', octave: 5, head: 'x' },
  44: { step: 'D', octave: 4, head: 'x' },
  46: { step: 'G', octave: 5, head: 'x' },
  49: { step: 'A', octave: 5, head: 'x' },
  51: { step: 'F', octave: 5, head: 'x' },
}

function drumSpelled(pitch: number): Spelled {
  const d = DRUM_STAFF[pitch] ?? { step: 'C' as const, octave: 5, head: 'normal' as const }
  return { step: d.step, alter: 0, octave: d.octave, head: d.head, accidental: false }
}

// ---- Duraciones ---------------------------------------------------------------------

/** Duraciones escribibles (ticks) y la alineación que exigen. */
const DURATIONS: { dur: number; base: number }[] = [
  { dur: 16, base: 16 },
  { dur: 12, base: 8 },
  { dur: 8, base: 8 },
  { dur: 6, base: 2 },
  { dur: 4, base: 2 },
  { dur: 3, base: 2 },
  { dur: 2, base: 2 },
  { dur: 1, base: 1 },
]

/** Trocea un tramo [start, start+len) de un compás en figuras alineadas (se ligarán entre sí). */
export function splitDuration(start: number, len: number): { start: number; dur: number }[] {
  const out: { start: number; dur: number }[] = []
  let s = start
  let left = len
  while (left > 0) {
    // Negras y negras con puntillo pueden empezar a contratiempo (síncopa habitual); las menores no cruzan el pulso.
    const d = DURATIONS.find(
      (x) => x.dur <= left && s % x.base === 0 && (x.dur >= 8 ? s % 4 === 0 : x.dur >= 4 ? true : (s % 4) + x.dur <= 4),
    )!
    out.push({ start: s, dur: d.dur })
    s += d.dur
    left -= d.dur
  }
  return out
}

// ---- Digitación de tablatura --------------------------------------------------------

interface Option {
  frets: { string: number; fret: number }[]
  /** Posición media de la mano (traste) y coste propio. */
  pos: number
  cost: number
}

/** Opciones de digitación de un acorde: una cuerda distinta por nota, con la mano en ≤ 4 trastes. */
function fingerings(pitches: number[], inst: InstrumentDef): Option[] {
  const n = inst.strings.length
  const options: Option[] = []
  const chosen: { string: number; fret: number }[] = []
  const used = new Array<boolean>(n).fill(false)
  const rec = (i: number) => {
    if (options.length > 4000) return
    if (i === pitches.length) {
      const fretted = chosen.filter((c) => c.fret > 0).map((c) => c.fret)
      const lo = fretted.length ? Math.min(...fretted) : 0
      const hi = fretted.length ? Math.max(...fretted) : 0
      if (hi - lo > 4) return
      const pos = fretted.length ? (lo + hi) / 2 : 0
      // Preferir trastes bajos y poco estiramiento; las cuerdas al aire son cómodas.
      options.push({ frets: chosen.map((c) => ({ ...c })), pos, cost: (hi - lo) * 0.6 + lo * 0.08 })
      return
    }
    for (let s = 0; s < n; s++) {
      if (used[s]) continue
      const fret = pitches[i] - inst.strings[s]
      if (fret < 0 || fret > inst.maxFret) continue
      used[s] = true
      chosen.push({ string: n - 1 - s, fret })
      rec(i + 1)
      chosen.pop()
      used[s] = false
    }
  }
  rec(0)
  return options.sort((a, b) => a.cost - b.cost).slice(0, 40)
}

/** Lleva una nota al alcance del instrumento por octavas. Devuelve null si no hay forma. */
function fitRange(p: number, inst: InstrumentDef): { pitch: number; folded: boolean } | null {
  const lo = Math.min(...inst.strings)
  const hi = Math.max(...inst.strings) + inst.maxFret
  let q = p
  while (q < lo) q += 12
  while (q > hi) q -= 12
  return q >= lo && q <= hi ? { pitch: q, folded: q !== p } : null
}

/** Asigna cuerda y traste a cada evento con Viterbi: poco desplazamiento de la mano entre acordes. */
function assignTab(events: ScEvent[], inst: InstrumentDef): void {
  const idx: number[] = []
  const opts: Option[][] = []
  events.forEach((e, i) => {
    if (e.rest || e.pitches.length === 0) return
    // Si un acorde es imposible, se quitan notas (de las agudas a las graves) hasta que quepa.
    let ps = [...e.pitches]
    let o = fingerings(ps, inst)
    while (o.length === 0 && ps.length > 1) {
      ps = ps.slice(0, -1)
      o = fingerings(ps, inst)
    }
    if (o.length === 0) return
    e.pitches = ps
    e.spelled = e.spelled.slice(0, ps.length)
    idx.push(i)
    opts.push(o)
  })
  if (opts.length === 0) return
  const cost: number[][] = opts.map((o) => o.map(() => Infinity))
  const back: number[][] = opts.map((o) => o.map(() => -1))
  opts[0].forEach((o, j) => (cost[0][j] = o.cost))
  for (let k = 1; k < opts.length; k++) {
    for (let j = 0; j < opts[k].length; j++) {
      for (let i = 0; i < opts[k - 1].length; i++) {
        const a = opts[k - 1][i]
        const b = opts[k][j]
        const move = a.pos > 0 && b.pos > 0 ? Math.abs(a.pos - b.pos) : 0
        const c = cost[k - 1][i] + b.cost + move * 0.5
        if (c < cost[k][j]) {
          cost[k][j] = c
          back[k][j] = i
        }
      }
    }
  }
  let j = cost[opts.length - 1].indexOf(Math.min(...cost[opts.length - 1]))
  for (let k = opts.length - 1; k >= 0; k--) {
    const ev = events[idx[k]]
    // Las notas del acorde van de grave a agudo; la opción las lleva en el mismo orden.
    ev.tab = opts[k][j].frets
    j = back[k][j]
  }
}

// ---- Construcción de la partitura ---------------------------------------------------

interface Stream {
  start: number
  end: number
  /** Alturas sonoras o de batería. */
  pitches: number[]
}

/** Notas agrupadas por instante (rejilla de semicorcheas) y recortadas para formar una sola voz. */
function toStream(notes: { start: number; end: number; pitch: number }[], drums: boolean): Stream[] {
  const groups = new Map<number, { end: number; pitches: Set<number> }>()
  for (const n of notes) {
    const s = Math.round(n.start)
    const g = groups.get(s) ?? { end: s + 1, pitches: new Set<number>() }
    g.end = Math.max(g.end, Math.round(n.end), s + 1)
    g.pitches.add(n.pitch)
    groups.set(s, g)
  }
  const starts = [...groups.keys()].sort((a, b) => a - b)
  const out: Stream[] = []
  starts.forEach((s, i) => {
    const g = groups.get(s)!
    const next = i + 1 < starts.length ? starts[i + 1] : Infinity
    let end = Math.min(g.end, next)
    // Batería: el golpe dura hasta el siguiente (máximo un pulso), así no se llena de silencios de semicorchea.
    if (drums) end = Math.min(next, s + TICKS_PER_BEAT)
    else if (next - end <= 1) end = next // ligadura de articulación: no dejar silencios de una semicorchea
    out.push({ start: s, end, pitches: [...g.pitches].sort((a, b) => a - b) })
  })
  return out
}

/** Trozos de una voz dentro de cada compás (con ligaduras y silencios). */
function toMeasures(stream: Stream[], first: number, last: number, ticksPerBar: number): ScEvent[][] {
  const bars: ScEvent[][] = []
  for (let b = first; b <= last; b++) bars.push([])
  const place = (barIdx: number, start: number, len: number, pitches: number[], tieIn: boolean, tieOut: boolean) => {
    const pieces = splitDuration(start, len)
    pieces.forEach((p, i) => {
      bars[barIdx].push({
        start: p.start,
        dur: p.dur,
        rest: pitches.length === 0,
        spelled: [],
        pitches: [...pitches],
        tieStart: pitches.length > 0 && (i < pieces.length - 1 || tieOut),
        tieStop: pitches.length > 0 && (i > 0 || tieIn),
      })
    })
  }
  const emit = (s: number, e: number, pitches: number[]) => {
    let cur = s
    while (cur < e) {
      const bar = Math.floor(cur / ticksPerBar)
      const barEnd = (bar + 1) * ticksPerBar
      const stop = Math.min(e, barEnd)
      const idx = bar - first
      if (idx >= 0 && idx < bars.length) {
        place(idx, cur - bar * ticksPerBar, stop - cur, pitches, cur > s, stop < e)
      }
      cur = stop
    }
  }
  let cursor = first * ticksPerBar
  for (const ev of stream) {
    if (ev.start > cursor) emit(cursor, ev.start, [])
    emit(ev.start, ev.end, ev.pitches)
    cursor = ev.end
  }
  const endTick = (last + 1) * ticksPerBar
  if (cursor < endTick) emit(cursor, endTick, [])
  // Compás vacío → un solo silencio de compás.
  for (const bar of bars) {
    if (bar.every((e) => e.rest) && [4, 8, 12, 16].includes(ticksPerBar)) {
      bar.length = 0
      bar.push({ start: 0, dur: ticksPerBar, rest: true, spelled: [], pitches: [], tieStart: false, tieStop: false })
    }
  }
  return bars
}

/** Ortografía y alteraciones de accidentales por compás. */
function spellEvents(bars: ScEvent[][], fifths: number, drums: boolean, shift: number): void {
  const keyAlt = keyAlters(fifths)
  for (const bar of bars) {
    const state = new Map<string, number>()
    for (const ev of bar) {
      if (ev.rest) continue
      ev.spelled = ev.pitches.map((p) => {
        if (drums) return drumSpelled(p)
        const sp = spell(p + shift, fifths)
        const key = `${sp.step}${sp.octave}`
        const cur = state.get(key) ?? keyAlt[sp.step] ?? 0
        sp.accidental = sp.alter !== cur
        state.set(key, sp.alter)
        return sp
      })
    }
  }
}

/** Divide las alturas entre los pentagramas del piano (Do central hacia abajo → clave de fa). */
function splitHands(notes: { start: number; end: number; pitch: number }[]) {
  return [notes.filter((n) => n.pitch >= 60), notes.filter((n) => n.pitch < 60)]
}

export function buildScore(input: ScoreInput): Score {
  const inst = INSTRUMENTS[input.drums ? 'drums' : input.instrument]
  const beatsPerBar = Math.max(1, Math.min(12, input.beatsPerBar || 4))
  const ticksPerBar = beatsPerBar * TICKS_PER_BEAT
  const fifths = input.drums ? 0 : keyFifths(input.key)
  const toBeats = makeBeatMap(input.beats, input.bpm)
  // El primer tiempo fuerte detectado marca el inicio de compás.
  let downIdx = 0
  if (input.downbeats.length > 0 && input.beats.length >= 2) {
    const d = input.downbeats[0]
    let best = 0
    input.beats.forEach((b, i) => {
      if (Math.abs(b - d) < Math.abs(input.beats[best] - d)) best = i
    })
    downIdx = best
  }
  // Pasa a ticks relativos al primer tiempo fuerte (puede haber ticks negativos: anacrusa).
  let folded = 0
  const base = input.notes
    .filter((n) => n.end > n.start)
    .map((n) => ({
      start: (toBeats(n.start) - downIdx) * TICKS_PER_BEAT,
      end: (toBeats(n.end) - downIdx) * TICKS_PER_BEAT,
      pitch: n.pitch,
    }))
  let notes = base
  if (inst.strings.length > 0) {
    notes = base.flatMap((n) => {
      const fit = fitRange(n.pitch, inst)
      if (!fit) return []
      if (fit.folded) folded++
      return [{ ...n, pitch: fit.pitch }]
    })
  }
  let firstBar = 0
  let lastBar = 0
  if (notes.length > 0) {
    firstBar = Math.floor(Math.round(Math.min(...notes.map((n) => n.start))) / ticksPerBar)
    lastBar = Math.floor((Math.round(Math.max(...notes.map((n) => n.end))) - 1) / ticksPerBar)
  }
  let truncated = false
  if (lastBar - firstBar + 1 > MAX_MEASURES) {
    lastBar = firstBar + MAX_MEASURES - 1
    truncated = true
  }
  const limit = (lastBar + 1) * ticksPerBar
  const groups = inst.id === 'piano' ? splitHands(notes) : [notes]
  const staves = groups.map((g) => {
    const stream = toStream(
      g.filter((n) => n.start < limit),
      input.drums,
    )
    const bars = toMeasures(stream, firstBar, lastBar, ticksPerBar)
    spellEvents(bars, fifths, input.drums, inst.writtenShift)
    return bars
  })
  if (inst.strings.length > 0) {
    // Una sola secuencia continua por instrumento de cuerda para que la mano no salte entre compases.
    const flat = staves[0].flat()
    assignTab(flat, inst)
    // Las notas quitadas de un acorde imposible dejan menos alturas escritas: ya se recortaron en assignTab.
  }
  const measures: ScMeasure[] = staves[0].map((_, i) => ({
    number: i + 1,
    staves: staves.map((s) => s[i]),
  }))
  return { instrument: inst, beatsPerBar, ticksPerBar, fifths, bpm: input.bpm, measures, folded, truncated }
}

// ---- MusicXML -----------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const TYPE_OF: Record<number, [string, boolean]> = {
  16: ['whole', false],
  12: ['half', true],
  8: ['half', false],
  6: ['quarter', true],
  4: ['quarter', false],
  3: ['eighth', true],
  2: ['eighth', false],
  1: ['16th', false],
}

const CLEF: Record<StaffKind, string> = {
  treble: '<sign>G</sign><line>2</line>',
  bass: '<sign>F</sign><line>4</line>',
  perc: '<sign>percussion</sign><line>2</line>',
}

function xmlNote(ev: ScEvent, staff: number, voice: number, tab: boolean, drums: boolean): string {
  const [type, dotted] = TYPE_OF[ev.dur]
  if (ev.rest) {
    return `<note><rest/><duration>${ev.dur}</duration><voice>${voice}</voice><type>${type}</type>${dotted ? '<dot/>' : ''}<staff>${staff}</staff></note>`
  }
  return ev.spelled
    .map((sp, i) => {
      const pitch = drums
        ? `<unpitched><display-step>${sp.step}</display-step><display-octave>${sp.octave}</display-octave></unpitched>`
        : `<pitch><step>${sp.step}</step>${sp.alter ? `<alter>${sp.alter}</alter>` : ''}<octave>${sp.octave}</octave></pitch>`
      const ties = (ev.tieStop ? '<tie type="stop"/>' : '') + (ev.tieStart ? '<tie type="start"/>' : '')
      const tied = (ev.tieStop ? '<tied type="stop"/>' : '') + (ev.tieStart ? '<tied type="start"/>' : '')
      const t = tab && ev.tab?.[i] ? `<technical><string>${ev.tab[i].string + 1}</string><fret>${ev.tab[i].fret}</fret></technical>` : ''
      const notations = tied || t ? `<notations>${tied}${t}</notations>` : ''
      const xhead = sp.head === 'x' ? '<notehead>x</notehead>' : ''
      return (
        `<note>${i > 0 ? '<chord/>' : ''}${pitch}<duration>${ev.dur}</duration>${ties}<voice>${voice}</voice>` +
        `<type>${type}</type>${dotted ? '<dot/>' : ''}${xhead}<staff>${staff}</staff>${notations}</note>`
      )
    })
    .join('')
}

/** MusicXML 3.1 (partitura con pentagrama y, en las cuerdas, el pentagrama de tablatura). */
export function toMusicXml(score: Score, title: string, partName: string): string {
  const inst = score.instrument
  const tab = inst.strings.length > 0
  const drums = inst.id === 'drums'
  const staffCount = inst.staves.length + (tab ? 1 : 0)
  const out: string[] = []
  out.push('<?xml version="1.0" encoding="UTF-8"?>')
  out.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">')
  out.push('<score-partwise version="3.1">')
  out.push(`<work><work-title>${esc(title)}</work-title></work>`)
  out.push('<identification><encoding><software>MusicNova</software></encoding></identification>')
  out.push(`<part-list><score-part id="P1"><part-name>${esc(partName)}</part-name></score-part></part-list>`)
  out.push('<part id="P1">')
  score.measures.forEach((m, mi) => {
    out.push(`<measure number="${m.number}">`)
    if (mi === 0) {
      let attrs = `<attributes><divisions>${TICKS_PER_BEAT}</divisions><key><fifths>${score.fifths}</fifths></key>`
      attrs += `<time><beats>${score.beatsPerBar}</beats><beat-type>4</beat-type></time>`
      attrs += `<staves>${staffCount}</staves>`
      inst.staves.forEach((k, i) => (attrs += `<clef number="${i + 1}">${CLEF[k]}</clef>`))
      if (tab) attrs += `<clef number="${staffCount}"><sign>TAB</sign><line>5</line></clef>`
      if (tab) {
        attrs += `<staff-details number="${staffCount}"><staff-lines>${inst.strings.length}</staff-lines>`
        inst.strings.forEach((p, i) => {
          const sp = spell(p, 0)
          attrs += `<staff-tuning line="${i + 1}"><tuning-step>${sp.step}</tuning-step>${sp.alter ? `<tuning-alter>${sp.alter}</tuning-alter>` : ''}<tuning-octave>${sp.octave}</tuning-octave></staff-tuning>`
        })
        attrs += '</staff-details>'
      }
      if (inst.writtenShift) attrs += '<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>'
      attrs += '</attributes>'
      out.push(attrs)
      out.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(score.bpm)}</per-minute></metronome></direction-type><sound tempo="${Math.round(score.bpm)}"/></direction>`)
    }
    const full = m.staves[0].length === 1 && m.staves[0][0].rest && m.staves[0][0].dur === score.ticksPerBar
    m.staves.forEach((events, si) => {
      if (si > 0) out.push(`<backup><duration>${score.ticksPerBar}</duration></backup>`)
      events.forEach((ev) => {
        if (full && ev.rest) {
          out.push(`<note><rest measure="yes"/><duration>${score.ticksPerBar}</duration><voice>${si + 1}</voice><staff>${si + 1}</staff></note>`)
        } else out.push(xmlNote(ev, si + 1, si + 1, false, drums))
      })
    })
    if (tab) {
      out.push(`<backup><duration>${score.ticksPerBar}</duration></backup>`)
      m.staves[0].forEach((ev) => {
        if (ev.rest) out.push(xmlNote(ev, staffCount, staffCount, true, false))
        else if (ev.tab) out.push(xmlNote(ev, staffCount, staffCount, true, false))
        else out.push(xmlNote({ ...ev, rest: true, pitches: [], spelled: [] }, staffCount, staffCount, true, false))
      })
    }
    out.push('</measure>')
  })
  out.push('</part>', '</score-partwise>')
  return out.join('\n')
}

/** Instrumento sugerido para una pista según su tipo. */
export function defaultInstrument(kind: string, mode: string): InstrumentId {
  if (mode === 'drums' || kind === 'drums') return 'drums'
  if (kind === 'bass') return 'bass'
  if (kind === 'guitar') return 'guitar'
  if (kind === 'piano') return 'piano'
  if (kind === 'vocals' || kind === 'backing_vocals' || kind === 'recording') return 'melody'
  return mode === 'mono' ? 'melody' : 'piano'
}
