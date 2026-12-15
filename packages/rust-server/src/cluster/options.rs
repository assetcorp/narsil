use narsil_cluster::node::CreateIndexOptions;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ClusterOptions {
    pub create_index: CreateIndexOptions,
}
