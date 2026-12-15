package narsil

import (
	"context"
	"net/url"
)

func (o *Operations) QuerySuggestionsStatus(ctx context.Context, name string, options ...CallOption) (*QuerySuggestionsStatus, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[QuerySuggestionsStatus](answer)
}

func (o *Operations) UpdateQuerySuggestions(ctx context.Context, name string, body QuerySuggestionsSetting, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "PUT",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions",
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

func (o *Operations) RecordQuery(ctx context.Context, name string, body RecordQueryBody, options ...CallOption) (*RecordQueryResult, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions/record",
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
	return decodePointer[RecordQueryResult](answer)
}

func (o *Operations) BuildQuerySuggestions(ctx context.Context, name string, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions/build",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}

type PreviewQuerySuggestionsParams struct {
	Limit *float64
}

func (o *Operations) PreviewQuerySuggestions(ctx context.Context, name string, params PreviewQuerySuggestionsParams, options ...CallOption) (*QuerySuggestionsPreview, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions/preview",
	}
	query := url.Values{}
	if params.Limit != nil {
		query.Set("limit", formatNumber(float64(*params.Limit)))
	}
	request.query = query
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[QuerySuggestionsPreview](answer)
}

func (o *Operations) ReadQueryBans(ctx context.Context, name string, options ...CallOption) (*QueryBansBody, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions/bans",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[QueryBansBody](answer)
}

func (o *Operations) ReplaceQueryBans(ctx context.Context, name string, body QueryBansBody, options ...CallOption) (*QueryBansBody, error) {
	request := exchange{
		method: "PUT",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions/bans",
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
	return decodePointer[QueryBansBody](answer)
}

func (o *Operations) RemoveQuery(ctx context.Context, name string, body RemoveQueryBody, options ...CallOption) (*RemoveQueryResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions/remove",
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
	return decodePointer[RemoveQueryResponse](answer)
}

func (o *Operations) AddManualSuggestion(ctx context.Context, name string, body ManualQuerySuggestion, options ...CallOption) (*ManualSuggestionResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/query-suggestions/manual",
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
	return decodePointer[ManualSuggestionResponse](answer)
}
