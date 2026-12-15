## 0.3.1 (2026-12-15)

### 🚀 Features

- **clients:** expose the embedding length when creating an index ([0693ee4e7](https://github.com/assetcorp/narsil/commit/0693ee4e7))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.3.0 (2026-12-13)

### 🚀 Features

- **search:** serve multi-search on Rust clusters and React Native ([c54c29c9](https://github.com/assetcorp/narsil/commit/c54c29c9))
- **search:** share native ranking across engines and merge distributed groups ([c21c7a5e](https://github.com/assetcorp/narsil/commit/c21c7a5e))
- **search:** search multiple indexes independently or as one ranking ([afea7f9d](https://github.com/assetcorp/narsil/commit/afea7f9d))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.2.2 (2026-12-12)

### 🚀 Features

- **clients:** regenerate the Go and Python clients with foldMarks ([9d79aec2](https://github.com/assetcorp/narsil/commit/9d79aec2))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.2.1 (2026-11-24)

### 🚀 Features

- **clients:** let the Python and Go clients ask for vector fields on a document read ([3841b148](https://github.com/assetcorp/narsil/commit/3841b148))

### 🩹 Fixes

- **release:** rewrite every Cargo.lock that pins a released crate by path ([254b8c63](https://github.com/assetcorp/narsil/commit/254b8c63))

### ❤️ Thank You

- assetcorp @assetcorp

## 0.2.0 (2026-11-14)

### 🚀 Features

- **clients:** carry the saved and log sizes in the Python and Go stats models ([b52c4c95](https://github.com/assetcorp/narsil/commit/b52c4c95))
- **python:** follow the change feed from the Python client through the changes extra ([76909605](https://github.com/assetcorp/narsil/commit/76909605))
- **python:** add the delali-narsil package that searches inside a Python process ([9f486f6e](https://github.com/assetcorp/narsil/commit/9f486f6e))

### 🩹 Fixes

- answer query suggestions, cluster health, grouping, and /version correctly ([7511228b](https://github.com/assetcorp/narsil/commit/7511228b))
- **memory:** count only memory that no file backs in the process figure ([0cf8f065](https://github.com/assetcorp/narsil/commit/0cf8f065))
- **changes:** read binary values as vectors only at the paths that subscribed lists, and accept a resync as the first message ([613748e3](https://github.com/assetcorp/narsil/commit/613748e3))
- **python:** refuse a callback's call into the engine that waits for it, and raise the TypeScript error codes ([54922512](https://github.com/assetcorp/narsil/commit/54922512))
- **python:** convert a dict that changes during conversion, raise NarsilError for an out-of-range date, and pin colorama for Windows ([673ce416](https://github.com/assetcorp/narsil/commit/673ce416))

### ❤️ Thank You

- assetcorp

## 0.1.1 (2026-11-11)

### 🚀 Features

- **clients:** encode non-finite hit scores in HTTP and the Python and Go clients ([59372fd1](https://github.com/assetcorp/narsil/commit/59372fd1))

### 🩹 Fixes

- **ci:** allow the crate's publish workflow a trusted-publishing token and regenerate the OpenAPI file and clients ([1abda565](https://github.com/assetcorp/narsil/commit/1abda565))

### ❤️ Thank You

- assetcorp