use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    time::Duration,
};

use bytes::Bytes;
use mind_domain::{Error, Result};
use url::{Host, Url};

const MAX_URL_BYTES: usize = 8192;
const MAX_REDIRECTS: usize = 5;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Copy)]
enum Policy {
    Public,
    #[cfg(test)]
    LoopbackTest,
}

impl Policy {
    fn allows_ip(self, ip: IpAddr) -> bool {
        match self {
            Self::Public => is_public_ip(ip),
            #[cfg(test)]
            Self::LoopbackTest => ip.is_loopback(),
        }
    }
}

pub(crate) fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_ipv4(v4),
        IpAddr::V6(v6) => is_public_ipv6(v6),
    }
}

fn is_public_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();

    !(a == 0
        || a == 10
        || (a == 100 && (64..=127).contains(&b))
        || a == 127
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 0 && c == 0)
        || (a == 192 && b == 0 && c == 2)
        || (a == 192 && b == 88 && c == 99)
        || (a == 192 && b == 168)
        || (a == 198 && (18..=19).contains(&b))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
        || a >= 224)
}

fn is_public_ipv6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();

    // Only allow global unicast (2000::/3), excluding special-purpose sub-blocks.
    if (s[0] & 0xe000) != 0x2000 {
        return false;
    }

    // 2001::/23 (IETF Protocol Assignments, Teredo, Benchmarking, ORCHID)
    if s[0] == 0x2001 && s[1] < 0x0200 {
        return false;
    }

    // 2001:db8::/32 (Documentation)
    if s[0] == 0x2001 && s[1] == 0x0db8 {
        return false;
    }

    // 2002::/16 (6to4, can embed private IPv4 addresses)
    if s[0] == 0x2002 {
        return false;
    }

    // 3fff::/20 (Documentation, RFC 9637)
    if s[0] == 0x3fff && s[1] < 0x1000 {
        return false;
    }

    true
}

fn validate_url(raw: &str, policy: Policy) -> Result<Url> {
    if raw.is_empty() || raw.len() > MAX_URL_BYTES {
        return Err(Error::Invalid(
            "Use a public HTTPS URL",
        ));
    }

    let url = Url::parse(raw).map_err(|_| Error::Invalid("Use a public HTTPS URL"))?;

    if !url.username().is_empty() || url.password().is_some() || !url.has_host() {
        return Err(Error::Invalid(
            "Use a public HTTPS URL",
        ));
    }

    match policy {
        Policy::Public => {
            if url.scheme() != "https" || url.port_or_known_default() != Some(443) {
                return Err(Error::Invalid(
                    "Use a public HTTPS URL",
                ));
            }
        }
        #[cfg(test)]
        Policy::LoopbackTest => {
            if !matches!(url.scheme(), "http" | "https") {
                return Err(Error::Invalid(
                    "Use a public HTTPS URL",
                ));
            }
        }
    }

    Ok(url)
}

async fn resolve_and_check(
    url: &Url,
    policy: Policy,
) -> Result<(
    Option<String>,
    Vec<SocketAddr>,
)> {
    let port = url
        .port_or_known_default()
        .ok_or(Error::Invalid(
            "Use a public HTTPS URL",
        ))?;

    let (domain, addrs) = match url.host() {
        Some(Host::Domain(domain)) => {
            let resolved: Vec<SocketAddr> = tokio::net::lookup_host((domain, port))
                .await
                .map_err(|_| Error::Invalid("Could not download file from URL"))?
                .collect();

            if resolved.is_empty() {
                return Err(Error::Invalid(
                    "Could not download file from URL",
                ));
            }

            (
                Some(domain.to_owned()),
                resolved,
            )
        }
        Some(Host::Ipv4(v4)) => (
            None,
            vec![SocketAddr::new(IpAddr::V4(v4), port)],
        ),
        Some(Host::Ipv6(v6)) => (
            None,
            vec![SocketAddr::new(IpAddr::V6(v6), port)],
        ),
        None => {
            return Err(Error::Invalid(
                "Use a public HTTPS URL",
            ));
        }
    };

    if !addrs
        .iter()
        .all(|addr| policy.allows_ip(addr.ip()))
    {
        return Err(Error::Invalid(
            "URL host is not allowed",
        ));
    }

    Ok((domain, addrs))
}

