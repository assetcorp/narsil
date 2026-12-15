package narsil

import (
	"encoding/json"
)

type AllocationConstraints struct {
	ZoneAwareness    bool     `json:"zoneAwareness"`
	ZoneAttribute    string   `json:"zoneAttribute"`
	MaxShardsPerNode *float64 `json:"maxShardsPerNode"`
}

type AnyDocument map[string]any

type ArrayFilter struct {
	ContainsAll []ArrayFilterContainsAllItem `json:"containsAll,omitzero"`
	MatchesAny  []ArrayFilterMatchesAnyItem  `json:"matchesAny,omitzero"`
	Size        *ComparisonFilter            `json:"size,omitempty"`
}

type BackupListResponse struct {
	Backups []BackupListing `json:"backups"`
}

type BackupSummary struct {
	Name              string  `json:"name"`
	IndexName         string  `json:"indexName"`
	StartedAt         float64 `json:"startedAt"`
	CompletedAt       float64 `json:"completedAt"`
	PartitionCount    float64 `json:"partitionCount"`
	ReplicationFactor float64 `json:"replicationFactor"`
	Files             float64 `json:"files"`
	Bytes             float64 `json:"bytes"`
}

type BatchBody struct {
	Action    *string                `json:"action,omitempty"`
	Documents []AnyDocument          `json:"documents,omitzero"`
	Updates   []BatchBodyUpdatesItem `json:"updates,omitzero"`
	DocIDs    []string               `json:"docIds,omitzero"`
	Options   *InsertOptions         `json:"options,omitempty"`
}

type BatchBodyUpdatesItem struct {
	DocID    string      `json:"docId"`
	Document AnyDocument `json:"document"`
}

type BatchFailure struct {
	DocID string      `json:"docId"`
	Error ErrorDetail `json:"error"`
}

type BatchResponse struct {
	Succeeded []string       `json:"succeeded"`
	Failed    []BatchFailure `json:"failed"`
}

type BM25FieldParams struct {
	K1 *float64 `json:"k1,omitempty"`
	B  *float64 `json:"b,omitempty"`
}

type BM25Params struct {
	K1     *float64                   `json:"k1,omitempty"`
	B      *float64                   `json:"b,omitempty"`
	Fields map[string]BM25FieldParams `json:"fields,omitzero"`
}

type CapabilitiesResponse struct {
	Capabilities []string `json:"capabilities"`
}

type ChangeAnalysisBody struct {
	Language  *string                               `json:"language,omitempty"`
	Tokenizer Nullable[string]                      `json:"tokenizer,omitzero"`
	StopWords Nullable[ChangeAnalysisBodyStopWords] `json:"stopWords,omitzero"`
	FoldMarks Nullable[bool]                        `json:"foldMarks,omitzero"`
}

type ChangesSetting struct {
	Enabled          bool     `json:"enabled"`
	PreviousDocument *bool    `json:"previousDocument,omitempty"`
	HistoryMaxAgeMs  *float64 `json:"historyMaxAgeMs,omitempty"`
	HistoryMaxBytes  *float64 `json:"historyMaxBytes,omitempty"`
}

type ChangesStatus struct {
	PreviousDocument bool     `json:"previousDocument"`
	Epoch            *string  `json:"epoch"`
	Enabled          bool     `json:"enabled"`
	HistoryMaxAgeMs  *float64 `json:"historyMaxAgeMs,omitempty"`
	HistoryMaxBytes  *float64 `json:"historyMaxBytes,omitempty"`
}

type ClusterAllocationResponse struct {
	IndexName  string                      `json:"indexName"`
	Allocated  bool                        `json:"allocated"`
	Version    *float64                    `json:"version"`
	Partitions []PartitionAllocationReport `json:"partitions"`
}

type ClusterHealth struct {
	Status  ClusterHealthStatus `json:"status"`
	Indexes []IndexHealth       `json:"indexes"`
}

type ClusterHealthStatus string

const (
	ClusterHealthStatusGreen  ClusterHealthStatus = "green"
	ClusterHealthStatusYellow ClusterHealthStatus = "yellow"
	ClusterHealthStatusRed    ClusterHealthStatus = "red"
)

type ClusterMemberReport struct {
	NodeID  string            `json:"nodeId"`
	Address string            `json:"address"`
	Roles   []NodeRole        `json:"roles"`
	Memory  *NodeMemoryReport `json:"memory"`
}

type ClusterNodeReport struct {
	Readiness    NodeReadiness `json:"readiness"`
	IsController bool          `json:"isController"`
	NodeID       string        `json:"nodeId"`
	Roles        []NodeRole    `json:"roles"`
	Status       string        `json:"status"`
}

type ClusterTopologyResponse struct {
	Node             ClusterNodeReport     `json:"node"`
	ControllerNodeID *string               `json:"controllerNodeId"`
	Nodes            []ClusterMemberReport `json:"nodes"`
}

type ComparisonFilter struct {
	Eq      *ComparisonFilterEq `json:"eq,omitempty"`
	Ne      *ComparisonFilterNe `json:"ne,omitempty"`
	Gt      *float64            `json:"gt,omitempty"`
	Lt      *float64            `json:"lt,omitempty"`
	Gte     *float64            `json:"gte,omitempty"`
	Lte     *float64            `json:"lte,omitempty"`
	Between *[2]float64         `json:"between,omitempty"`
}

type CreateBackupBody struct {
	Backup       string `json:"backup"`
	QueryHistory *bool  `json:"queryHistory,omitempty"`
}

type CreateIndexEmbedding struct {
	Adapter    *string                                    `json:"adapter,omitempty"`
	Dimensions *float64                                   `json:"dimensions,omitempty"`
	Fields     map[string]CreateIndexEmbeddingFieldsValue `json:"fields"`
}

type DamagedBackup struct {
	Name  string             `json:"name"`
	Error DamagedBackupError `json:"error"`
}

type DamagedBackupError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type DocumentBody struct {
	Document AnyDocument   `json:"document"`
	Options  *WriteOptions `json:"options,omitempty"`
}

type DocumentCountResponse struct {
	Count float64 `json:"count"`
}

type DocumentExistsResponse struct {
	Exists bool `json:"exists"`
}

type DocumentIDResponse struct {
	ID string `json:"id"`
}

type DocumentPutResponse struct {
	ID      string `json:"id"`
	Created bool   `json:"created"`
}

type DocumentRemovedResponse struct {
	ID      string `json:"id"`
	Removed bool   `json:"removed"`
}

type DocumentResponse struct {
	Document AnyDocument `json:"document"`
}

type ErrorDetail struct {
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Details map[string]any `json:"details,omitzero"`
}

type ErrorEnvelope struct {
	Error ErrorDetail `json:"error"`
}

type FacetConfigValue struct {
	Limit  *float64                     `json:"limit,omitempty"`
	Sort   *string                      `json:"sort,omitempty"`
	Ranges []FacetConfigValueRangesItem `json:"ranges,omitzero"`
}

type FacetConfigValueRangesItem struct {
	From float64 `json:"from"`
	To   float64 `json:"to"`
}

type FacetConfig map[string]FacetConfigValue

type FacetResult struct {
	Values     map[string]float64 `json:"values"`
	Count      float64            `json:"count"`
	ErrorBound float64            `json:"errorBound"`
}

type FieldType string

