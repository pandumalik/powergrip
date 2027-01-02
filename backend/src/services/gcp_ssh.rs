use aes_gcm::aead::{rand_core::RngCore, OsRng};
use chrono::{DateTime, Utc};
use futures_util::{Sink, SinkExt, Stream, StreamExt};
use reqwest::Url;
use russh::keys::ssh_key::private::Ed25519Keypair;
use russh::keys::{PrivateKey, PublicKey};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream, ReadHalf, WriteHalf};
use tokio::sync::watch;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};

use super::gcp_discovery::{is_valid_gcp_project_id, send_json};
use crate::error::AppError;
use crate::models::GcpInstance;

pub const LOGIN_USER: &str = "powergrip";

const COMPUTE_API: &str = "https://compute.googleapis.com/compute/v1";
const TUNNEL_API: &str = "wss://tunnel.cloudproxy.app/v4/connect";
const TUNNEL_PROTOCOL: &str = "relay.tunnel.cloudproxy.app";
const TUNNEL_ORIGIN: &str = "bot:iap-tunneler";
const KEY_LIFETIME_MINUTES: i64 = 5;
const METADATA_ATTEMPTS: usize = 3;

const CONNECTED: u16 = 1;
const DATA: u16 = 4;
const ACK: u16 = 7;
const MAX_DATA: usize = 16384;
const ACK_AFTER: u64 = 2 * MAX_DATA as u64;
const PIPE_BYTES: usize = 64 * 1024;

pub struct Vm<'a> {
    http: &'a reqwest::Client,
    instance: &'a GcpInstance,
    url: String,
    token: &'a str,
    name: String,
}

pub fn is_valid_instance(instance: &GcpInstance) -> bool {
    let is_zone = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-';
    is_valid_gcp_project_id(&instance.project_id)
        && !instance.zone.is_empty()
        && instance.zone.chars().all(is_zone)
        && instance.instance_id.parse::<u64>().is_ok()
}

pub fn new_key() -> PrivateKey {
    let mut seed = [0; 32];
    OsRng.fill_bytes(&mut seed);
    PrivateKey::from(Ed25519Keypair::from_seed(&seed))
}

impl<'a> Vm<'a> {
    pub async fn find(
        http: &'a reqwest::Client,
        instance: &'a GcpInstance,
        token: &'a str,
    ) -> Result<Self, AppError> {
        let mut vm = Self {
            http,
            instance,
            url: format!(
                "{COMPUTE_API}/projects/{}/zones/{}/instances/{}",
                instance.project_id, instance.zone, instance.instance_id
            ),
            token,
            name: String::new(),
        };
        let details = vm.details().await?;
        vm.name = details["name"].as_str().unwrap_or_default().to_string();
        Ok(vm)
    }

    async fn call(&self, request: reqwest::RequestBuilder) -> Result<Value, AppError> {
        send_json(request.bearer_auth(self.token), "Google Compute Engine")
            .await
            .map_err(AppError::ServiceUnavailable)
    }

    async fn details(&self) -> Result<Value, AppError> {
        self.call(self.http.get(&self.url)).await
    }

    pub async fn allow_key(&self, key: &PublicKey) -> Result<(), AppError> {
        let key = key
            .to_openssh()
            .map_err(|e| AppError::Internal(format!("Unreadable SSH key: {e}")))?;
        let mut attempt = 1;
        loop {
            let details = self.details().await?;
            check_ready(&details)?;
            let metadata = with_key(&details["metadata"], &key, Utc::now());
            let request = self
                .http
                .post(format!("{}/setMetadata", self.url))
                .json(&metadata);
            match self.call(request).await {
                Err(AppError::ServiceUnavailable(reason))
                    if reason.contains("(412") && attempt < METADATA_ATTEMPTS =>
                {
                    attempt += 1;
                }
                result => return result.map(|_| ()),
            }
        }
    }

    pub async fn open_tunnel(&self) -> Result<DuplexStream, AppError> {
        let url = Url::parse_with_params(
            TUNNEL_API,
            [
                ("project", self.instance.project_id.as_str()),
                ("zone", &self.instance.zone),
                ("instance", &self.name),
                ("interface", "nic0"),
                ("port", "22"),
                ("newWebsocket", "True"),
            ],
        )
        .map_err(|e| AppError::Internal(format!("Invalid tunnel address: {e}")))?;
        connect_tunnel(url.as_str(), self.token)
            .await
            .map_err(AppError::ServiceUnavailable)
    }
}

