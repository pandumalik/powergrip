use std::sync::Arc;
use std::time::Duration;

use russh::client::{self, Handle, Msg};
use russh::keys::{decode_secret_key, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::Channel;
use sqlx::PgPool;
use uuid::Uuid;

use super::gcp_ssh::{self, Vm};
use crate::error::AppError;
use crate::models::{AccessLevel, GcpInstance, SshSecret};
use crate::state::AppState;

const MAX_USERNAME_LENGTH: usize = 32;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const GOOGLE_CLOUD_TIMEOUT: Duration = Duration::from_secs(55);
const KEY_WAITS: [u64; 4] = [4, 6, 10, 15];

pub struct SshTarget {
    pub inventory_id: Uuid,
    pub access_level: AccessLevel,
    pub employee_id: Uuid,
    pub person: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub secret: SshSecret,
    pub google_token: Option<String>,
}

pub struct HostKeyCheck {
    pool: PgPool,
    inventory_id: Uuid,
    access_level: AccessLevel,
}

impl client::Handler for HostKeyCheck {
    type Error = AppError;

    async fn check_server_key(
        &mut self,
        presented: &PublicKeyOrCertificate,
    ) -> Result<bool, AppError> {
        let PublicKeyOrCertificate::PublicKey { key, .. } = presented else {
            return Ok(false);
        };
        let key = key
            .to_openssh()
            .map_err(|e| AppError::Internal(format!("Unreadable SSH host key: {e}")))?;
        let trusted: Option<bool> = sqlx::query_scalar(
            r#"
            UPDATE ssh_accounts SET host_key = COALESCE(host_key, $3)
            WHERE inventory_id = $1 AND access_level = $2
            RETURNING host_key = $3
            "#,
        )
        .bind(self.inventory_id)
        .bind(self.access_level)
        .bind(key)
        .fetch_optional(&self.pool)
        .await?;
        Ok(trusted.unwrap_or(false))
    }
}

impl From<russh::Error> for AppError {
    fn from(err: russh::Error) -> Self {
        tracing::warn!("SSH connection failed: {err}");
        AppError::ServiceUnavailable(
            match err {
                russh::Error::UnknownKey => {
                    "The server's identity changed. An Admin must check it and save its SSH account again."
                }
                _ => "Could not open an SSH session on the server.",
            }
            .to_string(),
        )
    }
}

pub fn validate_private_key(key: &str) -> Result<(), AppError> {
    decode_secret_key(key, None).map(|_| ()).map_err(|_| {
        AppError::BadRequest(
            "The private key cannot be read. Paste an unencrypted OpenSSH or PEM key.".to_string(),
        )
    })
}

pub fn server_username(email: &str) -> String {
    let local_part = email.split('@').next().unwrap_or_default();
    let mut name: String = local_part
        .to_ascii_lowercase()
        .chars()
        .map(|c| match c {
            'a'..='z' | '0'..='9' | '.' | '_' | '-' => c,
            _ => '-',
        })
        .collect();
    if !name.starts_with(|c: char| c.is_ascii_lowercase()) {
        name.insert(0, 'u');
    }
    name.truncate(MAX_USERNAME_LENGTH);
    name
}

fn login_command(username: &str, employee_id: Uuid, level: AccessLevel) -> String {
    let script = include_str!("ssh_login.sh").replace('\r', "");
    let group = level.to_string().to_ascii_lowercase().replace('_', "-");
    format!(
        "as_root=; [ \"$(id -u)\" = 0 ] || as_root=\"sudo -n\"
$as_root true || {{ echo \"PowerGrip: the stored SSH account must be root or have passwordless sudo.\"; exit 1; }}
exec $as_root sh -c '{script}' powergrip {username} powergrip-{employee_id} powergrip-{group}"
    )
}

pub async fn open_shell(
    state: &AppState,
    target: SshTarget,
    cols: u16,
    rows: u16,
) -> Result<(Handle<HostKeyCheck>, Channel<Msg>), AppError> {
    let limit = match target.secret {
        SshSecret::GoogleCloud(_) => GOOGLE_CLOUD_TIMEOUT,
        _ => CONNECT_TIMEOUT,
    };
    tokio::time::timeout(limit, connect(state, target, cols, rows))
        .await
        .map_err(|_| {
            AppError::ServiceUnavailable("The server did not answer in time.".to_string())
        })?
}

fn client_config() -> Arc<client::Config> {
    let mut config = client::Config::default();
    config.keepalive_interval = Some(Duration::from_secs(30));
    config.nodelay = true;
    Arc::new(config)
}

fn host_key_check(pool: &PgPool, target: &SshTarget) -> HostKeyCheck {
    HostKeyCheck {
        pool: pool.clone(),
        inventory_id: target.inventory_id,
        access_level: target.access_level,
    }
}

async fn sign_in_directly(
    pool: &PgPool,
    target: &SshTarget,
) -> Result<Handle<HostKeyCheck>, AppError> {
    let address = (target.host.as_str(), target.port);
    let check = host_key_check(pool, target);
    let mut ssh = client::connect(client_config(), address, check).await?;
    let username = target.username.as_str();
    let signed_in = match &target.secret {
        SshSecret::Password(password) => ssh.authenticate_password(username, password).await?,
        SshSecret::PrivateKey(key) => {
            let key = decode_secret_key(key, None)
                .map_err(|e| AppError::Internal(format!("Stored SSH key is unreadable: {e}")))?;
            let hash = ssh.best_supported_rsa_hash().await?.flatten();
            let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
            ssh.authenticate_publickey(username, key).await?
        }
        SshSecret::GoogleCloud(_) => {
            return Err(AppError::Internal(
                "The Google Cloud VM or sign-in is missing.".to_string(),
            ));
        }
    };
    if !signed_in.success() {
        return Err(AppError::ServiceUnavailable(
            "The server refused the stored SSH account.".to_string(),
        ));
    }
    Ok(ssh)
}

async fn sign_in_through_google(
    state: &AppState,
    target: &SshTarget,
    instance: &GcpInstance,
    token: &str,
) -> Result<Handle<HostKeyCheck>, AppError> {
    let vm = Vm::find(&state.http, instance, token).await?;
    let key = Arc::new(gcp_ssh::new_key());
    vm.allow_key(key.public_key()).await?;
    for wait in KEY_WAITS {
        tokio::time::sleep(Duration::from_secs(wait)).await;
        let tunnel = vm.open_tunnel().await?;
        let check = host_key_check(&state.pool, target);
        let mut ssh = client::connect_stream(client_config(), tunnel, check).await?;
        let key = PrivateKeyWithHashAlg::new(key.clone(), None);
        let signed_in = ssh
            .authenticate_publickey(target.username.as_str(), key)
            .await?;
        if signed_in.success() {
            return Ok(ssh);
        }
    }
    Err(AppError::ServiceUnavailable(
        "The VM did not accept the key. Its Google guest agent may be off, or its project may use OS Login."
            .to_string(),
    ))
}

async fn connect(
    state: &AppState,
    target: SshTarget,
    cols: u16,
    rows: u16,
) -> Result<(Handle<HostKeyCheck>, Channel<Msg>), AppError> {
    let ssh = match (&target.secret, &target.google_token) {
        (SshSecret::GoogleCloud(Some(instance)), Some(token)) => {
            sign_in_through_google(state, &target, instance, token).await?
        }
        _ => sign_in_directly(&state.pool, &target).await?,
    };

    let channel = ssh.channel_open_session().await?;
    channel
        .request_pty(false, "xterm-256color", cols.into(), rows.into(), 0, 0, &[])
        .await?;
    channel
        .exec(
            false,
            login_command(&target.person, target.employee_id, target.access_level),
        )
        .await?;
    Ok((ssh, channel))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usernames_are_safe_on_a_command_line() {
        for (email, expected) in [
            ("Muhammad.Galang@verita.co.id", "muhammad.galang"),
            ("a'; rm -rf $HOME@x.test", "a---rm--rf--home"),
            ("-rf@x.test", "u-rf"),
            ("42@x.test", "u42"),
            ("@x.test", "u"),
        ] {
            assert_eq!(server_username(email), expected);
        }
        assert_eq!(server_username(&"x".repeat(80)).len(), MAX_USERNAME_LENGTH);
    }

    #[test]
    fn the_login_script_survives_its_quotes() {
        assert!(!include_str!("ssh_login.sh").contains('\''));
        let command = login_command("ana", Uuid::nil(), AccessLevel::RootSuperadmin);
        assert!(command.ends_with(
            " ana powergrip-00000000-0000-0000-0000-000000000000 powergrip-root-superadmin"
        ));
    }
}