const (
	FieldTypeString                            FieldType = "string"
	FieldTypeNumber                            FieldType = "number"
	FieldTypeBoolean                           FieldType = "boolean"
	FieldTypeStringSortable                    FieldType = "string:sortable"
	FieldTypeStringPattern                     FieldType = "string:pattern"
	FieldTypeStringPartial                     FieldType = "string:partial"
	FieldTypeStringPatternPartial              FieldType = "string:pattern:partial"
	FieldTypeStringPartialPattern              FieldType = "string:partial:pattern"
	FieldTypeStringSortablePattern             FieldType = "string:sortable:pattern"
	FieldTypeStringSortablePartial             FieldType = "string:sortable:partial"
	FieldTypeStringSortablePatternPartial      FieldType = "string:sortable:pattern:partial"
	FieldTypeStringSortablePartialPattern      FieldType = "string:sortable:partial:pattern"
	FieldTypeStringPartialSortable             FieldType = "string:partial:sortable"
	FieldTypeStringPatternSortable             FieldType = "string:pattern:sortable"
	FieldTypeStringPatternSortablePartial      FieldType = "string:pattern:sortable:partial"
	FieldTypeStringPatternPartialSortable      FieldType = "string:pattern:partial:sortable"
	FieldTypeStringPartialSortablePattern      FieldType = "string:partial:sortable:pattern"
	FieldTypeStringPartialPatternSortable      FieldType = "string:partial:pattern:sortable"
	FieldTypeStringArray                       FieldType = "string[]"
	FieldTypeStringArraySortable               FieldType = "string[]:sortable"
	FieldTypeStringArrayPattern                FieldType = "string[]:pattern"
	FieldTypeStringArrayPartial                FieldType = "string[]:partial"
	FieldTypeStringArrayPatternPartial         FieldType = "string[]:pattern:partial"
	FieldTypeStringArrayPartialPattern         FieldType = "string[]:partial:pattern"
	FieldTypeStringArraySortablePattern        FieldType = "string[]:sortable:pattern"
	FieldTypeStringArraySortablePartial        FieldType = "string[]:sortable:partial"
	FieldTypeStringArraySortablePatternPartial FieldType = "string[]:sortable:pattern:partial"
	FieldTypeStringArraySortablePartialPattern FieldType = "string[]:sortable:partial:pattern"
	FieldTypeStringArrayPartialSortable        FieldType = "string[]:partial:sortable"
	FieldTypeStringArrayPatternSortable        FieldType = "string[]:pattern:sortable"
	FieldTypeStringArrayPatternSortablePartial FieldType = "string[]:pattern:sortable:partial"
	FieldTypeStringArrayPatternPartialSortable FieldType = "string[]:pattern:partial:sortable"
	FieldTypeStringArrayPartialSortablePattern FieldType = "string[]:partial:sortable:pattern"
	FieldTypeStringArrayPartialPatternSortable FieldType = "string[]:partial:pattern:sortable"
	FieldTypeVerbatim                          FieldType = "verbatim"
	FieldTypeVerbatimSortable                  FieldType = "verbatim:sortable"
	FieldTypeVerbatimArray                     FieldType = "verbatim[]"
	FieldTypeVerbatimArraySortable             FieldType = "verbatim[]:sortable"
	FieldTypeEnum                              FieldType = "enum"
	FieldTypeGeopoint                          FieldType = "geopoint"
	FieldTypeNumberArray                       FieldType = "number[]"
	FieldTypeBooleanArray                      FieldType = "boolean[]"
	FieldTypeEnumArray                         FieldType = "enum[]"
)

type FilterExpression struct {
	Fields map[string]FieldFilter `json:"fields,omitzero"`
	And    []FilterExpression     `json:"and,omitzero"`
	Or     []FilterExpression     `json:"or,omitzero"`
	Not    *FilterExpression      `json:"not,omitempty"`
}

type GeoPolygonFilter struct {
	Polygon GeoPolygonFilterPolygon `json:"polygon"`
}

type GeoPolygonFilterPolygon struct {
	Points []GeoPolygonFilterPolygonPointsItem `json:"points"`
	Inside *bool                               `json:"inside,omitempty"`
}

type GeoPolygonFilterPolygonPointsItem struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

type GeoRadiusFilter struct {
	Radius GeoRadiusFilterRadius `json:"radius"`
}

type GeoRadiusFilterRadius struct {
	Lat           float64 `json:"lat"`
	Lon           float64 `json:"lon"`
	Distance      float64 `json:"distance"`
	Unit          string  `json:"unit"`
	Inside        *bool   `json:"inside,omitempty"`
	HighPrecision *bool   `json:"highPrecision,omitempty"`
}

type HeldCheckpointReport struct {
	IndexName                    string    `json:"indexName"`
	PartitionIDs                 []float64 `json:"partitionIds"`
	RecordsSinceCheckpoint       float64   `json:"recordsSinceCheckpoint"`
	DocumentBytesSinceCheckpoint float64   `json:"documentBytesSinceCheckpoint"`
}

type HighlightConfig struct {
	Fields           []string `json:"fields"`
	PreTag           *string  `json:"preTag,omitempty"`
	PostTag          *string  `json:"postTag,omitempty"`
	MaxSnippetLength *float64 `json:"maxSnippetLength,omitempty"`
}

type HighlightMatch struct {
	Snippet   string                        `json:"snippet"`
	Positions []HighlightMatchPositionsItem `json:"positions"`
}

type HighlightMatchPositionsItem struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type HTTPCreateIndexBody struct {
	Name   string        `json:"name"`
	Config HTTPIndexBody `json:"config"`
}

type HTTPGroupResult struct {
	Values map[string]any `json:"values"`
	Hits   []Hit          `json:"hits"`
}

type Hit struct {
	Document        AnyDocument               `json:"document"`
	ID              string                    `json:"id"`
	ScoreComponents *ScoreComponents          `json:"scoreComponents,omitempty"`
	Highlights      map[string]HighlightMatch `json:"highlights,omitzero"`
	Score           *float64                  `json:"score,omitempty"`
}

func (h Hit) MarshalJSON() ([]byte, error) {
	type plain Hit
	return json.Marshal(struct {
		plain
		Score any `json:"score,omitempty"`
	}{plain: plain(h), Score: encodeHitScore(h.Score)})
}

func (h *Hit) UnmarshalJSON(data []byte) error {
	type plain Hit
	var decoded struct {
		plain
		Score json.RawMessage `json:"score"`
	}
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	score, err := decodeHitScore(decoded.Score)
	if err != nil {
		return err
	}
	decoded.plain.Score = score
	*h = Hit(decoded.plain)
	return nil
}

type HTTPIndexBody struct {
	BM25              *BM25Params             `json:"bm25,omitempty"`
	Language          *string                 `json:"language,omitempty"`
	DefaultScoring    *string                 `json:"defaultScoring,omitempty"`
	Tokenizer         *string                 `json:"tokenizer,omitempty"`
	StopWords         *HTTPIndexBodyStopWords `json:"stopWords,omitempty"`
	FoldMarks         *bool                   `json:"foldMarks,omitempty"`
	TrackPositions    *bool                   `json:"trackPositions,omitempty"`
	TextStorage       *string                 `json:"textStorage,omitempty"`
	SurfaceForms      *bool                   `json:"surfaceForms,omitempty"`
	Strict            *bool                   `json:"strict,omitempty"`
	ReturnVectors     *bool                   `json:"returnVectors,omitempty"`
	Embedding         *CreateIndexEmbedding   `json:"embedding,omitempty"`
	Required          []string                `json:"required,omitzero"`
	PatternValueLimit *float64                `json:"patternValueLimit,omitempty"`
	Synonyms          []SynonymRule           `json:"synonyms,omitzero"`
	Schema            SchemaDefinition        `json:"schema"`
	Partitions        *PartitionConfig        `json:"partitions,omitempty"`
	VectorPromotion   *VectorIndexConfig      `json:"vectorPromotion,omitempty"`
}

type HTTPIndexedHit struct {
	Document        AnyDocument               `json:"document"`
	ID              string                    `json:"id"`
	ScoreComponents *ScoreComponents          `json:"scoreComponents,omitempty"`
	Highlights      map[string]HighlightMatch `json:"highlights,omitzero"`
	Score           *HTTPIndexedHitScore      `json:"score,omitempty"`
	Index           string                    `json:"index"`
}

type HTTPMergedResult struct {
	Facets        map[string]FacetResult       `json:"facets,omitzero"`
	Count         float64                      `json:"count"`
	CountExact    bool                         `json:"countExact"`
	Elapsed       float64                      `json:"elapsed"`
	Cursor        *string                      `json:"cursor,omitempty"`
	AnalysisStale *bool                        `json:"analysisStale,omitempty"`
	Coverage      QueryCoverage                `json:"coverage"`
	Hits          []HTTPIndexedHit             `json:"hits"`
	Groups        []HTTPMergedResultGroupsItem `json:"groups,omitzero"`
}

type HTTPMergedResultGroupsItem struct {
	Values map[string]any   `json:"values"`
	Hits   []HTTPIndexedHit `json:"hits"`
}

