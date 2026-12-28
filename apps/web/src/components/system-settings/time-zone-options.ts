import {
  parseTimeZoneSetting,
  zonedDateTimeAt,
  type EffectiveTimeZone,
  type TimeZoneSetting,
} from '@loom/contracts/time-zone'
import {
  filterSelectOptions,
  type FilterableSelectOption,
} from '@/components/shared/FilterableSelect'

/**
 * 时区目录、当前偏移与可搜索选项的纯计算：
 * - 目录只做字符串整理与少量校验，不批量创建 Intl 实例；
 * - 当前偏移按实际时刻计算并做有界缓存，只在打开选择器或展示预览时按需计算；
 * - 固定偏移不映射为任何地区，无法识别的已保存名称也不替换成其他时区。
 */

export interface CommonTimeZoneDefinition {
  readonly name: string
  readonly label: string
  readonly aliases?: readonly string[]
  readonly searchTerms?: readonly string[]
}

/** 常用地区：排在搜索列表前面，并提供中文城市名、英文名与常见别名用于搜索。 */
export const COMMON_TIME_ZONES: readonly CommonTimeZoneDefinition[] = [
  {
    name: 'Asia/Shanghai',
    label: '上海',
    searchTerms: ['中国', '北京时间', '北京', 'china', 'beijing', 'shanghai'],
  },
  { name: 'Asia/Hong_Kong', label: '香港', searchTerms: ['中国香港', 'hong kong'] },
  { name: 'Asia/Macau', label: '澳门', searchTerms: ['中国澳门', 'macao', 'macau'] },
  { name: 'Asia/Taipei', label: '台北', searchTerms: ['台湾', 'taiwan', 'taipei'] },
  { name: 'Asia/Tokyo', label: '东京', searchTerms: ['日本', 'japan', 'tokyo'] },
  { name: 'Asia/Seoul', label: '首尔', searchTerms: ['韩国', 'korea', 'seoul'] },
  { name: 'Asia/Singapore', label: '新加坡', searchTerms: ['singapore'] },
  {
    name: 'Asia/Kuala_Lumpur',
    label: '吉隆坡',
    searchTerms: ['马来西亚', 'malaysia', 'kuala lumpur'],
  },
  { name: 'Asia/Bangkok', label: '曼谷', searchTerms: ['泰国', 'thailand', 'bangkok'] },
  {
    name: 'Asia/Ho_Chi_Minh',
    label: '胡志明市',
    aliases: ['Asia/Saigon'],
    searchTerms: ['越南', '西贡', 'vietnam', 'saigon', 'ho chi minh'],
  },
  { name: 'Asia/Manila', label: '马尼拉', searchTerms: ['菲律宾', 'philippines', 'manila'] },
  { name: 'Asia/Jakarta', label: '雅加达', searchTerms: ['印度尼西亚', 'indonesia', 'jakarta'] },
  { name: 'Asia/Dubai', label: '迪拜', searchTerms: ['阿联酋', 'uae', 'dubai'] },
  {
    name: 'Asia/Kolkata',
    label: '加尔各答',
    aliases: ['Asia/Calcutta'],
    searchTerms: ['印度', 'india', 'mumbai', 'delhi', 'kolkata', 'calcutta'],
  },
  { name: 'Asia/Colombo', label: '科伦坡', searchTerms: ['斯里兰卡', 'sri lanka', 'colombo'] },
  {
    name: 'Asia/Kathmandu',
    label: '加德满都',
    aliases: ['Asia/Katmandu'],
    searchTerms: ['尼泊尔', 'nepal', 'kathmandu'],
  },
  { name: 'Asia/Dhaka', label: '达卡', searchTerms: ['孟加拉国', 'bangladesh', 'dhaka'] },
  { name: 'Asia/Karachi', label: '卡拉奇', searchTerms: ['巴基斯坦', 'pakistan', 'karachi'] },
  { name: 'Asia/Kabul', label: '喀布尔', searchTerms: ['阿富汗', 'afghanistan', 'kabul'] },
  {
    name: 'Asia/Yangon',
    label: '仰光',
    aliases: ['Asia/Rangoon'],
    searchTerms: ['缅甸', 'myanmar', 'yangon', 'rangoon'],
  },
  { name: 'Asia/Tehran', label: '德黑兰', searchTerms: ['伊朗', 'iran', 'tehran'] },
  { name: 'Asia/Jerusalem', label: '耶路撒冷', searchTerms: ['以色列', 'israel', 'jerusalem'] },
  { name: 'Asia/Riyadh', label: '利雅得', searchTerms: ['沙特', 'saudi', 'riyadh'] },
  {
    name: 'Europe/Istanbul',
    label: '伊斯坦布尔',
    aliases: ['Asia/Istanbul'],
    searchTerms: ['土耳其', 'turkey', 'istanbul'],
  },
  { name: 'Europe/Moscow', label: '莫斯科', searchTerms: ['俄罗斯', 'russia', 'moscow'] },
  { name: 'Europe/London', label: '伦敦', searchTerms: ['英国', 'uk', 'britain', 'london'] },
  { name: 'Europe/Dublin', label: '都柏林', searchTerms: ['爱尔兰', 'ireland', 'dublin'] },
  { name: 'Europe/Lisbon', label: '里斯本', searchTerms: ['葡萄牙', 'portugal', 'lisbon'] },
  { name: 'Europe/Paris', label: '巴黎', searchTerms: ['法国', 'france', 'paris'] },
  { name: 'Europe/Berlin', label: '柏林', searchTerms: ['德国', 'germany', 'berlin'] },
  { name: 'Europe/Madrid', label: '马德里', searchTerms: ['西班牙', 'spain', 'madrid'] },
  { name: 'Europe/Rome', label: '罗马', searchTerms: ['意大利', 'italy', 'rome'] },
  { name: 'Europe/Amsterdam', label: '阿姆斯特丹', searchTerms: ['荷兰', 'netherlands'] },
  { name: 'Europe/Brussels', label: '布鲁塞尔', searchTerms: ['比利时', 'belgium'] },
  { name: 'Europe/Zurich', label: '苏黎世', searchTerms: ['瑞士', 'switzerland', 'zurich'] },
  { name: 'Europe/Vienna', label: '维也纳', searchTerms: ['奥地利', 'austria', 'vienna'] },
  { name: 'Europe/Prague', label: '布拉格', searchTerms: ['捷克', 'czech', 'prague'] },
  { name: 'Europe/Warsaw', label: '华沙', searchTerms: ['波兰', 'poland', 'warsaw'] },
  { name: 'Europe/Stockholm', label: '斯德哥尔摩', searchTerms: ['瑞典', 'sweden'] },
  { name: 'Europe/Oslo', label: '奥斯陆', searchTerms: ['挪威', 'norway', 'oslo'] },
  { name: 'Europe/Helsinki', label: '赫尔辛基', searchTerms: ['芬兰', 'finland'] },
  { name: 'Europe/Athens', label: '雅典', searchTerms: ['希腊', 'greece', 'athens'] },
  { name: 'Europe/Bucharest', label: '布加勒斯特', searchTerms: ['罗马尼亚', 'romania'] },
  {
    name: 'Europe/Kyiv',
    label: '基辅',
    aliases: ['Europe/Kiev'],
    searchTerms: ['乌克兰', 'ukraine', 'kyiv', 'kiev'],
  },
  { name: 'Africa/Cairo', label: '开罗', searchTerms: ['埃及', 'egypt', 'cairo'] },
  { name: 'Africa/Lagos', label: '拉各斯', searchTerms: ['尼日利亚', 'nigeria', 'lagos'] },
  { name: 'Africa/Nairobi', label: '内罗毕', searchTerms: ['肯尼亚', 'kenya', 'nairobi'] },
  {
    name: 'Africa/Johannesburg',
    label: '约翰内斯堡',
    searchTerms: ['南非', 'south africa', 'johannesburg'],
  },
  { name: 'Africa/Casablanca', label: '卡萨布兰卡', searchTerms: ['摩洛哥', 'morocco'] },
  {
    name: 'America/St_Johns',
    label: '圣约翰斯',
    aliases: ['Canada/Newfoundland'],
    searchTerms: ['纽芬兰', 'newfoundland', 'st johns'],
  },
  {
    name: 'America/New_York',
    label: '纽约',
    searchTerms: ['美国东部', '美东', '华盛顿', '波士顿', 'new york', 'washington', 'boston'],
  },
  { name: 'America/Toronto', label: '多伦多', searchTerms: ['加拿大', 'canada', 'toronto'] },
  {
    name: 'America/Chicago',
    label: '芝加哥',
    searchTerms: ['美国中部', '达拉斯', '休斯顿', 'chicago', 'dallas', 'houston'],
  },
  { name: 'America/Mexico_City', label: '墨西哥城', searchTerms: ['墨西哥', 'mexico'] },
  { name: 'America/Denver', label: '丹佛', searchTerms: ['美国山地', 'denver'] },
  { name: 'America/Phoenix', label: '凤凰城', searchTerms: ['亚利桑那', 'arizona', 'phoenix'] },
  {
    name: 'America/Los_Angeles',
    label: '洛杉矶',
    searchTerms: [
      '美国西部',
      '美西',
      '旧金山',
      '西雅图',
      'los angeles',
      'san francisco',
      'seattle',
    ],
  },
  { name: 'America/Vancouver', label: '温哥华', searchTerms: ['加拿大', 'canada', 'vancouver'] },
  { name: 'America/Anchorage', label: '安克雷奇', searchTerms: ['阿拉斯加', 'alaska'] },
  { name: 'Pacific/Honolulu', label: '檀香山', searchTerms: ['夏威夷', 'hawaii', 'honolulu'] },
  { name: 'America/Bogota', label: '波哥大', searchTerms: ['哥伦比亚', 'colombia', 'bogota'] },
  { name: 'America/Lima', label: '利马', searchTerms: ['秘鲁', 'peru', 'lima'] },
  { name: 'America/Santiago', label: '圣地亚哥', searchTerms: ['智利', 'chile', 'santiago'] },
  { name: 'America/Sao_Paulo', label: '圣保罗', searchTerms: ['巴西', 'brazil', 'sao paulo'] },
  {
    name: 'America/Argentina/Buenos_Aires',
    label: '布宜诺斯艾利斯',
    aliases: ['America/Buenos_Aires'],
    searchTerms: ['阿根廷', 'argentina', 'buenos aires'],
  },
  { name: 'Australia/Perth', label: '珀斯', searchTerms: ['西澳', 'perth'] },
  { name: 'Australia/Adelaide', label: '阿德莱德', searchTerms: ['南澳', 'adelaide'] },
  { name: 'Australia/Darwin', label: '达尔文', searchTerms: ['北领地', 'darwin'] },
  { name: 'Australia/Brisbane', label: '布里斯班', searchTerms: ['昆士兰', 'brisbane'] },
  {
    name: 'Australia/Sydney',
    label: '悉尼',
    searchTerms: ['澳大利亚', '澳洲', 'australia', 'sydney'],
  },
  { name: 'Australia/Melbourne', label: '墨尔本', searchTerms: ['melbourne'] },
  { name: 'Australia/Hobart', label: '霍巴特', searchTerms: ['塔斯马尼亚', 'hobart'] },
  {
    name: 'Pacific/Auckland',
    label: '奥克兰',
    searchTerms: ['新西兰', 'new zealand', 'auckland'],
  },
  { name: 'Pacific/Fiji', label: '斐济', searchTerms: ['fiji', 'suva'] },
  {
    name: 'Pacific/Chatham',
    label: '查塔姆',
    searchTerms: ['查塔姆群岛', 'chatham', 'new zealand'],
  },
  {
    name: 'Pacific/Marquesas',
    label: '马克萨斯',
    searchTerms: ['马克萨斯群岛', 'marquesas'],
  },
]

