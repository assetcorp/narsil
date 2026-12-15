package engine

import (
	"context"
	"fmt"
	"reflect"
	"sort"
	"strings"
	"sync"

	"github.com/assetcorp/narsil/packages/go/engine/internal/index/analysis"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

type adapterRegistry struct {
	mu        sync.RWMutex
	fallback  *safeEmbedder
	embedding model.Registered[*safeEmbedder]
	groups    map[string]*embeddingGroup
	rerank    model.Registered[model.RerankAdapter]
	analysis  *analysis.Registry
}

func newAdapterRegistry(config model.Config) (*adapterRegistry, error) {
	registry := &adapterRegistry{groups: make(map[string]*embeddingGroup), analysis: analysis.NewRegistry()}
	if config.Embedding != nil {
		checked, err := inspectEmbedder(config.Embedding)
		if err != nil {
			return nil, err
		}
		registry.fallback = checked
	}
	for _, name := range sortedNames(config.EmbeddingAdapters) {
		checked, err := inspectNamedEmbedder(name, config.EmbeddingAdapters[name])
		if err != nil {
			return nil, err
		}
		registry.embedding.Set(name, checked)
	}
	for _, name := range sortedNames(config.RerankAdapters) {
		if err := validateRerankAdapter(name, config.RerankAdapters[name]); err != nil {
			return nil, err
		}
		registry.rerank.Set(name, config.RerankAdapters[name])
	}
	for _, name := range sortedNames(config.Tokenizers) {
		if err := registry.analysis.RegisterTokenizer(name, config.Tokenizers[name]); err != nil {
			return nil, err
		}
	}
	for _, name := range sortedNames(config.StopWordSets) {
		if err := registry.analysis.RegisterStopWords(name, config.StopWordSets[name]); err != nil {
			return nil, err
		}
	}
	return registry, nil
}

func sortedNames[V any](values map[string]V) []string {
	names := make([]string, 0, len(values))
	for name := range values {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

func valuesInNameOrder[V any](values map[string]V) []V {
	ordered := make([]V, 0, len(values))
	for _, name := range sortedNames(values) {
		ordered = append(ordered, values[name])
	}
	return ordered
}

func validateRerankAdapter(name string, adapter model.RerankAdapter) error {
	if strings.TrimSpace(name) == "" {
		return narsilerr.New(narsilerr.CodeRerankConfigInvalid, "A rerank adapter needs a non-empty string name", map[string]any{})
	}
	if adapter == nil {
		return narsilerr.New(narsilerr.CodeRerankConfigInvalid, fmt.Sprintf("Rerank adapter %q must provide a rerank function", name),
			map[string]any{"adapter": name})
	}
	return nil
}

func (registry *adapterRegistry) rerankerNames() []string {
	registry.mu.RLock()
	defer registry.mu.RUnlock()
	return registry.rerank.Keys()
}

func (registry *adapterRegistry) reranker(name string) (model.RerankAdapter, bool) {
	registry.mu.RLock()
	defer registry.mu.RUnlock()
	return registry.rerank.Get(name)
}

func (registry *adapterRegistry) shutdown(ctx context.Context) []error {
	registry.mu.RLock()
	seen := map[any]struct{}{}
	var closers []model.AdapterShutdown
	collect := func(candidate any) {
		closer, closes := candidate.(model.AdapterShutdown)
		if !closes {
			return
		}
		if reflect.ValueOf(candidate).Comparable() {
			if _, done := seen[candidate]; done {
				return
			}
			seen[candidate] = struct{}{}
		}
		closers = append(closers, closer)
	}
	if registry.fallback != nil {
		collect(registry.fallback.adapter)
	}
	registry.embedding.Each(func(adapter *safeEmbedder) { collect(adapter.adapter) })
	registry.rerank.Each(func(adapter model.RerankAdapter) { collect(adapter) })
	registry.mu.RUnlock()
	var failures []error
	for _, closer := range closers {
		if err := shutdownSafely(ctx, closer); err != nil {
			failures = append(failures, err)
		}
	}
	return failures
}

func shutdownSafely(ctx context.Context, closer model.AdapterShutdown) (err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("an adapter panicked while shutting down: %v", recovered)
		}
	}()
	return closer.Shutdown(ctx)
}

func (n *Narsil) RegisterEmbeddingAdapter(name string, adapter EmbeddingAdapter) error {
	if n.stopping.Err() != nil {
		return engineShutDown()
	}
	checked, err := inspectNamedEmbedder(name, adapter)
	if err != nil {
		return err
	}
	leave, err := n.enter()
	if err != nil {
		return err
	}
	defer leave()
	return n.adapters.registerEmbedding(name, checked)
}

func (n *Narsil) RegisterRerankAdapter(name string, adapter RerankAdapter) error {
	leave, err := n.enter()
	if err != nil {
		return err
	}
	defer leave()
	if err := validateRerankAdapter(name, adapter); err != nil {
		return err
	}
	n.adapters.mu.Lock()
	n.adapters.rerank.Set(name, adapter)
	n.adapters.mu.Unlock()
	return nil
}

func (n *Narsil) RegisterTokenizer(name string, tokenizer Tokenizer) error {
	leave, err := n.enter()
	if err != nil {
		return err
	}
	defer leave()
	return n.adapters.analysis.RegisterTokenizer(name, tokenizer)
}

func (n *Narsil) RegisterStopWords(name string, stopWords StopWords) error {
	leave, err := n.enter()
	if err != nil {
		return err
	}
	defer leave()
	return n.adapters.analysis.RegisterStopWords(name, stopWords)
}