type HTTPMergeOptions struct {
	Facets        FacetConfig                  `json:"facets,omitzero"`
	Sort          *HTTPMergeOptionsSort        `json:"sort,omitempty"`
	Limit         *float64                     `json:"limit,omitempty"`
	Offset        *float64                     `json:"offset,omitempty"`
	SearchAfter   *string                      `json:"searchAfter,omitempty"`
	Pinned        []HTTPMergeOptionsPinnedItem `json:"pinned,omitzero"`
	Hybrid        *HybridConfig                `json:"hybrid,omitempty"`
	Rerank        *RerankConfig                `json:"rerank,omitempty"`
	IncludeScores *bool                        `json:"includeScores,omitempty"`
	Ranking       *string                      `json:"ranking,omitempty"`
	K             *float64                     `json:"k,omitempty"`
	Group         *HTTPMergeOptionsGroup       `json:"group,omitempty"`
}

type HTTPMergeOptionsPinnedItem struct {
	DocID    string  `json:"docId"`
	Position float64 `json:"position"`
	Index    string  `json:"index"`
}

type HTTPMergeOptionsGroup struct {
	Fields      []string `json:"fields"`
	Limit       *float64 `json:"limit,omitempty"`
	MaxPerGroup *float64 `json:"maxPerGroup,omitempty"`
}

type HTTPMultiQueryVariant1 struct {
	Mode     *string                              `json:"mode,omitempty"`
	Searches []HTTPMultiQueryVariant1SearchesItem `json:"searches"`
}

type HTTPMultiQueryVariant1SearchesItem struct {
	Index string          `json:"index"`
	Query HTTPQueryParams `json:"query"`
}

type HTTPMultiQueryVariant2 struct {
	Mode     string            `json:"mode"`
	Searches []MergeTarget     `json:"searches"`
	Merge    *HTTPMergeOptions `json:"merge,omitempty"`
}

type HTTPMultiResultObject struct {
	Results []HTTPMultiResultObjectResultsItem `json:"results"`
}

type HTTPMultiResultObjectResultsItemVariant1 struct {
	Index  string          `json:"index"`
	Result HTTPQueryResult `json:"result"`
}

type HTTPMultiResultObjectResultsItemVariant2 struct {
	Index string      `json:"index"`
	Error ErrorDetail `json:"error"`
}

type HTTPQueryParams struct {
	Term                   *string                     `json:"term,omitempty"`
	Fields                 []string                    `json:"fields,omitzero"`
	Filters                *FilterExpression           `json:"filters,omitempty"`
	Boost                  map[string]float64          `json:"boost,omitzero"`
	BM25                   *BM25Params                 `json:"bm25,omitempty"`
	Scoring                *string                     `json:"scoring,omitempty"`
	MinScore               *float64                    `json:"minScore,omitempty"`
	TermMatch              *HTTPQueryParamsTermMatch   `json:"termMatch,omitempty"`
	Tolerance              *float64                    `json:"tolerance,omitempty"`
	PrefixLength           *float64                    `json:"prefixLength,omitempty"`
	Prefix                 *bool                       `json:"prefix,omitempty"`
	PartialWords           *bool                       `json:"partialWords,omitempty"`
	Exact                  *bool                       `json:"exact,omitempty"`
	Facets                 FacetConfig                 `json:"facets,omitzero"`
	Sort                   *HTTPQueryParamsSort        `json:"sort,omitempty"`
	Limit                  *float64                    `json:"limit,omitempty"`
	Offset                 *float64                    `json:"offset,omitempty"`
	SearchAfter            *string                     `json:"searchAfter,omitempty"`
	Highlight              *HighlightConfig            `json:"highlight,omitempty"`
	Pinned                 []HTTPQueryParamsPinnedItem `json:"pinned,omitzero"`
	Mode                   *string                     `json:"mode,omitempty"`
	Vector                 *VectorQueryConfig          `json:"vector,omitempty"`
	Hybrid                 *HybridConfig               `json:"hybrid,omitempty"`
	Rerank                 *RerankConfig               `json:"rerank,omitempty"`
	IncludeScores          *bool                       `json:"includeScores,omitempty"`
	IncludeScoreComponents *bool                       `json:"includeScoreComponents,omitempty"`
	Document               *HTTPQueryParamsDocument    `json:"document,omitempty"`
	Group                  *HTTPQueryParamsGroup       `json:"group,omitempty"`
}

type HTTPQueryParamsPinnedItem struct {
	DocID    string  `json:"docId"`
	Position float64 `json:"position"`
}

type HTTPQueryParamsDocumentObject struct {
	Include []string `json:"include,omitzero"`
	Exclude []string `json:"exclude,omitzero"`
	Vectors *bool    `json:"vectors,omitempty"`
}

type HTTPQueryParamsGroup struct {
	Fields      []string `json:"fields"`
	Limit       *float64 `json:"limit,omitempty"`
	MaxPerGroup *float64 `json:"maxPerGroup,omitempty"`
}

type HTTPQueryResult struct {
	Facets        map[string]FacetResult `json:"facets,omitzero"`
	Count         float64                `json:"count"`
	CountExact    bool                   `json:"countExact"`
	Elapsed       float64                `json:"elapsed"`
	Cursor        *string                `json:"cursor,omitempty"`
	AnalysisStale *bool                  `json:"analysisStale,omitempty"`
	Coverage      QueryCoverage          `json:"coverage"`
	Hits          []Hit                  `json:"hits"`
	Groups        []HTTPGroupResult      `json:"groups,omitzero"`
}

type HybridConfig struct {
	Strategy *string  `json:"strategy,omitempty"`
	K        *float64 `json:"k,omitempty"`
	Alpha    *float64 `json:"alpha,omitempty"`
	Depth    *float64 `json:"depth,omitempty"`
}

type ImportError struct {
	Line    *float64       `json:"line,omitempty"`
	DocID   *string        `json:"docId,omitempty"`
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Details map[string]any `json:"details,omitzero"`
}

type ImportResult struct {
	Indexed         float64       `json:"indexed"`
	Failed          float64       `json:"failed"`
	Errors          []ImportError `json:"errors"`
	ErrorsTruncated bool          `json:"errorsTruncated"`
}

type IndexClearedResponse struct {
	Name    string `json:"name"`
	Cleared bool   `json:"cleared"`
}

type IndexCreatedResponse struct {
	Name string `json:"name"`
}

type IndexDroppedResponse struct {
	Name    string `json:"name"`
	Dropped bool   `json:"dropped"`
}

type IndexHealth struct {
	IndexName                 string              `json:"indexName"`
	Status                    ClusterHealthStatus `json:"status"`
	PartitionCount            float64             `json:"partitionCount"`
	ReplicationFactor         float64             `json:"replicationFactor"`
	PartitionsWithoutPrimary  float64             `json:"partitionsWithoutPrimary"`
	UnderReplicatedPartitions float64             `json:"underReplicatedPartitions"`
}

type IndexInfo struct {
	Name           string  `json:"name"`
	DocumentCount  float64 `json:"documentCount"`
	PartitionCount float64 `json:"partitionCount"`
	Language       string  `json:"language"`
	AnalysisStale  *bool   `json:"analysisStale,omitempty"`
	State          string  `json:"state"`
	ReopenCount    float64 `json:"reopenCount"`
}

type IndexListResponse struct {
	Indexes []IndexInfo `json:"indexes"`
}

type IndexPartitionsResponse struct {
	Partitions []PartitionStatsResult `json:"partitions"`
}

type IndexStateResponse struct {
	Name  string `json:"name"`
	State string `json:"state"`
}

type IndexStats struct {
	DocumentCount         float64          `json:"documentCount"`
	PartitionCount        float64          `json:"partitionCount"`
	EstimatedMemoryBytes  float64          `json:"estimatedMemoryBytes"`
	SavedBytes            *float64         `json:"savedBytes,omitempty"`
	LogBytes              *float64         `json:"logBytes,omitempty"`
	SavedBytesOfEveryCopy *float64         `json:"savedBytesOfEveryCopy,omitempty"`
	LogBytesOfEveryCopy   *float64         `json:"logBytesOfEveryCopy,omitempty"`
	Language              string           `json:"language"`
	Schema                SchemaDefinition `json:"schema"`
	HeldSearchStates      *float64         `json:"heldSearchStates,omitempty"`
}

