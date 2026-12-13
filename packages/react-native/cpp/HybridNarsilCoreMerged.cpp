#include "ArgumentValues.hpp"
#include "TypedElements.hpp"
#include "core/src/regions.h"
#include "narsil_facet_merge.h"
#include "narsil_fusion.h"

#include <new>
#include <stdexcept>
#include <type_traits>

namespace margelo::nitro::narsil {

namespace {

class MergedArguments {
public:
  MergedArguments(jsi::Runtime& runtime, const jsi::Value* values, size_t count)
      : _runtime(runtime), _values(values), _views(count) {
    for (size_t i = 0; i < count; ++i) {
      if (values[i].isObject()) _views.prepare(runtime, i, values[i]);
    }
  }

  template <typename T>
  Elements<T> array(size_t index) {
    return _views.read<T>(_runtime, index, "A merged search array");
  }

  uint32_t integer(size_t index) const { return wholeNumber(_values[index], "A merged search argument"); }

  double number(size_t index) const {
    if (!_values[index].isNumber()) throwInvalid("A merged search argument must be a number");
    return _values[index].getNumber();
  }

  uint64_t total(size_t index) const {
    double value = number(index);
    if (!std::isfinite(value) || value < 0 || value > 9007199254740991.0 || std::floor(value) != value) {
      throwInvalid("A merged search total must be a non-negative safe integer");
    }
    return static_cast<uint64_t>(value);
  }

  uint32_t flag(size_t index) const {
    if (!_values[index].isBool()) throwInvalid("The facet direction must be a boolean");
    return _values[index].getBool() ? 1U : 0U;
  }

  narsil_hit_identities identities() {
    auto units = array<const uint16_t>(0);
    auto offsets = array<const uint32_t>(1);
    if (offsets.length % 2 != 1) throwInvalid("Each identity needs two strings");
    return {units.data, units.length, offsets.data, offsets.length / 2};
  }

  narsil_fusion_output output(size_t index) {
    auto order = array<uint32_t>(index);
    auto scores = array<double>(index + 1);
    if (order.length != scores.length) throwInvalid("Each result needs one score");
    return {order.data, scores.data, order.length, 0};
  }

