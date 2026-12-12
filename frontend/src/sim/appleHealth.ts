/**
 * Reads an Apple Health export (the file an iPhone makes from Health > profile picture > "Export All Health Data")
 * and turns the Apple Watch measurements in it into the resting values of a personal twin.
 *
 * Everything happens inside the browser: the file is read in pieces from disk, nothing is uploaded, and only a
 * handful of averages leave this module. The export is often hundreds of megabytes, so it is streamed: the zip is
 * unpacked on the fly and the XML is scanned tag by tag without ever holding the whole file in memory.
 *
 * Apple does not document the format; this reads the parts that have been stable for years
 * (<Me .../> and <Record type="HK…" unit="…" value="…" startDate="…"/>).
 */
import type { Profile, Sex } from './types'

export interface HeartDay { day: string; resting: number | null; mean: number; min: number; max: number }
export interface HealthSummary {
  /** Measurements read (every <Record>, used or not). */
  records: number
  /** First and last day that contributed a value, as YYYY-MM-DD. */
  from: string | null
  to: string | null
  dateOfBirth: string | null
  age: number | null
  sex: Sex | null
  weightKg: number | null
  heightCm: number | null
  restingHr: number | null
  /** 'watch' = Apple's own resting heart rate; 'estimated' = worked out from the quietest minutes of each day. */
  restingHrSource: 'watch' | 'estimated' | null
  spo2: number | null
  rr: number | null
  sys: number | null
  dia: number | null
  temp: number | null
  glucose: number | null
  /** The most recent days with heart-rate data (up to 30), oldest first. */
  heartDays: HeartDay[]
}

type Metric = 'resting' | 'heart' | 'weight' | 'height' | 'spo2' | 'rr' | 'sys' | 'dia' | 'temp' | 'glucose'
const TYPES: Record<string, Metric> = {
  HKQuantityTypeIdentifierRestingHeartRate: 'resting',
  HKQuantityTypeIdentifierHeartRate: 'heart',
  HKQuantityTypeIdentifierBodyMass: 'weight',
  HKQuantityTypeIdentifierHeight: 'height',
  HKQuantityTypeIdentifierOxygenSaturation: 'spo2',
  HKQuantityTypeIdentifierRespiratoryRate: 'rr',
  HKQuantityTypeIdentifierBloodPressureSystolic: 'sys',
  HKQuantityTypeIdentifierBloodPressureDiastolic: 'dia',
  HKQuantityTypeIdentifierBodyTemperature: 'temp',
  HKQuantityTypeIdentifierBloodGlucose: 'glucose',
}

/** Convert a value to the unit the twin uses, or null when the value is not believable. */
function normalise(metric: Metric, value: number, unit: string): number | null {
  if (!Number.isFinite(value)) return null
  const within = (x: number, lo: number, hi: number) => (x >= lo && x <= hi ? x : null)
  switch (metric) {
    case 'resting': case 'heart': return within(value, 25, 250)
    case 'weight': return within(unit === 'lb' ? value * 0.45359237 : unit === 'st' ? value * 6.35029318 : unit === 'g' ? value / 1000 : value, 20, 350)
    case 'height': return within(unit === 'm' ? value * 100 : unit === 'ft' ? value * 30.48 : unit === 'in' ? value * 2.54 : unit === 'mm' ? value / 10 : value, 80, 250)
    case 'spo2': return within(value <= 1 ? value * 100 : value, 60, 100)
    case 'rr': return within(value, 4, 60)
    case 'sys': return within(unit === 'kPa' ? value * 7.50062 : value, 60, 260)
    case 'dia': return within(unit === 'kPa' ? value * 7.50062 : value, 30, 160)
    case 'temp': return within(unit === 'degF' ? (value - 32) / 1.8 : unit === 'K' ? value - 273.15 : value, 33, 42.5)
    case 'glucose': return within(unit.startsWith('mg') ? value / 18.016 : value, 1, 35)
  }
}

interface Bucket { sum: number; count: number; min: number; max: number }
class Scanner {
  records = 0
  dateOfBirth: string | null = null
  sex: Sex | null = null
  exportDate: string | null = null
  days: Record<Metric, Map<string, Bucket>> = { resting: new Map(), heart: new Map(), weight: new Map(), height: new Map(), spo2: new Map(), rr: new Map(), sys: new Map(), dia: new Map(), temp: new Map(), glucose: new Map() }
  /** Per day, how many heart-rate readings fell on each beat count (25..250), to find the quietest minutes. */
  heartCounts = new Map<string, Uint32Array>()
  private rest = ''
  private headerDone = false

