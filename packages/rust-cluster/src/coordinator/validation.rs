use narsil::Value;

use crate::constants::MAX_NODE_ID_LENGTH;
use crate::error::{ClusterError, ClusterResult, codes};

pub fn validate_node_id(node_id: &str) -> ClusterResult<()> {
    if node_id.is_empty() {
        return Err(ClusterError::new(
            codes::CONFIG_INVALID,
            "Node ID must not be empty",
        ));
    }
    let length = node_id.encode_utf16().count();
    if length > MAX_NODE_ID_LENGTH {
        return Err(ClusterError::new(
            codes::CONFIG_INVALID,
            format!("Node ID exceeds the {MAX_NODE_ID_LENGTH} character limit"),
        )
        .with_detail("nodeId", Value::String(node_id.to_string()))
        .with_detail("length", Value::Number(length as f64)));
    }
    if node_id.contains('/')
        || node_id.contains('\\')
        || node_id.contains("..")
        || node_id.contains('\0')
    {
        return Err(ClusterError::new(
            codes::CONFIG_INVALID,
            "Node ID contains forbidden characters (/, \\, .., or null bytes)",
        )
        .with_detail("nodeId", Value::String(node_id.to_string())));
    }
    Ok(())
}

pub(crate) fn is_valid_node_id(node_id: &str) -> bool {
    validate_node_id(node_id).is_ok()
}
