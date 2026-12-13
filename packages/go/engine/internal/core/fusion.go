package core

/*
#include "native/include/narsil_fusion.h"
*/
import "C"

import (
	"math"
	"runtime"
)

type FusionStrategy uint32

const (
	FusionReciprocalRank FusionStrategy = C.NARSIL_FUSION_RRF
	FusionLinear         FusionStrategy = C.NARSIL_FUSION_LINEAR
)

type FusionLeg struct {
	Keys   []uint32
	Scores []float64
}

type FusionRequest struct {
	Strategy     FusionStrategy
	RankConstant float64
	Alpha        float64
	Text         FusionLeg
	Vector       FusionLeg
	IDRanks      []uint32
}

type FusionOutput struct {
	Keys   []uint32
	Scores []float64
}

func (leg *FusionLeg) native(held *pins) (C.narsil_fusion_leg, bool) {
	if len(leg.Keys) != len(leg.Scores) || len(leg.Keys) > math.MaxUint32 {
		return C.narsil_fusion_leg{}, false
	}
	return C.narsil_fusion_leg{
		keys:   (*C.uint32_t)(pinned(held, leg.Keys)),
		scores: (*C.double)(pinned(held, leg.Scores)),
		count:  C.uint32_t(len(leg.Keys)),
	}, true
}

func (w *Workspace) Fuse(request *FusionRequest, output *FusionOutput) (uint32, error) {
	if request == nil || output == nil || request.Strategy > FusionLinear || len(request.IDRanks) > math.MaxUint32 {
		return 0, &StatusError{Operation: "fuse", Status: StatusInvalidArgument}
	}
	var held pins
	defer held.release()
	text, textValid := request.Text.native(&held)
	vector, vectorValid := request.Vector.native(&held)
	if !textValid || !vectorValid {
		return 0, &StatusError{Operation: "fuse", Status: StatusInvalidArgument}
	}
	native := C.narsil_fusion_request{
		strategy:      C.uint32_t(request.Strategy),
		rank_constant: C.double(request.RankConstant),
		alpha:         C.double(request.Alpha),
		text:          text,
		vector:        vector,
		id_ranks:      (*C.uint32_t)(pinned(&held, request.IDRanks)),
		key_count:     C.uint32_t(len(request.IDRanks)),
	}
	out := output.native(&held)
	status := C.narsil_fuse(w.pointer(), &native, &out)
	runtime.KeepAlive(w)
	if err := statusError("fuse", status); err != nil {
		return 0, err
	}
	return uint32(out.count), nil
}

func (w *Workspace) Identities(units []uint16, offsets []uint32, countOnly bool) ([]uint32, uint64, error) {
	if len(offsets)%2 != 1 || len(offsets) > math.MaxUint32 || len(units) > math.MaxUint32 {
		return nil, 0, &StatusError{Operation: "identityRanks", Status: StatusInvalidArgument}
	}
	var held pins
	defer held.release()
	input := C.narsil_hit_identities{
		units:   (*C.uint16_t)(pinned(&held, units)),
		length:  C.size_t(len(units)),
		offsets: (*C.uint32_t)(pinned(&held, offsets)),
		count:   C.uint32_t(len(offsets) / 2),
	}
	if countOnly {
		var count C.uint64_t
		status := C.narsil_count_identities(w.pointer(), &input, &count)
		runtime.KeepAlive(w)
		return nil, uint64(count), statusError("countIdentities", status)
	}
	ranks := make([]uint32, len(offsets)/2)
	status := C.narsil_identity_ranks(w.pointer(), &input, (*C.uint32_t)(pinned(&held, ranks)))
	runtime.KeepAlive(w)
	return ranks, 0, statusError("identityRanks", status)
}

func (output FusionOutput) native(held *pins) C.narsil_fusion_output {
	return C.narsil_fusion_output{
		keys:     (*C.uint32_t)(pinned(held, output.Keys)),
		scores:   (*C.double)(pinned(held, output.Scores)),
		capacity: uint32Length(min(len(output.Keys), len(output.Scores))),
	}
}

func (w *Workspace) WeightedOrder(offsets, ranks []uint32, weights []float64, k uint32) (FusionOutput, error) {
	if len(offsets) != len(weights)+1 || len(weights) >= math.MaxUint32 || len(ranks) > math.MaxUint32 {
		return FusionOutput{}, &StatusError{Operation: "weightedOrder", Status: StatusInvalidArgument}
	}
	var held pins
	defer held.release()
	input := C.narsil_weighted_rankings{
		offsets: (*C.uint32_t)(pinned(&held, offsets)), lists: C.uint32_t(len(weights)),
		weights: (*C.double)(pinned(&held, weights)), constant: C.uint32_t(k),
		id_ranks: (*C.uint32_t)(pinned(&held, ranks)), count: C.uint32_t(len(ranks)),
	}
	result := FusionOutput{Keys: make([]uint32, len(ranks)), Scores: make([]float64, len(ranks))}
	out := result.native(&held)
	status := C.narsil_weighted_order(w.pointer(), &input, &out)
	runtime.KeepAlive(w)
	return result, statusError("weightedOrder", status)
}

