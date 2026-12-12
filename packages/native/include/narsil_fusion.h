#ifndef NARSIL_FUSION_H
#define NARSIL_FUSION_H

#include "narsil_core.h"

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

narsil_status narsil_identity_ranks(narsil_workspace *workspace, const narsil_hit_identities *input, uint32_t *ranks);

narsil_status narsil_select_merged_page(const narsil_merged_page *page, uint32_t *positions, size_t capacity);

narsil_status narsil_rank_weights(double weight, uint32_t constant, double *scores, uint32_t count);

narsil_status narsil_sum_statistics(const uint64_t *parts, size_t count, size_t width, uint64_t *totals);

narsil_status narsil_fuse(narsil_workspace *workspace, const narsil_fusion_request *request,
                          narsil_fusion_output *output);

#ifdef __cplusplus
}
#endif

#endif
