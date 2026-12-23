use serde::Deserialize;
use serde_json::Value;

use crate::{Content, Error, Result};

#[derive(Default, Deserialize)]
#[serde(default)]
struct LegacyDiff {
    title: String,
    language: String,
    before: String,
    after: String,
    before_label: String,
    after_label: String,
    badge: String,
}

#[derive(Clone, Copy)]
struct DiffLine<'a> {
    sign: char,
    before: Option<u32>,
    after: Option<u32>,
    text: &'a str,
}

fn split_lines(value: &str) -> Vec<&str> {
    if value.is_empty() {
        return Vec::new();
    }

    value
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .collect()
}

// Compute a compact line diff for legacy TextDiff migration.
// Uses a bounded LCS over the trimmed changed middle, falling back to full
// replacement for very large inputs so startup migration stays fast.
fn diff_lines<'a>(before: &'a str, after: &'a str) -> Vec<DiffLine<'a>> {
    let left = split_lines(before);
    let right = split_lines(after);

    let prefix = left
        .iter()
        .zip(&right)
        .take_while(|(a, b)| a == b)
        .count();
    let max_suffix = (left.len() - prefix).min(right.len() - prefix);
    let suffix = left[prefix..]
        .iter()
        .rev()
        .zip(right[prefix..].iter().rev())
        .take(max_suffix)
        .take_while(|(a, b)| a == b)
        .count();

    let mid_left = &left[prefix..left.len() - suffix];
    let mid_right = &right[prefix..right.len() - suffix];

    let mut rows = Vec::with_capacity(left.len() + right.len());
    let mut a = 0u32;
    let mut b = 0u32;

    for &line in &left[..prefix] {
        a += 1;
        b += 1;
        rows.push(DiffLine {
            sign: ' ',
            before: Some(a),
            after: Some(b),
            text: line,
        });
    }

    const MAX_CELLS: usize = 2_000_000;
    if !mid_left.is_empty()
        && !mid_right.is_empty()
        && mid_left.len().saturating_mul(mid_right.len()) <= MAX_CELLS
    {
        let m = mid_left.len();
        let n = mid_right.len();
        let stride = n + 1;
        let mut dp = vec![0u32; (m + 1) * stride];

        for i in (0..m).rev() {
            for j in (0..n).rev() {
                dp[i * stride + j] = if mid_left[i] == mid_right[j] {
                    dp[(i + 1) * stride + (j + 1)] + 1
                } else {
                    dp[(i + 1) * stride + j].max(dp[i * stride + (j + 1)])
                };
            }
        }

        let mut i = 0;
        let mut j = 0;
        while i < m && j < n {
            if mid_left[i] == mid_right[j] {
                a += 1;
                b += 1;
                rows.push(DiffLine {
                    sign: ' ',
                    before: Some(a),
                    after: Some(b),
                    text: mid_left[i],
                });
                i += 1;
                j += 1;
            } else if dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)] {
                a += 1;
                rows.push(DiffLine {
                    sign: '-',
                    before: Some(a),
                    after: None,
                    text: mid_left[i],
                });
                i += 1;
            } else {
                b += 1;
                rows.push(DiffLine {
                    sign: '+',
                    before: None,
                    after: Some(b),
                    text: mid_right[j],
                });
                j += 1;
            }
        }
        while i < m {
            a += 1;
            rows.push(DiffLine {
                sign: '-',
                before: Some(a),
                after: None,
                text: mid_left[i],
            });
            i += 1;
        }
        while j < n {
            b += 1;
            rows.push(DiffLine {
                sign: '+',
                before: None,
                after: Some(b),
                text: mid_right[j],
            });
            j += 1;
        }
    } else {
        for &line in mid_left {
            a += 1;
            rows.push(DiffLine {
                sign: '-',
                before: Some(a),
                after: None,
                text: line,
            });
        }
        for &line in mid_right {
            b += 1;
            rows.push(DiffLine {
                sign: '+',
                before: None,
                after: Some(b),
                text: line,
            });
        }
    }

    for &line in &left[left.len() - suffix..] {
        a += 1;
        b += 1;
        rows.push(DiffLine {
            sign: ' ',
            before: Some(a),
            after: Some(b),
            text: line,
        });
    }

    rows
}

