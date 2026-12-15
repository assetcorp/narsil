from __future__ import annotations

from typing import Annotated, Any, Literal, TypeAlias

from pydantic import Field
from typing_extensions import TypeAliasType

from narsil_client._model import OPEN_ENUM, ApiModel
from narsil_client._score import ScoredHitModel


class AllocationConstraints(ApiModel):
    zone_awareness: bool = Field(alias="zoneAwareness")
    zone_attribute: str = Field(alias="zoneAttribute")
    max_shards_per_node: int | float | None = Field(alias="maxShardsPerNode")


AnyDocument: TypeAlias = dict[str, Any]


class ComparisonFilter(ApiModel):
    eq: bool | str | int | float | None = None
    ne: bool | str | int | float | None = None
    gt: int | float | None = None
    lt: int | float | None = None
    gte: int | float | None = None
    lte: int | float | None = None
    between: tuple[int | float, int | float] | None = None


class ArrayFilter(ApiModel):
    contains_all: list[bool | str | int | float] | None = Field(default=None, alias="containsAll")
    matches_any: list[bool | str | int | float] | None = Field(default=None, alias="matchesAny")
    size: ComparisonFilter | None = None


class BackupSummary(ApiModel):
    name: str
    index_name: str = Field(alias="indexName")
    started_at: int | float = Field(alias="startedAt")
    completed_at: int | float = Field(alias="completedAt")
    partition_count: int | float = Field(alias="partitionCount")
    replication_factor: int | float = Field(alias="replicationFactor")
    files: int | float
    bytes: int | float


class DamagedBackupError(ApiModel):
    code: str
    message: str


class DamagedBackup(ApiModel):
    name: str
    error: DamagedBackupError


BackupListing: TypeAlias = BackupSummary | DamagedBackup


class BackupListResponse(ApiModel):
    backups: list[BackupListing]


class BatchBodyUpdatesItem(ApiModel):
    doc_id: str = Field(alias="docId")
    document: AnyDocument


class InsertOptions(ApiModel):
    skip_clone: bool | None = Field(default=None, alias="skipClone")
    wait: bool | None = None


class BatchBody(ApiModel):
    action: Annotated[Literal["insert", "update", "delete"], OPEN_ENUM] | None = None
    documents: list[AnyDocument] | None = None
    updates: list[BatchBodyUpdatesItem] | None = None
    doc_ids: list[str] | None = Field(default=None, alias="docIds")
    options: InsertOptions | None = None


class ErrorDetail(ApiModel):
    code: str
    message: str
    details: dict[str, Any] | None = None


class BatchFailure(ApiModel):
    doc_id: str = Field(alias="docId")
    error: ErrorDetail


class BatchResponse(ApiModel):
    succeeded: list[str]
    failed: list[BatchFailure]


class BM25FieldParams(ApiModel):
    k1: int | float | None = None
    b: int | float | None = None


class BM25Params(ApiModel):
    k1: int | float | None = None
    b: int | float | None = None
    fields: dict[str, BM25FieldParams] | None = None


class CapabilitiesResponse(ApiModel):
    capabilities: list[str]


class ChangeAnalysisBody(ApiModel):
    language: str | None = None
    tokenizer: str | None = None
    stop_words: str | list[str] | None = Field(default=None, alias="stopWords")
    fold_marks: bool | None = Field(default=None, alias="foldMarks")


class ChangesSetting(ApiModel):
    enabled: bool
    previous_document: bool | None = Field(default=None, alias="previousDocument")
    history_max_age_ms: int | float | None = Field(default=None, alias="historyMaxAgeMs")
    history_max_bytes: int | float | None = Field(default=None, alias="historyMaxBytes")


class ChangesStatus(ApiModel):
    previous_document: bool = Field(alias="previousDocument")
    epoch: str | None
    enabled: bool
    history_max_age_ms: int | float | None = Field(default=None, alias="historyMaxAgeMs")
    history_max_bytes: int | float | None = Field(default=None, alias="historyMaxBytes")


class PartitionAllocationReport(ApiModel):
    partition_id: int | float = Field(alias="partitionId")
    state: str
    primary: str | None
    primary_term: int | float = Field(alias="primaryTerm")
    commit_point: int | float = Field(alias="commitPoint")
    replicas: list[str]
    in_sync_set: list[str] = Field(alias="inSyncSet")
    last_holders: list[str] = Field(alias="lastHolders")
    unassigned_reason: str | None = Field(alias="unassignedReason")


class ClusterAllocationResponse(ApiModel):
    index_name: str = Field(alias="indexName")
    allocated: bool
    version: int | float | None
    partitions: list[PartitionAllocationReport]


ClusterHealthStatus: TypeAlias = Annotated[Literal["green", "yellow", "red"], OPEN_ENUM]


class IndexHealth(ApiModel):
    index_name: str = Field(alias="indexName")
    status: ClusterHealthStatus
    partition_count: int | float = Field(alias="partitionCount")
    replication_factor: int | float = Field(alias="replicationFactor")
    partitions_without_primary: int | float = Field(alias="partitionsWithoutPrimary")
    under_replicated_partitions: int | float = Field(alias="underReplicatedPartitions")


class ClusterHealth(ApiModel):
    status: ClusterHealthStatus
    indexes: list[IndexHealth]


