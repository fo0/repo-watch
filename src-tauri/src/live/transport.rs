//! The production GitHub transport: HTTPS with the account's bearer token from the vault.
use super::now;
use crate::{
    auth::{CredentialError, NativeKeyring, SecretToken},
    browser_auth::{self, NativeOAuthTransport, OAuthEndpoint, OAuthResponse, OAuthTransport},
    github::{ApiRequest, ApiResponse, Method, Transport, TransportError},
    i18n::tr,
};
use std::{io::Read, sync::Arc, time::Duration};

pub struct HttpTransport {
    client: reqwest::blocking::Client,
    keyring: Arc<dyn NativeKeyring>,
    pub(super) bootstrap: Option<SecretToken>,
    oauth: OAuthClient,
}
/// The most of one answer that is read, counted after unpacking.
const MAX_BODY: usize = 2 * 1024 * 1024;

/// The only client that asks for compressed answers: a run listing shrinks to about a tenth.
/// The others switch it off, they read little or files that are packed already.
fn api_client() -> reqwest::Result<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("RepoWatch/", env!("CARGO_PKG_VERSION")))
        .gzip(true)
        .build()
}
/// The unpacked body; one over `MAX_BODY` is refused without unpacking the rest.
fn read_body(response: impl Read) -> Result<Vec<u8>, TransportError> {
    let mut body = Vec::new();
    response
        .take(MAX_BODY as u64 + 1)
        .read_to_end(&mut body)
        .map_err(|_| TransportError::OutcomeUnknown)?;
    if body.len() > MAX_BODY {
        return Err(TransportError::OutcomeUnknown);
    }
    Ok(body)
}
impl HttpTransport {
    pub fn new(keyring: Arc<dyn NativeKeyring>) -> Result<Self, String> {
        let client = api_client().map_err(|_| {
            tr(
                "HTTP-Dienst konnte nicht gestartet werden.",
                "HTTP service could not be started.",
            )
        })?;
        Ok(Self {
            client,
            keyring,
            bootstrap: None,
            oauth: OAuthClient::default(),
        })
    }
}
impl Transport for HttpTransport {
    fn send(&mut self, request: &ApiRequest) -> Result<ApiResponse, TransportError> {
        let stored;
        let token = if request.account_id() == "pending" {
            self.bootstrap.as_ref()
        } else {
            let oauth = self
                .oauth
                .prepare(request.account_id())
                .map_err(|_| TransportError::BeforeSend)?;
            stored = Some(
                browser_auth::access_token(
                    self.keyring.as_ref(),
                    request.account_id(),
                    oauth,
                    now(),
                )
                .map_err(|error| match error {
                    CredentialError::Missing => TransportError::NoCredential,
                    CredentialError::VaultUnavailable => TransportError::VaultUnavailable,
                    CredentialError::Unusable(_) => TransportError::BeforeSend,
                })?,
            );
            stored.as_ref()
        }
        .ok_or(TransportError::BeforeSend)?;
        let mut builder = self.client.request(
            match request.method() {
                Method::Get => reqwest::Method::GET,
                Method::Post => reqwest::Method::POST,
            },
            request.url().as_str(),
        );
        for (key, value) in request.headers() {
            builder = builder.header(key, value);
        }
        builder = token.with_secret(|value| builder.bearer_auth(value));
        if let Some(body) = request.body() {
            builder = builder.body(body.to_vec());
        }
        let response = builder.send().map_err(|e| {
            if e.is_connect() || e.is_builder() {
                TransportError::BeforeSend
            } else {
                TransportError::OutcomeUnknown
            }
        })?;
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.to_string(), v.to_string())))
            .collect();
        Ok(ApiResponse {
            status,
            headers,
            body: read_body(response)?,
        })
    }
}
/// The OAuth HTTP client (runtime thread, TLS config) exists only for browser accounts,
/// whose credentials may rotate, and is built once and reused; PAT and gh accounts never
/// build one. It is built before `access_token` runs: rotation marks the vault entry before
/// its first request, so a failed build must happen while the credential is untouched.
#[derive(Default)]
pub(super) struct OAuthClient(Option<NativeOAuthTransport>);
impl OAuthClient {
    pub(super) fn prepare(&mut self, account: &str) -> Result<&mut Self, String> {
        if browser_auth::is_browser_account(account) && self.0.is_none() {
            self.0 = Some(NativeOAuthTransport::new()?);
        }
        Ok(self)
    }
    fn native(&mut self) -> Result<&mut NativeOAuthTransport, String> {
        self.0.as_mut().ok_or_else(|| {
            tr(
                "Anmeldedienst nicht verfügbar.",
                "Sign-in service unavailable.",
            )
            .into()
        })
    }
}
impl OAuthTransport for OAuthClient {
    fn post(
        &mut self,
        endpoint: OAuthEndpoint,
        form: &[(&str, &str)],
    ) -> Result<OAuthResponse, String> {
        self.native()?.post(endpoint, form)
    }
    fn identity(&mut self, token: &SecretToken) -> Result<(u64, String), String> {
        self.native()?.identity(token)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, net::TcpListener, thread};

    /// Answers one request on this machine and returns the request's head.
    fn answer(head: &'static str, body: Vec<u8>) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let served = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut byte = [0];
            while !request.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap() == 1 {
                request.push(byte[0]);
            }
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\n{head}Content-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(&body);
            String::from_utf8(request).unwrap().to_lowercase()
        });
        (url, served)
    }
    /// `{"total_count":0}`, packed.
    const PACKED: &[u8] = &[
        31, 139, 8, 0, 0, 0, 0, 0, 2, 255, 171, 86, 42, 201, 47, 73, 204, 137, 79, 206, 47, 205,
        43, 81, 178, 50, 168, 5, 0, 203, 250, 160, 59, 17, 0, 0, 0,
    ];

    #[test]
    fn a_compressed_answer_is_asked_for_and_unpacked() {
        let (url, served) = answer("Content-Encoding: gzip\r\n", PACKED.to_vec());
        let response = api_client().unwrap().get(url).send().unwrap();
        assert_eq!(read_body(response).unwrap(), br#"{"total_count":0}"#);
        assert!(served.join().unwrap().contains("accept-encoding: gzip"));
    }

    #[test]
    fn the_size_limit_counts_unpacked_bytes() {
        let zeros = |length: usize| std::io::repeat(b'0').take(length as u64);
        assert_eq!(read_body(zeros(MAX_BODY)).unwrap().len(), MAX_BODY);
        assert_eq!(
            read_body(zeros(MAX_BODY + 1)),
            Err(TransportError::OutcomeUnknown)
        );
    }
}