type InsertBody struct {
	Document AnyDocument    `json:"document"`
	ID       *string        `json:"id,omitempty"`
	Options  *InsertOptions `json:"options,omitempty"`
}

type InsertOptions struct {
	SkipClone *bool `json:"skipClone,omitempty"`
	Wait      *bool `json:"wait,omitempty"`
}

type ListedDocument struct {
	ID       string      `json:"id"`
	Document AnyDocument `json:"document"`
}

type ListParams struct {
	Cursor   *string             `json:"cursor,omitempty"`
	Limit    *float64            `json:"limit,omitempty"`
	Filters  *FilterExpression   `json:"filters,omitempty"`
	Sort     *ListParamsSort     `json:"sort,omitempty"`
	Document *ListParamsDocument `json:"document,omitempty"`
}

type ListParamsDocumentObject struct {
	Include []string `json:"include,omitzero"`
	Exclude []string `json:"exclude,omitzero"`
	Vectors *bool    `json:"vectors,omitempty"`
}

type ListResult struct {
	Documents []ListedDocument `json:"documents"`
	Cursor    *string          `json:"cursor"`
	Total     float64          `json:"total"`
	Elapsed   float64          `json:"elapsed"`
}

type LivenessResponse struct {
	Status string `json:"status"`
}

type ManualQuerySuggestion struct {
	Group string   `json:"group"`
	Query string   `json:"query"`
	Count *float64 `json:"count,omitempty"`
}

type ManualSuggestionResponse struct {
	IndexName string `json:"indexName"`
}

type MemoryStatsResponse struct {
	RequestThreads      float64                          `json:"requestThreads"`
	Process             *ProcessMemoryReport             `json:"process"`
	EstimatedIndexBytes float64                          `json:"estimatedIndexBytes"`
	OpenIndexCount      float64                          `json:"openIndexCount"`
	ClosedIndexCount    float64                          `json:"closedIndexCount"`
	ReopenCount         float64                          `json:"reopenCount"`
	WorkerCopies        []WorkerCopyReport               `json:"workerCopies"`
	HeldCheckpoints     []HeldCheckpointReport           `json:"heldCheckpoints"`
	Workers             []MemoryStatsResponseWorkersItem `json:"workers"`
}

type MemoryStatsResponseWorkersItem struct {
	WorkerID  float64  `json:"workerId"`
	HeapUsed  float64  `json:"heapUsed"`
	HeapTotal float64  `json:"heapTotal"`
	HeapLimit *float64 `json:"heapLimit"`
	External  float64  `json:"external"`
}

type MergeTarget struct {
	Index    string            `json:"index"`
	Query    MergeTargetQuery  `json:"query"`
	FieldMap map[string]string `json:"fieldMap,omitzero"`
	Weight   *float64          `json:"weight,omitempty"`
}

type MergeTargetQuery struct {
	Term                   *string                    `json:"term,omitempty"`
	Fields                 []string                   `json:"fields,omitzero"`
	Filters                *FilterExpression          `json:"filters,omitempty"`
	Boost                  map[string]float64         `json:"boost,omitzero"`
	BM25                   *BM25Params                `json:"bm25,omitempty"`
	Scoring                *string                    `json:"scoring,omitempty"`
	MinScore               *float64                   `json:"minScore,omitempty"`
	TermMatch              *MergeTargetQueryTermMatch `json:"termMatch,omitempty"`
	Tolerance              *float64                   `json:"tolerance,omitempty"`
	PrefixLength           *float64                   `json:"prefixLength,omitempty"`
	Prefix                 *bool                      `json:"prefix,omitempty"`
	PartialWords           *bool                      `json:"partialWords,omitempty"`
	Exact                  *bool                      `json:"exact,omitempty"`
	Highlight              *HighlightConfig           `json:"highlight,omitempty"`
	Mode                   *string                    `json:"mode,omitempty"`
	Vector                 *VectorQueryConfig         `json:"vector,omitempty"`
	IncludeScoreComponents *bool                      `json:"includeScoreComponents,omitempty"`
	Document               *MergeTargetQueryDocument  `json:"document,omitempty"`
}

type MergeTargetQueryDocumentObject struct {
	Include []string `json:"include,omitzero"`
	Exclude []string `json:"exclude,omitzero"`
	Vectors *bool    `json:"vectors,omitempty"`
}

type MultiGetBody struct {
	DocIDs   []string              `json:"docIds"`
	Document *MultiGetBodyDocument `json:"document,omitempty"`
}

type MultiGetBodyDocumentObject struct {
	Include []string `json:"include,omitzero"`
	Exclude []string `json:"exclude,omitzero"`
	Vectors *bool    `json:"vectors,omitempty"`
}

type MultiGetResponse struct {
	Documents map[string]AnyDocument `json:"documents"`
}

type NodeMemoryReport struct {
	ProcessBytes      float64 `json:"processBytes"`
	ProcessLimitBytes float64 `json:"processLimitBytes"`
	HeapBytes         float64 `json:"heapBytes"`
	HeapLimitBytes    float64 `json:"heapLimitBytes"`
	Full              bool    `json:"full"`
}

type NodeReadiness string

const (
	NodeReadinessStarting NodeReadiness = "STARTING"
	NodeReadinessJoining  NodeReadiness = "JOINING"
	NodeReadinessServing  NodeReadiness = "SERVING"
	NodeReadinessLeaving  NodeReadiness = "LEAVING"
)

type NodeRole string

const (
	NodeRoleData        NodeRole = "data"
	NodeRoleCoordinator NodeRole = "coordinator"
	NodeRoleController  NodeRole = "controller"
)

type OkResponse struct {
	Ok bool `json:"ok"`
}

type OneWaySynonymRule struct {
	Word     string   `json:"word"`
	Synonyms []string `json:"synonyms"`
}

type PartitionAllocationReport struct {
	PartitionID      float64  `json:"partitionId"`
	State            string   `json:"state"`
	Primary          *string  `json:"primary"`
	PrimaryTerm      float64  `json:"primaryTerm"`
	CommitPoint      float64  `json:"commitPoint"`
	Replicas         []string `json:"replicas"`
	InSyncSet        []string `json:"inSyncSet"`
	LastHolders      []string `json:"lastHolders"`
	UnassignedReason *string  `json:"unassignedReason"`
}

type PartitionConfig struct {
	MaxDocsPerPartition *float64 `json:"maxDocsPerPartition,omitempty"`
	MaxPartitions       *float64 `json:"maxPartitions,omitempty"`
	Watermark           *float64 `json:"watermark,omitempty"`
}

type PartitionStatsResult struct {
	PartitionID           float64  `json:"partitionId"`
	DocumentCount         float64  `json:"documentCount"`
	EstimatedMemoryBytes  float64  `json:"estimatedMemoryBytes"`
	SavedBytes            *float64 `json:"savedBytes,omitempty"`
	LogBytes              *float64 `json:"logBytes,omitempty"`
	SavedBytesOfEveryCopy *float64 `json:"savedBytesOfEveryCopy,omitempty"`
	LogBytesOfEveryCopy   *float64 `json:"logBytesOfEveryCopy,omitempty"`
}

type PreflightResult struct {
	Count         float64 `json:"count"`
	CountExact    bool    `json:"countExact"`
	Elapsed       float64 `json:"elapsed"`
	AnalysisStale *bool   `json:"analysisStale,omitempty"`
}

type PresenceFilter struct {
	Exists     *bool `json:"exists,omitempty"`
	NotExists  *bool `json:"notExists,omitempty"`
	IsEmpty    *bool `json:"isEmpty,omitempty"`
	IsNotEmpty *bool `json:"isNotEmpty,omitempty"`
}

type ProcessMemoryReport struct {
	HeapUsed  float64  `json:"heapUsed"`
	HeapTotal float64  `json:"heapTotal"`
	HeapLimit *float64 `json:"heapLimit"`
	External  float64  `json:"external"`
	Rss       float64  `json:"rss"`
}

type QueryBansBody struct {
	Bans []string `json:"bans"`
}