class NodeMemoryReport(ApiModel):
    process_bytes: int | float = Field(alias="processBytes")
    process_limit_bytes: int | float = Field(alias="processLimitBytes")
    heap_bytes: int | float = Field(alias="heapBytes")
    heap_limit_bytes: int | float = Field(alias="heapLimitBytes")
    full: bool


NodeRole: TypeAlias = Annotated[Literal["data", "coordinator", "controller"], OPEN_ENUM]


class ClusterMemberReport(ApiModel):
    node_id: str = Field(alias="nodeId")
    address: str
    roles: list[NodeRole]
    memory: NodeMemoryReport | None


NodeReadiness: TypeAlias = Annotated[Literal["STARTING", "JOINING", "SERVING", "LEAVING"], OPEN_ENUM]


class ClusterNodeReport(ApiModel):
    readiness: NodeReadiness
    is_controller: bool = Field(alias="isController")
    node_id: str = Field(alias="nodeId")
    roles: list[NodeRole]
    status: str


class ClusterTopologyResponse(ApiModel):
    node: ClusterNodeReport
    controller_node_id: str | None = Field(alias="controllerNodeId")
    nodes: list[ClusterMemberReport]


class CreateBackupBody(ApiModel):
    backup: str
    query_history: bool | None = Field(default=None, alias="queryHistory")


class CreateIndexEmbedding(ApiModel):
    adapter: str | None = None
    dimensions: int | float | None = None
    fields: dict[str, str | list[str]]


class WriteOptions(ApiModel):
    wait: bool | None = None


class DocumentBody(ApiModel):
    document: AnyDocument
    options: WriteOptions | None = None


class DocumentCountResponse(ApiModel):
    count: int | float


class DocumentExistsResponse(ApiModel):
    exists: bool


class DocumentIdResponse(ApiModel):
    id: str


class DocumentPutResponse(ApiModel):
    id: str
    created: bool


class DocumentRemovedResponse(ApiModel):
    id: str
    removed: bool


class DocumentResponse(ApiModel):
    document: AnyDocument


class ErrorEnvelope(ApiModel):
    error: ErrorDetail


class FacetConfigValueRangesItem(ApiModel):
    from_: int | float = Field(alias="from")
    to: int | float


class FacetConfigValue(ApiModel):
    limit: int | float | None = None
    sort: Annotated[Literal["asc", "desc"], OPEN_ENUM] | None = None
    ranges: list[FacetConfigValueRangesItem] | None = None


FacetConfig: TypeAlias = dict[str, FacetConfigValue]


class FacetResult(ApiModel):
    values: dict[str, int | float]
    count: int | float
    error_bound: int | float = Field(alias="errorBound")


class GeoPolygonFilterPolygonPointsItem(ApiModel):
    lat: int | float
    lon: int | float


class GeoPolygonFilterPolygon(ApiModel):
    points: list[GeoPolygonFilterPolygonPointsItem]
    inside: bool | None = None


class GeoPolygonFilter(ApiModel):
    polygon: GeoPolygonFilterPolygon


class GeoRadiusFilterRadius(ApiModel):
    lat: int | float
    lon: int | float
    distance: int | float
    unit: Annotated[Literal["km", "mi", "m"], OPEN_ENUM]
    inside: bool | None = None
    high_precision: bool | None = Field(default=None, alias="highPrecision")


class GeoRadiusFilter(ApiModel):
    radius: GeoRadiusFilterRadius


class PresenceFilter(ApiModel):
    exists: bool | None = None
    not_exists: bool | None = Field(default=None, alias="notExists")
    is_empty: bool | None = Field(default=None, alias="isEmpty")
    is_not_empty: bool | None = Field(default=None, alias="isNotEmpty")


class StringFilter(ApiModel):
    eq: bool | str | int | float | None = None
    ne: bool | str | int | float | None = None
    gt: str | None = None
    lt: str | None = None
    gte: str | None = None
    lte: str | None = None
    between: tuple[str, str] | None = None
    in_: list[str] | None = Field(default=None, alias="in")
    nin: list[str] | None = None
    starts_with: str | None = Field(default=None, alias="startsWith")
    ends_with: str | None = Field(default=None, alias="endsWith")
    contains: str | None = None
    wildcard: str | None = None
    regex: str | None = None
    case_fold: bool | None = Field(default=None, alias="caseFold")
    tolerance: Annotated[Literal["auto"], OPEN_ENUM] | Literal[0, 2, 1] | None = None


FieldFilter: TypeAlias = (
    ComparisonFilter | StringFilter | ArrayFilter | PresenceFilter | GeoRadiusFilter | GeoPolygonFilter
)


FieldType: TypeAlias = (
    Annotated[
        Literal[
            "string",
            "number",
            "boolean",
            "string:sortable",
            "string:pattern",
            "string:partial",
            "string:pattern:partial",
            "string:partial:pattern",
            "string:sortable:pattern",
            "string:sortable:partial",
            "string:sortable:pattern:partial",
            "string:sortable:partial:pattern",
            "string:partial:sortable",
            "string:pattern:sortable",
            "string:pattern:sortable:partial",
            "string:pattern:partial:sortable",
            "string:partial:sortable:pattern",
            "string:partial:pattern:sortable",
            "string[]",
            "string[]:sortable",
            "string[]:pattern",
            "string[]:partial",
            "string[]:pattern:partial",
            "string[]:partial:pattern",
            "string[]:sortable:pattern",
            "string[]:sortable:partial",
            "string[]:sortable:pattern:partial",
            "string[]:sortable:partial:pattern",
            "string[]:partial:sortable",
            "string[]:pattern:sortable",
            "string[]:pattern:sortable:partial",
            "string[]:pattern:partial:sortable",
            "string[]:partial:sortable:pattern",
            "string[]:partial:pattern:sortable",
            "verbatim",
            "verbatim:sortable",
            "verbatim[]",
            "verbatim[]:sortable",
            "enum",
            "geopoint",
            "number[]",
            "boolean[]",
            "enum[]",
        ],
        OPEN_ENUM,
    ]
    | str
)


