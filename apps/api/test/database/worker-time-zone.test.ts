import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { build } from 'tsup'
import { expect, it } from 'vitest'
import {
  addLocalDays,
  initialTimeZoneSetting,
  localDateAt,
  localDayStart,
  parseLegacyOffsetTimeZone,
  parseTimeZoneSetting,
  resolveLocalDateTime,
  zonedDateTimeAt,
  type EffectiveTimeZone,
  type FixedOffsetTimeZone,
  type TimeZoneSetting,
} from '@loom/contracts/time-zone'

const iana = (name: string): TimeZoneSetting => ({ kind: 'iana', name })
const fixed = (offsetMinutes: number): FixedOffsetTimeZone => ({
  kind: 'fixed-offset',
  offsetMinutes,
})

const utcInstant = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0) => {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, 0)
  return date.getTime()
}

const ny = iana('America/New_York')
const toronto = iana('America/Toronto')
const nassau = iana('America/Nassau')
const canadaEastern = iana('Canada/Eastern')
const usEastern = iana('US/Eastern')
const lordHowe = iana('Australia/Lord_Howe')
const saoPaulo = iana('America/Sao_Paulo')
const apia = iana('Pacific/Apia')
const kiritimati = iana('Pacific/Kiritimati')
const midway = iana('Pacific/Midway')
const kathmandu = iana('Asia/Kathmandu')
const shanghai = iana('Asia/Shanghai')
const havana = iana('America/Havana')
const paris = iana('Europe/Paris')
const utc = iana('UTC')

type ProbeCase =
  | { op: 'parse'; input?: unknown }
  | { op: 'initial'; input?: unknown }
  | { op: 'offset'; input: unknown }
  | { op: 'at'; instant: number; zone: unknown }
  | { op: 'date'; instant: number; zone: unknown }
  | { op: 'resolve'; localDate: string; localTime: string; zone: unknown }
  | { op: 'dayStart'; localDate: string; zone: unknown }
  | { op: 'addDays'; localDate: string; days: number }

const at = (iso: string) => Date.parse(iso)

