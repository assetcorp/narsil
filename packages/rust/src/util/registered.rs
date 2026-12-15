use std::collections::HashMap;
use std::sync::Arc;

pub(crate) struct RegisteredByName<T> {
    entries: HashMap<Arc<str>, T>,
    order: Vec<Arc<str>>,
}

impl<T> Default for RegisteredByName<T> {
    fn default() -> Self {
        Self {
            entries: HashMap::new(),
            order: Vec::new(),
        }
    }
}

impl<T> RegisteredByName<T> {
    pub(crate) fn insert(&mut self, name: &str, value: T) -> Option<T> {
        if let Some(entry) = self.entries.get_mut(name) {
            Some(std::mem::replace(entry, value))
        } else {
            let key = Arc::<str>::from(name);
            self.order.push(key.clone());
            self.entries.insert(key, value)
        }
    }

    pub(crate) fn get(&self, name: &str) -> Option<&T> {
        self.entries.get(name)
    }

    pub(crate) fn names(&self) -> Vec<&str> {
        self.order.iter().map(AsRef::as_ref).collect()
    }

    pub(crate) fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
    }
}
