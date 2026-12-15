use crate::error::Result;
use crate::value::{
    Map, write_array_header, write_fields, write_map_header, write_string, write_uint,
};

pub struct PartitionPayload(Vec<u8>);

impl PartitionPayload {
    pub fn new(fields: &Map) -> Result<Self> {
        let mut bytes = Vec::new();
        write_map_header(&mut bytes, fields.len() + 1);
        write_fields(&mut bytes, fields)?;
        write_string(&mut bytes, "partitionIds");
        Ok(Self(bytes))
    }

    pub fn for_partitions(&self, ids: &[u32]) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(self.0.len() + 5 * (1 + ids.len()));
        bytes.extend_from_slice(&self.0);
        write_array_header(&mut bytes, ids.len());
        for &id in ids {
            write_uint(&mut bytes, u64::from(id));
        }
        bytes
    }
}
