mod core;
mod registry;

use std::collections::HashSet;
use std::sync::{Arc, OnceLock};

pub(crate) use registry::{AnalysisRegistry, ResolvedAnalysis};
pub use registry::{StopWordFunction, StopWords, Token, TokenSource, Tokenizer};

use crate::error::{ErrorCode, NarsilError, Result};
use crate::ffi;
use crate::keyword::tokens::PackedTokens;
use crate::util::unwind::guarded;
use core::{CoreStopWords, TokenParts};

/// A language that the native core analyses, with its stop words and the revision of its analysis.
#[derive(Clone)]
pub struct Language {
    index: u32,
    name: &'static str,
    revision: &'static str,
    stop_words: Arc<HashSet<String>>,
}

impl std::fmt::Debug for Language {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Language")
            .field("name", &self.name)
            .field("revision", &self.revision)
            .finish()
    }
}

fn every_language() -> &'static Vec<Language> {
    static LANGUAGES: OnceLock<Vec<Language>> = OnceLock::new();
    LANGUAGES.get_or_init(|| {
        (0..core::language_count())
            .map(|index| Language {
                index,
                name: core::language_name(index),
                revision: core::language_revision(index),
                stop_words: Arc::new(core::language_stop_words(index).into_iter().collect()),
            })
            .collect()
    })
}

impl Language {
    /// Returns the language that an index names as its `language`, such as `english`.
    ///
    /// Raises `LANGUAGE_NOT_SUPPORTED` for a name that the native core holds no module for.
    pub fn named(name: &str) -> Result<Language> {
        core::language_index(name)
            .and_then(|index| every_language().get(index as usize))
            .cloned()
            .ok_or_else(|| Language::not_registered(name))
    }

    pub(crate) fn not_registered(name: &str) -> NarsilError {
        NarsilError::new(
            ErrorCode::LANGUAGE_NOT_SUPPORTED,
            format!("Language \"{name}\" is not registered"),
        )
        .with_details([("language", crate::value::Value::from(name))])
    }

    /// Returns every language that the native core analyses, in the core's order.
    pub fn all() -> Vec<Language> {
        every_language().clone()
    }

    /// Returns the name that an index configuration sets as its `language`.
    pub fn name(&self) -> &'static str {
        self.name
    }

    /// Returns the fingerprint of this language's analysis, which an index records so that it can tell when its
    /// terms came from an earlier analysis.
    pub fn revision(&self) -> &'static str {
        self.revision
    }

    /// Returns the words that this language drops before it indexes or searches text.
    pub fn stop_words(&self) -> &HashSet<String> {
        &self.stop_words
    }

    pub(crate) fn core_index(&self) -> u32 {
        self.index
    }

    /// Returns whether the language's module sets folding, which an index folds by where it sets no `fold_marks`.
    pub(crate) fn folds(&self) -> bool {
        core::language_folds(self.index)
    }

    /// Returns the fold of `spelling` under this language, or its key where `stem` is set.
    pub(crate) fn fold_spelling(&self, spelling: &str, stem: bool) -> Result<String> {
        core::fold_spelling(self.index, spelling, stem)
    }
}

pub(crate) use core::with_core_analyser;

/// What to do with each token while text is analysed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct TokenOptions {
    pub(crate) stem: bool,
    pub(crate) remove_stop_words: bool,
    pub(crate) remove_diacritics: bool,
    pub(crate) collect_surfaces: bool,
}

impl TokenOptions {
    pub(crate) const INDEXING: TokenOptions = TokenOptions {
        stem: true,
        remove_stop_words: true,
        remove_diacritics: false,
        collect_surfaces: false,
    };

    fn flags(self) -> u32 {
        let mut flags = 0;
        if self.stem {
            flags |= ffi::NARSIL_ANALYSE_STEM;
        }
        if self.remove_stop_words {
            flags |= ffi::NARSIL_ANALYSE_REMOVE_STOP_WORDS;
        }
        if self.remove_diacritics {
            flags |= ffi::NARSIL_ANALYSE_REMOVE_DIACRITICS;
        }
        if self.collect_surfaces {
            flags |= ffi::NARSIL_ANALYSE_COLLECT_SURFACES;
        }
        flags
    }
}

type TokenVisitor<'a> = dyn FnMut(&str, u32, Option<&str>, &str) + 'a;

#[derive(Clone)]
pub(crate) struct Analyser {
    language: Language,
    stop_words: Option<Arc<CoreStopWords>>,
    custom_stops: Option<Arc<HashSet<String>>>,
    sets_stop_words: bool,
    tokenizer: Option<Arc<dyn Tokenizer>>,
}

impl Analyser {
    pub(crate) fn new(language: Language, resolved: &ResolvedAnalysis) -> Result<Analyser> {
        let mut custom_stops = None;
        let stop_words = match &resolved.stop_words {
            None => None,
            Some(stop_words) => {
                let words = stop_words.resolve(&language.stop_words)?;
                if words.len() == language.stop_words.len()
                    && words.iter().all(|word| language.stop_words.contains(word))
                {
                    None
                } else {
                    let compiled = CoreStopWords::of(words.iter().map(String::as_str))?;
                    custom_stops = Some(Arc::new(words.into_iter().collect()));
                    Some(Arc::new(compiled))
                }
            }
        };
        Ok(Analyser {
            language,
            stop_words,
            custom_stops,
            sets_stop_words: resolved.stop_words.is_some(),
            tokenizer: resolved.tokenizer.clone(),
        })
    }

