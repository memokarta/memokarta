use std::collections::BTreeSet;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::{Content, Error, Result, blocks::validate_link, check_id, id};

fn kind_schema(_: &mut SchemaGenerator) -> Schema {
    json_schema!({ "type":"string", "enum":["info", "action"] })
}

fn target_schema(_: &mut SchemaGenerator) -> Schema {
    json_schema!({ "type":"string", "enum":["text", "before", "after"] })
}

#[derive(JsonSchema, Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoteAnchor {
    /// Card text or one side of the comparison. Omit the anchor for a whole-card note.
    #[schemars(schema_with = "target_schema")]
    pub target: String,
    /// One-based line number within the chosen text, independent of wrapping.
    pub line: u32,
    /// Captured by MemoKarta. Supply the expected text to guard against a changed line.
    #[serde(default)]
    pub quote: String,
    /// Set by MemoKarta if the original line can no longer be identified.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub detached: bool,
}

#[derive(JsonSchema, Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CardNote {
    /// Omit for a new note. Keep the UUID from get_item when editing or resolving.
    #[serde(default)]
    pub id: String,
    /// An informational note or an action that can be resolved and reopened.
    #[schemars(schema_with = "kind_schema")]
    pub kind: String,
    pub text: String,
    /// Optional attribution for quoted or imported material.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub attribution: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub source_url: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub source_label: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub resolved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<NoteAnchor>,
}

fn lines(value: &str) -> Vec<&str> {
    if value.is_empty() {
        return Vec::new();
    }

    value
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .collect()
}

impl NoteAnchor {
    fn capture(&mut self, source: &[&str]) -> Result<()> {
        let line = self
            .line
            .checked_sub(1)
            .and_then(|index| source.get(index as usize));

        let Some(&line) = line else {
            return Err(Error::Invalid(
                "Choose an existing line",
            ));
        };

        if self.detached || (!self.quote.is_empty() && self.quote != line) {
            return Err(Error::Conflict(
                "The selected line changed",
            ));
        }

        if line.len() > 8192 {
            return Err(Error::Invalid(
                "Choose a shorter line",
            ));
        }

        line.clone_into(&mut self.quote);

        Ok(())
    }
}

// Compute the unchanged boundaries once per source, even with many notes.
struct LineChanges<'a> {
    old: Vec<&'a str>,
    new: Vec<&'a str>,
    prefix: usize,
    suffix: usize,
}

impl<'a> LineChanges<'a> {
    fn between(before: &'a str, after: &'a str) -> Self {
        let old = lines(before);
        let new = lines(after);
        let prefix = old
            .iter()
            .zip(&new)
            .take_while(|(a, b)| a == b)
            .count();
        let suffix = old
            .iter()
            .rev()
            .zip(new.iter().rev())
            .take_while(|(a, b)| a == b)
            .count();

        Self { old, new, prefix, suffix }
    }

    fn destination(&self, index: usize, quote: &str) -> Option<usize> {
        let shorter = self.old.len().min(self.new.len());

        // Overlapping runs of identical lines admit multiple valid matches.
        if self.prefix + self.suffix > shorter
            && index >= shorter - self.suffix
            && index < self.prefix + self.old.len() - shorter
        {
            return None;
        }

        if index < self.prefix {
            return Some(index);
        }

        if index >= self.old.len() - self.suffix {
            return Some(self.new.len() - (self.old.len() - index));
        }

        if quote.trim().is_empty() {
            return None;
        }

        fn unique(lines: &[&str], quote: &str) -> Option<usize> {
            let mut indices = lines
                .iter()
                .enumerate()
                .filter(|(_, line)| **line == quote);
            let first = indices.next()?.0;

            indices.next().is_none().then_some(first)
        }

        unique(&self.old, quote)?;

        unique(&self.new, quote)
    }

    fn relocate(&self, anchor: &mut NoteAnchor) {
        if anchor.detached {
            return;
        }

        match self.destination(
            anchor.line as usize - 1,
            &anchor.quote,
        ) {
            Some(i) => anchor.line = i as u32 + 1,
            None => anchor.detached = true,
        }
    }
}

impl Content {
    pub fn open_actions(&self) -> u32 {
        self.notes
            .iter()
            .filter(|note| note.kind == "action" && !note.resolved)
            .count() as u32
    }