class FilterExpression(ApiModel):
    fields: dict[str, FieldFilter] | None = None
    and_: list[FilterExpression] | None = Field(default=None, alias="and")
    or_: list[FilterExpression] | None = Field(default=None, alias="or")
    not_: FilterExpression | None = Field(default=None, alias="not")


class HeldCheckpointReport(ApiModel):
    index_name: str = Field(alias="indexName")
    partition_ids: list[int | float] = Field(alias="partitionIds")
    records_since_checkpoint: int | float = Field(alias="recordsSinceCheckpoint")
    document_bytes_since_checkpoint: int | float = Field(alias="documentBytesSinceCheckpoint")


class HighlightConfig(ApiModel):
    fields: list[str]
    pre_tag: str | None = Field(default=None, alias="preTag")
    post_tag: str | None = Field(default=None, alias="postTag")
    max_snippet_length: int | float | None = Field(default=None, alias="maxSnippetLength")


class HighlightMatchPositionsItem(ApiModel):
    start: int | float
    end: int | float


class HighlightMatch(ApiModel):
    snippet: str
    positions: list[HighlightMatchPositionsItem]


class PartitionConfig(ApiModel):
    max_docs_per_partition: int | float | None = Field(default=None, alias="maxDocsPerPartition")
    max_partitions: int | float | None = Field(default=None, alias="maxPartitions")
    watermark: int | float | None = None


SchemaDefinition = TypeAliasType("SchemaDefinition", "dict[str, FieldType | SchemaDefinition]")


class OneWaySynonymRule(ApiModel):
    word: str
    synonyms: list[str]


class TwoWaySynonymRule(ApiModel):
    words: list[str]


SynonymRule: TypeAlias = TwoWaySynonymRule | OneWaySynonymRule


class VectorIndexConfigHnswConfig(ApiModel):
    m: int | float | None = None
    ef_construction: int | float | None = Field(default=None, alias="efConstruction")
    metric: Annotated[Literal["cosine", "dotProduct", "euclidean"], OPEN_ENUM] | None = None


class VectorIndexConfig(ApiModel):
    threshold: int | float | None = None
    filter_threshold: int | float | None = Field(default=None, alias="filterThreshold")
    hnsw_config: VectorIndexConfigHnswConfig | None = Field(default=None, alias="hnswConfig")
    quantization: Annotated[Literal["osq8", "osq4", "osq2", "osq1", "none"], OPEN_ENUM] | None = None
    storage: Annotated[Literal["memory", "disk"], OPEN_ENUM] | None = None


class HttpIndexBody(ApiModel):
    bm25: BM25Params | None = None
    language: str | None = None
    default_scoring: Annotated[Literal["local", "dfs", "broadcast"], OPEN_ENUM] | None = Field(
        default=None, alias="defaultScoring"
    )
    tokenizer: str | None = None
    stop_words: str | list[str] | None = Field(default=None, alias="stopWords")
    fold_marks: bool | None = Field(default=None, alias="foldMarks")
    track_positions: bool | None = Field(default=None, alias="trackPositions")
    text_storage: Annotated[Literal["memory", "disk"], OPEN_ENUM] | None = Field(default=None, alias="textStorage")
    surface_forms: bool | None = Field(default=None, alias="surfaceForms")
    strict: bool | None = None
    return_vectors: bool | None = Field(default=None, alias="returnVectors")
    embedding: CreateIndexEmbedding | None = None
    required: list[str] | None = None
    pattern_value_limit: int | float | None = Field(default=None, alias="patternValueLimit")
    synonyms: list[SynonymRule] | None = None
    schema_: SchemaDefinition = Field(alias="schema")
    partitions: PartitionConfig | None = None
    vector_promotion: VectorIndexConfig | None = Field(default=None, alias="vectorPromotion")


class HttpCreateIndexBody(ApiModel):
    name: str
    config: HttpIndexBody


class ScoreComponents(ApiModel):
    term_frequencies: dict[str, int | float] = Field(alias="termFrequencies")
    field_lengths: dict[str, int | float] = Field(alias="fieldLengths")
    idf: dict[str, int | float]


class Hit(ScoredHitModel):
    document: AnyDocument
    id: str
    score_components: ScoreComponents | None = Field(default=None, alias="scoreComponents")
    highlights: dict[str, HighlightMatch] | None = None
    score: int | float | None = None


class HttpGroupResult(ApiModel):
    values: dict[str, Any]
    hits: list[Hit]


class HttpIndexedHit(ApiModel):
    document: AnyDocument
    id: str
    score_components: ScoreComponents | None = Field(default=None, alias="scoreComponents")
    highlights: dict[str, HighlightMatch] | None = None
    score: Annotated[Literal["NaN", "Infinity", "-Infinity"], OPEN_ENUM] | int | float | None = None
    index: str


