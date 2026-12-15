const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { appendFileSync, copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs')
const { basename, dirname, join } = require('node:path')

const engine = 'packages/ts'
const mobile = 'packages/react-native'
const native = 'packages/native'
const binary = 'narsil-core.node'
const destination = join(process.env.RUNNER_TEMP, 'npm-release')

function manifest(directory) {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
}

function writeManifest(directory, contents) {
  writeFileSync(join(directory, 'package.json'), `${JSON.stringify(contents, null, 2)}\n`)
}

function prepareEnginePackages() {
  const library = manifest(engine)
  library.gitHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  library.publishConfig = { ...library.publishConfig, tag: process.env.DIST_TAG }
  const platforms = readdirSync(join(native, 'npm')).sort()
  const directories = []
  for (const platform of platforms) {
    const directory = join(native, 'npm', platform)
    const core = manifest(directory)
    if (core.version !== library.version) throw new Error(`${core.name} must match engine version ${library.version}`)
    for (const file of core.files.filter(file => basename(file) === binary)) {
      const build = file === binary ? platform : `${platform}-${dirname(file)}`
      mkdirSync(dirname(join(directory, file)), { recursive: true })
      copyFileSync(join(native, 'artifacts', `narsil-native-${build}`, binary), join(directory, file))
    }
    library.optionalDependencies ??= {}
    library.optionalDependencies[core.name] = library.version
    directories.push(directory)
  }
  writeManifest(engine, library)
  const reactNative = manifest(mobile)
  reactNative.version = library.version
  reactNative.peerDependencies[library.name] = library.version
  writeManifest(mobile, reactNative)
  return [...directories, engine, mobile]
}

function pack(directory) {
  const { name, version } = manifest(directory)
  const filename = `${name.slice(1).replace('/', '-')}-${version}.tgz`
  execFileSync('pnpm', ['pack', '--pack-destination', destination], { cwd: directory, stdio: 'inherit' })
  const packed = JSON.parse(execFileSync('tar', ['-xOzf', join(destination, filename), 'package/package.json']))
  if (packed.name !== name || packed.version !== version) throw new Error(`Expected ${name}@${version} in ${filename}`)
  if (directory === engine) {
    const integrity = createHash('sha512')
      .update(readFileSync(join(destination, filename)))
      .digest('base64')
    appendFileSync(process.env.GITHUB_OUTPUT, `engine-integrity=sha512-${integrity}\n`)
  }
  return filename
}

const selected = process.env.RELEASE_PACKAGE
const directories = []
if (selected === 'all' || selected === '@delali/narsil') directories.push(...prepareEnginePackages())
for (const directory of [
  'packages/certutil',
  'packages/embeddings-transformers',
  'packages/mastra',
  'packages/langchain',
]) {
  if (selected === 'all' || selected === manifest(directory).name) directories.push(directory)
}
if (directories.length === 0) throw new Error(`Unknown npm release package: ${selected}`)
mkdirSync(destination)
const tarballs = directories.map(pack)
appendFileSync(process.env.GITHUB_OUTPUT, `tarballs=${JSON.stringify(tarballs)}\n`)
