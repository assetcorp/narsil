#include "../src/regions.h"
#include "fusion.h"
#include "values.h"

#include "../include/narsil_core.h"
#include "../include/narsil_fusion.h"

#include <js_native_api.h>
#include <js_native_api_types.h>
#include <math.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
  void *data;
  size_t count;
} array;

static int read_array(napi_env env, napi_value value, napi_typedarray_type type, array *region) {
  return possibly_empty_typed_data(env, value, type, &region->data, &region->count) && region->count <= UINT32_MAX;
}

static int read_integer(napi_env env, napi_value value, uint32_t *integer) {
  double number = 0;
  if (napi_get_value_double(env, value, &number) != napi_ok || !isfinite(number) || number < 0 || number > UINT32_MAX ||
      floor(number) != number) {
    return 0;
  }
  *integer = (uint32_t)number;
  return 1;
}

static int read_total(napi_env env, napi_value value, uint64_t *total) {
  double number = 0;
  if (napi_get_value_double(env, value, &number) != napi_ok || !isfinite(number) || number < 0 ||
      number > (double)UINT64_C(9007199254740991) || floor(number) != number) {
    return 0;
  }
  *total = (uint64_t)number;
  return 1;
}

static napi_value answer(napi_env env, narsil_status status, thread_state *state, uint64_t value) {
  if (state != NULL) { report_workspace_memory(env, state); }
  if (status != NARSIL_OK) { return number_of(env, -(int32_t)status); }
  napi_value result = NULL;
  if (napi_create_double(env, (double)value, &result) != napi_ok) { return NULL; }
  return result;
}

static napi_value count_identities(napi_env env, napi_callback_info info) {
  napi_value argv[2];
  array units;
  array offsets;
  thread_state *state = thread_state_of(env);
  if (state == NULL || !callback_arguments(env, info, 2, argv) ||
      !read_array(env, argv[0], napi_uint16_array, &units) || !read_array(env, argv[1], napi_uint32_array, &offsets) ||
      offsets.count % 2 != 1) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  narsil_hit_identities input = {units.data, units.count, offsets.data, (uint32_t)(offsets.count / 2)};
  uint64_t count = 0;
  narsil_status status = narsil_count_identities(state->workspace, &input, &count);
  return answer(env, status, state, count);
}

static napi_value field_averages(napi_env env, napi_callback_info info) {
  napi_value argv[3];
  uint64_t documents = 0;
  array lengths;
  array averages;
  if (!callback_arguments(env, info, 3, argv) || !read_total(env, argv[0], &documents) ||
      !read_array(env, argv[1], napi_biguint64_array, &lengths) ||
      !read_array(env, argv[2], napi_float64_array, &averages) || lengths.count != averages.count) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  return number_of(env, -(int32_t)narsil_field_averages(documents, lengths.data, lengths.count, averages.data));
}

static napi_value sparse_weights(napi_env env, napi_callback_info info) {
  napi_value argv[4];
  double weight = 0;
  uint32_t constant = 0;
  array ranks;
  array scores;
  if (!callback_arguments(env, info, 4, argv) || napi_get_value_double(env, argv[0], &weight) != napi_ok ||
      !read_integer(env, argv[1], &constant) || !read_array(env, argv[2], napi_biguint64_array, &ranks) ||
      !read_array(env, argv[3], napi_float64_array, &scores) || ranks.count != scores.count) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  return number_of(env,
                   -(int32_t)narsil_sparse_weights(weight, constant, ranks.data, scores.data, (uint32_t)ranks.count));
}

static int read_output(napi_env env, napi_value keys, napi_value scores, narsil_fusion_output *output) {
  array order;
  array values;
  if (!read_array(env, keys, napi_uint32_array, &order) || !read_array(env, scores, napi_float64_array, &values) ||
      order.count != values.count) {
    return 0;
  }
  *output = (narsil_fusion_output){order.data, values.data, (uint32_t)order.count, 0};
  return 1;
}

