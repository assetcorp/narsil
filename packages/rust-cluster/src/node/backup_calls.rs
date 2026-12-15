use super::handle::ClusterNode;
use crate::backups::{
    BackupListing, BackupProgressHandler, BackupSummary, CreateBackupOptions, RestoreBackupOptions,
    list_backups, request_backup, request_backup_deletion, request_restore, require_backup_store,
};
use crate::error::ClusterResult;

impl ClusterNode {
    pub async fn create_backup(
        &self,
        index_name: &str,
        backup_name: &str,
        options: &CreateBackupOptions,
    ) -> ClusterResult<BackupSummary> {
        let guard = || self.guard_shutdown();
        self.track(
            None,
            request_backup(
                &self.inner.backups.requests,
                &guard,
                index_name,
                backup_name,
                options,
            ),
        )
        .await
    }

    pub async fn restore_backup(
        &self,
        backup_name: &str,
        options: &RestoreBackupOptions,
    ) -> ClusterResult<BackupSummary> {
        let guard = || self.guard_shutdown();
        self.track(
            None,
            request_restore(&self.inner.backups.requests, &guard, backup_name, options),
        )
        .await
    }

    pub async fn delete_backup(
        &self,
        backup_name: &str,
        on_progress: Option<&BackupProgressHandler>,
    ) -> ClusterResult<()> {
        let guard = || self.guard_shutdown();
        self.track(
            None,
            request_backup_deletion(
                &self.inner.backups.requests,
                &guard,
                backup_name,
                on_progress,
            ),
        )
        .await
    }

    pub async fn list_backups(&self) -> ClusterResult<Vec<BackupListing>> {
        self.track(None, async {
            let store = require_backup_store(self.inner.backups.store())?.clone();
            store.run(list_backups).await
        })
        .await
    }
}
