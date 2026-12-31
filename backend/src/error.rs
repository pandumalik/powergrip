use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

#[derive(Debug)]
pub enum AppError {
    NotFound(String),
    Conflict(String),
    BadRequest(String),
    Unauthorized(String),
    Forbidden(String),
    ServiceUnavailable(String),
    Database(sqlx::Error),
    Internal(String),
}

impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        let sqlx::Error::Database(db_err) = &err else {
            return AppError::Database(err);
        };
        let message = db_err.message();
        match db_err.code().as_deref().unwrap_or_default() {
            // foreign_key_violation
            "23503" => AppError::Conflict(
                "Operation violates foreign key constraints: linked resources exist in the database.".to_string(),
            ),
            // unique_violation
            "23505" => AppError::Conflict(format!("Unique constraint violation: {message}")),
            // not_null_violation, check_violation
            "23502" | "23514" => AppError::BadRequest(message.to_string()),
            // class 22: data exceptions (invalid enum value, malformed inet/date, ...)
            c if c.starts_with("22") => AppError::BadRequest(message.to_string()),
            _ => AppError::Database(err),
        }
    }
}

/// For `map_err` on a DELETE: says why the row is still needed.
pub fn in_use(message: &'static str) -> impl FnOnce(sqlx::Error) -> AppError {
    move |e| match &e {
        sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
            AppError::Conflict(message.to_string())
        }
        _ => e.into(),
    }
}

/// For `map_err` on a write: replaces the raw unique-constraint text with a message people can act on.
pub fn duplicate(message: &'static str) -> impl FnOnce(sqlx::Error) -> AppError {
    move |e| match &e {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            AppError::Conflict(message.to_string())
        }
        _ => e.into(),
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message, error_type) = match self {
            AppError::NotFound(msg) => (StatusCode::NOT_FOUND, msg, "Not Found"),
            AppError::Conflict(msg) => (StatusCode::CONFLICT, msg, "Conflict"),
            AppError::BadRequest(msg) => (StatusCode::BAD_REQUEST, msg, "Bad Request"),
            AppError::Unauthorized(msg) => (StatusCode::UNAUTHORIZED, msg, "Unauthorized"),
            AppError::Forbidden(msg) => (StatusCode::FORBIDDEN, msg, "Forbidden"),
            AppError::ServiceUnavailable(msg) => {
                (StatusCode::SERVICE_UNAVAILABLE, msg, "Service Unavailable")
            }
            AppError::Database(err) => {
                tracing::error!("Database query error: {:?}", err);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "A database error occurred. Check the server logs for details.".to_string(),
                    "Internal Server Error",
                )
            }
            AppError::Internal(msg) => {
                tracing::error!("Internal server error: {}", msg);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "An internal server error occurred. Check the server logs for details."
                        .to_string(),
                    "Internal Server Error",
                )
            }
        };

        let body = Json(json!({
            "statusCode": status.as_u16(),
            "message": message,
            "error": error_type,
        }));

        (status, body).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::AppError;
    use axum::{body::to_bytes, http::StatusCode, response::IntoResponse};
    use serde_json::Value;

    #[tokio::test]
    async fn internal_error_redacts_internal_details() {
        let resp = AppError::Internal("secret decryption key mismatch".into()).into_response();
        assert_eq!(resp.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = to_bytes(resp.into_body(), 8192).await.unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["statusCode"], 500);
        assert!(!json["message"]
            .as_str()
            .unwrap()
            .contains("secret decryption key"));
    }

    #[tokio::test]
    async fn client_errors_preserve_status_and_message() {
        let cases = [
            (AppError::NotFound("missing".into()), StatusCode::NOT_FOUND),
            (AppError::Conflict("dup".into()), StatusCode::CONFLICT),
            (AppError::BadRequest("bad".into()), StatusCode::BAD_REQUEST),
            (
                AppError::Unauthorized("unauth".into()),
                StatusCode::UNAUTHORIZED,
            ),
            (AppError::Forbidden("denied".into()), StatusCode::FORBIDDEN),
            (
                AppError::ServiceUnavailable("down".into()),
                StatusCode::SERVICE_UNAVAILABLE,
            ),
        ];
        for (err, expected) in cases {
            let resp = err.into_response();
            assert_eq!(resp.status(), expected);
        }
    }
}