/** UTC 的固定定义：别名合并到同一个选项，避免出现多个 UTC 选项。 */
const UTC_DEFINITION: CommonTimeZoneDefinition = {
  name: 'UTC',
  label: 'UTC',
  aliases: ['Etc/UTC', 'Etc/GMT', 'GMT'],
  searchTerms: ['协调世界时', '世界时', '格林尼治', 'utc', 'gmt'],
}

const ALL_CURATED_DEFINITIONS: readonly CommonTimeZoneDefinition[] = [
  UTC_DEFINITION,
  ...COMMON_TIME_ZONES,
]

const CACHE_BUCKET_MS = 15 * 60 * 1000
const DESCRIPTION_CACHE_LIMIT = 2048

const offsetCache = new Map<string, number | null>()
const longNameCache = new Map<string, string>()

function readCache<K, V>(cache: Map<K, V>, key: K): V | undefined {
  const value = cache.get(key)
  if (value === undefined) return undefined
  cache.delete(key)
  cache.set(key, value)
  return value
}

function writeCache<K, V>(cache: Map<K, V>, key: K, value: V): V {
  cache.delete(key)
  cache.set(key, value)
  if (cache.size > DESCRIPTION_CACHE_LIMIT) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  return value
}

const cacheBucket = (nowMs: number) => Math.floor(nowMs / CACHE_BUCKET_MS)