  push(text: string) {
    const buffer = this.rest + text
    if (!this.headerDone) {
      // The profile line sits before the first measurement: keep everything until it has been seen whole.
      this.header(buffer)
      if (!this.headerDone && buffer.length < 2_000_000) { this.rest = buffer; return }
      this.headerDone = true
    }
    let at = 0
    for (;;) {
      const start = buffer.indexOf('<Record ', at)
      if (start < 0) { at = Math.max(at, buffer.length - 8); break }
      const end = buffer.indexOf('>', start)
      if (end < 0) { at = start; break }
      this.record(buffer, start, end)
      at = end + 1
    }
    this.rest = buffer.slice(at)
  }

  private header(buffer: string) {
    const me = /<Me\s[^>]*>/.exec(buffer)
    if (me) {
      const birth = /HKCharacteristicTypeIdentifierDateOfBirth="(\d{4}-\d{2}-\d{2})"/.exec(me[0])
      if (birth) this.dateOfBirth = birth[1]
      const sex = /HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSex(\w+)"/.exec(me[0])
      if (sex) this.sex = sex[1] === 'Male' ? 'male' : sex[1] === 'Female' ? 'female' : null
    }
    const exported = /<ExportDate\s+value="(\d{4}-\d{2}-\d{2})/.exec(buffer)
    if (exported) this.exportDate = exported[1]
    if (me || buffer.includes('<Record ')) this.headerDone = true
  }

  private record(buffer: string, start: number, end: number) {
    this.records++
    const attribute = (name: string) => {
      const key = ` ${name}="`
      const from = buffer.indexOf(key, start)
      if (from < 0 || from > end) return ''
      const to = buffer.indexOf('"', from + key.length)
      return to < 0 || to > end ? '' : buffer.slice(from + key.length, to)
    }
    const metric = TYPES[attribute('type')]
    if (!metric) return
    const value = normalise(metric, Number(attribute('value')), attribute('unit'))
    const day = attribute('startDate').slice(0, 10)
    if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return
    const days = this.days[metric]
    const bucket = days.get(day)
    if (bucket) { bucket.sum += value; bucket.count++; if (value < bucket.min) bucket.min = value; if (value > bucket.max) bucket.max = value }
    else days.set(day, { sum: value, count: 1, min: value, max: value })
    if (metric === 'heart') {
      let counts = this.heartCounts.get(day)
      if (!counts) { counts = new Uint32Array(226); this.heartCounts.set(day, counts) }
      counts[Math.round(value) - 25]++
    }
  }

  summary(): HealthSummary {
    const round = (value: number | null, digits = 0) => (value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits)
    /** Mean of the daily means over the most recent `span` days that have data. */
    const recent = (metric: Metric, span: number) => {
      const keys = [...this.days[metric].keys()].sort().slice(-span)
      if (!keys.length) return null
      return keys.reduce((total, key) => { const bucket = this.days[metric].get(key)!; return total + bucket.sum / bucket.count }, 0) / keys.length
    }
    const heartKeys = [...this.days.heart.keys()].sort().slice(-30)
    /** The heart rate that 10% of a day's readings fall below: close to the resting rate, since most quiet minutes are at rest or asleep. */
    const quiet = (day: string) => {
      const counts = this.heartCounts.get(day)
      if (!counts) return null
      const total = counts.reduce((a, x) => a + x, 0)
      if (total < 20) return null
      let seen = 0
      for (let i = 0; i < counts.length; i++) { seen += counts[i]; if (seen >= total * 0.1) return i + 25 }
      return null
    }
    const heartDays: HeartDay[] = heartKeys.map(day => {
      const bucket = this.days.heart.get(day)!, resting = this.days.resting.get(day)
      return { day, resting: resting ? Math.round(resting.sum / resting.count) : quiet(day), mean: Math.round(bucket.sum / bucket.count), min: Math.round(bucket.min), max: Math.round(bucket.max) }
    })
    let restingHr = recent('resting', 30)
    let restingHrSource: HealthSummary['restingHrSource'] = restingHr === null ? null : 'watch'
    if (restingHr === null) {
      const estimates = heartKeys.map(quiet).filter((value): value is number => value !== null)
      if (estimates.length) { restingHr = estimates.reduce((a, x) => a + x, 0) / estimates.length; restingHrSource = 'estimated' }
    }
    const used = (Object.values(this.days) as Map<string, Bucket>[]).flatMap(map => [...map.keys()]).sort()
    const today = this.exportDate ?? used[used.length - 1] ?? null
    let age: number | null = null
    if (this.dateOfBirth && today) {
      age = Number(today.slice(0, 4)) - Number(this.dateOfBirth.slice(0, 4)) - (today.slice(5) < this.dateOfBirth.slice(5) ? 1 : 0)
      if (age < 0 || age > 120) age = null
    }
    return {
      records: this.records, from: used[0] ?? null, to: used[used.length - 1] ?? null,
      dateOfBirth: this.dateOfBirth, age, sex: this.sex,
      weightKg: round(recent('weight', 5), 1), heightCm: round(recent('height', 3)),
      restingHr: round(restingHr), restingHrSource,
      spo2: round(recent('spo2', 30)), rr: round(recent('rr', 30)), sys: round(recent('sys', 10)), dia: round(recent('dia', 10)),
      temp: round(recent('temp', 10), 1), glucose: round(recent('glucose', 10), 1), heartDays,
    }
  }
}

