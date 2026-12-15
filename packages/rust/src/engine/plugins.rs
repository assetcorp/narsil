use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, RwLock};

use super::Narsil;
use super::callback_scope::CallbackScope;
use super::query::params::QueryParams;
use super::query::results::QueryResult;
use crate::config::IndexConfig;
use crate::error::{ErrorCode, NarsilError, Result};
use crate::value::{Map, Value};

pub trait Plugin: Send + Sync {
    fn name(&self) -> &str;

    fn before_insert(&self, index_name: &str, doc_id: &str, document: &mut Map) -> Result<()> {
        let _ = (index_name, doc_id, document);
        Ok(())
    }

    fn after_insert(&self, index_name: &str, doc_id: &str, document: &Map) {
        let _ = (index_name, doc_id, document);
    }

    fn before_update(
        &self,
        index_name: &str,
        doc_id: &str,
        old_document: &Map,
        new_document: &mut Map,
    ) -> Result<()> {
        let _ = (index_name, doc_id, old_document, new_document);
        Ok(())
    }

    fn after_update(&self, index_name: &str, doc_id: &str, old_document: &Map, new_document: &Map) {
        let _ = (index_name, doc_id, old_document, new_document);
    }

    fn before_remove(&self, index_name: &str, doc_id: &str) -> Result<()> {
        let _ = (index_name, doc_id);
        Ok(())
    }

    fn after_remove(&self, index_name: &str, doc_id: &str) {
        let _ = (index_name, doc_id);
    }

    fn before_search(&self, index_name: &str, params: &mut QueryParams) -> Result<()> {
        let _ = (index_name, params);
        Ok(())
    }

    fn after_search(&self, index_name: &str, params: &QueryParams, result: &QueryResult) {
        let _ = (index_name, params, result);
    }

    fn on_index_create(&self, index_name: &str, config: &IndexConfig) {
        let _ = (index_name, config);
    }

    fn on_index_drop(&self, index_name: &str, config: &IndexConfig) {
        let _ = (index_name, config);
    }

    fn on_partition_split(&self, index_name: &str, old_count: usize, new_count: usize) {
        let _ = (index_name, old_count, new_count);
    }
}

#[derive(Clone, Copy)]
pub(crate) enum WriteHook {
    Insert,
    Update,
    Remove,
}

impl WriteHook {
    fn label(self) -> &'static str {
        match self {
            WriteHook::Insert => "beforeInsert",
            WriteHook::Update => "beforeUpdate",
            WriteHook::Remove => "beforeRemove",
        }
    }
}

#[derive(Default)]
pub(crate) struct PluginRegistry {
    plugins: RwLock<Vec<Arc<dyn Plugin>>>,
}

impl PluginRegistry {
    fn current(&self) -> Vec<Arc<dyn Plugin>> {
        self.plugins
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.plugins
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .is_empty()
    }

    fn refuse(
        &self,
        panicked: ErrorCode,
        label: &str,
        mut hook: impl FnMut(&dyn Plugin) -> Result<()>,
    ) -> Result<()> {
        let _scope = CallbackScope::enter(self);
        for plugin in self.current() {
            match catch_unwind(AssertUnwindSafe(|| hook(plugin.as_ref()))) {
                Ok(outcome) => outcome?,
                Err(_) => {
                    let refusal = NarsilError::new(
                        panicked,
                        format!(
                            "The {label} hook of plugin \"{}\" rejects the call",
                            plugin.name()
                        ),
                    );
                    if panicked != ErrorCode::DOC_VALIDATION_FAILED {
                        return Err(refusal);
                    }
                    return Err(refusal.with_details([
                        ("plugin", Value::from(plugin.name())),
                        ("hook", Value::from(label)),
                    ]));
                }
            }
        }
        Ok(())
    }

    pub(crate) fn before_write(
        &self,
        hook_kind: WriteHook,
        hook: impl FnMut(&dyn Plugin) -> Result<()>,
    ) -> Result<()> {
        self.refuse(ErrorCode::DOC_VALIDATION_FAILED, hook_kind.label(), hook)
    }

    pub(crate) fn before_search(&self, index_name: &str, params: &mut QueryParams) -> Result<()> {
        self.refuse(ErrorCode::HOOK_ERROR, "beforeSearch", |plugin| {
            plugin.before_search(index_name, params)
        })
    }

    pub(crate) fn after(&self, mut hook: impl FnMut(&dyn Plugin)) {
        let _scope = CallbackScope::enter(self);
        for plugin in self.current() {
            let _ = catch_unwind(AssertUnwindSafe(|| hook(plugin.as_ref())));
        }
    }

    pub(crate) fn partition_split(&self, index_name: &str, old_count: usize, new_count: usize) {
        self.after(|plugin| plugin.on_partition_split(index_name, old_count, new_count));
    }

    pub(crate) fn index_created(&self, index_name: &str, config: &IndexConfig) {
        self.after(|plugin| plugin.on_index_create(index_name, config));
    }

    pub(crate) fn index_dropped(&self, index_name: &str, config: &IndexConfig) {
        self.after(|plugin| plugin.on_index_drop(index_name, config));
    }
}

impl Narsil {
    pub fn add_plugin(&self, plugin: Arc<dyn Plugin>) {
        self.inner
            .plugins
            .plugins
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(plugin);
    }
}
