use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::{AeadCore, Aes256Gcm, Key, Nonce};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde_json::{json, Value};
use std::sync::Arc;

/// Encrypts cloud credential key blobs at rest.
///
/// Stored form: `{"enc": "v1", "nonce": "<b64>", "ct": "<b64>"}`. Rows written before
/// encryption existed are plain JSON objects; `decrypt` passes those through unchanged.
#[derive(Clone)]
pub struct CredentialCipher {
    cipher: Arc<Aes256Gcm>,
}

impl CredentialCipher {
    pub fn new(key: &[u8; 32]) -> Self {
        Self {
            cipher: Arc::new(Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key))),
        }
    }

    pub fn is_encrypted(blob: &Value) -> bool {
        blob.get("enc").and_then(|v| v.as_str()) == Some("v1")
    }

    pub fn encrypt(&self, blob: &Value) -> Result<Value, String> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let plaintext = serde_json::to_vec(blob).map_err(|e| e.to_string())?;
        let ct = self
            .cipher
            .encrypt(&nonce, plaintext.as_ref())
            .map_err(|_| "Failed to encrypt credential".to_string())?;
        Ok(json!({ "enc": "v1", "nonce": B64.encode(nonce), "ct": B64.encode(ct) }))
    }

    pub fn decrypt(&self, stored: &Value) -> Result<Value, String> {
        if !Self::is_encrypted(stored) {
            return Ok(stored.clone());
        }
        let field = |k: &str| -> Result<Vec<u8>, String> {
            let s = stored.get(k).and_then(|v| v.as_str()).ok_or("Malformed encrypted credential")?;
            B64.decode(s).map_err(|_| "Malformed encrypted credential".to_string())
        };
        let nonce_bytes = field("nonce")?;
        if nonce_bytes.len() != 12 {
            return Err("Malformed encrypted credential".to_string());
        }
        let plaintext = self
            .cipher
            .decrypt(Nonce::from_slice(&nonce_bytes), field("ct")?.as_ref())
            .map_err(|_| {
                "Failed to decrypt credential (was CREDENTIALS_ENCRYPTION_KEY changed?)".to_string()
            })?;
        serde_json::from_slice(&plaintext).map_err(|e| e.to_string())
    }
}
