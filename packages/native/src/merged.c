#include "../include/narsil_fusion.h"

#include "internal.h"
#include "keyword/scratch.h"
#include "regions.h"

#include "../include/narsil_core.h"

#include <math.h>
#include <stddef.h>
#include <stdint.h>

#define MAX_EXACT_TOTAL UINT64_C(9007199254740991)
#define MAX_TEXT_UNITS (UINT32_C(1) << 30)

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

static narsil_status identities(narsil_workspace *workspace, const narsil_hit_identities *input, uint32_t *ranks,
                                uint64_t *distinct) {
  memory_region offsets;
  memory_region units;
  memory_region output;
  memory_region request;
  if (workspace == NULL || input == NULL || input->count > UINT32_MAX / 2 || input->length > MAX_TEXT_UNITS ||
      !region_of(input, 1, sizeof *input, &request) ||
      !region_of(input->offsets, ((size_t)input->count * 2) + 1, sizeof *input->offsets, &offsets) ||
      !region_of(input->units, input->length, sizeof *input->units, &units) ||
      !(distinct ? region_of(distinct, 1, sizeof *distinct, &output)
                 : region_of(ranks, input->count, sizeof *ranks, &output)) ||
      overlaps(offsets, output) || overlaps(units, output) || overlaps(request, output) || input->offsets[0] != 0 ||
      input->offsets[(size_t)input->count * 2] != input->length) {
    return NARSIL_INVALID_ARGUMENT;
  }
  for (uint32_t i = 0; i < input->count * 2; i++) {
    if (input->offsets[i] > input->offsets[i + 1]) { return NARSIL_INVALID_ARGUMENT; }
  }
  if (input->count == 0) {
    if (distinct) { *distinct = 0; }
    return NARSIL_OK;
  }
  keyword_scratch *scratch = workspace_keyword_scratch(workspace);
  keyword_needs needs = {0, 0, 0, input->count, 0, 0};
  narsil_status status = keyword_reserve(scratch, &needs);
  if (status != NARSIL_OK) { return status; }
  const uint32_t *order = sort_identities(scratch, input);
  size_t count = input->count;
  uint32_t rank = 0;
  for (size_t i = 0; i < count; i++) {
    if (i > 0 && compare_hit(order[i - 1], input, order[i]) != 0) { rank++; }
    if (ranks != NULL) { ranks[order[i]] = rank; }
  }
  if (distinct) { *distinct = (uint64_t)rank + 1; }
  return NARSIL_OK;
}

narsil_status narsil_identity_ranks(narsil_workspace *workspace, const narsil_hit_identities *input, uint32_t *ranks) {
  return identities(workspace, input, ranks, NULL);
}

narsil_status narsil_count_identities(narsil_workspace *workspace, const narsil_hit_identities *input,
                                      uint64_t *count) {
  return count == NULL ? NARSIL_INVALID_ARGUMENT : identities(workspace, input, NULL, count);
}

