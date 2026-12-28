use mind_domain as d;

use crate::proto::mind::v1::*;

impl From<d::User> for User {
    fn from(user: d::User) -> Self {
        Self {
            id: user.id,
            email: user.email,
            name: user.name,
            ..Default::default()
        }
    }
}

impl From<d::Workspace> for Workspace {
    fn from(space: d::Workspace) -> Self {
        Self {
            id: space.id,
            home: space.home,
            name: space.name,
            role: space.role.key().into(),
            personal: space.personal,
            ..Default::default()
        }
    }
}

impl From<d::BlockRow> for BlockRow {
    fn from(row: d::BlockRow) -> Self {
        Self {
            label: row.label,
            url: row.url,
            item_id: row.item_id,
            board_id: row.board_id,
            frame_id: row.frame_id,
            ..Default::default()
        }
    }
}

impl From<BlockRow> for d::BlockRow {
    fn from(row: BlockRow) -> Self {
        Self {
            label: row.label,
            url: row.url,
            item_id: row.item_id,
            board_id: row.board_id,
            frame_id: row.frame_id,
        }
    }
}

impl From<d::BlockColumn> for BlockColumn {
    fn from(column: d::BlockColumn) -> Self {
        Self {
            title: column.title,
            rows: column
                .rows
                .into_iter()
                .map(Into::into)
                .collect(),
            ..Default::default()
        }
    }
}

impl From<BlockColumn> for d::BlockColumn {
    fn from(column: BlockColumn) -> Self {
        Self {
            title: column.title,
            rows: column
                .rows
                .into_iter()
                .map(Into::into)
                .collect(),
        }
    }
}

impl From<d::CardField> for CardField {
    fn from(field: d::CardField) -> Self {
        Self {
            name: field.name,
            value: field.value,
            short_value: field.short_value,
            kind: field.kind,
            tone: field.tone,
            source_url: field.source_url,
            source_label: field.source_label,
            ..Default::default()
        }
    }
}

impl From<CardField> for d::CardField {
    fn from(field: CardField) -> Self {
        Self {
            name: field.name,
            value: field.value,
            short_value: field.short_value,
            kind: field.kind,
            tone: field.tone,
            source_url: field.source_url,
            source_label: field.source_label,
        }
    }
}

impl From<d::CardNote> for CardNote {
    fn from(note: d::CardNote) -> Self {
        Self {
            id: note.id,
            kind: note.kind,
            text: note.text,
            attribution: note.attribution,
            source_url: note.source_url,
            source_label: note.source_label,
            resolved: note.resolved,
            anchor: note
                .anchor
                .map(|anchor| NoteAnchor {
                    target: anchor.target,
                    line: anchor.line,
                    quote: anchor.quote,
                    detached: anchor.detached,
                    ..Default::default()
                })
                .into(),
            ..Default::default()
        }
    }
}

impl From<CardNote> for d::CardNote {
    fn from(note: CardNote) -> Self {
        Self {
            id: note.id,
            kind: note.kind,
            text: note.text,
            attribution: note.attribution,
            source_url: note.source_url,
            source_label: note.source_label,
            resolved: note.resolved,
            anchor: note
                .anchor
                .into_option()
                .map(|anchor| d::NoteAnchor {
                    target: anchor.target,
                    line: anchor.line,
                    quote: anchor.quote,
                    detached: anchor.detached,
                }),
        }
    }
}

impl From<d::Content> for Content {
    fn from(content: d::Content) -> Self {
        Self {
            title: content.title,
            text: content.text,
            color: content.color,
            url: content.url,
            tags: content.tags,
            fields: content
                .fields
                .into_iter()
                .map(Into::into)
                .collect(),
            composition: content.composition,
            notes: content
                .notes
                .into_iter()
                .map(Into::into)
                .collect(),
            rows: content
                .rows
                .into_iter()
                .map(Into::into)
                .collect(),
            columns: content
                .columns
                .into_iter()
                .map(Into::into)
                .collect(),
            properties: content.properties.into_iter().collect(),
            ..Default::default()
        }
    }
}

impl From<Content> for d::Content {
    fn from(content: Content) -> Self {
        Self {
            title: content.title,
            text: content.text,
            color: content.color,
            url: content.url,
            tags: content.tags,
            fields: content
                .fields
                .into_iter()
                .map(Into::into)
                .collect(),
            composition: content.composition,
            notes: content
                .notes
                .into_iter()
                .map(Into::into)
                .collect(),
            rows: content
                .rows
                .into_iter()
                .map(Into::into)
                .collect(),
            columns: content
                .columns
                .into_iter()
                .map(Into::into)
                .collect(),
            properties: content.properties.into_iter().collect(),
        }
    }
}

