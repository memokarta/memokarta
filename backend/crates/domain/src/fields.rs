use std::collections::BTreeSet;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::{Content, Error, Result, blocks::validate_link_at};

const KINDS: &[&str] = &["text", "badge", "code", "status", "link", "solid", "dashed"];
const TONES: &[&str] = &["neutral", "green", "blue", "red"];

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
    /// Accent color for status, badge, and line swatch fields on paper cards.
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

impl Content {
    pub(crate) fn validate_fields_at(&self, kind: &str, prefix: &str) -> Result<()> {
        if self.fields.is_empty() && self.composition.is_empty() {
            return Ok(());
        }

        if !matches!(
            kind,
            "note" | "record" | "derivative" | "document" | "image"
        ) {
            return Err(Error::validation(format!(
                "{prefix}.fields: fields are only supported on record, note, derivative, document, or image items (got kind {kind:?})"
            )));
        }

        if self.fields.len() > 64 || self.composition.len() > self.fields.len() {
            return Err(Error::validation(format!(
                "{prefix}.fields: use up to 64 fields and a valid composition"
            )));
        }

        let mut names = BTreeSet::new();

        for (i, field) in self.fields.iter().enumerate() {
            let field_path = format!("{prefix}.fields[{i}]");
            if field.name.is_empty()
                || field.name.trim() != field.name
                || field.name.len() > 128
                || !names.insert(&field.name)
                || field.value.len() > 8192
                || field.short_value.len() > 512
                || field.source_label.len() > 128
            {
                return Err(Error::validation(format!(
                    "{field_path}: use short, distinct field names and values"
                )));
            }

            if !field.kind.is_empty() && !KINDS.contains(&field.kind.as_str()) {
                return Err(Error::validation(format!(
                    "{field_path}.kind: unknown field kind {:?}",
                    field.kind
                )));
            }

            if !field.tone.is_empty() && !TONES.contains(&field.tone.as_str()) {
                return Err(Error::validation(format!(
                    "{field_path}.tone: unknown field tone {:?}",
                    field.tone
                )));
            }

            if field.kind == "link" {
                if field.value.is_empty() {
                    return Err(Error::validation(format!(
                        "{field_path}.value: link fields require a URL"
                    )));
                }

                validate_link_at(
                    &format!("{field_path}.value"),
                    &field.value,
                )?;
            }

            if !field.source_label.is_empty() && field.source_url.is_empty() {
                return Err(Error::validation(format!(
                    "{field_path}.source_url: a citation label requires a source_url"
                )));
            }

            validate_link_at(
                &format!("{field_path}.source_url"),
                &field.source_url,
            )?;
        }

        for (i, key) in self.composition.iter().enumerate() {
            if !names.remove(key) {
                return Err(Error::validation(format!(
                    "{prefix}.composition[{i}]: unknown or duplicate field name {key:?}"
                )));
            }
        }

        Ok(())
    }
}
