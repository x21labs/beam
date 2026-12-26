mod diagnostics;
pub use diagnostics::*;

use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;
use tauri::{ipc::Channel, Url};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::oneshot,
};

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OAuthConfig {
    pub domain: String,
    pub authorize_url: String,
    pub token_url: String,
    pub client_id: String,
    pub scopes: Vec<String>,
}

fn domain_valid(domain: &str) -> bool {
    domain.len() <= 253
        && domain.contains('.')
        && domain.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
        && Url::parse(&format!("https://{domain}")).is_ok_and(|u| u.domain() == Some(domain))
}

fn endpoint(raw: &str, domains: &[String]) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "Invalid plugin URL.")?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !domains.iter().any(|d| url.domain() == Some(d.as_str()))
    {
        return Err("Expected HTTPS on a declared plugin domain.".into());
    }
    Ok(url)
}

fn loopback(url: &Url) -> bool {
    matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
}

pub(in crate::plugins) fn configured_url(raw: &str) -> Result<Url, String> {
    let invalid = "Use a full HTTP or HTTPS URL without credentials, query or fragment.";
    let url = Url::parse(raw).map_err(|_| invalid)?;
    if raw.len() > 1024
        || raw != url.as_str()
        || !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || url.port() == Some(0)
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(invalid.into());
    }
    Ok(url)
}

pub(in crate::plugins) fn proxy_url(raw: &str) -> Result<Url, String> {
    let invalid = "Enter an HTTP or HTTPS proxy URL without credentials or a path.";
    let url = Url::parse(raw).map_err(|_| invalid)?;
    if raw.len() > 1024
        || !raw.contains("://")
        || raw.contains('@')
        || !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || url.port() == Some(0)
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(invalid.into());
    }
    Ok(url)
}

fn endpoint_client(
    url: &Url,
    timeout: &str,
    mode: &str,
    proxy: &str,
) -> Result<reqwest::Client, String> {
    let seconds = timeout
        .parse::<u64>()
        .ok()
        .filter(|n| (1..=90).contains(n))
        .ok_or("Invalid HTTP timeout.")?;
    let builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(seconds));
    let builder = if loopback(url) {
        builder
            .no_proxy()
            .resolve("localhost", std::net::SocketAddr::from(([127, 0, 0, 1], 0)))
    } else {
        match mode {
            "Automatic" => builder,
            "Direct" => builder.no_proxy(),
            "Custom" => builder
                .proxy(reqwest::Proxy::all(proxy_url(proxy)?).map_err(|_| "Invalid proxy URL.")?),
            _ => return Err("Invalid proxy setting.".into()),
        }
    };
    builder
        .build()
        .map_err(|_| "Could not initialize HTTP.".into())
}

