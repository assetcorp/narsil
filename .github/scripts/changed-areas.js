const { execFileSync } = require('node:child_process')
const { appendFileSync } = require('node:fs')
const {
  BUILD_CONFIG_FILES,
  ENGINE_BUILD_FILES,
  FOLDERS_OUTSIDE_THE_ENGINE_BUNDLE,
  MARKDOWN_THAT_THE_CHECK_JOB_COMPILES,
  PATHS_BY_LANGUAGE_AREA,
  README_EXAMPLE_SCRIPTS,
  WORKSPACE_FILES,
} = require('./changed-area-paths.js')
const { lastPassedPushCommit } = require('./last-passed-push.js')

const AREAS_SCRIPTS = [
  '.github/scripts/changed-areas.js',
  '.github/scripts/changed-area-paths.js',
  '.github/scripts/last-passed-push.js',
  '.github/scripts/github-api.js',
]
const SHARED_ENGINE_WORKFLOW = '.github/workflows/engine.yml'
const COMPOSITE_ACTIONS = '.github/actions/'
const ENGINE_API_REPORTS = 'packages/ts/etc/'
const TYPESCRIPT_JOB_AREAS = ['typescript', 'check', 'conformance', 'benchmark_harness', 'benchmark_languages']
const TYPESCRIPT_AREAS = ['typescript', 'check', 'conformance']

const AREAS_BY_PREFIX = [
  ['packages/ts/src/multi-search/', TYPESCRIPT_AREAS],
  ['docs/', []],
  ['assets/', []],
  ['skills/', ['check']],
  ['benchmarks/server/', ['benchmark_harness']],
  ['benchmarks/writeup/', ['benchmark_harness']],
  ['benchmarks/engine-languages/', ['benchmark_languages']],
  ['benchmarks/in-process/src/data/', ['benchmark_languages']],
  ['benchmarks/in-process/src/runner/', ['benchmark_languages']],
  ['benchmarks/in-process/src/perf-corpus.ts', ['benchmark_languages']],
  ['benchmarks/', []],
  ['packages/rust/', []],
  ['packages/rust-server/', []],
  ['packages/rust-cluster/', []],
  ['packages/rust-container/', []],
  ['packages/python-engine/', []],
  ['packages/go/engine/', []],
  ['packages/go/changes/', []],
  ['packages/react-native/', []],
  ['packages/embeddings-transformers/', ['typescript', 'check']],
  ['packages/container/', []],
  ['.dockerignore', []],
  ['packages/native/fuzz/', []],
  ['packages/native/test/', []],
  ['packages/conformance/samples/earlier-releases/', ['typescript', 'conformance']],
  ['packages/conformance/oracle/', ['conformance', 'benchmark_languages']],
  ['packages/conformance/', ['conformance']],
  ['packages/certutil/', ['check']],
  ['packages/mastra/', ['check']],
  ['packages/langchain/', ['check']],
  ['packages/vector-store-shared/', ['check']],
  ['packages/python/', ['check']],
  ['packages/go/', ['check']],
  ['.github/workflows/', []],
  ['.github/scripts/check-guide-examples.js', ['check']],
  ['.github/scripts/check-readme-examples.js', ['check']],
  ['.github/scripts/example-checkers.js', ['check']],
  ['.github/scripts/readme-code-blocks.js', ['check']],
  ['.github/scripts/', []],
  ['.github/ISSUE_TEMPLATE/', []],
]

const LANGUAGE_AREAS = Object.keys(PATHS_BY_LANGUAGE_AREA)
const AREAS = [...TYPESCRIPT_JOB_AREAS, ...LANGUAGE_AREAS]
const CI_AREAS_THAT_LOAD_THE_ENGINE = [
  'typescript',
  'conformance',
  'rust',
  'rust_server',
  'rust_cluster',
  'python_engine',
  'go_engine',
  'native_core',
  'clients',
  'cluster',
  'vector_recall',
  'browser_vectors',
]

const git = args => execFileSync('git', args, { encoding: 'utf8' })

const namesBetween = (from, to) =>
  git(['diff', '--name-only', '--no-renames', '-z', from, to])
    .split('\0')
    .filter(line => line.length > 0)

