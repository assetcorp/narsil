package narsil

import (
	"context"
	"io"
	"net/url"
)

func (o *Operations) Checkpoint(ctx context.Context, name string, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/_checkpoint",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[OkResponse](answer)
}

func (o *Operations) RebuildAnalysis(ctx context.Context, name string, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/_rebuild-analysis",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}

func (o *Operations) ChangeAnalysis(ctx context.Context, name string, body *ChangeAnalysisBody, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/_change-analysis",
	}
	request.contentType = "application/json"
	if body != nil {
		payload, err := encodeJSON(body)
		if err != nil {
			return nil, err
		}
		request.payload = payload
	} else {
		request.contentType = ""
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}

type SnapshotParams struct {
	QueryHistory *string
}

func (o *Operations) Snapshot(ctx context.Context, name string, params SnapshotParams, options ...CallOption) (*ResponseStream, error) {
	request := exchange{
		method:        "GET",
		path:          "/indexes/" + escapePathSegment(name) + "/snapshot",
		carriesCorpus: true,
	}
	query := url.Values{}
	if params.QueryHistory != nil {
		query.Set("queryHistory", string(*params.QueryHistory))
	}
	request.query = query
	return o.transport.stream(ctx, request, options)
}

func (o *Operations) VectorMaintenanceStatus(ctx context.Context, name string, options ...CallOption) (*VectorMaintenanceResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/vector-maintenance",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[VectorMaintenanceResponse](answer)
}

func (o *Operations) CompactVectors(ctx context.Context, name string, body *VectorFieldBody, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/vectors/_compact",
	}
	request.contentType = "application/json"
	if body != nil {
		payload, err := encodeJSON(body)
		if err != nil {
			return nil, err
		}
		request.payload = payload
	} else {
		request.contentType = ""
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[OkResponse](answer)
}

func (o *Operations) OptimizeVectors(ctx context.Context, name string, body *VectorFieldBody, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/vectors/_optimize",
	}
	request.contentType = "application/json"
	if body != nil {
		payload, err := encodeJSON(body)
		if err != nil {
			return nil, err
		}
		request.payload = payload
	} else {
		request.contentType = ""
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}

func (o *Operations) Rebalance(ctx context.Context, name string, body RebalanceBody, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/_rebalance",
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
	return decodePointer[TaskRecord](answer)
}

func (o *Operations) UpdatePartitionConfig(ctx context.Context, name string, body *PartitionConfig, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/partition-config",
	}
	request.contentType = "application/json"
	if body != nil {
		payload, err := encodeJSON(body)
		if err != nil {
			return nil, err
		}
		request.payload = payload
	} else {
		request.contentType = ""
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[OkResponse](answer)
}

func (o *Operations) GetSynonyms(ctx context.Context, name string, options ...CallOption) (*SynonymSetBody, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/synonyms",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[SynonymSetBody](answer)
}

func (o *Operations) UpdateSynonyms(ctx context.Context, name string, body SynonymSetBody, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/synonyms",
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

func (o *Operations) UpdateBM25(ctx context.Context, name string, body BM25Params, options ...CallOption) (*OkResponse, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/bm25",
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

func (o *Operations) Restore(ctx context.Context, name string, body io.Reader, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method:        "POST",
		path:          "/indexes/" + escapePathSegment(name) + "/restore",
		carriesCorpus: true,
	}
	request.contentType = "application/x-tar"
	request.upload = body
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}

func (o *Operations) ExportDocuments(ctx context.Context, name string, options ...CallOption) (*ResponseStream, error) {
	request := exchange{
		method:        "GET",
		path:          "/indexes/" + escapePathSegment(name) + "/export",
		carriesCorpus: true,
	}
	return o.transport.stream(ctx, request, options)
}

func (o *Operations) ImportDocumentExport(ctx context.Context, name string, body io.Reader, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method:        "POST",
		path:          "/indexes/" + escapePathSegment(name) + "/import",
		carriesCorpus: true,
	}
	request.contentType = "application/x-ndjson"
	request.upload = body
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}
