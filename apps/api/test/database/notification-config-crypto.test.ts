import { afterEach, describe, expect, it } from 'vitest'
import type { Database } from '@loom/database/domains'
import { appSettings, notificationChannels } from '@loom/database/notifications'
import {
  NOTIFICATION_CONFIG_KEY_SETTING,
  decryptNotificationConfig,
  encryptNotificationConfig,
  getOrCreateNotificationConfigKey,
  readNotificationConfigKey,
} from '../../src/modules/notifications/config-crypto.js'
import { base64ToBytes, bytesToBase64 } from '../../src/modules/notifications/encoding.js'
import {
  applyFixtureMigrations,
  d1Fixture,
  sqliteFixture,
  type Fixture,
} from '../helpers/database.js'

const NOW = '2026-12-27T08:00:00.000Z'

const sampleConfig = {
  botToken: '123456789:ABCdefGHI_jkl-MNO',
  chatId: '-1001234567890',
}

const flipPayloadCharacter = (encrypted: string): string => {
  const index = 'v1:'.length + 1
  const replacement = encrypted[index] === 'A' ? 'B' : 'A'
  return `${encrypted.slice(0, index)}${replacement}${encrypted.slice(index + 1)}`
}

const loadKey = async (db: Parameters<typeof getOrCreateNotificationConfigKey>[0]) => {
  const result = await getOrCreateNotificationConfigKey(db, NOW)
  if (!result.ok) throw new Error(`Failed to load key: ${result.reason}`)
  return result.key
}

