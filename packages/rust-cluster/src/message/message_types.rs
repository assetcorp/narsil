pub const CLUSTER_PING: &str = "cluster.ping";
pub const CLUSTER_PONG: &str = "cluster.pong";
pub const REPLICATION_FORWARD: &str = "replication.forward";
pub const REPLICATION_FORWARD_BATCH: &str = "replication.forward_batch";
pub const QUERY_FETCH: &str = "query.fetch";
pub const QUERY_FETCH_RESULT: &str = "query.fetch_result";
pub const REPLICATION_ENTRY: &str = "replication.entry";
pub const REPLICATION_ENTRY_BATCH: &str = "replication.entry_batch";
pub const REPLICATION_TERM_START: &str = "replication.term_start";
pub const REPLICATION_TERM_START_ACK: &str = "replication.term_start_ack";
pub const REPLICATION_ACK: &str = "replication.ack";
pub const REPLICATION_SYNC_REQUEST: &str = "replication.sync_request";
pub const REPLICATION_SYNC_ENTRIES: &str = "replication.sync_entries";
pub const REPLICATION_SNAPSHOT_START: &str = "replication.snapshot_start";
pub const REPLICATION_SNAPSHOT_CHUNK: &str = "replication.snapshot_chunk";
pub const REPLICATION_SNAPSHOT_END: &str = "replication.snapshot_end";
pub const REPLICATION_INSYNC_ADD: &str = "replication.insync_add";
pub const REPLICATION_INSYNC_REMOVE: &str = "replication.insync_remove";
pub const REPLICATION_INSYNC_CONFIRM: &str = "replication.insync_confirm";
pub const REPLICATION_PRIMARY_RESIGN: &str = "replication.primary_resign";
pub const QUERY_SEARCH: &str = "query.search";
pub const QUERY_MULTI: &str = "query.multi";
pub const QUERY_MULTI_RESULT: &str = "query.multi_result";
pub const QUERY_SEARCH_RESULT: &str = "query.search_result";
pub const QUERY_STATS: &str = "query.stats";
pub const QUERY_STATS_RESULT: &str = "query.stats_result";
pub const QUERY_COUNT: &str = "query.count";
pub const QUERY_COUNT_RESULT: &str = "query.count_result";
pub const QUERY_LIST: &str = "query.list";
pub const QUERY_LIST_RESULT: &str = "query.list_result";
pub const QUERY_SUGGEST: &str = "query.suggest";
pub const QUERY_SUGGEST_RESULT: &str = "query.suggest_result";
pub const QUERY_PREFLIGHT: &str = "query.preflight";
pub const QUERY_PREFLIGHT_RESULT: &str = "query.preflight_result";
pub const CLUSTER_BOOTSTRAP_COMPLETE: &str = "cluster.bootstrap_complete";
pub const CLUSTER_PARTITION_STORES: &str = "cluster.partition_stores";
pub const CLUSTER_REPLICATION_FACTOR: &str = "cluster.replication_factor";
pub const CLUSTER_REBUILD_ANALYSIS: &str = "cluster.rebuild_analysis";
pub const CLUSTER_REBALANCE: &str = "cluster.rebalance";
pub const CLUSTER_RESHARD_START: &str = "cluster.reshard_start";
pub const CLUSTER_RESHARD_FORWARD: &str = "cluster.reshard_forward";
pub const CLUSTER_RESHARD_CUTOVER: &str = "cluster.reshard_cutover";
pub const CLUSTER_RESHARD_PURGE: &str = "cluster.reshard_purge";
pub const CLUSTER_LEAD_HANDOFF: &str = "cluster.lead_handoff";
pub const CLUSTER_BACKUP: &str = "cluster.backup";
pub const CLUSTER_BACKUP_RESTORE: &str = "cluster.backup_restore";
pub const CLUSTER_BACKUP_DELETE: &str = "cluster.backup_delete";
pub const CLUSTER_BACKUP_PARTITION: &str = "cluster.backup_partition";
pub const CLUSTER_RESTORE_PARTITION: &str = "cluster.restore_partition";
pub const CLUSTER_INDEX_SETTINGS: &str = "cluster.index_settings";
pub const SYNC_READ: &str = "sync.read";
pub const SUGGESTIONS_COUNTS: &str = "suggestions.counts";
pub const SUGGESTIONS_BUILD: &str = "suggestions.build";

const SPECIFIED: [&str; 53] = [
    CLUSTER_PING,
    CLUSTER_PONG,
    REPLICATION_FORWARD,
    REPLICATION_FORWARD_BATCH,
    QUERY_FETCH,
    QUERY_FETCH_RESULT,
    REPLICATION_ENTRY,
    REPLICATION_ENTRY_BATCH,
    REPLICATION_TERM_START,
    REPLICATION_TERM_START_ACK,
    REPLICATION_ACK,
    REPLICATION_SYNC_REQUEST,
    REPLICATION_SYNC_ENTRIES,
    REPLICATION_SNAPSHOT_START,
    REPLICATION_SNAPSHOT_CHUNK,
    REPLICATION_SNAPSHOT_END,
    REPLICATION_INSYNC_ADD,
    REPLICATION_INSYNC_REMOVE,
    REPLICATION_INSYNC_CONFIRM,
    REPLICATION_PRIMARY_RESIGN,
    QUERY_SEARCH,
    QUERY_MULTI,
    QUERY_MULTI_RESULT,
    QUERY_SEARCH_RESULT,
    QUERY_STATS,
    QUERY_STATS_RESULT,
    QUERY_COUNT,
    QUERY_COUNT_RESULT,
    QUERY_LIST,
    QUERY_LIST_RESULT,
    QUERY_SUGGEST,
    QUERY_SUGGEST_RESULT,
    QUERY_PREFLIGHT,
    QUERY_PREFLIGHT_RESULT,
    CLUSTER_BOOTSTRAP_COMPLETE,
    CLUSTER_PARTITION_STORES,
    CLUSTER_REPLICATION_FACTOR,
    CLUSTER_REBUILD_ANALYSIS,
    CLUSTER_REBALANCE,
    CLUSTER_RESHARD_START,
    CLUSTER_RESHARD_FORWARD,
    CLUSTER_RESHARD_CUTOVER,
    CLUSTER_RESHARD_PURGE,
    CLUSTER_LEAD_HANDOFF,
    CLUSTER_BACKUP,
    CLUSTER_BACKUP_RESTORE,
    CLUSTER_BACKUP_DELETE,
    CLUSTER_BACKUP_PARTITION,
    CLUSTER_RESTORE_PARTITION,
    CLUSTER_INDEX_SETTINGS,
    SYNC_READ,
    SUGGESTIONS_COUNTS,
    SUGGESTIONS_BUILD,
];

pub(crate) fn is_specified(message_type: &str) -> bool {
    SPECIFIED.contains(&message_type)
}
