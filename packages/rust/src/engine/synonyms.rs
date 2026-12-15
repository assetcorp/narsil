use std::sync::Arc;

use super::index::IndexState;
use crate::analysis::Analyser;
use crate::config::{SynonymRule, synonym_rules_payload};
use crate::error::Result;
use crate::synonyms::lookup::SynonymLookup;
use crate::synonyms::rules::validate_synonym_rules;

#[derive(Default)]
pub(crate) struct SynonymSet {
    pub(crate) rules: Vec<SynonymRule>,
    pub(crate) lookup: Option<Arc<SynonymLookup>>,
}

pub(crate) fn prepare_synonyms(
    rules: Option<&[SynonymRule]>,
    analyser: &Analyser,
    strict_words: bool,
    source: &str,
) -> Result<SynonymSet> {
    let Some(rules) = rules.filter(|rules| !rules.is_empty()) else {
        return Ok(SynonymSet::default());
    };
    validate_synonym_rules(rules, source)?;
    let strict = strict_words.then_some(source);
    let lookup = SynonymLookup::build(rules, analyser, strict)?;
    Ok(SynonymSet {
        rules: rules.to_vec(),
        lookup: lookup.map(Arc::new),
    })
}

pub(crate) fn update_synonyms(index: &IndexState, rules: &[SynonymRule]) -> Result<()> {
    let _writer = index.lock_writes()?;
    let prepared = prepare_synonyms(Some(rules), &index.analyser(), true, "")?;
    if let Some(log) = index.log() {
        let mut metadata = log.metadata(index);
        metadata.synonyms =
            (!prepared.rules.is_empty()).then(|| synonym_rules_payload(&prepared.rules));
        log.write_recorded(metadata)?;
    }
    index.replace_synonyms(prepared);
    Ok(())
}

pub(crate) fn synonym_rules(index: &IndexState) -> Vec<SynonymRule> {
    index.synonym_set().rules.clone()
}