impl DynamicPlugin {
    pub(in crate::plugins) fn network_targets(&self, config: &Config) -> Vec<String> {
        match &self.manifest.network_endpoint_preference {
            Some(key) => config
                .options
                .values_for(&self.manifest.id)
                .and_then(|values| values.get(key))
                .filter(|value| configured_url(value).is_ok())
                .cloned()
                .into_iter()
                .collect(),
            None => self.manifest.network_domains.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NetworkProfiles {
    pub label: Option<String>,
    pub api_key_label: Option<String>,
    pub summary_preference: Option<String>,
    pub endpoint_suffix: Option<String>,
}

pub(super) fn validate_network(m: &PluginManifest) -> Result<(), String> {
    if let Some(profiles) = &m.network_profiles {
        let endpoint = m
            .network_endpoint_preference
            .as_ref()
            .ok_or("networkProfiles requires networkEndpointPreference.")?;
        for label in [&profiles.label, &profiles.api_key_label]
            .into_iter()
            .flatten()
        {
            if label.trim().is_empty()
                || label.chars().count() > 48
                || label.chars().any(char::is_control)
            {
                return Err("Invalid network profile label.".into());
            }
        }
        if let Some(key) = &profiles.summary_preference {
            if key == endpoint
                || !m
                    .preferences
                    .iter()
                    .any(|f| &f.key == key && f.field_type == "text")
            {
                return Err("Expected a separate text preference for the profile summary.".into());
            }
        }
    }
    let domains = &m.network_domains;
    if let Some(key) = &m.network_endpoint_preference {
        let field = m
            .preferences
            .iter()
            .find(|f| f.key == *key && f.field_type == "text")
            .ok_or("Expected a text preference for the network endpoint.")?;
        let url = (!field.default.is_empty())
            .then(|| configured_url(&field.default))
            .transpose()?;
        if let Some(suffix) = m
            .network_profiles
            .as_ref()
            .and_then(|p| p.endpoint_suffix.as_deref())
        {
            if suffix.len() > 128
                || !suffix.starts_with('/')
                || url
                    .as_ref()
                    .is_some_and(|url| !url.path().ends_with(suffix))
                || suffix[1..].split('/').any(|segment| {
                    segment.is_empty()
                        || !segment
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
                })
            {
                return Err("Invalid network profile endpoint suffix.".into());
            }
        }
        // Only user-entered settings may opt in to remote plaintext HTTP.
        if let Some(url) = url {
            if !(url.scheme() == "https" && url.domain().is_some_and(domain_valid)
                || url.scheme() == "http" && loopback(&url) && url.port().is_some())
            {
                return Err("Default endpoints must use HTTPS or a local HTTP port.".into());
            }
        }
        if m.oauth.is_some() {
            return Err("Configurable endpoints cannot declare OAuth.".into());
        }
    }
    if m.permissions.contains(&PluginPermission::Network)
        != (!domains.is_empty() || m.network_endpoint_preference.is_some())
        || domains.len() > 16
        || domains.iter().any(|d| !domain_valid(d))
        || domains.iter().collect::<HashSet<_>>().len() != domains.len()
    {
        return Err("Declare network permission and up to 16 distinct networkDomains.".into());
    }
    if let Some(o) = &m.oauth {
        if !domains.contains(&o.domain)
            || o.client_id.trim().is_empty()
            || o.scopes
                .iter()
                .any(|s| s.is_empty() || s.contains(char::is_whitespace))
            || endpoint(&o.authorize_url, domains)?.query().is_some()
            || endpoint(&o.token_url, domains)?.query().is_some()
        {
            return Err("Invalid OAuth configuration.".into());
        }
    }
    Ok(())
}

fn network_plugin(
    app: &AppHandle,
    id: &str,
    session: u32,
    target: &str,
    profile_id: &str,
) -> Result<(DynamicPlugin, String, Option<bool>), String> {
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    let plugin = enabled_network_plugin(&config, id, session)?;
    if !plugin.network_targets(&config).iter().any(|d| d == target) {
        return Err("Connection changed. Check the configured destination.".into());
    }
    let slot = match config.options.profile(id) {
        Some(profile) if profile.id == profile_id => profile.slot(),
        None if profile_id.is_empty() => target.to_owned(),
        _ => return Err("Connection profile changed. Try again.".into()),
    };
    Ok((
        plugin.clone(),
        slot,
        config.options.profile(id).map(|p| p.key_saved),
    ))
}

fn enabled_network_plugin<'a>(
    config: &'a Config,
    id: &str,
    session: u32,
) -> Result<&'a DynamicPlugin, String> {
    config
        .session(id, session)
        .filter(|p| p.has_permission(PluginPermission::Network))
        .ok_or_else(|| "Network permission missing or session expired.".into())
}

fn request_target(
    plugin: &DynamicPlugin,
    config: &Config,
    request: &HttpRequest,
) -> Result<(Url, String), String> {
    if plugin.manifest.network_endpoint_preference.is_some() {
        if request.method != "POST" || !plugin.network_targets(config).contains(&request.url) {
            return Err("Only POST to the configured endpoint is allowed.".into());
        }
        return Ok((configured_url(&request.url)?, request.url.clone()));
    }
    let url = endpoint(&request.url, &plugin.manifest.network_domains)?;
    let domain = url.domain().ok_or("Expected domain.")?.to_owned();
    Ok((url, domain))
}

// Scope stored credentials to the installed bundle and, for a configurable endpoint, the full URL.
fn identity(p: &DynamicPlugin, target: &str) -> Result<String, String> {
    let mut hash = Sha256::new();
    if p.source == PluginSource::Builtin {
        // A reserved, app-owned worker has a stable identity across Beam updates.
        hash.update(b"beam.builtin.v1/");
        hash.update(p.manifest.id.as_bytes());
    } else {
        hash.update(p.fingerprint.to_le_bytes());
        hash.update(p.read_bundle_code()?);
    }
    if p.manifest.network_endpoint_preference.is_some() {
        hash.update(target.as_bytes());
    }
    Ok(URL_SAFE_NO_PAD.encode(hash.finalize()))
}

// A configured POST URL is usable without a grant. A static domain still needs
// a matching grant, even when the caller requests no bearer token.
fn request_token<'a>(
    saved: Option<&'a str>,
    prefix: &str,
    configured: bool,
    authenticated: bool,
) -> Result<Option<&'a str>, String> {
    let entry = saved.and_then(|s| s.strip_prefix(prefix));
    if !configured && entry.is_none() {
        return Err("Allow this domain in plugin settings first.".into());
    }
    let token = entry.filter(|token| !token.is_empty());
    if authenticated && token.is_none() {
        return Err("Connect an account in plugin settings first.".into());
    }
    Ok(if configured || authenticated {
        token
    } else {
        None
    })
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn grant(id: &str, domain: &str, operation: &str, value: &str) -> Result<Option<String>, String> {
    let fail = |error: keyring::Error| match error {
        keyring::Error::NoStorageAccess(_) | keyring::Error::PlatformFailure(_) => {
            "Unlock the system credential store and allow Beam access, then try again.".to_string()
        }
        _ => "Could not access this credential store entry. Try saving the key again.".to_string(),
    };
    let entry =
        keyring::Entry::new("com.x21labs.beam.network", &format!("{id}@{domain}")).map_err(fail)?;
    match operation {
        "save" => entry.set_password(value).map(|_| None).map_err(fail),
        "remove" => match entry.delete_credential() {
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(fail(e)),
        },
        _ => match entry.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(fail(e)),
        },
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn grant(_: &str, slot: &str, operation: &str, _: &str) -> Result<Option<String>, String> {
    if slot.starts_with("endpoint:") && operation != "save" {
        return Ok(None);
    }
    Err("No supported credential store on this platform.".into())
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|_| "Could not initialize HTTPS.".into())
}

