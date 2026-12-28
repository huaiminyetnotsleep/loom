import { describe, expect, it } from 'vitest'
import { parseTimeZoneSetting } from '@loom/contracts/time-zone'
import {
  buildSingleTimeZoneOption,
  buildTimeZoneCatalog,
  buildTimeZoneSelectOptions,
  describeEffectiveTimeZone,
  effectiveTimeZoneKey,
  filterTimeZoneSelectOptions,
  formatUtcOffset,
  readSupportedTimeZones,
  timeZoneOffsetAt,
} from '../time-zone-options'

const WINTER = Date.UTC(2026, 0, 15, 12, 0, 0)
const SUMMER = Date.UTC(2026, 6, 15, 12, 0, 0)

const optionByKeywords = (options: ReturnType<typeof buildTimeZoneSelectOptions>, needle: string) =>
  options.find((option) => option.keywords.includes(needle))

describe('formatUtcOffset', () => {
  it('formats whole, half-hour and 45-minute offsets, including zero as UTC+0', () => {
    expect(formatUtcOffset(480)).toBe('UTC+8')
    expect(formatUtcOffset(330)).toBe('UTC+5:30')
    expect(formatUtcOffset(345)).toBe('UTC+5:45')
    expect(formatUtcOffset(-210)).toBe('UTC-3:30')
    expect(formatUtcOffset(0)).toBe('UTC+0')
  })
})

describe('buildTimeZoneCatalog', () => {
  it('works without Intl.supportedValuesOf using common zones, UTC, browser and configured zones', () => {
    const catalog = buildTimeZoneCatalog({
      supportedTimeZones: [],
      browserTimeZone: 'Europe/Paris',
      configuredTimeZone: { kind: 'iana', name: 'Africa/Accra' },
    })
    const names = catalog.map((entry) => entry.name)
    expect(names).toContain('UTC')
    expect(names).toContain(parseTimeZoneSetting('Asia/Shanghai')?.name)
    expect(names).toContain(parseTimeZoneSetting('Europe/Paris')?.name)
    expect(names).toContain(parseTimeZoneSetting('Africa/Accra')?.name)
    // 浏览器识别项排在首位并带标记。
    expect(catalog[0]?.isBrowser).toBe(true)
    expect(catalog[0]?.name).toBe(parseTimeZoneSetting('Europe/Paris')?.name)
  })

  it('does not add fixed offsets or unrecognized browser zones as regions', () => {
    const catalog = buildTimeZoneCatalog({
      supportedTimeZones: [],
      browserTimeZone: '+08:00',
      configuredTimeZone: { kind: 'fixed-offset', offsetMinutes: 0 },
    })
    expect(catalog.some((entry) => entry.isBrowser)).toBe(false)
    expect(catalog.some((entry) => entry.name === '+08:00' || entry.name.includes('fixed'))).toBe(
      false,
    )
    expect(catalog.every((entry) => parseTimeZoneSetting(entry.name) !== null)).toBe(true)
  })

  it('accepts UTC aliases and merges them into a single UTC entry', () => {
    const catalog = buildTimeZoneCatalog({
      supportedTimeZones: ['UTC', 'Etc/UTC', 'GMT', 'Asia/Shanghai'],
      browserTimeZone: 'GMT',
    })
    const utcEntries = catalog.filter((entry) => entry.name === 'UTC')
    expect(utcEntries).toHaveLength(1)
    expect(utcEntries[0]?.isUtc).toBe(true)
    expect(utcEntries[0]?.isBrowser).toBe(true)
    expect(catalog[0]?.name).toBe('UTC')
  })

  it('handles ICU alias naming variants without duplicate options', () => {
    const catalog = buildTimeZoneCatalog({
      // 同时模拟不同 ICU 命名：旧名与新名都应指向同一条目。
      supportedTimeZones: [
        'Asia/Kolkata',
        'Asia/Calcutta',
        'Europe/Kyiv',
        'Europe/Kiev',
        'Asia/Ho_Chi_Minh',
        'Asia/Saigon',
      ],
      browserTimeZone: 'Asia/Calcutta',
    })
    const kolkataEntries = catalog.filter(
      (entry) => entry.searchText.includes('kolkata') || entry.searchText.includes('calcutta'),
    )
    expect(kolkataEntries).toHaveLength(1)
    expect(kolkataEntries[0]?.label).toBe('加尔各答')
    expect(kolkataEntries[0]?.searchText).toContain('kolkata')
    expect(kolkataEntries[0]?.searchText).toContain('calcutta')
    expect(kolkataEntries[0]?.isBrowser).toBe(true)

    const kyivEntries = catalog.filter(
      (entry) => entry.searchText.includes('kyiv') || entry.searchText.includes('kiev'),
    )
    expect(kyivEntries).toHaveLength(1)
    expect(kyivEntries[0]?.label).toBe('基辅')

    const saigonEntries = catalog.filter(
      (entry) => entry.searchText.includes('saigon') || entry.searchText.includes('ho chi minh'),
    )
    expect(saigonEntries).toHaveLength(1)
    expect(saigonEntries[0]?.label).toBe('胡志明市')
  })

  it('adds every supported IANA zone when the capability is present', () => {
    const catalog = buildTimeZoneCatalog({
      supportedTimeZones: ['Asia/Tokyo', 'America/Lima'],
      nowMs: WINTER,
    })
    const names = catalog.map((entry) => entry.name)
    expect(names).toContain(parseTimeZoneSetting('Asia/Tokyo')?.name)
    expect(names).toContain(parseTimeZoneSetting('America/Lima')?.name)
  })

  it('filters malformed names returned by abnormal Intl.supportedValuesOf results', () => {
    const catalog = buildTimeZoneCatalog({
      supportedTimeZones: [
        'Not/AZone',
        'UTC+8',
        '+08:00',
        'Bad Name',
        'EST',
        'SystemV/EST5',
        'Etc/GMT+8',
        '',
        ' Asia/Tokyo ',
        'Asia/Tokyo',
        'America/Lima',
      ],
      nowMs: WINTER,
    })
    const names = catalog.map((entry) => entry.name)
    expect(names).toContain(parseTimeZoneSetting('Asia/Tokyo')?.name)
    expect(names).toContain(parseTimeZoneSetting('America/Lima')?.name)
    for (const invalid of [
      'Not/AZone',
      'UTC+8',
      '+08:00',
      'Bad Name',
      'EST',
      'SystemV/EST5',
      'Etc/GMT+8',
      ' Asia/Tokyo ',
    ]) {
      expect(names).not.toContain(invalid)
    }
    expect(catalog.every((entry) => parseTimeZoneSetting(entry.name) !== null)).toBe(true)
  })
})

