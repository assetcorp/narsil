use crate::value::{Map, Value};

#[derive(Debug, Clone, PartialEq)]
pub enum Scalar {
    Number(f64),
    Text(String),
    Boolean(bool),
}

impl From<Scalar> for Value {
    fn from(scalar: Scalar) -> Value {
        match scalar {
            Scalar::Number(number) => Value::Number(number),
            Scalar::Text(text) => Value::String(text),
            Scalar::Boolean(flag) => Value::Bool(flag),
        }
    }
}

impl From<f64> for Scalar {
    fn from(number: f64) -> Scalar {
        Scalar::Number(number)
    }
}

impl From<i64> for Scalar {
    fn from(number: i64) -> Scalar {
        Scalar::Number(number as f64)
    }
}

impl From<i32> for Scalar {
    fn from(number: i32) -> Scalar {
        Scalar::Number(f64::from(number))
    }
}

impl From<&str> for Scalar {
    fn from(text: &str) -> Scalar {
        Scalar::Text(text.to_string())
    }
}

impl From<String> for Scalar {
    fn from(text: String) -> Scalar {
        Scalar::Text(text)
    }
}

impl From<bool> for Scalar {
    fn from(flag: bool) -> Scalar {
        Scalar::Boolean(flag)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tolerance {
    Zero,
    One,
    Two,
    Auto,
}

impl From<Tolerance> for Value {
    fn from(tolerance: Tolerance) -> Value {
        match tolerance {
            Tolerance::Zero => Value::Number(0.0),
            Tolerance::One => Value::Number(1.0),
            Tolerance::Two => Value::Number(2.0),
            Tolerance::Auto => Value::String("auto".to_string()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DistanceUnit {
    Kilometres,
    Miles,
    Metres,
}

impl DistanceUnit {
    pub fn as_str(self) -> &'static str {
        match self {
            DistanceUnit::Kilometres => "km",
            DistanceUnit::Miles => "mi",
            DistanceUnit::Metres => "m",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct GeoRadius {
    map: Map,
}

impl GeoRadius {
    pub fn new(lat: f64, lon: f64, distance: f64, unit: DistanceUnit) -> GeoRadius {
        let mut map = Map::new();
        map.insert("lat", Value::Number(lat));
        map.insert("lon", Value::Number(lon));
        map.insert("distance", Value::Number(distance));
        map.insert("unit", Value::String(unit.as_str().to_string()));
        GeoRadius { map }
    }

    pub fn outside(mut self, outside: bool) -> GeoRadius {
        self.map.insert("inside", Value::Bool(!outside));
        self
    }

    pub fn high_precision(mut self, high_precision: bool) -> GeoRadius {
        self.map
            .insert("highPrecision", Value::Bool(high_precision));
        self
    }

    pub(super) fn into_map(self) -> Map {
        self.map
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct GeoPolygon {
    map: Map,
}

impl GeoPolygon {
    pub fn new(points: impl IntoIterator<Item = (f64, f64)>) -> GeoPolygon {
        let ring: Vec<Value> = points
            .into_iter()
            .map(|(lat, lon)| {
                let mut point = Map::new();
                point.insert("lat", Value::Number(lat));
                point.insert("lon", Value::Number(lon));
                Value::Object(point)
            })
            .collect();
        let mut map = Map::new();
        map.insert("points", Value::Array(ring));
        GeoPolygon { map }
    }

    pub fn outside(mut self, outside: bool) -> GeoPolygon {
        self.map.insert("inside", Value::Bool(!outside));
        self
    }

    pub(super) fn into_map(self) -> Map {
        self.map
    }
}