static napi_value weighted_order(napi_env env, napi_callback_info info) {
  enum { OFFSETS, WEIGHTS, CONSTANT, RANKS, KEYS, SCORES, ARGUMENTS };
  napi_value argv[ARGUMENTS];
  array offsets;
  array weights;
  uint32_t constant = 0;
  array ranks;
  narsil_fusion_output output;
  thread_state *state = thread_state_of(env);
  if (state == NULL || !callback_arguments(env, info, ARGUMENTS, argv) ||
      !read_array(env, argv[OFFSETS], napi_uint32_array, &offsets) ||
      !read_array(env, argv[WEIGHTS], napi_float64_array, &weights) || offsets.count == 0 ||
      offsets.count - 1 != weights.count || !read_integer(env, argv[CONSTANT], &constant) ||
      !read_array(env, argv[RANKS], napi_uint32_array, &ranks) ||
      !read_output(env, argv[KEYS], argv[SCORES], &output)) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  narsil_weighted_rankings request = {offsets.data, weights.data, (uint32_t)weights.count,
                                      constant,     ranks.data,   (uint32_t)ranks.count};
  narsil_status status = narsil_weighted_order(state->workspace, &request, &output);
  return answer(env, status, state, output.count);
}

static napi_value rerank(napi_env env, napi_callback_info info) {
  enum { FIRST, ADAPTER, RANKS, KEYS, SCORES, ARGUMENTS };
  napi_value argv[ARGUMENTS];
  array first;
  array adapter;
  array ranks;
  narsil_fusion_output output;
  thread_state *state = thread_state_of(env);
  if (state == NULL || !callback_arguments(env, info, ARGUMENTS, argv) ||
      !read_array(env, argv[FIRST], napi_float64_array, &first) ||
      !read_array(env, argv[ADAPTER], napi_float64_array, &adapter) ||
      !read_array(env, argv[RANKS], napi_uint32_array, &ranks) || adapter.count != ranks.count ||
      !read_output(env, argv[KEYS], argv[SCORES], &output)) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  narsil_rerank_request request = {first.data, (uint32_t)first.count, adapter.data, ranks.data,
                                   (uint32_t)adapter.count};
  narsil_status status = narsil_rerank(state->workspace, &request, &output);
  return answer(env, status, state, output.count);
}

static napi_value place_merged_pins(napi_env env, napi_callback_info info) {
  enum { RANKS, POSITIONS, DEPTH, ORDER, ARGUMENTS };
  napi_value argv[ARGUMENTS];
  array ranks;
  array positions;
  array order;
  memory_region input;
  memory_region placement;
  memory_region result;
  uint32_t depth = 0;
  thread_state *state = thread_state_of(env);
  if (state == NULL || !callback_arguments(env, info, ARGUMENTS, argv) ||
      !read_array(env, argv[RANKS], napi_uint32_array, &ranks) ||
      !read_array(env, argv[POSITIONS], napi_biguint64_array, &positions) || positions.count > ranks.count ||
      !read_integer(env, argv[DEPTH], &depth) || !read_array(env, argv[ORDER], napi_int32_array, &order) ||
      order.count < 2 || order.count > INT32_MAX || !region_of(ranks.data, ranks.count, sizeof(uint32_t), &input) ||
      !region_of(positions.data, positions.count, sizeof(uint64_t), &placement) ||
      !region_of(order.data, order.count, sizeof(int32_t), &result) || overlaps(input, result) ||
      overlaps(placement, result)) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  narsil_merged_pins request = {ranks.data, (uint32_t)(ranks.count - positions.count), positions.data,
                                (uint32_t)positions.count, depth};
  int32_t *entries = order.data;
  narsil_merged_pin_output output = {entries + 2, order.count - 2, 0, 0};
  narsil_status status = narsil_place_merged_pins(state->workspace, &request, &output);
  if (status == NARSIL_OK) {
    entries[0] = (int32_t)output.count;
    entries[1] = (int32_t)output.extra;
  }
  return answer(env, status, state, 0);
}

static napi_value resume_merged_page(napi_env env, napi_callback_info info) {
  enum { ENTRIES, OFFSET, DEPTH, POSITIONAL, SKIP, WINDOW, POSITIONS, ARGUMENTS };
  napi_value argv[ARGUMENTS];
  array entries;
  array positions;
  narsil_page_resume request = {0};
  if (!callback_arguments(env, info, ARGUMENTS, argv) || !read_array(env, argv[ENTRIES], napi_uint8_array, &entries) ||
      !read_integer(env, argv[OFFSET], &request.page.offset) || !read_total(env, argv[DEPTH], &request.depth) ||
      !read_integer(env, argv[POSITIONAL], &request.positional) || !read_integer(env, argv[SKIP], &request.skip) ||
      !read_integer(env, argv[WINDOW], &request.window) ||
      !read_array(env, argv[POSITIONS], napi_uint32_array, &positions) || positions.count < 3) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  request.page.entries = entries.data;
  request.page.count = (uint32_t)entries.count;
  request.page.limit = (uint32_t)(positions.count - 3);
  uint64_t next = 0;
  narsil_status status = narsil_resume_merged_page(&request, positions.data, positions.count, &next);
  return answer(env, status, NULL, next);
}