fn nonce() -> Result<String, String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Could not start authorization.")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

// Native public clients use a one-time loopback redirect, state and PKCE (S256).
async fn authorize(app: &AppHandle, config: &OAuthConfig) -> Result<String, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(crate::error_message)?;
    let redirect = format!(
        "http://{}/callback",
        listener.local_addr().map_err(crate::error_message)?
    );
    let state = nonce()?;
    let verifier = nonce()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = Url::parse(&config.authorize_url).map_err(crate::error_message)?;
    url.query_pairs_mut().extend_pairs([
        ("response_type", "code"),
        ("client_id", &config.client_id),
        ("scope", &config.scopes.join(" ")),
        ("redirect_uri", &redirect),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Could not open the browser.")?;
    let (mut socket, _) = listener.accept().await.map_err(crate::error_message)?;
    let mut request = Vec::new();
    while request.len() < 8192 && !request.ends_with(b"\r\n") {
        request.push(socket.read_u8().await.map_err(crate::error_message)?);
    }
    let line = std::str::from_utf8(&request).map_err(|_| "Invalid callback.")?;
    let query = line
        .strip_prefix("GET /callback?")
        .and_then(|s| s.split_once(" HTTP/"))
        .ok_or("Invalid callback.")?
        .0;
    let mut response = Url::parse(&redirect).map_err(crate::error_message)?;
    response.set_query(Some(query));
    let params: HashMap<_, _> = response.query_pairs().collect();
    if params.get("state").is_none_or(|s| s != &state) {
        return Err("Invalid OAuth state.".into());
    }
    let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to Beam to check your connection.").await;
    drop(socket);
    let code = params.get("code").ok_or("Authorization declined.")?;
    let mut body = Url::parse(&redirect).map_err(crate::error_message)?;
    body.query_pairs_mut().extend_pairs([
        ("grant_type", "authorization_code"),
        ("client_id", &config.client_id),
        ("code", code.as_ref()),
        ("code_verifier", &verifier),
        ("redirect_uri", &redirect),
    ]);
    let mut res = client()?
        .post(&config.token_url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body.query().unwrap_or_default().to_owned())
        .send()
        .await
        .map_err(|_| "Token exchange failed.")?;
    if !res.status().is_success() {
        return Err("Authorization failed.".into());
    }
    let bytes = read_response(&mut res, None, 65536).await?;
    let json: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid token response.")?;
    json["access_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "Missing access token.".into())
}

// Static domains always need a grant. Only explicitly keyless profiles skip the store.
fn read_connection(
    key_saved: Option<bool>,
    read: impl FnOnce() -> Result<Option<String>, String>,
) -> Result<Option<String>, String> {
    if key_saved == Some(false) {
        Ok(None)
    } else {
        read()
    }
}

fn with_credentials(
    builder: reqwest::RequestBuilder,
    plugin: &DynamicPlugin,
    slot: &str,
    target: &str,
    key_saved: Option<bool>,
    authenticated: bool,
) -> Result<reqwest::RequestBuilder, String> {
    let saved = read_connection(key_saved, || grant(plugin.id(), slot, "read", ""))?;
    let prefix = format!("{}:", identity(plugin, target)?);
    let token = request_token(
        saved.as_deref(),
        &prefix,
        plugin.manifest.network_endpoint_preference.is_some(),
        authenticated || key_saved == Some(true),
    )?;
    Ok(match token {
        Some(token) => builder.bearer_auth(token),
        None => builder,
    })
}

fn change_profile_key(
    app: &AppHandle,
    id: &str,
    session: u32,
    domain: &str,
    profile_id: &str,
    value: Option<&str>,
) -> Result<bool, String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let (_, slot, _) = network_plugin(app, id, session, domain, profile_id)?;
    if let Some(value) = value {
        grant(id, &slot, "save", value)?;
    } else {
        disconnect(id, &slot)?;
    }
    let registry = app.state::<Registry>();
    let mut config = registry.config.write().unwrap();
    config
        .options
        .mark_profile_keys(&db.0, id, true, value.is_some())?;
    Ok(value.is_some())
}

fn validate_token(plugin: &DynamicPlugin, token: &str) -> Result<(), String> {
    if token.len() > 2048 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(if plugin.manifest.network_endpoint_preference.is_some() {
            "Invalid API key. Paste the key without spaces or a Bearer prefix."
        } else {
            "Invalid bearer token."
        }
        .into());
    }
    Ok(())
}

