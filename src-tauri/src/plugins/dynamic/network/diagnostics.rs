use super::*;

// Return only a category. reqwest diagnostics may include sensitive URLs.
pub(super) fn transport_error(error: reqwest::Error) -> &'static str {
    use std::error::Error;
    if error.is_timeout() {
        return "Request timed out.";
    }
    let mut cause = error.source();
    let mut refused = false;
    while let Some(e) = cause {
        if let Some(io) = e.downcast_ref::<std::io::Error>() {
            refused |= io.kind() == std::io::ErrorKind::ConnectionRefused;
        }
        let message = e.to_string().to_lowercase();
        for (terms, category) in [
            (&["proxy", "tunnel"][..], "Proxy connection failed."),
            (
                &["dns", "lookup address", "resolve host", "name resolution"][..],
                "DNS lookup failed.",
            ),
            (
                &["certificate", "tls", "ssl", "secure channel"][..],
                "TLS verification failed.",
            ),
        ] {
            if terms.iter().any(|term| message.contains(term)) {
                return category;
            }
        }
        cause = e.source();
    }
    if refused {
        "Connection refused."
    } else {
        "Plugin HTTP request failed."
    }
}

#[derive(Serialize, Type)]
pub struct ConnectionCheck {
    status: u16,
    elapsed_ms: u32,
    replied: bool,
}

fn has_reply(bytes: &[u8]) -> bool {
    let Ok(data) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return false;
    };
    data.get("error").is_none_or(|error| error.is_null())
        && data["choices"][0]["message"]["content"]
            .as_str()
            .is_some_and(|text| !text.trim().is_empty())
}

async fn probe(builder: reqwest::RequestBuilder, model: &str) -> Result<ConnectionCheck, String> {
    let start = Instant::now();
    let mut response = builder
        .header("Content-Type", "application/json")
        .body(
            serde_json::json!({
                "model": model,
                "messages": [{"role": "user", "content": "Reply with OK."}],
                "stream": false
            })
            .to_string(),
        )
        .send()
        .await
        .map_err(transport_error)?;
    let status = response.status();
    // Do not forward a provider's response, error details or reasoning to Settings.
    let replied =
        status.is_success() && has_reply(&read_response(&mut response, None, 256 * 1024).await?);
    Ok(ConnectionCheck {
        status: status.as_u16(),
        elapsed_ms: start.elapsed().as_millis() as u32,
        replied,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn test_ai_connection(
    window: WebviewWindow,
    request_id: String,
    revision: u32,
    endpoint: String,
    model: String,
    profile_id: String,
) -> Result<ConnectionCheck, String> {
    if window.label() != "preferences" || request_id.len() > 64 {
        return Err("Only Beam Settings can test a connection.".into());
    }
    let model = model.trim();
    if model.is_empty() || model.len() > 1024 {
        return Err("Invalid model name.".into());
    }
    let url = configured_url(&endpoint)?;
    let app = window.app_handle();
    let registry = app.state::<Registry>();
    let key = (AI_ID.to_owned(), revision, request_id);
    let (builder, slot) = {
        let config = registry.config.read().unwrap();
        let plugin = enabled_network_plugin(&config, AI_ID, revision)?;
        if plugin.source != PluginSource::Builtin {
            return Err("Only Beam AI can test a connection.".into());
        }
        let option = |key| config.options.get(AI_ID, key);
        let active = config
            .options
            .profile(AI_ID)
            .filter(|p| {
                p.id == profile_id && option("model") == model && option("endpoint") == endpoint
            })
            .ok_or("Connection profile changed. Try again.")?;
        let client = endpoint_client(
            &url,
            option("network.timeout"),
            option("network.proxy"),
            option("network.proxyUrl"),
        )?;
        (client.post(url), active.slot())
    };
    let cancelled = register_request(&key, slot.clone())?;
    let run = async {
        let check = || network_plugin(app, AI_ID, revision, &endpoint, &profile_id);
        let (plugin, _, key_saved) = check()?;
        let builder = with_credentials(builder, &plugin, &slot, &endpoint, key_saved, false)?;
        check()?;
        probe(builder, model).await
    };
    let result = tokio::select! {
        biased;
        _ = cancelled => Err("Request cancelled.".into()),
        response = run => response,
    };
    REQUESTS.lock().unwrap().remove(&key);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_nonempty_reply_text() {
        for bytes in [
            "",
            "OK",
            "<html>Sign in</html>",
            "{}",
            r#"{"choices":[]}"#,
            r#"{"choices":[{"message":{"content":"   "}}]}"#,
            r#"{"choices":[{"message":{"reasoning":"thinking"}}]}"#,
            r#"{"error":{"message":"denied"},"choices":[{"message":{"content":"oops"}}]}"#,
        ] {
            assert!(!has_reply(bytes.as_bytes()));
        }
        assert!(has_reply(
            br#"{"choices":[{"message":{"content":"Okay!"}}]}"#
        ));
    }

    #[tokio::test]
    async fn probe_checks_a_real_reply_and_rejects_redirects_and_errors() {
        for (status, token) in [(200, Some("fixture-key")), (301, None), (401, None)] {
            let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = configured_url(&format!(
                "http://{}/v1/chat/completions",
                server.local_addr().unwrap()
            ))
            .unwrap();
            let mut builder = endpoint_client(&url, "2", "Direct", "").unwrap().post(url);
            if let Some(key) = token {
                builder = builder.bearer_auth(key);
            }
            let serve = async {
                let (mut stream, _) = server.accept().await.unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    request.push(stream.read_u8().await.unwrap());
                }
                let headers = String::from_utf8(request).unwrap().to_lowercase();
                assert!(headers.starts_with("post /v1/chat/completions http/"));
                assert!(headers.contains("content-type: application/json"));
                assert_eq!(
                    headers.contains("authorization: bearer fixture-key"),
                    token.is_some()
                );
                let len = headers
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                let mut body = vec![0; len];
                stream.read_exact(&mut body).await.unwrap();
                assert_eq!(
                    serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
                    serde_json::json!({
                        "model":"fixture-model", "messages":[{"role":"user","content":"Reply with OK."}], "stream":false
                    })
                );
                let response = r#"{"choices":[{"message":{"content":"OK"}}]}"#;
                stream.write_all(format!("HTTP/1.1 {status} Test\r\nLocation: /other\r\nContent-Length: {}\r\n\r\n{response}", response.len()).as_bytes()).await.unwrap();
            };
            let (_, result) = tokio::join!(serve, probe(builder, "fixture-model"));
            let check = result.unwrap();
            assert_eq!(check.status, status);
            assert_eq!(check.replied, status == 200);
        }
    }
}