class HttpMergedResultGroupsItem(ApiModel):
    values: dict[str, Any]
    hits: list[HttpIndexedHit]


class QueryCoverage(ApiModel):
    total_partitions: int | float = Field(alias="totalPartitions")
    queried_partitions: int | float = Field(alias="queriedPartitions")
    timed_out_partitions: int | float = Field(alias="timedOutPartitions")
    failed_partitions: int | float = Field(alias="failedPartitions")


class HttpMergedResult(ApiModel):
    facets: dict[str, FacetResult] | None = None
    count: int | float
    count_exact: bool = Field(alias="countExact")
    elapsed: int | float
    cursor: str | None = None
    analysis_stale: bool | None = Field(default=None, alias="analysisStale")
    coverage: QueryCoverage
    hits: list[HttpIndexedHit]
    groups: list[HttpMergedResultGroupsItem] | None = None


class HttpMergeOptionsPinnedItem(ApiModel):
    doc_id: str = Field(alias="docId")
    position: int | float
    index: str


class HttpMergeOptionsGroup(ApiModel):
    fields: list[str]
    limit: int | float | None = None
    max_per_group: int | float | None = Field(default=None, alias="maxPerGroup")


class HybridConfig(ApiModel):
    strategy: Annotated[Literal["rrf", "linear"], OPEN_ENUM] | None = None
    k: int | float | None = None
    alpha: int | float | None = None
    depth: int | float | None = None


class RerankConfig(ApiModel):
    adapter: str
    fields: list[str]
    query: str | None = None
    window: int | float | None = None


class SortField(ApiModel):
    field: str
    direction: Annotated[Literal["asc", "desc"], OPEN_ENUM]
    mode: Annotated[Literal["min", "max", "avg", "median"], OPEN_ENUM] | None = None


class HttpMergeOptions(ApiModel):
    facets: FacetConfig | None = None
    sort: dict[str, Annotated[Literal["asc", "desc"], OPEN_ENUM]] | list[SortField] | None = None
    limit: int | float | None = None
    offset: int | float | None = None
    search_after: str | None = Field(default=None, alias="searchAfter")
    pinned: list[HttpMergeOptionsPinnedItem] | None = None
    hybrid: HybridConfig | None = None
    rerank: RerankConfig | None = None
    include_scores: bool | None = Field(default=None, alias="includeScores")
    ranking: Annotated[Literal["score", "rank"], OPEN_ENUM] | None = None
    k: int | float | None = None
    group: HttpMergeOptionsGroup | None = None


class HttpQueryParamsDocumentObject(ApiModel):
    include: list[str] | None = None
    exclude: list[str] | None = None
    vectors: bool | None = None


class HttpQueryParamsGroup(ApiModel):
    fields: list[str]
    limit: int | float | None = None
    max_per_group: int | float | None = Field(default=None, alias="maxPerGroup")


class HttpQueryParamsPinnedItem(ApiModel):
    doc_id: str = Field(alias="docId")
    position: int | float


class VectorQueryConfig(ApiModel):
    field: str
    value: list[int | float] | None = None
    text: str | None = None
    similarity: int | float | None = None
    metric: Annotated[Literal["cosine", "dotProduct", "euclidean"], OPEN_ENUM] | None = None
    ef_search: int | float | None = Field(default=None, alias="efSearch")
    oversample: int | float | None = None


class HttpQueryParams(ApiModel):
    term: str | None = None
    fields: list[str] | None = None
    filters: FilterExpression | None = None
    boost: dict[str, int | float] | None = None
    bm25: BM25Params | None = None
    scoring: Annotated[Literal["local", "dfs", "broadcast"], OPEN_ENUM] | None = None
    min_score: int | float | None = Field(default=None, alias="minScore")
    term_match: Annotated[Literal["all", "any"], OPEN_ENUM] | int | float | None = Field(
        default=None, alias="termMatch"
    )
    tolerance: int | float | None = None
    prefix_length: int | float | None = Field(default=None, alias="prefixLength")
    prefix: bool | None = None
    partial_words: bool | None = Field(default=None, alias="partialWords")
    exact: bool | None = None
    facets: FacetConfig | None = None
    sort: dict[str, Annotated[Literal["asc", "desc"], OPEN_ENUM]] | list[SortField] | None = None
    limit: int | float | None = None
    offset: int | float | None = None
    search_after: str | None = Field(default=None, alias="searchAfter")
    highlight: HighlightConfig | None = None
    pinned: list[HttpQueryParamsPinnedItem] | None = None
    mode: Annotated[Literal["vector", "hybrid", "fulltext"], OPEN_ENUM] | None = None
    vector: VectorQueryConfig | None = None
    hybrid: HybridConfig | None = None
    rerank: RerankConfig | None = None
    include_scores: bool | None = Field(default=None, alias="includeScores")
    include_score_components: bool | None = Field(default=None, alias="includeScoreComponents")
    document: bool | HttpQueryParamsDocumentObject | None = None
    group: HttpQueryParamsGroup | None = None


class HttpMultiQueryVariant1SearchesItem(ApiModel):
    index: str
    query: HttpQueryParams


class HttpMultiQueryVariant1(ApiModel):
    mode: Annotated[Literal["independent"], OPEN_ENUM] | None = None
    searches: list[HttpMultiQueryVariant1SearchesItem]


