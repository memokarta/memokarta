mod access;
mod accounts;
mod admin;
mod assets;
mod boards;
mod changes;
mod collections;
mod connections;
mod copies;
mod organizations;
mod sharing;
mod transfers;

pub use assets::{
    BlobCleanup, MAX_UPLOAD, MAX_WORKSPACE_STORAGE, UPLOAD_TICKET_MS, media_type,
};
pub use connections::{ACCESS_SECONDS, TokenPair};
pub use sharing::PublicView;

use std::sync::Arc;

use mind_domain::{Actor, Content, Item, Result, Role, Workspace, id, now};
use mind_persistence::{Blobs, Database, Store};
use tokio::sync::broadcast;

#[derive(Clone, Debug)]
pub struct Settings {
    pub origin: String,
    pub google: bool,
    pub local: bool,
    pub open: bool,
    pub operators: Vec<String>,
}

#[derive(Clone, Debug)]
pub enum Event {
    Changed { workspace: String, item: String },
    AccessChanged,
}

#[derive(Clone)]
pub struct App {
    db: Database,
    blobs: Blobs,
    pub settings: Arc<Settings>,
    events: broadcast::Sender<Event>,
}

impl App {
    pub fn new(db: Database, settings: Settings, blobs: Blobs) -> Self {
        Self {
            db,
            blobs,
            settings: Arc::new(settings),
            events: broadcast::channel(512).0,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Event> {
        self.events.subscribe()
    }

    pub async fn health(&self) -> Result<()> {
        self.db.health().await
    }

    fn emit(&self, event: Event) {
        let _ = self.events.send(event);
    }
}

async fn provision(
    store: &mut Store,
    user: &mind_domain::User,
    name: String,
    personal: bool,
) -> Result<Workspace> {
    let workspace = Workspace {
        id: id(),
        home: id(),
        role: Role::Owner,
        name,
        personal,
    };

    store
        .create_workspace(&workspace, &user.id)
        .await?;

    let board = Item {
        note_count: 0,
        open_actions: 0,
        master: None,
        id: workspace.home.clone(),
        workspace_id: workspace.id.clone(),
        parent: String::new(),
        kind: "board".into(),
        content: Content {
            title: "Home".into(),
            ..Default::default()
        },
        author: user.id.clone(),
        asset_id: String::new(),
        asset_type: String::new(),
        visibility: "workspace".into(),
        readers: Vec::new(),
        version: 1,
        epoch: 1,
        updated_at: now(),
        references: Vec::new(),
        state: Vec::new(),
    };

    store
        .insert_item(
            &board,
            &Actor::Human(user.clone()),
        )
        .await?;

    Ok(workspace)
}