const cases: ProbeCase[] = [
  { op: 'parse', input: 'UTC' },
  { op: 'parse', input: 'Etc/UTC' },
  { op: 'parse', input: '  asia/shanghai  ' },
  { op: 'parse', input: 'America/New_York' },
  { op: 'parse', input: 'SystemV/EST5' },
  { op: 'parse', input: 'SystemV/EST5EDT' },
  { op: 'parse', input: 'systemv/est5' },
  { op: 'parse', input: '+08:00' },
  { op: 'parse', input: 'Etc/GMT+8' },
  { op: 'parse', input: 'EST' },
  { op: 'parse', input: 'PST8PDT' },
  { op: 'parse', input: 'Mars/Olympus' },
  { op: 'initial' },
  { op: 'initial', input: 'Asia/Shanghai' },
  { op: 'initial', input: '+08:00' },
  { op: 'initial', input: null },
  { op: 'offset', input: 480 },
  { op: 'offset', input: -330 },
  { op: 'offset', input: 0 },
  { op: 'offset', input: -840 },
  { op: 'offset', input: 840 },
  { op: 'offset', input: 841 },
  { op: 'offset', input: 1.5 },
  { op: 'offset', input: null },
  { op: 'offset', input: '480' },
  { op: 'at', instant: at('2024-03-10T07:00:00Z'), zone: ny },
  { op: 'at', instant: at('2024-03-10T05:00:00Z'), zone: ny },
  { op: 'at', instant: at('2024-11-03T05:30:00Z'), zone: ny },
  { op: 'at', instant: at('2024-11-03T06:30:00Z'), zone: ny },
  { op: 'at', instant: at('2024-10-05T15:30:00Z'), zone: lordHowe },
  { op: 'at', instant: at('2024-04-06T15:15:00Z'), zone: lordHowe },
  { op: 'at', instant: at('2023-12-31T10:00:00Z'), zone: kiritimati },
  { op: 'at', instant: at('2024-01-01T10:00:00Z'), zone: midway },
  { op: 'at', instant: at('2024-01-01T18:15:00Z'), zone: kathmandu },
  { op: 'at', instant: at('2024-03-10T05:00:00Z'), zone: fixed(-330) },
  { op: 'at', instant: at('2024-01-01T00:00:00Z'), zone: fixed(0) },
  { op: 'at', instant: at('2018-11-04T03:00:00Z'), zone: saoPaulo },
  { op: 'at', instant: at('2024-11-03T04:00:00Z'), zone: havana },
  { op: 'at', instant: at('2011-12-30T10:00:00Z'), zone: apia },
  { op: 'at', instant: at('1850-01-01T00:00:00Z'), zone: paris },
  { op: 'at', instant: at('2024-06-15T12:34:56.789Z'), zone: shanghai },
  { op: 'at', instant: at('2024-06-15T12:34:56.789Z'), zone: utc },
  { op: 'at', instant: at('2024-07-04T04:00:00Z'), zone: usEastern },
  { op: 'at', instant: at('1919-03-31T04:29:59.999Z'), zone: toronto },
  { op: 'at', instant: at('1919-03-31T04:30:00.000Z'), zone: toronto },
  { op: 'at', instant: at('1919-03-31T05:00:00.000Z'), zone: toronto },
  { op: 'at', instant: utcInstant(1, 1, 1), zone: utc },
  { op: 'at', instant: utcInstant(1, 6, 15, 12), zone: shanghai },
  { op: 'at', instant: utcInstant(99, 12, 31, 23, 59, 59), zone: utc },
  { op: 'at', instant: utcInstant(99, 6, 15, 12), zone: ny },
  { op: 'at', instant: utcInstant(9999, 12, 31, 23, 59, 59), zone: utc },
  { op: 'at', instant: utcInstant(9999, 12, 30, 12), zone: kiritimati },
  { op: 'at', instant: utcInstant(9999, 12, 31, 23), zone: midway },
  { op: 'at', instant: 0, zone: { kind: 'iana', name: '+08:00' } },
  { op: 'at', instant: 0, zone: { kind: 'iana', name: 'EST' } },
  { op: 'at', instant: 0, zone: { kind: 'iana', name: 'Etc/GMT+8' } },
  { op: 'at', instant: 0, zone: { kind: 'iana', name: 'SystemV/EST5' } },
  { op: 'at', instant: 0, zone: { kind: 'iana', name: '' } },
  { op: 'at', instant: 0, zone: null },
  { op: 'at', instant: 0, zone: { kind: 'unknown' } },
  { op: 'at', instant: 0, zone: 'UTC' },
  { op: 'date', instant: at('2024-01-01T10:00:00Z'), zone: kiritimati },
  { op: 'date', instant: at('2024-01-01T10:00:00Z'), zone: midway },
  { op: 'date', instant: at('2024-12-31T16:00:00Z'), zone: shanghai },
  { op: 'date', instant: at('1919-03-31T04:29:59.999Z'), zone: toronto },
  { op: 'date', instant: at('1919-03-31T04:30:00.000Z'), zone: toronto },
  { op: 'date', instant: utcInstant(99, 12, 31, 23, 59, 59), zone: utc },
  { op: 'date', instant: utcInstant(9999, 12, 31, 23, 59, 59), zone: utc },
  { op: 'date', instant: 0, zone: { kind: 'fixed-offset', offsetMinutes: 900 } },
  { op: 'resolve', localDate: '2024-03-10', localTime: '02:30', zone: ny },
  { op: 'resolve', localDate: '1919-03-31', localTime: '00:00', zone: toronto },
  { op: 'resolve', localDate: '1919-03-30', localTime: '23:45', zone: toronto },
  { op: 'resolve', localDate: '0001-01-01', localTime: '00:00', zone: utc },
  { op: 'resolve', localDate: '0099-12-31', localTime: '23:59', zone: utc },
  { op: 'resolve', localDate: '9999-12-31', localTime: '23:59', zone: utc },
  { op: 'resolve', localDate: '0001-06-15', localTime: '12:34', zone: shanghai },
  { op: 'resolve', localDate: '0099-06-15', localTime: '12:34', zone: shanghai },
  { op: 'resolve', localDate: '9999-06-15', localTime: '12:34', zone: shanghai },
  { op: 'resolve', localDate: '9999-12-31', localTime: '23:59', zone: ny },
  {
    op: 'resolve',
    localDate: '2024-01-01',
    localTime: '00:00',
    zone: { kind: 'iana', name: 'SystemV/EST5' },
  },
  { op: 'resolve', localDate: '2024-11-03', localTime: '01:30', zone: ny },
  { op: 'resolve', localDate: '2024-10-06', localTime: '02:15', zone: lordHowe },
  { op: 'resolve', localDate: '2024-04-07', localTime: '01:45', zone: lordHowe },
  { op: 'resolve', localDate: '2018-11-04', localTime: '00:00', zone: saoPaulo },
  { op: 'resolve', localDate: '2024-11-03', localTime: '00:00', zone: havana },
  { op: 'resolve', localDate: '2024-03-10', localTime: '00:00', zone: havana },
  { op: 'resolve', localDate: '2011-12-30', localTime: '12:00', zone: apia },
  { op: 'resolve', localDate: '2024-01-02', localTime: '00:00', zone: kiritimati },
  { op: 'resolve', localDate: '2024-01-01', localTime: '00:00', zone: midway },
  { op: 'resolve', localDate: '2024-01-02', localTime: '00:00', zone: kathmandu },
  { op: 'resolve', localDate: '2025-01-01', localTime: '00:00', zone: shanghai },
  { op: 'resolve', localDate: '2024-03-10', localTime: '23:30', zone: fixed(-330) },
  { op: 'resolve', localDate: '2023-02-29', localTime: '09:00', zone: utc },
  { op: 'resolve', localDate: '2024-01-01', localTime: '24:00', zone: utc },
  { op: 'dayStart', localDate: '1919-03-31', zone: toronto },
  { op: 'dayStart', localDate: '1919-03-30', zone: toronto },
  { op: 'dayStart', localDate: '1919-04-01', zone: toronto },
  { op: 'dayStart', localDate: '1919-03-31', zone: nassau },
  { op: 'dayStart', localDate: '1919-03-31', zone: canadaEastern },
  { op: 'dayStart', localDate: '0001-01-01', zone: utc },
  { op: 'dayStart', localDate: '0099-12-31', zone: shanghai },
  { op: 'dayStart', localDate: '9999-12-31', zone: utc },
  { op: 'dayStart', localDate: '2024-01-01', zone: { kind: 'iana', name: '+08:00' } },
  { op: 'dayStart', localDate: '2024-03-10', zone: ny },
  { op: 'dayStart', localDate: '2024-03-11', zone: ny },
  { op: 'dayStart', localDate: '2024-11-03', zone: ny },
  { op: 'dayStart', localDate: '2024-11-04', zone: ny },
  { op: 'dayStart', localDate: '2018-11-04', zone: saoPaulo },
  { op: 'dayStart', localDate: '2018-11-05', zone: saoPaulo },
  { op: 'dayStart', localDate: '2024-11-03', zone: havana },
  { op: 'dayStart', localDate: '2024-11-04', zone: havana },
  { op: 'dayStart', localDate: '2011-12-30', zone: apia },
  { op: 'dayStart', localDate: '2011-12-31', zone: apia },
  { op: 'addDays', localDate: '2024-02-28', days: 1 },
  { op: 'addDays', localDate: '2024-02-29', days: 1 },
  { op: 'addDays', localDate: '2023-02-28', days: 1 },
  { op: 'addDays', localDate: '2024-12-31', days: 1 },
  { op: 'addDays', localDate: '2025-01-01', days: -1 },
  { op: 'addDays', localDate: '1900-02-28', days: 1 },
  { op: 'addDays', localDate: '2000-02-28', days: 1 },
  { op: 'addDays', localDate: '0001-01-01', days: 1 },
  { op: 'addDays', localDate: '0099-12-31', days: 1 },
  { op: 'addDays', localDate: '9999-12-30', days: 1 },
  { op: 'addDays', localDate: '9999-12-31', days: 1 },
  { op: 'addDays', localDate: '2024-02-30', days: 1 },
]

