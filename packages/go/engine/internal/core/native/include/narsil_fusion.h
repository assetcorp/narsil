#ifndef NARSIL_FUSION_H
#define NARSIL_FUSION_H

#include "narsil_core.h"

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum { NARSIL_FUSION_RRF = 0, NARSIL_FUSION_LINEAR = 1 } narsil_fusion_strategy;

typedef struct {
  const uint32_t *keys;
  const double *scores;
  uint32_t count;
} narsil_fusion_leg;

typedef struct {
  uint32_t strategy;
  double rank_constant;
  double alpha;
  narsil_fusion_leg text;
  narsil_fusion_leg vector;
  const uint32_t *id_ranks;
  uint32_t key_count;
} narsil_fusion_request;

typedef struct {
  uint32_t *keys;
  double *scores;
  uint32_t capacity;
  uint32_t count;
} narsil_fusion_output;

typedef struct {
  const uint8_t *entries;
  uint32_t count;
  uint32_t offset;
  uint32_t limit;
} narsil_merged_page;

typedef struct {
  const uint16_t *units;
  size_t length;
  const uint32_t *offsets;
  uint32_t count;
} narsil_hit_identities;

typedef struct {
  const uint32_t *offsets;
  const double *weights;
  uint32_t lists;
  uint32_t constant;
  const uint32_t *id_ranks;
  uint32_t count;
} narsil_weighted_rankings;

typedef struct {
  const double *scores;
  uint32_t count;
  const double *adapter;
  const uint32_t *id_ranks;
  uint32_t window;
} narsil_rerank_request;

typedef struct {
  const uint32_t *id_ranks;
  uint32_t count;
  const uint64_t *positions;
  uint32_t pins;
  uint32_t depth;
} narsil_merged_pins;

typedef struct {
  int32_t *entries;
  size_t capacity;
  uint32_t count;
  uint64_t extra;
} narsil_merged_pin_output;

typedef struct {
  narsil_merged_page page;
  uint64_t depth;
  uint32_t positional;
  uint32_t skip;
  uint32_t window;
} narsil_page_resume;

typedef struct {
  uint64_t depth;
  uint32_t offset;
  uint32_t limit;
  uint32_t window;
  uint32_t positional;
  uint32_t hybrid;
  uint32_t fixed;
  uint32_t rerank;
  uint32_t pins;
} narsil_merge_limits;

typedef struct {
  uint32_t needed;
  uint32_t fusion;
  uint32_t counted;
} narsil_merge_depths;

typedef struct {
  uint64_t total;
  uint64_t exact;
  uint64_t hybrid;
  uint64_t text;
  uint64_t vectors;
  uint64_t distinct;
  uint64_t ranked;
  uint64_t extra;
} narsil_merge_counts;

narsil_status narsil_merged_depths(const narsil_merge_limits *limits, narsil_merge_depths *depths);

narsil_status narsil_merged_count(const narsil_merge_counts *input, uint64_t *totals);

narsil_status narsil_count_identities(narsil_workspace *workspace, const narsil_hit_identities *input, uint64_t *count);

narsil_status narsil_field_averages(uint64_t documents, const uint64_t *lengths, size_t count, double *averages);

narsil_status narsil_weighted_order(narsil_workspace *workspace, const narsil_weighted_rankings *request,
                                    narsil_fusion_output *output);

narsil_status narsil_rerank(narsil_workspace *workspace, const narsil_rerank_request *request,
                            narsil_fusion_output *output);

narsil_status narsil_place_merged_pins(narsil_workspace *workspace, const narsil_merged_pins *request,
                                       narsil_merged_pin_output *output);

narsil_status narsil_resume_merged_page(const narsil_page_resume *request, uint32_t *positions, size_t capacity,
                                        uint64_t *next);

narsil_status narsil_identity_ranks(narsil_workspace *workspace, const narsil_hit_identities *input, uint32_t *ranks);

narsil_status narsil_select_merged_page(const narsil_merged_page *page, uint32_t *positions, size_t capacity);

narsil_status narsil_rank_weights(double weight, uint32_t constant, double *scores, uint32_t count);

narsil_status narsil_sparse_weights(double weight, uint32_t constant, const uint64_t *ranks, double *scores,
                                    uint32_t count);

narsil_status narsil_sum_statistics(const uint64_t *parts, size_t count, size_t width, uint64_t *totals);

narsil_status narsil_fuse(narsil_workspace *workspace, const narsil_fusion_request *request,
                          narsil_fusion_output *output);

#ifdef __cplusplus
}
#endif

#endif
