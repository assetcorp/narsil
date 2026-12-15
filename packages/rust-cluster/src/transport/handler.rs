use std::future::Future;
use std::sync::Arc;

use super::BoxFuture;
use crate::error::ClusterResult;
use crate::message::TransportMessage;

pub(crate) trait ReplySink: Send + Sync {
    fn reply(&self, message: TransportMessage) -> BoxFuture<'_, ()>;
}

#[derive(Clone)]
pub struct Respond {
    sink: Arc<dyn ReplySink>,
}

impl Respond {
    pub(crate) fn new(sink: Arc<dyn ReplySink>) -> Respond {
        Respond { sink }
    }

    pub async fn send(&self, message: TransportMessage) {
        self.sink.reply(message).await;
    }
}

pub type ListenHandler =
    Arc<dyn Fn(TransportMessage, Respond) -> BoxFuture<'static, ClusterResult<()>> + Send + Sync>;

pub fn listen_handler<F, Fut>(handler: F) -> ListenHandler
where
    F: Fn(TransportMessage, Respond) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = ClusterResult<()>> + Send + 'static,
{
    Arc::new(move |message, respond| Box::pin(handler(message, respond)))
}
