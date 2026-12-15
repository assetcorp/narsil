use narsil::{Map, Value};

use super::manifest::read_allocation_constraints;
use super::types::RestoreConstraints;
use crate::constants::MAX_REPLICATION_FACTOR;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct RestorePlacement {
    pub replication_factor: Option<u64>,
    pub constraints: Option<RestoreConstraints>,
}

fn is_absent(value: Option<&Value>) -> bool {
    matches!(value, None | Some(Value::Null))
}

pub fn read_restore_placement(request: &Map) -> Result<RestorePlacement, String> {
    let replication_factor = match request.get("replicationFactor") {
        found if is_absent(found) => None,
        Some(Value::Number(factor))
            if factor.fract() == 0.0 && (0.0..=MAX_REPLICATION_FACTOR).contains(factor) =>
        {
            Some(*factor as u64)
        }
        _ => {
            return Err(format!(
                "\"replicationFactor\" must be an integer from 0 to {MAX_REPLICATION_FACTOR}"
            ));
        }
    };
    let constraints = match request.get("constraints") {
        None | Some(Value::Null) => None,
        Some(raw) => {
            let Some(read) = read_allocation_constraints(raw) else {
                return Err("\"constraints\" must hold \"zoneAwareness\" as a boolean, \"zoneAttribute\" as a non-empty string, and \"maxShardsPerNode\" as a positive integer, or leave any of them out".to_string());
            };
            Some(RestoreConstraints {
                zone_awareness: read.zone_awareness,
                zone_attribute: read.zone_attribute,
                max_shards_per_node: read.max_shards_per_node.map(|shards| shards as u64),
            })
        }
    };
    Ok(RestorePlacement {
        replication_factor,
        constraints,
    })
}