// 测试边界输入时模拟运行时传入的未校验对象。
const asZone = (zone: unknown): EffectiveTimeZone => zone as EffectiveTimeZone

function runCase(entry: ProbeCase): unknown {
  try {
    switch (entry.op) {
      case 'parse':
        return { value: parseTimeZoneSetting(entry.input) }
      case 'initial':
        return { value: initialTimeZoneSetting(entry.input) }
      case 'offset':
        return { value: parseLegacyOffsetTimeZone(entry.input) }
      case 'at':
        return { value: zonedDateTimeAt(entry.instant, asZone(entry.zone)) }
      case 'date':
        return { value: localDateAt(entry.instant, asZone(entry.zone)) }
      case 'resolve':
        return {
          value: resolveLocalDateTime(
            entry.localDate,
            entry.localTime,
            asZone(entry.zone),
          ).getTime(),
        }
      case 'dayStart':
        return { value: localDayStart(entry.localDate, asZone(entry.zone)).getTime() }
      case 'addDays':
        return { value: addLocalDays(entry.localDate, entry.days) }
    }
  } catch (error) {
    return { error: error instanceof RangeError ? 'RangeError' : 'OtherError' }
  }
}

const workerSource = `import * as tz from './time-zone.ts'
const cases = ${JSON.stringify(cases)}
function run(entry) {
  try {
    switch (entry.op) {
      case 'parse': return { value: tz.parseTimeZoneSetting(entry.input) }
      case 'initial': return { value: tz.initialTimeZoneSetting(entry.input) }
      case 'offset': return { value: tz.parseLegacyOffsetTimeZone(entry.input) }
      case 'at': return { value: tz.zonedDateTimeAt(entry.instant, entry.zone) }
      case 'date': return { value: tz.localDateAt(entry.instant, entry.zone) }
      case 'resolve': return { value: tz.resolveLocalDateTime(entry.localDate, entry.localTime, entry.zone).getTime() }
      case 'dayStart': return { value: tz.localDayStart(entry.localDate, entry.zone).getTime() }
      case 'addDays': return { value: tz.addLocalDays(entry.localDate, entry.days) }
    }
  } catch (error) {
    return { error: error instanceof RangeError ? 'RangeError' : 'OtherError' }
  }
}
export default {
  async fetch() {
    return new Response(JSON.stringify(cases.map(run)), {
      headers: { 'content-type': 'application/json' },
    })
  },
}`