/** UTC 偏移文案：UTC+8、UTC-5、UTC+5:30、UTC+0（输入为东为正的分钟数）。 */
export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+'
  const absolute = Math.abs(offsetMinutes)
  const hours = Math.floor(absolute / 60)
  const minutes = absolute % 60
  return minutes === 0
    ? `UTC${sign}${hours}`
    : `UTC${sign}${hours}:${String(minutes).padStart(2, '0')}`
}

/** 偏移搜索词：覆盖 UTC+8、UTC+08:00、GMT+8、+8、+08:00 等输入，含半小时与 45 分钟。 */
function offsetSearchVariants(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? '-' : '+'
  const absolute = Math.abs(offsetMinutes)
  const hours = Math.floor(absolute / 60)
  const minutes = absolute % 60
  const hh = String(hours).padStart(2, '0')
  const mm = String(minutes).padStart(2, '0')
  if (minutes === 0) {
    return [
      `UTC${sign}${hours}`,
      `UTC${sign}${hh}`,
      `UTC${sign}${hh}:00`,
      `GMT${sign}${hours}`,
      `GMT${sign}${hh}`,
      `GMT${sign}${hh}:00`,
      `${sign}${hours}`,
      `${sign}${hh}`,
      `${sign}${hh}:00`,
    ].join(' ')
  }
  return [
    `UTC${sign}${hours}:${mm}`,
    `UTC${sign}${hh}:${mm}`,
    `GMT${sign}${hours}:${mm}`,
    `GMT${sign}${hh}:${mm}`,
    `${sign}${hours}:${mm}`,
    `${sign}${hh}:${mm}`,
  ].join(' ')
}

