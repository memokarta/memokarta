mod common;

use common::{identity, invite, setup};
use mind_application::{App, PublicView};
use mind_domain::{
    Actor, CardMaster, Changes, Content, Error, NewItem, Placement, Result, Role, Search,
    id,
};

fn place(item_id: &str) -> Placement {
    Placement {
        id: id(),
        item_id: item_id.into(),
        x: 21.,
        y: 7.,
        width: 240.,
        height: 110.,
        auto_height: false,
        group_id: String::new(),
        collection_layout: String::new(),
        collection_view: None,
        tab_id: String::new(),
        tabs: vec![],
        layer: 0,
    }
}

async fn insert(app: &App, actor: &Actor, board: &str, kind: &str) -> Result<String> {
    let item_id = id();
    let changes = Changes {
        board_id: board.to_string(),
        operation_id: id(),
        create: vec![NewItem {
            master: None,
            markdown: None,
            id: item_id.clone(),
            kind: kind.into(),
            collection_item_ids: Vec::new(),
            content: Content {
                title: "Заголовок".into(),
                text: "Sample text".into(),
                tags: vec!["Studio".into()],
                ..Default::default()
            },
            asset_id: String::new(),
        }],
        place: vec![place(&item_id)],
        ..Default::default()
    };

    app.apply(actor, changes).await?;

    Ok(item_id)
}

