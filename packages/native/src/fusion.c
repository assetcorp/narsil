#include "../include/narsil_fusion.h"

#include "internal.h"
#include "keyword/scratch.h"
#include "regions.h"

#include "../include/narsil_core.h"

#include <float.h>
#include <math.h>
#include <stddef.h>
#include <stdint.h>

#define MAX_EXACT_TOTAL UINT64_C(9007199254740991)

enum { SURROGATE_BEGIN = 0xd800U, SURROGATE_END = 0xe000U, HIGH_BMP_COUNT = 0x2000U, SURROGATE_COUNT = 0x800U };

static uint32_t ordered_unit(uint16_t unit) {
  if (unit < SURROGATE_BEGIN) { return unit; }
  return unit < SURROGATE_END ? unit + HIGH_BMP_COUNT : unit - SURROGATE_COUNT;
}

static int compare_hit(uint32_t left, const narsil_hit_identities *input, uint32_t right) {
  for (size_t field = 0; field < 2; field++) {
    size_t left_field = ((size_t)left * 2) + field;
    size_t right_field = ((size_t)right * 2) + field;
    uint32_t left_unit = input->offsets[left_field];
    uint32_t right_unit = input->offsets[right_field];
    uint32_t end_a = input->offsets[left_field + 1];
    uint32_t end_b = input->offsets[right_field + 1];
    while (left_unit < end_a && right_unit < end_b) {
      uint16_t left_value = input->units[left_unit++];
      uint16_t right_value = input->units[right_unit++];
      if (left_value != right_value) { return ordered_unit(left_value) < ordered_unit(right_value) ? -1 : 1; }
    }
    if (left_unit != end_a || right_unit != end_b) { return left_unit == end_a ? -1 : 1; }
  }
  return 0;
}

static uint32_t *sort_identities(keyword_scratch *scratch, const narsil_hit_identities *input) {
  uint32_t *order = scratch->order;
  uint32_t *spare = scratch->order_spare;
  for (uint32_t i = 0; i < input->count; i++) { order[i] = i; }
  size_t count = input->count;
  for (size_t width = 1; width < count; width *= 2) {
    for (size_t first = 0; first < count; first += 2 * width) {
      size_t middle = first + width < count ? first + width : count;
      size_t end = middle + width < count ? middle + width : count;
      size_t left = first;
      size_t right = middle;
      for (size_t i = first; i < end; i++) {
        if (left < middle && (right == end || compare_hit(order[left], input, order[right]) <= 0)) {
          spare[i] = order[left++];
        } else {
          spare[i] = order[right++];
        }
      }
    }
    uint32_t *swap = order;
    order = spare;
    spare = swap;
  }
  return order;
}

narsil_status narsil_identity_ranks(narsil_workspace *workspace, const narsil_hit_identities *input, uint32_t *ranks) {
  memory_region offsets;
  memory_region units;
  memory_region output;
  memory_region request;
  if (workspace == NULL || input == NULL || input->count > UINT32_MAX / 2 ||
      !region_of(input, 1, sizeof *input, &request) ||
      !region_of(input->offsets, ((size_t)input->count * 2) + 1, sizeof *input->offsets, &offsets) ||
      !region_of(input->units, input->length, sizeof *input->units, &units) ||
      !region_of(ranks, input->count, sizeof *ranks, &output) || overlaps(offsets, output) || overlaps(units, output) ||
      overlaps(request, output) || input->offsets[0] != 0 ||
      input->offsets[(size_t)input->count * 2] != input->length) {
    return NARSIL_INVALID_ARGUMENT;
  }
  for (uint32_t i = 0; i < input->count * 2; i++) {
    if (input->offsets[i] > input->offsets[i + 1]) { return NARSIL_INVALID_ARGUMENT; }
  }
  if (input->count == 0) { return NARSIL_OK; }
  keyword_scratch *scratch = workspace_keyword_scratch(workspace);
  keyword_needs needs = {0, 0, 0, input->count, 0, 0};
  narsil_status status = keyword_reserve(scratch, &needs);
  if (status != NARSIL_OK) { return status; }
  const uint32_t *order = sort_identities(scratch, input);
  size_t count = input->count;
  uint32_t rank = 0;
  for (size_t i = 0; i < count; i++) {
    if (i > 0 && compare_hit(order[i - 1], input, order[i]) != 0) { rank++; }
    ranks[order[i]] = rank;
  }
  return NARSIL_OK;
}

