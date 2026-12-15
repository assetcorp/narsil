package narsil

import (
	"context"
	"io"
	"net/url"
)

func (o *Operations) Insert(ctx context.Context, name string, body InsertBody, options ...CallOption) (*DocumentIDResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/documents",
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
	return decodePointer[DocumentIDResponse](answer)
}

func (o *Operations) WriteBatch(ctx context.Context, name string, body BatchBody, options ...CallOption) (*BatchResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/documents/_batch",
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
	return decodePointer[BatchResponse](answer)
}

func (o *Operations) ListDocuments(ctx context.Context, name string, body ListParams, options ...CallOption) (*ListResult, error) {
	request := exchange{
		method:     "POST",
		path:       "/indexes/" + escapePathSegment(name) + "/documents/_list",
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
	return decodePointer[ListResult](answer)
}

func (o *Operations) GetMultiple(ctx context.Context, name string, body MultiGetBody, options ...CallOption) (*MultiGetResponse, error) {
	request := exchange{
		method:     "POST",
		path:       "/indexes/" + escapePathSegment(name) + "/documents/_multi-get",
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
	return decodePointer[MultiGetResponse](answer)
}

type ImportNDJSONParams struct {
	Async *string
}

type ImportNDJSONAnswer struct {
	ImportResult *ImportResult
	TaskRecord   *TaskRecord
}

func (o *Operations) ImportNDJSON(ctx context.Context, name string, body io.Reader, params ImportNDJSONParams, options ...CallOption) (*ImportNDJSONAnswer, error) {
	request := exchange{
		method:        "POST",
		path:          "/indexes/" + escapePathSegment(name) + "/documents/_import",
		carriesCorpus: true,
	}
	query := url.Values{}
	if params.Async != nil {
		query.Set("async", string(*params.Async))
	}
	request.query = query
	request.contentType = "application/x-ndjson"
	request.upload = body
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	switch answer.status {
	case 200:
		value, err := decodePointer[ImportResult](answer)
		if err != nil {
			return nil, err
		}
		return &ImportNDJSONAnswer{ImportResult: value}, nil
	case 202:
		value, err := decodePointer[TaskRecord](answer)
		if err != nil {
			return nil, err
		}
		return &ImportNDJSONAnswer{TaskRecord: value}, nil
	}
	return nil, undocumentedStatus(answer)
}

func (o *Operations) WaitForWrites(ctx context.Context, name string, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/_wait-for-writes",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[OkResponse](answer)
}

type GetParams struct {
	Vectors *string
}

func (o *Operations) Get(ctx context.Context, name string, id string, params GetParams, options ...CallOption) (*DocumentResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/documents/" + escapePathSegment(id),
	}
	query := url.Values{}
	if params.Vectors != nil {
		query.Set("vectors", string(*params.Vectors))
	}
	request.query = query
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[DocumentResponse](answer)
}

func (o *Operations) Put(ctx context.Context, name string, id string, body DocumentBody, options ...CallOption) (*DocumentPutResponse, error) {
	request := exchange{
		method: "PUT",
		path:   "/indexes/" + escapePathSegment(name) + "/documents/" + escapePathSegment(id),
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
	return decodePointer[DocumentPutResponse](answer)
}

func (o *Operations) Update(ctx context.Context, name string, id string, body DocumentBody, options ...CallOption) (*DocumentIDResponse, error) {
	request := exchange{
		method: "PATCH",
		path:   "/indexes/" + escapePathSegment(name) + "/documents/" + escapePathSegment(id),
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
	return decodePointer[DocumentIDResponse](answer)
}

type RemoveParams struct {
	Wait *string
}

func (o *Operations) Remove(ctx context.Context, name string, id string, params RemoveParams, options ...CallOption) (*DocumentRemovedResponse, error) {
	request := exchange{
		method: "DELETE",
		path:   "/indexes/" + escapePathSegment(name) + "/documents/" + escapePathSegment(id),
	}
	query := url.Values{}
	if params.Wait != nil {
		query.Set("wait", string(*params.Wait))
	}
	request.query = query
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[DocumentRemovedResponse](answer)
}

func (o *Operations) Has(ctx context.Context, name string, id string, options ...CallOption) (*DocumentExistsResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/documents/" + escapePathSegment(id) + "/_exists",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[DocumentExistsResponse](answer)
}
