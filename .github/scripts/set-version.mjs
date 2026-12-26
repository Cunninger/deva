/**
 * 在 CI 构建前将计算出的版本号写入 apps/desktop/package.json，
 * 确保 __APP_VERSION__、app.getVersion()、安装包文件名与 latest.yml 保持一致。
 *
 * 用法：node .github/scripts/set-version.mjs <version>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const PKG_PATH = fileURLToPath(new URL('../../apps/desktop/package.json', import.meta.url))
const FULL_VER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

const version = (process.argv[2] || '').trim()
if (!FULL_VER_RE.test(version)) {
  console.error(`无效版本号：${process.argv[2] ?? ''}（需匹配 X.Y.Z 或 X.Y.Z-pre）`)
  process.exit(1)
}

const pkg = JSON.parse(readFileSync(PKG_PATH, 'utf8'))
const prev = pkg.version
pkg.version = version
writeFileSync(PKG_PATH, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
console.log(`已将 apps/desktop/package.json 版本从 ${prev} 更新为 ${version}`)