/** 从 IANA 标识符派生可读名称（非中文常用地区使用）。 */
export function readableTimeZoneName(name: string): string {
  if (name === 'UTC') return 'UTC'
  const segments = name.split('/')
  const last = segments[segments.length - 1] ?? name
  return last.replace(/_/g, ' ')
}

const CURATED_LABEL_BY_NAME = new Map<string, string>()
for (const definition of ALL_CURATED_DEFINITIONS) {
  CURATED_LABEL_BY_NAME.set(definition.name.toLowerCase(), definition.label)
  for (const alias of definition.aliases ?? []) {
    CURATED_LABEL_BY_NAME.set(alias.toLowerCase(), definition.label)
  }
}

/** 已收录常用地区的中文名称；未知标识符返回 null。 */
export function curatedTimeZoneLabel(name: string): string | null {
  return CURATED_LABEL_BY_NAME.get(name.toLowerCase()) ?? null
}

export interface TimeZoneCatalogEntry {
  readonly name: string
  readonly label: string
  readonly curated: boolean
  readonly isUtc: boolean
  readonly isBrowser: boolean
  /** 用于搜索的小写文本：标识符、别名、中文城市、地区名等。 */
  readonly searchText: string
}

interface MutableCatalogEntry {
  name: string
  label: string
  curated: boolean
  isUtc: boolean
  isBrowser: boolean
  order: number
  aliases: Set<string>
  searchTerms: Set<string>
  searchText: string
}

const searchNormalize = (value: string) =>
  value.toLowerCase().replace(/[/_]/g, ' ').replace(/\s+/g, ' ').trim()

function refreshSearchText(entry: MutableCatalogEntry) {
  const parts = new Set<string>([entry.name, entry.label])
  for (const alias of entry.aliases) parts.add(alias)
  for (const term of entry.searchTerms) parts.add(term)
  const normalized = new Set<string>()
  for (const part of parts) {
    normalized.add(part.toLowerCase())
    normalized.add(searchNormalize(part))
  }
  entry.searchText = [...normalized].filter(Boolean).join(' ')
}

function createCatalogEntry(name: string, label: string): MutableCatalogEntry {
  const entry: MutableCatalogEntry = {
    name,
    label,
    curated: false,
    isUtc: false,
    isBrowser: false,
    order: Number.POSITIVE_INFINITY,
    aliases: new Set<string>(),
    searchTerms: new Set<string>(),
    searchText: '',
  }
  refreshSearchText(entry)
  return entry
}

