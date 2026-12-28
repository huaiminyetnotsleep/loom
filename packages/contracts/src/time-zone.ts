/**
 * 全局系统时区共享契约：区分可写入设置的时区（仅经校验的 IANA 地区名或 UTC）
 * 与生效时区（另含升级前保存的固定分钟偏移），并提供基于运行时 Intl 的纯函数。
 * 不依赖 Node 专用模块，可在独立前端、Node 22/24 与 Cloudflare Workers 中共用。
 */

/** 可写入系统设置的时区：只可能是经校验并规范化的 IANA 地区名或 UTC。 */
export interface TimeZoneSetting {
  readonly kind: 'iana'
  /** 规范化后的 IANA 标识符；UTC 及其别名统一为 `UTC`。 */
  readonly name: string
}

/** 升级前保存的固定分钟偏移（本地相对 UTC，东为正）；只供兼容读取，不能反推地区。 */
export interface FixedOffsetTimeZone {
  readonly kind: 'fixed-offset'
  /** 整数分钟，范围 [-840, 840]；零规范为 +0。 */
  readonly offsetMinutes: number
}

/** 生效时区：新的 IANA/UTC 写入值，或兼容读取的旧固定偏移。 */
export type EffectiveTimeZone = TimeZoneSetting | FixedOffsetTimeZone

/** 某个真实时刻在生效时区下的当地日历日、墙钟字段与该时刻的实际偏移。 */
export interface ZonedDateTimeParts {
  /** 当地纯日期 `YYYY-MM-DD`，不使用宿主时区。 */
  readonly localDate: string
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
  /** 当地相对 UTC 的分钟偏移，东为正；零为正零；历史不足一分钟的偏移四舍五入到分钟。 */
  readonly offsetMinutes: number
}

/** 旧固定偏移的允许范围（与操作日志、通知设置的 tzOffset 口径一致）。 */
export const TIME_ZONE_MIN_OFFSET_MINUTES = -840
export const TIME_ZONE_MAX_OFFSET_MINUTES = 840

/** 统一的 UTC 写入值与生效值。 */
export const UTC_TIME_ZONE: TimeZoneSetting = Object.freeze({ kind: 'iana', name: 'UTC' })

const MAX_TIME_ZONE_NAME_LENGTH = 64
const TIME_ZONE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/
const OFFSET_LIKE_TIME_ZONE_PATTERN = /^(?:etc\/)?(?:utc|gmt)[+-]/i
const OLD_NAMESPACE_TIME_ZONE_PATTERN = /^(?:systemv|posix|right)\//i
const NON_REGION_CANONICAL_TIME_ZONE_PATTERN = /^(?:etc|systemv|posix|right)\//i
const UTC_CANONICAL_NAMES = new Set(['UTC', 'Etc/UTC', 'Etc/GMT', 'GMT'])

const LOCAL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/
/** 时区换算支持的当地年份范围；域名等纯日期契约另允许公历年份 0000（见 isValidCalendarDate）。 */
const MIN_TIME_ZONE_DATE_YEAR = 1
const MAX_CALENDAR_DATE_YEAR = 9999

const DAY_MS = 24 * 60 * 60 * 1000
/** 相对目标本地时刻取偏移的探针范围；足以覆盖全世界现行 ±14 小时内的偏移与单次跳时。 */
const OFFSET_PROBE_DELTAS_MS = [-DAY_MS, 0, DAY_MS] as const
const MAX_LOCAL_DAY_SHIFT = 4_000_000

const TIME_ZONE_FORMATTER_OPTIONS: Intl.DateTimeFormatOptions = {
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  era: 'short',
}

const FORMATTER_CACHE_LIMIT = 32
const TIME_ZONE_NAME_CACHE_LIMIT = 64
const formatterCache = new Map<string, Intl.DateTimeFormat>()
const timeZoneNameCache = new Map<string, string | null>()

const createFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', { ...TIME_ZONE_FORMATTER_OPTIONS, timeZone })

/** 有界 LRU 取用；未命中返回 undefined（缓存只保存非 undefined 的结果）。 */
function recall<K, V>(cache: Map<K, V>, key: K): V | undefined {
  const value = cache.get(key)
  if (value === undefined) return undefined
  cache.delete(key)
  cache.set(key, value)
  return value
}

/** 有界 LRU 写入，超出上限时淘汰最久未使用项，不无限增长。 */
function remember<K, V>(cache: Map<K, V>, key: K, value: V, limit: number): V {
  cache.delete(key)
  cache.set(key, value)
  if (cache.size > limit) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  return value
}

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = recall(formatterCache, timeZone)
  if (cached !== undefined) return cached
  return remember(formatterCache, timeZone, createFormatter(timeZone), FORMATTER_CACHE_LIMIT)
}

