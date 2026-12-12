/**
 * Live heart rate over Bluetooth, using the standard "Heart Rate" service that chest straps and sports watches speak.
 *
 * An Apple Watch does not broadcast this by itself. It needs a small relay app on the watch or the iPhone that
 * rebroadcasts the watch's heart rate as a standard Bluetooth heart-rate sensor; this page then connects to it
 * like to any chest strap. Web Bluetooth exists in Chrome and Edge (not in Safari or Firefox) and only on
 * https:// pages or localhost. The reading stays in this browser tab.
 */

export interface HeartBeat {
  bpm: number
  /** Whether the sensor reports skin contact; null when it does not say. */
  contact: boolean | null
  /** Times between beats in milliseconds, when the sensor sends them. */
  intervals: number[]
}

/** Decode one "Heart Rate Measurement" packet (Bluetooth characteristic 0x2A37). */
export function parseHeartRate(view: DataView): HeartBeat {
  const flags = view.getUint8(0)
  const wide = (flags & 0x01) !== 0
  let at = 1
  const bpm = wide ? view.getUint16(at, true) : view.getUint8(at)
  at += wide ? 2 : 1
  const contact = (flags & 0x04) !== 0 ? (flags & 0x02) !== 0 : null
  if (flags & 0x08) at += 2                                  // energy expended: not used
  const intervals: number[] = []
  if (flags & 0x10) for (; at + 1 < view.byteLength; at += 2) intervals.push(Math.round(view.getUint16(at, true) * 1000 / 1024))
  return { bpm, contact, intervals }
}

// The parts of Web Bluetooth used here (TypeScript's DOM library does not include them).
interface Characteristic extends EventTarget { value?: DataView; startNotifications(): Promise<Characteristic>; stopNotifications(): Promise<Characteristic> }
interface GattServer { connected: boolean; connect(): Promise<GattServer>; disconnect(): void; getPrimaryService(name: string): Promise<{ getCharacteristic(name: string): Promise<Characteristic> }> }
interface Device extends EventTarget { name?: string; gatt?: GattServer }
interface Bluetooth { requestDevice(options: { filters: { services: string[] }[] }): Promise<Device> }

const bluetooth = (): Bluetooth | null => (typeof navigator !== 'undefined' && 'bluetooth' in navigator ? (navigator as unknown as { bluetooth: Bluetooth }).bluetooth : null)

/** Whether this browser can talk to a Bluetooth heart-rate sensor at all. */
export const heartRateSupported = () => bluetooth() !== null && (typeof window === 'undefined' || window.isSecureContext !== false)

export interface HeartRateLink { name: string; stop(): void }

/**
 * Ask the user to pick a heart-rate sensor and start listening to it. Must be called from a click.
 * `onBeat` gets every reading; `onLost` is called once if the sensor disconnects by itself.
 * Rejects with Error('unsupported') in a browser without Web Bluetooth, and with the browser's own
 * NotFoundError when the user closes the chooser without picking a device.
 */
export async function connectHeartRate(onBeat: (beat: HeartBeat) => void, onLost: () => void): Promise<HeartRateLink> {
  const radio = bluetooth()
  if (!radio) throw new Error('unsupported')
  const device = await radio.requestDevice({ filters: [{ services: ['heart_rate'] }] })
  if (!device.gatt) throw new Error('unsupported')
  const server = await device.gatt.connect()
  const characteristic = await (await server.getPrimaryService('heart_rate')).getCharacteristic('heart_rate_measurement')
  let stopped = false
  const read = () => { if (characteristic.value && characteristic.value.byteLength >= 2) onBeat(parseHeartRate(characteristic.value)) }
  const lost = () => { if (!stopped) { stopped = true; onLost() } }
  characteristic.addEventListener('characteristicvaluechanged', read)
  device.addEventListener('gattserverdisconnected', lost)
  await characteristic.startNotifications()
  return {
    name: device.name || 'Heart-rate sensor',
    stop() {
      if (stopped) return
      stopped = true
      characteristic.removeEventListener('characteristicvaluechanged', read)
      device.removeEventListener('gattserverdisconnected', lost)
      characteristic.stopNotifications().catch(() => { /* already gone */ }).finally(() => { if (server.connected) server.disconnect() })
    },
  }
}

/** Smooths a live heart rate so the twin follows it without jumping on every beat. */
export function smoother(seconds = 20) {
  let value: number | null = null, last = 0
  return (bpm: number, nowMs: number) => {
    if (value === null || nowMs - last > 30_000) value = bpm
    else value += (bpm - value) * (1 - Math.exp(-(nowMs - last) / (seconds * 1000)))
    last = nowMs
    return value
  }
}
