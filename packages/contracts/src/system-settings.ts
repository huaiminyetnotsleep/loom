import { z } from 'zod'
import { parseTimeZoneSetting, type EffectiveTimeZone } from './time-zone'

/** GET / PUT /api/system-settings 成功响应。 */
export interface SystemSettingsDto {
  timeZone: EffectiveTimeZone
}

/** PUT /api/system-settings 请求体：只接受单个 timeZone 字符串，不允许额外字段。 */
export interface SystemSettingsUpdateInput {
  timeZone: string
}

export const SYSTEM_TIME_ZONE_INVALID_MESSAGE = '时区必须是合法的 IANA 时区名称或 UTC'
export const SYSTEM_TIME_ZONE_TYPE_MESSAGE = '时区必须是 IANA 时区名称字符串'

/**
 * PUT /api/system-settings 请求体校验：严格对象，只允许 `timeZone` 一个字段；
 * 入参保持字符串，校验后转换为规范化时区设置对象；拒绝固定偏移、旧命名空间与非法值。
 */
export const systemSettingsUpdateSchema = z
  .object({
    timeZone: z.string({ error: SYSTEM_TIME_ZONE_TYPE_MESSAGE }).transform((value, ctx) => {
      const setting = parseTimeZoneSetting(value)
      if (setting === null) {
        ctx.addIssue({ code: 'custom', message: SYSTEM_TIME_ZONE_INVALID_MESSAGE })
        return z.NEVER
      }
      return setting
    }),
  })
  .strict()
