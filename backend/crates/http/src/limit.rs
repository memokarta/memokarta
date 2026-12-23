use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::Instant,
};

use axum::{
    extract::{ConnectInfo, Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};

const MAX_BUCKETS: usize = 4096;

#[derive(Clone)]
pub(crate) struct RateLimit {
    capacity: f64,
    refill_per_sec: f64,
    buckets: Arc<Mutex<HashMap<String, Bucket>>>,
}

struct Bucket {
    tokens: f64,
    updated: Instant,
}

impl RateLimit {
    pub(crate) fn new(burst: u32, per_minute: u32) -> Self {
        Self {
            capacity: f64::from(burst),
            refill_per_sec: f64::from(per_minute) / 60.0,
            buckets: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub(crate) fn check(&self, key: &str) -> bool {
        let now = Instant::now();
        let mut buckets = self
            .buckets
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if buckets.len() >= MAX_BUCKETS && !buckets.contains_key(key) {
            let idle = std::time::Duration::from_secs(600);

            buckets.retain(|_, bucket| now.duration_since(bucket.updated) < idle);

            if buckets.len() >= MAX_BUCKETS {
                buckets.clear();
            }
        }

        let entry = buckets.entry(key.to_owned()).or_insert(Bucket {
            tokens: self.capacity,
            updated: now,
        });
        let elapsed = now.duration_since(entry.updated).as_secs_f64();

        entry.tokens = (entry.tokens + elapsed * self.refill_per_sec).min(self.capacity);
        entry.updated = now;

        if entry.tokens >= 1.0 {
            entry.tokens -= 1.0;

            true
        } else {
            false
        }
    }
}

fn is_trusted_proxy(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

pub(crate) fn client_key(headers: &HeaderMap, peer: Option<SocketAddr>) -> String {
    let forwarded = peer.is_none_or(|addr| is_trusted_proxy(addr.ip()));

    if forwarded {
        if let Some(ip) = headers
            .get("cf-connecting-ip")
            .and_then(|value| value.to_str().ok())
            .map(str::trim)
            .filter(|value| !value.is_empty() && value.len() <= 64)
        {
            return ip.to_owned();
        }

        if let Some(ip) = headers
            .get("x-forwarded-for")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.rsplit(',').next())
            .map(str::trim)
            .filter(|value| !value.is_empty() && value.len() <= 64)
        {
            return ip.to_owned();
        }
    }

    peer.map_or_else(
        || "unknown".into(),
        |addr| addr.ip().to_string(),
    )
}

pub(crate) async fn enforce(
    State(limiter): State<RateLimit>,
    request: Request,
    next: Next,
) -> Response {
    let peer = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|info| info.0);
    let key = client_key(request.headers(), peer);

    if !limiter.check(&key) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(header::RETRY_AFTER, "60")],
        )
            .into_response();
    }

    next.run(request).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_limiter_blocks_after_burst() {
        let limiter = RateLimit::new(2, 60);

        assert!(limiter.check("203.0.113.1"));
        assert!(limiter.check("203.0.113.1"));
        assert!(!limiter.check("203.0.113.1"));
        assert!(limiter.check("203.0.113.2"));
    }

    #[test]
    fn extracts_forwarded_ip_only_from_trusted_proxies() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "cf-connecting-ip",
            "198.51.100.7".parse().unwrap(),
        );

        let proxy: SocketAddr = "172.18.0.2:44321".parse().unwrap();
        let public: SocketAddr = "203.0.113.9:51234".parse().unwrap();

        assert_eq!(
            client_key(&headers, Some(proxy)),
            "198.51.100.7"
        );
        assert_eq!(
            client_key(&headers, Some(public)),
            "203.0.113.9"
        );
    }
}
