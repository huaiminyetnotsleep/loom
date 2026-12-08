import { z } from 'zod'

// Shared domain-management contracts for API, tests and the future frontend.
// Server-side validation uses these schemas directly; inputs are re-validated.

export const DOMAIN_NAME_PATTERN =
  /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/

const nameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().min(1).max(253).regex(DOMAIN_NAME_PATTERN, '域名格式无效'))

const expiresOnSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '到期日期必须是 YYYY-MM-DD')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }, '到期日期不存在')

const notesSchema = z
  .string()
  .max(2000)
  .nullish()
  .transform((value) => value ?? null)

export const domainCreateSchema = z.object({
  name: nameSchema,
  expires_on: expiresOnSchema,
  notes: notesSchema,
})

export const domainPatchSchema = z
  .object({
    name: nameSchema.optional(),
    expires_on: expiresOnSchema.optional(),
    notes: notesSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, '至少提供一个字段')

// Import rows keep notes optional without a default transform so the API can
// distinguish "absent" (keep existing value on update) from explicit null (clear).
const importRowSchema = z.object({
  name: nameSchema,
  expires_on: expiresOnSchema,
  notes: z.string().max(2000).nullish(),
})

export const domainImportSchema = z.object({
  domains: z.array(importRowSchema).min(1).max(1000),
})

export type DomainName = string
export type DomainInput = z.infer<typeof domainCreateSchema>
export type DomainPatch = z.infer<typeof domainPatchSchema>
export type DomainImportPayload = z.infer<typeof domainImportSchema>

export const EXPORT_VERSION = 1

export interface DomainRecord {
  id: number
  name: string
  expires_on: string
  notes: string | null
}

export type DomainStatus = 'active' | 'expiring_soon' | 'expired'

export const EXPIRING_SOON_DAYS = 30

export interface DomainDto extends DomainRecord {
  status: DomainStatus
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${isoDate}`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

// Status is always derived from the expiry date, never stored.
export function deriveDomainStatus(expiresOn: string, today: string): DomainStatus {
  if (expiresOn < today) return 'expired'
  if (expiresOn <= addDays(today, EXPIRING_SOON_DAYS)) return 'expiring_soon'
  return 'active'
}

export function toDomainDto(record: DomainRecord, today: string = todayUtc()): DomainDto {
  return { ...record, status: deriveDomainStatus(record.expires_on, today) }
}

export interface DomainExportPayload {
  version: typeof EXPORT_VERSION
  exported_at: string
  domains: DomainDto[]
}
