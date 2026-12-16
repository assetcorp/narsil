# Narsil in Go

The module `github.com/assetcorp/narsil/packages/go/engine` embeds the engine in a Go program, while the separate module `github.com/assetcorp/narsil/packages/go` is the client that calls a server.

## Find the installed version and its API

1. Read the version of `github.com/assetcorp/narsil/packages/go/engine` from `go.mod`. Its releases have tags of the form `packages/go/engine/vX.Y.Z`, while `go.mod` records the plain `vX.Y.Z` form.
2. The module needs Go 1.26 or later and a C compiler, because it compiles Narsil's C core through cgo.
3. Take every type and function from `https://pkg.go.dev/github.com/assetcorp/narsil/packages/go/engine`. The module's README, which holds a complete example, is in the Go module cache under `github.com/assetcorp/narsil/packages/go/engine@<version>/README.md`.

## Build with it

- `engine.New(ctx, engine.Config{})` keeps every index in memory. Set `Durability: &engine.DurabilityConfig{Directory: dir}` to log every acknowledged write and to find every index again on the next `engine.New`. Call `Shutdown(ctx)` before the program exits.
- Write a schema as an `engine.Schema` of constants such as `engine.FieldString`, `engine.VectorFieldType(384)` for a vector, and `FieldType.WithOptions` with `engine.TextFieldSortable`, `TextFieldPattern`, or `TextFieldPartial` for a text option. Build each document with `engine.DocumentFromMap`.
- `engine.QueryParams` takes the fields of the TypeScript `query` in Go's style. Wrap each optional number in `engine.Some`.
- A read leaves out vector fields. Pass `engine.ReturnVectors(true)` to `Get` or `GetMultiple`, or set it as `QueryParams.Document` or `ListParams.Document`, to get them back, or set `ReturnVectors: true` in the `engine.IndexConfig`.
- Every fallible method returns an `*engine.Error`, which `engine.AsError` unwraps, and its `Code` matches the TypeScript code for the same input, such as `engine.CodeDocValidationFailed`.
- Goroutines share one copy of each index, which the engine searches from a pool of goroutines once the index holds 1,000 documents.
- Write embedding adapters, rerank adapters, tokenizers, stop word functions, and plugins in Go, and register each one by name with `RegisterEmbeddingAdapter`, `RegisterRerankAdapter`, `RegisterTokenizer`, or `RegisterStopWords`, or pass it in `engine.Config`.
- Go turns cgo off when it cross-compiles, so a cross-compiled program needs cgo turned back on and a C compiler for the target. Cgo can't use the Microsoft Visual C++ compiler, so a Windows build needs MinGW-w64, Zig, or llvm-mingw, and a macOS build needs a Mac.

## Call a server

Releases of the client module `github.com/assetcorp/narsil/packages/go` have tags of the form `packages/go/vX.Y.Z`. `narsil.New(narsil.Config{URLs: []string{url}, APIKey: key})` returns a client with a typed method for every route of the server. The client module needs neither cgo nor a C compiler.
