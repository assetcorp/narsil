use std::fmt;
use std::sync::Arc;

use narsil::PersistenceAdapter;

#[derive(Clone)]
pub struct ClusterBackupConfig {
    pub store: Arc<dyn PersistenceAdapter>,
    pub key_prefix: String,
}

impl fmt::Debug for ClusterBackupConfig {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("ClusterBackupConfig")
            .field("key_prefix", &self.key_prefix)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct BackupSummary {
    pub name: String,
    pub index_name: String,
    pub started_at: f64,
    pub completed_at: f64,
    pub partition_count: u64,
    pub replication_factor: f64,
    pub files: u64,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DamagedBackup {
    pub name: String,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum BackupListing {
    Summary(BackupSummary),
    Damaged(DamagedBackup),
}

impl BackupListing {
    pub fn name(&self) -> &str {
        match self {
            BackupListing::Summary(summary) => &summary.name,
            BackupListing::Damaged(damaged) => &damaged.name,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BackupProgress {
    pub done: u64,
    pub total: u64,
}

pub type BackupProgressHandler = Arc<dyn Fn(BackupProgress) + Send + Sync>;

#[derive(Debug, Clone, PartialEq)]
pub struct RestoreConstraints {
    pub zone_awareness: bool,
    pub zone_attribute: String,
    pub max_shards_per_node: Option<u64>,
}

#[derive(Clone, Default)]
pub struct RestoreBackupOptions {
    pub index_name: String,
    pub replication_factor: Option<u64>,
    pub constraints: Option<RestoreConstraints>,
    pub on_progress: Option<BackupProgressHandler>,
}

#[derive(Clone, Default)]
pub struct CreateBackupOptions {
    pub query_history: bool,
    pub on_progress: Option<BackupProgressHandler>,
}
