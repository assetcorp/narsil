use crate::pattern::WorkMeter;
use crate::search::phrase::PhraseWork;

pub(crate) struct MeteredWork<'meter> {
    meter: &'meter WorkMeter,
}

impl<'meter> MeteredWork<'meter> {
    pub(crate) fn new(meter: &'meter WorkMeter) -> MeteredWork<'meter> {
        MeteredWork { meter }
    }
}

impl PhraseWork for MeteredWork<'_> {
    fn meter(&self) -> &WorkMeter {
        self.meter
    }
}