fn check_ready(details: &Value) -> Result<(), AppError> {
    let status = details["status"].as_str().unwrap_or("UNKNOWN");
    if status != "RUNNING" {
        return Err(AppError::ServiceUnavailable(format!(
            "The VM is not running. Google Cloud reports {status}."
        )));
    }
    let uses_os_login = metadata_items(&details["metadata"]).iter().any(|item| {
        item["key"] == "enable-oslogin"
            && item["value"]
                .as_str()
                .is_some_and(|v| v.eq_ignore_ascii_case("true"))
    });
    if uses_os_login {
        return Err(AppError::ServiceUnavailable(
            "This VM uses OS Login, which PowerGrip does not support.".to_string(),
        ));
    }
    Ok(())
}

fn metadata_items(metadata: &Value) -> &[Value] {
    metadata["items"].as_array().map_or(&[], Vec::as_slice)
}

fn with_key(metadata: &Value, key: &str, now: DateTime<Utc>) -> Value {
    let expires = (now + chrono::Duration::minutes(KEY_LIFETIME_MINUTES))
        .format("%Y-%m-%dT%H:%M:%S+0000")
        .to_string();
    let options = json!({ "userName": LOGIN_USER, "expireOn": expires });
    let entry = format!("{LOGIN_USER}:{key} google-ssh {options}");
    let (ssh_keys, mut items): (Vec<Value>, Vec<Value>) = metadata_items(metadata)
        .iter()
        .cloned()
        .partition(|item| item["key"] == "ssh-keys");
    let keys = ssh_keys
        .iter()
        .filter_map(|item| item["value"].as_str())
        .flat_map(str::lines)
        .filter(|line| !is_expired_login_key(line, now))
        .chain([entry.as_str()])
        .collect::<Vec<_>>()
        .join("\n");
    items.push(json!({ "key": "ssh-keys", "value": keys }));
    json!({ "fingerprint": metadata["fingerprint"], "items": items })
}

fn is_expired_login_key(line: &str, now: DateTime<Utc>) -> bool {
    line.strip_prefix(LOGIN_USER)
        .and_then(|rest| rest.strip_prefix(':'))
        .and_then(|rest| rest.split_once(" google-ssh "))
        .and_then(|(_, options)| serde_json::from_str::<Value>(options).ok())
        .and_then(|options| {
            DateTime::parse_from_str(options["expireOn"].as_str()?, "%Y-%m-%dT%H:%M:%S%z").ok()
        })
        .is_some_and(|expires| expires < now)
}

async fn connect_tunnel(url: &str, token: &str) -> Result<DuplexStream, String> {
    let unreachable = |e: WsError| {
        match e {
        WsError::Http(response) => format!(
            "Google's IAP tunnel refused the connection ({}). Your Google account needs the role IAP-secured Tunnel User.",
            response.status()
        ),
        e => format!("Could not reach Google's IAP tunnel: {e}"),
    }
    };
    let mut request = url.into_client_request().map_err(unreachable)?;
    let authorization = HeaderValue::from_str(&format!("Bearer {token}"))
        .map_err(|_| "The Google sign-in is unusable.".to_string())?;
    let headers = request.headers_mut();
    headers.insert("Authorization", authorization);
    headers.insert("Origin", HeaderValue::from_static(TUNNEL_ORIGIN));
    headers.insert("User-Agent", HeaderValue::from_static("powergrip"));
    headers.insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_static(TUNNEL_PROTOCOL),
    );
    let (socket, _) = tokio_tungstenite::connect_async(request)
        .await
        .map_err(unreachable)?;
    let (to_google, mut from_google) = socket.split();

    loop {
        match from_google.next().await {
            Some(Ok(Message::Binary(frame))) if tag_of(&frame) == Some(CONNECTED) => break,
            Some(Ok(Message::Close(Some(close)))) => {
                return Err(refusal(close.code.into(), &close.reason));
            }
            Some(Ok(Message::Close(None)) | Err(_)) | None => {
                return Err("Google's IAP tunnel closed the connection.".to_string());
            }
            Some(Ok(_)) => {}
        }
    }

    let (ours, theirs) = tokio::io::duplex(PIPE_BYTES);
    let (from_ssh, to_ssh) = tokio::io::split(ours);
    let (received, to_confirm) = watch::channel(0);
    tokio::spawn(async move {
        tokio::select! {
            () = send_to_google(from_ssh, to_google, to_confirm) => {}
            () = receive_from_google(from_google, to_ssh, received) => {}
        }
    });
    Ok(theirs)
}

