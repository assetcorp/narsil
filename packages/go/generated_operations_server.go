package narsil

import (
	"context"
)

func (o *Operations) IsAlive(ctx context.Context, options ...CallOption) (*LivenessResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/livez",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[LivenessResponse](answer)
}

func (o *Operations) IsReady(ctx context.Context, options ...CallOption) (*ReadinessResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/readyz",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[ReadinessResponse](answer)
}

func (o *Operations) Health(ctx context.Context, options ...CallOption) (*ReadinessResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/health",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[ReadinessResponse](answer)
}

func (o *Operations) Version(ctx context.Context, options ...CallOption) (*VersionResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/version",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[VersionResponse](answer)
}

func (o *Operations) Capabilities(ctx context.Context, options ...CallOption) (*CapabilitiesResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/capabilities",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[CapabilitiesResponse](answer)
}

func (o *Operations) GetMemoryStats(ctx context.Context, options ...CallOption) (*MemoryStatsResponse, error) {
	request := exchange{
		method: "GET",
		path:   "/stats/memory",
	}
	answer, err := o.transport.exchange(ctx, request, options)
	if err != nil {
		return nil, err
	}
	return decodePointer[MemoryStatsResponse](answer)
}
