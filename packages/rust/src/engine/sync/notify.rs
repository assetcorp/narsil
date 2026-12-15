use super::{sync_epoch_of, sync_is_on};
use crate::engine::EngineInner;
use crate::engine::events::FeedChange;
use crate::format::metadata::IndexMetadata;

fn recorded_metadata(engine: &EngineInner, name: &str) -> Option<IndexMetadata> {
    match engine.open_index_named(name) {
        Some(index) => index.log().map(|log| log.metadata(&index)),
        None => engine
            .durable
            .as_ref()?
            .stored_metadata(name)
            .ok()
            .flatten(),
    }
}

pub(crate) fn feed_epoch(engine: &EngineInner, name: &str) -> Option<String> {
    sync_epoch_of(&recorded_metadata(engine, name)?).map(str::to_string)
}

pub(crate) fn announce_sync_settings(engine: &EngineInner, name: &str) {
    if recorded_metadata(engine, name).is_some_and(|metadata| sync_is_on(&metadata)) {
        engine.events.feed_changed(name, FeedChange::Settings);
    }
}

pub(crate) fn announcing_epoch<T>(
    engine: &EngineInner,
    name: &str,
    change: impl FnOnce() -> T,
) -> T {
    let before = feed_epoch(engine, name);
    let outcome = change();
    engine
        .events
        .epoch_moved(name, before, feed_epoch(engine, name));
    outcome
}
