package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type QueryCoverage = model.QueryCoverage

type ScoreComponents = model.ScoreComponents

type HighlightPosition = model.HighlightPosition

type HighlightMatch = model.HighlightMatch

type Hit = model.Hit

type FacetCount = model.FacetCount

type FacetResult = model.FacetResult

type GroupResult = model.GroupResult

type QueryResult = model.QueryResult

type PreflightResult = model.PreflightResult

type BatchFailure = model.BatchFailure

type BatchResult = model.BatchResult

type ImportRefusal = model.ImportRefusal

type DocumentImportResult = model.DocumentImportResult

type IndexStats = model.IndexStats

type IndexState = model.IndexState

const (
	IndexOpen         = model.IndexOpen
	IndexClosed       = model.IndexClosed
	IndexReopenFailed = model.IndexReopenFailed
)

type IndexInfo = model.IndexInfo

type PartitionStatsResult = model.PartitionStatsResult

type SuggestedTerm = model.SuggestedTerm

type SuggestResult = model.SuggestResult

type VectorMaintenanceResult = model.VectorMaintenanceResult

type ListedDocument = model.ListedDocument

type ListResult = model.ListResult

type ProcessMemoryReport = model.ProcessMemoryReport

type WorkerCopyReport = model.WorkerCopyReport

type HeldCheckpointReport = model.HeldCheckpointReport

type WorkerMemoryReport = model.WorkerMemoryReport

type MemoryStats = model.MemoryStats

type WriteOptions = model.WriteOptions

type InsertOptions = model.InsertOptions

type DocumentUpdate = model.DocumentUpdate

type SnapshotOptions = model.SnapshotOptions

type SyncSetting = model.SyncSetting

type SyncStatus = model.SyncStatus
