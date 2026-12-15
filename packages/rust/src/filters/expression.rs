use super::operands::{GeoPolygon, GeoRadius, Scalar, Tolerance};
use crate::value::{Map, Value};

#[derive(Debug, Clone, PartialEq)]
pub struct Filter {
    value: Value,
}

impl Default for Filter {
    fn default() -> Filter {
        Filter {
            value: Value::Object(Map::new()),
        }
    }
}

impl Filter {
    pub fn new() -> Filter {
        Filter::default()
    }

    pub fn field(path: impl Into<String>, tests: FieldTests) -> Filter {
        Filter::new().with_field(path, tests)
    }

    pub fn with_field(self, path: impl Into<String>, tests: FieldTests) -> Filter {
        let mut fields = match &self.value {
            Value::Object(expression) => match expression.get("fields") {
                Some(Value::Object(fields)) => fields.clone(),
                _ => Map::new(),
            },
            _ => Map::new(),
        };
        fields.insert(path, Value::Object(tests.into_map()));
        self.with_key("fields", Value::Object(fields))
    }

    pub fn all(filters: impl IntoIterator<Item = Filter>) -> Filter {
        Filter::new().with_clause("and", filters)
    }

    pub fn any(filters: impl IntoIterator<Item = Filter>) -> Filter {
        Filter::new().with_clause("or", filters)
    }

    pub fn negate(filter: Filter) -> Filter {
        Filter::new().with_key("not", filter.into_value())
    }

    pub fn from_value(value: Value) -> Filter {
        Filter { value }
    }

    pub fn to_value(&self) -> Value {
        self.value.clone()
    }

    pub fn into_value(self) -> Value {
        self.value
    }

    fn with_key(self, key: &str, value: Value) -> Filter {
        let mut expression = match self.value {
            Value::Object(expression) => expression,
            _ => Map::new(),
        };
        expression.insert(key, value);
        Filter {
            value: Value::Object(expression),
        }
    }

    fn with_clause(self, clause: &str, filters: impl IntoIterator<Item = Filter>) -> Filter {
        let listed: Vec<Value> = filters.into_iter().map(Filter::into_value).collect();
        self.with_key(clause, Value::Array(listed))
    }
}

impl From<Filter> for Value {
    fn from(filter: Filter) -> Value {
        filter.into_value()
    }
}

impl From<Value> for Filter {
    fn from(value: Value) -> Filter {
        Filter::from_value(value)
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct FieldTests {
    map: Map,
}

fn texts_value<T: Into<String>>(texts: impl IntoIterator<Item = T>) -> Value {
    Value::Array(
        texts
            .into_iter()
            .map(|text| Value::String(text.into()))
            .collect(),
    )
}

fn scalars_value<T: Into<Scalar>>(values: impl IntoIterator<Item = T>) -> Value {
    Value::Array(
        values
            .into_iter()
            .map(|value| Value::from(value.into()))
            .collect(),
    )
}

impl FieldTests {
    pub fn new() -> FieldTests {
        FieldTests::default()
    }

    fn with(mut self, operator: &str, operand: Value) -> FieldTests {
        self.map.insert(operator, operand);
        self
    }

    fn into_map(self) -> Map {
        self.map
    }

    pub fn eq(self, value: impl Into<Scalar>) -> FieldTests {
        self.with("eq", value.into().into())
    }

    pub fn ne(self, value: impl Into<Scalar>) -> FieldTests {
        self.with("ne", value.into().into())
    }

    pub fn gt(self, bound: impl Into<Scalar>) -> FieldTests {
        self.with("gt", bound.into().into())
    }

    pub fn gte(self, bound: impl Into<Scalar>) -> FieldTests {
        self.with("gte", bound.into().into())
    }

    pub fn lt(self, bound: impl Into<Scalar>) -> FieldTests {
        self.with("lt", bound.into().into())
    }

    pub fn lte(self, bound: impl Into<Scalar>) -> FieldTests {
        self.with("lte", bound.into().into())
    }

    pub fn between(self, low: impl Into<Scalar>, high: impl Into<Scalar>) -> FieldTests {
        let bounds = Value::Array(vec![low.into().into(), high.into().into()]);
        self.with("between", bounds)
    }

    pub fn is_in<T: Into<String>>(self, texts: impl IntoIterator<Item = T>) -> FieldTests {
        self.with("in", texts_value(texts))
    }

    pub fn not_in<T: Into<String>>(self, texts: impl IntoIterator<Item = T>) -> FieldTests {
        self.with("nin", texts_value(texts))
    }

    pub fn starts_with(self, text: impl Into<String>) -> FieldTests {
        self.with("startsWith", Value::String(text.into()))
    }

    pub fn ends_with(self, text: impl Into<String>) -> FieldTests {
        self.with("endsWith", Value::String(text.into()))
    }

    pub fn contains(self, text: impl Into<String>) -> FieldTests {
        self.with("contains", Value::String(text.into()))
    }

    pub fn wildcard(self, pattern: impl Into<String>) -> FieldTests {
        self.with("wildcard", Value::String(pattern.into()))
    }

    pub fn regex(self, pattern: impl Into<String>) -> FieldTests {
        self.with("regex", Value::String(pattern.into()))
    }

    pub fn case_fold(self, case_fold: bool) -> FieldTests {
        self.with("caseFold", Value::Bool(case_fold))
    }

    pub fn tolerance(self, tolerance: Tolerance) -> FieldTests {
        self.with("tolerance", tolerance.into())
    }

    pub fn contains_all<T: Into<Scalar>>(self, values: impl IntoIterator<Item = T>) -> FieldTests {
        self.with("containsAll", scalars_value(values))
    }

    pub fn matches_any<T: Into<Scalar>>(self, values: impl IntoIterator<Item = T>) -> FieldTests {
        self.with("matchesAny", scalars_value(values))
    }

    pub fn size(self, comparison: FieldTests) -> FieldTests {
        self.with("size", Value::Object(comparison.into_map()))
    }

    pub fn exists(self) -> FieldTests {
        self.with("exists", Value::Bool(true))
    }

    pub fn not_exists(self) -> FieldTests {
        self.with("notExists", Value::Bool(true))
    }

    pub fn is_empty(self) -> FieldTests {
        self.with("isEmpty", Value::Bool(true))
    }

    pub fn is_not_empty(self) -> FieldTests {
        self.with("isNotEmpty", Value::Bool(true))
    }

    pub fn radius(self, circle: GeoRadius) -> FieldTests {
        self.with("radius", Value::Object(circle.into_map()))
    }

    pub fn polygon(self, polygon: GeoPolygon) -> FieldTests {
        self.with("polygon", Value::Object(polygon.into_map()))
    }
}
