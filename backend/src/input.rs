use uuid::Uuid;

use crate::error::AppError;

pub fn required(value: &str, field: &str) -> Result<String, AppError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::BadRequest(format!("{field} is required.")));
    }
    Ok(trimmed.to_string())
}

pub fn required_if_sent(value: Option<String>, field: &str) -> Result<Option<String>, AppError> {
    value.map(|v| required(&v, field)).transpose()
}

pub fn non_blank(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn email(raw: &str, field: &str) -> Result<String, AppError> {
    let email = raw.trim();
    let valid = email.split_once('@').is_some_and(|(local, domain)| {
        !local.is_empty() && domain.contains('.') && !domain.contains('@')
    }) && !email.chars().any(char::is_whitespace);
    if !valid {
        return Err(AppError::BadRequest(format!(
            "{field} must be a valid email address."
        )));
    }
    Ok(email.to_string())
}

pub fn generated_code(prefix: &str) -> String {
    let id = Uuid::new_v4().simple().to_string();
    format!("{prefix}-{}", id[..8].to_uppercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_fields_are_rejected_or_missing() {
        assert_eq!(required(" Ana ", "name").unwrap(), "Ana");
        assert!(required("  ", "name").is_err());
        assert_eq!(required_if_sent(None, "name").unwrap(), None);
        assert!(required_if_sent(Some(" ".into()), "name").is_err());
        assert_eq!(non_blank(Some(" x ".into())).as_deref(), Some("x"));
        assert_eq!(non_blank(Some("  ".into())), None);
    }

    #[test]
    fn validates_email_format() {
        assert_eq!(
            email("  Alice@Example.COM ", "email").unwrap(),
            "Alice@Example.COM"
        );
        for bad in [
            "not-an-email",
            "@example.com",
            "alice@localhost",
            "alice smith@example.com",
            "alice@bob@example.com",
        ] {
            assert!(email(bad, "email").is_err(), "{bad}");
        }
    }
}
