use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::{Content, Error, KINDS, Result, check_id};

pub fn kind_schema(_: &mut SchemaGenerator) -> Schema {
    json_schema!({ "type": "string", "enum": KINDS })
}

#[derive(JsonSchema, Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BlockRow {
    /// Visible text. Supply at most one destination. Tabs require a board or frame.
    pub label: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub url: String,
    /// Open an item in the current board's inspector.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub item_id: String,
    /// Switch to a board in this workspace.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub board_id: String,
    /// Focus a frame on this board. Use the frame item ID, not its placement ID.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub frame_id: String,
}

#[derive(JsonSchema, Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BlockColumn {
    pub title: String,
    pub rows: Vec<BlockRow>,
}

impl BlockRow {
    pub fn target(&self) -> Option<&str> {
        [&self.board_id, &self.frame_id, &self.item_id]
            .into_iter()
            .find(|id| !id.is_empty())
            .map(String::as_str)
    }

    fn validate(&self, tabs: bool) -> Result<()> {
        let destinations = [&self.url, &self.item_id, &self.board_id, &self.frame_id]
            .into_iter()
            .filter(|value| !value.is_empty())
            .count();

        if self.label.trim().is_empty() || self.label.len() > 1024 || destinations > 1 {
            return Err(Error::Invalid(
                "Supply a row label and at most one destination",
            ));
        }

        if tabs && self.board_id.is_empty() && self.frame_id.is_empty() {
            return Err(Error::Invalid(
                "A tab needs a board or frame",
            ));
        }

        if let Some(id) = self.target() {
            check_id(id)?;
        }

        validate_link(&self.url)
    }
}

pub(crate) fn validate_link(value: &str) -> Result<()> {
    if value.is_empty() {
        return Ok(());
    }

    let url = url::Url::parse(value).map_err(|_| Error::Invalid("Invalid link"))?;

    if value.len() > 4096 || !matches!(url.scheme(), "http" | "https") || !url.has_host() {
        return Err(Error::Invalid(
            "Only web links are supported",
        ));
    }

    Ok(())
}

impl Content {
    pub fn destination(&self, kind: &str) -> Option<&str> {
        if !matches!(
            (
                kind,
                self.properties
                    .get("display")
                    .map(String::as_str)
            ),
            ("image", Some("preview"))
                | (
                    "bookmark",
                    Some("destination")
                )
        ) {
            return None;
        }

        ["board_id", "item_id"]
            .iter()
            .filter_map(|key| self.properties.get(*key))
            .find(|value| !value.is_empty())
            .map(String::as_str)
    }

    pub(crate) fn validate_display(&self, kind: &str) -> Result<()> {
        let display = self
            .properties
            .get("display")
            .map(String::as_str);
        let value = |key| {
            self.properties
                .get(key)
                .map(String::as_str)
                .unwrap_or_default()
        };

        if let Some(layout) = display
            && !matches!(
                (kind, layout),
                (
                    "record" | "note" | "derivative",
                    "compact"
                ) | ("document", "summary")
                    | ("image", "cover" | "preview")
                    | ("bookmark", "destination")
            )
        {
            return Err(Error::Invalid(
                "Choose a supported card layout",
            ));
        }

        if !matches!(
            value("source_icon"),
            "" | "link" | "file" | "globe" | "code" | "pen" | "none"
        ) {
            return Err(Error::Invalid(
                "Choose a supported source icon",
            ));
        }

        if kind == "image"
            && matches!(
                display,
                Some("cover" | "preview")
            )
        {
            let crop = value("image_position");

            if !crop.is_empty()
                && !crop
                    .strip_suffix('%')
                    .and_then(|s| s.parse::<u8>().ok())
                    .is_some_and(|n| n <= 100)
            {
                return Err(Error::Invalid(
                    "Use an image position from 0% to 100%",
                ));
            }

            validate_link(value("link_url"))?;
        }

        if let Some(target) = self.destination(kind) {
            check_id(target)?;

            if (!value("item_id").is_empty() && !value("board_id").is_empty())
                || (kind == "image" && !value("link_url").is_empty())
            {
                return Err(Error::Invalid(
                    "Choose one link destination",
                ));
            }
        }

        Ok(())
    }

    pub fn all_rows(&self) -> impl Iterator<Item = &BlockRow> {
        self.rows.iter().chain(
            self.columns
                .iter()
                .flat_map(|column| &column.rows),
        )
    }

    pub(crate) fn validate_rows(&self, kind: &str) -> Result<()> {
        if (!self.rows.is_empty() && !matches!(kind, "list" | "tabs"))
            || (!self.columns.is_empty() && kind != "columns")
        {
            return Err(Error::Invalid(
                "Rows or columns do not match this block",
            ));
        }

        if self.columns.len() > 8
            || self
                .columns
                .iter()
                .any(|column| column.title.len() > 512)
            || self.all_rows().count() > 256
            || (kind == "tabs" && self.rows.len() > 24)
        {
            return Err(Error::Invalid(
                "Too many rows, tabs or columns",
            ));
        }

        for row in self.all_rows() {
            row.validate(kind == "tabs")?;
        }

        Ok(())
    }
}