type QueryCoverage struct {
	TotalPartitions    float64 `json:"totalPartitions"`
	QueriedPartitions  float64 `json:"queriedPartitions"`
	TimedOutPartitions float64 `json:"timedOutPartitions"`
	FailedPartitions   float64 `json:"failedPartitions"`
}

type QuerySuggestionPreviewEntry struct {
	Group string  `json:"group"`
	Query string  `json:"query"`
	Count float64 `json:"count"`
}

type QuerySuggestionsBuild struct {
	BuildID   string                       `json:"buildId"`
	Trigger   QuerySuggestionsBuildTrigger `json:"trigger"`
	Status    string                       `json:"status"`
	StartedAt float64                      `json:"startedAt"`
	EndedAt   *float64                     `json:"endedAt"`
	Published float64                      `json:"published"`
	Removed   float64                      `json:"removed"`
	Discarded float64                      `json:"discarded"`
	ErrorCode *string                      `json:"errorCode"`
}

type QuerySuggestionsBuildTrigger string

const (
	QuerySuggestionsBuildTriggerSchedule QuerySuggestionsBuildTrigger = "schedule"
	QuerySuggestionsBuildTriggerMissed   QuerySuggestionsBuildTrigger = "missed"
	QuerySuggestionsBuildTriggerCaller   QuerySuggestionsBuildTrigger = "caller"
)

type QuerySuggestionsPreview struct {
	Entries   []QuerySuggestionPreviewEntry `json:"entries"`
	Truncated bool                          `json:"truncated"`
}

type QuerySuggestionsSetting struct {
	Enabled               bool     `json:"enabled"`
	Fields                []string `json:"fields"`
	MinPeople             *float64 `json:"minPeople,omitempty"`
	MinResults            *float64 `json:"minResults,omitempty"`
	RetentionDays         *float64 `json:"retentionDays,omitempty"`
	MaxPhrasesPerDay      *float64 `json:"maxPhrasesPerDay,omitempty"`
	MaxPhrasesPerPerson   *float64 `json:"maxPhrasesPerPerson,omitempty"`
	MaxPeoplePerDay       *float64 `json:"maxPeoplePerDay,omitempty"`
	MaxGroups             *float64 `json:"maxGroups,omitempty"`
	MinLetters            *float64 `json:"minLetters,omitempty"`
	MaxLength             *float64 `json:"maxLength,omitempty"`
	MaxWords              *float64 `json:"maxWords,omitempty"`
	MaxDigits             *float64 `json:"maxDigits,omitempty"`
	MaxMergePhrases       *float64 `json:"maxMergePhrases,omitempty"`
	MergeMemoryBytes      *float64 `json:"mergeMemoryBytes,omitempty"`
	SaveIntervalMs        *float64 `json:"saveIntervalMs,omitempty"`
	ResultChecksPerSecond *float64 `json:"resultChecksPerSecond,omitempty"`
	Schedule              *string  `json:"schedule,omitempty"`
	TimeZone              *string  `json:"timeZone,omitempty"`
}

type QuerySuggestionsStatus struct {
	IndexName         string                   `json:"indexName"`
	Setting           *QuerySuggestionsSetting `json:"setting"`
	LastBuild         *QuerySuggestionsBuild   `json:"lastBuild"`
	NextBuildAt       *float64                 `json:"nextBuildAt"`
	SuggestionIndexes []string                 `json:"suggestionIndexes"`
}

type ReadinessResponse struct {
	Status  string             `json:"status"`
	Cluster *ClusterNodeReport `json:"cluster,omitempty"`
}

type RebalanceBody struct {
	TargetPartitionCount *float64 `json:"targetPartitionCount,omitempty"`
}

type RecordQueryBody struct {
	Query string `json:"query"`
}

type RecordQueryOutcome string

const (
	RecordQueryOutcomeRecorded     RecordQueryOutcome = "recorded"
	RecordQueryOutcomeRepeat       RecordQueryOutcome = "repeat"
	RecordQueryOutcomeInvalid      RecordQueryOutcome = "invalid"
	RecordQueryOutcomeBanned       RecordQueryOutcome = "banned"
	RecordQueryOutcomePersonLimit  RecordQueryOutcome = "person-limit"
	RecordQueryOutcomePhraseLimit  RecordQueryOutcome = "phrase-limit"
	RecordQueryOutcomePeopleLimit  RecordQueryOutcome = "people-limit"
	RecordQueryOutcomeGroupLimit   RecordQueryOutcome = "group-limit"
	RecordQueryOutcomeNoKey        RecordQueryOutcome = "no-key"
	RecordQueryOutcomeUnidentified RecordQueryOutcome = "unidentified"
)

type RecordQueryResult struct {
	Recorded bool               `json:"recorded"`
	Outcome  RecordQueryOutcome `json:"outcome"`
}

type RemoveQueryBody struct {
	Query string `json:"query"`
}

type RemoveQueryResponse struct {
	SuggestionIndexes float64 `json:"suggestionIndexes"`
}

type ReplicationFactorBody struct {
	ReplicationFactor float64 `json:"replicationFactor"`
}

type ReplicationFactorResponse struct {
	IndexName         string  `json:"indexName"`
	ReplicationFactor float64 `json:"replicationFactor"`
}

type RerankConfig struct {
	Adapter string   `json:"adapter"`
	Fields  []string `json:"fields"`
	Query   *string  `json:"query,omitempty"`
	Window  *float64 `json:"window,omitempty"`
}

type RestoreBackupBody struct {
	IndexName         string                 `json:"indexName"`
	ReplicationFactor *float64               `json:"replicationFactor,omitempty"`
	Constraints       *AllocationConstraints `json:"constraints,omitempty"`
}

type SchemaDefinition map[string]SchemaDefinitionValue

type ScoreComponents struct {
	TermFrequencies map[string]float64 `json:"termFrequencies"`
	FieldLengths    map[string]float64 `json:"fieldLengths"`
	Idf             map[string]float64 `json:"idf"`
}

type SortField struct {
	Field     string  `json:"field"`
	Direction string  `json:"direction"`
	Mode      *string `json:"mode,omitempty"`
}

type StringFilter struct {
	Eq         *StringFilterEq        `json:"eq,omitempty"`
	Ne         *StringFilterNe        `json:"ne,omitempty"`
	Gt         *string                `json:"gt,omitempty"`
	Lt         *string                `json:"lt,omitempty"`
	Gte        *string                `json:"gte,omitempty"`
	Lte        *string                `json:"lte,omitempty"`
	Between    *[2]string             `json:"between,omitempty"`
	In         []string               `json:"in,omitzero"`
	Nin        []string               `json:"nin,omitzero"`
	StartsWith *string                `json:"startsWith,omitempty"`
	EndsWith   *string                `json:"endsWith,omitempty"`
	Contains   *string                `json:"contains,omitempty"`
	Wildcard   *string                `json:"wildcard,omitempty"`
	Regex      *string                `json:"regex,omitempty"`
	CaseFold   *bool                  `json:"caseFold,omitempty"`
	Tolerance  *StringFilterTolerance `json:"tolerance,omitempty"`
}

type SuggestParams struct {
	Prefix string   `json:"prefix"`
	Limit  *float64 `json:"limit,omitempty"`
}

type SuggestResult struct {
	Terms         []SuggestResultTermsItem `json:"terms"`
	Elapsed       float64                  `json:"elapsed"`
	AnalysisStale *bool                    `json:"analysisStale,omitempty"`
}

type SuggestResultTermsItem struct {
	Term              string  `json:"term"`
	DocumentFrequency float64 `json:"documentFrequency"`
}

type SyncSetting struct {
	Enabled         bool     `json:"enabled"`
	HistoryMaxAgeMs *float64 `json:"historyMaxAgeMs,omitempty"`
	HistoryMaxBytes *float64 `json:"historyMaxBytes,omitempty"`
}

type SyncStatus struct {
	Active          bool     `json:"active"`
	Epoch           *string  `json:"epoch"`
	Enabled         bool     `json:"enabled"`
	HistoryMaxAgeMs *float64 `json:"historyMaxAgeMs,omitempty"`
	HistoryMaxBytes *float64 `json:"historyMaxBytes,omitempty"`
}

type SynonymSetBody struct {
	Synonyms []SynonymRule `json:"synonyms"`
}

