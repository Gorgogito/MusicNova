import { forwardRef, useMemo, type ReactNode } from 'react'
import { diatonic, TICKS_PER_BEAT, type ScEvent, type ScMeasure, type Score, type Spelled, type StaffKind } from '../lib/score'

// Dibujo de la partitura en SVG (pentagrama + tablatura). Solo atributos, sin CSS, para poder
// guardar el SVG tal cual.

const SP = 8 // separación de líneas
const INK = '#16181d'
const GLYPH = "'Segoe UI Symbol','Noto Music','Bravura Text',serif"
const STEM = 3.6 * SP
/** Índice diatónico de la línea inferior de cada clave. */
const BOTTOM: Record<StaffKind, number> = { treble: 4 * 7 + 2, bass: 2 * 7 + 4, perc: 4 * 7 + 2 }
const SHARP_POS = [8, 5, 9, 6, 3, 7, 4]
const FLAT_POS = [4, 7, 3, 6, 2, 5, 1]

interface Props {
  score: Score
  width?: number
  title?: string
}

interface Column {
  tick: number
  x: number
}

const dotted = (d: number) => d === 3 || d === 6 || d === 12
const yOf = (top: number, kind: StaffKind, s: Spelled) => top + 4 * SP - ((diatonic(s) - BOTTOM[kind]) * SP) / 2
const posOf = (kind: StaffKind, s: Spelled) => diatonic(s) - BOTTOM[kind]

/** Anchura natural de cada columna de un compás (ticks que empiezan una figura en algún pentagrama). */
function columns(m: ScMeasure, ticksPerBar: number): { tick: number; w: number }[] {
  const ticks = [...new Set(m.staves.flatMap((s) => s.map((e) => e.start)))].sort((a, b) => a - b)
  return ticks.map((t, i) => {
    const next = i + 1 < ticks.length ? ticks[i + 1] : ticksPerBar
    const acc = m.staves.some((s) => s.some((e) => e.start === t && e.spelled.some((p) => p.accidental)))
    return { tick: t, w: 14 + 9 * Math.sqrt(next - t) + (acc ? 11 : 0) }
  })
}