narsil_status narsil_field_averages(uint64_t documents, const uint64_t *lengths, size_t count, double *averages) {
  memory_region input;
  memory_region output;
  if (!region_of(lengths, count, sizeof *lengths, &input) || !region_of(averages, count, sizeof *averages, &output) ||
      overlaps(input, output)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  if (documents > MAX_EXACT_TOTAL) { return NARSIL_NEEDS_ROOM; }
  for (size_t i = 0; i < count; i++) {
    if (lengths[i] > MAX_EXACT_TOTAL) { return NARSIL_NEEDS_ROOM; }
  }
  for (size_t i = 0; i < count; i++) { averages[i] = documents == 0 ? 0 : (double)lengths[i] / (double)documents; }
  return NARSIL_OK;
}

enum { EXCLUDED = 0, ORDINARY = 1, PINNED = 2, PAGE_HEADER = 3 };

typedef struct {
  uint32_t ordinary;
  uint32_t pin;
  uint32_t skip;
} page_sources;

static uint32_t next_entry(const narsil_page_resume *request, page_sources *sources, uint64_t depth) {
  const narsil_merged_page *page = &request->page;
  if (request->positional) {
    if (sources->pin == page->count || depth >= request->window) { return page->count; }
    return sources->pin++;
  }
  while (sources->ordinary < page->count) {
    if (page->entries[sources->ordinary] == ORDINARY) {
      if (sources->skip == 0) { break; }
      sources->skip--;
    }
    sources->ordinary++;
  }
  while (sources->pin < page->count && page->entries[sources->pin] != PINNED) { sources->pin++; }
  if (sources->pin < page->count && (sources->pin <= depth || sources->ordinary == page->count)) {
    return sources->pin++;
  }
  return sources->ordinary < page->count ? sources->ordinary++ : page->count;
}

static uint64_t resume(const narsil_page_resume *request, uint32_t *positions) {
  const narsil_merged_page *page = &request->page;
  uint64_t depth = request->depth;
  uint32_t skipped = 0;
  uint32_t count = 0;
  uint32_t anchor = 0;
  uint32_t more = 0;
  page_sources sources = {0, depth < page->count ? (uint32_t)depth : page->count, request->skip};
  for (;;) {
    uint32_t index = next_entry(request, &sources, depth);
    if (index == page->count) { break; }
    if (page->entries[index] == EXCLUDED) { continue; }
    if (skipped < page->offset) {
      skipped++;
    } else if (count < page->limit) {
      if (positions != NULL) { positions[PAGE_HEADER + (size_t)count] = index; }
      count++;
    } else {
      more = 1;
      break;
    }
    if (page->entries[index] == ORDINARY) { anchor = index + 1; }
    depth++;
  }
  if (positions != NULL) {
    positions[0] = count;
    positions[1] = anchor;
    positions[2] = more;
  }
  return more && count > 0 ? depth : 0;
}

narsil_status narsil_resume_merged_page(const narsil_page_resume *request, uint32_t *positions, size_t capacity,
                                        uint64_t *next) {
  memory_region input;
  memory_region output;
  memory_region metadata;
  memory_region cursor;
  if (request == NULL || request->depth > MAX_EXACT_TOTAL || request->positional > 1 ||
      request->skip > request->page.count || (request->positional && request->skip != 0)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  const narsil_merged_page *page = &request->page;
  if (capacity < PAGE_HEADER || page->limit > capacity - PAGE_HEADER) { return NARSIL_NEEDS_ROOM; }
  if (!region_of(request, 1, sizeof *request, &metadata) ||
      !region_of(page->entries, page->count, sizeof *page->entries, &input) ||
      !region_of(positions, capacity, sizeof *positions, &output) || !region_of(next, 1, sizeof *next, &cursor) ||
      overlaps(input, output) || overlaps(metadata, output) || overlaps(input, cursor) || overlaps(metadata, cursor) ||
      overlaps(output, cursor)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  for (uint32_t i = 0; i < page->count; i++) {
    if (page->entries[i] > PINNED) { return NARSIL_INVALID_ARGUMENT; }
  }
  if (page->count > MAX_EXACT_TOTAL - request->depth && resume(request, NULL) > MAX_EXACT_TOTAL) {
    return NARSIL_NEEDS_ROOM;
  }
  *next = resume(request, positions);
  return NARSIL_OK;
}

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
  narsil_page_resume selection = {*page, 0, 1, 0, UINT32_MAX};
  (void)resume(&selection, positions);
  return NARSIL_OK;
}

narsil_status narsil_merged_depths(const narsil_merge_limits *limits, narsil_merge_depths *depths) {
  memory_region input;
  memory_region output;
  if (!region_of(limits, 1, sizeof *limits, &input) || !region_of(depths, 1, sizeof *depths, &output) ||
      overlaps(input, output) || limits->depth > MAX_EXACT_TOTAL || limits->positional > 1 || limits->hybrid > 1 ||
      limits->window == 0 || limits->fixed > limits->window || (limits->fixed && !limits->hybrid)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  uint64_t reach = (uint64_t)limits->offset + limits->limit;
  if (reach > limits->window || (limits->positional && limits->depth + reach > limits->window) ||
      (limits->fixed && limits->depth + limits->offset >= limits->fixed)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  if (limits->positional || limits->pins) { reach += limits->depth; }
  if (reach > MAX_EXACT_TOTAL) { return NARSIL_NEEDS_ROOM; }
  uint64_t stage = reach < limits->window ? reach + 1 : limits->window;
  if (limits->rerank && stage <= limits->rerank) { stage = (uint64_t)limits->rerank + 1; }
  uint64_t counted = limits->fixed ? limits->fixed : reach;
  if (!limits->hybrid) { counted = 0; }
  uint64_t fusion = limits->fixed || !limits->rerank ? counted : stage;
  uint64_t needed = limits->hybrid ? fusion : stage + limits->pins;
  if (needed > UINT32_MAX || counted > UINT32_MAX || fusion > UINT32_MAX) { return NARSIL_WORK_CAP_EXCEEDED; }
  *depths = (narsil_merge_depths){(uint32_t)needed, (uint32_t)fusion, (uint32_t)counted};
  return NARSIL_OK;
}

narsil_status narsil_merged_count(const narsil_merge_counts *input, uint64_t *totals) {
  memory_region request;
  memory_region result;
  if (!region_of(input, 1, sizeof *input, &request) || !region_of(totals, 2, sizeof *totals, &result) ||
      overlaps(request, result) || input->exact > 1 || input->hybrid > 1) {
    return NARSIL_INVALID_ARGUMENT;
  }
  if (input->total > MAX_EXACT_TOTAL || input->text > MAX_EXACT_TOTAL ||
      input->vectors > MAX_EXACT_TOTAL - input->text || input->distinct > MAX_EXACT_TOTAL ||
      input->ranked > MAX_EXACT_TOTAL || input->extra > MAX_EXACT_TOTAL) {
    return NARSIL_NEEDS_ROOM;
  }
  uint64_t count = input->hybrid ? input->distinct : input->total;
  uint64_t exact = input->exact && (!input->hybrid || input->text + input->vectors == input->total);
  if (input->extra) {
    if (exact && (input->hybrid || input->ranked == count)) {
      if (input->extra > MAX_EXACT_TOTAL - count) { return NARSIL_NEEDS_ROOM; }
      count += input->extra;
    } else {
      exact = 0;
    }
  }
  totals[0] = count;
  totals[1] = exact;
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

narsil_status narsil_sparse_weights(double weight, uint32_t constant, const uint64_t *ranks, double *scores,
                                    uint32_t count) {
  memory_region input;
  memory_region output;
  if (constant == 0 || !isfinite(weight) || weight <= 0 || !region_of(ranks, count, sizeof *ranks, &input) ||
      !region_of(scores, count, sizeof *scores, &output) || overlaps(input, output)) {
    return NARSIL_INVALID_ARGUMENT;
  }
  for (uint32_t i = 0; i < count; i++) {
    if (ranks[i] == 0 || ranks[i] > MAX_EXACT_TOTAL) { return NARSIL_INVALID_ARGUMENT; }
  }
  for (uint32_t i = 0; i < count; i++) { scores[i] = weight / ((double)constant + (double)ranks[i]); }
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
