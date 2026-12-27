#!/usr/bin/env node
/**
 * Dependency-free self-check for this bundle.
 *
 * It is the analogue of a build dry-run: it proves that the manifest, the
 * Cordis patch, the locale metadata, the icon, the runtime imports and the
 * repository hygiene all agree with each other, so CI can fail fast before a
 * test or a release runs.
 *
 * Run with `node scripts/validate.mjs` (or `npm run check`).
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const problems = []
const checks = []

function check(label, run) {
  try {
    const detail = run()
    checks.push(label)
    console.log(`ok   ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  } catch (error) {
    problems.push(`${label}: ${error instanceof Error ? error.message : String(error)}`)
    console.log(`FAIL ${label}`)
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function readText(relative) {
  return readFileSync(join(root, relative), 'utf8')
}

function readJson(relative) {
  return JSON.parse(readText(relative))
}

function requireFile(relative) {
  assert(existsSync(join(root, relative)), `缺少文件 ${relative}`)
  return relative
}

/** Expand the one glob shape the manifest uses (`dir/*.ext`). */
function expand(pattern) {
  if (!pattern.includes('*')) return existsSync(join(root, pattern)) ? [pattern] : []
  const slash = pattern.indexOf('/')
  assert(slash > 0, `不支持的 glob ${pattern}（只支持 dir/*.ext）`)
  const directory = pattern.slice(0, slash)
  const glob = pattern.slice(slash + 1)
  const absolute = join(root, directory)
  if (!existsSync(absolute)) return []
  const matcher = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`)
  return readdirSync(absolute)
    .filter(name => matcher.test(name))
    .map(name => `${directory}/${name}`)
}

/** Every import specifier of one ESM source. */
function importSpecifiers(source) {
  const specifiers = []
  const matcher = /(?:^|\n)\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g
  let match
  while ((match = matcher.exec(source)) !== null) specifiers.push(match[1])
  const dynamic = /import\(\s*['"]([^'"]+)['"]\s*\)/g
  while ((match = dynamic.exec(source)) !== null) specifiers.push(match[1])
  return specifiers
}

const manifest = readJson('package.json')

/**
 * Whether `engines.dsh` is one of the range shapes this bundle may declare.
 *
 * A range is one or more `^` / `>=` clauses joined by `||`. Earlier releases
 * declared a single caret range; supporting `||` lets the bundle keep an
 * older, already-verified DSH line alongside a newer one without dropping
 * users on the version the range is widened for.
 */
function isDshRange(range) {
  const clause = /^(?:\^|>=)\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
  return range.split('||').every(part => clause.test(part.trim()))
}

check('清单字段完整', () => {
  assert(/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(manifest.name), `包名不是合法的 npm 名称：${manifest.name}`)
  assert(!manifest.name.startsWith('@local/'), '包名不能用 @local/（只用于本地目录安装，无法发布 npm）')
  assert(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version), `版本号不是 semver：${manifest.version}`)
  assert(manifest.private !== true, 'private 必须移除，否则 npm publish 会被拒绝')
  assert(manifest.license === 'MIT', 'license 必须是 MIT')
  assert(typeof manifest.description === 'string' && manifest.description.length > 0, '缺少 description')
  assert(Array.isArray(manifest.keywords) && manifest.keywords.length > 0, '缺少 keywords')
  assert(typeof manifest.engines?.node === 'string' && manifest.engines.node.length > 0, '缺少 engines.node')
  assert(
    typeof manifest.engines?.dsh === 'string' && isDshRange(manifest.engines.dsh),
    `engines.dsh 缺失或不是受支持的 semver 范围：${manifest.engines?.dsh}`,
  )
  assert(manifest.repository?.url?.includes('github.com'), '缺少 GitHub repository.url')
  return `${manifest.name}@${manifest.version}（DSH ${manifest.engines.dsh}）`
})

check('入口 / 图标 / locale 导出指向真实文件', () => {
  const exports = manifest.exports ?? {}
  assert(exports['.'] !== undefined, 'exports 缺少 "." 入口')
  const entry = typeof exports['.'] === 'string' ? exports['.'] : exports['.'].default
  requireFile(entry)
  const icon = exports['./icon']
  assert(typeof icon === 'string', 'exports 缺少 "./icon"')
  requireFile(icon)
  assert(exports['./locale/*.json'] !== undefined, 'exports 缺少 "./locale/*.json"')
  assert(existsSync(join(root, 'locale')), '缺少 locale 目录')
  const client = exports['./client']
  assert(typeof client === 'string', 'exports 缺少 "./client"')
  requireFile(client)
  assert(manifest.files?.some(entry => entry === client || entry === client.replace(/^\.\//, '')), 'package.json files 未包含 client 入口')
  assert(manifest.dsh?.client?.platform === 'web', 'dsh.client.platform 必须为 web')
  assert(Array.isArray(manifest.dsh?.client?.inject), 'dsh.client.inject 必须是数组')
  return `${entry}, ${client}, ${icon}`
})

check('bundle patch 声明与行 id 一致', () => {
  const patchPath = manifest.dsh?.bundle?.patch
  assert(patchPath === './cordis.patch.yml', `dsh.bundle.patch 不是 ./cordis.patch.yml：${patchPath}`)
  const source = readText('cordis.patch.yml')
  assert(!source.includes('\t'), 'cordis.patch.yml 含制表符')
  const inserts = source.match(/^-\s*insert:/gm) ?? []
  assert(inserts.length === 1, `期望恰好一个 insert 列表，实际 ${inserts.length} 个`)
  const ids = [...source.matchAll(/^\s*-\s*id:\s*(\S+)\s*$/gm)].map(match => match[1])
  assert(ids.length === 1, `期望恰好一行插件，实际 ${ids.length} 行`)
  assert(ids[0] === 'auto-review-ask-user-context', `行 id 应为 auto-review-ask-user-context，实际 ${ids[0]}`)
  const names = [...source.matchAll(/^\s*name:\s*['"]?([^'"\n]+)['"]?\s*$/gm)].map(match => match[1])
  assert(names.length === 1 && names[0] === manifest.name, `行 name 应与包名一致，实际 ${names.join(', ')}`)
  return ids[0]
})

check('files 列出的发布文件都存在', () => {
  const declared = manifest.files ?? []
  assert(declared.length > 0, 'files 为空')
  const resolved = declared.flatMap(expand)
  const missing = declared.filter(entry => expand(entry).length === 0)
  assert(missing.length === 0, `files 中不存在的条目：${missing.join(', ')}`)
  for (const relative of resolved) {
    if (relative.endsWith('.js') || relative.endsWith('.json') || relative.endsWith('.yml')) requireFile(relative)
  }
  return `${resolved.length} 个文件`
})

check('locale 元数据合规', () => {
  const locales = ['en', 'zh']
  for (const locale of locales) {
    const data = readJson(`locale/${locale}.json`)
    assert(typeof data.meta?.title === 'string' && data.meta.title.length > 0, `${locale}: 缺少 meta.title`)
    assert(typeof data.meta?.description === 'string' && data.meta.description.length > 0, `${locale}: 缺少 meta.description`)
    if (data.meta.detail === undefined) continue
    const detail = requireFile(data.meta.detail)
    const lines = readText(detail).split('\n').map(line => line.trim()).filter(line => line.length > 0)
    assert(lines.length === 1 && /^!\[[^\]]+\]\([^)]+\)$/.test(lines[0]), `${locale}: meta.detail 必须只有一行功能图（${detail}）`)
    const image = lines[0].replace(/^!\[[^\]]+\]\(([^)]+)\)$/, '$1')
    requireFile(join(dirname(detail), image))
  }
  return locales.join(', ')
})

check('插件图标合规', () => {
  const path = join(root, 'icon.svg')
  const bytes = statSync(path).size
  assert(bytes <= 256 * 1024, `icon.svg 超过 256 KiB（${bytes} 字节）`)
  const source = readFileSync(path, 'utf8')
  assert(source.trimStart().startsWith('<svg'), 'icon.svg 不是 SVG')
  assert(source.includes('viewBox'), 'icon.svg 缺少 viewBox')
  return `${bytes} 字节`
})

check('运行时零第三方依赖（宿主 schemastery 除外）', () => {
  for (const source of ['index.js', 'answers.js']) {
    const code = readText(source)
    assert(!code.includes('require('), `${source} 使用了 require(`)
    for (const specifier of importSpecifiers(code)) {
      const allowed = specifier.startsWith('./')
        || specifier.startsWith('../')
        || (source === 'index.js' && (specifier === '@deepseek-ai/schemastery' || specifier.startsWith('node:')))
      assert(allowed, `${source} 含非白名单导入：${specifier}`)
    }
  }
  assert(importSpecifiers(readText('answers.js')).length === 0, 'answers.js 不应有任何 import')
  const entry = readText('index.js')
  for (const exported of ['apply', 'name', 'inject']) {
    assert(new RegExp(`export\\s+(?:const|function)\\s+${exported}\\b`).test(entry), `index.js 未导出 ${exported}`)
  }
  return 'index.js, answers.js'
})

check('README 徽章引用的工作流都存在', () => {
  const referenced = new Set()
  for (const readme of ['README.md', 'README.en.md']) {
    const source = readText(readme)
    for (const match of source.matchAll(/actions\/workflows\/([A-Za-z0-9._-]+)\/badge\.svg/g)) referenced.add(match[1])
  }
  assert(referenced.size > 0, 'README 没有引用任何工作流徽章')
  for (const workflow of referenced) requireFile(`.github/workflows/${workflow}`)
  return [...referenced].join(', ')
})

check('测试脚本存在且覆盖两半', () => {
  requireFile('test/answers.test.mjs')
  requireFile('test/plugin.test.mjs')
  const scripts = manifest.scripts ?? {}
  assert(typeof scripts.test === 'string' && scripts.test.includes('test/answers.test.mjs'), 'scripts.test 未跑纯逻辑测试')
  assert(typeof scripts.test === 'string' && scripts.test.includes('test/plugin.test.mjs'), 'scripts.test 未跑装配测试')
  assert(typeof scripts.check === 'string' && scripts.check.includes('scripts/validate.mjs'), 'scripts.check 未指向本脚本')
  return scripts.test
})

check('文档齐全', () => {
  for (const doc of ['README.md', 'README.en.md', 'CHANGELOG.md', 'AGENTS.md', 'LICENSE']) requireFile(doc)
  assert(readText('LICENSE').includes('MIT License'), 'LICENSE 不是 MIT 文本')
  const changelog = readText('CHANGELOG.md')
  assert(changelog.includes(`v${manifest.version}`), `CHANGELOG 未记录当前版本 v${manifest.version}`)
  return 'README.md, README.en.md, CHANGELOG.md, AGENTS.md, LICENSE'
})

check('版本号说明与清单一致', () => {
  const version = manifest.version
  const dsh = manifest.engines.dsh
  for (const readme of ['README.md', 'README.en.md']) {
    const source = readText(readme)
    assert(source.includes(`version-${version}-`), `${readme} 的 Version 徽章不是 ${version}`)
    assert(source.includes(`**v${version}**`), `${readme} 首行版本不是 v${version}`)
    assert(source.includes(dsh), `${readme} 未写出 engines.dsh 支持的 DSH 版本 ${dsh}`)
  }
  return `v${version} / DSH ${dsh}`
})

check('发布工作流使用 OIDC 且不依赖 token', () => {
  const workflow = readText('.github/workflows/publish.yml')
  const code = workflow
    .split('\n')
    .filter(line => !/^\s*#/.test(line))
    .join('\n')
  assert(/^on:/m.test(code), 'publish.yml 缺少触发配置')
  assert(/id-token:\s*write/.test(code), 'publish.yml 缺少 id-token: write（OIDC 发布必需）')
  assert(/npm publish/.test(code), 'publish.yml 未调用 npm publish')
  assert(!/NODE_AUTH_TOKEN|NPM_TOKEN|\$\{\{\s*secrets\./.test(code), 'publish.yml 不应依赖 npm token / secrets')
  return '.github/workflows/publish.yml'
})

check('仓库未泄漏本机敏感信息', () => {
  const selfPath = 'scripts/validate.mjs'
  const forbidden = [
    { pattern: /[A-Za-z]:\\+Users\\+/i, label: 'Windows 用户目录' },
    { pattern: /\/home\/[A-Za-z0-9._-]+\//, label: 'home 目录' },
    { pattern: /AppData/i, label: 'AppData 路径' },
    { pattern: /session-[0-9a-f]{8}/i, label: '具体会话 id' },
    { pattern: /\bgh[pou]_[A-Za-z0-9]{20,}/, label: 'GitHub 令牌' },
    { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, label: '私钥' },
  ]
  const allowedExtension = /\.(md|json|yml|yaml|js|mjs|svg|txt)$/
  const skipDirectories = new Set(['.git', 'node_modules'])
  const hits = []
  const walk = (relative) => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      if (skipDirectories.has(entry.name)) continue
      const child = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) {
        walk(child)
        continue
      }
      if (child === selfPath || !allowedExtension.test(child)) continue
      const text = readText(child)
      for (const { pattern, label } of forbidden) {
        if (pattern.test(text)) hits.push(`${child}（${label}）`)
      }
    }
  }
  walk('')
  assert(hits.length === 0, `发现疑似敏感内容：${hits.join('; ')}`)
  return '干净'
})

console.log('')
if (problems.length > 0) {
  console.error(`${problems.length} 项检查未通过：`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log(`全部 ${checks.length} 项包自检通过`)
