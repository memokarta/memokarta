use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Extension,
    extract::{
        Path, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::Response,
};
use axum_extra::extract::CookieJar;
use base64::{Engine, engine::general_purpose::STANDARD};
use mind_application::{App, Event};
use mind_domain::{Actor, Error, Item, Session, id};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::{
    sync::broadcast,
    time::{Instant, interval},
};

use crate::{HttpError, Web, session_token};

const MAX_SOCKETS_PER_USER: usize = 32;

#[derive(Clone)]
struct Presence {
    room: String,
    peer: String,
    message: Value,
}

#[derive(Clone)]
pub struct Rooms {
    tx: broadcast::Sender<Presence>,
    active: Arc<Mutex<HashMap<String, usize>>>,
}

impl Default for Rooms {
    fn default() -> Self {
        Self {
            tx: broadcast::channel(512).0,
            active: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

struct SocketSlot {
    active: Arc<Mutex<HashMap<String, usize>>>,
    user: String,
}

impl Rooms {
    fn acquire(&self, user: &str) -> Result<SocketSlot, Error> {
        let mut active = self
            .active
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let count = active.entry(user.to_owned()).or_insert(0);

        if *count >= MAX_SOCKETS_PER_USER {
            return Err(Error::Conflict(
                "Too many open live connections",
            ));
        }

        *count += 1;

        Ok(SocketSlot {
            active: self.active.clone(),
            user: user.to_owned(),
        })
    }
}

impl Drop for SocketSlot {
    fn drop(&mut self) {
        let mut active = self
            .active
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if let Some(count) = active.get_mut(&self.user) {
            *count = count.saturating_sub(1);

            if *count == 0 {
                active.remove(&self.user);
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Input {
    Cursor {
        x: f64,
        y: f64,
        selection: Vec<String>,
    },
    Edit {
        epoch: u32,
        update: String,
        sequence: u32,
    },
    Ping,
}

pub(crate) async fn upgrade(
    State(web): State<Web>,
    Path(room): Path<String>,
    session: Option<Extension<Session>>,
    jar: CookieJar,
    upgrade: WebSocketUpgrade,
) -> Result<Response, HttpError> {
    let Extension(session) = session.ok_or(Error::Unauthenticated)?;
    let token = session_token(&web, &jar).ok_or(Error::Unauthenticated)?;
    let actor = Actor::Human(session.user);

    web.app.inspect(&actor, &room).await?;

    let slot = web.rooms.acquire(&actor.user().id)?;
    let connection = Connection {
        app: web.app,
        rooms: web.rooms,
        actor,
        token,
        room,
        peer: id(),
        children: HashSet::new(),
        placements: HashSet::new(),
        _slot: slot,
    };

    Ok(upgrade
        .max_message_size(6 * 1024 * 1024)
        .on_upgrade(move |socket| connection.run(socket)))
}

struct Connection {
    app: App,
    rooms: Rooms,
    actor: Actor,
    token: String,
    room: String,
    peer: String,
    children: HashSet<String>,
    placements: HashSet<String>,
    _slot: SocketSlot,
}

impl Connection {
    fn presence(&self, message: Value) {
        let _ = self.rooms.tx.send(Presence {
            room: self.room.clone(),
            peer: self.peer.clone(),
            message,
        });
    }

    async fn refresh(&mut self, socket: &mut WebSocket) -> anyhow::Result<()> {
        self.app.session(&self.token).await?;

        let (item, _) = self
            .app
            .inspect(&self.actor, &self.room)
            .await?;

        if item.is_board() {
            let board = self
                .app
                .get_board(&self.actor, &self.room)
                .await?;

            self.children = board
                .items
                .iter()
                .map(|item| item.id.clone())
                .collect();
            self.placements = board.layout.placements.into_keys().collect();

            send(
                socket,
                json!({
                    "type": "refresh",
                    "version": board.board.version,
                    "canEdit": board.can_edit,
                }),
            )
            .await?;
        } else {
            self.children = item.references.iter().cloned().collect();
            send(socket, state(&item)).await?;
        }

        Ok(())
    }

    async fn handle(&self, input: Input, socket: &mut WebSocket) -> anyhow::Result<()> {
        match input {
            Input::Ping => {
                send(
                    socket,
                    json!({"type": "pong"}),
                )
                .await?
            }
            Input::Cursor { x, y, mut selection } => {
                selection.truncate(100);
                selection.retain(|id| self.placements.contains(id));

                self.presence(json!({
                    "type": "cursor",
                    "peer": self.peer,
                    "name": self.actor.user().name,
                    "x": x,
                    "y": y,
                    "selection": selection,
                }));
            }
            Input::Edit { epoch, update, sequence } => {
                self.app.session(&self.token).await?;

                let data = STANDARD.decode(update)?;
                let result = self
                    .app
                    .edit_text(
                        &self.actor,
                        &self.room,
                        epoch,
                        &data,
                    )
                    .await;

                match result {
                    Ok(item) => {
                        send(
                            socket,
                            json!({
                                "type": "ack",
                                "sequence": sequence,
                                "version": item.version,
                            }),
                        )
                        .await?
                    }
                    Err(Error::Conflict(_)) => {
                        send(
                            socket,
                            json!({"type": "replaced"}),
                        )
                        .await?;
                    }
                    Err(error) => return Err(error.into()),
                }
            }
        }

        Ok(())
    }

    async fn run(mut self, mut socket: WebSocket) {
        let result = self.listen(&mut socket).await;

        self.presence(json!({"type": "leave", "peer": self.peer}));

        if let Err(error) = result {
            tracing::debug!(%error, "Closing collaborative session");
            let _ = send(
                &mut socket,
                json!({"type":"unavailable"}),
            )
            .await;
        }

        let _ = socket.send(Message::Close(None)).await;
    }

    async fn listen(&mut self, socket: &mut WebSocket) -> anyhow::Result<()> {
        let mut events = self.app.subscribe();
        let mut presence = self.rooms.tx.subscribe();
        let mut heartbeat = interval(Duration::from_secs(30));
        let mut last_cursor = Instant::now() - Duration::from_secs(1);

        self.refresh(socket).await?;
        heartbeat.tick().await;

        loop {
            tokio::select! {
                input = socket.recv() => match input {
                    Some(Ok(Message::Text(text))) => {
                        let input = serde_json::from_str::<Input>(&text)?;

                        if matches!(input, Input::Cursor { .. }) {
                            if last_cursor.elapsed() < Duration::from_millis(24) {
                                continue;
                            }

                            last_cursor = Instant::now();
                        }

                        self.handle(input, socket).await?;
                    }
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                    _ => return Ok(()),
                },
                event = events.recv() => match event {
                    Ok(Event::Changed { item, .. }) if item == self.room => {
                        self.refresh(socket).await?;
                    }
                    Ok(Event::Changed { item, .. }) if self.children.contains(&item) => {
                        send(socket, json!({"type":"refresh"})).await?;
                    }
                    Ok(Event::Changed { .. }) => {}
                    Ok(Event::AccessChanged) | Err(broadcast::error::RecvError::Lagged(_)) => {
                        self.refresh(socket).await?;
                        send(socket, json!({"type":"access"})).await?;
                    }
                    Err(broadcast::error::RecvError::Closed) => return Ok(()),
                },
                event = presence.recv() => {
                    if let Ok(mut event) = event
                        && event.room == self.room
                        && event.peer != self.peer
                    {
                        if let Some(selected) = event.message["selection"].as_array_mut() {
                            selected.retain(|v| v.as_str().is_some_and(|id| self.placements.contains(id)));
                        }

                        send(socket, event.message).await?;
                    }
                }
                _ = heartbeat.tick() => {
                    self.app.session(&self.token).await?;
                    socket.send(Message::Ping(Default::default())).await?;
                }
            }
        }
    }
}

fn state(item: &Item) -> Value {
    json!({
        "type": "sync",
        "epoch": item.epoch,
        "version": item.version,
        "state": STANDARD.encode(&item.state),
    })
}

async fn send(socket: &mut WebSocket, value: Value) -> anyhow::Result<()> {
    socket
        .send(Message::Text(
            value.to_string().into(),
        ))
        .await?;

    Ok(())
}
