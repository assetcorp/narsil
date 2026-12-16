![Narsil, an open source search engine](https://raw.githubusercontent.com/assetcorp/narsil/main/assets/banner.png)

# Narsil

[![CI](https://github.com/assetcorp/narsil/actions/workflows/ci.yml/badge.svg)](https://github.com/assetcorp/narsil/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@delali/narsil)](https://www.npmjs.com/package/@delali/narsil)
[![crates.io](https://img.shields.io/crates/v/delali-narsil)](https://crates.io/crates/delali-narsil)
[![PyPI](https://img.shields.io/pypi/v/narsil-client)](https://pypi.org/project/narsil-client/)
[![downloads](https://img.shields.io/npm/dw/@delali/narsil)](https://www.npmjs.com/package/@delali/narsil)
[![types](https://img.shields.io/badge/types-TypeScript-blue)](https://www.npmjs.com/package/@delali/narsil)
[![license](https://img.shields.io/npm/l/@delali/narsil)](https://github.com/assetcorp/narsil/blob/main/LICENSE)

The search engine that scales with your data.

Narsil is an open source search engine with full-text, vector, hybrid, and geosearch on one typed index. You can embed the engine in a TypeScript, Rust, Python, or Go program, where it searches without a network hop, or you can serve it over HTTP with TypeScript or Rust. A cluster can contain TypeScript nodes, Rust nodes, or both. Python, Go, and TypeScript programs can call either server through typed clients. Every implementation reads and writes indexes in one binary format (`.nrsl`), so you can save an index from one implementation and open it in another.

Outside a browser, every implementation analyses text and scores its keyword and vector searches through one native core in C, so a query returns the same documents with the same scores in each language.

In every implementation, the engine splits a large index into partitions and merges the results of the partitions into a single ranked list.

<!-- BENCH:headline START -->
On BEIR SciFact, the BM25 ranking of Narsil's TypeScript server scores 0.681 nDCG@10, which is within 0.002 of the Anserini reference of 0.679. Elasticsearch scores 0.679 and OpenSearch scores 0.679 on the same queries. A paired significance test over those queries finds no significant difference between Narsil, Elasticsearch, and OpenSearch. On SciFact, Narsil's TypeScript server answers 34,198 keyword queries a second at its peak, and OpenSearch follows with 8,713. Narsil's Rust server answers 56,315 keyword queries a second at its peak. On DBpedia entities 1M with every engine held at 0.99 recall, Narsil's TypeScript server answers 1,659 vector queries a second at its peak, and OpenSearch answers 1,719. Narsil's Rust server answers 1,971 vector queries a second at its peak. With each engine's recommended production settings on the same set, Narsil's TypeScript server answers 3,766 vector queries a second at its peak, and OpenSearch follows with 2,849. Narsil's Rust server answers 3,847 vector queries a second at its peak. Narsil has the highest peak throughput in 20 of the 20 keyword, vector, and hybrid comparisons in the newest recorded run: all 12 with every engine on equal settings, and all 8 with each engine's recommended production settings. The harness recorded these figures on 2026-11-19 in run `20261119T135007Z`. GCP c3-standard-8 hardware in us-central1-a, us-east1-b, us-east4-a, us-south1-b, us-west1-a, us-west2-a, us-west3-b, and us-west4-a hosted the engines. You'll find every dataset, every engine's settings, and the full method in [`BENCHMARKS.md`](BENCHMARKS.md).
<!-- BENCH:headline END -->

Try it in your browser at [narsil.sondelali.com/demo](https://narsil.sondelali.com/demo). Read the full documentation at [narsil.sondelali.com/docs](https://narsil.sondelali.com/docs).

> *narsil* is the sword of Elendil in Tolkien's Lord of the Rings, shattered into shards and later reforged. The name fits the design, because the engine splits your data into partitions that it persists one by one, then merges their results into one ranked list for each query.

## Choose a package

| Your program | Package | What it gives you |
| --- | --- | --- |
| TypeScript or JavaScript | [`@delali/narsil`](packages/ts) | The reference implementation embeds the engine in Node.js, Bun, Deno, or a browser. Its `server` subpath serves the engine as a REST API, its `distribution` subpath spreads an index across a cluster of nodes, and its `client` and `react` subpaths call that server. |
| Rust, searching in the process | [`delali-narsil`](packages/rust) | The crate embeds the engine in a Rust program. |
| Rust, serving over HTTP | [`delali-narsil-server`](packages/rust-server) | The crate serves one node over HTTP and WebSocket. Enable its `cluster` feature to serve a cluster. |
| Rust, joining a cluster | [`delali-narsil-cluster`](packages/rust-cluster) | A Rust process can join a cluster and replicate data with Rust or TypeScript peers. |
| Go, searching in the process | [`github.com/assetcorp/narsil/packages/go/engine`](packages/go/engine) | The module embeds the engine in a Go program through cgo. |
| Go, calling a server | [`github.com/assetcorp/narsil/packages/go`](packages/go) | The client calls a Narsil server, or every node of a cluster, with the standard library alone. |
| Python, searching in the process | [`delali-narsil`](packages/python-engine) | The package embeds the engine in a Python program through the Rust crate, with a blocking API and an asyncio API. |
| Python, calling a server | [`narsil-client`](packages/python) | The client calls a Narsil server, or every node of a cluster, in a blocking form and an async form. |
| An iOS or Android app | [`@delali/narsil-react-native`](packages/react-native) | The driver embeds the engine in a React Native app, which can search while the phone is offline. |
| A Mastra agent | [`@delali/narsil-mastra`](packages/mastra) | The vector store keeps an agent's memory and its retrieval index in an embedded engine or on a server. |
| A LangChain.js chain or agent | [`@delali/narsil-langchain`](packages/langchain) | The vector store keeps documents and their embeddings in an embedded engine or on a server, and serves them through a retriever. |

The [roadmap](ROADMAP.md) lists what's available now and what's planned.

The packages below hold the parts that the packages above share or call:

| Package | What it does |
| --- | --- |
| [`@delali/narsil-native-*`](packages/native) | Six platform packages hold the native search core in C, through which `@delali/narsil` analyses text and searches on macOS, Linux, and Windows. The Rust crate and the Go engine compile the same C sources as they build. |
| [`@delali/narsil-embeddings-transformers`](packages/embeddings-transformers) | The adapter computes embeddings from local models through Hugging Face Transformers.js. |
| [`@delali/narsil-certutil`](packages/certutil) | The CLI creates certificate authorities, signs node certificates, and inspects and converts the TLS certificates that Narsil clusters use. |
| [`packages/conformance`](packages/conformance) | The conformance suite checks that an implementation in any language reads and writes every kind of Narsil file with the same content as the reference, and that it ranks a fixed set of searches the same way. The Rust crate and the Go engine pass it in continuous integration. |
| [`packages/spec`](packages/spec) | The specification defines the `.nrsl` format, the analysis pipeline, and the replication invariants that every implementation must uphold. |

## Project status

| Part | Status | Details |
| --- | --- | --- |
| Embedded engine in TypeScript (`@delali/narsil`) | Stable | You embed the engine in your process for full-text, vector, hybrid, and geosearch. It reports failures through typed error codes. Continuous integration tests it on Node 22 and 24. |
| Single-node server (`@delali/narsil/server`) | Stable | A REST API wraps the same engine, with a write-ahead log, bulk NDJSON import, and snapshot and restore. |
| Multi-node cluster (`@delali/narsil/distribution`) | Stable | The cluster adds node roles, replication, and query routing over an in-process transport, TCP with mTLS, or gRPC, and it can keep its shared state in etcd over TLS. |
| Rust crate and Go engine | Released | Each one covers the single-node operations of the TypeScript package, and continuous integration tests each one on Linux, macOS, and Windows, on arm64 and x64. |
| Python package (`delali-narsil` on PyPI) | Released | The package wraps the Rust crate, and continuous integration tests its wheels on Linux with glibc and with musl, on macOS, and on Windows, each on arm64 and x64. |
| Python and Go clients | Released | A generator writes each client's typed methods from the server's `openapi.json`, so each client holds one method for every route of the HTTP server. |

## Add Narsil with a coding agent

The [Narsil skill](skills/narsil/) tells a coding agent whether to embed Narsil or serve it, which packages to install alongside it, and which server settings keep a public address safe. Install the skill into the coding agents on your machine with the skills CLI:

```bash
npx skills add assetcorp/narsil
```

The skill has the agent read the Narsil version that your project installs, and it sends the agent to that version's types and documentation. On the [agents page](https://narsil.sondelali.com/agents), you can copy a prompt that sets a coding agent to work on one of six search tasks.

## Getting started

### Embedded in TypeScript

Install the engine as a package to use it inside your process in Node.js, Bun, Deno, or a browser:

```bash
pnpm add @delali/narsil
```

```ts
import { createNarsil } from '@delali/narsil'

const narsil = await createNarsil()

await narsil.createIndex('products', {
  schema: {
    title: 'string',
    description: 'string',
    price: 'number',
    inStock: 'boolean',
    category: 'enum',
    tags: 'string[]',
  },
  language: 'english',
})

await narsil.insert('products', {
  title: 'Mechanical Keyboard',
  description: 'Cherry MX Brown switches with PBT keycaps and USB-C connection',
  price: 129.99,
  inStock: true,
  category: 'electronics',
  tags: ['peripherals', 'typing', 'mechanical'],
})

const results = await narsil.query('products', {
  term: 'mechanical keyboard',
  filters: {
    fields: {
      inStock: { eq: true },
      price: { lte: 200 },
    },
  },
  boost: { title: 2.0 },
  limit: 10,
})
```

### Embedded in Rust, Python, or Go

Add the crate, the package, or the module to your program:

```bash
cargo add delali-narsil
pip install delali-narsil
go get github.com/assetcorp/narsil/packages/go/engine
```

All three take the same index settings and the same query parameters as the TypeScript package, under each language's naming conventions. The [Rust README](packages/rust/README.md), the [Python package README](packages/python-engine/README.md), and the [Go engine README](packages/go/engine/README.md) each hold a program that creates an index, fills it, and searches it by keyword and by vector. The Rust and Go READMEs list the C compiler that a build needs on each platform, while pip installs the Python package from a prebuilt wheel.

### As a server

A REST API wraps the same engine. The image `ghcr.io/assetcorp/narsil` serves it as one node and takes every setting from an environment variable, so you can start a server without writing code. From a folder that holds [`compose.yaml`](packages/container/compose.yaml), these commands write an admin key to `.env` and start a node that keeps its indexes on a Docker volume:

```bash
export NARSIL_ADMIN_KEY="$(openssl rand -hex 32)"
echo "NARSIL_ADMIN_KEY=$NARSIL_ADMIN_KEY" > .env
docker compose up -d
```

Every route other than the probes needs the key:

```bash
curl -X POST localhost:7700/indexes \
  -H "authorization: Bearer $NARSIL_ADMIN_KEY" \
  -H 'content-type: application/json' \
  -d '{"name":"products","config":{"schema":{"title":"string","price":"number"}}}'
curl -X POST localhost:7700/indexes/products/documents \
  -H "authorization: Bearer $NARSIL_ADMIN_KEY" \
  -H 'content-type: application/json' \
  -d '{"document":{"id":"p1","title":"Mechanical Keyboard","price":129.99}}'
curl -X POST localhost:7700/indexes/products/search \
  -H "authorization: Bearer $NARSIL_ADMIN_KEY" \
  -H 'content-type: application/json' \
  -d '{"term":"keyboard"}'
```

From Python, the same search goes through `narsil-client`:

```python
import os

from narsil_client import NarsilClient

with NarsilClient("http://localhost:7700", api_key=os.environ["NARSIL_ADMIN_KEY"]) as client:
    results = client.query("products", {"term": "keyboard"})
    print([hit.id for hit in results.hits])
```

The [container guide](docs/container-image.md) takes a node from `docker compose up` through the TypeScript, Python, and Go clients to a restart. The [HTTP server guide](docs/http-server.md) covers every route and how you serve the engine from a Node.js app that you write, while the [image README](packages/container/README.md) lists the tags and the common settings. The [Python client guide](docs/python-client.md) and the [Go client guide](docs/go-client.md) cover the clients.

Each guide under [`docs/`](docs/) covers one area with working examples. In the list of features below, each feature links to the guide that covers it.

## Features

**Search.** For [full-text search](docs/full-text-search.md#basic-queries), the engine scores with BM25 and supports field boosting, [fuzzy matching](docs/full-text-search.md#fuzzy-matching) through bounded Levenshtein distance, [search as you type](docs/full-text-search.md#search-as-you-type) through last-word prefix matching, and [term-coverage and score thresholds](docs/full-text-search.md#score-and-coverage-thresholds). You can combine a query with [filters](docs/filters-facets-and-pagination.md#filters), [facets](docs/filters-facets-and-pagination.md#facets), [sorting](docs/filters-facets-and-pagination.md#sort), [grouping](docs/filters-facets-and-pagination.md#grouping), [highlighting](docs/full-text-search.md#highlighting), [cursor pagination](docs/filters-facets-and-pagination.md#pagination), [pinned results](docs/filters-facets-and-pagination.md#pinning), and [autocomplete suggestions](docs/full-text-search.md#suggestions). On a field that you declare for [pattern search](docs/filters-facets-and-pagination.md#pattern-tests), a filter can find text anywhere inside a value with `contains`, test the whole value against a [wildcard pattern](docs/filters-facets-and-pagination.md#wildcard-patterns), look for a match of a [regular expression](docs/filters-facets-and-pagination.md#regular-expressions), and accept [a typo or two in an `eq` test](docs/filters-facets-and-pagination.md#typos-in-an-eq-test). With [partial-word search](docs/full-text-search.md#matching-inside-words), a query word also matches inside longer words, so a search for `proof` finds `waterproof`.

**Vector and hybrid retrieval.** For [vector search](docs/vector-search.md#vector-search), the engine compares vectors by cosine similarity, dot product, or Euclidean distance. It scans a field exactly until the field holds 1,024 vectors, a count that you can change, after which it builds an HNSW graph with optimised scalar quantization on by default. Outside a browser, on an arm64 or x64 machine under macOS, Linux, or Windows, the engine searches that graph through a [native core in C](docs/vector-search.md#native-search-core), which returns the same results as its WebAssembly search. For [hybrid search](docs/hybrid-search.md#hybrid-search), the engine fuses BM25 and vector rankings through reciprocal rank fusion or linear blending. [Embedding adapters](docs/embedding-adapters.md#embedding-adapters) turn text into vectors on insert and query, through OpenAI, local Transformers.js models, or an adapter that you write. A query can [rerank](docs/reranking.md#reranking) its top hits with a cross-encoder, through a Cohere-compatible rerank service, a local Transformers.js model, or an adapter that you write.

**Geosearch.** [Geo filters](docs/geosearch.md#geosearch) match documents by radius, using Haversine or Vincenty distance, or by polygon containment. You can combine a geo filter with every other query feature.

**Storage.** [Persistence adapters](docs/persistence-and-durability.md#persistence) store indexes on the filesystem, in IndexedDB, in memory, or in a backend that you write. With [durability](docs/persistence-and-durability.md#durability) on, the engine keeps a write-ahead log with periodic checkpoints and recovers automatically after a crash. You can stream a whole index into a portable [snapshot archive](docs/persistence-and-durability.md#snapshots-and-restore), or [export its documents](docs/persistence-and-durability.md#document-export-and-import) as JSON Lines to move the index across releases. With [lifecycle settings](docs/persistence-and-durability.md#index-lifecycle), the engine closes idle indexes and reopens one when a caller uses it, so one engine can hold more indexes than can fit in memory. With [device sync](docs/device-sync.md#device-sync), a phone, a laptop, or a browser tab keeps a copy of one index from a server, which it searches and writes while it is offline. [`packages/spec`](packages/spec) specifies the `.nrsl` serialization format so that implementations in other languages can load and save the same files.

**Scale.** The engine routes each document to a [partition](docs/partitions-and-workers.md#partitions-and-rebalancing) by a deterministic hash. When you call `rebalance()`, the engine reshapes the partitions online and buffers incoming writes in a write-ahead queue. Once an index holds 1,000 documents, the TypeScript engine serves keyword queries from [worker copies](docs/partitions-and-workers.md#worker-copies) on half its worker threads, while the [HTTP server receives requests on the threads that hold those copies](docs/partitions-and-workers.md#request-threads). The engine [analyses each batch once](docs/partitions-and-workers.md#how-a-batch-reaches-the-worker-copies) and passes the result to every copy. Rust and Go threads share one memory, so the Rust crate and the Go engine keep one copy of each index and search it from many threads at once. You can choose among [three scoring modes](docs/full-text-search.md#scoring-modes) for BM25 statistics that differ across partitions and instances.

**Operations.** The [HTTP server](docs/http-server.md#http-server) subpath wraps an engine in a REST API with health probes, bulk NDJSON import, snapshot and restore endpoints, and task-based long operations. The [client](docs/client.md#client) subpath calls every one of those routes from a browser or from Node under the engine's method names. Its `waitForTask` returns once a long load finishes. The [React](docs/react.md#react) subpath turns the read methods into hooks that call either a client or an engine in the same page, where each hook sends one request for each distinct set of arguments. For observability, you have [events](docs/observability.md#events), [typed errors](docs/errors.md#errors), [plugins](docs/observability.md#plugins), and [memory reporting](docs/observability.md#memory-reporting). [Language modules](docs/language-support.md#language-support) cover the languages that the guide lists, including Swahili, Yoruba, Hausa, and other African languages, and outside a browser every implementation analyses text in each of them through the native core.

## Examples

| Example | What it shows |
| --- | --- |
| [Live demo](https://narsil.sondelali.com/demo) | The hosted demo works entirely in the browser, so you can try search without installing anything. |
| [Browser](packages/ts/examples/browser) | The app embeds the engine in a browser with IndexedDB persistence and Web Worker search. |
| [Server app](packages/ts/examples/server-app) | The app calls the HTTP server through the client SDK and the React hooks to load corpora as import tasks. In its Ask view, you can ask questions about those corpora. |

## Benchmarks

Because Narsil works both embedded and as a server, we benchmark it in two classes. We compare the server with Elasticsearch, OpenSearch, Qdrant, Weaviate, Typesense, and Meilisearch, and the embedded engine with the JavaScript libraries Orama and MiniSearch. [BENCHMARKS.md](BENCHMARKS.md) holds the full results, with charts for every track.

### Production search servers

<!-- BENCH:readme-servers START -->
Over HTTP, the harness scores the ranking of eight engines against the human relevance judgements of the [BEIR](https://github.com/beir-cellar/beir) SciFact and NFCorpus datasets. On the keyword track, Narsil has the highest nDCG@10 on SciFact and NFCorpus. Narsil's BM25 ranking also has the highest MAP on SciFact and the highest Recall@100, MAP, and MRR on NFCorpus. On the vector track, Narsil has the highest nDCG@10 on NFCorpus and ties for the highest on SciFact. On the hybrid track, Narsil has the highest nDCG@10 on NFCorpus, while Qdrant has the highest nDCG@10 on SciFact, at 0.7095 against Narsil's 0.7054. Narsil's BM25 nDCG@10 is 0.681 on SciFact and 0.328 on NFCorpus, against the published Anserini references of 0.679 and 0.322. [BENCHMARKS.md](BENCHMARKS.md) lists the keyword, vector, and hybrid figures for all eight engines.
<!-- BENCH:readme-servers END -->

### In-process libraries

<!-- BENCH:readme-inprocess START -->
We measure Narsil in one process against Orama and MiniSearch, giving all three the same stop words and default BM25 parameters, although each library stems English differently. On BEIR SciFact, Narsil has the highest nDCG@10 of the three. Narsil inserts text faster than both libraries at every scale that we measure. It also has the lowest median search latency of the three at every scale that we measure. Because MiniSearch has no vector search, we compare vector search against Orama alone. Narsil searches vectors faster than Orama at the same recall on SciFact and NFCorpus, although Orama inserts them faster. [BENCHMARKS.md](BENCHMARKS.md) contains the full quality, throughput, and latency tables. For the method and the steps to reproduce them, read [`benchmarks/in-process`](benchmarks/in-process).
<!-- BENCH:readme-inprocess END -->

## Documentation

| Guide | What it covers |
| --- | --- |
| [Configuration](docs/configuration.md) | Every `createNarsil` option, worker tuning, analysis rebuilds, and the tokenizer cache |
| [Indexes and documents](docs/indexes-and-documents.md) | Schemas, index management, inserts, reads, updates, removals, and batch operations |
| [Full-text search](docs/full-text-search.md) | Term queries, fuzzy matching, prefix completion, thresholds, highlighting, scoring modes, and suggestions |
| [Filters, facets, and pagination](docs/filters-facets-and-pagination.md) | Field, array, presence, and geo filters, facet counts, sorting, grouping, cursors, and pinning |
| [Vector search](docs/vector-search.md) | Vector fields, distance metrics, HNSW promotion, quantization, the native search core, and graph maintenance |
| [Hybrid search](docs/hybrid-search.md) | Reciprocal rank fusion and linear blending of text and vector rankings |
| [Geosearch](docs/geosearch.md) | Radius and polygon filters, and the two distance formulas |
| [Embedding adapters](docs/embedding-adapters.md) | Automatic embedding on insert and query, named adapters, the bundled ones, and custom ones |
| [Reranking](docs/reranking.md) | Reordering the top hits with a cross-encoder, the bundled rerank adapters, and custom ones |
| [Mastra](docs/mastra.md) | The vector store for a Mastra agent's memory and retrieval, its filters, its write limits, and its errors |
| [LangChain.js](docs/langchain.md) | The vector store and retriever for a LangChain.js app, its filters, its write limits, and its errors |
| [Persistence and durability](docs/persistence-and-durability.md) | Storage backends, the write-ahead log, checkpoints, recovery, the index lifecycle, snapshots, document exports, and indexes from an earlier release |
| [Partitions and workers](docs/partitions-and-workers.md) | Partition routing, online rebalancing, worker copies, and multi-instance invalidation |
| [Language support](docs/language-support.md) | Every language module, analysis revisions and rebuilds, and named tokenizers and stop words |
| [Container image](docs/container-image.md) | Starting a node from the published image with Docker Compose, connecting each client, keeping the data across a restart, and serving from the Rust server under a `-rust` tag |
| [HTTP server](docs/http-server.md) | Wrapping an engine in a REST API, every route it serves, and long-running tasks |
| [Cluster mode](docs/cluster.md) | Multi-node indexes: nodes and roles, etcd over TLS, node identity across restarts, replication, routed writes, distributed searches and reads, cluster health and metrics, and the calls that fail in a cluster |
| [Client](docs/client.md) | Reaching a server from a browser or Node, following a task, and the codes it raises |
| [Python client](docs/python-client.md) | Reaching a server or a cluster from Python, in blocking and async forms, and the failover rules |
| [Go client](docs/go-client.md) | Reaching a server or a cluster from Go, streaming snapshots, and the failover rules |
| [React Native](docs/react-native.md) | The engine inside an iOS or Android app, where the index lives, snapshots, memory, and errors |
| [Device sync](docs/device-sync.md) | A copy of one index on a device that searches and writes offline, the sync routes, conflicts, and the snapshot |
| [Change capture](docs/change-capture.md) | Following every insert, update, and removal on an index from a backend service, the feed, filters, and resyncs |
| [Popular query suggestions](docs/query-suggestions.md) | Whole searches that people ran and clicked, counted per person, built into a suggestions index, and the privacy trade-offs |
| [React](docs/react.md) | The hooks over a client or an engine in the page, one shared request per key, and loading a corpus from a component |
| [Observability](docs/observability.md) | Plugin hooks, engine events, and memory reporting |
| [Errors](docs/errors.md) | The codes you handle most often, and the three sets that `NarsilError.code` covers |

The guides show the TypeScript API. The [Rust crate](packages/rust/README.md), the [Python package](packages/python-engine/README.md), and the [Go engine](packages/go/engine/README.md) take the same settings and parameters, and each README lists where that implementation differs.

## Distribution status

The multi-node cluster mode under `@delali/narsil/distribution` connects its nodes over TCP with mTLS or over gRPC, and over an in-process transport in tests. A node with a durability directory keeps its id there across restarts, and the etcd coordinator connects over TLS with a user and a password. A node that the HTTP server fronts reports the health of the cluster and the node's Prometheus metrics. The [cluster guide](docs/cluster.md) covers each of these, and [`packages/spec/distribution`](packages/spec/distribution) specifies the design.

## Runtime support

| Runtime | Concurrency | Persistence | Invalidation |
| --- | --- | --- | --- |
| Node.js | `worker_threads` | Filesystem | Adapter-based |
| Bun | `worker_threads` | Filesystem | Adapter-based |
| Deno | Web Workers | Filesystem | BroadcastChannel |
| Browser | Web Workers | IndexedDB | BroadcastChannel |
| Rust 1.88 or later | Threads that share one copy of each index | Filesystem | None |
| Python 3.11 or later | Threads that share one copy of each index, with the interpreter lock released during each call | Filesystem | None |
| Go 1.26 or later | Goroutines that share one copy of each index | Filesystem | None |

## License

Apache-2.0
