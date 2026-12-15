use std::io::Read;
use std::sync::Arc;

use super::counts_file::counts_file_index_uuid;
use super::counts_stream::HistoryStream;
use super::host::{SuggestionsHost, SuggestionsOwner};
use super::host_operations;
use super::operations::GROUP_FORMAT;
use super::phrase::is_group;
use super::restored_history::RestoredHistory;
use super::runtime::SuggestionsRuntime;
use super::scramble::Scrambler;
use super::suggestions_writer::{suggestions_config, suggestions_index_name};
use super::timers::catch_up_missed_builds;
use super::types::{
    ManualQuerySuggestion, QuerySuggestionsBuild, QuerySuggestionsBuildTrigger,
    QuerySuggestionsConfig, QuerySuggestionsPreview, QuerySuggestionsSetting,
    QuerySuggestionsStatus, RecordQueryResult, RecordedQuery,
};
use crate::config::IndexConfig;
use crate::error::Result;
use crate::format::metadata_parts::config_invalid;

pub fn suggestions_index_config(language: &str) -> IndexConfig {
    suggestions_config(language)
}

struct ServiceInner {
    runtime: SuggestionsRuntime,
    host: Arc<dyn SuggestionsHost>,
}

impl SuggestionsOwner for ServiceInner {
    fn runtime(&self) -> &SuggestionsRuntime {
        &self.runtime
    }

    fn host(&self) -> &dyn SuggestionsHost {
        &*self.host
    }
}

pub struct SuggestionsService {
    inner: Arc<ServiceInner>,
}

pub struct RestoredHistoryWriter {
    history: RestoredHistory,
}

impl RestoredHistoryWriter {
    pub fn add(&mut self, body: &mut dyn Read) -> Result<()> {
        self.history.add(body)
    }

    pub fn commit(&mut self) -> Result<()> {
        self.history.commit()
    }
}

impl SuggestionsService {
    pub fn new(
        host: Arc<dyn SuggestionsHost>,
        config: Option<&QuerySuggestionsConfig>,
    ) -> Result<SuggestionsService> {
        let scrambler = config
            .map(|config| Scrambler::new(&config.key))
            .transpose()?;
        Ok(SuggestionsService {
            inner: Arc::new(ServiceInner {
                runtime: SuggestionsRuntime::new(scrambler),
                host,
            }),
        })
    }

    fn owner(&self) -> Arc<dyn SuggestionsOwner> {
        self.inner.clone()
    }

    fn parts(&self) -> (&SuggestionsRuntime, &dyn SuggestionsHost) {
        (&self.inner.runtime, &*self.inner.host)
    }

    pub fn has_key(&self) -> bool {
        self.inner.runtime.scrambler().is_some()
    }

    pub fn start(&self) {
        self.inner.runtime.start(&self.owner());
    }

    pub fn stop(&self) {
        let (runtime, host) = self.parts();
        runtime.stop(host);
    }

    pub fn record_query(
        &self,
        index_name: &str,
        query: &RecordedQuery,
    ) -> Result<RecordQueryResult> {
        let (runtime, host) = self.parts();
        runtime.record(host, index_name, query)
    }

    pub fn update_setting(
        &self,
        index_name: &str,
        setting: &QuerySuggestionsSetting,
    ) -> Result<()> {
        let (runtime, host) = self.parts();
        host_operations::update_setting(runtime, host, index_name, setting)
    }

    pub fn status(&self, index_name: &str) -> Result<QuerySuggestionsStatus> {
        let (runtime, host) = self.parts();
        host_operations::status(runtime, host, index_name)
    }

    pub fn build(&self, index_name: &str) -> Result<QuerySuggestionsBuild> {
        let (runtime, host) = self.parts();
        let trigger = QuerySuggestionsBuildTrigger::Caller;
        runtime.builds.start(runtime, host, index_name, trigger)
    }

    pub fn begin_build(&self, index_name: &str) -> Result<QuerySuggestionsBuild> {
        let trigger = QuerySuggestionsBuildTrigger::Caller;
        let owner = self.owner();
        self.inner.runtime.builds.begin(&owner, index_name, trigger)
    }

    pub fn preview(&self, index_name: &str, limit: Option<u32>) -> Result<QuerySuggestionsPreview> {
        let (runtime, host) = self.parts();
        host_operations::preview(runtime, host, index_name, limit)
    }

    pub fn bans(&self, index_name: &str) -> Result<Vec<String>> {
        host_operations::bans(&*self.inner.host, index_name)
    }

    pub fn update_bans(&self, index_name: &str, phrases: &[String]) -> Result<Vec<String>> {
        let (runtime, host) = self.parts();
        host_operations::update_bans(runtime, host, index_name, phrases)
    }

    pub fn remove_query(&self, index_name: &str, query: &str) -> Result<u64> {
        let (runtime, host) = self.parts();
        host_operations::remove_query(runtime, host, index_name, query)
    }

    pub fn add_suggestion(
        &self,
        index_name: &str,
        suggestion: &ManualQuerySuggestion,
    ) -> Result<String> {
        let (runtime, host) = self.parts();
        host_operations::add_suggestion(runtime, host, index_name, suggestion)
    }

    pub fn suggestions_index_name(&self, index_name: &str, group: &str) -> Result<String> {
        if !is_group(group) {
            return Err(config_invalid(format!("A group holds {GROUP_FORMAT}")));
        }
        Ok(suggestions_index_name(index_name, group))
    }

    pub fn holds_history_of(&self, index_name: &str, bytes: &[u8]) -> bool {
        let host = &*self.inner.host;
        let Some(file_uuid) = counts_file_index_uuid(bytes) else {
            return !host.clustered();
        };
        !host.clustered() || host.index_uuid(index_name).as_deref() == Some(file_uuid.as_str())
    }

    pub fn save_day(&self, index_name: &str) {
        let (runtime, host) = self.parts();
        runtime.save_day(host, index_name);
    }

    pub fn discard_history(&self, index_name: &str) -> Result<()> {
        let (runtime, host) = self.parts();
        runtime.discard_history(host, index_name)
    }

    pub fn forget_index(&self, index_name: &str) {
        let (runtime, host) = self.parts();
        runtime.on_drop(host, index_name);
    }

    pub fn setting_changed(&self, index_name: &str) {
        let (runtime, host) = self.parts();
        runtime.timers.rearm(runtime, host, index_name);
    }

    pub fn catch_up_missed_builds(&self) {
        catch_up_missed_builds(&self.owner());
    }

    pub fn history_stream(&self, index_name: &str) -> Result<HistoryStream> {
        self.save_day(index_name);
        HistoryStream::open(self.owner(), index_name)
    }

    pub fn restored_history(
        &self,
        index_name: &str,
        setting: Option<&QuerySuggestionsSetting>,
    ) -> Result<Option<RestoredHistoryWriter>> {
        Ok(
            RestoredHistory::open_for(self.owner(), index_name, setting)?
                .map(|history| RestoredHistoryWriter { history }),
        )
    }
}