class MergeTargetQueryDocumentObject(ApiModel):
    include: list[str] | None = None
    exclude: list[str] | None = None
    vectors: bool | None = None


class MergeTargetQuery(ApiModel):
    term: str | None = None
    fields: list[str] | None = None
    filters: FilterExpression | None = None
    boost: dict[str, int | float] | None = None
    bm25: BM25Params | None = None
    scoring: Annotated[Literal["local", "dfs", "broadcast"], OPEN_ENUM] | None = None
    min_score: int | float | None = Field(default=None, alias="minScore")
    term_match: Annotated[Literal["all", "any"], OPEN_ENUM] | int | float | None = Field(
        default=None, alias="termMatch"
    )
    tolerance: int | float | None = None
    prefix_length: int | float | None = Field(default=None, alias="prefixLength")
    prefix: bool | None = None
    partial_words: bool | None = Field(default=None, alias="partialWords")
    exact: bool | None = None
    highlight: HighlightConfig | None = None
    mode: Annotated[Literal["vector", "hybrid", "fulltext"], OPEN_ENUM] | None = None
    vector: VectorQueryConfig | None = None
    include_score_components: bool | None = Field(default=None, alias="includeScoreComponents")
    document: bool | MergeTargetQueryDocumentObject | None = None


class MergeTarget(ApiModel):
    index: str
    query: MergeTargetQuery
    field_map: dict[str, str] | None = Field(default=None, alias="fieldMap")
    weight: int | float | None = None


class HttpMultiQueryVariant2(ApiModel):
    mode: Annotated[Literal["merged"], OPEN_ENUM]
    searches: list[MergeTarget]
    merge: HttpMergeOptions | None = None


HttpMultiQuery: TypeAlias = HttpMultiQueryVariant1 | HttpMultiQueryVariant2


class HttpQueryResult(ApiModel):
    facets: dict[str, FacetResult] | None = None
    count: int | float
    count_exact: bool = Field(alias="countExact")
    elapsed: int | float
    cursor: str | None = None
    analysis_stale: bool | None = Field(default=None, alias="analysisStale")
    coverage: QueryCoverage
    hits: list[Hit]
    groups: list[HttpGroupResult] | None = None


class HttpMultiResultObjectResultsItemVariant1(ApiModel):
    index: str
    result: HttpQueryResult


class HttpMultiResultObjectResultsItemVariant2(ApiModel):
    index: str
    error: ErrorDetail


class HttpMultiResultObject(ApiModel):
    results: list[HttpMultiResultObjectResultsItemVariant1 | HttpMultiResultObjectResultsItemVariant2]


HttpMultiResult: TypeAlias = HttpMergedResult | HttpMultiResultObject


class ImportError(ApiModel):
    line: int | float | None = None
    doc_id: str | None = Field(default=None, alias="docId")
    code: str
    message: str
    details: dict[str, Any] | None = None


class ImportResult(ApiModel):
    indexed: int | float
    failed: int | float
    errors: list[ImportError]
    errors_truncated: bool = Field(alias="errorsTruncated")


class IndexClearedResponse(ApiModel):
    name: str
    cleared: bool


class IndexCreatedResponse(ApiModel):
    name: str


class IndexDroppedResponse(ApiModel):
    name: str
    dropped: bool


class IndexInfo(ApiModel):
    name: str
    document_count: int | float = Field(alias="documentCount")
    partition_count: int | float = Field(alias="partitionCount")
    language: str
    analysis_stale: bool | None = Field(default=None, alias="analysisStale")
    state: Annotated[Literal["open", "closed", "reopen-failed"], OPEN_ENUM]
    reopen_count: int | float = Field(alias="reopenCount")


class IndexListResponse(ApiModel):
    indexes: list[IndexInfo]


class PartitionStatsResult(ApiModel):
    partition_id: int | float = Field(alias="partitionId")
    document_count: int | float = Field(alias="documentCount")
    estimated_memory_bytes: int | float = Field(alias="estimatedMemoryBytes")
    saved_bytes: int | float | None = Field(default=None, alias="savedBytes")
    log_bytes: int | float | None = Field(default=None, alias="logBytes")
    saved_bytes_of_every_copy: int | float | None = Field(default=None, alias="savedBytesOfEveryCopy")
    log_bytes_of_every_copy: int | float | None = Field(default=None, alias="logBytesOfEveryCopy")


class IndexPartitionsResponse(ApiModel):
    partitions: list[PartitionStatsResult]


class IndexStateResponse(ApiModel):
    name: str
    state: Annotated[Literal["open", "closed"], OPEN_ENUM]


class IndexStats(ApiModel):
    document_count: int | float = Field(alias="documentCount")
    partition_count: int | float = Field(alias="partitionCount")
    estimated_memory_bytes: int | float = Field(alias="estimatedMemoryBytes")
    saved_bytes: int | float | None = Field(default=None, alias="savedBytes")
    log_bytes: int | float | None = Field(default=None, alias="logBytes")
    saved_bytes_of_every_copy: int | float | None = Field(default=None, alias="savedBytesOfEveryCopy")
    log_bytes_of_every_copy: int | float | None = Field(default=None, alias="logBytesOfEveryCopy")
    language: str
    schema_: SchemaDefinition = Field(alias="schema")
    held_search_states: int | float | None = Field(default=None, alias="heldSearchStates")


class InsertBody(ApiModel):
    document: AnyDocument
    id: str | None = None
    options: InsertOptions | None = None


