import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { build } from 'esbuild'
import { gzipSync } from 'fflate'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const BROWSER_ENTRIES = [
  'dist/index.browser.mjs',
  'dist/client.mjs',
  'dist/react.mjs',
  'dist/pattern.browser.mjs',
  'dist/partial-words.browser.mjs',
  'dist/rerankers/http.mjs',
  'dist/synonyms.browser.mjs',
  'dist/index.react-native.mjs',
  'dist/react-native/pattern.mjs',
  'dist/react-native/partial-words.mjs',
  'dist/react-native/synonyms.mjs',
  'dist/sync.browser.mjs',
  'dist/sync/indexeddb.browser.mjs',
  'dist/react-native/sync.mjs',
  'dist/react-native/sync/filesystem.mjs',
  'dist/query-suggestions.browser.mjs',
  'dist/react-native/query-suggestions.mjs',
]

const SIZE_APP = 'scripts/browser-bundle-app.mjs'
const SIZE_BASELINE = 'scripts/browser-bundle-size.json'
const SIZE_APP_OUTDIR = 'dist/size-app'
const GZIP_LEVEL = 9
const SOURCE_ENTRY = 'src/index.ts'
const DIST_BROWSER_ENTRY = /^\.\.\/dist\/index\.browser\.mjs$/
const OPTIONAL_CODE_PATHS = [
  'src/vector/',
  'src/persistence/durability/',
  'src/core/partition/phrase-matching.ts',
  'src/search/phrase-analysis.ts',
  'src/serialization/document-encoding.ts',
  'src/serialization/msgpack.ts',
  'src/serialization/msgpack-header.ts',
  'src/serialization/msgpack-leaf.ts',
]
const OPTIONAL_PACKAGE_PATHS = ['/node_modules/@msgpack/msgpack/']
const CONSTANTS_FILE = '/constants.ts'

const { values: options } = parseArgs({ options: { 'update-baseline': { type: 'boolean', default: false } } })

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g
const builtins = new Set([...builtinModules, ...builtinModules.map(name => `node:${name}`)])

function specifiersOf(file) {
  const found = new Set()
  for (const match of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
    found.add(match[1])
  }
  return found
}

function walk(entry) {
  const violations = []
  const seen = new Set()
  const queue = [{ file: resolve(packageRoot, entry), chain: [entry] }]

  while (queue.length > 0) {
    const { file, chain } = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)

    for (const specifier of specifiersOf(file)) {
      if (builtins.has(specifier)) {
        violations.push([...chain, specifier].join('\n      -> '))
        continue
      }
      if (!specifier.startsWith('.')) continue
      const next = resolve(dirname(file), specifier)
      if (existsSync(next)) {
        queue.push({ file: next, chain: [...chain, relative(packageRoot, next)] })
      }
    }
  }

  return violations
}

const missing = BROWSER_ENTRIES.filter(entry => !existsSync(resolve(packageRoot, entry)))
if (missing.length > 0) {
  console.error(`Browser bundle check failed; run tsup first. These entries are absent:\n  ${missing.join('\n  ')}`)
  process.exit(1)
}

let failed = false
for (const entry of BROWSER_ENTRIES) {
  const violations = walk(entry)
  if (violations.length === 0) {
    console.log(`ok  ${entry}`)
    continue
  }
  failed = true
  console.error(`FAIL ${entry} reaches ${violations.length} Node.js built-in module import(s):`)
  for (const violation of violations) console.error(`  ${violation}`)
}

if (failed) {
  console.error('\nA browser entry that reaches a Node.js built-in breaks browser bundlers (webpack, Turbopack, Vite).')
  console.error(
    'Route the Node-only code through a "#platform/*" subpath import with a browser variant (see package.json "imports").',
  )
  process.exit(1)
}

console.log(`\n${BROWSER_ENTRIES.length} browser entries reach no Node.js built-in module`)

function bundleSizeApp(plugins) {
  return build({
    absWorkingDir: packageRoot,
    entryPoints: [SIZE_APP],
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    conditions: ['browser', 'import'],
    legalComments: 'none',
    splitting: true,
    outdir: SIZE_APP_OUTDIR,
    metafile: true,
    write: false,
    logLevel: 'error',
    plugins,
  })
}