async fn contract(url: &str) -> Result<()> {
    let (app, owner) = setup(url).await?;
    let org = app
        .create_organization(&owner, "Studio")
        .await?;
    let login = identity("Editor");
    let hash = invite(
        &app,
        &owner,
        &org.id,
        &login,
        Role::Editor,
    )
    .await?;
    let (session, _) = app.sign_in(&login, &hash, "Browser").await?;
    let viewer = app.session(&session).await?.user;
    let author = Actor::Human(owner.clone());
    let other = Actor::Human(viewer.clone());
    let board = insert(
        &app, &author, &org.home, "board",
    )
    .await?;
    let note = insert(&app, &author, &board, "note").await?;
    let doc = insert(
        &app, &author, &board, "document",
    )
    .await?;
    let extra = place(&note);
    let operation = id();

    for _ in 0..2 {
        app.apply(
            &other,
            Changes {
                board_id: org.home.clone(),
                operation_id: operation.clone(),
                place: vec![extra.clone()],
                ..Default::default()
            },
        )
        .await?;
    }

    assert_eq!(
        app.get_board(&other, &org.home)
            .await?
            .board
            .version,
        3
    );

    let query = Search {
        query: "загол".into(),
        tag: "studio".into(),
        ..Default::default()
    };

    assert_eq!(
        app.search(&other, &org.id, &query).await?.len(),
        3
    );

    let collection = insert(
        &app,
        &author,
        &org.home,
        "collection",
    )
    .await?;
    let (automatic, picked) = app.collection(&other, &collection).await?;

    assert_eq!(automatic.len(), 3);
    assert!(picked.is_empty());

    let (_, previews) = app.canvas(&other, &org.home).await?;
    let automatic_ids: Vec<_> = automatic.iter().map(|item| &item.id).collect();
    let preview_ids: Vec<_> = previews[&collection]
        .entries
        .iter()
        .map(|entry| &entry.id)
        .collect();

    assert_eq!(previews[&collection].count, 3);
    assert_eq!(preview_ids, automatic_ids);

    app.edit_collection(
        &author,
        &collection,
        std::slice::from_ref(&note),
        &[],
    )
    .await?;

    let (_, previews) = app.canvas(&other, &org.home).await?;

    assert_eq!(previews[&collection].count, 3);

    let mut content = app
        .inspect(&author, &collection)
        .await?
        .0
        .content;
    content.title = "My references".into();
    content.text = "Collected".into();
    content.tags.clear();
    app.update(
        &author,
        &collection,
        2,
        content,
    )
    .await?;

    let (cards, picked) = app.collection(&other, &collection).await?;

    let (_, previews) = app.canvas(&other, &org.home).await?;

    assert_eq!(previews[&collection].count, 1);
    assert_eq!(
        previews[&collection].entries[0].id,
        note
    );
    assert_eq!(
        previews[&collection].entries[0].label,
        "Заголовок"
    );
    assert_eq!(cards.len(), 1);
    assert_eq!(
        picked,
        std::slice::from_ref(&note)
    );

    let first = app.history(&other, &note).await?.remove(0);
    let (item, links) = app.inspect(&other, &note).await?;

    assert_eq!(links.len(), 2);

    let mut changed = item.content;

    changed.text = "Changed".into();
    app.update(
        &other,
        &note,
        1,
        changed.clone(),
    )
    .await?;

    assert!(matches!(
        app.update(&other, &note, 1, changed).await,
        Err(Error::Conflict(_))
    ));

    app.restore(&author, &note, &first.id, 2)
        .await?;

    let restored = app.inspect(&other, &note).await?.0;

    assert_eq!(
        restored.content.text,
        "Sample text"
    );
    assert_eq!(restored.version, 3);

    let direct = app.create_share(&owner, &doc, false).await?;
    let document_link = direct.rsplit('/').next().unwrap();

    assert!(app.read_share(document_link, "").await.is_ok());

    app.set_visibility(
        &owner,
        &board,
        "private",
        Vec::new(),
    )
    .await?;

    assert!(app.read_share(document_link, "").await.is_err());
    assert!(
        app.create_share(&owner, &doc, false)
            .await
            .is_err()
    );

    let history = app.history(&other, &org.home).await?;
    let original = history.last().unwrap();

    assert!(matches!(
        app.restore(
            &other,
            &org.home,
            &original.id,
            history[0].version,
        )
        .await,
        Err(Error::Forbidden)
    ));

    assert!(app.inspect(&other, &note).await.is_err());
    let (cards, picked) = app.collection(&other, &collection).await?;

    assert!(cards.is_empty() && picked.is_empty());

    let (_, restricted) = app.canvas(&other, &org.home).await?;
    let (_, authorized) = app.canvas(&author, &org.home).await?;

    assert!(!restricted.contains_key(&collection));
    assert_eq!(
        authorized[&collection].count,
        1
    );

    let history = app.history(&other, &collection).await?;

    assert!(matches!(
        app.restore(
            &other,
            &collection,
            &history.last().unwrap().id,
            history[0].version,
        )
        .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        app.edit_collection(
            &other,
            &collection,
            &[note.clone(), org.home.clone()],
            &[],
        )
        .await,
        Err(Error::Forbidden)
    ));

    let (unchanged, picked) = app.collection(&author, &collection).await?;

    assert_eq!(unchanged.len(), 1);
    assert_eq!(picked, [note.as_str()]);
    assert!(
        app.search(&other, &org.id, &query)
            .await?
            .is_empty()
    );
    let visible = app.get_board(&other, &org.home).await?.items;

    assert_eq!(visible.len(), 1);
    assert_eq!(visible[0].id, collection);

    app.set_visibility(
        &owner,
        &board,
        "restricted",
        vec![viewer.id.clone()],
    )
    .await?;

    assert_eq!(
        app.get_board(&other, &board).await?.items.len(),
        2
    );

    assert!(
        app.create_share(&viewer, &doc, false)
            .await
            .is_err()
    );

    let shared = app
        .create_share(&owner, &org.home, true)
        .await?;
    let token = shared.rsplit('/').next().unwrap();

    assert!(app.read_share(token, &doc).await.is_err());

    app.set_visibility(
        &owner,
        &board,
        "workspace",
        vec![],
    )
    .await?;

    assert!(app.read_share(document_link, "").await.is_err());

    let PublicView::Document(public) = app.read_share(token, &doc).await? else {
        panic!("Expected a shared document")
    };

    assert!(public.author.is_empty() && public.state.is_empty());

    let shallow = app
        .create_share(&owner, &org.home, false)
        .await?;

    assert!(
        app.read_share(
            shallow.rsplit('/').next().unwrap(),
            &doc
        )
        .await
        .is_err()
    );

    let (links, can_create) = app.shares(&owner, &org.home).await?;

    assert!(can_create);

    for share in links {
        app.revoke_share(&owner, &share.id).await?;
    }

    assert!(app.read_share(token, "").await.is_err());

    // Organization owners and admins can audit and revoke shares issued by editors.
    let editor_share = app
        .create_share(other.user(), &org.home, false)
        .await?;
    let editor_token = editor_share.rsplit('/').next().unwrap();
    let (owner_visible, _) = app.shares(&owner, &org.home).await?;

    assert_eq!(owner_visible.len(), 1);
    app.revoke_share(&owner, &owner_visible[0].id)
        .await?;
    assert!(app.read_share(editor_token, "").await.is_err());

    // A snapshot placed on a different board still follows its master's
    // access path, even if it was created by the other editor.
    let snapshot = id();
    let source = app.inspect(&author, &note).await?.0;

    app.apply(
        &other,
        Changes {
            operation_id: id(),
            board_id: org.home.clone(),
            create: vec![NewItem {
                id: snapshot.clone(),
                kind: "derivative".into(),
                master: Some(CardMaster {
                    id: note.clone(),
                    version: source.version,
                }),
                content: Content::default(),
                markdown: None,
                asset_id: String::new(),
                collection_item_ids: vec![],
            }],
            place: vec![place(&snapshot)],
            ..Default::default()
        },
    )
    .await?;

    assert_eq!(
        app.inspect(&other, &snapshot).await?.0.content,
        source.content
    );
    assert!(
        app.edit_text(
            &other,
            &snapshot,
            1,
            &source.state
        )
        .await
        .is_err()
    );

    app.set_visibility(
        &owner,
        &note,
        "private",
        vec![],
    )
    .await?;

    assert!(app.inspect(&other, &snapshot).await.is_err());
    assert!(
        app.get_board(&other, &org.home)
            .await?
            .items
            .iter()
            .all(|item| item.id != snapshot)
    );
    assert!(
        app.search(
            &other,
            &org.id,
            &Search {
                kind: "derivative".into(),
                ..Default::default()
            }
        )
        .await?
        .is_empty()
    );
    assert_eq!(
        app.inspect(&author, &snapshot).await?.0.content,
        source.content
    );

    app.change_member(
        &owner,
        &org.id,
        &viewer.id,
        Some(Role::Viewer),
    )
    .await?;

    assert!(matches!(
        insert(&app, &other, &board, "note").await,
        Err(Error::Forbidden)
    ));

    let home = app.workspaces(&viewer).await?.remove(0);

    assert!(
        app.get_board(&author, &home.home)
            .await
            .is_err()
    );

    Ok(())
}