/**
 * 名称校验与规范化的唯一入口：接受 IANA 地区名（含别名，大小写不敏感、去首尾空格）与 UTC 别名，
 * 返回运行时 Intl 给出的规范名，UTC 一律为 `'UTC'`。拒绝原始偏移（`+08:00`、`UTC+8`、
 * `Etc/GMT+8` 等固定偏移形式）、旧命名空间（`SystemV/EST5`、大小写变体、`posix/`、`right/`）、
 * 无地区前缀的缩写（如 `EST`）与非法名称；不合法返回 null。校验结果使用有界缓存，
 * 重复解析同一名称不会重复创建 Intl 实例。
 */
const resolveIanaName = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const name = value.trim()
  if (
    name.length === 0 ||
    name.length > MAX_TIME_ZONE_NAME_LENGTH ||
    !TIME_ZONE_NAME_PATTERN.test(name) ||
    OFFSET_LIKE_TIME_ZONE_PATTERN.test(name) ||
    OLD_NAMESPACE_TIME_ZONE_PATTERN.test(name)
  ) {
    return null
  }
  const cached = recall(timeZoneNameCache, name)
  if (cached !== undefined) return cached
  let canonical: string | null
  try {
    const resolved = getFormatter(name).resolvedOptions().timeZone
    if (UTC_CANONICAL_NAMES.has(resolved)) {
      canonical = 'UTC'
    } else if (
      !name.includes('/') ||
      !resolved.includes('/') ||
      NON_REGION_CANONICAL_TIME_ZONE_PATTERN.test(resolved) ||
      resolved.startsWith('+') ||
      resolved.startsWith('-')
    ) {
      canonical = null
    } else {
      canonical = resolved
    }
  } catch {
    canonical = null
  }
  return remember(timeZoneNameCache, name, canonical, TIME_ZONE_NAME_CACHE_LIMIT)
}

/** 校验并规范化可写入设置的时区名；不合法返回 null。 */
export function parseTimeZoneSetting(value: unknown): TimeZoneSetting | null {
  const name = resolveIanaName(value)
  if (name === null) return null
  return name === 'UTC' ? UTC_TIME_ZONE : { kind: 'iana', name }
}

/**
 * 兼容读取升级前保存的固定分钟偏移：只接受 -840..840 的整数，零规范为正零；
 * 不合法返回 null，绝不把偏移映射成任何地区。
 */
export function parseLegacyOffsetTimeZone(value: unknown): FixedOffsetTimeZone | null {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < TIME_ZONE_MIN_OFFSET_MINUTES ||
    value > TIME_ZONE_MAX_OFFSET_MINUTES
  ) {
    return null
  }
  return { kind: 'fixed-offset', offsetMinutes: value === 0 ? 0 : value }
}

/** 全新安装初始化时使用：浏览器时区合法则采用，缺失或非法则回退 UTC。 */
export function initialTimeZoneSetting(browserTimeZone?: unknown): TimeZoneSetting {
  return parseTimeZoneSetting(browserTimeZone) ?? UTC_TIME_ZONE
}

const pad2 = (value: number) => String(value).padStart(2, '0')
const pad4 = (value: number) => String(value).padStart(4, '0')
const formatLocalDate = (year: number, month: number, day: number) =>
  `${pad4(year)}-${pad2(month)}-${pad2(day)}`
const normalizeZero = (value: number) => (value === 0 ? 0 : value)