class ListedDocument(ApiModel):
    id: str
    document: AnyDocument


class ListParamsDocumentObject(ApiModel):
    include: list[str] | None = None
    exclude: list[str] | None = None
    vectors: bool | None = None


class ListParams(ApiModel):
    cursor: str | None = None
    limit: int | float | None = None
    filters: FilterExpression | None = None
    sort: dict[str, Annotated[Literal["asc", "desc"], OPEN_ENUM]] | list[SortField] | None = None
    document: bool | ListParamsDocumentObject | None = None


class ListResult(ApiModel):
    documents: list[ListedDocument]
    cursor: str | None
    total: int | float
    elapsed: int | float


class LivenessResponse(ApiModel):
    status: Annotated[Literal["ok"], OPEN_ENUM]


class ManualQuerySuggestion(ApiModel):
    group: str
    query: str
    count: int | float | None = None


class ManualSuggestionResponse(ApiModel):
    index_name: str = Field(alias="indexName")


class MemoryStatsResponseWorkersItem(ApiModel):
    worker_id: int | float = Field(alias="workerId")
    heap_used: int | float = Field(alias="heapUsed")
    heap_total: int | float = Field(alias="heapTotal")
    heap_limit: int | float | None = Field(alias="heapLimit")
    external: int | float


class ProcessMemoryReport(ApiModel):
    heap_used: int | float = Field(alias="heapUsed")
    heap_total: int | float = Field(alias="heapTotal")
    heap_limit: int | float | None = Field(alias="heapLimit")
    external: int | float
    rss: int | float


class WorkerCopyReport(ApiModel):
    index_name: str = Field(alias="indexName")
    scaled_out: bool = Field(alias="scaledOut")
    reload_count: int | float = Field(alias="reloadCount")


class MemoryStatsResponse(ApiModel):
    request_threads: int | float = Field(alias="requestThreads")
    process: ProcessMemoryReport | None
    estimated_index_bytes: int | float = Field(alias="estimatedIndexBytes")
    open_index_count: int | float = Field(alias="openIndexCount")
    closed_index_count: int | float = Field(alias="closedIndexCount")
    reopen_count: int | float = Field(alias="reopenCount")
    worker_copies: list[WorkerCopyReport] = Field(alias="workerCopies")
    held_checkpoints: list[HeldCheckpointReport] = Field(alias="heldCheckpoints")
    workers: list[MemoryStatsResponseWorkersItem]


class MultiGetBodyDocumentObject(ApiModel):
    include: list[str] | None = None
    exclude: list[str] | None = None
    vectors: bool | None = None


class MultiGetBody(ApiModel):
    doc_ids: list[str] = Field(alias="docIds")
    document: bool | MultiGetBodyDocumentObject | None = None


class MultiGetResponse(ApiModel):
    documents: dict[str, AnyDocument]


class OkResponse(ApiModel):
    ok: bool


class PreflightResult(ApiModel):
    count: int | float
    count_exact: bool = Field(alias="countExact")
    elapsed: int | float
    analysis_stale: bool | None = Field(default=None, alias="analysisStale")


class QueryBansBody(ApiModel):
    bans: list[str]


class QuerySuggestionPreviewEntry(ApiModel):
    group: str
    query: str
    count: int | float


QuerySuggestionsBuildTrigger: TypeAlias = Annotated[Literal["schedule", "missed", "caller"], OPEN_ENUM]


class QuerySuggestionsBuild(ApiModel):
    build_id: str = Field(alias="buildId")
    trigger: QuerySuggestionsBuildTrigger
    status: Annotated[Literal["running", "failed", "completed", "skipped"], OPEN_ENUM]
    started_at: int | float = Field(alias="startedAt")
    ended_at: int | float | None = Field(alias="endedAt")
    published: int | float
    removed: int | float
    discarded: int | float
    error_code: str | None = Field(alias="errorCode")


class QuerySuggestionsPreview(ApiModel):
    entries: list[QuerySuggestionPreviewEntry]
    truncated: bool


class QuerySuggestionsSetting(ApiModel):
    enabled: bool
    fields: list[str]
    min_people: int | float | None = Field(default=None, alias="minPeople")
    min_results: int | float | None = Field(default=None, alias="minResults")
    retention_days: int | float | None = Field(default=None, alias="retentionDays")
    max_phrases_per_day: int | float | None = Field(default=None, alias="maxPhrasesPerDay")
    max_phrases_per_person: int | float | None = Field(default=None, alias="maxPhrasesPerPerson")
    max_people_per_day: int | float | None = Field(default=None, alias="maxPeoplePerDay")
    max_groups: int | float | None = Field(default=None, alias="maxGroups")
    min_letters: int | float | None = Field(default=None, alias="minLetters")
    max_length: int | float | None = Field(default=None, alias="maxLength")
    max_words: int | float | None = Field(default=None, alias="maxWords")
    max_digits: int | float | None = Field(default=None, alias="maxDigits")
    max_merge_phrases: int | float | None = Field(default=None, alias="maxMergePhrases")
    merge_memory_bytes: int | float | None = Field(default=None, alias="mergeMemoryBytes")
    save_interval_ms: int | float | None = Field(default=None, alias="saveIntervalMs")
    result_checks_per_second: int | float | None = Field(default=None, alias="resultChecksPerSecond")
    schedule: str | None = None
    time_zone: str | None = Field(default=None, alias="timeZone")