describe('readSupportedTimeZones', () => {
  it('returns an empty list when the host API is missing or throws', () => {
    expect(readSupportedTimeZones({})).toEqual([])
    expect(
      readSupportedTimeZones({
        supportedValuesOf: () => {
          throw new Error('unsupported')
        },
      }),
    ).toEqual([])
    expect(readSupportedTimeZones({ supportedValuesOf: () => 'not-an-array' })).toEqual([])
    expect(readSupportedTimeZones({ supportedValuesOf: () => ['UTC', 1, 'Asia/Tokyo'] })).toEqual([
      'UTC',
      'Asia/Tokyo',
    ])
  })

  it('reads time zones from a conforming Intl implementation when available', () => {
    const zones = readSupportedTimeZones()
    expect(Array.isArray(zones)).toBe(true)
  })
})

describe('time zone options, search and DST', () => {
  const catalog = buildTimeZoneCatalog({
    supportedTimeZones: [],
    browserTimeZone: 'America/New_York',
  })

  it('searches by IANA name, Chinese cities and aliases', () => {
    const options = buildTimeZoneSelectOptions(catalog, WINTER)
    for (const city of ['上海', '香港', '新加坡', '东京', '纽约', '洛杉矶']) {
      expect(filterTimeZoneSelectOptions(options, city).length).toBeGreaterThan(0)
    }
    const shanghai = filterTimeZoneSelectOptions(options, '上海')[0]
    expect(shanghai?.label).toContain('上海')
    expect(shanghai?.label).toContain('Asia/Shanghai')
    expect(shanghai?.hint).toBe('UTC+8')

    const byIana = filterTimeZoneSelectOptions(options, 'asia/tokyo')
    expect(byIana.some((option) => option.label.includes('东京'))).toBe(true)

    const byEnglish = filterTimeZoneSelectOptions(options, 'new york')
    expect(byEnglish[0]?.label).toContain('纽约')
    expect(byEnglish[0]?.label).toContain('当前浏览器')
  })

  it('searches UTC offsets including half-hour and 45-minute zones', () => {
    const options = buildTimeZoneSelectOptions(catalog, WINTER)
    const india = filterTimeZoneSelectOptions(options, 'UTC+5:30')
    expect(india.some((option) => option.label.includes('加尔各答'))).toBe(true)
    expect(india.every((option) => option.hint === 'UTC+5:30')).toBe(true)
    expect(india.every((option) => option.offsetMinutes === 330)).toBe(true)

    expect(filterTimeZoneSelectOptions(options, '+5:30').length).toBeGreaterThan(0)
    const nepal = filterTimeZoneSelectOptions(options, 'UTC+5:45')
    expect(nepal).toHaveLength(1)
    expect(nepal[0]?.label).toContain('加德满都')
    expect(nepal[0]?.hint).toBe('UTC+5:45')
    expect(nepal[0]?.offsetMinutes).toBe(345)

    // 阿德莱德位于南半球：7 月（SUMMER 常量对应北半球夏季）为标准时间 UTC+9:30。
    const summerOptions = buildTimeZoneSelectOptions(catalog, SUMMER)
    const halfHour = filterTimeZoneSelectOptions(summerOptions, 'UTC+9:30')
    expect(halfHour.some((option) => option.label.includes('阿德莱德'))).toBe(true)

    const negativeHalf = filterTimeZoneSelectOptions(options, 'UTC-3:30')
    expect(negativeHalf.some((option) => option.label.includes('圣约翰斯'))).toBe(true)
    expect(negativeHalf.every((option) => option.offsetMinutes === -210)).toBe(true)
  })

  it('matches standalone UTC/GMT only to UTC and exact signed offsets numerically', () => {
    const options = buildTimeZoneSelectOptions(catalog, WINTER)
    const withShanghaiBrowser = buildTimeZoneSelectOptions(
      buildTimeZoneCatalog({
        supportedTimeZones: [],
        browserTimeZone: 'Asia/Shanghai',
        nowMs: WINTER,
      }),
      WINTER,
    )

    for (const query of ['UTC', 'utc', '  UTC  ', 'GMT', 'gmt', ' Gmt ']) {
      for (const pool of [options, withShanghaiBrowser]) {
        const matched = filterTimeZoneSelectOptions(pool, query)
        expect(matched.map((option) => option.value)).toEqual(['UTC'])
      }
    }

    for (const query of ['UTC+0', '+00:00', 'utc+00']) {
      const matched = filterTimeZoneSelectOptions(options, query)
      expect(matched.length).toBeGreaterThan(0)
      expect(matched.every((option) => option.offsetMinutes === 0)).toBe(true)
      expect(matched[0]?.value).toBe('UTC')
    }

    const utcPlusOne = filterTimeZoneSelectOptions(options, 'UTC+1')
    expect(utcPlusOne.length).toBeGreaterThan(0)
    expect(utcPlusOne.every((option) => option.offsetMinutes === 60)).toBe(true)
    expect(utcPlusOne.some((option) => option.offsetMinutes >= 600)).toBe(false)

    const utcPlusFive = filterTimeZoneSelectOptions(options, 'UTC+5')
    expect(utcPlusFive.length).toBeGreaterThan(0)
    expect(utcPlusFive.every((option) => option.offsetMinutes === 300)).toBe(true)
    expect(utcPlusFive.some((option) => option.offsetMinutes === 330)).toBe(false)
    expect(utcPlusFive.some((option) => option.offsetMinutes === 345)).toBe(false)

    for (const query of ['UTC+08:00', '+8', '+08:00', 'GMT+8', 'UTC+8']) {
      const matched = filterTimeZoneSelectOptions(options, query)
      expect(matched.length).toBeGreaterThan(0)
      expect(matched.every((option) => option.offsetMinutes === 480)).toBe(true)
      expect(matched.some((option) => option.value === 'Asia/Shanghai')).toBe(true)
    }

    const exactHalf = filterTimeZoneSelectOptions(options, 'GMT+05:30')
    expect(exactHalf.length).toBeGreaterThan(0)
    expect(exactHalf.every((option) => option.offsetMinutes === 330)).toBe(true)

    expect(filterTimeZoneSelectOptions(options, 'UTC+5:60')).toEqual([])
  })

  it('computes offsets at the actual instant so DST zones change between winter and summer', () => {
    const winterOptions = buildTimeZoneSelectOptions(catalog, WINTER)
    const summerOptions = buildTimeZoneSelectOptions(catalog, SUMMER)

    expect(optionByKeywords(winterOptions, 'new york')?.hint).toBe('UTC-5')
    expect(optionByKeywords(summerOptions, 'new york')?.hint).toBe('UTC-4')
    expect(optionByKeywords(winterOptions, 'london')?.hint).toBe('UTC+0')
    expect(optionByKeywords(summerOptions, 'london')?.hint).toBe('UTC+1')

    // 冬季纽约不在 UTC-4 搜索结果中，夏季在。
    expect(
      filterTimeZoneSelectOptions(winterOptions, 'UTC-4').some(
        (option) => option.value === optionByKeywords(winterOptions, 'new york')?.value,
      ),
    ).toBe(false)
    expect(
      filterTimeZoneSelectOptions(summerOptions, 'UTC-4').some(
        (option) => option.value === optionByKeywords(summerOptions, 'new york')?.value,
      ),
    ).toBe(true)
  })

  it('labels every option with a readable region name and the current offset', () => {
    const options = buildTimeZoneSelectOptions(catalog, WINTER)
    for (const option of options) {
      expect(option.label.length).toBeGreaterThan(0)
      expect(option.hint.startsWith('UTC')).toBe(true)
      expect(parseTimeZoneSetting(option.value)).not.toBeNull()
    }
    const utc = options.find((option) => option.value === 'UTC')
    expect(utc?.label).toContain('UTC')
    expect(utc?.label).toContain('协调世界时')
    expect(utc?.hint).toBe('UTC+0')
  })

  it('caches offsets per time bucket and returns null for invalid names', () => {
    expect(timeZoneOffsetAt('Asia/Shanghai', WINTER)).toBe(480)
    expect(timeZoneOffsetAt('Asia/Shanghai', WINTER)).toBe(480)
    expect(timeZoneOffsetAt('Not/AZone', WINTER)).toBeNull()
  })
})