pub(in crate::plugins) fn save_profile_key(
    config: &Config,
    id: &str,
    session: u32,
    slot: &str,
    key: &str,
) -> Result<(), String> {
    let plugin = enabled_network_plugin(config, id, session)?;
    validate_token(plugin, key)?;
    let target = plugin
        .network_targets(config)
        .into_iter()
        .next()
        .ok_or("Invalid profile URL.")?;
    let prefix = identity(plugin, &target)?;
    grant(id, slot, "save", &format!("{prefix}:{key}"))?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_network_grant(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    domain: String,
    profile_id: String,
    operation: String,
    token: String,
) -> Result<bool, String> {
    if window.label() != "preferences" {
        return Err("Open plugin settings to manage connections.".into());
    }
    let app = window.app_handle();
    let (plugin, slot, key_saved) = network_plugin(app, &plugin_id, session, &domain, &profile_id)?;
    let prefix = format!("{}:", identity(&plugin, &domain)?);
    let token = match operation.as_str() {
        "status" => {
            if let Some(saved) = key_saved {
                return Ok(saved);
            }
            let saved = grant(&plugin_id, &slot, "read", "")?;
            return Ok(saved
                .as_deref()
                .and_then(|s| s.strip_prefix(&prefix))
                .is_some_and(|key| {
                    plugin.manifest.network_endpoint_preference.is_none() || !key.is_empty()
                }));
        }
        "remove" if !profile_id.is_empty() => {
            return change_profile_key(app, &plugin_id, session, &domain, &profile_id, None);
        }
        "remove" => {
            disconnect(&plugin_id, &slot)?;
            return Ok(false);
        }
        "save" if token.is_empty() && plugin.manifest.network_endpoint_preference.is_some() => {
            return Err("Enter an API key.".into());
        }
        "save" => token,
        "oauth" => {
            let oauth = plugin
                .manifest
                .oauth
                .as_ref()
                .filter(|o| o.domain == domain)
                .ok_or("OAuth unavailable.")?;
            tokio::time::timeout(Duration::from_secs(180), authorize(app, oauth))
                .await
                .map_err(|_| "Authorization expired.")??
        }
        _ => return Err("Unknown connection action.".into()),
    };
    validate_token(&plugin, &token)?;
    if !profile_id.is_empty() {
        return change_profile_key(
            app,
            &plugin_id,
            session,
            &domain,
            &profile_id,
            Some(&format!("{prefix}{token}")),
        );
    }
    network_plugin(app, &plugin_id, session, &domain, &profile_id)?;
    grant(&plugin_id, &slot, "save", &format!("{prefix}{token}"))?;
    Ok(true)
}

struct PendingRequest {
    domain: String,
    cancel: oneshot::Sender<()>,
}

type RequestKey = (String, u32, String);
type Requests = HashMap<RequestKey, PendingRequest>;

fn register_request(key: &RequestKey, domain: String) -> Result<oneshot::Receiver<()>, String> {
    let mut pending = REQUESTS.lock().unwrap();
    if pending.len() >= 16 || pending.contains_key(key) {
        return Err("Too many active requests.".into());
    }
    let (cancel, cancelled) = oneshot::channel();
    pending.insert(key.clone(), PendingRequest { domain, cancel });
    Ok(cancelled)
}

static REQUESTS: LazyLock<Mutex<Requests>> = LazyLock::new(Default::default);

pub(in crate::plugins) fn disconnect(id: &str, domain: &str) -> Result<(), String> {
    grant(id, domain, "remove", "")?;
    // Dropping the sender also interrupts an active request.
    REQUESTS
        .lock()
        .unwrap()
        .retain(|(owner, _, _), pending| owner != id || pending.domain != domain);
    Ok(())
}

pub(in crate::plugins) fn clear_connections(id: &str, domains: &[String]) {
    for domain in domains {
        if let Err(err) = disconnect(id, domain) {
            eprintln!("Could not remove connection for {id}: {err}");
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn plugin_cancel_http(plugin_id: String, session: u32, request_id: String) {
    if let Some(request) = REQUESTS
        .lock()
        .unwrap()
        .remove(&(plugin_id, session, request_id))
    {
        let _ = request.cancel.send(());
    }
}

async fn read_response(
    response: &mut reqwest::Response,
    channel: Option<&Channel<String>>,
    limit: usize,
) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    let mut sent = 0;
    while let Some(bytes) = response.chunk().await.map_err(|error| {
        if error.is_timeout() {
            "Request timed out."
        } else {
            "Response interrupted."
        }
    })? {
        if data.len() + bytes.len() > limit {
            return Err("Response too large.".into());
        }
        data.extend_from_slice(&bytes);
        if let Some(channel) = channel {
            let len = match std::str::from_utf8(&data[sent..]) {
                Ok(text) => text.len(),
                Err(e) if e.error_len().is_none() => e.valid_up_to(),
                _ => return Err("Expected UTF-8 text.".into()),
            };
            if len > 0 {
                channel
                    .send(String::from_utf8_lossy(&data[sent..sent + len]).into_owned())
                    .map_err(|_| "Stream closed.")?;
                sent += len;
            }
        }
    }
    Ok(data)
}

#[derive(Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub struct HttpRequest {
    profile_id: Option<String>,
    url: String,
    method: String,
    body: Option<String>,
    stream: bool,
    authenticated: bool,
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_http(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    request_id: String,
    request: HttpRequest,
    on_chunk: Channel<String>,
) -> Result<String, String> {
    if request.url.len() > 8192 || request.body.as_ref().is_some_and(|s| s.len() > 1024 * 1024) {
        return Err("Request too large.".into());
    }
    let profile_id = request.profile_id.as_deref().unwrap_or("");
    let (url, target, client) = {
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        let plugin = enabled_network_plugin(&config, &plugin_id, session)?;
        let (url, target) = request_target(plugin, &config, &request)?;
        let client = if plugin.manifest.network_endpoint_preference.is_some() {
            let option = |key| config.options.get(&plugin_id, key);
            endpoint_client(
                &url,
                option("network.timeout"),
                option("network.proxy"),
                option("network.proxyUrl"),
            )?
        } else {
            client()?
        };
        (url, target, client)
    };
    let domain = target.as_str();
    let (plugin, slot, key_saved) = network_plugin(&app, &plugin_id, session, domain, profile_id)?;
    let key = (plugin_id.clone(), session, request_id);
    let rx = register_request(&key, slot.clone())?;
    let run = async {
        let builder = match request.method.as_str() {
            "GET" if request.body.is_none() => client.get(url.clone()),
            "POST" => client
                .post(url.clone())
                .header("Content-Type", "application/json")
                .body(request.body.unwrap_or_default()),
            _ => return Err("Expected GET or POST.".into()),
        };
        let builder = with_credentials(
            builder,
            &plugin,
            &slot,
            domain,
            key_saved,
            request.authenticated,
        )?;
        network_plugin(&app, &plugin_id, session, domain, profile_id)?;
        let mut response = builder.send().await.map_err(diagnostics::transport_error)?;
        let status = response.status().as_u16();
        let bytes = read_response(
            &mut response,
            request.stream.then_some(&on_chunk),
            4 * 1024 * 1024,
        )
        .await?;
        network_plugin(&app, &plugin_id, session, domain, profile_id)?;
        let body = String::from_utf8(bytes).map_err(|_| "Expected UTF-8 text.")?;
        Ok(serde_json::json!({"status":status,"body":body}).to_string())
    };
    let result = tokio::select! {
        biased;
        _ = rx => Err("Request cancelled.".into()),
        result = run => result,
    };
    REQUESTS.lock().unwrap().remove(&key);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn configured_urls_need_no_grant_and_only_use_matching_keys() {
        let key = Some("target-a:secret");
        assert_eq!(request_token(None, "target-a:", true, false).unwrap(), None);
        assert_eq!(
            request_token(Some("target-a:"), "target-a:", true, false).unwrap(),
            None
        );
        assert_eq!(
            request_token(key, "target-a:", true, false).unwrap(),
            Some("secret")
        );
        assert_eq!(request_token(key, "target-b:", true, false).unwrap(), None);
        assert!(request_token(key, "target-b:", true, true).is_err());
    }

    #[test]
    fn keyless_profiles_skip_locked_store_and_saved_keys_require_access() {
        let locked = || Err("locked".to_string());
        assert_eq!(
            read_connection(Some(false), || panic!("unexpected lookup")).unwrap(),
            None
        );
        assert!(read_connection(None, locked).is_err());
        assert!(read_connection(Some(true), locked).is_err());
    }

    #[test]
    fn static_domains_still_require_a_grant_and_explicit_authentication() {
        let key = Some("bundle:secret");
        assert!(request_token(None, "bundle:", false, false).is_err());
        assert!(request_token(key, "another:", false, false).is_err());
        assert_eq!(
            request_token(Some("bundle:"), "bundle:", false, false).unwrap(),
            None
        );
        assert_eq!(request_token(key, "bundle:", false, false).unwrap(), None);
        assert_eq!(
            request_token(key, "bundle:", false, true).unwrap(),
            Some("secret")
        );
    }

    #[test]
    fn configured_endpoints_allow_explicit_http_and_reject_secrets() {
        for raw in [
            "http://127.0.0.1:8080/v1/query",
            "http://localhost:8080/chat",
            "http://192.168.1.1:8080/chat",
            "http://[::1]:8080/chat",
            "https://api.example.org/v1/chat",
        ] {
            assert!(configured_url(raw).is_ok(), "{raw}");
        }
        for raw in [
            "http://localhost:0/chat",
            "http://127.0.0.1@other.example:8080/chat",
            "https://example.org/chat?key=secret",
            "https://user@example.org/chat",
            "https://example.org/#frag",
            "file:///etc/hosts",
        ] {
            assert!(configured_url(raw).is_err(), "{raw}");
        }
    }
    #[test]
    fn saving_a_profile_validates_all_fields_before_activation() {
        use crate::plugins::{apply_change, PluginChange};
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let root = paths.user_dir.join("fixture");
        super::super::tests::write_sample_plugin(&root, "fixture", "Fixture", "dist/index.js");
        let file = root.join("manifest.json");
        let mut spec: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        spec["permissions"] = serde_json::json!(["network"]);
        spec["networkEndpointPreference"] = "url".into();
        spec["preferences"][0]["default"] = "".into();
        spec["preferences"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "group": "Service", "key":"url", "type":"text", "label":"URL", "default":""
            }));
        fs::write(file, spec.to_string()).unwrap();
        let mut db = crate::db::Database::open(&dir.path().join("test.sqlite")).unwrap();
        let registry = Registry::with_paths(&db, paths.clone()).unwrap();
        let revision = registry.config.read().unwrap().plugins[0].fingerprint;
        let create = |url: &str, key: &str| PluginChange::CreateProfile {
            id: "fixture".into(),
            revision,
            name: "Work".into(),
            api_key: key.into(),
            values: HashMap::from([
                ("url".into(), url.into()),
                ("default_list".into(), "Tasks".into()),
            ]),
        };
        let url = "https://example.org/v2";
        assert!(apply_change(&registry, &mut db, create("invalid", "")).is_err());
        assert!(apply_change(&registry, &mut db, create(url, "bad key")).is_err());
        {
            let config = registry.config.read().unwrap();
            assert!(config.options.profile("fixture").is_none());
            assert_eq!(config.options.get("fixture", "url"), "");
            assert_eq!(config.options.get("fixture", "default_list"), "");
            assert!(config.plugins[0].network_targets(&config).is_empty());
            assert!(config.options.profile_field("fixture", None).is_some());
        }
        apply_change(&registry, &mut db, create(url, "")).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        let config = registry.config.read().unwrap();
        assert_eq!(config.options.get("fixture", "url"), url);
        assert_eq!(config.options.get("fixture", "default_list"), "Tasks");
        assert_eq!(config.options.get("fixture", "network.proxy"), "Automatic");
        let active = config.options.profile("fixture").unwrap();
        assert_eq!(active.name, "Work");
        assert!(!active.key_saved);
        assert_eq!(config.options.profiles["fixture"].len(), 1);
    }

    #[test]
    fn configured_grant_is_bound_to_one_post_url() {
        let dir = tempfile::tempdir().unwrap();
        super::super::tests::write_sample_plugin(dir.path(), "fixture", "Fixture", "dist/index.js");
        let mut plugin = load_plugin_dir(dir.path(), PluginSource::User).unwrap();
        let url = "http://127.0.0.1:8080/query";
        plugin.manifest.preferences[0].default = url.into();
        plugin.manifest.network_endpoint_preference = Some("default_list".into());
        assert!(validate_network(&plugin.manifest).is_err());
        plugin.manifest.permissions.push(PluginPermission::Network);
        plugin.manifest.network_domains = vec!["legacy.example".into()];
        validate_network(&plugin.manifest).unwrap();
        plugin.manifest.preferences[0].default = "http://server.example/chat".into();
        assert!(validate_network(&plugin.manifest).is_err());
        plugin.manifest.preferences[0].default = url.into();
        let db = crate::db::Database::open(&dir.path().join("test.sqlite")).unwrap();
        let config = Config::from_snapshot(&db.0, vec![plugin.clone()], vec![]).unwrap();
        let mut request = HttpRequest {
            profile_id: None,
            method: "POST".into(),
            url: url.into(),
            body: None,
            stream: true,
            authenticated: false,
        };
        assert_eq!(request_target(&plugin, &config, &request).unwrap().1, url);
        request.method = "GET".into();
        assert!(request_target(&plugin, &config, &request).is_err());
        request.method = "POST".into();
        for other in [
            "http://127.0.0.1:8080/admin",
            "http://127.0.0.1:8081/query",
            "https://legacy.example/query",
        ] {
            request.url = other.into();
            assert!(request_target(&plugin, &config, &request).is_err());
            assert_ne!(
                identity(&plugin, url).unwrap(),
                identity(&plugin, other).unwrap()
            );
        }
    }

    #[test]
    fn proxy_and_timeout_validation() {
        let remote = configured_url("https://test.example/chat").unwrap();
        for invalid in [
            "http://user:password@localhost:9000",
            "file:///tmp/",
            "http://example.org/?key=x",
            "https://proxy.example/path",
            "",
        ] {
            assert!(proxy_url(invalid).is_err());
        }
        assert!(endpoint_client(&remote, "15", "Custom", "http://127.0.0.1:8080").is_ok());
        assert!(endpoint_client(&remote, "15", "Custom", "").is_err());
        assert!(endpoint_client(&remote, "91", "Direct", "").is_err());
        let local = configured_url("http://localhost:8080/query").unwrap();
        assert!(endpoint_client(&local, "90", "Custom", "").is_ok());
    }

    #[tokio::test]
    async fn custom_proxy_receives_exact_post_without_following_redirects() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy = format!("http://{}", listener.local_addr().unwrap());
        let url = configured_url("http://service.invalid:8080/chat").unwrap();
        let client = endpoint_client(&url, "3", "Custom", &proxy).unwrap();
        let server = async {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut headers = Vec::new();
            while !headers.ends_with(b"\r\n\r\n") {
                headers.push(stream.read_u8().await.unwrap());
            }
            assert!(headers.starts_with(b"POST http://service.invalid:8080/chat HTTP/1.1\r\n"));
            stream.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: /other\r\nContent-Length: 0\r\n\r\n").await.unwrap();
        };
        let response = async { client.post(url).send().await.unwrap() };
        let (_, response) = tokio::join!(server, response);
        assert_eq!(response.status(), 307);
    }

    #[test]
    fn https_requires_explicit_domain() {
        let domains = vec!["api.example.org".to_owned()];
        assert!(endpoint("https://api.example.org/v1", &domains).is_ok());
        for raw in [
            "http://api.example.org",
            "https://sub.api.example.org",
            "https://api.example.org:8443",
            "https://user@api.example.org",
            "https://api.example.org.evil.com",
        ] {
            assert!(endpoint(raw, &domains).is_err());
        }
        for name in [
            "localhost",
            "*.example.org",
            "127.0.0.1",
            "[::1]",
            "x.com/",
            "x..com",
        ] {
            assert!(!domain_valid(name));
        }
    }
}