    pub fn prepare_notes(&mut self, previous: Option<&Self>) -> Result<()> {
        if self.notes.is_empty() {
            return Ok(());
        }

        if self.notes.len() > 128 {
            return Err(Error::Invalid(
                "Use up to 128 notes per card",
            ));
        }

        let mut ids = BTreeSet::new();
        let mut bytes = 0;

        for note in &mut self.notes {
            if note.id.is_empty() {
                note.id = id();
            }

            check_id(&note.id)?;
            validate_link(&note.source_url)?;

            if !ids.insert(note.id.clone())
                || !matches!(
                    note.kind.as_str(),
                    "info" | "action"
                )
                || (note.kind != "action" && note.resolved)
                || note.text.trim().is_empty()
                || note.text.len() > 8192
                || note.attribution.len() > 256
                || note.source_label.len() > 128
                || (note.source_url.is_empty() && !note.source_label.is_empty())
                || note.anchor.as_ref().is_some_and(|anchor| {
                    !matches!(
                        anchor.target.as_str(),
                        "text" | "before" | "after"
                    )
                })
            {
                return Err(Error::Invalid(
                    "Invalid note, citation or line target",
                ));
            }

            bytes += note.text.len() + note.source_url.len();
        }

        let diff = self.diff.as_ref();
        let old_diff = previous.and_then(|content| content.diff.as_ref());

        for (target, before, after) in [
            (
                "text",
                previous.map(|value| &value.text),
                Some(&self.text),
            ),
            (
                "before",
                old_diff.map(|value| &value.before),
                diff.map(|value| &value.before),
            ),
            (
                "after",
                old_diff.map(|value| &value.after),
                diff.map(|value| &value.after),
            ),
        ] {
            if !self.notes.iter().any(|note| {
                note.anchor
                    .as_ref()
                    .is_some_and(|a| a.target == target)
            }) {
                continue;
            }

            let before = before.map(String::as_str).unwrap_or_default();
            let after = after.map(String::as_str).unwrap_or_default();
            let mut changes = None;

            for note in &mut self.notes {
                let Some(anchor) = note
                    .anchor
                    .as_mut()
                    .filter(|a| a.target == target)
                else {
                    continue;
                };

                let saved = previous
                    .and_then(|content| {
                        content
                            .notes
                            .iter()
                            .find(|old| old.id == note.id)
                    })
                    .and_then(|old| old.anchor.as_ref());

                let existing = saved == Some(anchor);

                if !existing || before != after {
                    let updates =
                        changes.get_or_insert_with(|| LineChanges::between(before, after));

                    if existing {
                        updates.relocate(anchor);
                    } else {
                        anchor.capture(&updates.new)?;
                    }
                }

                bytes += anchor.quote.len();
            }
        }

        if bytes > 256 * 1024 {
            return Err(Error::Invalid(
                "Notes exceed 256 KiB",
            ));
        }

        Ok(())
    }

    pub fn edit_text(&mut self, value: String) {
        let anchors = self.notes.iter_mut().filter_map(|note| {
            note.anchor
                .as_mut()
                .filter(|anchor| anchor.target == "text" && !anchor.detached)
        });
        let mut anchors = anchors.peekable();

        if anchors.peek().is_some() && self.text != value {
            let changes = LineChanges::between(&self.text, &value);

            for anchor in anchors {
                changes.relocate(anchor);
            }
        }

        self.text = value;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn annotated(text: &str, line: u32) -> Result<Content> {
        let mut content = Content {
            text: text.into(),
            notes: vec![CardNote {
                kind: "action".into(),
                text: "Check".into(),
                anchor: Some(NoteAnchor {
                    target: "text".into(),
                    line,
                    ..Default::default()
                }),
                ..Default::default()
            }],
            ..Default::default()
        };

        content.prepare_notes(None)?;

        Ok(content)
    }

    #[test]
    fn moves_with_a_unique_line_and_preserves_a_missing_quote() -> Result<()> {
        let mut content = annotated("A\r\nПример\r\nC", 2)?;

        content.edit_text("C\nD\nПример".into());
        let anchor = content.notes[0].anchor.as_ref().unwrap();

        assert_eq!(anchor.line, 3);
        assert_eq!(anchor.quote, "Пример");
        assert!(!anchor.detached);

        content.edit_text("Different".into());
        let anchor = content.notes[0].anchor.as_ref().unwrap();

        assert!(anchor.detached);
        assert_eq!(anchor.quote, "Пример");
        assert_eq!(content.open_actions(), 1);

        Ok(())
    }

    #[test]
    fn ambiguous_repetitions_do_not_silently_change_the_target() -> Result<()> {
        let mut content = annotated("A\nB\nC", 2)?;

        content.edit_text("A\nB\nB\nC".into());
        assert!(
            content.notes[0]
                .anchor
                .as_ref()
                .unwrap()
                .detached
        );

        let mut repeated = annotated("A\nB\nB\nC", 2)?;

        repeated.edit_text("A\nB\nC".into());
        assert!(
            repeated.notes[0]
                .anchor
                .as_ref()
                .unwrap()
                .detached
        );

        Ok(())
    }

    #[test]
    fn rejects_invalid_line_numbers_and_duplicate_ids() -> Result<()> {
        assert!(annotated("A", 0).is_err());
        assert!(annotated("A", 2).is_err());

        let mut content = annotated("A", 1)?;
        content.notes.push(content.notes[0].clone());

        assert!(content.prepare_notes(None).is_err());

        Ok(())
    }
}