export const ScoreView = forwardRef<SVGSVGElement, Props>(function ScoreView({ score, width = 980, title }, ref) {
  const inst = score.instrument
  const kinds = inst.staves
  const tabLines = inst.strings.length
  const headTop = title ? 34 : 0

  const layout = useMemo(() => {
    const keyW = Math.abs(score.fifths) * 8
    const header = (first: boolean) => 20 + 30 + keyW + (first ? 26 : 4)
    const avail = width - 24
    const cols = score.measures.map((m) => columns(m, score.ticksPerBar))
    const natural = cols.map((c) => 18 + c.reduce((a, x) => a + x.w, 0))
    const systems: { from: number; to: number; scale: number }[] = []
    let i = 0
    while (i < score.measures.length) {
      const first = systems.length === 0
      let used = header(first)
      let j = i
      while (j < score.measures.length && (j === i || used + natural[j] <= avail)) {
        used += natural[j]
        j++
      }
      const fixed = header(first) + (j - i) * 18
      const varSum = natural.slice(i, j).reduce((a, x) => a + x, 0) - (j - i) * 18
      const full = j >= score.measures.length
      const scale = Math.min((avail - fixed) / varSum, full ? 1.35 : 2.4)
      systems.push({ from: i, to: j, scale })
      i = j
    }
    return { systems, cols, header }
  }, [score, width])

  // Alturas de cada pentagrama dentro de un sistema.
  const staffTops: number[] = []
  let y = 0
  kinds.forEach(() => {
    staffTops.push(y)
    y += 4 * SP + 70
  })
  const tabTop = tabLines > 0 ? y - 70 + 4 * SP + 56 : 0
  const sysHeight =
    (tabLines > 0 ? tabTop + (tabLines - 1) * SP : staffTops[staffTops.length - 1] + 4 * SP) + 78
  const topPad = 46

  const out: ReactNode[] = []
  let key = 0
  const k = () => key++
  const line = (x1: number, y1: number, x2: number, y2: number, w = 1) => (
    <line key={k()} x1={x1} y1={y1} x2={x2} y2={y2} stroke={INK} strokeWidth={w} />
  )

  layout.systems.forEach((sys, si) => {
    const oy = headTop + si * sysHeight + topPad
    const first = si === 0
    const hdr = layout.header(first)
    const tops = staffTops.map((t) => oy + t)
    const tab = tabLines > 0 ? oy + tabTop : 0
    const left = 12
    const lastSys = sys.to >= score.measures.length
    const sysW = lastSys
      ? hdr + sys.scale * layout.cols.slice(sys.from, sys.to).reduce((a, c) => a + c.reduce((b, x) => b + x.w, 0), 0) + (sys.to - sys.from) * 18 + 3
      : width - 24

    // Pentagramas y llave.
    tops.forEach((t) => {
      for (let l = 0; l < 5; l++) out.push(line(left, t + l * SP, left + sysW, t + l * SP, 0.9))
    })
    if (tabLines > 0) for (let l = 0; l < tabLines; l++) out.push(line(left, tab + l * SP, left + sysW, tab + l * SP, 0.9))
    const bottomEdge = tabLines > 0 ? tab + (tabLines - 1) * SP : tops[tops.length - 1] + 4 * SP
    out.push(line(left, tops[0], left, bottomEdge, 1.6))
    if (kinds.length > 1) {
      out.push(
        <path key={k()} d={`M ${left - 3} ${tops[0]} q -9 ${(tops[1] + 4 * SP - tops[0]) / 2} 0 ${tops[1] + 4 * SP - tops[0]}`} stroke={INK} strokeWidth={2} fill="none" />,
      )
    }

    // Clave, armadura y compás.
    tops.forEach((t, i) => {
      const kind = kinds[i]
      const glyph = kind === 'bass' ? '\u{1D122}' : kind === 'treble' ? '\u{1D11E}' : ''
      if (kind === 'perc') {
        out.push(<rect key={k()} x={left + 12} y={t + SP} width={3} height={2 * SP} fill={INK} />, <rect key={k()} x={left + 18} y={t + SP} width={3} height={2 * SP} fill={INK} />)
      } else {
        out.push(
          <text key={k()} x={left + 6} y={kind === 'bass' ? t + 2.4 * SP : t + 4.1 * SP} fontSize={kind === 'bass' ? 30 : 44} fontFamily={GLYPH} fill={INK}>
            {glyph}
          </text>,
        )
        const positions = score.fifths > 0 ? SHARP_POS : FLAT_POS
        const sym = (score.fifths > 0 ? '♯' : '♭') + '︎'
        for (let n = 0; n < Math.abs(score.fifths); n++) {
          const p = positions[n] - (kind === 'bass' ? 2 : 0)
          out.push(
            <text key={k()} x={left + 36 + n * 8} y={t + 4 * SP - (p * SP) / 2 + 4} fontSize={15} fontFamily={GLYPH} fill={INK}>
              {sym}
            </text>,
          )
        }
      }
      if (first) {
        const tx = left + 36 + Math.abs(score.fifths) * 8 + 4
        out.push(
          <text key={k()} x={tx} y={t + 2 * SP - 1} fontSize={17} fontWeight={700} fontFamily="serif" fill={INK}>
            {score.beatsPerBar}
          </text>,
          <text key={k()} x={tx} y={t + 4 * SP - 1} fontSize={17} fontWeight={700} fontFamily="serif" fill={INK}>
            4
          </text>,
        )
      }
    })
    if (tabLines > 0) {
      const mid = tab + ((tabLines - 1) * SP) / 2
      ;['T', 'A', 'B'].forEach((c, i) =>
        out.push(
          <text key={k()} x={left + 8} y={mid + (i - 1) * 13 + 5} fontSize={13} fontWeight={700} fontFamily="sans-serif" fill={INK}>
            {c}
          </text>,
        ),
      )
    }

    // Compases.
    let mx = left + hdr
    for (let mi = sys.from; mi < sys.to; mi++) {
      const m = score.measures[mi]
      const cols = layout.cols[mi]
      const mWidth = 18 + sys.scale * cols.reduce((a, c) => a + c.w, 0)
      const xs: Column[] = []
      let cx = mx + 12
      cols.forEach((c) => {
        xs.push({ tick: c.tick, x: cx + 6 })
        cx += c.w * sys.scale
      })
      const xOf = (tick: number) => xs.find((c) => c.tick === tick)?.x ?? mx + 12
      const right = mx + mWidth
      out.push(line(right, tops[0], right, bottomEdge, 1))
      if (mi % 4 === 0 || sys.from === mi) {
        out.push(
          <text key={k()} x={mx + 3} y={tops[0] - 14} fontSize={10} fontFamily="sans-serif" fill="#6b7280">
            {m.number}
          </text>,
        )
      }
      m.staves.forEach((events, i) => {
        drawStaff(out, k, events, kinds[i], tops[i], xOf, mx, right, score, mi > 0 ? score.measures[mi - 1].staves[i] : null, inst.id === 'drums')
      })
      if (tabLines > 0) drawTab(out, k, m.staves[0], tab, xOf)
      mx = right
    }
    // Barra final.
    if (sys.to >= score.measures.length) out.push(line(mx + 3, tops[0], mx + 3, bottomEdge, 3))
  })

  const total = headTop + layout.systems.length * sysHeight + 20
  return (
    <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={width} height={total} viewBox={`0 0 ${width} ${total}`} fontFamily="sans-serif">
      <rect width={width} height={total} fill="#ffffff" />
      {title && (
        <text x={width / 2} y={26} textAnchor="middle" fontSize={20} fontWeight={700} fontFamily="serif" fill={INK}>
          {title}
        </text>
      )}
      {out}
    </svg>
  )
})