describe('single option and time zone descriptions', () => {
  it('builds a display option for the saved selection before the picker is opened', () => {
    const option = buildSingleTimeZoneOption('Asia/Shanghai', WINTER)
    expect(option).toMatchObject({ value: 'Asia/Shanghai', hint: 'UTC+8', offsetMinutes: 480 })
    expect(option?.label).toContain('上海')
    expect(buildSingleTimeZoneOption('Not/AZone', WINTER)).toBeNull()
  })

  it('describes fixed offsets explicitly without mapping them to a region', () => {
    expect(describeEffectiveTimeZone({ kind: 'fixed-offset', offsetMinutes: 0 }, WINTER)).toBe(
      '旧版固定偏移 UTC+0',
    )
    expect(describeEffectiveTimeZone({ kind: 'fixed-offset', offsetMinutes: 480 }, WINTER)).toBe(
      '旧版固定偏移 UTC+8',
    )
  })

  it('describes a valid IANA zone with readable name and actual offset', () => {
    const description = describeEffectiveTimeZone({ kind: 'iana', name: 'Asia/Shanghai' }, WINTER)
    expect(description).toContain('Asia/Shanghai')
    expect(description).toContain('UTC+8')
    expect(describeEffectiveTimeZone({ kind: 'iana', name: 'Not/AZone' }, WINTER)).toBeNull()
  })

  it('builds stable keys that distinguish fixed offsets from IANA UTC', () => {
    expect(effectiveTimeZoneKey(null)).toBe('none')
    expect(effectiveTimeZoneKey({ kind: 'fixed-offset', offsetMinutes: 0 })).toBe('fixed:0')
    expect(effectiveTimeZoneKey({ kind: 'iana', name: 'UTC' })).toBe('iana:UTC')
    expect(effectiveTimeZoneKey({ kind: 'iana', name: 'Asia/Shanghai' })).toBe('iana:Asia/Shanghai')
  })
})