class QuerySuggestionsStatus(ApiModel):
    index_name: str = Field(alias="indexName")
    setting: QuerySuggestionsSetting | None
    last_build: QuerySuggestionsBuild | None = Field(alias="lastBuild")
    next_build_at: int | float | None = Field(alias="nextBuildAt")
    suggestion_indexes: list[str] = Field(alias="suggestionIndexes")


class ReadinessResponse(ApiModel):
    status: Annotated[Literal["ready", "unavailable"], OPEN_ENUM]
    cluster: ClusterNodeReport | None = None


class RebalanceBody(ApiModel):
    target_partition_count: int | float | None = Field(default=None, alias="targetPartitionCount")


class RecordQueryBody(ApiModel):
    query: str


RecordQueryOutcome: TypeAlias = Annotated[
    Literal[
        "recorded",
        "repeat",
        "invalid",
        "banned",
        "person-limit",
        "phrase-limit",
        "people-limit",
        "group-limit",
        "no-key",
        "unidentified",
    ],
    OPEN_ENUM,
]


class RecordQueryResult(ApiModel):
    recorded: bool
    outcome: RecordQueryOutcome


class RemoveQueryBody(ApiModel):
    query: str


class RemoveQueryResponse(ApiModel):
    suggestion_indexes: int | float = Field(alias="suggestionIndexes")


class ReplicationFactorBody(ApiModel):
    replication_factor: int | float = Field(alias="replicationFactor")


class ReplicationFactorResponse(ApiModel):
    index_name: str = Field(alias="indexName")
    replication_factor: int | float = Field(alias="replicationFactor")


class RestoreBackupBody(ApiModel):
    index_name: str = Field(alias="indexName")
    replication_factor: int | float | None = Field(default=None, alias="replicationFactor")
    constraints: AllocationConstraints | None = None


class SuggestParams(ApiModel):
    prefix: str
    limit: int | float | None = None


class SuggestResultTermsItem(ApiModel):
    term: str
    document_frequency: int | float = Field(alias="documentFrequency")


class SuggestResult(ApiModel):
    terms: list[SuggestResultTermsItem]
    elapsed: int | float
    analysis_stale: bool | None = Field(default=None, alias="analysisStale")


class SyncSetting(ApiModel):
    enabled: bool
    history_max_age_ms: int | float | None = Field(default=None, alias="historyMaxAgeMs")
    history_max_bytes: int | float | None = Field(default=None, alias="historyMaxBytes")


class SyncStatus(ApiModel):
    active: bool
    epoch: str | None
    enabled: bool
    history_max_age_ms: int | float | None = Field(default=None, alias="historyMaxAgeMs")
    history_max_bytes: int | float | None = Field(default=None, alias="historyMaxBytes")


class SynonymSetBody(ApiModel):
    synonyms: list[SynonymRule]


class TaskProgress(ApiModel):
    indexed: int | float
    failed: int | float
    bytes_processed: int | float = Field(alias="bytesProcessed")
    bytes_total: int | float = Field(alias="bytesTotal")


TaskStatus: TypeAlias = Annotated[Literal["running", "succeeded", "failed", "cancelled"], OPEN_ENUM]


class TaskStepProgress(ApiModel):
    done: int | float
    total: int | float


TaskType: TypeAlias = Annotated[
    Literal[
        "optimizeVectors",
        "rebalance",
        "restore",
        "import",
        "importExport",
        "rebuildAnalysis",
        "changeAnalysis",
        "backup",
        "backupRestore",
        "backupDelete",
        "querySuggestionsBuild",
    ],
    OPEN_ENUM,
]


class TaskRecord(ApiModel):
    id: str
    type: TaskType
    index_name: str = Field(alias="indexName")
    backup_name: str | None = Field(default=None, alias="backupName")
    status: TaskStatus
    owner: str
    created_at: int | float = Field(alias="createdAt")
    started_at: int | float | None = Field(default=None, alias="startedAt")
    completed_at: int | float | None = Field(default=None, alias="completedAt")
    cancel_requested_at: int | float | None = Field(default=None, alias="cancelRequestedAt")
    progress: TaskProgress | None = None
    steps: TaskStepProgress | None = None
    result: ImportResult | None = None
    build: QuerySuggestionsBuild | None = None
    error: ErrorDetail | None = None


class TaskListPage(ApiModel):
    tasks: list[TaskRecord]
    total: int | float
    from_: int | float = Field(alias="from")
    limit: int | float
    next: int | float | None


class VectorFieldBody(ApiModel):
    field: str | None = None


class VectorMaintenanceResult(ApiModel):
    field_name: str = Field(alias="fieldName")
    tombstone_ratio: int | float = Field(alias="tombstoneRatio")
    graph_count: int | float = Field(alias="graphCount")
    buffer_size: int | float = Field(alias="bufferSize")
    building: bool
    waiting_for_memory: bool = Field(alias="waitingForMemory")
    loading_from_files: bool = Field(alias="loadingFromFiles")
    estimated_compact_ms: int | float = Field(alias="estimatedCompactMs")
    estimated_optimize_ms: int | float = Field(alias="estimatedOptimizeMs")


class VectorMaintenanceResponse(ApiModel):
    fields: list[VectorMaintenanceResult]


