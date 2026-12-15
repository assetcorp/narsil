package narsil

import (
	"context"
)

func (o *Operations) GetClusterTopology(ctx context.Context, options ...CallOption) (*ClusterTopologyResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/cluster",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[ClusterTopologyResponse](answer)
}

func (o *Operations) GetClusterHealth(ctx context.Context, options ...CallOption) (*ClusterHealth, error) {
	request := exchange{
		method: "GET",
		path:   "/cluster/health",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[ClusterHealth](answer)
}

func (o *Operations) GetMetrics(ctx context.Context, options ...CallOption) (string, error) {
	request := exchange{
		method: "GET",
		path:   "/metrics",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return "", err
	}
	return answer.text(), nil
}

func (o *Operations) GetIndexAllocation(ctx context.Context, name string, options ...CallOption) (*ClusterAllocationResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/indexes/" + escapePathSegment(name) + "/cluster",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[ClusterAllocationResponse](answer)
}

func (o *Operations) SetReplicationFactor(ctx context.Context, name string, body ReplicationFactorBody, options ...CallOption) (*ReplicationFactorResponse, error) {
	request := exchange{
		method: "PUT",
		path:   "/indexes/" + escapePathSegment(name) + "/replication-factor",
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
	return decodePointer[ReplicationFactorResponse](answer)
}

func (o *Operations) CreateBackup(ctx context.Context, name string, body CreateBackupBody, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "POST",
		path:   "/indexes/" + escapePathSegment(name) + "/backups",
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

func (o *Operations) ListBackups(ctx context.Context, options ...CallOption) (*BackupListResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/backups",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[BackupListResponse](answer)
}

func (o *Operations) RestoreBackup(ctx context.Context, backup string, body RestoreBackupBody, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "POST",
		path:   "/backups/" + escapePathSegment(backup) + "/_restore",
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

func (o *Operations) DeleteBackup(ctx context.Context, backup string, options ...CallOption) (*TaskRecord, error) {
	request := exchange{
		method: "DELETE",
		path:   "/backups/" + escapePathSegment(backup),
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[TaskRecord](answer)
}