// ---- Zip ---------------------------------------------------------------------------------------------------------

const bytes = async (file: Blob, from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer())
const u64 = (view: DataView, at: number) => Number(view.getBigUint64(at, true))

interface ZipEntry { name: string; method: number; size: number; packed: number; offset: number }
/** List the files of a zip from its directory at the end of the file (large "zip64" archives included). */
export async function zipEntries(file: Blob): Promise<ZipEntry[]> {
  const tailFrom = Math.max(0, file.size - 66000)
  const tail = await bytes(file, tailFrom, file.size)
  let end = -1
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { end = i; break }
  if (end < 0) throw new Error('not-a-zip')
  let count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), offset = tail.getUint32(end + 16, true)
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    const locator = end - 20
    if (locator < 0 || tail.getUint32(locator, true) !== 0x07064b50) throw new Error('not-a-zip')
    const record = await bytes(file, u64(tail, locator + 8), u64(tail, locator + 8) + 56)
    if (record.getUint32(0, true) !== 0x06064b50) throw new Error('not-a-zip')
    count = u64(record, 32); size = u64(record, 40); offset = u64(record, 48)
  }
  const directory = await bytes(file, offset, offset + size)
  const decoder = new TextDecoder()
  const entries: ZipEntry[] = []
  let at = 0
  for (let i = 0; i < count && at + 46 <= directory.byteLength; i++) {
    if (directory.getUint32(at, true) !== 0x02014b50) break
    const method = directory.getUint16(at + 10, true)
    let packed = directory.getUint32(at + 20, true), unpacked = directory.getUint32(at + 24, true)
    const nameLength = directory.getUint16(at + 28, true), extraLength = directory.getUint16(at + 30, true), commentLength = directory.getUint16(at + 32, true)
    let local = directory.getUint32(at + 42, true)
    const name = decoder.decode(new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength))
    // Sizes too large for 32 bits live in an extra field, in this fixed order.
    for (let extra = at + 46 + nameLength, stop = extra + extraLength; extra + 4 <= stop;) {
      const id = directory.getUint16(extra, true), length = directory.getUint16(extra + 2, true)
      if (id === 0x0001) {
        let field = extra + 4
        if (unpacked === 0xffffffff) { unpacked = u64(directory, field); field += 8 }
        if (packed === 0xffffffff) { packed = u64(directory, field); field += 8 }
        if (local === 0xffffffff) local = u64(directory, field)
      }
      extra += 4 + length
    }
    entries.push({ name, method, size: unpacked, packed, offset: local })
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** The health data file inside the export: "export.xml", or its translated name on a phone set to another language. */
export function pickExport(entries: ZipEntry[]): ZipEntry | null {
  const xml = entries.filter(entry => /\.xml$/i.test(entry.name) && !/cda/i.test(entry.name) && !/\/(workout-routes|electrocardiograms)\//i.test(entry.name))
  return xml.find(entry => /(^|\/)export\.xml$/i.test(entry.name)) ?? xml.sort((a, b) => b.size - a.size)[0] ?? null
}

async function zipStream(file: Blob, entry: ZipEntry): Promise<ReadableStream<Uint8Array>> {
  const header = await bytes(file, entry.offset, entry.offset + 30)
  if (header.getUint32(0, true) !== 0x04034b50) throw new Error('not-a-zip')
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true)
  const packed = file.slice(start, start + entry.packed).stream() as ReadableStream<Uint8Array>
  if (entry.method === 0) return packed
  if (entry.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('cannot-unpack')
  return packed.pipeThrough(new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
}

/**
 * Read an Apple Health export: either the export.zip as the iPhone shares it, or the export.xml from inside it.
 * `onProgress` gets the fraction read so far (0..1). Throws Error('not-apple-health') when the file is something else.
 */
export async function readAppleHealth(file: Blob, onProgress?: (fraction: number) => void): Promise<HealthSummary> {
  const magic = await bytes(file, 0, Math.min(4, file.size))
  let stream: ReadableStream<Uint8Array>
  let total = file.size
  if (magic.byteLength === 4 && magic.getUint32(0, true) === 0x04034b50) {
    const entry = pickExport(await zipEntries(file))
    if (!entry) throw new Error('not-apple-health')
    stream = await zipStream(file, entry)
    total = entry.size || file.size
  } else stream = file.stream() as ReadableStream<Uint8Array>

  const scanner = new Scanner()
  const decoder = new TextDecoder('utf-8')
  const reader = stream.getReader()
  let read = 0, checked = false, lastTick = 0, head = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    const text = decoder.decode(value, { stream: true })
    if (!checked) {
      // The export opens with an XML declaration and a document type that names HealthData.
      head += text
      if (/<HealthData|<!DOCTYPE HealthData/.test(head)) checked = true
      else if (head.length > 4000) { await reader.cancel(); throw new Error('not-apple-health') }
    }
    scanner.push(text)
    read += value.byteLength
    if (onProgress && read - lastTick > 4_000_000) { lastTick = read; onProgress(Math.min(0.99, read / total)); await new Promise(resolve => setTimeout(resolve, 0)) }
  }
  scanner.push(decoder.decode())
  if (!checked) throw new Error('not-apple-health')
  onProgress?.(1)
  return scanner.summary()
}

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value))

