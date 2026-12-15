## 0.3.2 (2026-12-15)

### 🚀 Features

- **embeddings:** choose vector length per index and share cluster query embeddings ([52612754d](https://github.com/assetcorp/narsil/commit/52612754d))

### 🩹 Fixes

- **embeddings:** limit batch call failures to the submitted documents ([2c7d86886](https://github.com/assetcorp/narsil/commit/2c7d86886))
- **engine:** isolate embedding failures and retain closed index length requirements ([d3b9a8d34](https://github.com/assetcorp/narsil/commit/d3b9a8d34))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.3.1 (2026-12-13)

This was a version bump only for narsil-python-engine to align it with other projects, there were no code changes.

## 0.3.0 (2026-12-13)

### 🚀 Features

- **search:** serve multi-search on Rust clusters and React Native ([c54c29c9](https://github.com/assetcorp/narsil/commit/c54c29c9))
- **search:** share native ranking across engines and merge distributed groups ([c21c7a5e](https://github.com/assetcorp/narsil/commit/c21c7a5e))

### 🩹 Fixes

- **search:** enforce access filters on pins and retain documents through reranking ([ecf37de2](https://github.com/assetcorp/narsil/commit/ecf37de2))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.2.2 (2026-12-12)

### 🚀 Features

- **python-engine:** accept foldMarks in index settings and analysis changes ([3a08941d](https://github.com/assetcorp/narsil/commit/3a08941d))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.2.1 (2026-11-24)

### 🚀 Features

- **python-engine:** take returnVectors in index config, vectors in read projections, and a projection on get and get_multiple ([1be97dd6](https://github.com/assetcorp/narsil/commit/1be97dd6))

### 🩹 Fixes

- refuse malformed read projections and boolean index settings, and keep null vector fields ([956e1cdf](https://github.com/assetcorp/narsil/commit/956e1cdf))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.2.0 (2026-11-19)

### 🚀 Features

- **rust:** accept only the languages that NarsilConfig lists, as the TypeScript engine accepts only registered ones ([efce89b6](https://github.com/assetcorp/narsil/commit/efce89b6))

### 🩹 Fixes

- **python:** retry a snapshot save onto a file that another program holds open on Windows ([f7ba809b](https://github.com/assetcorp/narsil/commit/f7ba809b))
- ⚠️  **rust:** list score components and highlights in the order that the TypeScript engine lists them ([efc81717](https://github.com/assetcorp/narsil/commit/efc81717))
- **release:** rewrite every Cargo.lock that pins a released crate by path ([40b81f49](https://github.com/assetcorp/narsil/commit/40b81f49))
- answer query suggestions, cluster health, grouping, and /version correctly ([7511228b](https://github.com/assetcorp/narsil/commit/7511228b))

### ⚠️  Breaking Changes

- **rust:** list score components and highlights in the order that the TypeScript engine lists them  ([efc81717](https://github.com/assetcorp/narsil/commit/efc81717))

### ❤️ Thank You

- assetcorp

## 0.1.0 (2026-11-13)

### 🚀 Features

- **python:** accept the rewrite budget and report saved and log sizes in the Python engine ([b0a899ca](https://github.com/assetcorp/narsil/commit/b0a899ca))
- **python:** add the delali-narsil package that searches inside a Python process ([9f486f6e](https://github.com/assetcorp/narsil/commit/9f486f6e))

### 🩹 Fixes

- **python:** keep callbacks until the claiming shutdown ends, and refuse a non-string vector text before any hook sees it ([2407eb30](https://github.com/assetcorp/narsil/commit/2407eb30))
- **python:** check for an embedding adapter before refusing a vector query text that is not a string ([a181e3d9](https://github.com/assetcorp/narsil/commit/a181e3d9))
- **python:** raise the TypeScript code for None and bad embedding settings, and refuse a source or destination that calls its engine ([c888c338](https://github.com/assetcorp/narsil/commit/c888c338))
- **python:** raise the rerank config code, free a kept reducer, refuse a bad write count, and keep a refused off's listener ([d0bcd379](https://github.com/assetcorp/narsil/commit/d0bcd379))
- **python:** refuse a callback's call into the engine that waits for it, and raise the TypeScript error codes ([54922512](https://github.com/assetcorp/narsil/commit/54922512))
- **python:** convert a dict that changes during conversion, raise NarsilError for an out-of-range date, and pin colorama for Windows ([673ce416](https://github.com/assetcorp/narsil/commit/673ce416))
- **python:** read a refused dict's ID without running its lookup hooks ([38ae0a66](https://github.com/assetcorp/narsil/commit/38ae0a66))
- **python:** keep callbacks alive through query suggestions, free them with their index, and keep mapping IDs in batch failures ([79ba1a44](https://github.com/assetcorp/narsil/commit/79ba1a44))
- **python:** report unconvertible batch documents, free engines that callbacks refer to, and refuse a stalled nonblocking write ([73725214](https://github.com/assetcorp/narsil/commit/73725214))

### ❤️ Thank You

- assetcorp