use std::ops::Deref;
use std::sync::Arc;

use super::synonyms::SynonymSet;
use crate::analysis::{Analyser, Language};
use crate::index::partition::Partition;

pub(crate) struct TextLayout {
    pub(crate) partitions: Vec<Arc<Partition>>,
    pub(crate) analyser: Analyser,
    pub(crate) synonyms: Arc<SynonymSet>,
    pub(crate) fold_marks: Option<bool>,
}

impl Deref for TextLayout {
    type Target = Vec<Arc<Partition>>;

    fn deref(&self) -> &Vec<Arc<Partition>> {
        &self.partitions
    }
}

impl TextLayout {
    pub(crate) fn with_partitions(&self, partitions: Vec<Arc<Partition>>) -> TextLayout {
        TextLayout {
            partitions,
            analyser: self.analyser.clone(),
            synonyms: Arc::clone(&self.synonyms),
            fold_marks: self.fold_marks,
        }
    }

    pub(crate) fn with_synonyms(&self, synonyms: SynonymSet) -> TextLayout {
        TextLayout {
            partitions: self.partitions.clone(),
            analyser: self.analyser.clone(),
            synonyms: Arc::new(synonyms),
            fold_marks: self.fold_marks,
        }
    }

    pub(crate) fn with_fold_marks(&self, fold_marks: Option<bool>) -> TextLayout {
        TextLayout {
            partitions: self.partitions.clone(),
            analyser: self.analyser.clone(),
            synonyms: Arc::clone(&self.synonyms),
            fold_marks,
        }
    }

    pub(crate) fn folding_language(&self) -> Option<&Language> {
        let language = self.analyser.language();
        self.fold_marks
            .unwrap_or_else(|| language.folds())
            .then_some(language)
    }
}