fn refusal(code: u16, reason: &str) -> String {
    match code {
        4003 => "Google's IAP tunnel cannot reach port 22 on the VM. A firewall rule must allow 35.235.240.0/20.".to_string(),
        4033 => "Google's IAP tunnel refused your Google account. It needs the role IAP-secured Tunnel User.".to_string(),
        _ => format!("Google's IAP tunnel refused the connection ({code} {reason})."),
    }
}

async fn send_to_google(
    mut from_ssh: ReadHalf<DuplexStream>,
    mut to_google: impl Sink<Message> + Unpin,
    mut to_confirm: watch::Receiver<u64>,
) {
    let mut buffer = vec![0; MAX_DATA];
    loop {
        let frame = tokio::select! {
            read = from_ssh.read(&mut buffer) => match read {
                Ok(length) if length > 0 => data_frame(&buffer[..length]),
                _ => break,
            },
            changed = to_confirm.changed() => match changed {
                Ok(()) => ack_frame(*to_confirm.borrow_and_update()),
                Err(_) => break,
            },
        };
        if to_google.send(Message::Binary(frame)).await.is_err() {
            break;
        }
    }
    let _ = to_google.close().await;
}

async fn receive_from_google(
    mut from_google: impl Stream<Item = Result<Message, WsError>> + Unpin,
    mut to_ssh: WriteHalf<DuplexStream>,
    received: watch::Sender<u64>,
) {
    let mut total = 0;
    while let Some(Ok(message)) = from_google.next().await {
        let Message::Binary(frame) = message else {
            continue;
        };
        if tag_of(&frame) != Some(DATA) {
            continue;
        }
        let Some(data) = data_of(&frame) else {
            tracing::warn!("Google's IAP tunnel sent an incomplete frame");
            return;
        };
        if to_ssh.write_all(data).await.is_err() {
            return;
        }
        total += data.len() as u64;
        if total - *received.borrow() > ACK_AFTER {
            received.send_replace(total);
        }
    }
}

fn tag_of(frame: &[u8]) -> Option<u16> {
    frame.first_chunk().copied().map(u16::from_be_bytes)
}

fn data_of(frame: &[u8]) -> Option<&[u8]> {
    let (length, data) = frame.get(2..)?.split_first_chunk()?;
    data.get(..u32::from_be_bytes(*length) as usize)
}

fn data_frame(data: &[u8]) -> Vec<u8> {
    let length = (data.len() as u32).to_be_bytes();
    [&DATA.to_be_bytes()[..], &length, data].concat()
}