/**
 * 读取浏览器支持的 IANA 列表；`Intl.supportedValuesOf` 不可用或异常时返回空数组，
 * 调用方仍会得到常用地区、已配置时区与有效的浏览器时区。
 */
export function readSupportedTimeZones(intlLike: unknown = Intl): string[] {
  if (typeof intlLike !== 'object' || intlLike === null || !('supportedValuesOf' in intlLike)) {
    return []
  }
  const lookup = intlLike.supportedValuesOf
  if (typeof lookup !== 'function') return []
  try {
    const values: unknown = lookup.call(intlLike, 'timeZone')
    if (!Array.isArray(values)) return []
    return values.filter((value): value is string => typeof value === 'string' && value.length > 0)
  } catch {
    return []
  }
}

export interface BuildTimeZoneCatalogOptions {
  /** 浏览器报告的原始时区字符串；只有校验通过的 IANA/UTC 才会被收录。 */
  browserTimeZone?: unknown
  /** 当前已配置的生效时区；合法的 IANA 名即使不在 supportedValuesOf 中也会收录。 */
  configuredTimeZone?: EffectiveTimeZone | null
  /** 测试注入；缺省读取 `Intl.supportedValuesOf('timeZone')`。 */
  supportedTimeZones?: readonly string[]
  /** 计算偏移/校验时使用的真实时刻；选择器传入打开时刻以复用偏移缓存。 */
  nowMs?: number
}

const SUPPORTED_ZONE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/
const OFFSET_LIKE_ZONE_NAME_PATTERN = /^(?:utc|gmt)[+-]/i
const NON_REGION_ZONE_NAMESPACE_PATTERN = /^(?:etc|systemv|posix|right)\//i

/**
 * 异常 `Intl.supportedValuesOf` 返回值的零成本语法预筛：
 * 只做字符串规则判断，不创建 Intl 实例；通过预筛的名称再按偏移缓存做一次真实校验，
 * 该校验结果随后构建选项时复用，不增加热路径上的额外 Intl 开销。
 */
function isPlausibleSupportedTimeZoneName(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  if (raw.length === 0 || raw.length > 64 || raw.trim() !== raw) return false
  if (!SUPPORTED_ZONE_NAME_PATTERN.test(raw)) return false
  if (OFFSET_LIKE_ZONE_NAME_PATTERN.test(raw)) return false
  if (NON_REGION_ZONE_NAMESPACE_PATTERN.test(raw)) return false
  // 无地区前缀的名称只接受明确的 UTC；EST/CET 等缩写与非 IANA 名称一律丢弃。
  return raw.includes('/') || raw === 'UTC'
}

/**
 * 构建时区目录：常用地区 + UTC + 浏览器识别项 + supportedValuesOf（可用时）+ 已配置项。
 * 同一规范名称只保留一个条目，地区别名（如不同 ICU 的 Kolkata/Calcutta）互相去重；
 * 固定偏移不会映射到任何地区。
 */