function startupOutputs(metafile) {
  const outputs = metafile.outputs
  const entry = Object.keys(outputs).find(path => outputs[path].entryPoint === SIZE_APP)
  const reached = new Set()
  const queue = entry === undefined ? [] : [entry]
  while (queue.length > 0) {
    const path = queue.pop()
    if (reached.has(path)) continue
    reached.add(path)
    for (const imported of outputs[path].imports) {
      if (imported.kind === 'import-statement' && outputs[imported.path] !== undefined) queue.push(imported.path)
    }
  }
  return reached
}

function isOptionalCode(input) {
  if (OPTIONAL_PACKAGE_PATHS.some(path => input.includes(path))) return true
  return OPTIONAL_CODE_PATHS.some(path => input.startsWith(path)) && !input.endsWith(CONSTANTS_FILE)
}

const fromSource = {
  name: 'size-app-from-source',
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: DIST_BROWSER_ENTRY }, () => ({ path: resolve(packageRoot, SOURCE_ENTRY) }))
  },
}

async function optionalCodeAtStartup() {
  const { metafile } = await bundleSizeApp([fromSource])
  const bundledInputs = Object.values(metafile.outputs).flatMap(output => Object.keys(output.inputs))
  if (!bundledInputs.some(isOptionalCode)) {
    console.error(`FAIL ${SIZE_APP} bundled from ${SOURCE_ENTRY} holds no vector or durability code in any chunk.`)
    console.error(`The check reads no source, so make it resolve ${SIZE_APP}'s engine import to ${SOURCE_ENTRY} again.`)
    process.exit(1)
  }
  const found = new Map()
  for (const path of startupOutputs(metafile)) {
    for (const [input, { bytesInOutput }] of Object.entries(metafile.outputs[path].inputs)) {
      if (bytesInOutput > 0 && isOptionalCode(input)) found.set(input, (found.get(input) ?? 0) + bytesInOutput)
    }
  }
  return found
}

async function gzippedAppBytes() {
  const bundled = await bundleSizeApp([])
  const startup = new Set([...startupOutputs(bundled.metafile)].map(path => resolve(packageRoot, path)))
  let minified = 0
  let gzipped = 0
  for (const output of bundled.outputFiles) {
    if (!startup.has(output.path)) continue
    minified += output.contents.length
    gzipped += gzipSync(output.contents, { level: GZIP_LEVEL }).length
  }
  return { minified, gzipped }
}

const optionalCode = await optionalCodeAtStartup()
if (optionalCode.size > 0) {
  console.error(
    `FAIL ${SIZE_APP} declares no vector field, sets no durability, quotes no phrase, and stores no object value, yet it downloads this code at start-up:`,
  )
  for (const [input, bytes] of optionalCode) console.error(`  ${input} (${bytes} bytes minified)`)
  console.error(
    'Load vector code through workers/vector-code.ts, phrase code through search/phrase-code.ts, MessagePack code through serialization/msgpack-code.ts, and durability and snapshot code through a dynamic import, so that a bundler puts it in a chunk the app fetches only on first use.',
  )
  process.exit(1)
}
console.log(`ok  ${SIZE_APP} downloads no vector, durability, phrase, or MessagePack code at start-up`)

const LEAF_CHECK_ENTRIES = BROWSER_ENTRIES.filter(entry => !entry.includes('react-native'))
const LEAF_CHECK_OUTDIR = 'dist/lazy-leaves'
const APP_OWNED_PACKAGES = Object.keys(
  JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8')).peerDependencies ?? {},
)

async function lazyChunksReachingOtherChunks() {
  const { metafile } = await build({
    absWorkingDir: packageRoot,
    entryPoints: LEAF_CHECK_ENTRIES,
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    conditions: ['browser', 'import'],
    splitting: true,
    outdir: LEAF_CHECK_OUTDIR,
    external: APP_OWNED_PACKAGES,
    metafile: true,
    write: false,
    logLevel: 'error',
  })
  const outputs = metafile.outputs
  const staticallyReached = new Set()
  const queue = Object.keys(outputs).filter(path => LEAF_CHECK_ENTRIES.includes(outputs[path].entryPoint ?? ''))
  while (queue.length > 0) {
    const path = queue.pop()
    if (staticallyReached.has(path)) continue
    staticallyReached.add(path)
    for (const imported of outputs[path].imports) {
      if (imported.kind === 'import-statement' && outputs[imported.path] !== undefined) queue.push(imported.path)
    }
  }
  const offenders = []
  const dynamicImporters = []
  for (const [path, output] of Object.entries(outputs)) {
    if (staticallyReached.has(path) || !path.endsWith('.js')) continue
    const lazyInputs = Object.keys(output.inputs).filter(input => output.inputs[input].bytesInOutput > 0)
    const described = lazyInputs.length > 0 ? lazyInputs : [path]
    const reachedChunks = output.imports.filter(
      imported => imported.kind === 'import-statement' && outputs[imported.path] !== undefined,
    )
    if (reachedChunks.length > 0) {
      offenders.push({ lazyInputs: described, reachedChunks: reachedChunks.map(imported => imported.path) })
    }
    const dynamicTargets = output.imports.filter(imported => imported.kind === 'dynamic-import')
    if (dynamicTargets.length > 0) {
      dynamicImporters.push({ lazyInputs: described, reachedChunks: dynamicTargets.map(imported => imported.path) })
    }
  }
  return { offenders, dynamicImporters }
}

