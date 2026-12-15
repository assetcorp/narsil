package narsil

import (
	"context"
)

func (o *Operations) GetChanges(ctx context.Context, name string, options ...CallOption) (*ChangesStatus, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/changes",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[ChangesStatus](answer)
}

func (o *Operations) UpdateChanges(ctx context.Context, name string, body ChangesSetting, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "PUT",
		path:   "/indexes/" + escapePathSegment(name) + "/changes",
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
