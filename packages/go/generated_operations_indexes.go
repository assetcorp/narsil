package narsil

import (
	"context"
)

func (o *Operations) ListIndexes(ctx context.Context, options ...CallOption) (*IndexListResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[IndexListResponse](answer)
}

func (o *Operations) CreateIndex(ctx context.Context, body HTTPCreateIndexBody, options ...CallOption) (*IndexCreatedResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes",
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
	return decodePointer[IndexCreatedResponse](answer)
}

func (o *Operations) DropIndex(ctx context.Context, name string, options ...CallOption) (*IndexDroppedResponse, error) {
	request := exchange{
		method: "DELETE",
		path:   "/indexes/" + escapePathSegment(name),
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[IndexDroppedResponse](answer)
}

func (o *Operations) GetStats(ctx context.Context, name string, options ...CallOption) (*IndexStats, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/stats",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[IndexStats](answer)
}

func (o *Operations) GetPartitionStats(ctx context.Context, name string, options ...CallOption) (*IndexPartitionsResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/partitions",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[IndexPartitionsResponse](answer)
}

func (o *Operations) Clear(ctx context.Context, name string, options ...CallOption) (*IndexClearedResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/_clear",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[IndexClearedResponse](answer)
}

func (o *Operations) Open(ctx context.Context, name string, options ...CallOption) (*IndexStateResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/_open",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[IndexStateResponse](answer)
}

func (o *Operations) Close(ctx context.Context, name string, options ...CallOption) (*IndexStateResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/_close",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[IndexStateResponse](answer)
}

func (o *Operations) CountDocuments(ctx context.Context, name string, options ...CallOption) (*DocumentCountResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/count",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[DocumentCountResponse](answer)
}
