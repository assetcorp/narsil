use super::{QUERY_SHAPE, Shape, branch_of};
use crate::errors::{Outcome, ServerError};
use narsil::{Map, Value};

fn check(value: &Value, shape: &Shape) -> Outcome<()> {
    match (value, shape) {
        (Value::Object(map), Shape::Object(fields, _)) => members(map, fields)?,
        (Value::Object(map), Shape::Record(item)) => {
            for value in map.values() {
                check(value, item)?;
            }
        }
        (Value::Array(items), Shape::Items(item)) => {
            for value in items {
                check(value, item)?;
            }
        }
        (_, Shape::Either(_, branches)) => {
            if let Some(branch) = branch_of(value, branches) {
                check(value, branch)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn members(params: &Map, fields: &[(&str, Shape)]) -> Outcome<()> {
    for (key, value) in params.iter() {
        let (_, shape) = fields
            .iter()
            .find(|(field, _)| field == key)
            .ok_or_else(|| ServerError::config_invalid(format!("Unknown query option {key}")))?;
        check(value, shape)?;
    }
    Ok(())
}

pub(crate) fn check_options(params: &Map) -> Outcome<()> {
    let Shape::Object(fields, _) = QUERY_SHAPE else {
        return Err(ServerError::internal());
    };
    members(params, fields)
}