export function buildTimeZoneCatalog(
  options: BuildTimeZoneCatalogOptions = {},
): TimeZoneCatalogEntry[] {
  const entriesByKey = new Map<string, MutableCatalogEntry>()
  const aliasToKey = new Map<string, string>()
  let browserKey: string | null = null

  const addAlias = (entry: MutableCatalogEntry, rawName: string) => {
    entry.aliases.add(rawName)
    aliasToKey.set(rawName.toLowerCase(), entry.name.toLowerCase())
  }

  for (const definition of ALL_CURATED_DEFINITIONS) {
    const candidates = [definition.name, ...(definition.aliases ?? [])]
    const resolved: { raw: string; parsed: TimeZoneSetting }[] = []
    for (const raw of candidates) {
      const parsed = parseTimeZoneSetting(raw)
      if (parsed !== null) resolved.push({ raw, parsed })
    }
    if (resolved.length === 0) continue
    const canonical = resolved[0].parsed.name
    const key = canonical.toLowerCase()
    const existing = entriesByKey.get(key)
    const entry = existing ?? createCatalogEntry(canonical, definition.label)
    entry.curated = true
    entry.isUtc = definition.name === 'UTC' || entry.isUtc
    entry.order = Math.min(entry.order, ALL_CURATED_DEFINITIONS.indexOf(definition))
    entry.label = definition.label
    for (const term of definition.searchTerms ?? []) entry.searchTerms.add(term)
    for (const item of resolved) {
      addAlias(entry, item.raw)
      addAlias(entry, item.parsed.name)
    }
    addAlias(entry, canonical)
    refreshSearchText(entry)
    if (!existing) entriesByKey.set(key, entry)
  }

  const nowMs = options.nowMs ?? Date.now()
  const supported = options.supportedTimeZones ?? readSupportedTimeZones()
  for (const raw of supported) {
    if (typeof raw !== 'string' || raw.length === 0) continue
    const mappedKey = aliasToKey.get(raw.toLowerCase())
    if (mappedKey !== undefined) {
      const entry = entriesByKey.get(mappedKey)
      if (entry) {
        entry.aliases.add(raw)
        refreshSearchText(entry)
      }
      continue
    }
    const key = raw.toLowerCase()
    const existing = entriesByKey.get(key)
    if (existing) {
      addAlias(existing, raw)
      refreshSearchText(existing)
      continue
    }
    if (!isPlausibleSupportedTimeZoneName(raw)) continue
    // 真实校验同时预热偏移缓存：构建选项时同一时刻桶直接命中，不重复计算。
    if (timeZoneOffsetAt(raw, nowMs) === null) continue
    const entry = createCatalogEntry(raw, readableTimeZoneName(raw))
    addAlias(entry, raw)
    entriesByKey.set(key, entry)
  }

  const findEntryForName = (rawName: string, canonical: string): MutableCatalogEntry | null => {
    const direct =
      entriesByKey.get(canonical.toLowerCase()) ??
      entriesByKey.get(rawName.toLowerCase()) ??
      (() => {
        const key = aliasToKey.get(rawName.toLowerCase())
        return key === undefined ? undefined : entriesByKey.get(key)
      })()
    if (direct) return direct
    const canonicalLower = canonical.toLowerCase()
    for (const entry of entriesByKey.values()) {
      for (const alias of entry.aliases) {
        if (alias.toLowerCase() === canonicalLower) return entry
      }
    }
    return null
  }

  const addValidName = (
    rawName: unknown,
    mark: (entry: MutableCatalogEntry) => void,
  ): MutableCatalogEntry | null => {
    const parsed = parseTimeZoneSetting(rawName)
    if (parsed === null) return null
    const raw = typeof rawName === 'string' ? rawName.trim() : parsed.name
    const existing = findEntryForName(raw, parsed.name)
    if (existing) {
      addAlias(existing, raw)
      refreshSearchText(existing)
      mark(existing)
      return existing
    }
    const label = curatedTimeZoneLabel(parsed.name) ?? readableTimeZoneName(parsed.name)
    const entry = createCatalogEntry(parsed.name, label)
    if (parsed.name === 'UTC') {
      entry.isUtc = true
      entry.curated = true
      entry.order = 0
      for (const term of UTC_DEFINITION.searchTerms ?? []) entry.searchTerms.add(term)
    }
    addAlias(entry, raw)
    addAlias(entry, parsed.name)
    refreshSearchText(entry)
    mark(entry)
    entriesByKey.set(entry.name.toLowerCase(), entry)
    return entry
  }

  if (options.configuredTimeZone?.kind === 'iana') {
    addValidName(options.configuredTimeZone.name, () => {})
  }

  if (options.browserTimeZone !== undefined && options.browserTimeZone !== null) {
    const entry = addValidName(options.browserTimeZone, (target) => {
      target.isBrowser = true
    })
    browserKey = entry?.name.toLowerCase() ?? null
  }

  const entries = [...entriesByKey.values()]
  entries.sort((left, right) => {
    const leftBrowser = browserKey !== null && left.name.toLowerCase() === browserKey
    const rightBrowser = browserKey !== null && right.name.toLowerCase() === browserKey
    if (leftBrowser !== rightBrowser) return leftBrowser ? -1 : 1
    if (left.isUtc !== right.isUtc) return left.isUtc ? -1 : 1
    const leftCurated = left.curated
    const rightCurated = right.curated
    if (leftCurated !== rightCurated) return leftCurated ? -1 : 1
    if (left.order !== right.order) return left.order - right.order
    return left.name.localeCompare(right.name, 'en')
  })
  return entries.map((entry) => ({
    name: entry.name,
    label: entry.label,
    curated: entry.curated,
    isUtc: entry.isUtc,
    isBrowser: entry.isBrowser,
    searchText: `${entry.searchText} ${searchNormalize(entry.name)}`.trim(),
  }))
}

const offsetCacheKey = (name: string, nowMs: number) => `${cacheBucket(nowMs)}|${name}`

