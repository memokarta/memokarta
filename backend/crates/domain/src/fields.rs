use std::collections::BTreeSet;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::{Content, Error, Result, blocks::validate_link};

const KINDS: &[&str] = &["text", "badge", "code", "status", "link", "solid", "dashed"];
const TONES: &[&str] = &["neutral", "green", "blue", "red", "ok", "review", "gap"];

fn kind_schema(_: &mut SchemaGenerator) -> Schema {
    json_schema!({ "type":"string", "enum": KINDS })
}

fn tone_schema(_: &mut SchemaGenerator) -> Schema {
    json_schema!({ "type":"string", "enum": TONES })
}

#[derive(JsonSchema, Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CardField {
    /// Unique human-readable name. Also used as the collection column heading.
    pub name: String,
    /// For links, use the full HTTP(S) URL. For line swatches, use the legend caption.
    pub value: String,
    /// Optional shorter text on the canvas. Tables and inspectors keep the full value.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub short_value: String,
    /// Defaults to text. Solid and dashed draw line samples.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[schemars(schema_with = "kind_schema")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[schemars(schema_with = "tone_schema")]
    pub tone: String,
    /// Optional citation for this specific value.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub source_url: String,
    /// Defaults to the citation's hostname.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub source_label: String,
}

#[derive(JsonSchema, Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct TextDiff {
    pub title: String,
    /// Syntax language ID or alias. Unknown languages display as plain text.
    pub language: String,
    /// Baseline, up to 128 KiB. Empty for a new file.
    pub before: String,
    /// Second version, up to 128 KiB. Empty for a deletion.
    pub after: String,
    pub before_label: String,
    pub after_label: String,
    /// Optional short label displayed next to the comparison title.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub badge: String,
}

impl TextDiff {
    pub(crate) fn validate(&self, kind: &str) -> Result<()> {
        if !matches!(kind, "record" | "derivative") {
            return Err(Error::Invalid(
                "Text comparisons belong on records",
            ));
        }

        if self.before.len().max(self.after.len()) > 128 * 1024
            || self.title.len() > 512
            || self.badge.chars().count() > 128
            || self
                .before_label
                .len()
                .max(self.after_label.len())
                > 256
            || self.language.len() > 32
        {
            return Err(Error::Invalid(
                "Use up to 128 KiB per side and short labels",
            ));
        }

        if self.before.is_empty() && self.after.is_empty() {
            return Err(Error::Invalid(
                "Supply text on at least one side",
            ));
        }

        Ok(())
    }
}

impl Content {
    pub(crate) fn validate_fields(&self, kind: &str) -> Result<()> {
        if self.fields.is_empty() && self.composition.is_empty() {
            return Ok(());
        }

        if !matches!(
            kind,
            "note" | "record" | "derivative" | "document" | "image"
        ) {
            return Err(Error::Invalid(
                "Use fields on cards, notes, documents or images",
            ));
        }

        if self.fields.len() > 64 || self.composition.len() > self.fields.len() {
            return Err(Error::Invalid(
                "Use up to 64 fields and a valid composition",
            ));
        }

        let mut names = BTreeSet::new();

        for field in &self.fields {
            if field.name.is_empty()
                || field.name.trim() != field.name
                || field.name.len() > 128
                || !names.insert(&field.name)
                || field.value.len() > 8192
                || field.short_value.len() > 512
                || field.source_label.len() > 128
            {
                return Err(Error::Invalid(
                    "Use short, distinct field names and values",
                ));
            }

            if (!field.kind.is_empty() && !KINDS.contains(&field.kind.as_str()))
                || (!field.tone.is_empty() && !TONES.contains(&field.tone.as_str()))
            {
                return Err(Error::Invalid(
                    "Unknown field type or tone",
                ));
            }

            if field.kind == "link" {
                if field.value.is_empty() {
                    return Err(Error::Invalid(
                        "Link fields need a URL",
                    ));
                }

                validate_link(&field.value)?;
            }

            if !field.source_label.is_empty() && field.source_url.is_empty() {
                return Err(Error::Invalid(
                    "A citation label needs a source URL",
                ));
            }

            validate_link(&field.source_url)?;
        }

        for key in &self.composition {
            if !names.remove(key) {
                return Err(Error::Invalid(
                    "Show each existing field at most once",
                ));
            }
        }

        Ok(())
    }
}