type TaskListPage struct {
	Tasks []TaskRecord `json:"tasks"`
	Total float64      `json:"total"`
	From  float64      `json:"from"`
	Limit float64      `json:"limit"`
	Next  *float64     `json:"next"`
}

type TaskProgress struct {
	Indexed        float64 `json:"indexed"`
	Failed         float64 `json:"failed"`
	BytesProcessed float64 `json:"bytesProcessed"`
	BytesTotal     float64 `json:"bytesTotal"`
}

type TaskRecord struct {
	ID                string                 `json:"id"`
	Type              TaskType               `json:"type"`
	IndexName         string                 `json:"indexName"`
	BackupName        *string                `json:"backupName,omitempty"`
	Status            TaskStatus             `json:"status"`
	Owner             string                 `json:"owner"`
	CreatedAt         float64                `json:"createdAt"`
	StartedAt         *float64               `json:"startedAt,omitempty"`
	CompletedAt       *float64               `json:"completedAt,omitempty"`
	CancelRequestedAt *float64               `json:"cancelRequestedAt,omitempty"`
	Progress          *TaskProgress          `json:"progress,omitempty"`
	Steps             *TaskStepProgress      `json:"steps,omitempty"`
	Result            *ImportResult          `json:"result,omitempty"`
	Build             *QuerySuggestionsBuild `json:"build,omitempty"`
	Error             *ErrorDetail           `json:"error,omitempty"`
}

type TaskStatus string

const (
	TaskStatusRunning   TaskStatus = "running"
	TaskStatusSucceeded TaskStatus = "succeeded"
	TaskStatusFailed    TaskStatus = "failed"
	TaskStatusCancelled TaskStatus = "cancelled"
)

type TaskStepProgress struct {
	Done  float64 `json:"done"`
	Total float64 `json:"total"`
}

type TaskType string

const (
	TaskTypeOptimizeVectors       TaskType = "optimizeVectors"
	TaskTypeRebalance             TaskType = "rebalance"
	TaskTypeRestore               TaskType = "restore"
	TaskTypeImport                TaskType = "import"
	TaskTypeImportExport          TaskType = "importExport"
	TaskTypeRebuildAnalysis       TaskType = "rebuildAnalysis"
	TaskTypeChangeAnalysis        TaskType = "changeAnalysis"
	TaskTypeBackup                TaskType = "backup"
	TaskTypeBackupRestore         TaskType = "backupRestore"
	TaskTypeBackupDelete          TaskType = "backupDelete"
	TaskTypeQuerySuggestionsBuild TaskType = "querySuggestionsBuild"
)

type TwoWaySynonymRule struct {
	Words []string `json:"words"`
}

type VectorFieldBody struct {
	Field *string `json:"field,omitempty"`
}

type VectorIndexConfig struct {
	Threshold       *float64                     `json:"threshold,omitempty"`
	FilterThreshold *float64                     `json:"filterThreshold,omitempty"`
	HNSWConfig      *VectorIndexConfigHNSWConfig `json:"hnswConfig,omitempty"`
	Quantization    *string                      `json:"quantization,omitempty"`
	Storage         *string                      `json:"storage,omitempty"`
}

type VectorIndexConfigHNSWConfig struct {
	M              *float64 `json:"m,omitempty"`
	EfConstruction *float64 `json:"efConstruction,omitempty"`
	Metric         *string  `json:"metric,omitempty"`
}

type VectorMaintenanceResponse struct {
	Fields []VectorMaintenanceResult `json:"fields"`
}

type VectorMaintenanceResult struct {
	FieldName           string  `json:"fieldName"`
	TombstoneRatio      float64 `json:"tombstoneRatio"`
	GraphCount          float64 `json:"graphCount"`
	BufferSize          float64 `json:"bufferSize"`
	Building            bool    `json:"building"`
	WaitingForMemory    bool    `json:"waitingForMemory"`
	LoadingFromFiles    bool    `json:"loadingFromFiles"`
	EstimatedCompactMs  float64 `json:"estimatedCompactMs"`
	EstimatedOptimizeMs float64 `json:"estimatedOptimizeMs"`
}

type VectorQueryConfig struct {
	Field      string    `json:"field"`
	Value      []float64 `json:"value,omitzero"`
	Text       *string   `json:"text,omitempty"`
	Similarity *float64  `json:"similarity,omitempty"`
	Metric     *string   `json:"metric,omitempty"`
	EfSearch   *float64  `json:"efSearch,omitempty"`
	Oversample *float64  `json:"oversample,omitempty"`
}

type VersionResponse struct {
	Name         string  `json:"name"`
	Version      *string `json:"version"`
	GitSha       *string `json:"gitSha"`
	Dirty        bool    `json:"dirty"`
	VectorSearch string  `json:"vectorSearch"`
}

type WorkerCopyReport struct {
	IndexName   string  `json:"indexName"`
	ScaledOut   bool    `json:"scaledOut"`
	ReloadCount float64 `json:"reloadCount"`
}

type WriteOptions struct {
	Wait *bool `json:"wait,omitempty"`
}

type ArrayFilterContainsAllItem struct {
	Bool   *bool
	String *string
	Number *float64
}

func (u ArrayFilterContainsAllItem) MarshalJSON() ([]byte, error) {
	return marshalUnion("ArrayFilterContainsAllItem", u.Bool, u.String, u.Number)
}

func (u *ArrayFilterContainsAllItem) UnmarshalJSON(data []byte) error {
	*u = ArrayFilterContainsAllItem{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "null":
		return nil
	}
	return unionMismatch("ArrayFilterContainsAllItem", data)
}

type ArrayFilterMatchesAnyItem struct {
	Bool   *bool
	String *string
	Number *float64
}

func (u ArrayFilterMatchesAnyItem) MarshalJSON() ([]byte, error) {
	return marshalUnion("ArrayFilterMatchesAnyItem", u.Bool, u.String, u.Number)
}

func (u *ArrayFilterMatchesAnyItem) UnmarshalJSON(data []byte) error {
	*u = ArrayFilterMatchesAnyItem{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "null":
		return nil
	}
	return unionMismatch("ArrayFilterMatchesAnyItem", data)
}

type BackupListing struct {
	BackupSummary *BackupSummary
	DamagedBackup *DamagedBackup
}

func (u BackupListing) MarshalJSON() ([]byte, error) {
	return marshalUnion("BackupListing", u.BackupSummary, u.DamagedBackup)
}

func (u *BackupListing) UnmarshalJSON(data []byte) error {
	*u = BackupListing{}
	switch jsonKindOf(data) {
	case "object":
		switch chooseVariant(data, backupListingShapes) {
		case 0:
			return json.Unmarshal(data, &u.BackupSummary)
		case 1:
			return json.Unmarshal(data, &u.DamagedBackup)
		}
	case "null":
		return nil
	}
	return unionMismatch("BackupListing", data)
}

var backupListingShapes = []variantShape{
	{required: []string{"name", "indexName", "startedAt", "completedAt", "partitionCount", "replicationFactor", "files", "bytes"}, known: []string{"name", "indexName", "startedAt", "completedAt", "partitionCount", "replicationFactor", "files", "bytes"}},
	{required: []string{"name", "error"}, known: []string{"name", "error"}},
}

type ChangeAnalysisBodyStopWords struct {
	String *string
	List   []string
}

func (u ChangeAnalysisBodyStopWords) MarshalJSON() ([]byte, error) {
	return marshalUnion("ChangeAnalysisBodyStopWords", u.String, u.List)
}

func (u *ChangeAnalysisBodyStopWords) UnmarshalJSON(data []byte) error {
	*u = ChangeAnalysisBodyStopWords{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "array":
		return json.Unmarshal(data, &u.List)
	case "null":
		return nil
	}
	return unionMismatch("ChangeAnalysisBodyStopWords", data)
}

type ComparisonFilterEq struct {
	Bool   *bool
	String *string
	Number *float64
}

func (u ComparisonFilterEq) MarshalJSON() ([]byte, error) {
	return marshalUnion("ComparisonFilterEq", u.Bool, u.String, u.Number)
}

func (u *ComparisonFilterEq) UnmarshalJSON(data []byte) error {
	*u = ComparisonFilterEq{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "null":
		return nil
	}
	return unionMismatch("ComparisonFilterEq", data)
}

