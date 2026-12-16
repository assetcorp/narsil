## 0.5.2 (2026-12-16)

### 🚀 Features

- **ts:** support per-index embedding lengths and reuse cluster query embeddings ([65ee45942](https://github.com/assetcorp/narsil/commit/65ee45942))

### 🩹 Fixes

- **cluster:** stop recovery when allocation uses stale membership ([2fb0afb1e](https://github.com/assetcorp/narsil/commit/2fb0afb1e))
- **cluster:** check data node membership again after allocation conflicts ([741577d79](https://github.com/assetcorp/narsil/commit/741577d79))
- **cluster:** discard stale allocations and reject failed copy checks ([d028f3878](https://github.com/assetcorp/narsil/commit/d028f3878))
- **cluster:** verify the primary before removing the last offline replica ([672586559](https://github.com/assetcorp/narsil/commit/672586559))
- **embeddings:** limit batch call failures to the submitted documents ([2c7d86886](https://github.com/assetcorp/narsil/commit/2c7d86886))
- **ts:** keep the requested index identity across merged retries and read holds ([8db27ca56](https://github.com/assetcorp/narsil/commit/8db27ca56))
- **cluster:** bind searches to the index UUID and cancel embeddings on shutdown ([134d9edbd](https://github.com/assetcorp/narsil/commit/134d9edbd))
- **ts:** preserve index validation errors for missing embedding adapters ([748783de5](https://github.com/assetcorp/narsil/commit/748783de5))
- **cluster:** bind search and preflight to the requested index generation ([36d14e541](https://github.com/assetcorp/narsil/commit/36d14e541))

### 🔥 Performance

- **ts:** check adapter replacements against per-name length bounds ([9043df458](https://github.com/assetcorp/narsil/commit/9043df458))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.5.1 (2026-12-13)

### 🩹 Fixes

- **search:** reuse the engine cancellation signal on Worklets ([3ec8950a](https://github.com/assetcorp/narsil/commit/3ec8950a))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.5.0 (2026-12-13)

### 🚀 Features

- **search:** serve multi-search on Rust clusters and React Native ([c54c29c9](https://github.com/assetcorp/narsil/commit/c54c29c9))
- **search:** share native ranking across engines and merge distributed groups ([c21c7a5e](https://github.com/assetcorp/narsil/commit/c21c7a5e))
- **search:** search multiple indexes independently or as one ranking ([afea7f9d](https://github.com/assetcorp/narsil/commit/afea7f9d))

### 🩹 Fixes

- **search:** enforce access filters on pins and retain documents through reranking ([ecf37de2](https://github.com/assetcorp/narsil/commit/ecf37de2))
- **search:** count merged hits in the core and verify each vector field ([20e7b209](https://github.com/assetcorp/narsil/commit/20e7b209))

### 🔥 Performance

- **search:** isolate merged page selection from single-index queries ([95770d19](https://github.com/assetcorp/narsil/commit/95770d19))
- **search:** bound merged page selection when scores tie ([ccb243bf](https://github.com/assetcorp/narsil/commit/ccb243bf))
- **search:** reduce partition counts without repeating query analysis ([bb6b2c56](https://github.com/assetcorp/narsil/commit/bb6b2c56))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.4.10 (2026-12-12)

### 🩹 Fixes

- **cluster:** retry a write within the window when a router's lagging view shows its partition unassigned ([882f6344](https://github.com/assetcorp/narsil/commit/882f6344))
- **react-native:** reserve 16 MiB vector blocks in a 32-bit app ([cbad6322](https://github.com/assetcorp/narsil/commit/cbad6322))
- **react-native:** size vector field reservations to a 32-bit app's address space ([9b1d5477](https://github.com/assetcorp/narsil/commit/9b1d5477))

### 🔥 Performance

- **cluster:** read the live allocation only after a write's partition shows no primary in the router's cache ([3a698693](https://github.com/assetcorp/narsil/commit/3a698693))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.4.9 (2026-12-09)

### 🩹 Fixes

- **ts:** export real functions from lazy browser chunks so Turbopack bundles can call them ([0b9033aa](https://github.com/assetcorp/narsil/commit/0b9033aa))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.4.8 (2026-12-09)

### 🩹 Fixes

- **ts:** shrink a browser vector field's cap as hnsw m grows so its reservation fits one budget ([5c7e6be0](https://github.com/assetcorp/narsil/commit/5c7e6be0))
- **ts:** cap a vector block's shared WebAssembly memory at the block's full size ([895a27aa](https://github.com/assetcorp/narsil/commit/895a27aa))
- **ts:** restore vector index snapshots in every browser ([0fe2293e](https://github.com/assetcorp/narsil/commit/0fe2293e))
- **demo:** page large saved indexes and open the map for geographic indexes ([a506bed4](https://github.com/assetcorp/narsil/commit/a506bed4))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.4.7 (2026-12-04)

### 🚀 Features

- **ts:** match folded words through the native core on Node and phones ([87ace15e](https://github.com/assetcorp/narsil/commit/87ace15e))
- **native:** highlight marked words that a query typed without marks matches ([da332b40](https://github.com/assetcorp/narsil/commit/da332b40))
- **native:** fold spellings and report which languages fold ([a555f35d](https://github.com/assetcorp/narsil/commit/a555f35d))
- **ts:** fold phrases, highlights, and partial words ([fcfb01ce](https://github.com/assetcorp/narsil/commit/fcfb01ce))
- **ts:** store and change the foldMarks setting without a rebuild ([46c63af1](https://github.com/assetcorp/narsil/commit/46c63af1))
- **ts:** match queries typed without marks against marked words ([ed641b6e](https://github.com/assetcorp/narsil/commit/ed641b6e))
- **embeddings-transformers:** pool a text at its last token for models such as Qwen3-Embedding ([e9025274](https://github.com/assetcorp/narsil/commit/e9025274))

### 🩹 Fixes

- **cluster:** confirm feed settings before refusing a request ([65c4c348](https://github.com/assetcorp/narsil/commit/65c4c348))
- **cluster:** close pending etcd proxy tunnels at shutdown ([722b4d7e](https://github.com/assetcorp/narsil/commit/722b4d7e))
- **cluster:** close pending etcd connections and verify recorded disk wipes ([311f9cfb](https://github.com/assetcorp/narsil/commit/311f9cfb))
- **cluster:** verify failover copies and close etcd authentication calls ([5b1e90e2](https://github.com/assetcorp/narsil/commit/5b1e90e2))
- **cluster:** drain etcd calls and recover seeded fault campaigns ([340b5c9e](https://github.com/assetcorp/narsil/commit/340b5c9e))
- **sync:** reconcile snapshot adoption and recover interrupted replay ([c41887b3](https://github.com/assetcorp/narsil/commit/c41887b3))
- **sync:** preserve newer feed edits on refusal and reuse durable batches ([bc6c537a](https://github.com/assetcorp/narsil/commit/bc6c537a))
- **sync:** check snapshot analysis early and preserve deferred edits on restart ([acd2e156](https://github.com/assetcorp/narsil/commit/acd2e156))
- **sync:** recognise completed snapshots without changing the device stores ([313c7057](https://github.com/assetcorp/narsil/commit/313c7057))
- **sync:** compact deferred feed entries and discard malformed snapshots ([35595b5f](https://github.com/assetcorp/narsil/commit/35595b5f))
- **sync:** preserve replica progress and stream phone snapshots through Nitro ([33d86455](https://github.com/assetcorp/narsil/commit/33d86455))
- **sync:** restore and resume device replicas on React Native ([317b4e22](https://github.com/assetcorp/narsil/commit/317b4e22))
- **deps:** update vulnerable dependencies and group security updates ([30775d8d](https://github.com/assetcorp/narsil/commit/30775d8d))
- **cluster:** wait for the new primary to check a demoted in-sync copy before recovery ([142c2a19](https://github.com/assetcorp/narsil/commit/142c2a19))
- **cluster:** answer the last refusal when the window closes before a write leaves the node ([dab03cbd](https://github.com/assetcorp/narsil/commit/dab03cbd))
- **cluster:** drain startup and requests before node teardown ([c4f5d006](https://github.com/assetcorp/narsil/commit/c4f5d006))
- **cluster:** cancel retry reads and timers during shutdown ([0ea6adec](https://github.com/assetcorp/narsil/commit/0ea6adec))
- **server:** start a cluster node's shutdown before the drain and stop the engine only after it ([41dad8c5](https://github.com/assetcorp/narsil/commit/41dad8c5))
- **cluster:** end forward waits and handover holds as soon as a node starts to shut down ([8927bf02](https://github.com/assetcorp/narsil/commit/8927bf02))
- **ts:** add and mark nothing through a fold that holds no code point ([0ff08a2f](https://github.com/assetcorp/narsil/commit/0ff08a2f))
- **cluster:** enforce lead handover holds and validate acknowledgements ([253d22f9](https://github.com/assetcorp/narsil/commit/253d22f9))
- **cluster:** hand a partition's lead to an in-sync replica only after it holds every entry of the old primary ([fae7a4b0](https://github.com/assetcorp/narsil/commit/fae7a4b0))
- **cluster:** rerun a search once when the node holding its context answers NODE_NOT_READY ([6ecc86f0](https://github.com/assetcorp/narsil/commit/6ecc86f0))
- **fault-campaign:** restart a slot that finds no etcd quorum at start, as a service supervisor would ([4d59d07b](https://github.com/assetcorp/narsil/commit/4d59d07b))
- **languages:** repair the Urdu stop words, strip the Persian ezafe hamza, and check C analysis against TypeScript for every language ([778a1896](https://github.com/assetcorp/narsil/commit/778a1896))
- **etcd:** stop renewal timers when leases close ([0c1ab8a9](https://github.com/assetcorp/narsil/commit/0c1ab8a9))
- **fault-campaign:** keep the last copy of an unassigned partition out of a wipe ([f058b13c](https://github.com/assetcorp/narsil/commit/f058b13c))
- **etcd:** renew each lease from one timer and revoke every lease that the coordinator drops ([85b835a2](https://github.com/assetcorp/narsil/commit/85b835a2))

### 🔥 Performance

- **ts:** merge synonym and folded posting lists into typed arrays ([5cfbdb2e](https://github.com/assetcorp/narsil/commit/5cfbdb2e))
- **cluster:** keep the node's start and shutdown inside its object so its calls stay fast ([7ef098ab](https://github.com/assetcorp/narsil/commit/7ef098ab))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.4.6 (2026-11-24)

### 🚀 Features

- **rust-cluster:** bootstrap primary copies from the allocation table and hold a node with a lost copy out until it fails over ([9837393b](https://github.com/assetcorp/narsil/commit/9837393b))
- **fault-campaign:** open, update, or close a needs-triage issue for each seed that fails or retires ([4884da48](https://github.com/assetcorp/narsil/commit/4884da48))
- **rust-cluster:** join a cluster and stand for controller election as a TypeScript node does ([c06befc0](https://github.com/assetcorp/narsil/commit/c06befc0))
- **ts:** close every gRPC connection past 256 as the spec requires ([2ada8b04](https://github.com/assetcorp/narsil/commit/2ada8b04))
- **rust-cluster:** join a Rust process to a cluster over the TCP and gRPC transports and etcd ([64753df9](https://github.com/assetcorp/narsil/commit/64753df9))
- **ts:** leave vector fields out of read results unless the read or the index asks for them ([e915b764](https://github.com/assetcorp/narsil/commit/e915b764))

### 🩹 Fixes

- **rust-cluster:** time each coordinator call once under its TypeScript name, as a TypeScript node does ([7545c491](https://github.com/assetcorp/narsil/commit/7545c491))
- **rust-cluster:** check a synonym replacement's index and partition count before its rules, as a TypeScript node does ([848aa99f](https://github.com/assetcorp/narsil/commit/848aa99f))
- **cluster:** refuse a forward under a moved index name with backpressure while the old copy is blocked and write it to the serving generation once the copy is gone ([d31296da](https://github.com/assetcorp/narsil/commit/d31296da))
- **cluster:** back up only the query history that the present index wrote ([367ada4e](https://github.com/assetcorp/narsil/commit/367ada4e))
- **cluster:** keep a backup job's partition count from falling when two partitions report at once ([a26a239c](https://github.com/assetcorp/narsil/commit/a26a239c))
- **cluster:** refuse a reshard purge that no running job sends or that names a generation other than a hidden one ([48db8d46](https://github.com/assetcorp/narsil/commit/48db8d46))
- **cluster:** tear down at controller start every allocation whose index was dropped while no controller ran ([046e58ae](https://github.com/assetcorp/narsil/commit/046e58ae))
- **cluster:** read the live allocation table once before refusing a read with QUERY_NO_ACTIVE_REPLICA ([bf573ab5](https://github.com/assetcorp/narsil/commit/bf573ab5))
- **durability:** return a cluster copy's failed log close to the caller and fail only that copy when a checkpoint reclaims it ([18b48d44](https://github.com/assetcorp/narsil/commit/18b48d44))
- **transport:** send no TLS server name when a gRPC peer address is an IP ([e5f55eba](https://github.com/assetcorp/narsil/commit/e5f55eba))
- **cluster:** give each write of an expired batch chunk a separate window-ended outcome ([8c557f10](https://github.com/assetcorp/narsil/commit/8c557f10))
- **cluster:** stop forwarding to fallback addresses after expiry ([9ffd2182](https://github.com/assetcorp/narsil/commit/9ffd2182))
- **cluster:** cap a carrier error's text at 4,096 bytes on a UTF-8 boundary in both nodes ([2d8e3724](https://github.com/assetcorp/narsil/commit/2d8e3724))
- **cluster-node:** count a plain PARTITION_NOT_PRIMARY as a write that did not take effect ([bdfc5edb](https://github.com/assetcorp/narsil/commit/bdfc5edb))
- **cluster-node:** refuse a reshard forward to a name that is no hidden generation, or to one this node leads no partition of, before scanning for its job ([4ceb3eb9](https://github.com/assetcorp/narsil/commit/4ceb3eb9))
- **cluster-node:** refuse a reshard forward that no running partition count change sends ([40b96553](https://github.com/assetcorp/narsil/commit/40b96553))
- **transport:** cap the text of a carrier error reply before it becomes an error message ([b1e097b5](https://github.com/assetcorp/narsil/commit/b1e097b5))
- **cluster-node:** check for a carrier error reply before decoding the answer to a read ([8e16dd67](https://github.com/assetcorp/narsil/commit/8e16dd67))
- **cluster-node:** skip a removed copy's index drop once shutdown begins, and wait at shutdown for a drop already running ([a58c3760](https://github.com/assetcorp/narsil/commit/a58c3760))
- **cluster-node:** check and reserve process memory before a failed copy's reload decodes its document segments ([8b949206](https://github.com/assetcorp/narsil/commit/8b949206))
- **write-routing:** fail only the forwarded write whose document cannot be encoded ([2d2f7706](https://github.com/assetcorp/narsil/commit/2d2f7706))
- **replication:** check a replacement's vectors, fields, and vector room before removing the stored document ([81f32d83](https://github.com/assetcorp/narsil/commit/81f32d83))
- **cluster-node:** read each catch-up feed batch from the log one batch at a time and reserve its bytes before copying it ([2e8ea7a6](https://github.com/assetcorp/narsil/commit/2e8ea7a6))
- **cluster-node:** wait for copy recovery disk work at shutdown and start none after it ([da715586](https://github.com/assetcorp/narsil/commit/da715586))
- **write-routing:** pass a write conflict from the new primary to the client after an ended term ([f38398b0](https://github.com/assetcorp/narsil/commit/f38398b0))
- **cluster-node:** refuse a partition backup, a reshard start, and a reshard block for an INITIALISING partition once a live table read confirms it ([6a972d25](https://github.com/assetcorp/narsil/commit/6a972d25))
- **cluster-node:** read the size figures of every copy through query.count everyCopy, so a replica outside the in-sync set still answers them ([6430f48c](https://github.com/assetcorp/narsil/commit/6430f48c))
- **cluster-node:** check and reserve process memory before a failed copy's reload decodes each vector file ([260fbd77](https://github.com/assetcorp/narsil/commit/260fbd77))
- **cluster-node:** fail a replica copy that cannot apply an entry or meets one that skips sequence numbers, and take no entries on a failed copy until it syncs again ([4565ecf5](https://github.com/assetcorp/narsil/commit/4565ecf5))
- **cluster-node:** ask for removal before a failed replica outside the in-sync set empties its copy, and empty or reload a failed copy only while its index keeps the UUID that it failed under ([145bab75](https://github.com/assetcorp/narsil/commit/145bab75))
- **cluster-node:** answer term_ended for a write that a failed primary copy may hold, and fail the copy when a compensation is refused ([5969e2a3](https://github.com/assetcorp/narsil/commit/5969e2a3))
- **cluster-node:** read a sync answer one batch at a time and reserve its bytes from the catch-up budget before encoding it ([359def67](https://github.com/assetcorp/narsil/commit/359def67))
- **cluster-node:** merge forwarded update fields inside the write queue, apply chained resends, and restore forwarded vectors ([b9b7d49a](https://github.com/assetcorp/narsil/commit/b9b7d49a))
- **cluster-node:** refuse reads of an INITIALISING partition and query reads of a replica outside the in-sync set once a live table read confirms it ([a818f30f](https://github.com/assetcorp/narsil/commit/a818f30f))
- **cluster-node:** report no failure for an abandoned sync, answer an error payload as the primary's error, and refuse a payload after the last sync_entries batch ([2b9b9bc1](https://github.com/assetcorp/narsil/commit/2b9b9bc1))
- **cluster-node:** bootstrap a primary again while its partition stays INITIALISING, and keep tracking the copy that a failed bootstrap prepared ([9ae2afea](https://github.com/assetcorp/narsil/commit/9ae2afea))
- **cluster:** start the controller's allocation wait at the first event so that steady node events cannot postpone a run ([d6238532](https://github.com/assetcorp/narsil/commit/d6238532))
- **cluster-node:** start a term only once every copy answers or leaves the in-sync set ([f1322796](https://github.com/assetcorp/narsil/commit/f1322796))
- **cluster-node:** answer a failed in-sync removal as REPLICATION_INSYNC_REMOVAL_FAILED unless the primary's term moved ([c69a0808](https://github.com/assetcorp/narsil/commit/c69a0808))
- **cluster-node:** size each replication batch with its previous documents and keep one term per batch ([f5b28807](https://github.com/assetcorp/narsil/commit/f5b28807))
- **durability:** keep a cluster copy's failed log close from failing every other index ([c718bdf7](https://github.com/assetcorp/narsil/commit/c718bdf7))
- **write-routing:** bound every read, poll, settlement, and send of a forwarded write by its window, and fail only the partition whose batch attempt stops ([41ea0929](https://github.com/assetcorp/narsil/commit/41ea0929))
- **write-routing:** answer an earlier term_ended refusal in place of any later refusal of the same write ([1bfc699c](https://github.com/assetcorp/narsil/commit/1bfc699c))
- **write-routing:** answer a carrier error reply to a forwarded write as an interrupted forward ([db2f1410](https://github.com/assetcorp/narsil/commit/db2f1410))
- **cluster:** start the allocation watcher's wait at the first table change so that steady changes cannot postpone a pass ([ba5e1630](https://github.com/assetcorp/narsil/commit/ba5e1630))
- **transport:** complete a stream reply once its peer leaves while the send buffer is full ([44a2e249](https://github.com/assetcorp/narsil/commit/44a2e249))
- **fault-campaign:** act only on issues that the workflow opened, and read at most 50 pages of open issues ([327bb42f](https://github.com/assetcorp/narsil/commit/327bb42f))
- **fault-campaign:** treat a faulted slot as faulted until the cluster heals, and log the table that each wipe follows ([01701d50](https://github.com/assetcorp/narsil/commit/01701d50))
- **fault-campaign:** refuse a wipe of a partition's only copy ([218d6dda](https://github.com/assetcorp/narsil/commit/218d6dda))
- **fault-campaign:** wipe a node only while its partitions keep a current copy elsewhere, and wait past the transport request timeout ([ecf3846b](https://github.com/assetcorp/narsil/commit/ecf3846b))
- **cluster:** hold a node that lost its copy out of the cluster until the controller fails that copy over ([c546cab3](https://github.com/assetcorp/narsil/commit/c546cab3))
- **fault-campaign:** retire a saved seed after three passes in a row and keep half of each budget for new seeds ([8aa456f8](https://github.com/assetcorp/narsil/commit/8aa456f8))
- **ci:** bound campaign resource names to DNS labels ([763d2300](https://github.com/assetcorp/narsil/commit/763d2300))
- **ci:** attempt every campaign cleanup after a failure ([8892ddcd](https://github.com/assetcorp/narsil/commit/8892ddcd))
- **test:** close partially allocated fault fleets ([5efe620d](https://github.com/assetcorp/narsil/commit/5efe620d))
- **ci:** preserve and supervise fault campaign replays ([9050af34](https://github.com/assetcorp/narsil/commit/9050af34))
- **test:** page cluster copies and clean up failed startup ([05e991b4](https://github.com/assetcorp/narsil/commit/05e991b4))
- **test:** honour link changes from target callbacks ([1f57a95d](https://github.com/assetcorp/narsil/commit/1f57a95d))
- **test:** exercise quiet writes and drain overlapping faults ([4f18af99](https://github.com/assetcorp/narsil/commit/4f18af99))
- **fault-campaign:** let the run record that it finished so the first seed to end reports its result ([fd9c44be](https://github.com/assetcorp/narsil/commit/fd9c44be))
- **cluster:** give each gRPC dial an abort signal so a failed connect and shutdown close its socket while a draining connection finishes ([c72eb2cd](https://github.com/assetcorp/narsil/commit/c72eb2cd))
- **cluster:** share one gRPC connect and close its socket on shutdown ([921b82da](https://github.com/assetcorp/narsil/commit/921b82da))
- **cluster:** share one connect per TCP peer and close every socket on shutdown ([54c9aeca](https://github.com/assetcorp/narsil/commit/54c9aeca))
- **cluster:** set TCP_NODELAY on both ends of the TypeScript TCP transport ([33e3e163](https://github.com/assetcorp/narsil/commit/33e3e163))
- **cluster:** refuse writes to an initialising partition and keep each batch operation's retry history ([7778e85c](https://github.com/assetcorp/narsil/commit/7778e85c))
- **cluster:** retry a bootstrap report through a coordinator outage and report the cause of its failure ([f95a3cfc](https://github.com/assetcorp/narsil/commit/f95a3cfc))
- **ts:** list stored schemas only after the controller registers its watchers ([b285d3e8](https://github.com/assetcorp/narsil/commit/b285d3e8))
- **ts:** keep a synced replica from syncing again while its admission is pending ([17090fa7](https://github.com/assetcorp/narsil/commit/17090fa7))
- **ts:** skip etcd records whose name holds a slash so a cluster nested at a record directory stays out of listings and watches ([283f2ceb](https://github.com/assetcorp/narsil/commit/283f2ceb))
- **ts:** end the node, allocation, and schema prefixes with a slash so a cluster never reads a nested cluster's records ([65e243d3](https://github.com/assetcorp/narsil/commit/65e243d3))
- **ts:** preserve null vectors when restoring earlier snapshots ([7f4524bc](https://github.com/assetcorp/narsil/commit/7f4524bc))
- refuse malformed read projections and boolean index settings, and keep null vector fields ([8c14be83](https://github.com/assetcorp/narsil/commit/8c14be83))
- **cluster:** retain stored vectors for group reducers ([c30b56da](https://github.com/assetcorp/narsil/commit/c30b56da))
- **ts:** ignore projection paths inside vector fields ([e48e9a11](https://github.com/assetcorp/narsil/commit/e48e9a11))
- **server:** read a null projection member and an empty vectors parameter as absent on every document read ([4f404967](https://github.com/assetcorp/narsil/commit/4f404967))
- **server:** answer SEARCH_INVALID_FIELD for a malformed document projection in a search body ([7557b80e](https://github.com/assetcorp/narsil/commit/7557b80e))
- **cluster:** follow the spec's wire rules for catch-up batches, ping, nil values, and malformed requests ([4b2f87d7](https://github.com/assetcorp/narsil/commit/4b2f87d7))
- **ts-server:** refuse a search body whose document.vectors is not true or false before the search starts ([3652c676](https://github.com/assetcorp/narsil/commit/3652c676))

### 🔥 Performance

- **ts:** resolve a get that asks for vectors without an extra async step or a new projection object ([ae6ec0af](https://github.com/assetcorp/narsil/commit/ae6ec0af))
- **ts:** resolve a read that returns every vector field to the whole document without reading the schema ([bf2d33f6](https://github.com/assetcorp/narsil/commit/bf2d33f6))

### ❤️ Thank You

- assetcorp

## 0.4.5 (2026-11-19)

### 🔥 Performance

- **server:** serve requests on one thread per core, since the server's main thread answers no searches ([83b07763](https://github.com/assetcorp/narsil/commit/83b07763))

### ❤️ Thank You

- assetcorp

## 0.4.4 (2026-11-17)

### 🩹 Fixes

- **vector:** send request threads the graph that replaces the one they search ([e1bc29cc](https://github.com/assetcorp/narsil/commit/e1bc29cc))

### ❤️ Thank You

- assetcorp

## 0.4.3 (2026-11-17)

### 🚀 Features

- **benchmarks:** rank engines on nDCG@10 with a paired randomization test so statistical ties show ([bbced9f5](https://github.com/assetcorp/narsil/commit/bbced9f5))

### 🩹 Fixes

- **server:** hold request bodies up to a tenth of process memory by default so bulk vector imports fit ([2b33057e](https://github.com/assetcorp/narsil/commit/2b33057e))

### ❤️ Thank You

- assetcorp

## 0.4.2 (2026-11-16)

### 🚀 Features

- **container:** serve one Narsil node from environment variables in a published image ([5ae63bbb](https://github.com/assetcorp/narsil/commit/5ae63bbb))

### 🩹 Fixes

- **ts:** release decoded fields after projected reads ([48f37060](https://github.com/assetcorp/narsil/commit/48f37060))
- **ts:** cut what removals and partial-word searches allocate on a full heap ([6e79219d](https://github.com/assetcorp/narsil/commit/6e79219d))
- **persistence:** report a failed metadata or adapter file replacement as PERSISTENCE_SAVE_FAILED ([d51b3735](https://github.com/assetcorp/narsil/commit/d51b3735))
- **durability:** reclaim interrupted metadata replacements on recovery ([6778cc80](https://github.com/assetcorp/narsil/commit/6778cc80))
- **durability:** retry a Windows rename while another program holds the file so an outside reader cannot stop an index saving ([5aca97bb](https://github.com/assetcorp/narsil/commit/5aca97bb))
- **ts:** preserve queued writes when shutdown interrupts rebalancing ([563ab2a0](https://github.com/assetcorp/narsil/commit/563ab2a0))
- **ts:** fail interrupted batch documents through one shared shutdown check ([e0543d59](https://github.com/assetcorp/narsil/commit/e0543d59))
- **ts:** report every document of a batch write that shutdown interrupts ([5dffc3a5](https://github.com/assetcorp/narsil/commit/5dffc3a5))
- **persistence:** choose balanced merges and the highest removed share so checkpoints stop rewriting large segments ([991f5fdb](https://github.com/assetcorp/narsil/commit/991f5fdb))
- **server:** accept a group that names no fields, which every engine answers with one capped group ([e8dac7c1](https://github.com/assetcorp/narsil/commit/e8dac7c1))
- **server:** answer 400 with the field path to a search option of the wrong type, and read a null option as absent ([33d429b4](https://github.com/assetcorp/narsil/commit/33d429b4))
- **cluster:** mark shutdown before draining queued admissions ([5cba5969](https://github.com/assetcorp/narsil/commit/5cba5969))
- **cluster:** settle a retained admission inside the partition write queue ([cceb2b04](https://github.com/assetcorp/narsil/commit/cceb2b04))
- **server:** answer 400 to a required body that holds JSON other than an object ([3a311b6b](https://github.com/assetcorp/narsil/commit/3a311b6b))
- **cluster:** reconcile retained admissions after their cursors retire ([be2934ea](https://github.com/assetcorp/narsil/commit/be2934ea))
- **server:** close a feed whose frame declares more array elements than it holds ([b65b9fe1](https://github.com/assetcorp/narsil/commit/b65b9fe1))
- **server:** answer 400 to an optional body that holds JSON other than an object ([f57e6cc2](https://github.com/assetcorp/narsil/commit/f57e6cc2))
- **cluster:** keep a replica admitted mid-batch in every later chunk of that batch ([b5e2c9a2](https://github.com/assetcorp/narsil/commit/b5e2c9a2))
- **search:** cap and drop the single group of a query that groups by no field in every engine ([8ad608d0](https://github.com/assetcorp/narsil/commit/8ad608d0))
- **search:** respect limits when grouping without fields ([e6a7ade3](https://github.com/assetcorp/narsil/commit/e6a7ade3))
- **server:** apply search result bounds on request workers ([2e89be46](https://github.com/assetcorp/narsil/commit/2e89be46))
- **persistence:** read IndexedDB files by block and rename a moved log file only after its commit ([25e93b9a](https://github.com/assetcorp/narsil/commit/25e93b9a))
- **server:** refuse tasks whose acceptance cannot be persisted ([adaa8bbe](https://github.com/assetcorp/narsil/commit/adaa8bbe))
- **server:** preserve task snapshots across concurrent writes ([99d2301b](https://github.com/assetcorp/narsil/commit/99d2301b))
- **server:** enforce limits on grouped and faceted answers ([78ee25cb](https://github.com/assetcorp/narsil/commit/78ee25cb))
- **adapters:** preserve long timeouts and validate embedding responses ([51b60703](https://github.com/assetcorp/narsil/commit/51b60703))
- **container:** enforce access on capability discovery ([76958c29](https://github.com/assetcorp/narsil/commit/76958c29))
- **server:** settle tasks before shutdown and reconcile container restarts ([06a1ec4c](https://github.com/assetcorp/narsil/commit/06a1ec4c))
- **container:** guard persisted records against unsafe files ([efb25366](https://github.com/assetcorp/narsil/commit/efb25366))
- **server:** bound default pages by configured limits ([af5a3ffb](https://github.com/assetcorp/narsil/commit/af5a3ffb))
- **durability:** settle queued metadata writes after in-flight checkpoints at shutdown ([1264d512](https://github.com/assetcorp/narsil/commit/1264d512))
- **durability:** finish queued metadata writes before shutdown returns ([4fc730d4](https://github.com/assetcorp/narsil/commit/4fc730d4))
- **persistence:** reject invalid IndexedDB records and lost connections ([7566bb09](https://github.com/assetcorp/narsil/commit/7566bb09))
- **persistence:** store the first log bytes under the file key and treat a browser-closed IndexedDB connection as replaced ([5bce5c88](https://github.com/assetcorp/narsil/commit/5bce5c88))
- **persistence:** give IndexedDB the write-ahead log and save snapshot indexes on shutdown ([87f5ba53](https://github.com/assetcorp/narsil/commit/87f5ba53))
- **etcd:** refuse a call that reaches no etcd endpoint with COORDINATOR_UNAVAILABLE ([192425d6](https://github.com/assetcorp/narsil/commit/192425d6))
- **cluster:** load every index into the routing views at start so searches survive a coordinator outage ([6a093053](https://github.com/assetcorp/narsil/commit/6a093053))
- **cluster:** answer outcome unknown when a resent insert cannot read the stored copy ([9c19636b](https://github.com/assetcorp/narsil/commit/9c19636b))
- **server:** hold the close drain until the wall clock passes its deadline ([f3f04e86](https://github.com/assetcorp/narsil/commit/f3f04e86))
- **server:** wait briefly for request threads to acknowledge close before counting them as blocked ([e1f207a1](https://github.com/assetcorp/narsil/commit/e1f207a1))
- **server:** await abandoned connections through the close deadline ([b95402bb](https://github.com/assetcorp/narsil/commit/b95402bb))
- **server:** drain admitted requests across startup and thread retirement ([8cb4847a](https://github.com/assetcorp/narsil/commit/8cb4847a))
- **server:** refuse new requests on a draining request thread only while the server closes ([17a5968b](https://github.com/assetcorp/narsil/commit/17a5968b))
- **server:** drain admitted responses before closing connections ([d5aaa0c8](https://github.com/assetcorp/narsil/commit/d5aaa0c8))
- **cluster:** log the refused connection when bootstrap fails against a dead primary over TCP ([a922aee5](https://github.com/assetcorp/narsil/commit/a922aee5))
- **server:** close kept-alive connections when the server closes ([ac515a83](https://github.com/assetcorp/narsil/commit/ac515a83))

### ❤️ Thank You

- assetcorp

## 0.4.1 (2026-11-14)

### 🩹 Fixes

- **server:** preserve the published version in application bundles ([5ddc72fa](https://github.com/assetcorp/narsil/commit/5ddc72fa))
- **suggestions:** copy adapter buffers before transferring history ([a677a99f](https://github.com/assetcorp/narsil/commit/a677a99f))
- answer query suggestions, cluster health, grouping, and /version correctly ([7511228b](https://github.com/assetcorp/narsil/commit/7511228b))

### ❤️ Thank You

- assetcorp

## 0.4.0 (2026-11-13)

### 🚀 Features

- **persistence:** share one rewrite budget across a checkpoint and add durability.rewriteBytesPerCheckpoint ([0cb0f00f](https://github.com/assetcorp/narsil/commit/0cb0f00f))
- **cluster:** report saved and log sizes over the read copy and over every copy ([5bb1613f](https://github.com/assetcorp/narsil/commit/5bb1613f))
- **persistence:** report the saved size of closed indexes and of snapshot storage ([856d5e1b](https://github.com/assetcorp/narsil/commit/856d5e1b))
- **persistence:** report saved and log sizes, and rewrite segments past a 0.2 removed share ([80670e45](https://github.com/assetcorp/narsil/commit/80670e45))
- **ts:** capture each index's changes and serve them through the engine, the server feed, and the client ([b4c40949](https://github.com/assetcorp/narsil/commit/b4c40949))
- **native:** find exact terms of in-memory frozen segments through a hash table and raise the core ABI to 51 ([44271b6f](https://github.com/assetcorp/narsil/commit/44271b6f))
- **native:** export the case fold that pattern tests use ([98c897cf](https://github.com/assetcorp/narsil/commit/98c897cf))
- **native:** export the case fold that pattern tests use ([dc5b7db6](https://github.com/assetcorp/narsil/commit/dc5b7db6))
- **go:** bind every core header and give rebalance tests the partition limit they need ([2cfbf308](https://github.com/assetcorp/narsil/commit/2cfbf308))
- **go:** add the in-process Go engine module ([4153a333](https://github.com/assetcorp/narsil/commit/4153a333))
- **rust:** add the delali-narsil crate with the engine written against the native core ([7b5f30f6](https://github.com/assetcorp/narsil/commit/7b5f30f6))
- **native:** expose the new core operations to Node and React Native ([8ffa4f08](https://github.com/assetcorp/narsil/commit/8ffa4f08))
- **core:** read paged segments and search disk vectors in the core ([53980766](https://github.com/assetcorp/narsil/commit/53980766))
- **core:** expand queries and match phrases, highlights, and suggestions in the core ([042ba589](https://github.com/assetcorp/narsil/commit/042ba589))
- **core:** write, remove, and merge growing segments in the core ([c763596a](https://github.com/assetcorp/narsil/commit/c763596a))
- **core:** evaluate filters, facets, sort orders, and stored values in the core ([7c6c344a](https://github.com/assetcorp/narsil/commit/7c6c344a))
- **clients:** encode non-finite hit scores in HTTP and the Python and Go clients ([59372fd1](https://github.com/assetcorp/narsil/commit/59372fd1))
- **core:** fuse, merge, group, pin, and page results in the core ([faea7628](https://github.com/assetcorp/narsil/commit/faea7628))
- **engine:** answer each search from one pinned index state ([d8155895](https://github.com/assetcorp/narsil/commit/d8155895))
- **vector:** admit only pinned vectors and score 4-bit codes with AVX2 ([8c4eb8ec](https://github.com/assetcorp/narsil/commit/8c4eb8ec))
- **analysis:** analyse text in the core with packed token output and new language revisions ([48a10177](https://github.com/assetcorp/narsil/commit/48a10177))
- **server:** report the device sync state of an index through GET /indexes/{name}/sync ([4ffb61ba](https://github.com/assetcorp/narsil/commit/4ffb61ba))
- **examples:** let a tester try most of Narsil's features in both example apps ([9d58cad9](https://github.com/assetcorp/narsil/commit/9d58cad9))
- **query-suggestions:** suggest the searches that many people run ([5c5afa30](https://github.com/assetcorp/narsil/commit/5c5afa30))
- **native:** score keyword search in the C core and add rows in Score Arithmetic order in TypeScript ([1d46e0ef](https://github.com/assetcorp/narsil/commit/1d46e0ef))
- **native:** compute ln and trigonometry with fdlibm in the core and TypeScript, and load radius code on first use ([37185a03](https://github.com/assetcorp/narsil/commit/37185a03))
- **sync:** keep an index on a device in step with a server through device sync ([1e00a729](https://github.com/assetcorp/narsil/commit/1e00a729))
- **conformance:** check text searches against an independent BM25 oracle and refuse compressed vector files and backup manifests ([2ea38bc6](https://github.com/assetcorp/narsil/commit/2ea38bc6))
- **conformance:** cover every optional key and alternative form, and record vector fields in index metadata ([ede0f948](https://github.com/assetcorp/narsil/commit/ede0f948))
- **conformance:** add the sample files, damaged files, and earlier-release files with the read and write checks ([d4f44127](https://github.com/assetcorp/narsil/commit/d4f44127))
- **clients:** add generated Python and Go clients that fail over safely between nodes ([4ec014e6](https://github.com/assetcorp/narsil/commit/4ec014e6))
- **native:** analyse text for every language module in the C core ([7b8c7c90](https://github.com/assetcorp/narsil/commit/7b8c7c90))
- **react-native:** run the engine on the app's JS runtime and keep Worklets as an opt-in ([5ed92ea8](https://github.com/assetcorp/narsil/commit/5ed92ea8))
- **persistence:** claim a backup store's key prefix with an atomic save-if-absent ([0bcf5c6d](https://github.com/assetcorp/narsil/commit/0bcf5c6d))
- **react-native:** run Narsil inside iOS and Android apps with durable files and a memory write block ([46ca9f7d](https://github.com/assetcorp/narsil/commit/46ca9f7d))
- **distribution:** back up a cluster index to an object store and restore it onto a cluster of any size ([9b9f5b46](https://github.com/assetcorp/narsil/commit/9b9f5b46))
- **storage:** search an index larger than memory from its files on disk ([9f0cf9bf](https://github.com/assetcorp/narsil/commit/9f0cf9bf))
- **server:** publish an OpenAPI description of the HTTP API ([0867beba](https://github.com/assetcorp/narsil/commit/0867beba))
- **cluster:** change a live index's analysis across a cluster under one generation ([d5f28d38](https://github.com/assetcorp/narsil/commit/d5f28d38))
- **engine:** change a live index's language, stop words, or tokeniser ([35cfdf6a](https://github.com/assetcorp/narsil/commit/35cfdf6a))
- **search:** tune BM25 k1 and b per field, per search, and on a live index ([f9c3c16b](https://github.com/assetcorp/narsil/commit/f9c3c16b))
- **search:** match quoted phrases in full-text queries ([361aa663](https://github.com/assetcorp/narsil/commit/361aa663))
- **ts:** add synonym sets to indexes, the HTTP server, the client, and the cluster ([434a46a4](https://github.com/assetcorp/narsil/commit/434a46a4))
- **ts:** carry the details of a refused forwarded write back to the client ([58bb24c4](https://github.com/assetcorp/narsil/commit/58bb24c4))
- **ts:** refuse inserts and updates whose documents would pass a node's bound on write bytes in flight ([d8a8d0ca](https://github.com/assetcorp/narsil/commit/d8a8d0ca))
- **ts:** refuse inserts and updates to an index while a node holding a copy is past its memory limit ([aad15d22](https://github.com/assetcorp/narsil/commit/aad15d22))
- **ts:** match an eq test on a pattern field within a typo tolerance ([5dd083cd](https://github.com/assetcorp/narsil/commit/5dd083cd))
- **ts:** add wildcard and regex tests to pattern fields ([a842e565](https://github.com/assetcorp/narsil/commit/a842e565))
- **ts:** highlight words matched inside partial string fields ([5d1e6a01](https://github.com/assetcorp/narsil/commit/5d1e6a01))
- **ts:** add partial-word search for partial string fields ([f9d09501](https://github.com/assetcorp/narsil/commit/f9d09501))
- **ts:** integrate request size guard into node registration ([54c493ab](https://github.com/assetcorp/narsil/commit/54c493ab))
- **ts:** refuse etcd writes above the request size limit ([c209bbb7](https://github.com/assetcorp/narsil/commit/c209bbb7))
- **ts:** cap index configuration at 16 MiB ([106ff997](https://github.com/assetcorp/narsil/commit/106ff997))
- **ts:** tag dates, bytes, and non-finite numbers in document exports ([5e9447c6](https://github.com/assetcorp/narsil/commit/5e9447c6))
- **ts:** spool replica copies to disk and accept event handlers ([569ddda4](https://github.com/assetcorp/narsil/commit/569ddda4))
- **ts:** stream snapshot archives and add document export and import ([39a66e90](https://github.com/assetcorp/narsil/commit/39a66e90))
- **ts:** answer enum prefix and suffix filters from an index ([40a67dd2](https://github.com/assetcorp/narsil/commit/40a67dd2))
- **ts:** answer every filter from an index and refuse the rest ([ed9cef30](https://github.com/assetcorp/narsil/commit/ed9cef30))
- **ts:** add pattern search for contains and caseFold filters ([65564e6b](https://github.com/assetcorp/narsil/commit/65564e6b))
- **ts:** emit write event and let React hooks read an engine ([46a9c468](https://github.com/assetcorp/narsil/commit/46a9c468))
- **ts:** cap documents per partition on cluster nodes ([eb4352be](https://github.com/assetcorp/narsil/commit/eb4352be))
- **ts:** defer embedding adapter binding on replica index creation ([2aa28dd4](https://github.com/assetcorp/narsil/commit/2aa28dd4))
- **ts:** replicate index settings through cluster metadata ([f68ddcf6](https://github.com/assetcorp/narsil/commit/f68ddcf6))
- **ts:** add verbatim type, text range filters, and value limit ([19edfb9c](https://github.com/assetcorp/narsil/commit/19edfb9c))

### 🩹 Fixes

- **ts:** retain admission counts across overlapping request threads ([d61574b3](https://github.com/assetcorp/narsil/commit/d61574b3))
- **ts:** cap the hung request threads left running and prove that a retired thread takes no new connection ([dcd4cb5d](https://github.com/assetcorp/narsil/commit/dcd4cb5d))
- **ts:** replace a hung request thread without stopping it, and let workers config set the silence limits ([3f9e58b6](https://github.com/assetcorp/narsil/commit/3f9e58b6))
- **workers:** preserve the first shutdown acknowledgement ([47e9bf58](https://github.com/assetcorp/narsil/commit/47e9bf58))
- **workers:** keep draining threads referenced until acknowledgement ([1f8c35f1](https://github.com/assetcorp/narsil/commit/1f8c35f1))
- **workers:** preserve the silence deadline during shutdown ([07e48918](https://github.com/assetcorp/narsil/commit/07e48918))
- **server:** wait for retired request threads when closing ([4cd57a1b](https://github.com/assetcorp/narsil/commit/4cd57a1b))
- **server:** retain request budgets while threads drain ([50e80103](https://github.com/assetcorp/narsil/commit/50e80103))
- **ts:** keep busy request threads alive and drain their requests when a thread leaves ([0616100c](https://github.com/assetcorp/narsil/commit/0616100c))
- **memory:** refuse every later document of a batch once memory fills part of the way through ([13fbdbfb](https://github.com/assetcorp/narsil/commit/13fbdbfb))
- **memory:** refresh and recheck pressure before applying writes ([a7ca8335](https://github.com/assetcorp/narsil/commit/a7ca8335))
- **memory:** preserve resident fallback for invalid process status ([cbd94060](https://github.com/assetcorp/narsil/commit/cbd94060))
- **memory:** count only memory that no file backs in the process figure ([0cf8f065](https://github.com/assetcorp/narsil/commit/0cf8f065))
- **ts:** make repeated shutdown calls wait for cleanup ([02af95dc](https://github.com/assetcorp/narsil/commit/02af95dc))
- **ts:** wait for a running analysis rebuild before shutdown closes durability ([b9e596f9](https://github.com/assetcorp/narsil/commit/b9e596f9))
- **ts:** skip a log flush that covers no new bytes and keep a failed sync fatal ([2a566170](https://github.com/assetcorp/narsil/commit/2a566170))
- **docker:** copy the pnpm patch files into every image that installs the workspace ([47957750](https://github.com/assetcorp/narsil/commit/47957750))
- **ts:** scope vector disposal waits to their index ([6e72c6e8](https://github.com/assetcorp/narsil/commit/6e72c6e8))
- **ts:** retain vector disposals across manager replacement ([dd3be6ee](https://github.com/assetcorp/narsil/commit/dd3be6ee))
- **ts:** await retired vector loads through index disposal ([158e17bd](https://github.com/assetcorp/narsil/commit/158e17bd))
- **ts:** wait for a cancelled cold vector load before dispose resolves ([9d4096e5](https://github.com/assetcorp/narsil/commit/9d4096e5))
- **rerank:** preserve adapter failures across index changes ([61d149c3](https://github.com/assetcorp/narsil/commit/61d149c3))
- **cluster:** write and delete a node's registration and start-time record together, and admit a replica only while its registration exists and its heartbeat holds ([07373b8f](https://github.com/assetcorp/narsil/commit/07373b8f))
- **cluster:** check a replica's start time inside the allocation write and resync a replica that leaves the feed ([f54455ea](https://github.com/assetcorp/narsil/commit/f54455ea))
- **cluster:** prove a replica's position before every admission and fence the request on its registration start time ([4995128a](https://github.com/assetcorp/narsil/commit/4995128a))
- **cluster:** send an in-sync admission only once the replica proves its position after the version that the request carries ([10ac3328](https://github.com/assetcorp/narsil/commit/10ac3328))
- **cluster:** raise the in-sync version when a node leaves a partition's replicas ([46dacac6](https://github.com/assetcorp/narsil/commit/46dacac6))
- **cluster:** keep fencing an unanswered admission after its replica leaves the assignment and refuse an undecodable sync request as invalid ([38740fb8](https://github.com/assetcorp/narsil/commit/38740fb8))
- **cluster:** import the removed-replica filter from its catch-up module in the out-of-step removal ([b6afe3c8](https://github.com/assetcorp/narsil/commit/b6afe3c8))
- **cluster:** fence an unanswered admission with a removal before acknowledging a write the replica missed ([2fa131a3](https://github.com/assetcorp/narsil/commit/2fa131a3))
- **cluster:** fence late sync reports and late in-sync admissions ([1d00bbb3](https://github.com/assetcorp/narsil/commit/1d00bbb3))
- **cluster:** keep the admission generation a copy held before its term-start request went out ([8f3523da](https://github.com/assetcorp/narsil/commit/8f3523da))
- **cluster:** send no out-of-step removal after a close, an expired try, or a readmission since the term-start failure ([e6e551e6](https://github.com/assetcorp/narsil/commit/e6e551e6))
- **ts:** embed a retried batch before running the hooks that its stale document failures deferred ([00d34ff9](https://github.com/assetcorp/narsil/commit/00d34ff9))
- **ts:** embed a batch document again when the pass that refused it no longer fits the restored index ([0b38c3a7](https://github.com/assetcorp/narsil/commit/0b38c3a7))
- **ts:** store each write with the vectors that the adapter and mappings of its restored index produce, and count only interrupted embedding calls toward WORKER_BUSY ([be255c8d](https://github.com/assetcorp/narsil/commit/be255c8d))
- **cluster:** keep the newest term's out-of-step removal and stop it once the index closes ([dca03749](https://github.com/assetcorp/narsil/commit/dca03749))
- **cluster:** keep asking the controller to remove an out-of-step copy until it accepts or the term ends ([5acd911d](https://github.com/assetcorp/narsil/commit/5acd911d))
- **cluster:** note the admission generation before the pump's fallback allocation read too ([ccd5cfa5](https://github.com/assetcorp/narsil/commit/ccd5cfa5))
- **cluster:** drop an admitted replica from the write targets once a live read that began after its admission reply leaves it out of the in-sync set ([2131886e](https://github.com/assetcorp/narsil/commit/2131886e))
- **ts:** run plugin hooks where they ran before the index release and refuse a restore from a rebalance hook ([9f6fb203](https://github.com/assetcorp/narsil/commit/9f6fb203))
- **cluster:** keep a replica readmitted during its write-path removal among the write targets once the removal reply arrives ([21b87935](https://github.com/assetcorp/narsil/commit/21b87935))
- **ts:** count only rerank calls that a restore interrupted toward the WORKER_BUSY refusal ([bbff7d19](https://github.com/assetcorp/narsil/commit/bbff7d19))
- **cluster:** keep a readmitted replica in the write targets when the reply to an earlier withdrawal arrives during its admission ([1351eaf2](https://github.com/assetcorp/narsil/commit/1351eaf2))
- **ts:** release the index around embedding and rerank callbacks and rerun a query that a restore replaced ([690db0e0](https://github.com/assetcorp/narsil/commit/690db0e0))
- **cluster:** withdraw an admission whose reply never came once the controller applies it ([63a73630](https://github.com/assetcorp/narsil/commit/63a73630))
- **cluster:** drop a replica's catch-up cursor when it asks for a snapshot ([96afddb2](https://github.com/assetcorp/narsil/commit/96afddb2))
- **cluster:** keep a replica's sync session when it reports its synced position during admission ([cd775584](https://github.com/assetcorp/narsil/commit/cd775584))
- **memory:** reserve every document table that a write can allocate, including a same-size rebuild followed by a doubling ([be254c0e](https://github.com/assetcorp/narsil/commit/be254c0e))
- **persistence:** write the saved size into the metadata before checkpoint cleanup can fail ([1bbc1799](https://github.com/assetcorp/narsil/commit/1bbc1799))
- **memory:** reserve a same-size rebuild of a document table that holds deleted slots, and refuse change documents nested too deeply in the client ([8a9e0b27](https://github.com/assetcorp/narsil/commit/8a9e0b27))
- **persistence:** refuse a segment whose counts differ from the manifest ([9df79517](https://github.com/assetcorp/narsil/commit/9df79517))
- **persistence:** record the saved size as the manifest commits, before cleanup can fail ([026f9e4b](https://github.com/assetcorp/narsil/commit/026f9e4b))
- **changes:** read binary values as vectors only at the paths that subscribed lists, and accept a resync as the first message ([613748e3](https://github.com/assetcorp/narsil/commit/613748e3))
- **persistence:** record a restored index's saved size from the manifest that the restore staged ([9335fdc2](https://github.com/assetcorp/narsil/commit/9335fdc2))
- **memory:** reserve the next doubling of every document table before a cluster write fills the heap ([67442bf7](https://github.com/assetcorp/narsil/commit/67442bf7))
- **ts:** close a restored index's paged text files before moving its folder so a restore succeeds on Windows ([0bfa74a8](https://github.com/assetcorp/narsil/commit/0bfa74a8))
- **ts:** keep the custom token position limit beside the custom-token code and re-record the analysis fingerprints, leaving every revision alone ([e7017a89](https://github.com/assetcorp/narsil/commit/e7017a89))
- **ts:** place vectors that waited for memory once the gate admits the copy, below the promotion threshold too ([879985ae](https://github.com/assetcorp/narsil/commit/879985ae))
- **ts:** wait for the memory gate before a growth pass copies the vector graph ([00bdc894](https://github.com/assetcorp/narsil/commit/00bdc894))
- **ci:** allow the crate's publish workflow a trusted-publishing token and regenerate the OpenAPI file and clients ([1abda565](https://github.com/assetcorp/narsil/commit/1abda565))
- **ts:** place each growth pass into a copy of the vector graph and publish it once connected ([66fbcb87](https://github.com/assetcorp/narsil/commit/66fbcb87))
- **ts:** write the snapshot schema as the flat map of field paths and rebuild its nesting on every read ([854a3bd1](https://github.com/assetcorp/narsil/commit/854a3bd1))
- **ts:** refuse a held vector insert at the store limits and roll back a durable write that fails there ([72db0c91](https://github.com/assetcorp/narsil/commit/72db0c91))
- **ts:** keep build passes out of a vector field from a checkpoint's completion pass until it copies the graph ([ddd996b2](https://github.com/assetcorp/narsil/commit/ddd996b2))
- **ts:** reconnect a vector graph before a checkpoint copies it during a build pass ([515c3ee6](https://github.com/assetcorp/narsil/commit/515c3ee6))
- **ts:** keep the writes held during a cold vector load when their replay fails ([75fc00af](https://github.com/assetcorp/narsil/commit/75fc00af))
- **ts:** keep the run reservation of the spelling that grows the write plan ([81a46450](https://github.com/assetcorp/narsil/commit/81a46450))
- **ts:** keep the code point count of every new spelling once the write plan grows past 64 ([23920ab9](https://github.com/assetcorp/narsil/commit/23920ab9))
- ⚠️  **ts:** refuse a rebalance above the default maxPartitions of one ([f19f3ef7](https://github.com/assetcorp/narsil/commit/f19f3ef7))
- **ts:** load the custom tokeniser code before a held or resumed analysis change builds ([e4dd94d7](https://github.com/assetcorp/narsil/commit/e4dd94d7))
- **cluster:** forget a dropped copy's replication positions so a reused index name resyncs from the start ([21fc2cca](https://github.com/assetcorp/narsil/commit/21fc2cca))
- **ts:** leave the shared tokenizer as it was so no language revision has to bump ([7bb133d8](https://github.com/assetcorp/narsil/commit/7bb133d8))
- **vector:** pin owner-thread searches to the writer sequence and stamp removals with 64-bit atomics ([04bbf0fb](https://github.com/assetcorp/narsil/commit/04bbf0fb))
- **ts:** keep the pending frozen removals within 64 KB while the process has no room to grow them ([bb593af2](https://github.com/assetcorp/narsil/commit/bb593af2))
- **languages:** record the current analysis revisions in the TypeScript modules, the C language data, and the conformance pin ([f2a114a1](https://github.com/assetcorp/narsil/commit/f2a114a1))
- **ts:** refuse an explicit node id without a UTF-8 form, hash routing ids as UTF-8 without allocating, and copy first native analysis records in one slice ([ddfc5a6d](https://github.com/assetcorp/narsil/commit/ddfc5a6d))
- **ts:** pass the byte order mark walk budget to the MessagePack leaf through its host ([568d7933](https://github.com/assetcorp/narsil/commit/568d7933))
- **ts:** measure memory before a React Native write once the last figure is 10 ms old ([f1de1d99](https://github.com/assetcorp/narsil/commit/f1de1d99))
- **ts:** bump the language revisions that the packed analysis change moved ([28d2431a](https://github.com/assetcorp/narsil/commit/28d2431a))
- **ts:** measure memory before a write once the last figure is 10 ms old so a small heap cannot overshoot the block ([1d21dd65](https://github.com/assetcorp/narsil/commit/1d21dd65))
- **ts:** keep every dynamic import in start-up code so a Vite app that awaits the engine never deadlocks ([3b16722f](https://github.com/assetcorp/narsil/commit/3b16722f))
- **ts:** import the msgpack encoder from the package so the browser build holds one copy ([2487e525](https://github.com/assetcorp/narsil/commit/2487e525))
- **examples:** isolate notes spaces and recover device sync ([9d6329b9](https://github.com/assetcorp/narsil/commit/9d6329b9))
- **durability:** keep acknowledged writes through rebalance, checkpoints, and recovery ([daa77ead](https://github.com/assetcorp/narsil/commit/daa77ead))
- **sync:** restore vector fields on the device from feed entries and queued writes ([9e201745](https://github.com/assetcorp/narsil/commit/9e201745))
- **durability:** drop partitions beyond the partition count from each checkpoint, so a merge leaves no duplicate documents ([b307c1d8](https://github.com/assetcorp/narsil/commit/b307c1d8))
- **native:** repair lone surrogates in every term and score synonym groups and field runs in Score Arithmetic order ([fe35f787](https://github.com/assetcorp/narsil/commit/fe35f787))
- **openapi:** inline the suggestions build status so a generated Go client compiles beside TaskStatus ([2e110e84](https://github.com/assetcorp/narsil/commit/2e110e84))
- **vector:** keep a repair-pass link that the host anchored, so that no node is reachable only from another file ([907e1edf](https://github.com/assetcorp/narsil/commit/907e1edf))
- **server:** pin uWebSockets.js v20.70.0 for upstream fix fe7c01a477 so a feed upgraded on a kept-alive connection closes with 4401 ([da7aa468](https://github.com/assetcorp/narsil/commit/da7aa468))
- **sync:** keep the device sync entry off the engine so the query code keeps its chunk ([3bf9d858](https://github.com/assetcorp/narsil/commit/3bf9d858))
- **etcd:** own each watch stream so no watch error escapes and shutdown waits for every watch ([43b19209](https://github.com/assetcorp/narsil/commit/43b19209))
- **geo:** cover radius tests with the host's maths and check hostile edges against a scan of every point ([a80bd312](https://github.com/assetcorp/narsil/commit/a80bd312))
- **react-native:** send batches as JSON parts, catch every engine-runtime error, and refuse a batch that is not a list ([039b6075](https://github.com/assetcorp/narsil/commit/039b6075))
- **react-native:** keep import.meta out of phone bundles and give the bare example codegen and the Hermes compiler ([3fdbc875](https://github.com/assetcorp/narsil/commit/3fdbc875))
- **build:** keep memory guards out of browser chunks and patch tsup and Metro for the type build and Bundle Mode ([1548773e](https://github.com/assetcorp/narsil/commit/1548773e))
- **memory:** resume writes after a drop or remove frees memory ([49bc478d](https://github.com/assetcorp/narsil/commit/49bc478d))
- **persistence:** retry every object store request and delete only the object version that the adapter read ([dae67ae9](https://github.com/assetcorp/narsil/commit/dae67ae9))
- **storage:** replay delete records without loading the surface table, read the graph walk ahead, and let writes wait for a starting rebalance ([526dd55b](https://github.com/assetcorp/narsil/commit/526dd55b))
- **vector:** build the same search graph from the same data, and keep Publish's memory test on Node 24 ([981c7612](https://github.com/assetcorp/narsil/commit/981c7612))
- **storage:** check id order and removal entries, charge restores for what segments hold in memory, read opening sections ahead, and restore the public benchmarks ([bc05cddf](https://github.com/assetcorp/narsil/commit/bc05cddf))
- **storage:** check vector pages, keep files that segments still read, and reuse read cache file numbers safely ([ff1d95ae](https://github.com/assetcorp/narsil/commit/ff1d95ae))
- **workers:** keep worker copies of other indexes when a named analysis setting has no bootstrap module and release a replaced name's synonym set ([a73d03e2](https://github.com/assetcorp/narsil/commit/a73d03e2))
- **server:** keep a stalled search on its request thread until it overruns twice ([8efa46a6](https://github.com/assetcorp/narsil/commit/8efa46a6))
- **cluster:** let a read follow the index name across a partition count change and admit a copy after its snapshot ([941334e3](https://github.com/assetcorp/narsil/commit/941334e3))
- **cluster:** keep a refused copy out of the in-sync set and let synonym sets follow a partition count change ([2933452c](https://github.com/assetcorp/narsil/commit/2933452c))
- **search:** check for phrase code before the query function ([09ff4168](https://github.com/assetcorp/narsil/commit/09ff4168))
- **client:** try a read once more after every address fails ([bf7fab57](https://github.com/assetcorp/narsil/commit/bf7fab57))
- **search:** load phrase code on the first quoted query ([9a5a6c31](https://github.com/assetcorp/narsil/commit/9a5a6c31))
- **analysis:** order custom tokeniser positions outside the shared tokeniser ([4f71d2ff](https://github.com/assetcorp/narsil/commit/4f71d2ff))
- **vector:** speed up the 2-bit WebAssembly query kernel to pay for the osq2 depth ([4b0be5af](https://github.com/assetcorp/narsil/commit/4b0be5af))
- **vector:** raise osq2 depth at 768 to 1,023 dimensions and speed up coarse-code kernels ([4a514242](https://github.com/assetcorp/narsil/commit/4a514242))
- **test:** stop the burst test stalling its client into a closed connection ([c15031ab](https://github.com/assetcorp/narsil/commit/c15031ab))
- **pattern:** count typo test preparation against the work cap ([db1f06d9](https://github.com/assetcorp/narsil/commit/db1f06d9))
- **ts:** hand each request thread its long-query port before it takes a connection ([b242f8d2](https://github.com/assetcorp/narsil/commit/b242f8d2))
- **ts:** take the unplaced vectors before walking the graph, so placement between the two can't hide a vector ([7aacd6ef](https://github.com/assetcorp/narsil/commit/7aacd6ef))
- **ts:** hash the cursor binding only when a cursor is read or issued, under the search clock ([7e936d68](https://github.com/assetcorp/narsil/commit/7e936d68))
- **ts:** keep a cluster node answering reads while it blocks writes ([f1b39cf4](https://github.com/assetcorp/narsil/commit/f1b39cf4))
- **ts:** move a long search off its request thread to a long-query thread ([a0b90e46](https://github.com/assetcorp/narsil/commit/a0b90e46))
- **ts:** keep a geo insert as cheap as before the pending merge ([d7f7772a](https://github.com/assetcorp/narsil/commit/d7f7772a))
- **ts:** keep a numeric or geo index sorted under updates without a re-sort on every change ([be6a10ef](https://github.com/assetcorp/narsil/commit/be6a10ef))
- **ts:** cap the wait for a forwarded write at the 30,000 ms window ([e4d12086](https://github.com/assetcorp/narsil/commit/e4d12086))
- **ts:** keep each acknowledged write when a forward loses its reply or a primary hands over ([72e933f7](https://github.com/assetcorp/narsil/commit/72e933f7))
- **ts:** answer a search with partial results when only some partitions refuse for memory ([cb7214cf](https://github.com/assetcorp/narsil/commit/cb7214cf))
- **ts:** refuse a whole search that every copy refuses for memory, and measure answer room on committed heap ([8fd254dc](https://github.com/assetcorp/narsil/commit/8fd254dc))
- **ts:** decide a write sent again after a primary change from its write record ([e730bdfe](https://github.com/assetcorp/narsil/commit/e730bdfe))
- **ts:** let a replica that rejoins catch up after etcd drops a token or an endpoint ([c103458f](https://github.com/assetcorp/narsil/commit/c103458f))
- **ts:** fetch each cluster hit from the search context that ranked it ([e6f50ba3](https://github.com/assetcorp/narsil/commit/e6f50ba3))
- **ts:** send each answer part as a separate byte array so request threads can relay it ([0d5f73d8](https://github.com/assetcorp/narsil/commit/0d5f73d8))
- **ts:** send search, multi-get, and list answers in parts that fit in a node's memory ([12e3a8dd](https://github.com/assetcorp/narsil/commit/12e3a8dd))
- **ts:** let a server process stop cleanly while it serves searches ([3ac381f3](https://github.com/assetcorp/narsil/commit/3ac381f3))
- link each node from its nearest neighbour before connecting unreached nodes ([325b1f1a](https://github.com/assetcorp/narsil/commit/325b1f1a))
- **ts:** count the memory that other processes take against a node on Linux without a container limit ([21195ead](https://github.com/assetcorp/narsil/commit/21195ead))
- **ts:** replicate the rollback of a failed write, and answer REPLICATION_OUTCOME_UNKNOWN until every in-sync copy drops it ([e9eb801a](https://github.com/assetcorp/narsil/commit/e9eb801a))
- give every graph lock wait a deadline, and release a dead thread's entry lock ([4bd04308](https://github.com/assetcorp/narsil/commit/4bd04308))
- **ts:** retry a graph build that timed out on the lock on a backoff timer ([912f3d93](https://github.com/assetcorp/narsil/commit/912f3d93))
- **ts:** keep checkpointing the healthy partitions while one partition has failed ([c563c5a0](https://github.com/assetcorp/narsil/commit/c563c5a0))
- **ts:** restore a deposed primary inside its partition queue, and recover a failed copy without stopping the node ([e57aa4f5](https://github.com/assetcorp/narsil/commit/e57aa4f5))
- **ts:** release a stopped search worker's graph locks and bound the exclusive graph wait ([43c5cb93](https://github.com/assetcorp/narsil/commit/43c5cb93))
- **ts:** make a replica durable before it acknowledges, and commit the log once per batch ([aa3bbe36](https://github.com/assetcorp/narsil/commit/aa3bbe36))
- **ts:** bound every replication send by replicationTimeout and cancel a catch-up feed that outlives its replica ([8a45b08e](https://github.com/assetcorp/narsil/commit/8a45b08e))
- **ts:** keep a busy primary serving by yielding during batch apply and renewing its lease before it refuses a write ([a7d791fb](https://github.com/assetcorp/narsil/commit/a7d791fb))
- **vector:** connect unreached nodes once after every build pass ([38929499](https://github.com/assetcorp/narsil/commit/38929499))
- **ts:** send to a node's registered address before its node id ([5670b6fc](https://github.com/assetcorp/narsil/commit/5670b6fc))
- **ts:** retry each partition of a batch separately when the transport fails to deliver a forward ([c9ecec99](https://github.com/assetcorp/narsil/commit/c9ecec99))
- **ts:** move a partition to ACTIVE on its primary's bootstrap report alone ([17a0d654](https://github.com/assetcorp/narsil/commit/17a0d654))
- **ts:** admit to the in-sync set only a replica whose node is registered ([e39c56fe](https://github.com/assetcorp/narsil/commit/e39c56fe))
- **ts:** forget an in-sync admission once a newer allocation table leaves the replica out ([7c44dc3e](https://github.com/assetcorp/narsil/commit/7c44dc3e))
- **ts:** restart a partition that never reached ACTIVE as an empty copy when its primary fails ([c726c690](https://github.com/assetcorp/narsil/commit/c726c690))
- **ts:** skip the rollback of a remove whose document is still in place ([d5fa0bc4](https://github.com/assetcorp/narsil/commit/d5fa0bc4))
- **ts:** retry a forward refused by a primary that still holds an earlier index, backing off from 50 ms to 1 s ([d599b9c4](https://github.com/assetcorp/narsil/commit/d599b9c4))
- **ts:** carry the index uuid on allocation tables and partition requests, so a name reused by a new index never serves the dropped index's copies ([5fae15cb](https://github.com/assetcorp/narsil/commit/5fae15cb))
- **ts:** keep the newer allocation table when the watch delivers an older one ([9bfcf91c](https://github.com/assetcorp/narsil/commit/9bfcf91c))
- **ts:** apply a partition's replica entries and primary writes in one queue, and refuse a primary from an earlier term ([ffc77823](https://github.com/assetcorp/narsil/commit/ffc77823))
- **ts:** answer PARTITION_NOT_PRIMARY when a primary cannot confirm it still leads after a refusal from its local copy ([cc544ce8](https://github.com/assetcorp/narsil/commit/cc544ce8))
- **ts:** refuse writes from a primary whose registration lease may have lapsed ([ed1b7d3d](https://github.com/assetcorp/narsil/commit/ed1b7d3d))
- **vector:** remove one connection when a back-link overflows a neighbour's list ([55e0ec84](https://github.com/assetcorp/narsil/commit/55e0ec84))
- **ts:** re-score 2.6k + 22.5√k candidates under osq2 below 768 dimensions, so that widely spread vectors reach 0.95 recall@10 at the defaults ([e9672da9](https://github.com/assetcorp/narsil/commit/e9672da9))
- **vector:** place a vector in an in-memory graph at the field's query width ([b0015a6a](https://github.com/assetcorp/narsil/commit/b0015a6a))
- **vector:** place every calibrated graph with codes and keep the farthest rejected neighbour below half the limit ([601e8895](https://github.com/assetcorp/narsil/commit/601e8895))
- **ts:** refuse a new-index restore only below its smallest measured need, and collect garbage once before any refusal ([67bfa877](https://github.com/assetcorp/narsil/commit/67bfa877))
- **ts:** keep the default osq1 and osq2 re-scoring depth at 3k or more, so that no default searches shallower than main ([88d1a023](https://github.com/assetcorp/narsil/commit/88d1a023))
- **vector:** keep the farthest rejected neighbour so that a small cluster stays reachable ([ce13fca6](https://github.com/assetcorp/narsil/commit/ce13fca6))
- **vector:** place a disk vector with codes and an 8-bit query so that a disk build reads no vector file ([15df80d2](https://github.com/assetcorp/narsil/commit/15df80d2))
- **ts:** check memory before a restore creates a new index ([442472f9](https://github.com/assetcorp/narsil/commit/442472f9))
- **ts:** reopen a dropped etcd watch at once, and refuse from a deposed primary with PARTITION_NOT_PRIMARY ([3a7ad893](https://github.com/assetcorp/narsil/commit/3a7ad893))
- **ts:** bring a lagging replica back into the in-sync set while writes continue ([9d76114b](https://github.com/assetcorp/narsil/commit/9d76114b))
- **ts:** check a restore's memory on both the heap and the process side, from measured needs ([a1e6fa6b](https://github.com/assetcorp/narsil/commit/a1e6fa6b))
- **ts:** lower the default osq1 re-scoring depth below 768 dimensions to 3.23k + 55.9√k ([fe108c08](https://github.com/assetcorp/narsil/commit/fe108c08))
- **ts:** describe the default search depth from the fetched hit count, and split two files over 400 lines ([5a9f912d](https://github.com/assetcorp/narsil/commit/5a9f912d))
- **ts:** keep the restored index after its swap journal commits, and check memory only when a restore replaces an index ([236345f2](https://github.com/assetcorp/narsil/commit/236345f2))
- **ts:** send a write to the new primary when its partition changes primary during the request ([c66402b7](https://github.com/assetcorp/narsil/commit/c66402b7))
- **ts:** change a cluster index's partition count through a hidden generation, and serve only new documents when a dropped name is created again ([99162f2e](https://github.com/assetcorp/narsil/commit/99162f2e))
- **ts:** allocate an index that was created while no controller held the lease ([2795465b](https://github.com/assetcorp/narsil/commit/2795465b))
- **ts:** reject a saved mean length that is negative or not finite on a graph without a build count ([cb96e9fc](https://github.com/assetcorp/narsil/commit/cb96e9fc))
- **ts:** free the built index before loading the staged one, and hash journal names without Web Crypto ([b31baf22](https://github.com/assetcorp/narsil/commit/b31baf22))
- **ts:** report cluster health and Prometheus replication and coordinator metrics over HTTP ([89daf42e](https://github.com/assetcorp/narsil/commit/89daf42e))
- **ts:** answer the index list, index figures, partition figures, and analysis rebuilds from the whole cluster ([acb9a998](https://github.com/assetcorp/narsil/commit/acb9a998))
- **ts:** let the HTTP client take a list of node URLs and move on to the next one when a node is down ([8eb974c0](https://github.com/assetcorp/narsil/commit/8eb974c0))
- **ts:** move a copy by adding the new replica before dropping the old one, and drain a decommissioned node first ([bebf6571](https://github.com/assetcorp/narsil/commit/bebf6571))
- **react:** keep a finished import record when a poll answers late ([8d485102](https://github.com/assetcorp/narsil/commit/8d485102))
- **ts:** keep negative zero in the documents and sort values that a cluster read sends back ([b3125b79](https://github.com/assetcorp/narsil/commit/b3125b79))
- **ts:** change an index's replication factor through the controller, and take the factor from the index metadata on every allocator run ([e7b53af4](https://github.com/assetcorp/narsil/commit/e7b53af4))
- **ts:** answer a cluster drop only once every node has dropped its copy ([096bc979](https://github.com/assetcorp/narsil/commit/096bc979))
- **ts:** keep a node on another major version out of allocation, and refuse its start while the active controller follows another major version ([6017df79](https://github.com/assetcorp/narsil/commit/6017df79))
- **ts:** connect to etcd over TLS with a user and password, and fail the start when etcd refuses them or never answers ([0488c18f](https://github.com/assetcorp/narsil/commit/0488c18f))
- **ts:** write an allocation only while the writer holds the controller lease, checked in the same etcd transaction ([035253ab](https://github.com/assetcorp/narsil/commit/035253ab))
- **ts:** count every token a query expands to in DFS statistics ([9d74ff8b](https://github.com/assetcorp/narsil/commit/9d74ff8b))
- **ts:** rescore the candidates for a new vector at full precision in the TypeScript and C placement paths ([7c9b54d1](https://github.com/assetcorp/narsil/commit/7c9b54d1))
- **ts:** end a join that waits out an earlier registration once the node shuts down ([45779d70](https://github.com/assetcorp/narsil/commit/45779d70))
- **ts:** wait 60 seconds before moving the replicas of a node that left, and keep them where it returns in that time ([26613d58](https://github.com/assetcorp/narsil/commit/26613d58))
- **ts:** feed each replica of a partition separately, so that a replica that never answers holds back no other replica ([920eb5b1](https://github.com/assetcorp/narsil/commit/920eb5b1))
- **ts:** apply a replica's entries in log order, so that a sync and a catch-up feed of the same entry cannot fail its partition ([364aabd5](https://github.com/assetcorp/narsil/commit/364aabd5))
- **ts:** keep synonym rule parsing behind the synonyms import ([0696bc04](https://github.com/assetcorp/narsil/commit/0696bc04))
- **transport:** fail a gRPC connect at the first failure, with its reason ([2f776fe6](https://github.com/assetcorp/narsil/commit/2f776fe6))
- **ts:** keep a durable node's id in its durability directory, and wait out an earlier registration before joining ([06d47d4e](https://github.com/assetcorp/narsil/commit/06d47d4e))
- **ts:** reopen an etcd watch that etcd cancels, and register a node again once etcd drops its lease ([aec0270a](https://github.com/assetcorp/narsil/commit/aec0270a))
- **ts:** ask the next in-sync copy of a partition when the chosen copy fails a read ([0db8dbeb](https://github.com/assetcorp/narsil/commit/0db8dbeb))
- **ts:** rebuild a quantised graph in a shuffled order when its vectors drift from the calibration ([152a7729](https://github.com/assetcorp/narsil/commit/152a7729))
- **ts:** keep the old index serving until a restore swaps the new one in ([a207ba43](https://github.com/assetcorp/narsil/commit/a207ba43))
- **ts:** refuse a write before indexing it would fill a cluster node's heap, and keep the heap block below V8's abort line ([8b6a3134](https://github.com/assetcorp/narsil/commit/8b6a3134))
- **ts:** refuse a write that the replication log cannot hold before the primary applies it ([a096041e](https://github.com/assetcorp/narsil/commit/a096041e))
- **ts:** route writes and searches by the watched allocation table, and count an admitted replica as in-sync ([7d023e70](https://github.com/assetcorp/narsil/commit/7d023e70))
- **ts:** size the default vector search depth from the limit, the dimension, and the bit count ([db3e383d](https://github.com/assetcorp/narsil/commit/db3e383d))
- **ts:** refuse a group on a vector field with SEARCH_INVALID_FIELD ([2ff5011b](https://github.com/assetcorp/narsil/commit/2ff5011b))
- **ts:** load vector, durability, and snapshot code on first use so a browser app without them downloads none of it ([77fc1c75](https://github.com/assetcorp/narsil/commit/77fc1c75))
- **ts:** build vector graphs in a shuffled order so that search finds passages inserted file by file ([48d46709](https://github.com/assetcorp/narsil/commit/48d46709))
- **ts:** rebuild block views after a private WebAssembly memory grows ([71875a8a](https://github.com/assetcorp/narsil/commit/71875a8a))
- **ts:** send a snapshot to a replica whose entry at its last position carries another term ([04b1208f](https://github.com/assetcorp/narsil/commit/04b1208f))
- **ts:** make a replica durable before it acknowledges, and roll a refused write back inside its partition queue ([9b19030f](https://github.com/assetcorp/narsil/commit/9b19030f))
- **ts:** count incoming links at the first write after a load instead of during the load ([7f63f5f2](https://github.com/assetcorp/narsil/commit/7f63f5f2))
- **ts:** read the node-level view first when a thread rebinds its graph views ([7dd7e548](https://github.com/assetcorp/narsil/commit/7dd7e548))
- **ts:** keep every reached node reachable when the walk takes a link out of a full list ([1bee4cdb](https://github.com/assetcorp/narsil/commit/1bee4cdb))
- **ts:** connect every unreached vector after each compaction, including closed groups ([44efb379](https://github.com/assetcorp/narsil/commit/44efb379))
- **ts:** answer reads on request threads by the rule they enforce and survive thread crashes ([3047dcff](https://github.com/assetcorp/narsil/commit/3047dcff))
- **ts:** find unplaced vectors on request threads and hide copies until they load ([b1b99dfc](https://github.com/assetcorp/narsil/commit/b1b99dfc))
- **ts:** keep every live vector reachable in the graph after writes, compaction, and loads ([5316b6c2](https://github.com/assetcorp/narsil/commit/5316b6c2))
- **ts:** make a drop wait for a rebuild that the engine started ([4e02d9e8](https://github.com/assetcorp/narsil/commit/4e02d9e8))
- **ts:** check for a drop again before a reopen starts recovery ([f672708b](https://github.com/assetcorp/narsil/commit/f672708b))
- **ts:** read each partition when its rebuild starts so a live-tail freeze can't empty it ([4bc1c2fa](https://github.com/assetcorp/narsil/commit/4bc1c2fa))
- **ts:** rebuild analysis to one side and record the revision that produced the terms ([94e05e1c](https://github.com/assetcorp/narsil/commit/94e05e1c))
- **ts:** keep tombstoned nodes and their vectors in checkpoints and snapshots ([11621cc5](https://github.com/assetcorp/narsil/commit/11621cc5))
- **ts:** merge buffered vectors into the results that worker copies return ([3e7370c5](https://github.com/assetcorp/narsil/commit/3e7370c5))
- **ts:** compact the graph that a rebuild is filling when compactVectors runs ([e59489b0](https://github.com/assetcorp/narsil/commit/e59489b0))
- **ts:** drop a cloned worker copy once the build places new vectors in its graph ([292d93d8](https://github.com/assetcorp/narsil/commit/292d93d8))
- **ts:** run the removal repair on a copy of the graph that a save writes ([2924a83d](https://github.com/assetcorp/narsil/commit/2924a83d))
- **ts,native:** leave the entry point on a tombstoned node until compaction ([e1ed08c5](https://github.com/assetcorp/narsil/commit/e1ed08c5))
- **ts:** count the update fields of a forwarded update against the bound on write bytes in flight ([40e8e5e7](https://github.com/assetcorp/narsil/commit/40e8e5e7))
- **ts:** keep the durability directory open and refuse a holder that has files open in it ([cebf5368](https://github.com/assetcorp/narsil/commit/cebf5368))
- **ts:** keep a rival's fresh durability lock and read the uptime beside the clock ([d76ae4ca](https://github.com/assetcorp/narsil/commit/d76ae4ca))
- **ts:** keep links through removed vectors when a checkpoint or snapshot saves the graph ([6513608f](https://github.com/assetcorp/narsil/commit/6513608f))
- **ts:** carry replaced vectors and their codes to cloned worker copies ([383abe82](https://github.com/assetcorp/narsil/commit/383abe82))
- **ts:** identify the durability lock holder by its process id and start time ([d48167a9](https://github.com/assetcorp/narsil/commit/d48167a9))
- **ts:** keep a re-embedded document's old vector in the graph until compaction ([7afdb3a4](https://github.com/assetcorp/narsil/commit/7afdb3a4))
- **ts:** calibrate 4-bit codes when optimizeVectors builds the first graph of a field ([8e1af6c5](https://github.com/assetcorp/narsil/commit/8e1af6c5))
- **ts:** pass through removed vectors in the HNSW search without returning them ([7e92e25a](https://github.com/assetcorp/narsil/commit/7e92e25a))
- **ts:** build before recording the browser bundle size and drop the measured claim from the partitions guide ([847c5511](https://github.com/assetcorp/narsil/commit/847c5511))
- **ts:** move pattern and partial-word code out of the core browser bundle and check its size ([6ce398b3](https://github.com/assetcorp/narsil/commit/6ce398b3))
- **ts:** reserve binding space for ASCII strings alone and encode any other string as before ([140e33ce](https://github.com/assetcorp/narsil/commit/140e33ce))
- **ts:** raise an unknown filter key only after every other filter error ([1ec1754e](https://github.com/assetcorp/narsil/commit/1ec1754e))
- **ts:** evaluate the engine's copy of each validated filter ([21077081](https://github.com/assetcorp/narsil/commit/21077081))
- **ts:** refuse the empty negated set [^] in regex tests ([a733153b](https://github.com/assetcorp/narsil/commit/a733153b))
- **ts:** reject bad ids, numbers, and coordinates at the boundary ([e867c5ab](https://github.com/assetcorp/narsil/commit/e867c5ab))
- **ts:** share the pattern work cap across worker copies ([1a6a3823](https://github.com/assetcorp/narsil/commit/1a6a3823))
- **ts:** count only scanned documents toward the pattern work cap ([f5d67478](https://github.com/assetcorp/narsil/commit/f5d67478))
- **ts:** cap pattern search copies by matcher state budget ([adb39a2a](https://github.com/assetcorp/narsil/commit/adb39a2a))
- **ts:** count all pattern work toward the search cap ([57d7d711](https://github.com/assetcorp/narsil/commit/57d7d711))
- **ts:** refresh each React index after the write pause of that index ([8de3afba](https://github.com/assetcorp/narsil/commit/8de3afba))
- **ts:** check partition capacity on buffered upserts during rebalance ([fa5c737c](https://github.com/assetcorp/narsil/commit/fa5c737c))
- **ts:** count code points and bound typo tolerance in fuzzy search ([d54e691f](https://github.com/assetcorp/narsil/commit/d54e691f))
- **ts:** count added characters in fuzzy prefix distance ([52ae1217](https://github.com/assetcorp/narsil/commit/52ae1217))

### 🔥 Performance

- **ts:** keep the worker liveness defaults and the probe out of the browser start-up bundle ([c49a932d](https://github.com/assetcorp/narsil/commit/c49a932d))
- **ts:** validate the worker liveness settings in the worker copy code, which loads only when a caller sets one ([4a05e3ad](https://github.com/assetcorp/narsil/commit/4a05e3ad))
- **memory:** recheck pressure once per write group instead of per document ([f7786679](https://github.com/assetcorp/narsil/commit/f7786679))
- **persistence:** hand the scanned ordinal to the frozen tombstone so the start-up chunks keep their size ([d70cee00](https://github.com/assetcorp/narsil/commit/d70cee00))
- **persistence:** tombstone by the scanned ordinal when replaying newer removals over an adopted segment ([a4fe0ba8](https://github.com/assetcorp/narsil/commit/a4fe0ba8))
- **persistence:** evict read-cache blocks by second chance so a long scan keeps the cache within its byte limit ([2cd6c9ba](https://github.com/assetcorp/narsil/commit/2cd6c9ba))
- **persistence:** replay newer tombstones over a rewritten segment in one pass ([066d7d90](https://github.com/assetcorp/narsil/commit/066d7d90))
- **persistence:** read the saved and log sizes in getStats without allocating ([bbec282e](https://github.com/assetcorp/narsil/commit/bbec282e))
- **persistence:** fill partition stats sizes in place from a lookup built once per checkpoint ([e244881b](https://github.com/assetcorp/narsil/commit/e244881b))
- **persistence:** keep the saved-size code out of the browser start-up bundle ([6cb240f5](https://github.com/assetcorp/narsil/commit/6cb240f5))
- **ts:** convert a plain-list vector before its finite check so that the start-up bundle stays within its recorded size ([9009fb0d](https://github.com/assetcorp/narsil/commit/9009fb0d))
- **ts:** check a Float32Array vector for NaN and infinity in a separate loop, so that plain-list vectors keep the element-type check ([726367cb](https://github.com/assetcorp/narsil/commit/726367cb))
- **ts:** check that each vector element fits a finite float32 with two comparisons in an indexed loop ([a2fe6386](https://github.com/assetcorp/narsil/commit/a2fe6386))
- **ts:** remove documents from restored segments at main's speed with workers off and on ([8b2e35d2](https://github.com/assetcorp/narsil/commit/8b2e35d2))
- **core:** compact posting lists at a batch boundary only past the 30% dead threshold ([597cfe28](https://github.com/assetcorp/narsil/commit/597cfe28))
- **ts:** validate only the segment arrays that each removal reads or writes ([29453e28](https://github.com/assetcorp/narsil/commit/29453e28))
- **vector:** read the distance function and block tags once for each distance closure ([fa13b900](https://github.com/assetcorp/narsil/commit/fa13b900))
- **ts:** resolve each frozen query term once against the token table ([263a05b6](https://github.com/assetcorp/narsil/commit/263a05b6))
- **ts:** remove a frozen document in one visit that resolves each spelling once and loads with the frozen-removal code ([46fac729](https://github.com/assetcorp/narsil/commit/46fac729))
- **ts:** build each document's field lengths as a plain object ([6fde897b](https://github.com/assetcorp/narsil/commit/6fde897b))
- **ts:** append each posting in place into its term's slice on the TypeScript segment writer ([09b04722](https://github.com/assetcorp/narsil/commit/09b04722))
- **native:** analyse into reused buffers, insert token records in place, and count document frequencies from the term table ([7e3dd680](https://github.com/assetcorp/narsil/commit/7e3dd680))
- **native:** reuse the held segment view while its region generation holds and pass insert fields by position ([afbb2b34](https://github.com/assetcorp/narsil/commit/afbb2b34))
- **native:** pass frozen segment regions to the binding by position and bring the React Native binding up to the pending-region core ([e8ca7f54](https://github.com/assetcorp/narsil/commit/e8ca7f54))
- **ts:** settle frozen removal counts in place and search string tables by code unit on both backends ([21fcd75f](https://github.com/assetcorp/narsil/commit/21fcd75f))
- **ts:** defer only surface and partial-word tokens to frozen removal and check segment regions once on both backends ([2f73238c](https://github.com/assetcorp/narsil/commit/2f73238c))
- **ts:** read paged document ids through the page cache on both backends ([e64a69f9](https://github.com/assetcorp/narsil/commit/e64a69f9))
- **ts:** defer frozen removals and settle them once before the next read on both backends ([b763adb3](https://github.com/assetcorp/narsil/commit/b763adb3))
- **ts:** remove frozen documents in time proportional to their postings on both backends ([62bdd349](https://github.com/assetcorp/narsil/commit/62bdd349))
- **ts:** merge each token's postings into reused rows and load the posting merge with the segment merge code ([a3b493ed](https://github.com/assetcorp/narsil/commit/a3b493ed))
- **ts:** walk msgpack headers to skip the byte order mark scan for buffers without affected strings ([c788a798](https://github.com/assetcorp/narsil/commit/c788a798))
- **ts:** validate the segment-wide merge regions once per merge and only each token's ranges per call ([cb0defea](https://github.com/assetcorp/narsil/commit/cb0defea))
- **ts:** verify each paged segment's payload checksum once before a merge and capture regions without a weak map ([c9f07bef](https://github.com/assetcorp/narsil/commit/c9f07bef))
- **ts:** hand the merged token and surface tables to the segment writer without decoding them ([2e4ca366](https://github.com/assetcorp/narsil/commit/2e4ca366))
- **ts:** plan each portable keyword merge once and compare its terms as UTF-8 bytes ([df9072be](https://github.com/assetcorp/narsil/commit/df9072be))
- **core:** insert one document at a time and speed up keyword and hybrid search ([b8e1cafb](https://github.com/assetcorp/narsil/commit/b8e1cafb))
- **engine:** load the invalidation reload with the durability code so start-up chunks stay at 146,615 bytes ([522cf148](https://github.com/assetcorp/narsil/commit/522cf148))
- **engine:** import index recovery statically so the core constants stay in the scorer's chunk ([f5b006b3](https://github.com/assetcorp/narsil/commit/f5b006b3))
- **engine:** keep the query limits in the search chunk so a lazy recovery import leaves runQuery unchanged ([4dcfead6](https://github.com/assetcorp/narsil/commit/4dcfead6))
- **geo:** keep points in one sorted flat array and load the geo index only for a geopoint schema ([8b93627a](https://github.com/assetcorp/narsil/commit/8b93627a))
- **storage:** open vector files without reading magnitudes and reuse read buffers in on-disk search ([a443444e](https://github.com/assetcorp/narsil/commit/a443444e))
- **storage:** encode short ASCII ids directly when writing a paged vector file ([ab307b8a](https://github.com/assetcorp/narsil/commit/ab307b8a))
- **search:** build the query context once per read and shorten the generation check ([232e2ea6](https://github.com/assetcorp/narsil/commit/232e2ea6))
- **search:** keep default multi-term scoring fast after searches with field pairs ([451c54f5](https://github.com/assetcorp/narsil/commit/451c54f5))
- **search:** score the default multi-term path through a separate scorer ([e18115b5](https://github.com/assetcorp/narsil/commit/e18115b5))
- **cluster:** keep the BM25 setting off the allocation path of a search with no pair ([9c61c173](https://github.com/assetcorp/narsil/commit/9c61c173))
- **ts:** keep runQuery at main's body by leaving the search clock checks to the stages that already check it ([94be1f83](https://github.com/assetcorp/narsil/commit/94be1f83))
- **ts:** check the search clock only per partition and between stages ([e2ccb0e5](https://github.com/assetcorp/narsil/commit/e2ccb0e5))
- **ts:** keep the clock out of the keyword scoring loops ([5f5bba07](https://github.com/assetcorp/narsil/commit/5f5bba07))
- **vector:** read each vector once to measure and calibrate, through the native core's measure call ([593eede9](https://github.com/assetcorp/narsil/commit/593eede9))
- **ts:** read reducer documents per group and list frozen ids without decoding documents ([9e99c80f](https://github.com/assetcorp/narsil/commit/9e99c80f))
- **ts:** decode frozen documents on each read and read projected fields from the encoded bytes ([f5a52fce](https://github.com/assetcorp/narsil/commit/f5a52fce))
- **ts:** store text terms in pooled typed columns and decode frozen documents on each read ([b0ab9cd4](https://github.com/assetcorp/narsil/commit/b0ab9cd4))
- **ts:** write cursor-binding strings straight into the binding buffer ([127522b1](https://github.com/assetcorp/narsil/commit/127522b1))
- **ts:** copy each filter during the validation walk and refuse an oversized list before copying it ([cb1f0471](https://github.com/assetcorp/narsil/commit/cb1f0471))
- **ts:** build the partial-word run index on the first search ([536e64d9](https://github.com/assetcorp/narsil/commit/536e64d9))
- **ts:** check filters once per query and test liveness without decoding IDs ([7472e91e](https://github.com/assetcorp/narsil/commit/7472e91e))
- **ts:** store partial-word spellings in each keyword segment ([41060b4b](https://github.com/assetcorp/narsil/commit/41060b4b))
- **ts:** speed up filter checks, restored document lookups, and tokenizing ([3a9ed212](https://github.com/assetcorp/narsil/commit/3a9ed212))
- **ts:** parse each field type once ([99faf82e](https://github.com/assetcorp/narsil/commit/99faf82e))
- **ts:** cache pattern DFA edges by character class ([b813b246](https://github.com/assetcorp/narsil/commit/b813b246))
- **ts:** match pattern literals with KMP instead of a lazy DFA ([48543d62](https://github.com/assetcorp/narsil/commit/48543d62))
- **ts:** copy the document bitset only when no filter narrows ([b0f48451](https://github.com/assetcorp/narsil/commit/b0f48451))

### ⚠️  Breaking Changes

- **ts:** refuse a rebalance above the default maxPartitions of one  ([f19f3ef7](https://github.com/assetcorp/narsil/commit/f19f3ef7))

### ❤️ Thank You

- assetcorp

## 0.3.0 (2026-09-27)

### 🚀 Features

- **spec, ts:** add query-keyed replicas and cluster facet ranges ([be9959b2](https://github.com/assetcorp/narsil/commit/be9959b2))
- **ts, spec, embeddings-transformers:** address several issues across packages ([3cf61919](https://github.com/assetcorp/narsil/commit/3cf61919))
- **spec:** specify exact vector match counts and cursor-depth paging ([af532825](https://github.com/assetcorp/narsil/commit/af532825))
- **ts:** report exact vector match counts and page by cursor depth ([e4dcf563](https://github.com/assetcorp/narsil/commit/e4dcf563))
- **ts:** add server.shutdown and report failed worker actions ([3d97163c](https://github.com/assetcorp/narsil/commit/3d97163c))
- **ts, benchmarks:** report vector search path and pin suite backends ([b1740112](https://github.com/assetcorp/narsil/commit/b1740112))
- **benchmarks:** generate README headlines from the recorded server run ([868079cf](https://github.com/assetcorp/narsil/commit/868079cf))
- **ts, spec:** checkpoint vectors incrementally into immutable files ([f05d59e9](https://github.com/assetcorp/narsil/commit/f05d59e9))
- **ts:** serialise captured partitions off-thread and reclaim idle heap ([10b6a5e6](https://github.com/assetcorp/narsil/commit/10b6a5e6))
- **ts, spec:** write a whole-partition segment when most of it changed ([ea0c230f](https://github.com/assetcorp/narsil/commit/ea0c230f))
- **ts, benchmarks:** integrate jemalloc for improved memory management and enhance durability tests ([06a5202f](https://github.com/assetcorp/narsil/commit/06a5202f))
- **ts, benchmarks:** enhance segment handling and durability features ([ddc074f0](https://github.com/assetcorp/narsil/commit/ddc074f0))
- **native, ts:** improve search core functionality ([6b279bee](https://github.com/assetcorp/narsil/commit/6b279bee))
- **ts:** add native core integration and batch insert support ([fd219e2c](https://github.com/assetcorp/narsil/commit/fd219e2c))
- **ts:** add osq_dot_planes_4x4 method to SIMD interface and enhance multi-term pruning logic ([fb620ffb](https://github.com/assetcorp/narsil/commit/fb620ffb))
- **ts:** add multi-term scoring ([de8b78e0](https://github.com/assetcorp/narsil/commit/de8b78e0))
- **ts:** add vector dimension mismatch error handling and implement concurrent vector placement ([8d553be8](https://github.com/assetcorp/narsil/commit/8d553be8))
- **ts:** implement completeGraph method for vector indexing and enhance checkpoint worker functionality ([13802354](https://github.com/assetcorp/narsil/commit/13802354))
- **ts:** add osq_dot_planes for optimised vector distance calculations using SIMD ([b770f19b](https://github.com/assetcorp/narsil/commit/b770f19b))
- **ts:** enhance vector query functionality with oversample parameter and update error handling for snapshot restoration ([cf9a6ea6](https://github.com/assetcorp/narsil/commit/cf9a6ea6))
- **ts:** introduce new VectorStorageMode type and enhance vector search functionality with efSearch parameter ([20067089](https://github.com/assetcorp/narsil/commit/20067089))
- **ts:** add VectorStorageMode type and enhance frozen segment handling with lazy surface reading ([866769f2](https://github.com/assetcorp/narsil/commit/866769f2))
- **ts:** implement Optimised Scalar Quantisation (OSQ) ([cf015aa7](https://github.com/assetcorp/narsil/commit/cf015aa7))
- **ts:** add oversample parameter support for vector queries ([52b7b0fb](https://github.com/assetcorp/narsil/commit/52b7b0fb))
- **ts:** add function to verify worker distribution of segment builds ([52da784c](https://github.com/assetcorp/narsil/commit/52da784c))
- **ts:** add unbroadcast segment management for improved compaction handling ([b6ac43f1](https://github.com/assetcorp/narsil/commit/b6ac43f1))
- **ts:** improve memory management in worker resource limits ([d0a2f986](https://github.com/assetcorp/narsil/commit/d0a2f986))
- **ts:** implement memory management improvements in vector indexing and worker resource limits ([714b15fd](https://github.com/assetcorp/narsil/commit/714b15fd))
- **ts:** enhance partition filtering and HNSW locking mechanisms ([ba083740](https://github.com/assetcorp/narsil/commit/ba083740))
- **ts:** implement shared graph construction for HNSW indexing ([eb2550e8](https://github.com/assetcorp/narsil/commit/eb2550e8))
- **benchmarks:** introduce run ID for multi-VM execution ([4d15ef1d](https://github.com/assetcorp/narsil/commit/4d15ef1d))
- **benchmarks:** improve benchmarks with new concurrency and tests ([65260ae8](https://github.com/assetcorp/narsil/commit/65260ae8))
- **ts:** enhance document write operations ([4fcf5661](https://github.com/assetcorp/narsil/commit/4fcf5661))
- **ts:** share main thread in local engine ([5e46c97b](https://github.com/assetcorp/narsil/commit/5e46c97b))
- **ts:** enhance worker configuration validation and update main copy query handling in orchestration ([382de901](https://github.com/assetcorp/narsil/commit/382de901))
- **ts:** introduce MainCopyQueries type and integrate into worker configuration for query handling ([52527d46](https://github.com/assetcorp/narsil/commit/52527d46))
- **ts:** implement heap pressure monitoring and reporting ([be369fbc](https://github.com/assetcorp/narsil/commit/be369fbc))
- **ts:** add registryWith function for worker crash handling and repair logic ([f42f5c20](https://github.com/assetcorp/narsil/commit/f42f5c20))
- **ts:** optimise query handling in worker orchestration to improve performance on small indexes ([10c41ed7](https://github.com/assetcorp/narsil/commit/10c41ed7))
- **ts:** implement live tail freezing and enhance partition management for improved query performance ([58946fd4](https://github.com/assetcorp/narsil/commit/58946fd4))
- **ts:** enhance worker pool management and repair logic for improved resilience during worker crashes ([f89b3398](https://github.com/assetcorp/narsil/commit/f89b3398))
- **ts:** improve worker copy functionality and partitioned index operations ([486181c3](https://github.com/assetcorp/narsil/commit/486181c3))
- **ts:** Implement vector graph growth and improve HNSW index ([01fa05b6](https://github.com/assetcorp/narsil/commit/01fa05b6))
- **ts:** enhance index lifecycle management with document count recovery and improve test coverage ([395edffa](https://github.com/assetcorp/narsil/commit/395edffa))
- **ts:** implement index open/close operations and enhance lifecycle management with document count tracking ([db4f511f](https://github.com/assetcorp/narsil/commit/db4f511f))
- **ts:** implement lifecycle management for snapshot durability and enhance catch-up logic in tests ([81210092](https://github.com/assetcorp/narsil/commit/81210092))
- **ts:** enhance index lifecycle management with open/close operations and error codes ([bbd0dee4](https://github.com/assetcorp/narsil/commit/bbd0dee4))
- **ts:** implement mock web worker and enhance worker executor error handling with timeout and crash scenarios ([82e605aa](https://github.com/assetcorp/narsil/commit/82e605aa))
- **ts:** improve grouping with limit support and improve cursor pagination handling for distributed queries ([7f402777](https://github.com/assetcorp/narsil/commit/7f402777))
- **ts:** implement pinned document handling in query routing and enhance cursor pagination tests ([f871f9bc](https://github.com/assetcorp/narsil/commit/f871f9bc))
- **ts:** add match count functionality for full-text queries without scoring and implement related tests ([9e5559f4](https://github.com/assetcorp/narsil/commit/9e5559f4))
- **ts:** enhance multi-node cluster documentation and error handling in transport layer ([3c7b1a75](https://github.com/assetcorp/narsil/commit/3c7b1a75))

### 🩹 Fixes

- **ts, spec, embeddings-transformers:** close further gaps across packag ([4598bdb9](https://github.com/assetcorp/narsil/commit/4598bdb9))
- **spec, ts:** close gaps in pinning, facets, groups, and geo filters ([bd171fdc](https://github.com/assetcorp/narsil/commit/bd171fdc))
- **ts:** reject invalid hybrid fusion config before searching ([497ef876](https://github.com/assetcorp/narsil/commit/497ef876))
- **ts:** cache the operator-set heap limit after the first read ([bda82460](https://github.com/assetcorp/narsil/commit/bda82460))
- **ts:** measure heap pressure against the operator-set limit ([8869c36f](https://github.com/assetcorp/narsil/commit/8869c36f))
- **ts:** report why the native search core failed to load ([660467a6](https://github.com/assetcorp/narsil/commit/660467a6))
- **ts:** tighten public contracts and document engine behaviour ([16217820](https://github.com/assetcorp/narsil/commit/16217820))
- **ts:** skip segment replication when copies do not build segments ([2b69e216](https://github.com/assetcorp/narsil/commit/2b69e216))
- **ts:** register documents when a frozen tail arrives on a copy ([61b5feed](https://github.com/assetcorp/narsil/commit/61b5feed))
- **ts:** catch up worker copies that missed a frozen segment on merge ([9124a43b](https://github.com/assetcorp/narsil/commit/9124a43b))
- **ts:** bound checkpoints and replace workers only after exit ([7d975d35](https://github.com/assetcorp/narsil/commit/7d975d35))
- **ts:** commit a checkpoint only after segments and vectors write ([a17b5cb7](https://github.com/assetcorp/narsil/commit/a17b5cb7))
- **ts:** update quantization logic to reflect new dimension thresholds for OSQ indices ([1be86765](https://github.com/assetcorp/narsil/commit/1be86765))
- **ts:** improve vector index serialization and persistence logic ([72c481e7](https://github.com/assetcorp/narsil/commit/72c481e7))
- use standard spelling for quantization ([4a78bc38](https://github.com/assetcorp/narsil/commit/4a78bc38))
- **ts:** address issues with thread read engine and vector copies ([6c0354a7](https://github.com/assetcorp/narsil/commit/6c0354a7))
- give narsil build more memory ([999f233b](https://github.com/assetcorp/narsil/commit/999f233b))
- **ts:** update write handling and unsupported operations ([5bcad5e4](https://github.com/assetcorp/narsil/commit/5bcad5e4))
- **ts:** add heap pressure check in updateDocument function ([5010f419](https://github.com/assetcorp/narsil/commit/5010f419))
- **ts:** refine worker orchestration and index scaling logic to improve query performance ([1c1c7f9c](https://github.com/assetcorp/narsil/commit/1c1c7f9c))
- **ts:** address issues with document ordinal store ([bf00817a](https://github.com/assetcorp/narsil/commit/bf00817a))
- **ts:** address issues with document encoding and decoding in frozen partition management ([261cb899](https://github.com/assetcorp/narsil/commit/261cb899))
- **ts:** address issues with index state management ([1b456914](https://github.com/assetcorp/narsil/commit/1b456914))
- **ts:** add contentBytes method to DocumentStore ([d05639f8](https://github.com/assetcorp/narsil/commit/d05639f8))
- **ts:** address issues with cursor binding for query and list operations ([8d666ccc](https://github.com/assetcorp/narsil/commit/8d666ccc))

### 🧱 Updated Dependencies

- Updated narsil-embeddings-transformers to 0.2.0

### ❤️ Thank You

- assetcorp

## 0.2.3 (2026-08-30)

### ⚠️ Breaking changes

- **ts:** remove leaseTtlSeconds from EtcdCoordinatorConfig and add ClusterControllerConfig interface with optional properties ([3eabe7c](https://github.com/assetcorp/narsil/commit/3eabe7c))

### 🚀 Features

- **ts:** add new error codes and readiness states to cluster node API ([de7fe75](https://github.com/assetcorp/narsil/commit/de7fe75))
- **ts:** enhance controller election logic with error handling and configuration validation ([2fd004a](https://github.com/assetcorp/narsil/commit/2fd004a))
- **ts:** introduce lastHolders field in partition assignment ([19ba28a](https://github.com/assetcorp/narsil/commit/19ba28a))
- **ts:** implement enhanced handling for unassigned partitions and improve retention logic in cluster node lifecycle ([1f54812](https://github.com/assetcorp/narsil/commit/1f54812))
- **ts:** enhance unassigned partition recovery with unassignedReason and improve cluster event handling ([19c2ae3](https://github.com/assetcorp/narsil/commit/19c2ae3))
- **ts:** improve cluster example ([64d30e7](https://github.com/assetcorp/narsil/commit/64d30e7))
- **ts:** enhance leadership rebalancing and add tests for allocation behavior ([2218b33](https://github.com/assetcorp/narsil/commit/2218b33))
- **ts:** implement query coverage reporting and enhance query configuration options ([f762ce0](https://github.com/assetcorp/narsil/commit/f762ce0))
- **ts:** enhance commit point management in PartitionAssignment and update related replication logic and tests ([e19bccf](https://github.com/assetcorp/narsil/commit/e19bccf))
- **ts:** add commitPoint to PartitionAssignment and update related tests ([5c713f1](https://github.com/assetcorp/narsil/commit/5c713f1))
- **ts:** introduce InMemoryStreamSink interface and enhance stream handling in in-memory transport ([671e338](https://github.com/assetcorp/narsil/commit/671e338))
- **ts:** refactor transport simulation with enhanced stream handling and fault policy integration ([57d8724](https://github.com/assetcorp/narsil/commit/57d8724))
- **ts:** enhance distributed query handling with facet error bounds and improved transport response management ([77a08ef](https://github.com/assetcorp/narsil/commit/77a08ef))
- **ts:** add maxResponseBytes option to client and server APIs for response size control ([45e26a2](https://github.com/assetcorp/narsil/commit/45e26a2))
- **ts:** implement simulated transport and fault policy for enhanced network reliability ([e33aed4](https://github.com/assetcorp/narsil/commit/e33aed4))
- **ts:** enhance index management with index UUIDs and orphaned index handling ([30bb163](https://github.com/assetcorp/narsil/commit/30bb163))
- **ts:** add cluster mode and implement index management features ([fb3941f](https://github.com/assetcorp/narsil/commit/fb3941f))
- **ts:** introduce batch replication for write operations ([3fd8184](https://github.com/assetcorp/narsil/commit/3fd8184))
- **ts:** implement gRPC transport layer with encoding/decoding, error handling, and mutual TLS support ([dafbe9f](https://github.com/assetcorp/narsil/commit/dafbe9f))
- **ts:** improve schema management with listSchemas method and improve replica selection logic ([9928ed6](https://github.com/assetcorp/narsil/commit/9928ed6))
- **ts:** add in-memory transport implementation and update API documentation ([fe15c69](https://github.com/assetcorp/narsil/commit/fe15c69))
- **ts:** add cluster example with TCP transport and mutual TLS support ([5573f32](https://github.com/assetcorp/narsil/commit/5573f32))
- **ts:** add proper facet computation in partitioning ([9cab999](https://github.com/assetcorp/narsil/commit/9cab999))
- **ts:** improve document storage and projection with memory management improvements ([543a85c](https://github.com/assetcorp/narsil/commit/543a85c))
- **ts:** add ClientErrorCodes and ClientErrorCode ([3e666da](https://github.com/assetcorp/narsil/commit/3e666da))
- **ts:** add CLIENT_UNEXPECTED_ERROR code to ClientErrorCodes and update documentation and tests accordingly ([10432c6](https://github.com/assetcorp/narsil/commit/10432c6))
- **ts:** add React integration with hooks for client methods and enhance documentation ([f212b0d](https://github.com/assetcorp/narsil/commit/f212b0d))
- **ts:** introduce narsil client ([16f7e8b](https://github.com/assetcorp/narsil/commit/16f7e8b))
- **ts:** enhance client functionality with new admin operations, error handling, and comprehensive tests ([780e1f4](https://github.com/assetcorp/narsil/commit/780e1f4))
- **ts:** improve task management with new capabilities and types ([da1c65c](https://github.com/assetcorp/narsil/commit/da1c65c))
- **ts:** improve document validation ([ea7169e](https://github.com/assetcorp/narsil/commit/ea7169e))
- **ts:** implement segment compaction and enhance composite partition functionality with new tests ([46d7acd](https://github.com/assetcorp/narsil/commit/46d7acd))
- **ts:** add worker configuration options and new test cases for partition functionality ([b7b3fb7](https://github.com/assetcorp/narsil/commit/b7b3fb7))
- **ts:** enhance http-server and search components with worker configuration and index schema integration ([6841c0a](https://github.com/assetcorp/narsil/commit/6841c0a))
- **ts:** implement batch document insertion with segment replication and validation enhancements ([a6ef9d0](https://github.com/assetcorp/narsil/commit/a6ef9d0))
- **ts:** add segment merging ([ea662b0](https://github.com/assetcorp/narsil/commit/ea662b0))
- **ts:** add posting block bounds and prunable routing functionality ([dac670e](https://github.com/assetcorp/narsil/commit/dac670e))
- **ts:** add OrdinalFilter support to vector search and improve filtering capabilities ([b640d35](https://github.com/assetcorp/narsil/commit/b640d35))
- **ts:** improve document store and partition scoring with field length tracking and score buffering ([a829927](https://github.com/assetcorp/narsil/commit/a829927))
- **ts:** add SharedCopyLoadRequest and SharedGeneration interfaces for vector search ([49c9c21](https://github.com/assetcorp/narsil/commit/49c9c21))
- **ts:** improve sorting to support `includeScores` ([4cd1f10](https://github.com/assetcorp/narsil/commit/4cd1f10))
- **ts:** add ScalarQuantizerCalibration interface and improve vector search ([4a0abd3](https://github.com/assetcorp/narsil/commit/4a0abd3))
- **ts:** implement correct collomn sorting ([08bff43](https://github.com/assetcorp/narsil/commit/08bff43))
- **ts:** implement proper sorting of documents in indexes ([0c29574](https://github.com/assetcorp/narsil/commit/0c29574))
- **ts:** add fold table generation scripts and update project configuration ([93170d0](https://github.com/assetcorp/narsil/commit/93170d0))
- **ci:** add case fold table generation and validation script ([734352d](https://github.com/assetcorp/narsil/commit/734352d))
- **ts:** add sorting and filtering options to document listing and update related components ([4ddc378](https://github.com/assetcorp/narsil/commit/4ddc378))
- **docs:** add document listing feature ([9bde05b](https://github.com/assetcorp/narsil/commit/9bde05b))
- **benchmarks:** implement engine source validation and update README documentation ([cba7d5f](https://github.com/assetcorp/narsil/commit/cba7d5f))
- **ts:** add document projection feature to control returned fields in query results ([c930e90](https://github.com/assetcorp/narsil/commit/c930e90))

### 🩹 Fixes

- **ts:** improve error handling for unassigned partitions and improve partition stores messaging ([028c721](https://github.com/assetcorp/narsil/commit/028c721))
- **ts:** address issues with unassigned partition recovery and partition stores handling ([db406a2](https://github.com/assetcorp/narsil/commit/db406a2))
- **ts:** address issues ([ad029f5](https://github.com/assetcorp/narsil/commit/ad029f5))
- **ts:** add node heartbeat and improve lifecycle management with registration heartbeat ([8172802](https://github.com/assetcorp/narsil/commit/8172802))
- **tests:** update normalizedVector calls to include seed parameter for consistent vector generation ([356f523](https://github.com/assetcorp/narsil/commit/356f523))
- **ts:** add requestId to vector search messages ([7b7a35c](https://github.com/assetcorp/narsil/commit/7b7a35c))
- **ts:** add result window checks for index sorting ([2c3a7c6](https://github.com/assetcorp/narsil/commit/2c3a7c6))

### ❤️ Thank You

- assetcorp

## 0.2.2 (2026-08-04)

### 🩹 Fixes

- **ts:** update VectorQueryConfig to accept Float32Array and adjust query conversion logic ([2f204ea](https://github.com/assetcorp/narsil/commit/2f204ea))

### ❤️ Thank You

- assetcorp

## 0.2.1 (2026-08-04)

This was a version bump only for narsil-ts to align it with other projects, there were no code changes.

## 0.2.0 (2026-08-01)

### 🚀 Features

- **ts:** add TokenizerConfig type to language module exports for enhanced configuration options ([90c3768](https://github.com/assetcorp/narsil/commit/90c3768))
- **ts:** enhance language module management with tokenizer integration and detailed README for language development ([4eb47cb](https://github.com/assetcorp/narsil/commit/4eb47cb))
- **ts:** update language lookalikes and counts for various languages, including new entries and mixed script handling for Cyrillic languages ([745ef3a](https://github.com/assetcorp/narsil/commit/745ef3a))
- **ts:** add support for Belarusian, Georgian, Kazakh, and Maltese languages with stop words and fixtures; enhance CI to check lookalikes ([c3bdd7b](https://github.com/assetcorp/narsil/commit/c3bdd7b))
- **ts:** add language revision management ([111d535](https://github.com/assetcorp/narsil/commit/111d535))
- **ts:** add Turkish stemmer and base stemmer implementation ([b50b744](https://github.com/assetcorp/narsil/commit/b50b744))
- **ts:** implement index analysis rebuild functionality and improve language module revision handling ([5aa42e1](https://github.com/assetcorp/narsil/commit/5aa42e1))
- **ts:** add support for Burmese, Khmer, Lao, and Thai languages ([71d4574](https://github.com/assetcorp/narsil/commit/71d4574))
- **ts:** implement Guarani language support and update Sorani normalization ([45cf168](https://github.com/assetcorp/narsil/commit/45cf168))
- **ts:** add fixtures for multiple new languages ([5303bfa](https://github.com/assetcorp/narsil/commit/5303bfa))
- **ts:** add new languages ([f7af239](https://github.com/assetcorp/narsil/commit/f7af239))
- **ts:** add watermark support and improve rebalance handling ([b2d3cf1](https://github.com/assetcorp/narsil/commit/b2d3cf1))
- **ts:** enhance durability configuration validation and improve error handling for tier and mode settings ([04ba144](https://github.com/assetcorp/narsil/commit/04ba144))
- **ts:** enhance durability configuration with tier selection and improve snapshot management in persistence ([5638658](https://github.com/assetcorp/narsil/commit/5638658))
- **ts:** introduce replication error handling and enhance invalidation integration with new error codes and tests ([9d60348](https://github.com/assetcorp/narsil/commit/9d60348))
- **ts:** implement worker ineligibility checks and enhance language normalization for Dagbani, Japanese, and Twi ([7f53c49](https://github.com/assetcorp/narsil/commit/7f53c49))
- **ts:** enhance index metadata and recovery with additional configuration fields ([1ca9458](https://github.com/assetcorp/narsil/commit/1ca9458))
- **ts:** improve durability and snapshot management with stop word list support ([05f6a3d](https://github.com/assetcorp/narsil/commit/05f6a3d))
- **ts:** improve analysis registry with tokenizer and stop word management ([1f0295d](https://github.com/assetcorp/narsil/commit/1f0295d))
- **ts:** add normalizer functions for various languages to handle diacritics and improve tokenization ([0bfe22a](https://github.com/assetcorp/narsil/commit/0bfe22a))

### 🩹 Fixes

- **ts:** update stemmer checks to use null instead of undefined ([6057f79](https://github.com/assetcorp/narsil/commit/6057f79))
- **ts:** address issues with rebalancing ([972d3fd](https://github.com/assetcorp/narsil/commit/972d3fd))

### ❤️ Thank You

- assetcorp

## 0.1.15 (2026-07-23)

### 🚀 Features

- implement validation for request shapes and enhance error handling in server handlers ([a0e9039](https://github.com/assetcorp/narsil/commit/a0e9039))
- add result window and fetch limits to server configuration and enhance error handling for search and multi-get requests ([f08acff](https://github.com/assetcorp/narsil/commit/f08acff))
- integrate Chain of Thought and Context components for enhanced AI interaction in server-app ([647f821](https://github.com/assetcorp/narsil/commit/647f821))

### ❤️ Thank You

- assetcorp

## 0.1.14 (2026-07-08)

This was a version bump only for narsil-ts to align it with other projects, there were no code changes.

## 0.1.13 (2026-07-08)

This was a version bump only for narsil-ts to align it with other projects, there were no code changes.

## 0.1.12 (2026-07-06)

### 🚀 Features

- **ts:** add surface_forms_enabled field to envelope and update documentation for surface forms feature ([d488fd0](https://github.com/assetcorp/narsil/commit/d488fd0))
- **ts:** improve rebalancer functionality to maintain position tracking settings during rebalances and improve deserialization safety ([4a802b8](https://github.com/assetcorp/narsil/commit/4a802b8))
- **ts:** improve surface forms feature and total term frequency calculations in inverted index and surface registry ([fc6446e](https://github.com/assetcorp/narsil/commit/fc6446e))
- **ts:** implement surface forms and prefix matching ([4455c79](https://github.com/assetcorp/narsil/commit/4455c79))

### ❤️ Thank You

- assetcorp

## 0.1.11 (2026-07-06)

This was a version bump only for narsil-ts to align it with other projects, there were no code changes.

## 0.1.10 (2026-07-04)

### 🚀 Features

- improve TypeScript package with durable filesystem and worker thread integration, updating build scripts and improving worker spawning logic ([f2cea39](https://github.com/assetcorp/narsil/commit/f2cea39))
- add browser compatibility checks and Node.js module handling for filesystem and worker threads ([8f95608](https://github.com/assetcorp/narsil/commit/8f95608))

### ❤️ Thank You

- assetcorp

## 0.1.9 (2026-07-04)

### 🚀 Features

- enhance dataset loading and error handling in server-app, introducing document deduplication and embedding planning ([48bc2e4](https://github.com/assetcorp/narsil/commit/48bc2e4))
- implement named embedding adapter registration and recovery, enhancing durability and index management in server-app ([ad6eb4e](https://github.com/assetcorp/narsil/commit/ad6eb4e))
- add Ask feature to server-app example with new AI components and enhance UI interactions ([4d6a8ef](https://github.com/assetcorp/narsil/commit/4d6a8ef))
- integrate OpenAI embeddings and enhance server functionality in server-app example ([6513cff](https://github.com/assetcorp/narsil/commit/6513cff))
- create a new server-app example using TanStack Start with Narsil HTTP server integration ([243ee4e](https://github.com/assetcorp/narsil/commit/243ee4e))

### 🩹 Fixes

- include document IDs in failed entries ([d08654d](https://github.com/assetcorp/narsil/commit/d08654d))
- **ts:** add vector promotion validation and tests ([bc2ef48](https://github.com/assetcorp/narsil/commit/bc2ef48))

### ❤️ Thank You

- assetcorp