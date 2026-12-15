package narsil

import (
	"context"
)

func (o *Operations) GetSync(ctx context.Context, name string, options ...CallOption) (*SyncStatus, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/sync",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[SyncStatus](answer)
}

func (o *Operations) UpdateSync(ctx context.Context, name string, body SyncSetting, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "PUT",
		path:   "/indexes/" + escapePathSegment(name) + "/sync",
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
	return decodePointer[OkResponse](answer)
}

func (o *Operations) SyncSnapshot(ctx context.Context, name string, options ...CallOption) (*ResponseStream, error) {
	request := exchange{
		method:        "GET",
		path:          "/indexes/" + escapePathSegment(name) + "/sync/snapshot",
		carriesCorpus: true,
	}
	return o.transport.stream(ctx, request, options)
}