/** Pulsos de beam: dos o más figuras de corchea o menos en un mismo pulso, sin silencios. */
function beamGroups(events: ScEvent[]): ScEvent[][] {
  const groups: ScEvent[][] = []
  let cur: ScEvent[] = []
  const flush = () => {
    if (cur.length >= 2) groups.push(cur)
    cur = []
  }
  for (const e of events) {
    const ok = !e.rest && e.dur <= 3
    if (!ok) {
      flush()
      continue
    }
    if (cur.length > 0 && Math.floor(cur[0].start / TICKS_PER_BEAT) !== Math.floor(e.start / TICKS_PER_BEAT)) flush()
    cur.push(e)
  }
  flush()
  return groups
}

function drawStaff(
  out: ReactNode[],
  k: () => number,
  events: ScEvent[],
  kind: StaffKind,
  top: number,
  xOf: (t: number) => number,
  left: number,
  right: number,
  score: Score,
  prev: ScEvent[] | null,
  drums: boolean,
) {
  const line = (x1: number, y1: number, x2: number, y2: number, w = 1) => (
    <line key={k()} x1={x1} y1={y1} x2={x2} y2={y2} stroke={INK} strokeWidth={w} />
  )
  const beamed = new Map<ScEvent, ScEvent[]>()
  for (const g of beamGroups(events)) g.forEach((e) => beamed.set(e, g))
  const dirOf = (es: ScEvent[]): 'up' | 'down' => {
    if (drums) return 'up'
    const ps = es.flatMap((e) => e.spelled.map((s) => posOf(kind, s)))
    const avg = (Math.min(...ps) + Math.max(...ps)) / 2
    return avg >= 4 ? 'down' : 'up'
  }
  const beamDone = new Set<ScEvent[]>()
  const whole = events.length === 1 && events[0].rest && events[0].dur === score.ticksPerBar

  events.forEach((ev, idx) => {
    const x = whole ? (left + right) / 2 : xOf(ev.start)
    if (ev.rest) {
      drawRest(out, k, ev, x, top, whole)
      return
    }
    const group = beamed.get(ev)
    const dir = group ? dirOf(group) : dirOf([ev])
    const ys = ev.spelled.map((s) => yOf(top, kind, s))
    const hollow = ev.dur >= 8
    // Ledger lines.
    const ps = ev.spelled.map((s) => posOf(kind, s))
    for (let q = -2; q >= Math.min(...ps); q -= 2) out.push(<line key={k()} x1={x - 8} x2={x + 8} y1={top + 4 * SP - (q * SP) / 2} y2={top + 4 * SP - (q * SP) / 2} stroke={INK} strokeWidth={1} />)
    for (let q = 10; q <= Math.max(...ps); q += 2) out.push(<line key={k()} x1={x - 8} x2={x + 8} y1={top + 4 * SP - (q * SP) / 2} y2={top + 4 * SP - (q * SP) / 2} stroke={INK} strokeWidth={1} />)
    // Cabezas, alteraciones y puntillos.
    let lastY = Infinity
    ev.spelled.forEach((s, i) => {
      let hx = x
      if (Math.abs(ys[i] - lastY) < SP * 0.9 && lastY !== Infinity) hx = x + (dir === 'up' ? 9 : -9) // segundas
      lastY = ys[i]
      if (s.head === 'x') {
        out.push(line(hx - 4, ys[i] - 4, hx + 4, ys[i] + 4, 1.6), line(hx - 4, ys[i] + 4, hx + 4, ys[i] - 4, 1.6))
      } else {
        out.push(
          <ellipse key={k()} cx={hx} cy={ys[i]} rx={5.3} ry={3.7} transform={`rotate(-20 ${hx} ${ys[i]})`} fill={hollow ? '#fff' : INK} stroke={INK} strokeWidth={hollow ? 1.5 : 1} />,
        )
      }
      if (s.accidental && !drums) {
        out.push(accidentalShape(k(), hx - 11, ys[i], s.alter))
      }
      if (dotted(ev.dur)) {
        const onLine = posOf(kind, s) % 2 === 0
        out.push(<circle key={k()} cx={hx + 9} cy={ys[i] - (onLine ? SP / 2 : 0)} r={1.5} fill={INK} />)
      }
    })
    // Plicas, barras y corchetes.
    if (ev.dur < 16) {
      const hi = Math.min(...ys)
      const lo = Math.max(...ys)
      const sx = dir === 'up' ? x + 5 : x - 5
      let end = dir === 'up' ? hi - STEM : lo + STEM
      if (group) {
        const all = group.flatMap((e) => e.spelled.map((s) => yOf(top, kind, s)))
        end = dir === 'up' ? Math.min(...all) - STEM : Math.max(...all) + STEM
      }
      out.push(line(sx, dir === 'up' ? lo : hi, sx, end, 1.2))
      if (group) {
        if (!beamDone.has(group)) {
          beamDone.add(group)
          const x0 = xOf(group[0].start) + (dir === 'up' ? 5 : -5)
          const x1 = xOf(group[group.length - 1].start) + (dir === 'up' ? 5 : -5)
          const off = dir === 'up' ? 1 : -1
          out.push(<line key={k()} x1={x0} x2={x1} y1={end + off * 1.5} y2={end + off * 1.5} stroke={INK} strokeWidth={3.4} />)
          // Segunda barra para las semicorcheas.
          let i = 0
          while (i < group.length) {
            if (group[i].dur !== 1) {
              i++
              continue
            }
            let j = i
            while (j + 1 < group.length && group[j + 1].dur === 1) j++
            const a = xOf(group[i].start) + (dir === 'up' ? 5 : -5)
            const b = j > i ? xOf(group[j].start) + (dir === 'up' ? 5 : -5) : i > 0 ? a - 7 : a + 7
            const yy = end + off * 1.5 + (dir === 'up' ? 5.5 : -5.5)
            out.push(<line key={k()} x1={Math.min(a, b)} x2={Math.max(a, b)} y1={yy} y2={yy} stroke={INK} strokeWidth={3.2} />)
            i = j + 1
          }
        }
      } else if (ev.dur < 4) {
        const flags = ev.dur === 1 ? 2 : 1
        for (let f = 0; f < flags; f++) {
          const fy = end + (dir === 'up' ? f * 5 : -f * 5)
          out.push(
            <path key={k()} d={dir === 'up' ? `M ${sx} ${fy} q 9 5 5 15` : `M ${sx} ${fy} q 9 -5 5 -15`} stroke={INK} strokeWidth={1.6} fill="none" />,
          )
        }
      }
    }
    // Ligaduras.
    const stemUp = dir === 'up'
    const yTie = (stemUp ? Math.max(...ys) + 5 : Math.min(...ys) - 5) * 1
    const arc = (x1: number, x2: number) => (
      <path key={k()} d={`M ${x1} ${yTie} q ${(x2 - x1) / 2} ${stemUp ? 9 : -9} ${x2 - x1} 0`} stroke={INK} strokeWidth={1.3} fill="none" />
    )
    if (ev.tieStart) {
      const next = events[idx + 1]
      const x2 = next && next.tieStop ? xOf(next.start) : right - 4
      out.push(arc(x + 4, x2 - 4))
    }
    if (ev.tieStop && idx === 0 && prev) out.push(arc(left + 4, x - 4))
  })
}