/** 某个 IANA 时区在指定真实时刻的实际偏移（分钟，东为正）；无法计算返回 null。 */
export function timeZoneOffsetAt(name: string, nowMs: number): number | null {
  const key = offsetCacheKey(name, nowMs)
  const cached = readCache(offsetCache, key)
  if (cached !== undefined) return cached
  let offset: number | null
  try {
    offset = zonedDateTimeAt(nowMs, { kind: 'iana', name }).offsetMinutes
  } catch {
    offset = null
  }
  return writeCache(offsetCache, key, offset)
}

/** 用中文区域名描述某个 IANA 时区在指定时刻的名称（如“中国标准时间”）。 */
export function timeZoneLongNameAt(name: string, nowMs: number): string {
  const key = offsetCacheKey(name, nowMs)
  const cached = readCache(longNameCache, key)
  if (cached !== undefined) return cached
  let label: string
  try {
    const formatter = new Intl.DateTimeFormat('zh-CN', { timeZone: name, timeZoneName: 'long' })
    const part = formatter
      .formatToParts(new Date(nowMs))
      .find((candidate) => candidate.type === 'timeZoneName')
    label = part && part.value ? part.value : readableTimeZoneName(name)
  } catch {
    label = readableTimeZoneName(name)
  }
  return writeCache(longNameCache, key, label)
}

export interface TimeZoneDescription {
  offsetMinutes: number
  offsetLabel: string
  longName: string
}

/** 指定时刻下的时区描述：实际偏移、偏移文案与可读地区名；无法计算返回 null。 */
export function describeTimeZoneAt(name: string, nowMs: number): TimeZoneDescription | null {
  const offsetMinutes = timeZoneOffsetAt(name, nowMs)
  if (offsetMinutes === null) return null
  return {
    offsetMinutes,
    offsetLabel: formatUtcOffset(offsetMinutes),
    longName: timeZoneLongNameAt(name, nowMs),
  }
}

/** 拼接选项的可搜索关键词：标识符、别名、城市、偏移（含半小时与 45 分钟）等。 */
export function buildTimeZoneKeywords(entry: TimeZoneCatalogEntry, offsetMinutes: number): string {
  const parts = [
    entry.searchText,
    entry.name,
    entry.name.replace(/_/g, ' '),
    entry.label,
    offsetSearchVariants(offsetMinutes),
  ]
  if (entry.isBrowser) parts.push('当前浏览器', '浏览器', 'browser', '本地时区')
  if (entry.isUtc) parts.push('UTC', '协调世界时', '格林尼治', 'GMT')
  return parts.join(' ').toLowerCase()
}

function timeZoneOptionLabel(entry: TimeZoneCatalogEntry): string {
  const base = entry.isUtc ? 'UTC（协调世界时）' : `${entry.label} · ${entry.name}`
  return entry.isBrowser ? `${base}（当前浏览器）` : base
}

export interface TimeZoneSelectOption extends FilterableSelectOption {
  value: string
  label: string
  hint: string
  /** 该时区在构建选项所用时刻的实际偏移（分钟，东为正），供精确偏移筛选。 */
  offsetMinutes: number
  keywords: string
}

/** 把目录条目转换为选择器选项；偏移按传入时刻计算，按实际夏令时展示。 */
export function buildTimeZoneSelectOptions(
  catalog: readonly TimeZoneCatalogEntry[],
  nowMs: number,
): TimeZoneSelectOption[] {
  const options: TimeZoneSelectOption[] = []
  for (const entry of catalog) {
    const offsetMinutes = timeZoneOffsetAt(entry.name, nowMs)
    if (offsetMinutes === null) continue
    options.push({
      value: entry.name,
      label: timeZoneOptionLabel(entry),
      hint: formatUtcOffset(offsetMinutes),
      offsetMinutes,
      keywords: buildTimeZoneKeywords(entry, offsetMinutes),
    })
  }
  return options
}

