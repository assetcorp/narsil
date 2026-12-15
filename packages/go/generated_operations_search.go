package narsil

import (
	"context"
)

func (o *Operations) MultiQuery(ctx context.Context, body HTTPMultiQuery, options ...CallOption) (*HTTPMultiResult, error) {
	request := exchange{
		method:     "POST",
		path:       "/multi-search",
		repeatable: true,
	}
	request.contentType = "application/json"
	payload, err := encodeJSON(body)
	if err != nil {
		return nil, err
	}
	request.payload = payload
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[HTTPMultiResult](answer)
}

func (o *Operations) Query(ctx context.Context, name string, body HTTPQueryParams, options ...CallOption) (*HTTPQueryResult, error) {
	request := exchange{
		method:     "POST",
		path:       "/indexes/" + escapePathSegment(name) + "/search",
		repeatable: true,
	}
	request.contentType = "application/json"
	payload, err := encodeJSON(body)
	if err != nil {
		return nil, err
	}
	request.payload = payload
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[HTTPQueryResult](answer)
}

func (o *Operations) Preflight(ctx context.Context, name string, body HTTPQueryParams, options ...CallOption) (*PreflightResult, error) {
	request := exchange{
		method:     "POST",
		path:       "/indexes/" + escapePathSegment(name) + "/search/preflight",
		repeatable: true,
	}
	request.contentType = "application/json"
	payload, err := encodeJSON(body)
	if err != nil {
		return nil, err
	}
	request.payload = payload
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[PreflightResult](answer)
}

func (o *Operations) Suggest(ctx context.Context, name string, body SuggestParams, options ...CallOption) (*SuggestResult, error) {
	request := exchange{
		method:     "POST",
		path:       "/indexes/" + escapePathSegment(name) + "/suggest",
		repeatable: true,
	}
	request.contentType = "application/json"
	payload, err := encodeJSON(body)
	if err != nil {
		return nil, err
	}
	request.payload = payload
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[SuggestResult](answer)
}
