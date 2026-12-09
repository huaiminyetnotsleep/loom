#!/usr/bin/env node
// 依据 packages/database/migrations 目录生成 Worker 侧迁移清单（d1-migrations.generated.ts）。
// 新增迁移文件无需手动登记：wrangler 的自定义构建会在 dev/deploy/dry-run 前自动执行本脚本；
// 测试中的 --check 模式兜底核对清单未过期。生成文件的格式由本脚本独占（已加入 .prettierignore）。
// 用法：node scripts/gen-d1-migrations.mjs [--check]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const migrationsDir = fileURLToPath(
  new URL('../../../packages/database/migrations/', import.meta.url),
)
const targetPath = fileURLToPath(
  new URL('../src/platform/d1-migrations.generated.ts', import.meta.url),
)

// 命名约定的权威实现在 packages/database/src/migration-shared.ts（执行器会在运行时再校验一次）。
const names = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
const invalid = names.filter((name) => !/^\d+_[a-z0-9_-]+\.sql$/.test(name))
if (invalid.length > 0) {
  console.error(`迁移文件名不符合 NNNN_描述.sql 约定：${invalid.join(', ')}`)
  process.exit(1)
}
// 编号唯一（与 migration-shared 的校验一致），否则生成的导入变量名会重复。
const byNumber = new Map()
for (const name of names) {
  const number = name.slice(0, 4)
  if (byNumber.has(number)) {
    console.error(`迁移编号重复：${byNumber.get(number)} 与 ${name} 同号，编号必须唯一`)
    process.exit(1)
  }
  byNumber.set(number, name)
}

const imports = names.map(
  (name) => `import m${name.slice(0, 4)} from '../../../../packages/database/migrations/${name}'`,
)
const entries = names.map((name) => `  { name: '${name}', sql: m${name.slice(0, 4)} },`)
const content = [
  '// 由 scripts/gen-d1-migrations.mjs 依据 packages/database/migrations 自动生成，请勿手改。',
  "import type { Migration } from '@loom/database/d1-migrations'",
  ...imports,
  '',
  'export const D1_MIGRATIONS: Migration[] = [',
  ...entries,
  ']',
  '',
].join('\n')

const check = process.argv.includes('--check')
const current = (() => {
  try {
    return readFileSync(targetPath, 'utf8')
  } catch {
    return null
  }
})()

if (current === content) {
  console.log('迁移清单已是最新')
  process.exit(0)
}
if (check) {
  console.error(
    '迁移清单已过期：有迁移文件未登记。请运行 pnpm --filter @loom/api gen:d1-migrations',
  )
  process.exit(1)
}
writeFileSync(targetPath, content)
console.log(`已生成迁移清单（${names.length} 个迁移文件）`)
