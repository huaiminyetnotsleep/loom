import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('only ignored local files are removed', () => {
  const root = mkdtempSync(join(tmpdir(), 'loom-clean-'))
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true })
    mkdirSync(join(root, 'apps/api/local'), { recursive: true })
    cpSync(
      fileURLToPath(new URL('./clean-local-data.mjs', import.meta.url)),
      join(root, 'scripts/clean-local-data.mjs'),
    )
    execFileSync('git', ['init', '-q'], { cwd: root })
    writeFileSync(join(root, '.gitignore'), '*.sqlite\n')
    writeFileSync(join(root, 'apps/api/local/test.sqlite'), 'test')
    writeFileSync(join(root, 'apps/api/local/keep.txt'), 'keep')
    const run = () =>
      execFileSync(process.execPath, ['scripts/clean-local-data.mjs', 'node'], {
        cwd: root,
        encoding: 'utf8',
      })
    const output = run()
    assert.match(output, /已删除：apps\/api\/local\/test\.sqlite/)
    assert.match(output, /跳过未忽略的文件/)
    assert.equal(existsSync(join(root, 'apps/api/local/test.sqlite')), false)
    assert.equal(existsSync(join(root, 'apps/api/local/keep.txt')), true)
    assert.match(run(), /不存在的数据无需删除/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('skips nested repositories and ancestor symlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'loom-clean-'))
  const outside = mkdtempSync(join(tmpdir(), 'loom-outside-'))
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true })
    cpSync(
      fileURLToPath(new URL('./clean-local-data.mjs', import.meta.url)),
      join(root, 'scripts/clean-local-data.mjs'),
    )
    execFileSync('git', ['init', '-q'], { cwd: root })
    writeFileSync(join(root, '.gitignore'), '.wrangler/\n')
    const nested = join(root, '.wrangler/local-dev/nested')
    mkdirSync(nested, { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: nested })
    writeFileSync(join(nested, 'keep'), 'data')
    execFileSync(process.execPath, ['scripts/clean-local-data.mjs', 'worker'], { cwd: root })
    assert.equal(existsSync(join(nested, '.git')), true)
    assert.equal(existsSync(join(nested, 'keep')), true)
    mkdirSync(join(root, 'apps'), { recursive: true })
    mkdirSync(join(outside, 'local/empty'), { recursive: true })
    symlinkSync(outside, join(root, 'apps/api'))
    execFileSync(process.execPath, ['scripts/clean-local-data.mjs', 'node'], { cwd: root })
    assert.equal(existsSync(join(outside, 'local/empty')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})