class VersionResponse(ApiModel):
    name: Annotated[Literal["narsil"], OPEN_ENUM]
    version: str | None
    git_sha: str | None = Field(alias="gitSha")
    dirty: bool
    vector_search: Annotated[Literal["native", "wasm"], OPEN_ENUM] = Field(alias="vectorSearch")


__all__ = [
    "AllocationConstraints",
    "AnyDocument",
    "ArrayFilter",
    "BM25FieldParams",
    "BM25Params",
    "BackupListResponse",
    "BackupListing",
    "BackupSummary",
    "BatchBody",
    "BatchBodyUpdatesItem",
    "BatchFailure",
    "BatchResponse",
    "CapabilitiesResponse",
    "ChangeAnalysisBody",
    "ChangesSetting",
    "ChangesStatus",
    "ClusterAllocationResponse",
    "ClusterHealth",
    "ClusterHealthStatus",
    "ClusterMemberReport",
    "ClusterNodeReport",
    "ClusterTopologyResponse",
    "ComparisonFilter",
    "CreateBackupBody",
    "CreateIndexEmbedding",
    "DamagedBackup",
    "DamagedBackupError",
    "DocumentBody",
    "DocumentCountResponse",
    "DocumentExistsResponse",
    "DocumentIdResponse",
    "DocumentPutResponse",
    "DocumentRemovedResponse",
    "DocumentResponse",
    "ErrorDetail",
    "ErrorEnvelope",
    "FacetConfig",
    "FacetConfigValue",
    "FacetConfigValueRangesItem",
    "FacetResult",
    "FieldFilter",
    "FieldType",
    "FilterExpression",
    "GeoPolygonFilter",
    "GeoPolygonFilterPolygon",
    "GeoPolygonFilterPolygonPointsItem",
    "GeoRadiusFilter",
    "GeoRadiusFilterRadius",
    "HeldCheckpointReport",
    "HighlightConfig",
    "HighlightMatch",
    "HighlightMatchPositionsItem",
    "Hit",
    "HttpCreateIndexBody",
    "HttpGroupResult",
    "HttpIndexBody",
    "HttpIndexedHit",
    "HttpMergeOptions",
    "HttpMergeOptionsGroup",
    "HttpMergeOptionsPinnedItem",
    "HttpMergedResult",
    "HttpMergedResultGroupsItem",
    "HttpMultiQuery",
    "HttpMultiQueryVariant1",
    "HttpMultiQueryVariant1SearchesItem",
    "HttpMultiQueryVariant2",
    "HttpMultiResult",
    "HttpMultiResultObject",
    "HttpMultiResultObjectResultsItemVariant1",
    "HttpMultiResultObjectResultsItemVariant2",
    "HttpQueryParams",
    "HttpQueryParamsDocumentObject",
    "HttpQueryParamsGroup",
    "HttpQueryParamsPinnedItem",
    "HttpQueryResult",
    "HybridConfig",
    "ImportError",
    "ImportResult",
    "IndexClearedResponse",
    "IndexCreatedResponse",
    "IndexDroppedResponse",
    "IndexHealth",
    "IndexInfo",
    "IndexListResponse",
    "IndexPartitionsResponse",
    "IndexStateResponse",
    "IndexStats",
    "InsertBody",
    "InsertOptions",
    "ListParams",
    "ListParamsDocumentObject",
    "ListResult",
    "ListedDocument",
    "LivenessResponse",
    "ManualQuerySuggestion",
    "ManualSuggestionResponse",
    "MemoryStatsResponse",
    "MemoryStatsResponseWorkersItem",
    "MergeTarget",
    "MergeTargetQuery",
    "MergeTargetQueryDocumentObject",
    "MultiGetBody",
    "MultiGetBodyDocumentObject",
    "MultiGetResponse",
    "NodeMemoryReport",
    "NodeReadiness",
    "NodeRole",
    "OkResponse",
    "OneWaySynonymRule",
    "PartitionAllocationReport",
    "PartitionConfig",
    "PartitionStatsResult",
    "PreflightResult",
    "PresenceFilter",
    "ProcessMemoryReport",
    "QueryBansBody",
    "QueryCoverage",
    "QuerySuggestionPreviewEntry",
    "QuerySuggestionsBuild",
    "QuerySuggestionsBuildTrigger",
    "QuerySuggestionsPreview",
    "QuerySuggestionsSetting",
    "QuerySuggestionsStatus",
    "ReadinessResponse",
    "RebalanceBody",
    "RecordQueryBody",
    "RecordQueryOutcome",
    "RecordQueryResult",
    "RemoveQueryBody",
    "RemoveQueryResponse",
    "ReplicationFactorBody",
    "ReplicationFactorResponse",
    "RerankConfig",
    "RestoreBackupBody",
    "SchemaDefinition",
    "ScoreComponents",
    "SortField",
    "StringFilter",
    "SuggestParams",
    "SuggestResult",
    "SuggestResultTermsItem",
    "SyncSetting",
    "SyncStatus",
    "SynonymRule",
    "SynonymSetBody",
    "TaskListPage",
    "TaskProgress",
    "TaskRecord",
    "TaskStatus",
    "TaskStepProgress",
    "TaskType",
    "TwoWaySynonymRule",
    "VectorFieldBody",
    "VectorIndexConfig",
    "VectorIndexConfigHnswConfig",
    "VectorMaintenanceResponse",
    "VectorMaintenanceResult",
    "VectorQueryConfig",
    "VersionResponse",
    "WorkerCopyReport",
    "WriteOptions",
]