function drawRest(out: ReactNode[], k: () => number, ev: ScEvent, x: number, top: number, whole: boolean) {
  const yc = top + 2 * SP
  if (whole || ev.dur === 16) {
    out.push(<rect key={k()} x={x - 6} y={top + SP} width={12} height={SP / 2} fill={INK} />)
  } else if (ev.dur >= 8) {
    out.push(<rect key={k()} x={x - 6} y={top + 1.5 * SP} width={12} height={SP / 2} fill={INK} />)
  } else if (ev.dur >= 4) {
    out.push(
      <path key={k()} d={`M ${x - 2} ${yc - 11} l 5 6 l -5 6 l 5 6 q -7 1 -4 7`} stroke={INK} strokeWidth={2.2} fill="none" strokeLinejoin="round" />,
    )
  } else {
    const n = ev.dur === 1 ? 2 : 1
    for (let i = 0; i < n; i++) {
      const oy = yc - 6 + i * 7
      out.push(<circle key={k()} cx={x - 2.5 + i * -1} cy={oy} r={2.1} fill={INK} />)
    }
    out.push(<line key={k()} x1={x + 2.5} y1={yc - 8} x2={x - 3 - (n - 1)} y2={yc + 4 + (n - 1) * 7} stroke={INK} strokeWidth={1.5} />)
  }
  if (dotted(ev.dur)) out.push(<circle key={k()} cx={x + 9} cy={yc - 2} r={1.5} fill={INK} />)
}