const { offenders, dynamicImporters } = await lazyChunksReachingOtherChunks()
if (dynamicImporters.length > 0) {
  console.error(
    `FAIL ${dynamicImporters.length} chunk(s) that only a dynamic import reaches hold a dynamic import of their own, so Vite gives each one an import of its preload helper from the app's entry chunk, and an app that awaits the engine at the top level of its entry can wait forever on one:`,
  )
  for (const { lazyInputs, reachedChunks } of dynamicImporters) {
    console.error(`  ${lazyInputs.slice(0, 3).join(', ')}${lazyInputs.length > 3 ? ', ...' : ''}`)
    console.error(`    loads ${reachedChunks.join(', ')}`)
  }
  console.error(
    'Import a module in the same chunk statically, and have the host pass the lazily loaded module a loader function for any other code, so that every dynamic import stays in start-up code.',
  )
  process.exit(1)
}
console.log(`ok  every chunk that only a dynamic import reaches holds no dynamic import`)
if (offenders.length > 0) {
  console.error(
    `FAIL ${offenders.length} chunk(s) that only a dynamic import reaches import another chunk, so an app that awaits the engine at the top level of its entry can wait forever on one under Rollup:`,
  )
  for (const { lazyInputs, reachedChunks } of offenders) {
    console.error(`  ${lazyInputs.slice(0, 3).join(', ')}${lazyInputs.length > 3 ? ', ...' : ''}`)
    console.error(`    imports ${reachedChunks.join(', ')}`)
  }
  console.error(
    'Make the lazily loaded module import only its own files, and pass it the shared engine code it needs when the engine loads it.',
  )
  process.exit(1)
}
console.log(`ok  every chunk that only a dynamic import reaches imports no other chunk`)

const measured = await gzippedAppBytes()
const baselinePath = resolve(packageRoot, SIZE_BASELINE)
const described = `${SIZE_APP} downloads ${measured.gzipped} bytes gzipped at start-up (${measured.minified} bytes minified)`

if (options['update-baseline']) {
  writeFileSync(baselinePath, `${JSON.stringify({ gzippedBytes: measured.gzipped }, null, 2)}\n`)
  console.log(`${described}, now recorded in ${SIZE_BASELINE}`)
  process.exit(0)
}

if (!existsSync(baselinePath)) {
  console.error(`${described}, and ${SIZE_BASELINE} records no size. Run this check with --update-baseline.`)
  process.exit(1)
}

const recorded = JSON.parse(readFileSync(baselinePath, 'utf8')).gzippedBytes
if (!Number.isInteger(recorded) || recorded <= 0) {
  console.error(`${SIZE_BASELINE} must hold a positive whole number in "gzippedBytes".`)
  process.exit(1)
}

if (measured.gzipped > recorded) {
  console.error(
    `FAIL ${described}, ${measured.gzipped - recorded} bytes over the ${recorded} that ${SIZE_BASELINE} records.`,
  )
  console.error(
    'An app that imports none of "@delali/narsil/pattern", "@delali/narsil/partial-words", and "@delali/narsil/synonyms" must not download more code.',
  )
  console.error(
    "Move code that only an optional feature calls behind that feature's import, or, when the growth is deliberate, run this check with --update-baseline and commit the new size.",
  )
  process.exit(1)
}

console.log(`ok  ${described}, within the ${recorded} that ${SIZE_BASELINE} records`)
if (measured.gzipped < recorded) {
  console.log(
    `The bundle shrank by ${recorded - measured.gzipped} bytes. Record the smaller size with --update-baseline.`,
  )
}
