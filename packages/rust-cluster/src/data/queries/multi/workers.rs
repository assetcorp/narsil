use super::missing;
use crate::constants::{MAX_MULTI_CONTEXTS, MAX_MULTI_REQUESTS};
use crate::controller::lock;
use crate::error::{ClusterError, ClusterResult, codes};
use narsil::partitions::MultiPartition;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot};

type States = HashMap<String, (MultiPartition, OwnedSemaphorePermit)>;
type Job = Box<dyn FnOnce(&mut States) + Send>;

pub(in crate::data) struct Workers {
    next: AtomicUsize,
    lanes: Vec<Mutex<Option<mpsc::Sender<Job>>>>,
    capacity: Arc<Semaphore>,
}

impl Default for Workers {
    fn default() -> Self {
        let count = std::thread::available_parallelism()
            .map_or(1, usize::from)
            .min(MAX_MULTI_REQUESTS);
        Self {
            next: AtomicUsize::new(0),
            lanes: (0..count).map(|_| Mutex::default()).collect(),
            capacity: Arc::new(Semaphore::new(MAX_MULTI_CONTEXTS)),
        }
    }
}

pub(super) struct Snapshot {
    id: String,
    sender: mpsc::Sender<Job>,
    busy: Arc<Semaphore>,
}

fn busy() -> ClusterError {
    ClusterError::new(codes::TOO_MANY_REQUESTS, "The search workers are busy")
}

impl Workers {
    pub(in crate::data) fn stop(&self) {
        for lane in &self.lanes {
            lock(lane).take();
        }
    }

    pub(super) async fn capture<T: Send + 'static>(
        &self,
        open: impl FnOnce() -> ClusterResult<(MultiPartition, T)> + Send + 'static,
    ) -> ClusterResult<(Snapshot, T)> {
        let permit = self
            .capacity
            .clone()
            .try_acquire_owned()
            .map_err(|_| busy())?;
        let lane = &self.lanes[self.next.fetch_add(1, Ordering::Relaxed) % self.lanes.len()];
        let sender = {
            let mut slot = lock(lane);
            if let Some(sender) = slot.as_ref() {
                sender.clone()
            } else {
                let (sender, receiver) = mpsc::channel::<Job>();
                std::thread::Builder::new()
                    .spawn(move || {
                        let mut states = HashMap::new();
                        for job in receiver {
                            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                                job(&mut states);
                            }));
                        }
                    })
                    .map_err(|_| busy())?;
                *slot = Some(sender.clone());
                sender
            }
        };
        let id = crate::node::generate_node_id()?;
        let snapshot = Snapshot {
            id: id.clone(),
            sender,
            busy: Arc::new(Semaphore::new(1)),
        };
        let (send, receive) = oneshot::channel();
        snapshot
            .sender
            .send(Box::new(move |states| {
                if send.is_closed() {
                    return;
                }
                let result = open().map(|(state, value)| {
                    states.insert(id, (state, permit));
                    value
                });
                let _ = send.send(result);
            }))
            .map_err(|_| missing())?;
        Ok((snapshot, receive.await.map_err(|_| missing())??))
    }
}

impl Snapshot {
    pub(super) async fn use_state<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut MultiPartition) -> ClusterResult<T> + Send + 'static,
    ) -> ClusterResult<T> {
        let permit = self.busy.clone().try_acquire_owned().map_err(|_| busy())?;
        let (send, receive) = oneshot::channel();
        let id = self.id.clone();
        self.sender
            .send(Box::new(move |states| {
                if send.is_closed() {
                    return;
                }
                let result = states
                    .get_mut(&id)
                    .ok_or_else(missing)
                    .and_then(|(state, _)| work(state));
                drop(permit);
                let _ = send.send(result);
            }))
            .map_err(|_| missing())?;
        receive.await.map_err(|_| missing())?
    }
}

impl Drop for Snapshot {
    fn drop(&mut self) {
        let id = self.id.clone();
        let _ = self.sender.send(Box::new(move |states| {
            states.remove(&id);
        }));
    }
}
