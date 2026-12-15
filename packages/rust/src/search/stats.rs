use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap};

use super::lookup::{TermMatch, live_document_frequency, lookup, typo_matches};
use super::query::{KeywordQuery, TermGroup};
use crate::error::Result;
use crate::index::partition::PartitionSnapshot;
use crate::index::segment::SegmentEntry;

#[derive(Clone, Debug, Default)]
pub(crate) struct QueryStats {
    pub(crate) total_documents: f64,
    pub(crate) averages: BTreeMap<String, f64>,
    pub(crate) frequencies: HashMap<String, f64>,
}

impl QueryStats {
    pub(crate) fn frequency(&self, token: &str) -> f64 {
        self.frequencies.get(token).copied().unwrap_or(0.0)
    }

    pub(crate) fn average(&self, field: &str) -> f64 {
        self.averages.get(field).copied().unwrap_or(1.0)
    }
}

pub(crate) fn typo_tokens_for<'a>(
    entry: &'a SegmentEntry,
    token: &'a str,
    group: Option<&TermGroup>,
    query: &KeywordQuery<'_>,
) -> Result<Vec<TermMatch<'a>>> {
    match group {
        Some(group) => {
            if !group.typo_matches || query.exact || query.tolerance == 0 {
                return Ok(Vec::new());
            }
            let mut matches = typo_matches(entry, token, query.tolerance, query.prefix_length)?;
            matches.retain(|found| found.token != token && !group.has_synonym(&found.token));
            Ok(matches)
        }
        None if !query.exact => typo_matches(entry, token, query.tolerance, query.prefix_length),
        None => Ok(lookup(entry, token)?
            .map(|list| {
                vec![TermMatch {
                    token: Cow::Borrowed(token),
                    list,
                }]
            })
            .unwrap_or_default()),
    }
}

pub(crate) fn term_matches_for<'a>(
    entry: &'a SegmentEntry,
    token: &'a str,
    group: Option<&TermGroup>,
    query: &KeywordQuery<'_>,
) -> Result<Vec<TermMatch<'a>>> {
    let mut matches = typo_tokens_for(entry, token, group, query)?;
    let Some(folded) = query.folded_of(token) else {
        return Ok(matches);
    };
    matches.retain(|found| found.token == token || !folded.is_variant(&found.token));
    if folded.typo_matches.is_empty() {
        return Ok(matches);
    }
    for added in &folded.typo_matches {
        if matches.iter().any(|found| found.token == added.as_str()) {
            continue;
        }
        if let Some(list) = lookup(entry, added)? {
            matches.push(TermMatch {
                token: Cow::Owned(added.clone()),
                list,
            });
        }
    }
    matches.sort_by(|left, right| left.token.cmp(&right.token));
    Ok(matches)
}

pub(crate) fn candidate_terms(
    snapshot: &PartitionSnapshot,
    query: &KeywordQuery<'_>,
) -> Result<BTreeSet<String>> {
    let mut terms: BTreeSet<String> = BTreeSet::new();
    for phrase in query.phrases {
        terms.extend(phrase.tokens.iter().cloned());
        terms.extend(phrase.variants.iter().flatten().cloned());
    }
    for folded in query.folded {
        terms.extend(folded.variants.iter().cloned());
        terms.extend(folded.typo_matches.iter().cloned());
    }
    for token in query.tokens {
        let group = query.group_of(token);
        if let Some(group) = group {
            terms.extend(group.members.iter().map(|member| member.token.clone()));
            terms.extend(group.synonyms.iter().flatten().cloned());
        }
        if group.is_none() && (query.exact || query.tolerance == 0) {
            terms.insert(token.clone());
            continue;
        }
        for entry in &snapshot.segments {
            for found in typo_tokens_for(entry, token, group, query)? {
                terms.insert(found.token.into_owned());
            }
        }
    }
    Ok(terms)
}

pub(crate) fn partition_frequency(snapshot: &PartitionSnapshot, term: &str) -> Result<u64> {
    let mut total = 0u64;
    for entry in &snapshot.segments {
        total += live_document_frequency(entry, term)?;
    }
    Ok(total)
}

pub(crate) fn partition_query_stats(
    snapshot: &PartitionSnapshot,
    query: &KeywordQuery<'_>,
) -> Result<QueryStats> {
    let mut frequencies = HashMap::new();
    for term in candidate_terms(snapshot, query)? {
        let total = partition_frequency(snapshot, &term)?;
        if total > 0 {
            frequencies.insert(term, total as f64);
        }
    }
    let documents = snapshot.stats.documents;
    let averages = snapshot
        .stats
        .field_totals
        .iter()
        .filter(|_| documents > 0)
        .map(|(field, total)| (field.clone(), total / documents as f64))
        .collect();
    Ok(QueryStats {
        total_documents: documents as f64,
        averages,
        frequencies,
    })
}