/** 只构建单个已选值的显示选项（选择器尚未打开时显示触发器文案，不计算整个目录）。 */
export function buildSingleTimeZoneOption(
  name: string,
  nowMs: number,
): TimeZoneSelectOption | null {
  const offsetMinutes = timeZoneOffsetAt(name, nowMs)
  if (offsetMinutes === null) return null
  const label = curatedTimeZoneLabel(name) ?? readableTimeZoneName(name)
  const isUtc = name === 'UTC'
  const display = isUtc ? 'UTC（协调世界时）' : `${label} · ${name}`
  const entry: TimeZoneCatalogEntry = {
    name,
    label: isUtc ? 'UTC' : label,
    curated: !isUtc && curatedTimeZoneLabel(name) !== null,
    isUtc,
    isBrowser: false,
    searchText: name,
  }
  return {
    value: name,
    label: display,
    hint: formatUtcOffset(offsetMinutes),
    offsetMinutes,
    keywords: buildTimeZoneKeywords(entry, offsetMinutes),
  }
}

type OffsetQueryParse =
  { kind: 'none' } | { kind: 'invalid' } | { kind: 'offset'; offsetMinutes: number }

const OFFSET_QUERY_PATTERN = /^(?:utc|gmt)?\s*([+-])(\d{1,2})(?::(\d{2}))?$/i

/** 解析完整的带符号时分偏移输入；不完整的输入返回 none 以走普通联想搜索。 */
function parseOffsetQuery(query: string): OffsetQueryParse {
  const match = OFFSET_QUERY_PATTERN.exec(query)
  if (match === null) return { kind: 'none' }
  const hours = Number(match[2])
  const minutes = match[3] === undefined ? 0 : Number(match[3])
  if (minutes >= 60) return { kind: 'invalid' }
  const magnitude = hours * 60 + minutes
  const signed = match[1] === '-' ? -magnitude : magnitude
  return { kind: 'offset', offsetMinutes: signed === 0 ? 0 : signed }
}

/**
 * 时区选择器的专用筛选：
 * - 单独输入 UTC/GMT（忽略大小写与首尾空白）恰好只返回 UTC 选项；
 * - 完整带符号偏移（UTC+8、+08:00、GMT+05:30、UTC-3:30、+8 等）按当前时刻的实际
 *   偏移数值精确匹配，不把 UTC+5 联想成 +5:30/+5:45，也不让 UTC+1 命中 +10 等；
 * - 零偏移结果优先 UTC，其余保持目录顺序；
 * - 其他中文、IANA、城市、别名与不完整输入沿用原有包含匹配；
 * - 仅本选择器使用，不改变其他 FilterableSelect 调用方的筛选与键盘语义。
 */
export function filterTimeZoneSelectOptions(
  options: readonly TimeZoneSelectOption[],
  query: string,
): TimeZoneSelectOption[] {
  const trimmed = query.trim()
  if (trimmed.length === 0) return [...options]
  if (/^(?:utc|gmt)$/i.test(trimmed)) {
    return options.filter((option) => option.value === 'UTC')
  }
  const offsetQuery = parseOffsetQuery(trimmed)
  if (offsetQuery.kind === 'invalid') return []
  if (offsetQuery.kind === 'offset') {
    const matched = options.filter((option) => option.offsetMinutes === offsetQuery.offsetMinutes)
    if (offsetQuery.offsetMinutes !== 0) return matched
    return [
      ...matched.filter((option) => option.value === 'UTC'),
      ...matched.filter((option) => option.value !== 'UTC'),
    ]
  }
  return filterSelectOptions([...options], query)
}

/** 生效时区的稳定标识：用于预览组件 key 与跨日刷新依赖，不随对象引用变化。 */
export function effectiveTimeZoneKey(timeZone: EffectiveTimeZone | null): string {
  if (timeZone === null) return 'none'
  return timeZone.kind === 'fixed-offset'
    ? `fixed:${timeZone.offsetMinutes}`
    : `iana:${timeZone.name}`
}

/** 人类可读的生效时区说明；固定偏移明确标为旧版固定偏移，不推断地区。 */
export function describeEffectiveTimeZone(
  timeZone: EffectiveTimeZone | null,
  nowMs: number = Date.now(),
): string | null {
  if (timeZone === null) return null
  if (timeZone.kind === 'fixed-offset') {
    return `旧版固定偏移 ${formatUtcOffset(timeZone.offsetMinutes)}`
  }
  const parsed = parseTimeZoneSetting(timeZone.name)
  if (parsed === null) return null
  const label = curatedTimeZoneLabel(parsed.name)
  const displayName = label && !(parsed.name === 'UTC') ? `${label} · ${parsed.name}` : parsed.name
  const description = describeTimeZoneAt(parsed.name, nowMs)
  if (description === null) return displayName
  return `${displayName} · ${description.longName} · ${description.offsetLabel}`
}
