package model

type Registered[V any] struct {
	byName map[string]V
	order  []string
}

func (r *Registered[V]) Set(name string, value V) {
	if r.byName == nil {
		r.byName = make(map[string]V)
	}
	if _, held := r.byName[name]; !held {
		r.order = append(r.order, name)
	}
	r.byName[name] = value
}

func (r *Registered[V]) Get(name string) (V, bool) {
	value, held := r.byName[name]
	return value, held
}

func (r *Registered[V]) Keys() []string {
	return append([]string{}, r.order...)
}

func (r *Registered[V]) Each(visit func(V)) {
	for _, name := range r.order {
		visit(r.byName[name])
	}
}