func (w *Workspace) Rerank(scores, adapter []float64, ranks []uint32) (FusionOutput, error) {
	if len(adapter) != len(ranks) || len(scores) > math.MaxUint32 || len(adapter) > len(scores) {
		return FusionOutput{}, &StatusError{Operation: "rerank", Status: StatusInvalidArgument}
	}
	var held pins
	defer held.release()
	input := C.narsil_rerank_request{
		scores: (*C.double)(pinned(&held, scores)), count: C.uint32_t(len(scores)),
		adapter: (*C.double)(pinned(&held, adapter)), window: C.uint32_t(len(adapter)),
		id_ranks: (*C.uint32_t)(pinned(&held, ranks)),
	}
	result := FusionOutput{Keys: make([]uint32, len(scores)), Scores: make([]float64, len(scores))}
	out := result.native(&held)
	status := C.narsil_rerank(w.pointer(), &input, &out)
	runtime.KeepAlive(w)
	return result, statusError("rerank", status)
}

func (w *Workspace) PlaceMergedPins(ranks []uint32, positions []uint64, depth uint32) ([]int32, uint64, error) {
	n := len(ranks) - len(positions)
	if n < 0 || n > math.MaxInt32 || len(positions) > math.MaxInt32 {
		return nil, 0, &StatusError{Operation: "placeMergedPins", Status: StatusInvalidArgument}
	}
	var held pins
	defer held.release()
	input := C.narsil_merged_pins{
		id_ranks: (*C.uint32_t)(pinned(&held, ranks)), count: C.uint32_t(n),
		positions: (*C.uint64_t)(pinned(&held, positions)), pins: C.uint32_t(len(positions)), depth: C.uint32_t(depth),
	}
	order := make([]int32, len(ranks))
	out := C.narsil_merged_pin_output{entries: (*C.int32_t)(pinned(&held, order)), capacity: C.size_t(len(order))}
	status := C.narsil_place_merged_pins(w.pointer(), &input, &out)
	runtime.KeepAlive(w)
	return order[:out.count], uint64(out.extra), statusError("placeMergedPins", status)
}

func SumStatistics(parts, totals []uint64) error {
	var held pins
	defer held.release()
	status := C.narsil_sum_statistics((*C.uint64_t)(pinned(&held, parts)), C.size_t(len(parts)), C.size_t(len(totals)), (*C.uint64_t)(pinned(&held, totals)))
	return statusError("sumStatistics", status)
}

func FieldAverages(documents uint64, lengths []uint64) ([]float64, error) {
	var held pins
	defer held.release()
	out := make([]float64, len(lengths))
	status := C.narsil_field_averages(C.uint64_t(documents), (*C.uint64_t)(pinned(&held, lengths)), C.size_t(len(lengths)), (*C.double)(pinned(&held, out)))
	return out, statusError("fieldAverages", status)
}

type MergeLimits struct {
	Depth                                      uint64
	Offset, Limit, Window, Fixed, Rerank, Pins uint32
	Positional, Hybrid                         bool
}

func MergedDepths(limits MergeLimits) (int, int, error) {
	input := C.narsil_merge_limits{
		depth: C.uint64_t(limits.Depth), offset: C.uint32_t(limits.Offset), limit: C.uint32_t(limits.Limit), window: C.uint32_t(limits.Window),
		positional: coreFlag(limits.Positional), hybrid: coreFlag(limits.Hybrid), fixed: C.uint32_t(limits.Fixed), rerank: C.uint32_t(limits.Rerank), pins: C.uint32_t(limits.Pins),
	}
	var result C.narsil_merge_depths
	status := C.narsil_merged_depths(&input, &result)
	return int(result.needed), int(result.counted), statusError("mergedDepths", status)
}

type MergeCounts struct {
	Total, Text, Vectors, Distinct, Ranked, Extra uint64
	Exact, Hybrid                                 bool
}

func MergedCount(c MergeCounts) (int, bool, error) {
	input := C.narsil_merge_counts{
		total: C.uint64_t(c.Total), exact: C.uint64_t(coreFlag(c.Exact)), hybrid: C.uint64_t(coreFlag(c.Hybrid)), text: C.uint64_t(c.Text),
		vectors: C.uint64_t(c.Vectors), distinct: C.uint64_t(c.Distinct), ranked: C.uint64_t(c.Ranked), extra: C.uint64_t(c.Extra),
	}
	var totals [2]C.uint64_t
	status := C.narsil_merged_count(&input, &totals[0])
	return int(totals[0]), totals[1] != 0, statusError("mergedCount", status)
}

type MergedPage struct {
	Entries                     []byte
	Offset, Limit, Skip, Window uint32
	Depth                       uint64
	Positional                  bool
}

func ResumeMergedPage(request MergedPage) ([]uint32, int, uint64, error) {
	const header = 3
	var held pins
	defer held.release()
	resume := C.narsil_page_resume{
		page: C.narsil_merged_page{
			entries: (*C.uint8_t)(pinned(&held, request.Entries)), count: uint32Length(len(request.Entries)),
			offset: C.uint32_t(request.Offset), limit: C.uint32_t(request.Limit),
		},
		skip: C.uint32_t(request.Skip), window: C.uint32_t(request.Window), depth: C.uint64_t(request.Depth),
	}
	if request.Positional {
		resume.positional = 1
	}
	var next C.uint64_t
	positions := make([]uint32, header+int(request.Limit))
	status := C.narsil_resume_merged_page(&resume, (*C.uint32_t)(pinned(&held, positions)), C.size_t(len(positions)), &next)
	return positions[header : header+positions[0]], int(positions[1]) - 1, uint64(next), statusError("resumeMergedPage", status)
}