pub(crate) async fn fetch_public_url(raw: &str, max_bytes: usize) -> Result<Bytes> {
    fetch_with_policy(raw, max_bytes, Policy::Public).await
}

async fn fetch_with_policy(raw: &str, max_bytes: usize, policy: Policy) -> Result<Bytes> {
    let mut current = validate_url(raw, policy)?;

    for hop in 0..=MAX_REDIRECTS {
        let (domain, addrs) = resolve_and_check(&current, policy).await?;
        let mut builder = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .no_proxy();

        if let Some(domain) = &domain {
            builder = builder.resolve_to_addrs(domain, &addrs);
        }

        let client = builder.build().map_err(Error::internal)?;
        let mut response = client
            .get(current.clone())
            .header(
                reqwest::header::USER_AGENT,
                concat!(
                    "MemoKarta/",
                    env!("CARGO_PKG_VERSION")
                ),
            )
            .send()
            .await
            .map_err(|_| Error::Invalid("Could not download file from URL"))?;
        let status = response.status();

        if matches!(
            status.as_u16(),
            301 | 302 | 303 | 307 | 308
        ) {
            if hop == MAX_REDIRECTS {
                return Err(Error::Invalid(
                    "Too many redirects",
                ));
            }

            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or(Error::Invalid(
                    "Could not download file from URL",
                ))?;
            let next = current
                .join(location)
                .map_err(|_| Error::Invalid("Use a public HTTPS URL"))?;

            current = validate_url(next.as_str(), policy)?;
            continue;
        }

        if !status.is_success() {
            return Err(Error::Invalid(
                "Could not download file from URL",
            ));
        }

        if response
            .content_length()
            .is_some_and(|len| len > max_bytes as u64)
        {
            return Err(Error::Invalid(
                "Choose a file up to 16 MB",
            ));
        }

        let mut data = Vec::with_capacity(
            response
                .content_length()
                .map(|len| (len as usize).min(max_bytes))
                .unwrap_or(0),
        );

        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| Error::Invalid("Could not download file from URL"))?
        {
            if data.len().saturating_add(chunk.len()) > max_bytes {
                return Err(Error::Invalid(
                    "Choose a file up to 16 MB",
                ));
            }

            data.extend_from_slice(&chunk);
        }

        if data.is_empty() {
            return Err(Error::Invalid(
                "Choose a file up to 16 MB",
            ));
        }

        return Ok(Bytes::from(data));
    }

    Err(Error::Invalid(
        "Too many redirects",
    ))
}

#[cfg(test)]
mod tests {
    use axum::{
        Router,
        body::Body,
        http::{StatusCode, header},
        response::IntoResponse,
        routing::get,
    };
    use tokio::net::TcpListener;

    use super::*;

    #[test]
    fn public_ip_policy_blocks_non_global_addresses() {
        let blocked = [
            "0.0.0.0",
            "0.1.2.3",
            "10.0.0.1",
            "100.64.0.1",
            "100.127.255.254",
            "127.0.0.1",
            "169.254.169.254",
            "172.16.0.1",
            "172.31.255.254",
            "192.0.0.1",
            "192.0.2.1",
            "192.88.99.1",
            "192.168.1.1",
            "198.18.0.1",
            "198.51.100.1",
            "203.0.113.1",
            "224.0.0.1",
            "240.0.0.1",
            "255.255.255.255",
            "::",
            "::1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "64:ff9b::127.0.0.1",
            "fc00::1",
            "fd12:3456::1",
            "fe80::1",
            "ff02::1",
            "2001:db8::1",
            "2001::1",
            "2002:7f00:1::1",
            "3fff::1",
        ];

        for raw in blocked {
            let ip: IpAddr = raw.parse().unwrap();
            assert!(
                !is_public_ip(ip),
                "expected {raw} to be blocked"
            );
        }

        let allowed = [
            "1.1.1.1",
            "8.8.8.8",
            "93.184.216.34",
            "100.63.255.255",
            "100.128.0.1",
            "172.32.0.1",
            "2606:4700:4700::1111",
            "2001:4860:4860::8888",
        ];

        for raw in allowed {
            let ip: IpAddr = raw.parse().unwrap();
            assert!(
                is_public_ip(ip),
                "expected {raw} to be allowed"
            );
        }
    }