function drawTab(
  out: ReactNode[],
  k: () => number,
  events: ScEvent[],
  top: number,
  xOf: (t: number) => number,
) {
  for (const ev of events) {
    if (ev.rest || !ev.tab) continue
    const x = xOf(ev.start)
    ev.tab.forEach((t) => {
      const y = top + t.string * SP
      const label = ev.tieStop ? `(${t.fret})` : String(t.fret)
      out.push(
        <rect key={k()} x={x - (label.length * 3.6 + 1.5)} y={y - 5.5} width={label.length * 7.2 + 3} height={11} fill="#fff" />,
        <text key={k()} x={x} y={y + 4.2} textAnchor="middle" fontSize={11.5} fontWeight={600} fontFamily="sans-serif" fill={INK}>
          {label}
        </text>,
      )
    })
  }
}

/** Alteración dibujada con trazos (las fuentes del sistema la sustituyen a veces por un emoji). */
function accidentalShape(key: number, x: number, y: number, alter: number): ReactNode {
  if (alter < 0) {
    return (
      <path key={key} d={`M ${x - 2} ${y - 11} L ${x - 2} ${y + 4} C ${x + 6} ${y + 1} ${x + 6} ${y - 7} ${x - 2} ${y - 3}`} stroke={INK} strokeWidth={1.5} fill="none" />
    )
  }
  const sharp = alter > 0
  return (
    <g key={key} stroke={INK} strokeWidth={1.2} fill="none">
      <line x1={x - 2} y1={y - 9} x2={x - 2} y2={y + (sharp ? 9 : 5)} />
      <line x1={x + 2.5} y1={y - (sharp ? 10 : 5)} x2={x + 2.5} y2={y + (sharp ? 8 : 9)} />
      <line x1={x - 4} y1={y - (sharp ? 2 : 3)} x2={x + 5} y2={y - (sharp ? 4.5 : 4.5)} strokeWidth={2.2} />
      <line x1={x - 4} y1={y + (sharp ? 4 : 3)} x2={x + 5} y2={y + (sharp ? 1.5 : 1.5)} strokeWidth={2.2} />
    </g>
  )
}
