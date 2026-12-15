package engine

import (
	"fmt"
	"math"
	"sync/atomic"

	"github.com/assetcorp/narsil/packages/go/engine/internal/index/analysis"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
	"github.com/assetcorp/narsil/packages/go/engine/internal/schema"
)

func inspectEmbedder(adapter model.EmbeddingAdapter) (checked *safeEmbedder, err error) {
	defer func() {
		if recover() != nil {
			checked, err = nil, narsilerr.New(CodeEmbeddingConfigInvalid, "The adapter failed to report its dimensions", nil)
		}
	}()
	full := adapter.Dimensions()
	if full <= 0 || uint64(full) > math.MaxUint32 {
		return nil, narsilerr.New(CodeEmbeddingConfigInvalid, "Adapter dimensions must be a positive 32-bit integer",
			map[string]any{"dimensions": full})
	}
	minimum := full
	if variable, ok := adapter.(model.VariableEmbeddingAdapter); ok {
		minimum = variable.MinDimensions()
		if minimum < 1 || minimum > full {
			return nil, narsilerr.New(CodeEmbeddingConfigInvalid, "Adapter minDimensions must be between 1 and dimensions",
				map[string]any{"dimensions": full, "minDimensions": minimum})
		}
	}
	return &safeEmbedder{adapter: adapter, full: full, minimum: minimum}, nil
}

type indexEmbedding struct {
	index      string
	name       string
	dimensions int
	implicit   bool
	instance   *safeEmbedder
	group      *embeddingGroup
}

func (e *indexEmbedding) adapter() *safeEmbedder {
	if e == nil {
		return nil
	}
	if e.group != nil {
		return e.group.current.Load()
	}
	return e.instance
}

func (e *indexEmbedding) validate(adapter *safeEmbedder) error {
	if e == nil || adapter == nil {
		return nil
	}
	minimum := adapter.minimum
	if e.implicit {
		minimum = adapter.full
	}
	if e.dimensions >= minimum && e.dimensions <= adapter.full {
		return nil
	}
	return narsilerr.New(CodeEmbeddingDimensionMismatch,
		fmt.Sprintf("Index %q requires %d dimensions, but its embedding adapter supports %d to %d for this setting",
			e.index, e.dimensions, minimum, adapter.full),
		map[string]any{"indexName": e.index, "adapter": e.name, "expected": e.dimensions,
			"actual": adapter.full, "minDimensions": minimum})
}

type embeddingGroup struct {
	current  atomic.Pointer[safeEmbedder]
	members  map[*indexEmbedding]struct{}
	shortest *indexEmbedding
	longest  *indexEmbedding
	implicit *indexEmbedding
}

func (g *embeddingGroup) include(e *indexEmbedding) {
	if g.shortest == nil || e.dimensions < g.shortest.dimensions {
		g.shortest = e
	}
	if g.longest == nil || e.dimensions > g.longest.dimensions {
		g.longest = e
	}
	if e.implicit && (g.implicit == nil || e.dimensions < g.implicit.dimensions) {
		g.implicit = e
	}
}

func (r *adapterRegistry) releaseEmbedding(e *indexEmbedding) {
	if e == nil || e.group == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	g := e.group
	delete(g.members, e)
	if len(g.members) == 0 {
		delete(r.groups, e.name)
	} else if g.shortest == e || g.longest == e || g.implicit == e {
		g.shortest, g.longest, g.implicit = nil, nil, nil
		for member := range g.members {
			g.include(member)
		}
	}
}

func inspectNamedEmbedder(name string, adapter model.EmbeddingAdapter) (*safeEmbedder, error) {
	if analysis.IsBlank(name) || adapter == nil {
		return nil, narsilerr.New(CodeEmbeddingConfigInvalid, "An embedding adapter needs a non-empty name and an embed method", nil)
	}
	return inspectEmbedder(adapter)
}

func (r *adapterRegistry) registerEmbedding(name string, checked *safeEmbedder) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if g := r.groups[name]; g != nil {
		for _, required := range []*indexEmbedding{g.shortest, g.longest, g.implicit} {
			if err := required.validate(checked); err != nil {
				return err
			}
		}
		g.current.Store(checked)
	}
	r.embedding.Set(name, checked)
	return nil
}

func (r *adapterRegistry) bind(index string, config *model.EmbeddingFieldConfig, parsed *schema.Parsed, creating bool, instance *safeEmbedder) (*indexEmbedding, error) {
	if config == nil {
		return nil, nil
	}
	dimensions, err := schema.EmbeddingDimensions(config, parsed)
	if err != nil {
		return nil, err
	}
	name, named := config.Adapter.RegisteredName()
	e := &indexEmbedding{index: index, name: name, dimensions: dimensions, implicit: !config.Dimensions.IsSet()}
	if !named {
		if instance == nil {
			instance = r.fallback
		}
		if instance == nil && creating {
			return nil, narsilerr.New(CodeEmbeddingConfigInvalid, "Embedding config requires an adapter on the index or the instance", nil)
		}
		e.instance = instance
		return e, e.validate(instance)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	adapter, found := r.embedding.Get(name)
	if !found && creating {
		return nil, narsilerr.New(CodeEmbeddingConfigInvalid, fmt.Sprintf("Embedding adapter %q is not registered on this engine", name),
			map[string]any{"adapter": name, "available": r.embedding.Keys()})
	}
	if err := e.validate(adapter); err != nil {
		return nil, err
	}
	g := r.groups[name]
	if g == nil {
		g = &embeddingGroup{members: make(map[*indexEmbedding]struct{})}
		g.current.Store(adapter)
		r.groups[name] = g
	}
	e.group = g
	g.members[e] = struct{}{}
	g.include(e)
	return e, nil
}