type ComparisonFilterNe struct {
	Bool   *bool
	String *string
	Number *float64
}

func (u ComparisonFilterNe) MarshalJSON() ([]byte, error) {
	return marshalUnion("ComparisonFilterNe", u.Bool, u.String, u.Number)
}

func (u *ComparisonFilterNe) UnmarshalJSON(data []byte) error {
	*u = ComparisonFilterNe{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "null":
		return nil
	}
	return unionMismatch("ComparisonFilterNe", data)
}

type CreateIndexEmbeddingFieldsValue struct {
	String *string
	List   []string
}

func (u CreateIndexEmbeddingFieldsValue) MarshalJSON() ([]byte, error) {
	return marshalUnion("CreateIndexEmbeddingFieldsValue", u.String, u.List)
}

func (u *CreateIndexEmbeddingFieldsValue) UnmarshalJSON(data []byte) error {
	*u = CreateIndexEmbeddingFieldsValue{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "array":
		return json.Unmarshal(data, &u.List)
	case "null":
		return nil
	}
	return unionMismatch("CreateIndexEmbeddingFieldsValue", data)
}

type FieldFilter struct {
	ComparisonFilter *ComparisonFilter
	StringFilter     *StringFilter
	ArrayFilter      *ArrayFilter
	PresenceFilter   *PresenceFilter
	GeoRadiusFilter  *GeoRadiusFilter
	GeoPolygonFilter *GeoPolygonFilter
}

func (u FieldFilter) MarshalJSON() ([]byte, error) {
	return marshalUnion("FieldFilter", u.ComparisonFilter, u.StringFilter, u.ArrayFilter, u.PresenceFilter, u.GeoRadiusFilter, u.GeoPolygonFilter)
}

func (u *FieldFilter) UnmarshalJSON(data []byte) error {
	*u = FieldFilter{}
	switch jsonKindOf(data) {
	case "object":
		switch chooseVariant(data, fieldFilterShapes) {
		case 0:
			return json.Unmarshal(data, &u.ComparisonFilter)
		case 1:
			return json.Unmarshal(data, &u.StringFilter)
		case 2:
			return json.Unmarshal(data, &u.ArrayFilter)
		case 3:
			return json.Unmarshal(data, &u.PresenceFilter)
		case 4:
			return json.Unmarshal(data, &u.GeoRadiusFilter)
		case 5:
			return json.Unmarshal(data, &u.GeoPolygonFilter)
		}
	case "null":
		return nil
	}
	return unionMismatch("FieldFilter", data)
}

var fieldFilterShapes = []variantShape{
	{required: []string{}, known: []string{"eq", "ne", "gt", "lt", "gte", "lte", "between"}},
	{required: []string{}, known: []string{"eq", "ne", "gt", "lt", "gte", "lte", "between", "in", "nin", "startsWith", "endsWith", "contains", "wildcard", "regex", "caseFold", "tolerance"}},
	{required: []string{}, known: []string{"containsAll", "matchesAny", "size"}},
	{required: []string{}, known: []string{"exists", "notExists", "isEmpty", "isNotEmpty"}},
	{required: []string{"radius"}, known: []string{"radius"}},
	{required: []string{"polygon"}, known: []string{"polygon"}},
}

type HTTPIndexBodyStopWords struct {
	String *string
	List   []string
}

func (u HTTPIndexBodyStopWords) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPIndexBodyStopWords", u.String, u.List)
}

func (u *HTTPIndexBodyStopWords) UnmarshalJSON(data []byte) error {
	*u = HTTPIndexBodyStopWords{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "array":
		return json.Unmarshal(data, &u.List)
	case "null":
		return nil
	}
	return unionMismatch("HTTPIndexBodyStopWords", data)
}

type HTTPIndexedHitScore struct {
	String *string
	Number *float64
}

func (u HTTPIndexedHitScore) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPIndexedHitScore", u.String, u.Number)
}

func (u *HTTPIndexedHitScore) UnmarshalJSON(data []byte) error {
	*u = HTTPIndexedHitScore{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "null":
		return nil
	}
	return unionMismatch("HTTPIndexedHitScore", data)
}

type HTTPMergeOptionsSort struct {
	Map  map[string]string
	List []SortField
}

func (u HTTPMergeOptionsSort) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPMergeOptionsSort", u.Map, u.List)
}

func (u *HTTPMergeOptionsSort) UnmarshalJSON(data []byte) error {
	*u = HTTPMergeOptionsSort{}
	switch jsonKindOf(data) {
	case "array":
		return json.Unmarshal(data, &u.List)
	case "object":
		return json.Unmarshal(data, &u.Map)
	case "null":
		return nil
	}
	return unionMismatch("HTTPMergeOptionsSort", data)
}

type HTTPMultiQuery struct {
	HTTPMultiQueryVariant1 *HTTPMultiQueryVariant1
	HTTPMultiQueryVariant2 *HTTPMultiQueryVariant2
}

func (u HTTPMultiQuery) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPMultiQuery", u.HTTPMultiQueryVariant1, u.HTTPMultiQueryVariant2)
}

func (u *HTTPMultiQuery) UnmarshalJSON(data []byte) error {
	*u = HTTPMultiQuery{}
	switch jsonKindOf(data) {
	case "object":
		switch chooseVariant(data, hTTPMultiQueryShapes) {
		case 0:
			return json.Unmarshal(data, &u.HTTPMultiQueryVariant1)
		case 1:
			return json.Unmarshal(data, &u.HTTPMultiQueryVariant2)
		}
	case "null":
		return nil
	}
	return unionMismatch("HTTPMultiQuery", data)
}

var hTTPMultiQueryShapes = []variantShape{
	{required: []string{"searches"}, known: []string{"mode", "searches"}},
	{required: []string{"mode", "searches"}, known: []string{"mode", "searches", "merge"}},
}

type HTTPMultiResultObjectResultsItem struct {
	HTTPMultiResultObjectResultsItemVariant1 *HTTPMultiResultObjectResultsItemVariant1
	HTTPMultiResultObjectResultsItemVariant2 *HTTPMultiResultObjectResultsItemVariant2
}

func (u HTTPMultiResultObjectResultsItem) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPMultiResultObjectResultsItem", u.HTTPMultiResultObjectResultsItemVariant1, u.HTTPMultiResultObjectResultsItemVariant2)
}

func (u *HTTPMultiResultObjectResultsItem) UnmarshalJSON(data []byte) error {
	*u = HTTPMultiResultObjectResultsItem{}
	switch jsonKindOf(data) {
	case "object":
		switch chooseVariant(data, hTTPMultiResultObjectResultsItemShapes) {
		case 0:
			return json.Unmarshal(data, &u.HTTPMultiResultObjectResultsItemVariant1)
		case 1:
			return json.Unmarshal(data, &u.HTTPMultiResultObjectResultsItemVariant2)
		}
	case "null":
		return nil
	}
	return unionMismatch("HTTPMultiResultObjectResultsItem", data)
}

var hTTPMultiResultObjectResultsItemShapes = []variantShape{
	{required: []string{"index", "result"}, known: []string{"index", "result"}},
	{required: []string{"index", "error"}, known: []string{"index", "error"}},
}

type HTTPMultiResult struct {
	HTTPMergedResult      *HTTPMergedResult
	HTTPMultiResultObject *HTTPMultiResultObject
}

func (u HTTPMultiResult) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPMultiResult", u.HTTPMergedResult, u.HTTPMultiResultObject)
}

func (u *HTTPMultiResult) UnmarshalJSON(data []byte) error {
	*u = HTTPMultiResult{}
	switch jsonKindOf(data) {
	case "object":
		switch chooseVariant(data, hTTPMultiResultShapes) {
		case 0:
			return json.Unmarshal(data, &u.HTTPMergedResult)
		case 1:
			return json.Unmarshal(data, &u.HTTPMultiResultObject)
		}
	case "null":
		return nil
	}
	return unionMismatch("HTTPMultiResult", data)
}

var hTTPMultiResultShapes = []variantShape{
	{required: []string{"count", "countExact", "elapsed", "coverage", "hits"}, known: []string{"facets", "count", "countExact", "elapsed", "cursor", "analysisStale", "coverage", "hits", "groups"}},
	{required: []string{"results"}, known: []string{"results"}},
}

