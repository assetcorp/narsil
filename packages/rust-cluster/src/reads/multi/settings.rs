use crate::controller::lock;
use crate::data::{DataNodeConfig, StoredIndex};
use crate::error::ClusterResult;
use narsil::partitions::ClusterIndex;
use narsil::{Narsil, Storage, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

struct Held {
    uuid: String,
    logical: String,
    settings: Option<Value>,
    schema: Value,
    index: ClusterIndex,
}

#[derive(Default)]
struct Registry {
    indices: HashMap<String, Held>,
    spaces: HashMap<String, HashMap<String, String>>,
    revision: u64,
    closed: bool,
}

pub(crate) struct SearchSettings {
    pub(crate) engine: Arc<Narsil>,
    registry: Mutex<Registry>,
}

impl SearchSettings {
    pub(crate) fn new(data: DataNodeConfig) -> ClusterResult<Self> {
        let engine = Narsil::open_with(data.engine, move |engine| {
            for (name, tokenizer) in data.tokenizers {
                engine.register_tokenizer(&name, tokenizer)?;
            }
            for (name, words) in data.stop_words {
                engine.register_stop_words(&name, words)?;
            }
            for (name, adapter) in data.embedding_adapters {
                engine.register_embedding_adapter(&name, adapter)?;
            }
            for (name, adapter) in data.rerank_adapters {
                engine.register_rerank_adapter(&name, adapter)?;
            }
            Ok(())
        })?;

        Ok(Self {
            engine: Arc::new(engine),
            registry: Mutex::default(),
        })
    }

    pub(crate) fn invalidate(&self, serving: &str) {
        let mut registry = lock(&self.registry);
        registry.revision = registry.revision.wrapping_add(1);
        registry.indices.remove(serving);
    }

    pub(crate) fn shutdown(&self) {
        {
            let mut registry = lock(&self.registry);
            registry.closed = true;
            registry.indices.clear();
            registry.spaces.clear();
        }
        let _ = self.engine.shutdown();
    }

    pub(super) fn revision(&self) -> u64 {
        lock(&self.registry).revision
    }

    pub(super) fn index(
        &self,
        logical: &str,
        serving: String,
        mut stored: StoredIndex,
        revision: u64,
    ) -> ClusterResult<ClusterIndex> {
        if let Some(held) = lock(&self.registry).indices.get(&serving)
            && held.uuid == stored.index_uuid
            && held.logical == logical
            && held.settings == stored.settings
            && held.schema == stored.config.schema
        {
            return Ok(held.index.clone());
        }
        let schema = stored.config.schema.clone();
        stored.config.text_storage = Some(Storage::Memory);
        if let Some(promotion) = &mut stored.config.vector_promotion {
            promotion.storage = Some(Storage::Memory);
        }
        let index = ClusterIndex::new(&self.engine, logical, stored.config)?;
        let mut registry = lock(&self.registry);
        if let Some(spaces) = registry.spaces.get(&stored.index_uuid) {
            for (field, space) in spaces {
                index.register_vector_space(field, space)?;
            }
        }
        if !registry.closed && registry.revision == revision {
            registry.indices.insert(
                serving,
                Held {
                    uuid: stored.index_uuid,
                    logical: logical.to_owned(),
                    settings: stored.settings,
                    schema,
                    index: index.clone(),
                },
            );
        }
        Ok(index)
    }

    pub(super) fn register_space(
        &self,
        index: ClusterIndex,
        uuid: String,
        field: String,
        space: String,
    ) -> ClusterResult<()> {
        let mut registry = lock(&self.registry);
        index.register_vector_space(&field, &space)?;
        for held in registry.indices.values().filter(|held| held.uuid == uuid) {
            held.index.register_vector_space(&field, &space)?;
        }
        registry
            .spaces
            .entry(uuid)
            .or_default()
            .insert(field, space);
        Ok(())
    }
}
