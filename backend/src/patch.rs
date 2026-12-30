use serde::{Deserialize, Deserializer};

/// A field in a partial update that distinguishes "omitted" from an explicit `null`.
///
/// Use with `#[serde(default)]`: an omitted key leaves the column unchanged, `null`
/// clears it, and a value sets it. In SQL bind `is_set()` and `value()` as
/// `col = CASE WHEN $n THEN $m ELSE col END`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum Patch<T> {
    #[default]
    Missing,
    Null,
    Value(T),
}

impl<T> Patch<T> {
    pub fn is_set(&self) -> bool {
        !matches!(self, Patch::Missing)
    }

    pub fn value(self) -> Option<T> {
        match self {
            Patch::Value(v) => Some(v),
            _ => None,
        }
    }

    pub fn as_ref(&self) -> Patch<&T> {
        match self {
            Patch::Missing => Patch::Missing,
            Patch::Null => Patch::Null,
            Patch::Value(v) => Patch::Value(v),
        }
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Patch<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(match Option::<T>::deserialize(d)? {
            Some(v) => Patch::Value(v),
            None => Patch::Null,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::Patch;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Sample {
        #[serde(default)]
        field: Patch<String>,
    }

    #[test]
    fn distinguishes_missing_null_and_value() {
        let missing: Sample = serde_json::from_str("{}").unwrap();
        assert_eq!(missing.field, Patch::Missing);
        assert!(!missing.field.is_set());
        assert_eq!(missing.field.value(), None);

        let cleared: Sample = serde_json::from_str(r#"{"field": null}"#).unwrap();
        assert_eq!(cleared.field, Patch::Null);
        assert!(cleared.field.is_set());
        assert_eq!(cleared.field.value(), None);

        let set: Sample = serde_json::from_str(r#"{"field": "hello"}"#).unwrap();
        assert!(set.field.is_set());
        assert_eq!(
            set.field.as_ref().value().map(String::as_str),
            Some("hello")
        );
        assert_eq!(set.field.value(), Some("hello".to_string()));
    }
}