    pub(crate) fn compatible(&self, other: &Self) -> bool {
        self.language.name() == other.language.name()
            && self.language.revision() == other.language.revision()
            && self.custom_stops == other.custom_stops
            && match (&self.tokenizer, &other.tokenizer) {
                (None, None) => true,
                (Some(a), Some(b)) => Arc::ptr_eq(a, b),
                _ => false,
            }
    }

    pub(crate) fn sets_tokenizer_or_stop_words(&self) -> bool {
        self.tokenizer.is_some() || self.sets_stop_words
    }

    pub(crate) fn language(&self) -> &Language {
        &self.language
    }

    pub(crate) fn has_custom_tokenizer(&self) -> bool {
        self.tokenizer.is_some()
    }

    pub(crate) fn visit_tokens(
        &self,
        text: &str,
        options: TokenOptions,
        visit: &mut TokenVisitor<'_>,
    ) -> Result<()> {
        if let Some(tokenizer) = &self.tokenizer {
            for token in &tokens_in_position_order(tokenizer.as_ref(), text, TokenSource::Query)? {
                visit(&token.token, token.position, None, &token.token);
            }
            return Ok(());
        }
        let stop_words = if options.remove_stop_words {
            self.stop_words.as_deref()
        } else {
            None
        };
        let mut term = String::new();
        let mut surface = String::new();
        let mut original = String::new();
        core::analyse(
            self.language.index,
            stop_words,
            options.flags(),
            text,
            &mut |parts: TokenParts<'_>| {
                fill(&mut term, parts.term);
                fill(&mut original, parts.original);
                match parts.surface {
                    Some(units) => {
                        fill(&mut surface, units);
                        visit(&term, parts.position, Some(&surface), &original);
                    }
                    None => visit(&term, parts.position, None, &original),
                }
            },
        )
    }

    pub(crate) fn custom_document_tokens(&self, text: &str) -> Option<Result<Vec<Token>>> {
        let tokenizer = self.tokenizer.as_ref()?;
        Some(tokens_in_position_order(
            tokenizer.as_ref(),
            text,
            TokenSource::Document,
        ))
    }

    pub(crate) fn visit_document_terms(
        &self,
        text: &str,
        visit: &mut dyn FnMut(&str),
    ) -> Result<()> {
        if let Some(tokens) = self.custom_document_tokens(text) {
            for token in &tokens? {
                visit(&token.token);
            }
            return Ok(());
        }
        let options = TokenOptions {
            stem: false,
            remove_stop_words: false,
            remove_diacritics: false,
            collect_surfaces: false,
        };
        self.visit_tokens(text, options, &mut |term, _, _, _| visit(term))
    }

    pub(crate) fn pack_text(
        &self,
        text: &str,
        options: TokenOptions,
        position: u32,
        packed: &mut PackedTokens,
    ) -> Result<Option<u32>> {
        if let Some(tokenizer) = &self.tokenizer {
            let tokens = tokens_in_position_order(tokenizer.as_ref(), text, TokenSource::Document)?;
            let mut units = Vec::new();
            for token in &tokens {
                units.clear();
                units.extend(token.token.encode_utf16());
                packed.push(&units, position.saturating_add(token.position), None)?;
            }
            return Ok(tokens.last().map(|token| token.position));
        }
        let stop_words = if options.remove_stop_words {
            self.stop_words.as_deref()
        } else {
            None
        };
        let mut last = None;
        core::analyse_packed(
            self.language.index,
            stop_words,
            options.flags(),
            text,
            &mut |records, units| {
                last = packed.append(records, units, position)?;
                Ok(())
            },
        )?;
        Ok(last)
    }

    pub(crate) fn transform(
        &self,
        raw: &str,
        stem: bool,
        remove_diacritics: bool,
    ) -> Result<String> {
        let mut flags = 0;
        if stem {
            flags |= ffi::NARSIL_ANALYSE_STEM;
        }
        if remove_diacritics {
            flags |= ffi::NARSIL_ANALYSE_REMOVE_DIACRITICS;
        }
        core::transform(self.language.index, flags, raw)
    }
}

fn tokens_in_position_order(
    tokenizer: &dyn Tokenizer,
    text: &str,
    source: TokenSource,
) -> Result<Vec<Token>> {
    let mut tokens = guarded(ErrorCode::INTERNAL_ERROR, "The tokenizer", || {
        tokenizer.try_tokenize(text, source)
    })??;
    if tokens
        .windows(2)
        .any(|pair| pair[1].position < pair[0].position)
    {
        tokens.sort_by_key(|token| token.position);
    }
    Ok(tokens)
}

fn fill(target: &mut String, units: &[u16]) {
    target.clear();
    for decoded in char::decode_utf16(units.iter().copied()) {
        target.push(decoded.unwrap_or(char::REPLACEMENT_CHARACTER));
    }
}