static napi_value merged_depths(napi_env env, napi_callback_info info) {
  enum { DEPTH, OFFSET, LIMIT, WINDOW, POSITIONAL, HYBRID, FIXED, RERANK, PINS, OUTPUT, ARGUMENTS };
  napi_value argv[ARGUMENTS];
  narsil_merge_limits input = {0};
  array output;
  if (!callback_arguments(env, info, ARGUMENTS, argv) || !read_total(env, argv[DEPTH], &input.depth) ||
      !read_integer(env, argv[OFFSET], &input.offset) || !read_integer(env, argv[LIMIT], &input.limit) ||
      !read_integer(env, argv[WINDOW], &input.window) || !read_integer(env, argv[POSITIONAL], &input.positional) ||
      !read_integer(env, argv[HYBRID], &input.hybrid) || !read_integer(env, argv[FIXED], &input.fixed) ||
      !read_integer(env, argv[RERANK], &input.rerank) || !read_integer(env, argv[PINS], &input.pins) ||
      !read_array(env, argv[OUTPUT], napi_uint32_array, &output) || output.count != 3) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  narsil_merge_depths depths;
  narsil_status status = narsil_merged_depths(&input, &depths);
  if (status == NARSIL_OK) {
    uint32_t *values = output.data;
    values[0] = depths.needed;
    values[1] = depths.fusion;
    values[2] = depths.counted;
  }
  return number_of(env, -(int32_t)status);
}

static napi_value merged_count(napi_env env, napi_callback_info info) {
  enum { TOTAL, EXACT, HYBRID, TEXT_COUNT, VECTORS, DISTINCT, RANKED, EXTRA, OUTPUT, ARGUMENTS };
  napi_value argv[ARGUMENTS];
  narsil_merge_counts input = {0};
  array totals;
  if (!callback_arguments(env, info, ARGUMENTS, argv) || !read_total(env, argv[TOTAL], &input.total) ||
      !read_total(env, argv[EXACT], &input.exact) || !read_total(env, argv[HYBRID], &input.hybrid) ||
      !read_total(env, argv[TEXT_COUNT], &input.text) || !read_total(env, argv[VECTORS], &input.vectors) ||
      !read_total(env, argv[DISTINCT], &input.distinct) || !read_total(env, argv[RANKED], &input.ranked) ||
      !read_total(env, argv[EXTRA], &input.extra) || !read_array(env, argv[OUTPUT], napi_biguint64_array, &totals) ||
      totals.count != 2) {
    return number_of(env, -NARSIL_INVALID_ARGUMENT);
  }
  return number_of(env, -(int32_t)narsil_merged_count(&input, totals.data));
}

int define_merged(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"countIdentities", NULL, count_identities, NULL, NULL, NULL, napi_default_method, NULL},
      {"fieldAverages", NULL, field_averages, NULL, NULL, NULL, napi_default_method, NULL},
      {"sparseWeights", NULL, sparse_weights, NULL, NULL, NULL, napi_default_method, NULL},
      {"weightedOrder", NULL, weighted_order, NULL, NULL, NULL, napi_default_method, NULL},
      {"rerank", NULL, rerank, NULL, NULL, NULL, napi_default_method, NULL},
      {"placeMergedPins", NULL, place_merged_pins, NULL, NULL, NULL, napi_default_method, NULL},
      {"resumeMergedPage", NULL, resume_merged_page, NULL, NULL, NULL, napi_default_method, NULL},
      {"mergedDepths", NULL, merged_depths, NULL, NULL, NULL, napi_default_method, NULL},
      {"mergedCount", NULL, merged_count, NULL, NULL, NULL, napi_default_method, NULL},
  };
  return napi_define_properties(env, exports, sizeof properties / sizeof properties[0], properties) == napi_ok;
}