fn safe_fence(lines: &[DiffLine<'_>]) -> String {
    let mut longest = 2usize;

    for row in lines {
        let mut run = 0usize;
        for ch in row.text.chars() {
            if ch == '`' {
                run += 1;
                longest = longest.max(run);
            } else {
                run = 0;
            }
        }
    }

    "`".repeat(longest + 1)
}

fn append_legacy_diff(content: &mut Content, diff: LegacyDiff) {
    if diff.before.is_empty() && diff.after.is_empty() {
        for note in &mut content.notes {
            if let Some(anchor) = &mut note.anchor
                && matches!(
                    anchor.target.as_str(),
                    "before" | "after"
                )
            {
                anchor.target = "text".into();
                anchor.detached = true;
            }
        }
        return;
    }

    let rows = diff_lines(&diff.before, &diff.after);
    let fence = safe_fence(&rows);
    let lang = diff.language.trim();
    let info = if lang.is_empty()
        || lang.eq_ignore_ascii_case("text")
        || lang.eq_ignore_ascii_case("plaintext")
        || lang.eq_ignore_ascii_case("diff")
    {
        "diff".to_string()
    } else {
        format!("diff {lang}")
    };

    let mut heading_parts = Vec::new();
    let title = diff.title.trim();
    let badge = diff.badge.trim();
    let before_label = diff.before_label.trim();
    let after_label = diff.after_label.trim();

    if !title.is_empty() {
        heading_parts.push(title.to_string());
    }
    if !badge.is_empty() {
        heading_parts.push(badge.to_string());
    }
    if !before_label.is_empty() || !after_label.is_empty() {
        let left = if before_label.is_empty() {
            "Before"
        } else {
            before_label
        };
        let right = if after_label.is_empty() {
            "After"
        } else {
            after_label
        };
        heading_parts.push(format!("{left} -> {right}"));
    }

    let mut next = content
        .text
        .trim_end_matches(['\r', '\n'])
        .to_string();
    let mut line_no: u32 = if next.is_empty() {
        0
    } else {
        next.push_str("\n\n");
        split_lines(&next).len() as u32 - 1
    };

    if !heading_parts.is_empty() {
        next.push_str(&heading_parts.join(" · "));
        next.push('\n');
        line_no += 1;
    }

    next.push_str(&fence);
    next.push_str(&info);
    next.push('\n');
    line_no += 1;

    let mut before_map = std::collections::HashMap::new();
    let mut after_map = std::collections::HashMap::new();

    for row in &rows {
        line_no += 1;
        let rendered = format!("{}{}", row.sign, row.text);

        if let Some(b) = row.before {
            before_map.insert(b, (line_no, rendered.clone()));
        }
        if let Some(a) = row.after {
            after_map.insert(a, (line_no, rendered.clone()));
        }

        next.push_str(&rendered);
        next.push('\n');
    }

    next.push_str(&fence);
    content.text = next;

    for note in &mut content.notes {
        let Some(anchor) = &mut note.anchor else {
            continue;
        };

        let mapped = match anchor.target.as_str() {
            "before" => before_map.get(&anchor.line),
            "after" => after_map.get(&anchor.line),
            _ => continue,
        };

        anchor.target = "text".into();

        if anchor.detached {
            continue;
        }

        if let Some((new_line, quote)) = mapped {
            anchor.line = *new_line;
            anchor.quote.clone_from(quote);
        } else {
            anchor.detached = true;
        }
    }
}

/// Decode stored item JSON, migrating any legacy `content.diff` field by
/// appending a unified diff fence to `content.text` and remapping `before`/`after`
/// line note anchors to `target: "text"`.
pub fn decode_content_migrating_diff(raw: &str) -> Result<(Content, bool)> {
    if !raw.contains("\"diff\"") {
        let content = serde_json::from_str(raw).map_err(Error::internal)?;
        return Ok((content, false));
    }

    let mut value: Value = serde_json::from_str(raw).map_err(Error::internal)?;
    let legacy = value
        .as_object_mut()
        .and_then(|map| map.remove("diff"));

    let mut content: Content = serde_json::from_value(value).map_err(Error::internal)?;

    match legacy {
        Some(Value::Null) => Ok((content, true)),
        Some(diff_value) => {
            let diff: LegacyDiff =
                serde_json::from_value(diff_value).map_err(Error::internal)?;
            append_legacy_diff(&mut content, diff);
            Ok((content, true))
        }
        None => Ok((content, false)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_legacy_diff_into_fenced_block_and_remaps_anchors() -> Result<()> {
        let id = crate::id();
        let raw = serde_json::json!({
            "title": "Settings",
            "text": "Overview",
            "diff": {
                "title": "Changes",
                "language": "yaml",
                "before": "a: 1\nb: 2\nc: 3",
                "after": "a: 1\nb: 4\nc: 3",
                "before_label": "v1",
                "after_label": "v2",
                "badge": "Preview"
            },
            "notes": [
                {
                    "id": id,
                    "kind": "action",
                    "text": "Check change",
                    "anchor": { "target": "after", "line": 2, "quote": "b: 4" }
                }
            ]
        })
        .to_string();

        let (content, migrated) = decode_content_migrating_diff(&raw)?;
        assert!(migrated);
        assert_eq!(
            content.text,
            "Overview\n\nChanges · Preview · v1 -> v2\n```diff yaml\n a: 1\n-b: 2\n+b: 4\n c: 3\n```"
        );

        let anchor = content.notes[0].anchor.as_ref().unwrap();
        assert_eq!(anchor.target, "text");
        assert_eq!(anchor.line, 7);
        assert_eq!(anchor.quote, "+b: 4");
        assert!(!anchor.detached);

        // Resulting content validates cleanly with prepare_notes.
        let mut checked = content.clone();
        checked.prepare_notes(Some(&content))?;
        Ok(())
    }

    #[test]
    fn uses_longer_fence_when_diff_contains_triple_backticks() -> Result<()> {
        let raw = serde_json::json!({
            "text": "",
            "diff": {
                "language": "md",
                "before": "```js\n1\n```",
                "after": "```js\n2\n```"
            }
        })
        .to_string();

        let (content, migrated) = decode_content_migrating_diff(&raw)?;
        assert!(migrated);
        assert!(content.text.starts_with("````diff md\n"));
        assert!(content.text.ends_with("\n````"));
        Ok(())
    }
}