enum { EXCLUDED = 0, ORDINARY = 1, PINNED = 2, PAGE_HEADER = 3 };

narsil_status narsil_select_merged_page(const narsil_merged_page *page, uint32_t *positions, size_t capacity) {
  memory_region input;
  memory_region output;
  memory_region request;
  if (page == NULL || capacity < PAGE_HEADER || page->limit > capacity - PAGE_HEADER ||
      !region_of(page, 1, sizeof *page, &request) ||
      !region_of(page->entries, page->count, sizeof *page->entries, &input) ||
      !region_of(positions, capacity, sizeof *positions, &output) || overlaps(input, output) ||
      overlaps(request, output)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  for (uint32_t i = 0; i < page->count; i++) {
    if (page->entries[i] > PINNED) { return NARSIL_INVALID_ARGUMENT; }
  }
  uint32_t skipped = 0;
  uint32_t count = 0;
  uint32_t anchor = 0;
  uint32_t more = 0;
  for (uint32_t i = 0; i < page->count; i++) {
    if (page->entries[i] == EXCLUDED) { continue; }
    if (skipped < page->offset) {
      skipped++;
    } else if (count < page->limit) {
      positions[PAGE_HEADER + (size_t)count] = i;
      count++;
    } else {
      more = 1;
      break;
    }
    if (page->entries[i] == ORDINARY) { anchor = i + 1; }
  }
  positions[0] = count;
  positions[1] = anchor;
  positions[2] = more;
  return NARSIL_OK;
}

narsil_status narsil_rank_weights(double weight, uint32_t constant, double *scores, uint32_t count) {
  memory_region output;
  if (constant == 0 || !isfinite(weight) || weight <= 0 || !region_of(scores, count, sizeof *scores, &output)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  for (uint32_t at = 0; at < count; ++at) { scores[at] = weight / ((double)constant + (double)at + 1); }
  return NARSIL_OK;
}

narsil_status narsil_sum_statistics(const uint64_t *parts, size_t count, size_t width, uint64_t *totals) {
  memory_region input;
  memory_region output;
  if (width == 0 || count % width != 0 || !region_of(parts, count, sizeof *parts, &input) ||
      !region_of(totals, width, sizeof *totals, &output) || overlaps(input, output)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  for (size_t column = 0; column < width; ++column) {
    uint64_t sum = 0;
    for (size_t at = column; at < count; at += width) {
      if (parts[at] > MAX_EXACT_TOTAL - sum) { return NARSIL_NEEDS_ROOM; }
      sum += parts[at];
    }
  }
  for (size_t column = 0; column < width; ++column) {
    uint64_t sum = 0;
    for (size_t at = column; at < count; at += width) { sum += parts[at]; }
    totals[column] = sum;
  }
  return NARSIL_OK;
}

static int valid_leg(narsil_fusion_leg leg) { return leg.count == 0 || (leg.keys != NULL && leg.scores != NULL); }

static int valid_regions(const narsil_fusion_request *request, const narsil_fusion_output *output) {
  enum { TEXT_KEYS, TEXT_SCORES, VECTOR_KEYS, VECTOR_SCORES, ID_RANKS, REQUEST, OUTPUT, INPUT_COUNT };
  memory_region inputs[INPUT_COUNT];
  memory_region keys;
  memory_region scores;
  memory_region count;
  if (!region_of(request->text.keys, request->text.count, sizeof *request->text.keys, &inputs[TEXT_KEYS]) ||
      !region_of(request->text.scores, request->text.count, sizeof *request->text.scores, &inputs[TEXT_SCORES]) ||
      !region_of(request->vector.keys, request->vector.count, sizeof *request->vector.keys, &inputs[VECTOR_KEYS]) ||
      !region_of(request->vector.scores, request->vector.count, sizeof *request->vector.scores,
                 &inputs[VECTOR_SCORES]) ||
      !region_of(request->id_ranks, request->key_count, sizeof *request->id_ranks, &inputs[ID_RANKS]) ||
      !region_of(request, 1, sizeof *request, &inputs[REQUEST]) ||
      !region_of(output, 1, offsetof(narsil_fusion_output, count), &inputs[OUTPUT]) ||
      !region_of(output->keys, output->capacity, sizeof *output->keys, &keys) ||
      !region_of(output->scores, output->capacity, sizeof *output->scores, &scores) ||
      !region_of(&output->count, 1, sizeof output->count, &count) || overlaps(keys, scores) || overlaps(keys, count) ||
      overlaps(scores, count)) {
    return 0;
  }
  for (size_t index = 0; index < INPUT_COUNT; index++) {
    if (overlaps(inputs[index], keys) || overlaps(inputs[index], scores) || overlaps(inputs[index], count)) {
      return 0;
    }
  }
  return 1;
}

static int valid_request(const narsil_fusion_request *request, const narsil_fusion_output *output) {
  return request != NULL && output != NULL && request->strategy <= NARSIL_FUSION_LINEAR &&
         isfinite(request->rank_constant) && request->rank_constant >= 1 &&
         floor(request->rank_constant) == request->rank_constant && isfinite(request->alpha) && request->alpha >= 0 &&
         request->alpha <= 1 && valid_leg(request->text) && valid_leg(request->vector) &&
         (request->key_count == 0 || request->id_ranks != NULL) &&
         (output->capacity == 0 || (output->keys != NULL && output->scores != NULL)) && valid_regions(request, output);
}

static double saturated_score(double score) {
  if (score > DBL_MAX) { return DBL_MAX; }
  if (score < -DBL_MAX) { return -DBL_MAX; }
  return score;
}

static level_range score_range(narsil_fusion_leg leg, uint32_t key_count) {
  level_range range = {0, 0};
  int found = 0;
  for (uint32_t position = 0; position < leg.count; position++) {
    if (leg.keys[position] >= key_count) { continue; }
    double score = saturated_score(leg.scores[position]);
    if (isnan(score)) { continue; }
    if (!found) {
      range.lower = score;
      range.upper = score;
      found = 1;
    } else {
      if (score < range.lower) { range.lower = score; }
      if (score > range.upper) { range.upper = score; }
    }
  }
  return range;
}

static double normalised_score(double score, level_range range, double width) {
  if (isnan(score)) { return 0; }
  if (width == 0) { return 1; }
  score = saturated_score(score);
  if (isfinite(width)) { return (score - range.lower) / width; }
  double half_min = range.lower / 2;
  return ((score / 2) - half_min) / ((range.upper / 2) - half_min);
}

static narsil_status add_leg(keyword_scratch *scratch, const narsil_fusion_request *request, narsil_fusion_leg leg,
                             uint32_t leg_bit, double *scores) {
  level_range range =
      request->strategy == NARSIL_FUSION_LINEAR ? score_range(leg, request->key_count) : (level_range){0, 0};
  double width = range.upper - range.lower;
  for (uint32_t position = 0; position < leg.count; position++) {
    uint32_t key = leg.keys[position];
    if (key >= request->key_count) { continue; }
    if (scratch->stamps[key] != scratch->generation) {
      scratch->stamps[key] = scratch->generation;
      scratch->scores[key] = 0;
      scratch->selection[key] = 0;
      scratch->covered[key] = 0;
      scratch->touched[scratch->touched_count++] = key;
    }
    if ((scratch->covered[key] & leg_bit) != 0) { return NARSIL_INVALID_ARGUMENT; }
    scratch->covered[key] |= leg_bit;
    if (request->strategy == NARSIL_FUSION_RRF) {
      scores[key] += 1 / (request->rank_constant + (double)position + 1);
    } else {
      scores[key] = normalised_score(leg.scores[position], range, width);
    }
  }
  return NARSIL_OK;
}

static int orders_before(const keyword_scratch *scratch, const uint32_t *id_ranks, uint32_t left, uint32_t right) {
  double left_score = scratch->scores[left];
  double right_score = scratch->scores[right];
  return left_score > right_score || (left_score == right_score && id_ranks[left] <= id_ranks[right]);
}

static size_t ordered_end(const keyword_scratch *scratch, const uint32_t *id_ranks, const uint32_t *order, size_t begin,
                          size_t count) {
  size_t end = begin + 1;
  while (end < count && orders_before(scratch, id_ranks, order[end - 1], order[end])) { end++; }
  return end;
}

static void sort_scores(keyword_scratch *scratch, const uint32_t *id_ranks) {
  size_t count = scratch->touched_count;
  for (size_t position = 0; position < count; position++) { scratch->order[position] = scratch->touched[position]; }
  uint32_t *source = scratch->order;
  uint32_t *target = scratch->order_spare;
  while (count > 1) {
    size_t runs = 0;
    for (size_t base = 0; base < count;) {
      size_t middle = ordered_end(scratch, id_ranks, source, base, count);
      if (base == 0 && middle == count) {
        scratch->order = source;
        scratch->order_spare = target;
        return;
      }
      size_t end = middle < count ? ordered_end(scratch, id_ranks, source, middle, count) : count;
      size_t left = base;
      size_t right = middle;
      for (size_t position = base; position < end; position++) {
        if (left < middle && (right == end || orders_before(scratch, id_ranks, source[left], source[right]))) {
          target[position] = source[left++];
        } else {
          target[position] = source[right++];
        }
      }
      runs++;
      base = end;
    }
    uint32_t *swapped = source;
    source = target;
    target = swapped;
    if (runs == 1) { break; }
  }
  scratch->order = source;
  scratch->order_spare = target;
}

narsil_status narsil_fuse(narsil_workspace *workspace, const narsil_fusion_request *request,
                          narsil_fusion_output *output) {
  if (workspace == NULL || !valid_request(request, output)) { return NARSIL_INVALID_ARGUMENT; }
  keyword_scratch *scratch = workspace_keyword_scratch(workspace);
  keyword_needs needs = {request->key_count, 1, 0, request->key_count, request->key_count, 0};
  narsil_status status = keyword_reserve(scratch, &needs);
  if (status != NARSIL_OK) { return status; }
  keyword_begin(scratch);
  status = add_leg(scratch, request, request->text, 1, scratch->scores);
  if (status != NARSIL_OK) { return status; }
  double *vector_scores = request->strategy == NARSIL_FUSION_RRF ? scratch->scores : scratch->selection;
  status = add_leg(scratch, request, request->vector, 2, vector_scores);
  if (status != NARSIL_OK) { return status; }
  if (scratch->touched_count > output->capacity) { return NARSIL_NEEDS_ROOM; }
  if (request->strategy == NARSIL_FUSION_LINEAR) {
    for (uint32_t position = 0; position < scratch->touched_count; position++) {
      uint32_t key = scratch->touched[position];
      double text = scratch->scores[key];
      double vector = scratch->selection[key];
      scratch->scores[key] = (request->alpha * vector) + ((1 - request->alpha) * text);
    }
  }
  sort_scores(scratch, request->id_ranks);
  for (uint32_t position = 0; position < scratch->touched_count; position++) {
    uint32_t key = scratch->order[position];
    output->keys[position] = key;
    output->scores[position] = scratch->scores[key];
  }
  output->count = scratch->touched_count;
  return NARSIL_OK;
}
