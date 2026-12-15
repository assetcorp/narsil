mod address;
mod handler;
mod io;
mod listener;
mod peers;
mod run_handler;
mod serve;
mod tls;

pub mod grpc;
pub mod tcp;

use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use bytes::Bytes;

pub use handler::{ListenHandler, Respond, listen_handler};
pub use listener::Listening;
pub use tls::TlsConfig;

use crate::constants::{
    DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_REPLICATION_TIMEOUT_MS, DEFAULT_REQUEST_TIMEOUT_MS,
    DEFAULT_SNAPSHOT_TIMEOUT_MS,
};
use crate::error::ClusterResult;
use crate::message::{TransportMessage, message_types};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub type ChunkHandler = Box<dyn FnMut(Bytes) -> ClusterResult<()> + Send>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TransportConfig {
    pub connect_timeout: Duration,
    pub request_timeout: Duration,
    pub replication_timeout: Duration,
    pub snapshot_timeout: Duration,
}

impl Default for TransportConfig {
    fn default() -> TransportConfig {
        TransportConfig {
            connect_timeout: Duration::from_millis(DEFAULT_CONNECT_TIMEOUT_MS),
            request_timeout: Duration::from_millis(DEFAULT_REQUEST_TIMEOUT_MS),
            replication_timeout: Duration::from_millis(DEFAULT_REPLICATION_TIMEOUT_MS),
            snapshot_timeout: Duration::from_millis(DEFAULT_SNAPSHOT_TIMEOUT_MS),
        }
    }
}

impl TransportConfig {
    pub fn reply_deadline(&self, message_type: &str) -> Duration {
        match message_type {
            message_types::REPLICATION_ENTRY
            | message_types::REPLICATION_ENTRY_BATCH
            | message_types::REPLICATION_TERM_START => self.replication_timeout,
            _ => self.request_timeout,
        }
    }
}

pub trait NodeTransport: Send + Sync {
    fn send<'a>(
        &'a self,
        target: &'a str,
        message: TransportMessage,
    ) -> BoxFuture<'a, ClusterResult<TransportMessage>>;

    fn stream<'a>(
        &'a self,
        target: &'a str,
        message: TransportMessage,
        handler: ChunkHandler,
    ) -> BoxFuture<'a, ClusterResult<()>>;

    fn listen(&self, handler: ListenHandler) -> BoxFuture<'_, ClusterResult<Listening>>;

    fn shutdown(&self) -> BoxFuture<'_, ()>;

    fn timeouts(&self) -> TransportConfig;
}