impl From<d::CollectionPreview> for CollectionPreview {
    fn from(preview: d::CollectionPreview) -> Self {
        Self {
            count: preview.count,
            entries: preview
                .entries
                .into_iter()
                .map(|entry| CollectionEntry {
                    id: entry.id,
                    kind: entry.kind,
                    label: entry.label,
                    color: entry.color,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }
}

pub(crate) fn item(value: d::Item, user: &str) -> Item {
    Item {
        workspace_id: if user.is_empty() {
            String::new()
        } else {
            value.workspace_id
        },
        note_count: value.note_count,
        open_actions: value.open_actions,
        master: value
            .master
            .map(|origin| CardMaster {
                id: origin.id,
                version: origin.version,
                ..Default::default()
            })
            .into(),
        id: value.id,
        kind: value.kind,
        can_manage: !user.is_empty() && value.author == user && !value.parent.is_empty(),
        content: Content::from(value.content).into(),
        parent: value.parent,
        author: value.author,
        visibility: value.visibility,
        readers: value.readers,
        asset_id: value.asset_id,
        version: value.version,
        epoch: value.epoch,
        updated_at: value.updated_at as f64,
        ..Default::default()
    }
}

pub(crate) fn items(values: Vec<d::Item>, user: &str) -> Vec<Item> {
    values
        .into_iter()
        .map(|value| item(value, user))
        .collect()
}

pub(crate) fn board(value: d::Board, user: &str) -> Board {
    Board {
        workspace_id: value.board.workspace_id.clone(),
        board: item(value.board, user).into(),
        items: items(value.items, user),
        ancestors: items(value.ancestors, user),
        placements: value
            .layout
            .placements
            .into_values()
            .map(Into::into)
            .collect(),
        connections: value
            .layout
            .connections
            .into_values()
            .map(Into::into)
            .collect(),
        can_edit: value.can_edit,
        ..Default::default()
    }
}

impl From<d::Placement> for Placement {
    fn from(p: d::Placement) -> Self {
        Self {
            id: p.id,
            item_id: p.item_id,
            x: p.x,
            y: p.y,
            width: p.width,
            height: p.height,
            auto_height: p.auto_height,
            collection_layout: p.collection_layout,
            collection_view: p
                .collection_view
                .map(|view| CollectionView {
                    name: view.name,
                    search: view.search,
                    media: view.media,
                    tags: view.tags,
                    status: view.status,
                    ..Default::default()
                })
                .into(),
            group_id: p.group_id,
            tabs: p
                .tabs
                .into_iter()
                .map(|tab| PanelTab {
                    id: tab.id,
                    label: tab.label,
                    ..Default::default()
                })
                .collect(),
            tab_id: p.tab_id,
            layer: p.layer,
            ..Default::default()
        }
    }
}

impl From<Placement> for d::Placement {
    fn from(p: Placement) -> Self {
        Self {
            id: p.id,
            item_id: p.item_id,
            x: p.x,
            y: p.y,
            width: p.width,
            height: p.height,
            auto_height: p.auto_height,
            collection_layout: p.collection_layout,
            collection_view: p.collection_view.into_option().map(|view| {
                d::CollectionView {
                    name: view.name,
                    search: view.search,
                    media: view.media,
                    tags: view.tags,
                    status: view.status,
                }
            }),
            group_id: p.group_id,
            tabs: p
                .tabs
                .into_iter()
                .map(|tab| d::PanelTab { id: tab.id, label: tab.label })
                .collect(),
            tab_id: p.tab_id,
            layer: p.layer,
        }
    }
}

impl From<Connection> for d::Connection {
    fn from(edge: Connection) -> Self {
        Self {
            id: edge.id,
            source: edge.source,
            target: edge.target,
            label: edge.label,
            semantic: edge.semantic,
            source_offset: edge.source_offset,
            target_offset: edge.target_offset,
        }
    }
}

impl From<d::Connection> for Connection {
    fn from(edge: d::Connection) -> Self {
        Self {
            id: edge.id,
            source: edge.source,
            target: edge.target,
            label: edge.label,
            semantic: edge.semantic,
            source_offset: edge.source_offset,
            target_offset: edge.target_offset,
            ..Default::default()
        }
    }
}

impl From<ApplyChangesRequest> for d::Changes {
    fn from(value: ApplyChangesRequest) -> Self {
        Self {
            operation_id: value.operation_id,
            board_id: value.board_id,
            create: value
                .create
                .into_iter()
                .map(|entry| d::NewItem {
                    master: entry
                        .master
                        .into_option()
                        .map(|master| d::CardMaster {
                            id: master.id,
                            version: master.version,
                        }),
                    markdown: None,
                    id: entry.id,
                    kind: entry.kind,
                    asset_id: entry.asset_id,
                    collection_item_ids: entry.collection_item_ids,
                    content: entry
                        .content
                        .into_option()
                        .unwrap_or_default()
                        .into(),
                })
                .collect(),
            place: value
                .place
                .into_iter()
                .map(Into::into)
                .collect(),
            connect: value
                .connect
                .into_iter()
                .map(Into::into)
                .collect(),
            remove: value.remove,
            disconnect: value.disconnect,
        }
    }
}
