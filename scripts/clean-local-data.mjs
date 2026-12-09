import { spawnSync } from 'node:child_process'
import { lstatSync, readdirSync, rmSync, rmdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const target = process.argv[2]
if (target && !['node', 'worker', 'docker'].includes(target)) {
  console.error('用法：node scripts/clean-local-data.mjs [node|worker|docker]')
  process.exit(1)
}

function cleanFiles(path) {
  let stat
  try {
    stat = lstatSync(path)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  if (stat.isSymbolicLink()) {
    console.log(`跳过符号链接：${relative(root, path)}`)
    return
  }
  if (stat.isDirectory()) {
    const names = readdirSync(path)
    if (names.includes('.git')) {
      console.log(`跳过嵌套 Git 仓库：${relative(root, path)}`)
      return
    }
    for (const name of names) cleanFiles(join(path, name))
    if (readdirSync(path).length === 0) rmdirSync(path)
    return
  }
  const name = relative(root, path)
  const check = spawnSync('git', ['check-ignore', '-q', '--', name], { cwd: root })
  if (check.status === 1) {
    console.log(`跳过未忽略的文件：${name}`)
    return
  }
  if (check.status !== 0) throw new Error(`无法确认 Git 忽略状态：${name}`)
  rmSync(path)
  console.log(`已删除：${name}`)
}

for (const [name, path] of [
  ['node', 'apps/api/local'],
  ['worker', '.wrangler/local-dev'],
]) {
  if (!target || target === name) {
    console.log(`清理 ${name}：${path}`)
    let current = root
    let safe = true
    for (const part of path.split('/')) {
      current = join(current, part)
      try {
        if (lstatSync(current).isSymbolicLink()) {
          console.log(`跳过符号链接：${relative(root, current)}`)
          safe = false
          break
        }
      } catch (error) {
        if (error.code === 'ENOENT') break
        throw error
      }
    }
    if (safe) cleanFiles(join(root, path))
    console.log(`${name} 清理完成（不存在的数据无需删除）`)
  }
}
if (!target || target === 'docker') {
  console.log('清理 Docker 调试容器、网络和数据卷（不删除镜像）')
  const result = spawnSync(
    'docker',
    ['compose', '-f', 'deploy/docker/compose.yaml', 'down', '--volumes'],
    {
      cwd: root,
      stdio: 'inherit',
    },
  )
  if (result.status !== 0) {
    console.error('Docker 数据未能清理；请检查 Docker 是否运行及根目录 .env 是否存在。')
    process.exitCode = 1
  }
}