    #[tokio::test]
    async fn public_url_policy_rejects_unsafe_urls() {
        for raw in [
            "",
            "http://example.com/a.png",
            "file:///etc/passwd",
            "ftp://example.com/a.png",
            "https://user:pass@example.com/a.png",
            "https://example.com:8443/a.png",
            "https://127.0.0.1/a.png",
            "https://169.254.169.254/latest/meta-data/",
            "https://10.0.0.1/a.png",
            "https://[::1]/a.png",
            "https://[::ffff:127.0.0.1]/a.png",
        ] {
            let result = fetch_public_url(raw, 1024).await;
            assert!(
                result.is_err(),
                "expected {raw} to be rejected"
            );
        }
    }

    #[tokio::test]
    async fn fetch_handles_redirects_size_limits_and_errors() {
        let app = Router::new()
            .route(
                "/ok",
                get(|| async { b"\x89PNG\r\n\x1a\nhello".to_vec() }),
            )
            .route(
                "/redirect",
                get(|| async {
                    (
                        StatusCode::FOUND,
                        [(header::LOCATION, "/ok")],
                    )
                }),
            )
            .route(
                "/loop",
                get(|| async {
                    (
                        StatusCode::FOUND,
                        [(header::LOCATION, "/loop")],
                    )
                }),
            )
            .route(
                "/redirect-bad",
                get(|| async {
                    (
                        StatusCode::FOUND,
                        [(
                            header::LOCATION,
                            "file:///etc/passwd",
                        )],
                    )
                }),
            )
            .route(
                "/empty",
                get(|| async { Vec::<u8>::new() }),
            )
            .route(
                "/too-big",
                get(|| async { vec![b'x'; 2048] }),
            )
            .route(
                "/stream-too-big",
                get(|| async {
                    let stream = futures_util::stream::iter(vec![
                        Ok::<_, std::io::Error>(Bytes::from(vec![b'a'; 600])),
                        Ok(Bytes::from(vec![b'b'; 600])),
                    ]);

                    Body::from_stream(stream).into_response()
                }),
            )
            .route(
                "/missing",
                get(|| async { StatusCode::NOT_FOUND }),
            );

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(axum::serve(listener, app).into_future());
        let base = format!("http://{addr}");

        let ok = fetch_with_policy(
            &format!("{base}/ok"),
            1024,
            Policy::LoopbackTest,
        )
        .await
        .unwrap();
        assert_eq!(
            &ok[..],
            b"\x89PNG\r\n\x1a\nhello"
        );

        let redirected = fetch_with_policy(
            &format!("{base}/redirect"),
            1024,
            Policy::LoopbackTest,
        )
        .await
        .unwrap();
        assert_eq!(redirected, ok);

        for path in [
            "/loop",
            "/redirect-bad",
            "/empty",
            "/too-big",
            "/stream-too-big",
            "/missing",
        ] {
            assert!(
                fetch_with_policy(
                    &format!("{base}{path}"),
                    1024,
                    Policy::LoopbackTest
                )
                .await
                .is_err(),
                "expected {path} to fail"
            );
        }

        server.abort();
        let _ = server.await;
    }
}