#[tokio::test]
async fn sqlite_boards() -> Result<()> {
    contract("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_boards() -> Result<()> {
    contract(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}

#[tokio::test]
async fn collection_media_is_atomic_and_inherits_access() -> Result<()> {
    let (app, owner) = setup("sqlite::memory:").await?;
    let space = app
        .create_organization(&owner, "Studio")
        .await?;
    let actor = Actor::Human(owner.clone());
    let collection = insert(
        &app,
        &actor,
        &space.home,
        "collection",
    )
    .await?;
    let login = identity("Viewer");
    let hash = invite(
        &app,
        &owner,
        &space.id,
        &login,
        Role::Viewer,
    )
    .await?;
    let (token, _) = app.sign_in(&login, &hash, "Viewer").await?;
    let viewer = Actor::Human(app.session(&token).await?.user);
    let clip = app
        .upload(
            &actor,
            &space.id,
            "study.mp4",
            "\0\0\0 ftypisom".into(),
        )
        .await?;
    let media_id = id();
    let media = (
        media_id.clone(),
        clip.id.clone(),
    );

    assert_eq!(clip.media_type, "video/mp4");
    assert!(
        app.edit_collection_with_media(
            &actor,
            &collection,
            &[],
            &[],
            vec![media.clone(), (id(), id())],
        )
        .await
        .is_err()
    );
    assert!(app.inspect(&actor, &media_id).await.is_err());

    app.edit_collection_with_media(
        &actor,
        &collection,
        &[],
        &[],
        vec![media],
    )
    .await?;

    assert_eq!(
        app.collection(&viewer, &collection).await?.1,
        vec![media_id]
    );
    assert!(app.download(&viewer, &clip.id).await.is_ok());

    app.set_visibility(
        &owner,
        &collection,
        "private",
        vec![],
    )
    .await?;

    assert!(app.download(&viewer, &clip.id).await.is_err());

    Ok(())
}
