use narsil::suggestions_host::SuggestionsService;
use narsil::{
    ManualQuerySuggestion, QuerySuggestionsBuild, QuerySuggestionsPreview, QuerySuggestionsSetting,
    QuerySuggestionsStatus, RecordQueryResult, RecordedQuery,
};

use super::super::handle::ClusterNode;
use crate::data::blocking::off_executor;
use crate::error::ClusterResult;

pub struct ClusterQuerySuggestions<'a> {
    node: &'a ClusterNode,
}

impl ClusterNode {
    pub fn query_suggestions(&self) -> ClusterQuerySuggestions<'_> {
        ClusterQuerySuggestions { node: self }
    }
}

impl ClusterQuerySuggestions<'_> {
    async fn call<T, F>(&self, index_name: &str, refresh: bool, work: F) -> ClusterResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&SuggestionsService) -> narsil::Result<T> + Send + 'static,
    {
        self.node.guard_shutdown()?;
        let suggestions = &self.node.inner.suggestions;
        let service = suggestions.service()?;
        if refresh {
            suggestions.view.refresh(index_name).await?;
        }
        Ok(off_executor(move || work(&service)).await??)
    }

    pub async fn record_query(
        &self,
        index_name: &str,
        query: &RecordedQuery,
    ) -> ClusterResult<RecordQueryResult> {
        let refresh = self.node.inner.suggestions.view.get(index_name).is_none();
        let (index, query) = (index_name.to_string(), query.clone());
        self.call(index_name, refresh, move |service| {
            service.record_query(&index, &query)
        })
        .await
    }

    pub async fn update_setting(
        &self,
        index_name: &str,
        setting: &QuerySuggestionsSetting,
    ) -> ClusterResult<()> {
        let (index, setting) = (index_name.to_string(), setting.clone());
        self.call(index_name, true, move |service| {
            service.update_setting(&index, &setting)
        })
        .await
    }

    pub async fn status(&self, index_name: &str) -> ClusterResult<QuerySuggestionsStatus> {
        let index = index_name.to_string();
        self.call(index_name, true, move |service| service.status(&index))
            .await
    }

    pub async fn build(&self, index_name: &str) -> ClusterResult<QuerySuggestionsBuild> {
        let suggestions = &self.node.inner.suggestions;
        suggestions.view.refresh(index_name).await?;
        if !(suggestions.is_controller)() {
            return self.node.request_cluster_build(index_name).await;
        }
        let index = index_name.to_string();
        self.call(index_name, false, move |service| service.build(&index))
            .await
    }

    pub async fn preview(
        &self,
        index_name: &str,
        limit: Option<u32>,
    ) -> ClusterResult<QuerySuggestionsPreview> {
        let index = index_name.to_string();
        self.call(index_name, true, move |service| {
            service.preview(&index, limit)
        })
        .await
    }

    pub async fn bans(&self, index_name: &str) -> ClusterResult<Vec<String>> {
        let index = index_name.to_string();
        self.call(index_name, true, move |service| service.bans(&index))
            .await
    }

    pub async fn update_bans(
        &self,
        index_name: &str,
        phrases: &[String],
    ) -> ClusterResult<Vec<String>> {
        let (index, phrases) = (index_name.to_string(), phrases.to_vec());
        self.call(index_name, true, move |service| {
            service.update_bans(&index, &phrases)
        })
        .await
    }

    pub async fn remove_query(&self, index_name: &str, query: &str) -> ClusterResult<u64> {
        let (index, query) = (index_name.to_string(), query.to_string());
        self.call(index_name, true, move |service| {
            service.remove_query(&index, &query)
        })
        .await
    }

    pub async fn add_suggestion(
        &self,
        index_name: &str,
        suggestion: &ManualQuerySuggestion,
    ) -> ClusterResult<String> {
        let (index, suggestion) = (index_name.to_string(), suggestion.clone());
        self.call(index_name, true, move |service| {
            service.add_suggestion(&index, &suggestion)
        })
        .await
    }

    pub async fn suggestions_index_name(
        &self,
        index_name: &str,
        group: &str,
    ) -> ClusterResult<String> {
        let (index, group) = (index_name.to_string(), group.to_string());
        self.call(index_name, false, move |service| {
            service.suggestions_index_name(&index, &group)
        })
        .await
    }
}