type HTTPQueryParamsTermMatch struct {
	String *string
	Number *float64
}

func (u HTTPQueryParamsTermMatch) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPQueryParamsTermMatch", u.String, u.Number)
}

func (u *HTTPQueryParamsTermMatch) UnmarshalJSON(data []byte) error {
	*u = HTTPQueryParamsTermMatch{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "null":
		return nil
	}
	return unionMismatch("HTTPQueryParamsTermMatch", data)
}

type HTTPQueryParamsSort struct {
	Map  map[string]string
	List []SortField
}

func (u HTTPQueryParamsSort) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPQueryParamsSort", u.Map, u.List)
}

func (u *HTTPQueryParamsSort) UnmarshalJSON(data []byte) error {
	*u = HTTPQueryParamsSort{}
	switch jsonKindOf(data) {
	case "array":
		return json.Unmarshal(data, &u.List)
	case "object":
		return json.Unmarshal(data, &u.Map)
	case "null":
		return nil
	}
	return unionMismatch("HTTPQueryParamsSort", data)
}

type HTTPQueryParamsDocument struct {
	Bool                          *bool
	HTTPQueryParamsDocumentObject *HTTPQueryParamsDocumentObject
}

func (u HTTPQueryParamsDocument) MarshalJSON() ([]byte, error) {
	return marshalUnion("HTTPQueryParamsDocument", u.Bool, u.HTTPQueryParamsDocumentObject)
}

func (u *HTTPQueryParamsDocument) UnmarshalJSON(data []byte) error {
	*u = HTTPQueryParamsDocument{}
	switch jsonKindOf(data) {
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "object":
		return json.Unmarshal(data, &u.HTTPQueryParamsDocumentObject)
	case "null":
		return nil
	}
	return unionMismatch("HTTPQueryParamsDocument", data)
}

type ListParamsSort struct {
	Map  map[string]string
	List []SortField
}

func (u ListParamsSort) MarshalJSON() ([]byte, error) {
	return marshalUnion("ListParamsSort", u.Map, u.List)
}

func (u *ListParamsSort) UnmarshalJSON(data []byte) error {
	*u = ListParamsSort{}
	switch jsonKindOf(data) {
	case "array":
		return json.Unmarshal(data, &u.List)
	case "object":
		return json.Unmarshal(data, &u.Map)
	case "null":
		return nil
	}
	return unionMismatch("ListParamsSort", data)
}

type ListParamsDocument struct {
	Bool                     *bool
	ListParamsDocumentObject *ListParamsDocumentObject
}

func (u ListParamsDocument) MarshalJSON() ([]byte, error) {
	return marshalUnion("ListParamsDocument", u.Bool, u.ListParamsDocumentObject)
}

func (u *ListParamsDocument) UnmarshalJSON(data []byte) error {
	*u = ListParamsDocument{}
	switch jsonKindOf(data) {
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "object":
		return json.Unmarshal(data, &u.ListParamsDocumentObject)
	case "null":
		return nil
	}
	return unionMismatch("ListParamsDocument", data)
}

type MergeTargetQueryTermMatch struct {
	String *string
	Number *float64
}

func (u MergeTargetQueryTermMatch) MarshalJSON() ([]byte, error) {
	return marshalUnion("MergeTargetQueryTermMatch", u.String, u.Number)
}

func (u *MergeTargetQueryTermMatch) UnmarshalJSON(data []byte) error {
	*u = MergeTargetQueryTermMatch{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "null":
		return nil
	}
	return unionMismatch("MergeTargetQueryTermMatch", data)
}

type MergeTargetQueryDocument struct {
	Bool                           *bool
	MergeTargetQueryDocumentObject *MergeTargetQueryDocumentObject
}

func (u MergeTargetQueryDocument) MarshalJSON() ([]byte, error) {
	return marshalUnion("MergeTargetQueryDocument", u.Bool, u.MergeTargetQueryDocumentObject)
}

func (u *MergeTargetQueryDocument) UnmarshalJSON(data []byte) error {
	*u = MergeTargetQueryDocument{}
	switch jsonKindOf(data) {
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "object":
		return json.Unmarshal(data, &u.MergeTargetQueryDocumentObject)
	case "null":
		return nil
	}
	return unionMismatch("MergeTargetQueryDocument", data)
}

type MultiGetBodyDocument struct {
	Bool                       *bool
	MultiGetBodyDocumentObject *MultiGetBodyDocumentObject
}

func (u MultiGetBodyDocument) MarshalJSON() ([]byte, error) {
	return marshalUnion("MultiGetBodyDocument", u.Bool, u.MultiGetBodyDocumentObject)
}

func (u *MultiGetBodyDocument) UnmarshalJSON(data []byte) error {
	*u = MultiGetBodyDocument{}
	switch jsonKindOf(data) {
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "object":
		return json.Unmarshal(data, &u.MultiGetBodyDocumentObject)
	case "null":
		return nil
	}
	return unionMismatch("MultiGetBodyDocument", data)
}

type SchemaDefinitionValue struct {
	FieldType        *FieldType
	SchemaDefinition SchemaDefinition
}

func (u SchemaDefinitionValue) MarshalJSON() ([]byte, error) {
	return marshalUnion("SchemaDefinitionValue", u.FieldType, u.SchemaDefinition)
}

func (u *SchemaDefinitionValue) UnmarshalJSON(data []byte) error {
	*u = SchemaDefinitionValue{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.FieldType)
	case "object":
		return json.Unmarshal(data, &u.SchemaDefinition)
	case "null":
		return nil
	}
	return unionMismatch("SchemaDefinitionValue", data)
}

type StringFilterEq struct {
	Bool   *bool
	String *string
	Number *float64
}

func (u StringFilterEq) MarshalJSON() ([]byte, error) {
	return marshalUnion("StringFilterEq", u.Bool, u.String, u.Number)
}

func (u *StringFilterEq) UnmarshalJSON(data []byte) error {
	*u = StringFilterEq{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "null":
		return nil
	}
	return unionMismatch("StringFilterEq", data)
}

type StringFilterNe struct {
	Bool   *bool
	String *string
	Number *float64
}

func (u StringFilterNe) MarshalJSON() ([]byte, error) {
	return marshalUnion("StringFilterNe", u.Bool, u.String, u.Number)
}

func (u *StringFilterNe) UnmarshalJSON(data []byte) error {
	*u = StringFilterNe{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "bool":
		return json.Unmarshal(data, &u.Bool)
	case "null":
		return nil
	}
	return unionMismatch("StringFilterNe", data)
}

type StringFilterTolerance struct {
	String *string
	Number *float64
}

func (u StringFilterTolerance) MarshalJSON() ([]byte, error) {
	return marshalUnion("StringFilterTolerance", u.String, u.Number)
}

func (u *StringFilterTolerance) UnmarshalJSON(data []byte) error {
	*u = StringFilterTolerance{}
	switch jsonKindOf(data) {
	case "string":
		return json.Unmarshal(data, &u.String)
	case "number":
		return json.Unmarshal(data, &u.Number)
	case "null":
		return nil
	}
	return unionMismatch("StringFilterTolerance", data)
}

type SynonymRule struct {
	TwoWaySynonymRule *TwoWaySynonymRule
	OneWaySynonymRule *OneWaySynonymRule
}

func (u SynonymRule) MarshalJSON() ([]byte, error) {
	return marshalUnion("SynonymRule", u.TwoWaySynonymRule, u.OneWaySynonymRule)
}

func (u *SynonymRule) UnmarshalJSON(data []byte) error {
	*u = SynonymRule{}
	switch jsonKindOf(data) {
	case "object":
		switch chooseVariant(data, synonymRuleShapes) {
		case 0:
			return json.Unmarshal(data, &u.TwoWaySynonymRule)
		case 1:
			return json.Unmarshal(data, &u.OneWaySynonymRule)
		}
	case "null":
		return nil
	}
	return unionMismatch("SynonymRule", data)
}

var synonymRuleShapes = []variantShape{
	{required: []string{"words"}, known: []string{"words"}},
	{required: []string{"word", "synonyms"}, known: []string{"word", "synonyms"}},
}