const isLeapYear = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
const daysInMonth = (year: number, month: number) =>
  month === 2 ? (isLeapYear(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31

interface LocalDateFields {
  year: number
  month: number
  day: number
}

/** 用同一套公历闰年/月天数规则解析 YYYY-MM-DD；年份下限由调用方声明。 */
const parseCalendarDateFields = (value: unknown, minYear: number): LocalDateFields | null => {
  if (typeof value !== 'string') return null
  const match = LOCAL_DATE_PATTERN.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const maxYear = MAX_CALENDAR_DATE_YEAR
  if (
    year < minYear ||
    year > maxYear ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month)
  ) {
    return null
  }
  return { year, month, day }
}

/**
 * 判断字符串是否为契约可存的真实 `YYYY-MM-DD` 纯日期（公历年份 0000–9999）。
 * 与域名表单/数据库接受的日期范围一致；时区换算与 addLocalDays 仍只接受 1–9999。
 */
export function isValidCalendarDate(value: unknown): value is string {
  return parseCalendarDateFields(value, 0) !== null
}

/**
 * 纯日期 `YYYY-MM-DD` 的整数日历日序号（1970-01-01 为 0），只用公历字段与整数运算，
 * 不经过时区、夏令时或实际小时换算；支持年份 0000–9999，非法日期返回 null。
 */
export function calendarDayNumber(value: string): number | null {
  const fields = parseCalendarDateFields(value, 0)
  if (fields === null) return null
  const { year, month, day } = fields
  const y = month <= 2 ? year - 1 : year
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const monthIndex = month + (month > 2 ? -3 : 9)
  const doy = Math.floor((153 * monthIndex + 2) / 5) + day - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

const parseLocalDate = (value: unknown): LocalDateFields => {
  const fields = parseCalendarDateFields(value, MIN_TIME_ZONE_DATE_YEAR)
  if (fields === null) throw new RangeError('Invalid local date')
  return fields
}

const parseLocalTime = (value: unknown): { hour: number; minute: number } => {
  if (typeof value !== 'string') throw new RangeError('Invalid local time')
  const match = LOCAL_TIME_PATTERN.exec(value)
  if (!match) throw new RangeError('Invalid local time')
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

/** 用 UTC 字段构造毫秒值；不经过 Date.UTC 的 0–99 年映射，也不使用宿主时区。 */
function utcMsFromFields(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, 0)
  return date.getTime()
}

const floorSecondMs = (ms: number) => Math.floor(ms / 1000) * 1000

const instantMsFrom = (instant: Date | number): number => {
  let ms: number
  if (instant instanceof Date) ms = instant.getTime()
  else if (typeof instant === 'number') ms = instant
  else throw new RangeError('Invalid instant')
  if (!Number.isFinite(ms)) throw new RangeError('Invalid instant')
  return Math.trunc(ms)
}

interface FormatterParts extends LocalDateFields {
  hour: number
  minute: number
  second: number
}

const readFormatterParts = (formatter: Intl.DateTimeFormat, instantMs: number): FormatterParts => {
  let year = 0
  let month = 0
  let day = 0
  let hour = 0
  let minute = 0
  let second = 0
  let era: string | null = null
  for (const part of formatter.formatToParts(new Date(instantMs))) {
    switch (part.type) {
      case 'year':
        year = Number(part.value)
        break
      case 'month':
        month = Number(part.value)
        break
      case 'day':
        day = Number(part.value)
        break
      case 'hour':
        hour = Number(part.value)
        break
      case 'minute':
        minute = Number(part.value)
        break
      case 'second':
        second = Number(part.value)
        break
      case 'era':
        era = part.value
        break
    }
  }
  if (era !== null && /^b/i.test(era)) year = 1 - year
  if (hour === 24) hour = 0
  return { year, month, day, hour, minute, second }
}

const wallMsFromParts = (parts: FormatterParts): number =>
  utcMsFromFields(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second)

const offsetMsAt = (formatter: Intl.DateTimeFormat, instantMs: number): number =>
  wallMsFromParts(readFormatterParts(formatter, instantMs)) - floorSecondMs(instantMs)

type ValidatedTimeZone =
  | { readonly kind: 'iana'; readonly name: string }
  | { readonly kind: 'fixed-offset'; readonly offsetMinutes: number }

/** 所有转换函数共用的生效时区边界校验：格式化的名字直接构造的非法对象也会被拒绝。 */
const validateEffectiveTimeZone = (timeZone: EffectiveTimeZone): ValidatedTimeZone => {
  if (timeZone === null || typeof timeZone !== 'object') {
    throw new RangeError('Invalid time zone')
  }
  if (timeZone.kind === 'fixed-offset') {
    const parsed = parseLegacyOffsetTimeZone(timeZone.offsetMinutes)
    if (parsed === null) throw new RangeError('Invalid fixed offset time zone')
    return parsed
  }
  if (timeZone.kind === 'iana') {
    const name = resolveIanaName(timeZone.name)
    if (name === null) throw new RangeError('Invalid time zone')
    return { kind: 'iana', name }
  }
  throw new RangeError('Invalid time zone')
}

/**
 * 取某一真实时刻在生效时区下的当地日历日、墙钟字段与实际偏移（夏令时按该时刻计算）。
 * 非法时刻或超出支持年份（当地年份 1–9999）抛 `RangeError`；固定偏移不经过 Intl。
 */
export function zonedDateTimeAt(
  instant: Date | number,
  timeZone: EffectiveTimeZone,
): ZonedDateTimeParts {
  const ms = instantMsFrom(instant)
  const zone = validateEffectiveTimeZone(timeZone)
  if (zone.kind === 'fixed-offset') {
    const offsetMinutes = zone.offsetMinutes
    const wall = new Date(ms + offsetMinutes * 60_000)
    if (Number.isNaN(wall.getTime())) throw new RangeError('Invalid instant')
    const year = wall.getUTCFullYear()
    if (year < 1 || year > 9999) throw new RangeError('Instant out of supported range')
    const month = wall.getUTCMonth() + 1
    const day = wall.getUTCDate()
    return {
      localDate: formatLocalDate(year, month, day),
      year,
      month,
      day,
      hour: wall.getUTCHours(),
      minute: wall.getUTCMinutes(),
      second: wall.getUTCSeconds(),
      offsetMinutes,
    }
  }
  const formatter = getFormatter(zone.name)
  const parts = readFormatterParts(formatter, ms)
  if (parts.year < 1 || parts.year > 9999) throw new RangeError('Instant out of supported range')
  const offsetMs = wallMsFromParts(parts) - floorSecondMs(ms)
  return {
    localDate: formatLocalDate(parts.year, parts.month, parts.day),
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
    offsetMinutes: normalizeZero(Math.round(offsetMs / 60_000)),
  }
}

/** 取某一真实时刻在生效时区下的当地纯日期 `YYYY-MM-DD`。 */
export function localDateAt(instant: Date | number, timeZone: EffectiveTimeZone): string {
  return zonedDateTimeAt(instant, timeZone).localDate
}

interface IanaReading {
  candidateMs: number
  wallMs: number
}

/** 在目标本地时刻附近取样偏移并生成候选真实时刻；不逐分钟枚举。 */
const buildIanaReadings = (formatter: Intl.DateTimeFormat, targetMs: number): IanaReading[] => {
  const offsets = new Set<number>()
  for (const delta of OFFSET_PROBE_DELTAS_MS) {
    offsets.add(offsetMsAt(formatter, targetMs + delta))
  }
  const readings: IanaReading[] = []
  for (const offsetMs of offsets) {
    const candidateMs = targetMs - offsetMs
    const wallMs = wallMsFromParts(readFormatterParts(formatter, candidateMs))
    readings.push({ candidateMs, wallMs })
  }
  return readings
}

const earliestForwardReading = (readings: IanaReading[], targetMs: number): IanaReading | null => {
  let best: IanaReading | null = null
  for (const reading of readings) {
    if (reading.wallMs <= targetMs) continue
    if (best === null || reading.wallMs < best.wallMs) best = reading
  }
  return best
}

const earliestMatch = (matches: IanaReading[]): Date =>
  new Date(Math.min(...matches.map((reading) => reading.candidateMs)))

/**
 * 在已知 low 墙钟早于目标、high 墙钟不早于目标的区间内，用二分找第一个达到目标的真实时刻。
 * 只用于跨越午夜且当地 00:00 不存在的跳时缺口；tzdb 跳时点精确到秒，调用次数为缺口秒数的对数。
 */
const findFirstAtOrAfterLocalWall = (
  formatter: Intl.DateTimeFormat,
  lowMs: number,
  highMs: number,
  targetMs: number,
): number => {
  let lowSecond = Math.floor(lowMs / 1000)
  let highSecond = Math.ceil(highMs / 1000)
  while (lowSecond + 1 < highSecond) {
    const middleSecond = lowSecond + Math.floor((highSecond - lowSecond) / 2)
    const wallMs = wallMsFromParts(readFormatterParts(formatter, middleSecond * 1000))
    if (wallMs >= targetMs) highSecond = middleSecond
    else lowSecond = middleSecond
  }
  return highSecond * 1000
}

/**
 * 把当地纯日期与 `HH:mm` 解析为真实时刻：
 * - 回拨重叠取第一次出现的时刻；
 * - 跳时缺口按缺口长度顺延（纽约 02:30 → 03:30，Lord Howe 30 分钟；午夜缺口 00:00 → 01:00）；
 * - 整日缺失（如 Apia 2011-12-30）同样顺延 24 小时到次日同一墙钟时间；
 * - 只在目标附近取偏移探针并校验候选，不逐分钟枚举、无循环。
 * 非法日期、时间或无法解析的时区抛 `RangeError`；支持年份 1–9999。
 */
export function resolveLocalDateTime(
  localDate: string,
  localTime: string,
  timeZone: EffectiveTimeZone,
): Date {
  const date = parseLocalDate(localDate)
  const time = parseLocalTime(localTime)
  const targetMs = utcMsFromFields(date.year, date.month, date.day, time.hour, time.minute)
  const zone = validateEffectiveTimeZone(timeZone)
  if (zone.kind === 'fixed-offset') {
    return new Date(targetMs - zone.offsetMinutes * 60_000)
  }
  const formatter = getFormatter(zone.name)
  const readings = buildIanaReadings(formatter, targetMs)
  const matches = readings.filter((reading) => reading.wallMs === targetMs)
  if (matches.length > 0) return earliestMatch(matches)
  const forward = earliestForwardReading(readings, targetMs)
  if (forward !== null) return new Date(forward.candidateMs)
  throw new RangeError('Unable to resolve local date time')
}

/**
 * 当地纯日期与生效时区的自然日起点：
 * - 当地 00:00 存在（含回拨重叠取第一次）时就是 00:00 对应的时刻；
 * - 当地 00:00 落在跳时缺口内时，取该日期第一个真实时刻，即跳时点本身
 *   （例如多伦多 1919-03-31 跨越午夜的 23:30 → 00:30 缺口，日界为当地 00:30，比普通缺口顺延的 01:00 早）；
 * - 整日缺失时跳时点就是下一日起点（如 Apia 2011-12-30）。
 * 普通日与普通缺口复用同一组探针；只有当地 00:00 缺失时才额外二分定位跳时点。
 */
export function localDayStart(localDate: string, timeZone: EffectiveTimeZone): Date {
  const date = parseLocalDate(localDate)
  const targetMs = utcMsFromFields(date.year, date.month, date.day)
  const zone = validateEffectiveTimeZone(timeZone)
  if (zone.kind === 'fixed-offset') return new Date(targetMs - zone.offsetMinutes * 60_000)
  const formatter = getFormatter(zone.name)
  const readings = buildIanaReadings(formatter, targetMs)
  const matches = readings.filter((reading) => reading.wallMs === targetMs)
  if (matches.length > 0) return earliestMatch(matches)

  const forward = earliestForwardReading(readings, targetMs)
  let below: IanaReading | null = null
  for (const reading of readings) {
    if (reading.wallMs >= targetMs) continue
    if (below === null || reading.wallMs > below.wallMs) below = reading
  }
  if (below !== null && forward !== null && below.candidateMs < forward.candidateMs) {
    return new Date(
      findFirstAtOrAfterLocalWall(formatter, below.candidateMs, forward.candidateMs, targetMs),
    )
  }
  if (forward !== null) return new Date(forward.candidateMs)
  throw new RangeError('Unable to resolve local date time')
}

function shiftCalendarDays(
  localDate: string,
  days: number,
  minYear: number,
  maxYear: number,
): string {
  const fields = parseCalendarDateFields(localDate, minYear)
  if (fields === null) throw new RangeError('Invalid local date')
  if (!Number.isSafeInteger(days) || Math.abs(days) > MAX_LOCAL_DAY_SHIFT) {
    throw new RangeError('Invalid local day shift')
  }
  const shiftedMs = utcMsFromFields(fields.year, fields.month, fields.day) + days * DAY_MS
  const shifted = new Date(shiftedMs)
  if (Number.isNaN(shifted.getTime())) throw new RangeError('Local date out of supported range')
  const shiftedYear = shifted.getUTCFullYear()
  if (shiftedYear < minYear || shiftedYear > maxYear) {
    throw new RangeError('Local date out of supported range')
  }
  return formatLocalDate(shiftedYear, shifted.getUTCMonth() + 1, shifted.getUTCDate())
}

/**
 * 对当地纯日期做整数日历日加减，不经过任何时区换算，结果仍是纯日期字符串；
 * 非法日期、非整数天数或结果超出年份 1–9999 时抛 `RangeError`。
 */
export function addLocalDays(localDate: string, days: number): string {
  return shiftCalendarDays(localDate, days, MIN_TIME_ZONE_DATE_YEAR, MAX_CALENDAR_DATE_YEAR)
}

/**
 * 与 `addLocalDays` 同一套日历算法，但支持契约可存的公历年份 0000–9999；
 * 仅供纯日期业务（如域名到期日）保持与既有日期范围一致，不用于时区换算。
 */
export function addCalendarDays(localDate: string, days: number): string {
  return shiftCalendarDays(localDate, days, 0, MAX_CALENDAR_DATE_YEAR)
}
