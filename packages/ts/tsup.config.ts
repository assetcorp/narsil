import { readdirSync } from 'node:fs'
import { defineConfig, type Options } from 'tsup'

const NODE_BUILTINS = ['worker_threads', 'fs', 'path', 'os', 'crypto', 'net', 'tls', 'v8']
const NODE_EXTERNAL = NODE_BUILTINS.flatMap(m => [m, `node:${m}`])
const OPTIONAL_PEERS = ['etcd3', 'uWebSockets.js', '@grpc/grpc-js', '@aws-sdk/client-s3', '@google-cloud/storage']

const LANGUAGES_DIR = 'src/languages'
const NON_LANGUAGE_MODULES = new Set(['registry'])

function languageEntries(): Record<string, string> {
  const entries: Record<string, string> = {}
  for (const file of readdirSync(LANGUAGES_DIR).sort()) {
    if (!file.endsWith('.ts')) continue
    const name = file.slice(0, -3)
    if (NON_LANGUAGE_MODULES.has(name)) continue
    entries[`languages/${name}`] = `${LANGUAGES_DIR}/${file}`
  }
  return entries
}

const nodeEntry: Record<string, string> = {
  index: 'src/index.ts',
  'adapters/memory': 'src/persistence/memory.ts',
  'adapters/filesystem': 'src/persistence/filesystem.ts',
  'adapters/indexeddb': 'src/persistence/indexeddb.ts',
  'adapters/s3': 'src/persistence/s3.ts',
  'adapters/gcs': 'src/persistence/gcs.ts',
  'invalidation/noop': 'src/invalidation/noop.ts',
  'invalidation/filesystem': 'src/invalidation/filesystem.ts',
  'invalidation/broadcast-channel': 'src/invalidation/broadcast-channel.ts',
  'workers/entry': 'src/workers/worker-entry.ts',
  'vector/search-worker': 'src/vector/search-worker.ts',
  'persistence/durability/checkpoint-worker': 'src/persistence/durability/checkpoint-worker.ts',
  'query-suggestions/merge-worker': 'src/query-suggestions/merge-worker.ts',
  'query-suggestions': 'src/query-suggestions/index.ts',
  'embeddings/openai': 'src/embeddings/openai.ts',
  'rerankers/http': 'src/rerankers/http.ts',
  pattern: 'src/pattern/index.ts',
  'partial-words': 'src/partial-words/index.ts',
  synonyms: 'src/synonyms/index.ts',
  ...languageEntries(),
  distribution: 'src/distribution/index.ts',
  'distribution/coordinator/in-memory': 'src/distribution/coordinator/in-memory/index.ts',
  'distribution/coordinator/etcd': 'src/distribution/coordinator/etcd/index.ts',
  'distribution/transport/tcp': 'src/distribution/transport/tcp/index.ts',
  'distribution/transport/in-memory': 'src/distribution/transport/in-memory.ts',
  'distribution/transport/grpc': 'src/distribution/transport/grpc/index.ts',
  server: 'src/server/index.ts',
  sync: 'src/sync/device/index.ts',
  'sync/filesystem': 'src/sync/device/stores/filesystem.ts',
  'sync/indexeddb': 'src/sync/device/stores/indexeddb.ts',
}

const browserEntry: Record<string, string> = { client: 'src/client/index.ts', react: 'src/react/index.ts' }

const reactNativeEntry: Record<string, string> = {
  'index.react-native': 'src/index.ts',
  'react-native/pattern': 'src/pattern/index.ts',
  'react-native/partial-words': 'src/partial-words/index.ts',
  'react-native/synonyms': 'src/synonyms/index.ts',
  'react-native/sync': 'src/sync/device/index.ts',
  'react-native/sync/filesystem': 'src/sync/device/stores/filesystem.ts',
  'react-native/query-suggestions': 'src/query-suggestions/index.ts',
}

const shared: Options = {
  format: ['esm'],
  treeshake: true,
  clean: false,
  outExtension: () => ({ js: '.mjs' }),
}

const codeBuilds: Options[] = [
  {
    ...shared,
    entry: nodeEntry,
    platform: 'node',
    dts: false,
    splitting: true,
    external: [...NODE_EXTERNAL, ...OPTIONAL_PEERS],
  },
  {
    ...shared,
    entry: {
      'index.browser': 'src/index.ts',
      'pattern.browser': 'src/pattern/index.ts',
      'partial-words.browser': 'src/partial-words/index.ts',
      'synonyms.browser': 'src/synonyms/index.ts',
      'sync.browser': 'src/sync/device/index.ts',
      'sync/indexeddb.browser': 'src/sync/device/stores/indexeddb.ts',
      'query-suggestions.browser': 'src/query-suggestions/index.ts',
      client: browserEntry.client,
    },
    dts: false,
    minifySyntax: true,
    splitting: true,
    external: NODE_EXTERNAL,
    esbuildOptions(options) {
      options.conditions = ['browser', 'import']
      options.chunkNames = 'browser/[name]-[hash]'
    },
  },
  {
    ...shared,
    entry: reactNativeEntry,
    dts: false,
    splitting: true,
    external: NODE_EXTERNAL,
    esbuildOptions(options) {
      options.conditions = ['react-native', 'browser', 'import']
      options.chunkNames = 'react-native/chunks/[name]-[hash]'
    },
  },
  {
    ...shared,
    entry: { react: browserEntry.react },
    platform: 'browser',
    dts: false,
    splitting: false,
    external: NODE_EXTERNAL,
  },
]

const typeBuild: Options = {
  ...shared,
  entry: { ...nodeEntry, ...browserEntry },
  platform: 'neutral',
  dts: { only: true },
  splitting: true,
  external: [...NODE_EXTERNAL, ...OPTIONAL_PEERS],
}

export default defineConfig(
  process.env.NARSIL_BUILD_TYPES_ONLY === '1'
    ? [typeBuild]
    : process.env.NARSIL_BUILD_CODE_ONLY === '1'
      ? codeBuilds
      : [...codeBuilds, typeBuild],
)
