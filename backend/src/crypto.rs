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
            let s = stored
                .get(k)
                .and_then(|v| v.as_str())
                .ok_or("Malformed encrypted credential")?;
            B64.decode(s)
                .map_err(|_| "Malformed encrypted credential".to_string())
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

#[cfg(test)]
mod tests {
    use super::CredentialCipher;
    use serde_json::json;

    #[test]
    fn round_trips_and_uses_fresh_nonce() {
        let cipher = CredentialCipher::new(&[0x11; 32]);
        let secret = json!({ "type": "service_account", "private_key": "-----BEGIN KEY-----" });

        let enc1 = cipher.encrypt(&secret).unwrap();
        let enc2 = cipher.encrypt(&secret).unwrap();
        assert!(CredentialCipher::is_encrypted(&enc1));
        assert_ne!(enc1["nonce"], enc2["nonce"]);
        assert_ne!(enc1["ct"], enc2["ct"]);
        assert_eq!(cipher.decrypt(&enc1).unwrap(), secret);
        assert_eq!(cipher.decrypt(&enc2).unwrap(), secret);
    }

    #[test]
    fn rejects_wrong_key_and_tampered_ciphertext() {
        let c1 = CredentialCipher::new(&[0x22; 32]);
        let c2 = CredentialCipher::new(&[0x33; 32]);
        let enc = c1.encrypt(&json!({ "k": "v" })).unwrap();

        assert!(c2.decrypt(&enc).is_err());

        let mut tampered = enc.clone();
        tampered["ct"] = json!("AAAA");
        assert!(c1.decrypt(&tampered).is_err());

        let bad_nonce = json!({ "enc": "v1", "nonce": "AAAA", "ct": enc["ct"] });
        assert!(c1.decrypt(&bad_nonce).is_err());
    }

    #[test]
    fn passes_legacy_plaintext_through() {
        let cipher = CredentialCipher::new(&[0x44; 32]);
        let plain = json!({ "project_id": "demo-proj" });
        assert!(!CredentialCipher::is_encrypted(&plain));
        assert_eq!(cipher.decrypt(&plain).unwrap(), plain);
    }
}