/** Which of the twin's resting values the export could supply. */
export function coverage(summary: HealthSummary) {
  return { age: summary.age !== null, sex: summary.sex !== null, weightKg: summary.weightKg !== null, restingHr: summary.restingHr !== null, pressure: summary.sys !== null && summary.dia !== null,
    spo2: summary.spo2 !== null, rr: summary.rr !== null, temp: summary.temp !== null, glucose: summary.glucose !== null }
}

/**
 * A personal profile: the export's values where it has them, the reference adult's values where it does not.
 * Values are kept inside the range of a person at rest, so one odd reading cannot make a twin that starts out ill.
 */
export function profileFromHealth(summary: HealthSummary, base: Profile, name: string): Profile {
  const sex = summary.sex ?? base.sex
  const sys = summary.sys !== null && summary.dia !== null ? clamp(summary.sys, 90, 165) : base.sys
  const dia = summary.sys !== null && summary.dia !== null ? clamp(Math.min(summary.dia, sys - 25), 50, 100) : base.dia
  return {
    ...base, name, sex,
    age: summary.age !== null ? clamp(summary.age, 16, 95) : base.age,
    weightKg: summary.weightKg !== null ? clamp(summary.weightKg, 35, 200) : base.weightKg,
    restingHr: summary.restingHr !== null ? clamp(summary.restingHr, 38, 105) : base.restingHr,
    sys, dia,
    rr: summary.rr !== null ? clamp(summary.rr, 9, 22) : base.rr,
    spo2: summary.spo2 !== null ? clamp(summary.spo2, 93, 100) : base.spo2,
    temp: summary.temp !== null ? clamp(summary.temp, 35.8, 37.5) : base.temp,
    glucose: summary.glucose !== null ? clamp(summary.glucose, 4, 7.5) : base.glucose,
    hb: summary.sex !== null ? (sex === 'male' ? 14.8 : 13.4) : base.hb,
    allergies: [...base.allergies], source: 'apple-health',
  }
}