const changedFiles = async () => {
  const event = process.env.GITHUB_EVENT_NAME
  if (event === 'pull_request') return namesBetween('HEAD^1', 'HEAD')
  if (event !== 'push') return null
  const head = process.env.GITHUB_SHA ?? ''
  if (head === '') return null
  const base = await lastPassedPushCommit(process.env.WORKFLOW_FILE ?? '', head)
  if (base === null) {
    console.log('No push run of this workflow on main has passed yet.')
    return null
  }
  console.log(`The newest push run of this workflow on main that passed tested ${base}, so this run diffs from it.`)
  git(['fetch', '--no-tags', '--depth=1', 'origin', base])
  return namesBetween(base, head)
}

const compilesInTheCheckJob = path =>
  MARKDOWN_THAT_THE_CHECK_JOB_COMPILES.includes(path) ||
  (path.startsWith('docs/') && !path.slice(5).includes('/')) ||
  path.startsWith('skills/')

const typescriptAreasOf = path => {
  if (path.endsWith('.md')) {
    return compilesInTheCheckJob(path) || path.startsWith(ENGINE_API_REPORTS) ? ['check'] : []
  }
  const rule = AREAS_BY_PREFIX.find(([prefix]) => path.startsWith(prefix))
  return rule === undefined ? TYPESCRIPT_AREAS : rule[1]
}

const matchesAnyPath = (path, entries) =>
  entries.some(entry => (entry.endsWith('/') ? path.startsWith(entry) : path === entry))

const touchesLanguageArea = (
  path,
  { paths, except = [], keptInsideExcept = [], compiledMarkdown = [], markdownInputs = [] },
) => {
  if (path.endsWith('.md')) return compiledMarkdown.includes(path) || matchesAnyPath(path, markdownInputs)
  if (!matchesAnyPath(path, paths)) return false
  return !matchesAnyPath(path, except) || matchesAnyPath(path, keptInsideExcept)
}

const areasOf = path => [
  ...typescriptAreasOf(path),
  ...LANGUAGE_AREAS.filter(area => touchesLanguageArea(path, PATHS_BY_LANGUAGE_AREA[area])),
]

const writeOutput = (key, value) => {
  console.log(`${key}=${value}`)
  const target = process.env.GITHUB_OUTPUT
  if (target !== undefined) appendFileSync(target, `${key}=${value}\n`)
}

const main = async () => {
  let files = null
  try {
    files = await changedFiles()
  } catch (error) {
    console.log(`Reading the changed files failed, so every area counts as changed: ${error.message}`)
  }

  const filesThatTouchEveryArea = new Set([process.env.WORKFLOW_FILE ?? '', ...AREAS_SCRIPTS, SHARED_ENGINE_WORKFLOW])
  const touched = new Set()
  if (files === null) {
    console.log('This event lists no changed files, so every area counts as changed.')
    for (const area of AREAS) touched.add(area)
  } else {
    const quotedFiles = files.map(path => JSON.stringify(path).replaceAll('##[', '##\\u005b'))
    console.log(`Changed files:\n${quotedFiles.join('\n')}`)
    for (const path of files) {
      const areas = filesThatTouchEveryArea.has(path) || path.startsWith(COMPOSITE_ACTIONS) ? AREAS : areasOf(path)
      for (const area of areas) touched.add(area)
    }
  }

  for (const area of AREAS) writeOutput(area, String(touched.has(area)))
  writeOutput('engine', String(CI_AREAS_THAT_LOAD_THE_ENGINE.some(area => touched.has(area))))
}

if (require.main === module) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}

module.exports = {
  BUILD_CONFIG_FILES,
  COMPOSITE_ACTIONS,
  ENGINE_API_REPORTS,
  ENGINE_BUILD_FILES,
  FOLDERS_OUTSIDE_THE_ENGINE_BUNDLE,
  MARKDOWN_THAT_THE_CHECK_JOB_COMPILES,
  PATHS_BY_LANGUAGE_AREA,
  README_EXAMPLE_SCRIPTS,
  WORKSPACE_FILES,
  matchesAnyPath,
}
