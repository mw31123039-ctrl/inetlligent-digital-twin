import { describe, expect, it } from 'vitest'
import { coverage, pickExport, profileFromHealth, readAppleHealth, zipEntries } from '../../src/sim/appleHealth'
import { CASES } from '../../src/sim/cases'
import { parseHeartRate, smoother } from '../../src/sim/heartRateSensor'

const record = (type: string, unit: string, value: number | string, date: string, extra = '') =>
  ` <Record type="HKQuantityTypeIdentifier${type}" sourceName="Mohammed’s Apple Watch" sourceVersion="10.2" device="&lt;&lt;HKDevice: 0x28&gt;, name:Apple Watch, manufacturer:Apple Inc., model:Watch&gt;" unit="${unit}" creationDate="${date} 08:00:05 +0300" startDate="${date} 08:00:00 +0300" endDate="${date} 08:00:00 +0300" value="${value}"${extra}\n`

/** A small export in Apple's layout: thirty days of watch data for a 36-year-old man. */
function exportXml(options: { resting?: boolean; me?: boolean; days?: number } = {}) {
  const { resting = true, me = true, days = 30 } = options
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE HealthData [\n<!ELEMENT HealthData (ExportDate,Me,(Record|Workout)*)>\n]>\n<HealthData locale="en_IQ">\n <ExportDate value="2026-12-01 10:00:00 +0300"/>\n'
  if (me) xml += ' <Me HKCharacteristicTypeIdentifierDateOfBirth="1990-06-15" HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSexMale" HKCharacteristicTypeIdentifierBloodType="HKBloodTypeNotSet"/>\n'
  for (let day = 1; day <= days; day++) {
    const date = `2026-11-${String(day).padStart(2, '0')}`
    // 40 readings a day: 10 quiet ones around 55, the rest between 70 and 130.
    for (let i = 0; i < 40; i++) xml += record('HeartRate', 'count/min', i < 10 ? 54 + (i % 3) : 70 + i * 1.5, date, '>\n  <MetadataEntry key="HKMetadataKeyHeartRateMotionContext" value="1"/>\n </Record>').replace(/"\n$/, '"')
    if (resting) xml += record('RestingHeartRate', 'count/min', 58 + (day % 3), date, '/>')
    xml += record('OxygenSaturation', '%', 0.97, date, '/>')
    xml += record('RespiratoryRate', 'count/min', 15.5, date, '/>')
    xml += record('StepCount', 'count', 4211, date, '/>')
  }
  xml += record('BodyMass', 'lb', 176.4, '2026-10-02', '/>')
  xml += record('Height', 'ft', 5.9055, '2025-01-01', '/>')
  xml += record('BloodPressureSystolic', 'mmHg', 126, '2026-11-20', '/>')
  xml += record('BloodPressureDiastolic', 'mmHg', 82, '2026-11-20', '/>')
  xml += record('BodyTemperature', 'degF', 98.2, '2026-11-20', '/>')
  xml += record('BloodGlucose', 'mg/dL', 95, '2026-11-20', '/>')
  xml += record('HeartRate', 'count/min', 9999, '2026-11-30', '/>')                 // nonsense is ignored
  xml += record('BodyMass', 'kg', 'abc', '2026-11-30', '/>')
  return xml + '</HealthData>\n'
}

const encode = (text: string) => new TextEncoder().encode(text)

async function deflate(data: Uint8Array) {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** A minimal zip writer: enough to test the reader against stored and deflated entries. */
async function zip(files: { name: string; data: Uint8Array; store?: boolean }[]) {
  const parts: Uint8Array[] = [], directory: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = encode(file.name)
    const body = file.store ? file.data : await deflate(file.data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(8, file.store ? 0 : 8, true)
    local.setUint32(18, body.length, true); local.setUint32(22, file.data.length, true); local.setUint16(26, name.length, true)
    const central = new DataView(new ArrayBuffer(46))
    central.setUint32(0, 0x02014b50, true); central.setUint16(10, file.store ? 0 : 8, true)
    central.setUint32(20, body.length, true); central.setUint32(24, file.data.length, true); central.setUint16(28, name.length, true); central.setUint32(42, offset, true)
    parts.push(new Uint8Array(local.buffer), name, body)
    directory.push(new Uint8Array(central.buffer), name)
    offset += 30 + name.length + body.length
  }
  const size = directory.reduce((a, x) => a + x.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true)
  return new Blob([...parts, ...directory, new Uint8Array(end.buffer)] as BlobPart[])
}

/** A file whose stream arrives in tiny pieces, to prove tags and letters split across pieces are read correctly. */
function trickle(text: string, piece: number): Blob {
  const data = encode(text)
  const slice = (from = 0, to = data.length) => {
    const part = data.slice(from, to)
    return {
      size: part.length, slice: (a?: number, b?: number) => slice(from + (a ?? 0), from + (b ?? part.length)),
      arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength),
      stream: () => new ReadableStream<Uint8Array>({ start(controller) { for (let i = 0; i < part.length; i += piece) controller.enqueue(part.slice(i, i + piece)); controller.close() } }),
    }
  }
  return slice() as unknown as Blob
}

describe('reading an Apple Health export', () => {
  it('turns a month of Apple Watch data into resting values', async () => {
    const summary = await readAppleHealth(new Blob([exportXml()]))
    expect(summary.records).toBe(30 * 44 + 8)
    expect(summary).toMatchObject({ age: 36, sex: 'male', dateOfBirth: '1990-06-15', restingHrSource: 'watch', spo2: 97, sys: 126, dia: 82, from: '2025-01-01', to: '2026-11-30' })
    expect(summary.restingHr).toBe(59)
    expect(summary.weightKg).toBeCloseTo(80, 0)
    expect(summary.heightCm).toBe(180)
    expect(summary.rr).toBe(16)
    expect(summary.temp).toBeCloseTo(36.8, 1)
    expect(summary.glucose).toBeCloseTo(5.3, 1)
    expect(summary.heartDays).toHaveLength(30)
    expect(summary.heartDays[0]).toMatchObject({ day: '2026-11-01', min: 54, max: 129 })
    expect(summary.heartDays.at(-1)!.max).toBeLessThan(200)
  })

  it('estimates the resting heart rate from the quietest minutes when the watch did not record one', async () => {
    const summary = await readAppleHealth(new Blob([exportXml({ resting: false })]))
    expect(summary.restingHrSource).toBe('estimated')
    expect(summary.restingHr).toBeGreaterThanOrEqual(54)
    expect(summary.restingHr).toBeLessThanOrEqual(57)
  })

  it('reads the same values when the file arrives in tiny pieces', async () => {
    const xml = exportXml({ days: 2 })
    const whole = await readAppleHealth(new Blob([xml]))
    expect(whole.restingHr).toBe(60)
    expect(await readAppleHealth(trickle(xml, 7))).toEqual(whole)
    expect(await readAppleHealth(trickle(xml, 613))).toEqual(whole)
  })

  it('reads the export.zip the iPhone shares, compressed or not', async () => {
    const xml = encode(exportXml())
    const whole = await readAppleHealth(new Blob([xml as BlobPart]))
    const others = [{ name: 'apple_health_export/export_cda.xml', data: encode('<ClinicalDocument>' + 'x'.repeat(200000) + '</ClinicalDocument>') }, { name: 'apple_health_export/workout-routes/route_2026-11-01.gpx', data: encode('<gpx/>') }]
    const progress: number[] = []
    expect(await readAppleHealth(await zip([...others, { name: 'apple_health_export/export.xml', data: xml }]), fraction => progress.push(fraction))).toEqual(whole)
    expect(progress.at(-1)).toBe(1)
    expect(await readAppleHealth(await zip([{ name: 'apple_health_export/export.xml', data: xml, store: true }, ...others]))).toEqual(whole)
  })

  it('finds the data file under its translated name on a phone set to another language', async () => {
    const xml = encode(exportXml())
    const archive = await zip([{ name: 'apple_health_export/Exportación.xml', data: xml }, { name: 'apple_health_export/export_cda.xml', data: encode('<ClinicalDocument/>') }])
    expect(pickExport(await zipEntries(archive))?.name).toBe('apple_health_export/Exportación.xml')
    expect((await readAppleHealth(archive)).restingHr).toBe(59)
  })

  it('refuses a file that is not an Apple Health export', async () => {
    await expect(readAppleHealth(new Blob(['name,value\nheart,72\n'.repeat(400)]))).rejects.toThrow('not-apple-health')
    await expect(readAppleHealth(new Blob(['short']))).rejects.toThrow('not-apple-health')
    await expect(readAppleHealth(await zip([{ name: 'photos/holiday.jpg', data: encode('not xml') }]))).rejects.toThrow('not-apple-health')
    await expect(readAppleHealth(await zip([{ name: 'notes/readme.xml', data: encode('<notes>hello</notes>') }]))).rejects.toThrow('not-apple-health')
  })

  it('copes with an export that has no profile and no data', async () => {
    const summary = await readAppleHealth(new Blob(['<?xml version="1.0"?>\n<!DOCTYPE HealthData [\n]>\n<HealthData locale="en_US">\n</HealthData>\n']))
    expect(summary).toMatchObject({ records: 0, age: null, sex: null, restingHr: null, restingHrSource: null, weightKg: null, from: null, to: null, heartDays: [] })
    expect(Object.values(coverage(summary)).some(Boolean)).toBe(false)
  })
})

describe('a personal twin from the export', () => {
  const base = CASES.find(item => item.id === 'healthy')!.profile

  it('uses the measured values and keeps the reference adult for the rest', async () => {
    const summary = await readAppleHealth(new Blob([exportXml()]))
    const profile = profileFromHealth(summary, base, 'You')
    expect(profile).toMatchObject({ name: 'You', age: 36, sex: 'male', restingHr: 59, sys: 126, dia: 82, spo2: 97, rr: 16, source: 'apple-health', hb: 14.8 })
    expect(profile.weightKg).toBeCloseTo(80, 0)
    expect(coverage(summary)).toMatchObject({ age: true, weightKg: true, restingHr: true, pressure: true, glucose: true })
  })

  it('falls back to the reference adult when the export has nothing', () => {
    const empty = { records: 0, from: null, to: null, dateOfBirth: null, age: null, sex: null, weightKg: null, heightCm: null, restingHr: null, restingHrSource: null, spo2: null, rr: null, sys: null, dia: null, temp: null, glucose: null, heartDays: [] }
    expect(profileFromHealth(empty, base, 'You')).toEqual({ ...base, name: 'You', source: 'apple-health' })
  })

  it('keeps odd readings inside the range of a person at rest', () => {
    const odd = { records: 9, from: null, to: null, dateOfBirth: null, age: 9, sex: 'female' as const, weightKg: 300, heightCm: 170, restingHr: 140, restingHrSource: 'watch' as const, spo2: 80, rr: 40, sys: 220, dia: 215, temp: 39.5, glucose: 15, heartDays: [] }
    const profile = profileFromHealth(odd, base, 'You')
    expect(profile).toMatchObject({ age: 16, weightKg: 200, restingHr: 105, spo2: 93, rr: 22, sys: 165, dia: 100, temp: 37.5, glucose: 7.5, hb: 13.4 })
    expect(profile.sys - profile.dia).toBeGreaterThanOrEqual(25)
  })
})

describe('a Bluetooth heart-rate packet', () => {
  const packet = (...values: number[]) => new DataView(new Uint8Array(values).buffer)
  it('reads a plain 8-bit heart rate', () => {
    expect(parseHeartRate(packet(0x00, 72))).toEqual({ bpm: 72, contact: null, intervals: [] })
  })
  it('reads a 16-bit heart rate', () => {
    expect(parseHeartRate(packet(0x01, 0x2c, 0x01)).bpm).toBe(300)
  })
  it('reads skin contact and the times between beats', () => {
    // flags: contact supported + detected, energy present, intervals present
    expect(parseHeartRate(packet(0x1e, 64, 0x10, 0x00, 0x00, 0x04, 0x9a, 0x03))).toEqual({ bpm: 64, contact: true, intervals: [1000, 900] })
    expect(parseHeartRate(packet(0x04, 64)).contact).toBe(false)
  })
  it('smooths the live rate and starts fresh after a gap', () => {
    const smooth = smoother(20)
    expect(smooth(60, 0)).toBe(60)
    const next = smooth(120, 1000)
    expect(next).toBeGreaterThan(60)
    expect(next).toBeLessThan(70)
    expect(smooth(90, 120_000)).toBe(90)
  })
})