describe('notification config crypto', () => {
  it('round-trips configs and uses a fresh IV for every encryption', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    const first = await encryptNotificationConfig(sampleConfig, key)
    const second = await encryptNotificationConfig(sampleConfig, key)
    expect(first.startsWith('v1:')).toBe(true)
    expect(first).not.toBe(second)
    expect(first).not.toContain(sampleConfig.botToken)
    expect(await decryptNotificationConfig(first, key)).toEqual({ ok: true, value: sampleConfig })
    expect(await decryptNotificationConfig(second, key)).toEqual({ ok: true, value: sampleConfig })
  })

  it('rejects tampered, malformed, and wrongly-keyed ciphertext without throwing', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    const otherKey = crypto.getRandomValues(new Uint8Array(32))
    const encrypted = await encryptNotificationConfig(sampleConfig, key)
    expect(await decryptNotificationConfig(flipPayloadCharacter(encrypted), key)).toEqual({
      ok: false,
    })
    expect(await decryptNotificationConfig(encrypted, otherKey)).toEqual({ ok: false })
    expect(await decryptNotificationConfig(encrypted, new Uint8Array(31))).toEqual({ ok: false })
    expect(await decryptNotificationConfig('', key)).toEqual({ ok: false })
    expect(await decryptNotificationConfig('v2:' + encrypted.slice(3), key)).toEqual({ ok: false })
    expect(await decryptNotificationConfig('v1:', key)).toEqual({ ok: false })
    expect(await decryptNotificationConfig('v1:AAAA', key)).toEqual({ ok: false })
    expect(await decryptNotificationConfig('v1:not!base64', key)).toEqual({ ok: false })
  })

  it('rejects invalid base64 encoding helpers', () => {
    expect(() => base64ToBytes('abc')).toThrow(RangeError)
    expect(() => base64ToBytes('a===')).toThrow(RangeError)
    expect(bytesToBase64(new Uint8Array([0, 255, 16]))).toBe('AP8Q')
  })

  for (const [name, createFixture] of [
    ['SQLite', sqliteFixture],
    ['local D1', d1Fixture],
  ] as const) {
    describe(name, () => {
      let fixture: Fixture | undefined
      afterEach(async () => {
        await fixture?.close()
        fixture = undefined
      })

      it('generates and persists a 32-byte key when missing', async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        const key = await loadKey(fixture.db)
        expect(key.byteLength).toBe(32)
        const stored = await appSettings(fixture.db).get(NOTIFICATION_CONFIG_KEY_SETTING)
        expect(stored).not.toBeNull()
        const parsed: unknown = JSON.parse(stored ?? 'null')
        expect(typeof parsed).toBe('string')
        if (typeof parsed !== 'string') return
        const decoded = base64ToBytes(parsed)
        expect(decoded.byteLength).toBe(32)
        expect([...decoded]).toEqual([...key])
        const again = await loadKey(fixture.db)
        expect([...again]).toEqual([...key])
      })

      it('returns the same key to concurrent first-time users', async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        const results = await Promise.all([
          getOrCreateNotificationConfigKey(fixture.db, NOW),
          getOrCreateNotificationConfigKey(fixture.db, NOW),
          getOrCreateNotificationConfigKey(fixture.db, NOW),
        ])
        const keys = results.map((result) => {
          if (!result.ok) throw new Error(`Failed to load key: ${result.reason}`)
          return result.key
        })
        const [first, second, third] = keys
        expect([...first]).toEqual([...second])
        expect([...first]).toEqual([...third])
        const rows = await fixture.db.all<{ key: string }>(
          'SELECT key FROM app_settings WHERE key = ?',
          [NOTIFICATION_CONFIG_KEY_SETTING],
        )
        expect(rows).toHaveLength(1)
        const stored = await appSettings(fixture.db).get(NOTIFICATION_CONFIG_KEY_SETTING)
        const parsed: unknown = JSON.parse(stored ?? 'null')
        expect(typeof parsed).toBe('string')
        if (typeof parsed === 'string') {
          expect(bytesToBase64(first)).toBe(parsed)
        }
      })

      it('keeps channel configs decryptable through the stored key', async () => {
        fixture = await createFixture()
        await applyFixtureMigrations(fixture.db)
        const key = await loadKey(fixture.db)
        const encrypted = await encryptNotificationConfig(sampleConfig, key)
        const loaded = await loadKey(fixture.db)
        expect(await decryptNotificationConfig(encrypted, loaded)).toEqual({
          ok: true,
          value: sampleConfig,
        })
        await notificationChannels(fixture.db).create(
          {
            type: 'telegram',
            name: 'telegram',
            config_encrypted: encrypted,
            hint: '****MNO',
            enabled: true,
          },
          NOW,
        )
        const rows = await fixture.db.all<{ config_encrypted: string }>(
          'SELECT config_encrypted FROM notification_channels',
        )
        expect(rows).toHaveLength(1)
        expect(await decryptNotificationConfig(rows[0].config_encrypted, loaded)).toEqual({
          ok: true,
          value: sampleConfig,
        })
      })

      it('validates now on entry and normalizes it when creating a key', async () => {
        fixture = await createFixture()
        const db = fixture.db
        await applyFixtureMigrations(db)
        for (const invalidNow of ['2026-12-27', '2026-12-27T08:00:00', 'garbage']) {
          await expect(
            getOrCreateNotificationConfigKey(db, invalidNow),
            invalidNow,
          ).rejects.toThrow(RangeError)
        }
        expect(await appSettings(db).get(NOTIFICATION_CONFIG_KEY_SETTING)).toBeNull()
        const created = await getOrCreateNotificationConfigKey(db, '2026-12-27T16:00:00+08:00')
        if (!created.ok) throw new Error(`Failed to create key: ${created.reason}`)
        const rows = await db.all<{ updated_at: string }>(
          'SELECT updated_at FROM app_settings WHERE key = ?',
          [NOTIFICATION_CONFIG_KEY_SETTING],
        )
        expect(rows[0]?.updated_at).toBe(NOW)
        const stored = await appSettings(db).get(NOTIFICATION_CONFIG_KEY_SETTING)
        await expect(getOrCreateNotificationConfigKey(db, 'garbage')).rejects.toThrow(RangeError)
        expect(await appSettings(db).get(NOTIFICATION_CONFIG_KEY_SETTING)).toBe(stored)
        const loaded = await readNotificationConfigKey(db)
        expect(loaded.ok).toBe(true)
        if (loaded.ok) expect([...loaded.key]).toEqual([...created.key])
      })

      it('reads the key without writing and distinguishes missing from corrupt keys', async () => {
        fixture = await createFixture()
        const db = fixture.db
        await applyFixtureMigrations(db)
        expect(await readNotificationConfigKey(db)).toEqual({ ok: false, reason: 'not_found' })
        expect(await appSettings(db).get(NOTIFICATION_CONFIG_KEY_SETTING)).toBeNull()
        const key = await loadKey(db)
        const read = await readNotificationConfigKey(db)
        expect(read.ok).toBe(true)
        if (read.ok) expect([...read.key]).toEqual([...key])
        await appSettings(db).set(NOTIFICATION_CONFIG_KEY_SETTING, 'null', NOW)
        expect(await readNotificationConfigKey(db)).toEqual({
          ok: false,
          reason: 'invalid_key',
        })
      })
    })
  }

  it('reports a storage error when reading the key fails', async () => {
    const failingDb: Database = {
      async run(): Promise<{ lastRowId: number | null; changes: number }> {
        throw new Error('database unavailable')
      },
      async all<T>(): Promise<T[]> {
        throw new Error('database unavailable')
      },
    }
    expect(await readNotificationConfigKey(failingDb)).toEqual({
      ok: false,
      reason: 'storage_error',
    })
  })

  it('reports a storage error when creating the key fails', async () => {
    let writes = 0
    const failingInsertDb: Database = {
      async run(): Promise<{ lastRowId: number | null; changes: number }> {
        writes += 1
        throw new Error('database unavailable')
      },
      async all<T>(sql: string): Promise<T[]> {
        if (sql.startsWith('INSERT')) {
          writes += 1
          throw new Error('database unavailable')
        }
        return []
      },
    }
    expect(await getOrCreateNotificationConfigKey(failingInsertDb, NOW)).toEqual({
      ok: false,
      reason: 'storage_error',
    })
    expect(writes).toBe(1)
  })
})
