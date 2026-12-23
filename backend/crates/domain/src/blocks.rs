use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::{Content, Error, KINDS, Result, check_id_at, format_path};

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
    /// Open an item in the current board's inspector. The target item must already exist or be created in the same apply_changes batch.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub item_id: String,
    /// Switch to a board in this workspace. The target board must already exist or be created in the same apply_changes batch.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub board_id: String,
    /// Focus a frame on this board. Use the frame item ID (not its placement ID). The target frame must already exist or be created in the same apply_changes batch.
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
    pub fn target_field(&self) -> Option<(&'static str, &str)> {
        [
            (
                "board_id",
                self.board_id.as_str(),
            ),
            (
                "frame_id",
                self.frame_id.as_str(),
            ),
            (
                "item_id",
                self.item_id.as_str(),
            ),
        ]
        .into_iter()
        .find(|(_, id)| !id.is_empty())
    }

    pub fn target(&self) -> Option<&str> {
        self.target_field().map(|(_, id)| id)
    }

    fn validate_at(&self, tabs: bool, path: &str) -> Result<()> {
        let destinations = [&self.url, &self.item_id, &self.board_id, &self.frame_id]
            .into_iter()
            .filter(|value| !value.is_empty())
            .count();

        if self.label.trim().is_empty() || self.label.len() > 1024 || destinations > 1 {
            return Err(Error::validation(format!(
                "{path}: supply a non-empty label (<=1024 chars) and at most one destination (url, item_id, board_id, or frame_id)"
            )));
        }

        if tabs && self.board_id.is_empty() && self.frame_id.is_empty() {
            return Err(Error::validation(format!(
                "{path}: a tab row requires either board_id or frame_id"
            )));
        }

        if let Some((field, id)) = self.target_field() {
            check_id_at(&format_path(path, field), id)?;
        }

        validate_link_at(
            &format_path(path, "url"),
            &self.url,
        )
    }
}

pub(crate) fn validate_link(value: &str) -> Result<()> {
    validate_link_at("url", value)
}

pub(crate) fn validate_link_at(path: &str, value: &str) -> Result<()> {
    if value.is_empty() {
        return Ok(());
    }

    let url = url::Url::parse(value).map_err(|_| {
        Error::validation(format!(
            "{path}: invalid URL {value:?}"
        ))
    })?;

    if value.len() > 4096 || !matches!(url.scheme(), "http" | "https") || !url.has_host() {
        return Err(Error::validation(format!(
            "{path}: only HTTP(S) web links up to 4096 characters are supported, got {value:?}"
        )));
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

    pub(crate) fn validate_display_at(&self, kind: &str, prefix: &str) -> Result<()> {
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
            return Err(Error::validation(format!(
                "{}: unsupported display layout {layout:?} for kind {kind:?}",
                format_path(prefix, "properties.display")
            )));
        }

        if !matches!(
            value("source_icon"),
            "" | "link" | "file" | "globe" | "code" | "pen" | "none"
        ) {
            return Err(Error::validation(format!(
                "{}: unsupported source_icon {:?}",
                format_path(
                    prefix,
                    "properties.source_icon"
                ),
                value("source_icon")
            )));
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
                return Err(Error::validation(format!(
                    "{}: use an image_position from 0% to 100%, got {crop:?}",
                    format_path(
                        prefix,
                        "properties.image_position"
                    )
                )));
            }

            validate_link_at(
                &format_path(prefix, "properties.link_url"),
                value("link_url"),
            )?;
        }

        if let Some(target) = self.destination(kind) {
            let field = if self
                .properties
                .get("board_id")
                .is_some_and(|v| !v.is_empty())
            {
                "properties.board_id"
            } else {
                "properties.item_id"
            };
            check_id_at(
                &format_path(prefix, field),
                target,
            )?;

            if (!value("item_id").is_empty() && !value("board_id").is_empty())
                || (kind == "image" && !value("link_url").is_empty())
            {
                return Err(Error::validation(format!(
                    "{}: choose only one link destination (item_id, board_id, or link_url)",
                    format_path(prefix, "properties")
                )));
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

    pub(crate) fn validate_rows_at(&self, kind: &str, prefix: &str) -> Result<()> {
        if (!self.rows.is_empty() && !matches!(kind, "list" | "tabs"))
            || (!self.columns.is_empty() && kind != "columns")
        {
            return Err(Error::validation(format!(
                "{prefix}: rows or columns do not match kind {kind:?}"
            )));
        }

        if self.columns.len() > 8
            || self
                .columns
                .iter()
                .any(|column| column.title.len() > 512)
            || self.all_rows().count() > 256
            || (kind == "tabs" && self.rows.len() > 24)
        {
            return Err(Error::validation(format!(
                "{prefix}: too many rows, tabs or columns"
            )));
        }

        for (i, row) in self.rows.iter().enumerate() {
            let row_path = format!("{}.rows[{i}]", prefix);
            row.validate_at(kind == "tabs", &row_path)?;
        }

        for (c, column) in self.columns.iter().enumerate() {
            for (r, row) in column.rows.iter().enumerate() {
                let row_path = format!(
                    "{}.columns[{c}].rows[{r}]",
                    prefix
                );
                row.validate_at(kind == "tabs", &row_path)?;
            }
        }

        Ok(())
    }
}