it('matches Node Intl and conversions inside local workerd/Miniflare', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'loom-time-zone-worker-'))
  let mf: Miniflare | undefined
  try {
    const contractSource = fileURLToPath(
      new URL('../../../../packages/contracts/src/time-zone.ts', import.meta.url),
    )
    copyFileSync(contractSource, join(directory, 'time-zone.ts'))
    writeFileSync(join(directory, 'probe.ts'), workerSource)
    const outDir = join(directory, 'bundle')
    await build({
      entry: { probe: join(directory, 'probe.ts') },
      format: ['esm'],
      platform: 'neutral',
      outDir,
      silent: true,
      clean: true,
      dts: false,
      config: false,
    })
    const script = readFileSync(join(outDir, 'probe.js'), 'utf8')
    mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script,
        compatibilityDate: '2025-04-01',
        cf: false,
      }),
    )
    const response = await mf.dispatchFetch('http://localhost/')
    expect(response.status).toBe(200)
    const workerResults = await response.json()

    const nyGapIndex = cases.findIndex(
      (entry) =>
        entry.op === 'resolve' && entry.localDate === '2024-03-10' && entry.localTime === '02:30',
    )
    const nyOverlapIndex = cases.findIndex(
      (entry) =>
        entry.op === 'resolve' && entry.localDate === '2024-11-03' && entry.localTime === '01:30',
    )
    expect(nyGapIndex).toBeGreaterThanOrEqual(0)
    expect(nyOverlapIndex).toBeGreaterThanOrEqual(0)
    const torontoDayStartIndex = cases.findIndex(
      (entry) =>
        entry.op === 'dayStart' &&
        entry.localDate === '1919-03-31' &&
        typeof entry.zone === 'object' &&
        entry.zone !== null &&
        'name' in entry.zone &&
        entry.zone.name === 'America/Toronto',
    )
    expect(torontoDayStartIndex).toBeGreaterThanOrEqual(0)
    const nodeResults = cases.map(runCase)
    expect(nodeResults[nyGapIndex]).toEqual({ value: Date.parse('2024-03-10T07:30:00.000Z') })
    expect(nodeResults[nyOverlapIndex]).toEqual({
      value: Date.parse('2024-11-03T05:30:00.000Z'),
    })
    expect(nodeResults[torontoDayStartIndex]).toEqual({
      value: Date.parse('1919-03-31T04:30:00.000Z'),
    })
    expect(workerResults).toEqual(nodeResults)
  } finally {
    await mf?.dispose()
    rmSync(directory, { recursive: true, force: true })
  }
}, 30000)
