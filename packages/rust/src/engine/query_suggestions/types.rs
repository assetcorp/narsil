#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct QuerySuggestionsSetting {
    pub enabled: bool,
    pub fields: Vec<String>,
    pub min_people: Option<u32>,
    pub min_results: Option<u32>,
    pub retention_days: Option<u32>,
    pub max_phrases_per_day: Option<u32>,
    pub max_phrases_per_person: Option<u32>,
    pub max_people_per_day: Option<u32>,
    pub max_groups: Option<u32>,
    pub min_letters: Option<u32>,
    pub max_length: Option<u32>,
    pub max_words: Option<u32>,
    pub max_digits: Option<u32>,
    pub max_merge_phrases: Option<u32>,
    pub merge_memory_bytes: Option<u64>,
    pub save_interval_ms: Option<u32>,
    pub result_checks_per_second: Option<u32>,
    pub schedule: Option<String>,
    pub time_zone: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct QuerySuggestionsSource {
    pub index: String,
    pub group: String,
}

#[derive(Clone, Default, PartialEq, Eq)]
pub struct QuerySuggestionsConfig {
    pub key: Vec<u8>,
}

impl std::fmt::Debug for QuerySuggestionsConfig {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("QuerySuggestionsConfig")
            .field("key_bytes", &self.key.len())
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedQuery {
    pub query: String,
    pub person: String,
    pub group: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum RecordQueryOutcome {
    Recorded,
    Repeat,
    Invalid,
    Banned,
    PersonLimit,
    PhraseLimit,
    PeopleLimit,
    GroupLimit,
    NoKey,
    Unidentified,
}

impl RecordQueryOutcome {
    pub fn as_str(self) -> &'static str {
        match self {
            RecordQueryOutcome::Recorded => "recorded",
            RecordQueryOutcome::Repeat => "repeat",
            RecordQueryOutcome::Invalid => "invalid",
            RecordQueryOutcome::Banned => "banned",
            RecordQueryOutcome::PersonLimit => "person-limit",
            RecordQueryOutcome::PhraseLimit => "phrase-limit",
            RecordQueryOutcome::PeopleLimit => "people-limit",
            RecordQueryOutcome::GroupLimit => "group-limit",
            RecordQueryOutcome::NoKey => "no-key",
            RecordQueryOutcome::Unidentified => "unidentified",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RecordQueryResult {
    pub recorded: bool,
    pub outcome: RecordQueryOutcome,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum QuerySuggestionsBuildTrigger {
    Schedule,
    Missed,
    Caller,
}

impl QuerySuggestionsBuildTrigger {
    pub fn as_str(self) -> &'static str {
        match self {
            QuerySuggestionsBuildTrigger::Schedule => "schedule",
            QuerySuggestionsBuildTrigger::Missed => "missed",
            QuerySuggestionsBuildTrigger::Caller => "caller",
        }
    }

    pub(crate) fn named(name: &str) -> Option<QuerySuggestionsBuildTrigger> {
        [Self::Schedule, Self::Missed, Self::Caller]
            .into_iter()
            .find(|trigger| trigger.as_str() == name)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum QuerySuggestionsBuildStatus {
    Running,
    Completed,
    Failed,
    Skipped,
}

impl QuerySuggestionsBuildStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            QuerySuggestionsBuildStatus::Running => "running",
            QuerySuggestionsBuildStatus::Completed => "completed",
            QuerySuggestionsBuildStatus::Failed => "failed",
            QuerySuggestionsBuildStatus::Skipped => "skipped",
        }
    }

    pub(crate) fn named(name: &str) -> Option<QuerySuggestionsBuildStatus> {
        [Self::Running, Self::Completed, Self::Failed, Self::Skipped]
            .into_iter()
            .find(|status| status.as_str() == name)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuerySuggestionsBuild {
    pub build_id: String,
    pub trigger: QuerySuggestionsBuildTrigger,
    pub status: QuerySuggestionsBuildStatus,
    pub started_at: u64,
    pub ended_at: Option<u64>,
    pub published: u64,
    pub removed: u64,
    pub discarded: u64,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuerySuggestionsStatus {
    pub index_name: String,
    pub setting: Option<QuerySuggestionsSetting>,
    pub last_build: Option<QuerySuggestionsBuild>,
    pub next_build_at: Option<i64>,
    pub suggestion_indexes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuerySuggestionPreviewEntry {
    pub group: String,
    pub query: String,
    pub count: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuerySuggestionsPreview {
    pub entries: Vec<QuerySuggestionPreviewEntry>,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManualQuerySuggestion {
    pub group: String,
    pub query: String,
    pub count: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum QuerySuggestionsBuildPhase {
    Started,
    Completed,
    Failed,
    Skipped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum QuerySuggestionsWarningReason {
    SaveFailed,
    DamagedFile,
    OtherKey,
    NoKey,
    PhraseLimit,
    PeopleLimit,
    BanRemovalFailed,
}

impl QuerySuggestionsWarningReason {
    pub fn as_str(self) -> &'static str {
        match self {
            QuerySuggestionsWarningReason::SaveFailed => "save-failed",
            QuerySuggestionsWarningReason::DamagedFile => "damaged-file",
            QuerySuggestionsWarningReason::OtherKey => "other-key",
            QuerySuggestionsWarningReason::NoKey => "no-key",
            QuerySuggestionsWarningReason::PhraseLimit => "phrase-limit",
            QuerySuggestionsWarningReason::PeopleLimit => "people-limit",
            QuerySuggestionsWarningReason::BanRemovalFailed => "ban-removal-failed",
        }
    }
}
