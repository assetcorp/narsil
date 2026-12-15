use std::collections::HashSet;
use std::fmt;
use std::sync::{Arc, RwLock};

use crate::error::{ErrorCode, NarsilError, Result};
use crate::util::registered::RegisteredByName;
use crate::util::unwind::guarded;
use crate::value::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Token {
    pub token: String,
    pub position: u32,
}

pub trait Tokenizer: Send + Sync {
    fn tokenize(&self, text: &str) -> Vec<Token>;

    fn try_tokenize(&self, text: &str, source: TokenSource) -> Result<Vec<Token>> {
        let _ = source;
        Ok(self.tokenize(text))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum TokenSource {
    Document,
    Query,
}

impl TokenSource {
    pub fn refusal_code(self) -> ErrorCode {
        match self {
            TokenSource::Document => ErrorCode::DOC_VALIDATION_FAILED,
            TokenSource::Query => ErrorCode::CONFIG_INVALID,
        }
    }
}

pub type StopWordFunction = Arc<dyn Fn(&HashSet<String>) -> HashSet<String> + Send + Sync>;

#[derive(Clone)]
pub enum StopWords {
    Set(HashSet<String>),
    Function(StopWordFunction),
}

impl fmt::Debug for StopWords {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StopWords::Set(words) => formatter.debug_tuple("Set").field(words).finish(),
            StopWords::Function(_) => formatter.write_str("Function"),
        }
    }
}

impl StopWords {
    pub(crate) fn resolve(&self, defaults: &HashSet<String>) -> Result<HashSet<String>> {
        match self {
            StopWords::Set(words) => Ok(words.clone()),
            StopWords::Function(function) => {
                guarded(ErrorCode::CONFIG_INVALID, "The stop word function", || {
                    function(defaults)
                })
            }
        }
    }
}

#[derive(Clone, Default)]
pub(crate) struct ResolvedAnalysis {
    pub(crate) stop_words: Option<StopWords>,
    pub(crate) tokenizer: Option<Arc<dyn Tokenizer>>,
}

#[derive(Default)]
pub(crate) struct AnalysisRegistry {
    tokenizers: RwLock<RegisteredByName<Arc<dyn Tokenizer>>>,
    stop_words: RwLock<RegisteredByName<StopWords>>,
}

fn require_name(name: &str, kind: &str) -> Result<()> {
    if name.trim().is_empty() {
        return Err(NarsilError::new(
            ErrorCode::CONFIG_INVALID,
            format!("A registered {kind} needs a non-empty name"),
        )
        .with_details([("name", Value::from(name))]));
    }
    Ok(())
}

impl AnalysisRegistry {
    pub(crate) fn register_tokenizer(
        &self,
        name: &str,
        tokenizer: Arc<dyn Tokenizer>,
    ) -> Result<()> {
        require_name(name, "tokenizer")?;
        let mut held = self
            .tokenizers
            .write()
            .unwrap_or_else(|poison| poison.into_inner());
        held.insert(name, tokenizer);
        Ok(())
    }

    pub(crate) fn register_stop_words(&self, name: &str, stop_words: StopWords) -> Result<()> {
        require_name(name, "stop word set")?;
        let mut held = self
            .stop_words
            .write()
            .unwrap_or_else(|poison| poison.into_inner());
        held.insert(name, stop_words);
        Ok(())
    }

    pub(crate) fn tokenizer(&self, name: &str) -> Result<Arc<dyn Tokenizer>> {
        let held = self
            .tokenizers
            .read()
            .unwrap_or_else(|poison| poison.into_inner());
        held.get(name).cloned().ok_or_else(|| {
            NarsilError::new(
                ErrorCode::CONFIG_INVALID,
                format!("Tokenizer \"{name}\" is not registered on this engine"),
            )
            .with_details([
                ("tokenizer", Value::from(name)),
                ("available", Value::from(held.names())),
            ])
        })
    }

    pub(crate) fn stop_words(&self, name: &str) -> Result<StopWords> {
        let held = self
            .stop_words
            .read()
            .unwrap_or_else(|poison| poison.into_inner());
        held.get(name).cloned().ok_or_else(|| {
            NarsilError::new(
                ErrorCode::CONFIG_INVALID,
                format!("Stop word set \"{name}\" is not registered on this engine"),
            )
            .with_details([
                ("stopWords", Value::from(name)),
                ("available", Value::from(held.names())),
            ])
        })
    }
}
