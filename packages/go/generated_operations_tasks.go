package narsil

import (
	"context"
	"net/url"
)

type ListTasksParams struct {
	IndexName *string
	Type      []TaskType
	Status    []TaskStatus
	From      *float64
	Limit     *float64
}

func (o *Operations) ListTasks(ctx context.Context, params ListTasksParams, options ...CallOption) (*TaskListPage, error) {
	request := exchange{
		method: "GET",
		path:   "/tasks",
	}
	query := url.Values{}
	if params.IndexName != nil {
		query.Set("indexName", string(*params.IndexName))
	}
	if params.Type != nil {
		query.Set("type", joinQuery(params.Type[:]))
	}
	if params.Status != nil {
		query.Set("status", joinQuery(params.Status[:]))
	}
	if params.From != nil {
		query.Set("from", formatNumber(float64(*params.From)))
	}
	if params.Limit != nil {
		query.Set("limit", formatNumber(float64(*params.Limit)))
	}
	request.query = query
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskListPage](answer)
}

func (o *Operations) GetTask(ctx context.Context, id string, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "GET",
		path:   "/tasks/" + escapePathSegment(id),
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}

func (o *Operations) CancelTask(ctx context.Context, id string, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "POST",
		path:   "/tasks/" + escapePathSegment(id) + "/_cancel",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}