  narsil_merged_page page(uint32_t capacity) {
    auto entries = array<const uint8_t>(0);
    if (capacity < 3) throwInvalid("The page has no space for its header");
    return {entries.data, entries.length, integer(1), capacity - 3};
  }

private:
  jsi::Runtime& _runtime;
  const jsi::Value* _values;
  TypedElements _views;
};

jsi::Value answer(narsil_status status, uint64_t result) {
  return status == NARSIL_OK ? jsi::Value(static_cast<double>(result)) : statusValue(status);
}

jsi::Value identityRanks(MergedArguments& args, narsil_workspace* workspace) {
  auto input = args.identities();
  auto ranks = args.array<uint32_t>(2);
  if (input.count != ranks.length) return statusValue(NARSIL_INVALID_ARGUMENT);
  return statusValue(narsil_identity_ranks(workspace, &input, ranks.data));
}

jsi::Value countIdentities(MergedArguments& args, narsil_workspace* workspace) {
  auto input = args.identities();
  uint64_t count = 0;
  auto status = narsil_count_identities(workspace, &input, &count);
  return answer(status, count);
}

jsi::Value rankWeights(MergedArguments& args) {
  auto scores = args.array<double>(2);
  return statusValue(narsil_rank_weights(args.number(0), args.integer(1), scores.data, scores.length));
}

jsi::Value sparseWeights(MergedArguments& args) {
  auto ranks = args.array<const uint64_t>(2);
  auto scores = args.array<double>(3);
  if (ranks.length != scores.length) return statusValue(NARSIL_INVALID_ARGUMENT);
  return statusValue(narsil_sparse_weights(args.number(0), args.integer(1), ranks.data, scores.data, ranks.length));
}

jsi::Value weightedOrder(MergedArguments& args, narsil_workspace* workspace) {
  auto offsets = args.array<const uint32_t>(0);
  auto weights = args.array<const double>(1);
  auto ranks = args.array<const uint32_t>(3);
  auto output = args.output(4);
  if (!offsets.length || offsets.length - 1 != weights.length) return statusValue(NARSIL_INVALID_ARGUMENT);
  narsil_weighted_rankings input{offsets.data, weights.data, weights.length, args.integer(2), ranks.data, ranks.length};
  auto status = narsil_weighted_order(workspace, &input, &output);
  return answer(status, output.count);
}

jsi::Value rerank(MergedArguments& args, narsil_workspace* workspace) {
  auto first = args.array<const double>(0);
  auto adapter = args.array<const double>(1);
  auto ranks = args.array<const uint32_t>(2);
  auto output = args.output(3);
  if (adapter.length != ranks.length) return statusValue(NARSIL_INVALID_ARGUMENT);
  narsil_rerank_request input{first.data, first.length, adapter.data, ranks.data, adapter.length};
  auto status = narsil_rerank(workspace, &input, &output);
  return answer(status, output.count);
}

jsi::Value placeMergedPins(MergedArguments& args, narsil_workspace* workspace) {
  auto ranks = args.array<const uint32_t>(0);
  auto positions = args.array<const uint64_t>(1);
  auto order = args.array<int32_t>(3);
  memory_region input, placement, result;
  if (positions.length > ranks.length || order.length < 2 || order.length > INT32_MAX ||
      !region_of(ranks.data, ranks.length, sizeof(uint32_t), &input) ||
      !region_of(positions.data, positions.length, sizeof(uint64_t), &placement) ||
      !region_of(order.data, order.length, sizeof(int32_t), &result) ||
      overlaps(input, result) || overlaps(placement, result)) {
    return statusValue(NARSIL_INVALID_ARGUMENT);
  }
  narsil_merged_pins request{ranks.data, ranks.length - positions.length, positions.data, positions.length,
                             args.integer(2)};
  narsil_merged_pin_output output{order.data + 2, order.length - 2, 0, 0};
  auto status = narsil_place_merged_pins(workspace, &request, &output);
  if (status == NARSIL_OK) {
    order.data[0] = static_cast<int32_t>(output.count);
    order.data[1] = static_cast<int32_t>(output.extra);
  }
  return statusValue(status);
}

jsi::Value selectMergedPage(MergedArguments& args) {
  auto positions = args.array<uint32_t>(2);
  auto page = args.page(positions.length);
  return statusValue(narsil_select_merged_page(&page, positions.data, positions.length));
}

jsi::Value resumeMergedPage(MergedArguments& args) {
  auto positions = args.array<uint32_t>(6);
  narsil_page_resume request{args.page(positions.length), args.total(2), args.integer(3), args.integer(4),
                             args.integer(5)};
  uint64_t next = 0;
  auto status = narsil_resume_merged_page(&request, positions.data, positions.length, &next);
  return answer(status, next);
}

jsi::Value mergedDepths(MergedArguments& args) {
  narsil_merge_limits input{args.total(0), args.integer(1), args.integer(2), args.integer(3), args.integer(4),
                            args.integer(5), args.integer(6), args.integer(7), args.integer(8)};
  auto output = args.array<uint32_t>(9);
  if (output.length != 3) return statusValue(NARSIL_INVALID_ARGUMENT);
  narsil_merge_depths depths{};
  auto status = narsil_merged_depths(&input, &depths);
  if (status == NARSIL_OK) {
    output.data[0] = depths.needed;
    output.data[1] = depths.fusion;
    output.data[2] = depths.counted;
  }
  return statusValue(status);
}

jsi::Value mergedCount(MergedArguments& args) {
  narsil_merge_counts input{args.total(0), args.total(1), args.total(2), args.total(3),
                            args.total(4), args.total(5), args.total(6), args.total(7)};
  auto totals = args.array<uint64_t>(8);
  if (totals.length != 2) return statusValue(NARSIL_INVALID_ARGUMENT);
  return statusValue(narsil_merged_count(&input, totals.data));
}

jsi::Value sumStatistics(MergedArguments& args) {
  auto parts = args.array<const uint64_t>(0);
  auto totals = args.array<uint64_t>(1);
  return statusValue(narsil_sum_statistics(parts.data, parts.length, totals.length, totals.data));
}

jsi::Value fieldAverages(MergedArguments& args) {
  auto lengths = args.array<const uint64_t>(1);
  auto averages = args.array<double>(2);
  if (lengths.length != averages.length) return statusValue(NARSIL_INVALID_ARGUMENT);
  return statusValue(narsil_field_averages(args.total(0), lengths.data, lengths.length, averages.data));
}

jsi::Value mergeWideFacets(MergedArguments& args, narsil_workspace* workspace) {
  auto keys = args.array<const uint32_t>(0);
  auto counts = args.array<const uint64_t>(1);
  auto ranks = args.array<const uint32_t>(2);
  auto order = args.array<uint32_t>(4);
  auto totals = args.array<uint64_t>(5);
  if (keys.length != counts.length || ranks.length == UINT32_MAX || order.length > ranks.length ||
      totals.length != ranks.length + 1) {
    return statusValue(NARSIL_INVALID_ARGUMENT);
  }
  narsil_merged_buckets input{keys.data, counts.data, keys.length, ranks.data, ranks.length, args.flag(3), order.length};
  return statusValue(narsil_merge_wide_facets(workspace, &input, order.data, totals.data));
}

}

template <size_t Expected, auto Operation>
jsi::Value HybridNarsilCoreImpl::merged(jsi::Runtime& runtime, const jsi::Value&,
                                        const jsi::Value* arguments, size_t count) try {
  if (count != Expected) return statusValue(NARSIL_INVALID_ARGUMENT);
  MergedArguments args(runtime, arguments, count);
  if constexpr (std::is_invocable_v<decltype(Operation), MergedArguments&, narsil_workspace*>) {
    return Operation(args, pagedWorkspace(runtime));
  } else {
    return Operation(args);
  }
} catch (const std::invalid_argument&) {
  return statusValue(NARSIL_INVALID_ARGUMENT);
} catch (const std::length_error&) {
  return statusValue(NARSIL_INVALID_ARGUMENT);
} catch (const std::bad_alloc&) {
  return statusValue(NARSIL_OUT_OF_MEMORY);
}

template <size_t Expected, auto Operation>
void HybridNarsilCoreImpl::registerMerged(Prototype& prototype, const char* name) {
  prototype.registerRawHybridMethod(name, Expected, &HybridNarsilCoreImpl::merged<Expected, Operation>);
}

void HybridNarsilCoreImpl::registerMergedMethods(Prototype& prototype) {
  registerMerged<3, identityRanks>(prototype, "identityRanks");
  registerMerged<2, countIdentities>(prototype, "countIdentities");
  registerMerged<3, rankWeights>(prototype, "rankWeights");
  registerMerged<4, sparseWeights>(prototype, "sparseWeights");
  registerMerged<6, weightedOrder>(prototype, "weightedOrder");
  registerMerged<5, rerank>(prototype, "rerank");
  registerMerged<4, placeMergedPins>(prototype, "placeMergedPins");
  registerMerged<3, selectMergedPage>(prototype, "selectMergedPage");
  registerMerged<7, resumeMergedPage>(prototype, "resumeMergedPage");
  registerMerged<10, mergedDepths>(prototype, "mergedDepths");
  registerMerged<9, mergedCount>(prototype, "mergedCount");
  registerMerged<2, sumStatistics>(prototype, "sumStatistics");
  registerMerged<3, fieldAverages>(prototype, "fieldAverages");
  registerMerged<6, mergeWideFacets>(prototype, "mergeWideFacets");
}

}