fn ack_frame(received: u64) -> Vec<u8> {
    [&ACK.to_be_bytes()[..], &received.to_be_bytes()].concat()
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
    use tokio_tungstenite::tungstenite::protocol::CloseFrame;

    #[test]
    fn a_new_key_keeps_all_other_metadata() {
        let now = DateTime::parse_from_rfc3339("2027-01-02T10:00:00Z")
            .unwrap()
            .to_utc();
        let kept = "ana:ssh-rsa AAA ana\npowergrip:ssh-rsa BBB permanent\npowergrip:ssh-ed25519 CCC google-ssh {\"userName\":\"powergrip\",\"expireOn\":\"2027-01-02T10:01:00+0000\"}";
        let expired = "powergrip:ssh-ed25519 DDD google-ssh {\"userName\":\"powergrip\",\"expireOn\":\"2027-01-02T09:59:00+0000\"}";
        let others_expired = "ana:ssh-rsa EEE google-ssh {\"userName\":\"ana\",\"expireOn\":\"2020-01-02T09:59:00+0000\"}";
        let startup = json!({ "key": "startup-script", "value": "echo hi" });
        let metadata = json!({
            "kind": "compute#metadata",
            "fingerprint": "abc=",
            "items": [
                { "key": "ssh-keys", "value": format!("{kept}\n{expired}\n{others_expired}") },
                startup,
            ],
        });

        let changed = with_key(&metadata, "ssh-ed25519 NEW", now);
        assert_eq!(changed["fingerprint"], "abc=");
        assert_eq!(changed["items"][0], startup);
        assert_eq!(
            changed["items"][1]["value"].as_str().unwrap(),
            format!("{kept}\n{others_expired}\npowergrip:ssh-ed25519 NEW google-ssh {{\"expireOn\":\"2027-01-02T10:05:00+0000\",\"userName\":\"powergrip\"}}")
        );
        let empty = with_key(&json!({ "fingerprint": "x" }), "ssh-ed25519 NEW", now);
        assert_eq!(empty["items"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn instance_details_cannot_change_the_address() {
        let instance = |project: &str, zone: &str, id: &str| GcpInstance {
            project_id: project.to_string(),
            zone: zone.to_string(),
            instance_id: id.to_string(),
        };
        let valid = ("my-project", "asia-southeast2-a", "42");
        assert!(is_valid_instance(&instance(valid.0, valid.1, valid.2)));
        assert!(!is_valid_instance(&instance("a/b", valid.1, valid.2)));
        assert!(!is_valid_instance(&instance(valid.0, "a/../b", valid.2)));
        assert!(!is_valid_instance(&instance(valid.0, "", valid.2)));
        assert!(!is_valid_instance(&instance(valid.0, valid.1, "42?x=1")));
    }

    #[test]
    fn a_stopped_vm_and_os_login_are_refused() {
        let vm = |status: &str, os_login: &str| {
            json!({
                "status": status,
                "metadata": { "items": [{ "key": "enable-oslogin", "value": os_login }] },
            })
        };
        assert!(check_ready(&vm("RUNNING", "FALSE")).is_ok());
        assert!(check_ready(&vm("TERMINATED", "FALSE")).is_err());
        assert!(check_ready(&vm("RUNNING", "TRUE")).is_err());
    }

    async fn fake_google(refuse_with: Option<u16>) -> (String, tokio::task::JoinHandle<u64>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            #[allow(clippy::result_large_err)]
            let check = |request: &Request, mut response: Response| {
                assert_eq!(request.headers()["Authorization"], "Bearer secret");
                assert_eq!(request.headers()["Origin"], TUNNEL_ORIGIN);
                let protocol = request.headers()["Sec-WebSocket-Protocol"].clone();
                response
                    .headers_mut()
                    .insert("Sec-WebSocket-Protocol", protocol);
                Ok(response)
            };
            let mut socket = tokio_tungstenite::accept_hdr_async(stream, check)
                .await
                .unwrap();
            if let Some(code) = refuse_with {
                let close = CloseFrame {
                    code: code.into(),
                    reason: "no".into(),
                };
                socket.close(Some(close)).await.unwrap();
                return 0;
            }
            let connected = [&CONNECTED.to_be_bytes()[..], &3u32.to_be_bytes(), b"sid"].concat();
            socket.send(Message::Binary(connected)).await.unwrap();
            let mut confirmed = 0;
            while let Some(Ok(message)) = socket.next().await {
                let Message::Binary(frame) = message else {
                    continue;
                };
                if tag_of(&frame) == Some(ACK) {
                    confirmed = u64::from_be_bytes(frame[2..].try_into().unwrap());
                } else {
                    assert!(data_of(&frame).unwrap().len() <= MAX_DATA);
                    socket.send(Message::Binary(frame)).await.unwrap();
                }
            }
            confirmed
        });
        (url, server)
    }

    #[tokio::test]
    async fn the_tunnel_carries_bytes_both_ways_and_confirms_them() {
        let (url, google) = fake_google(None).await;
        let tunnel = connect_tunnel(&url, "secret").await.unwrap();
        let sent: Vec<u8> = (0..200_000u32).map(|i| i as u8).collect();
        let (mut reader, mut writer) = tokio::io::split(tunnel);
        let mut echoed = vec![0; sent.len()];
        let (written, read) = tokio::join!(writer.write_all(&sent), reader.read_exact(&mut echoed));
        written.unwrap();
        read.unwrap();
        assert!(echoed == sent);
        tokio::time::sleep(Duration::from_millis(200)).await;
        drop((reader, writer));
        let confirmed = google.await.unwrap();
        assert!(confirmed + ACK_AFTER >= sent.len() as u64, "{confirmed}");
    }

    #[tokio::test]
    async fn a_refused_tunnel_says_what_to_fix() {
        for (code, hint) in [(4003, "35.235.240.0/20"), (4033, "IAP-secured Tunnel User")] {
            let (url, _google) = fake_google(Some(code)).await;
            let reason = connect_tunnel(&url, "secret").await.unwrap_err();
            assert!(reason.contains(hint), "{reason}");
        }
    }
}
