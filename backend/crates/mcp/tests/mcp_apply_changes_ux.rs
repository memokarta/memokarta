use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
};
use mind_application::{App, Settings};
use mind_domain::{Provider, Result, SCOPES, User, VerifiedIdentity, id};
use mind_persistence::{Blobs, Database};
use serde_json::{Value, json};
use tower::ServiceExt;

fn identity(name: &str) -> VerifiedIdentity {
    VerifiedIdentity {
        provider: Provider::Google,
        issuer: "https://accounts.google.com".into(),
        subject: id(),
        email: format!("{}@example.org", id()),
        name: name.into(),
    }
}

async fn setup(
    url: &str,
) -> Result<(
    App,
    Router,
    User,
    String,
    String,
)> {
    let owner = identity("Owner");
    let app = App::new(
        Database::connect(url).await?,
        Settings {
            origin: "http://127.0.0.1:8080".into(),
            local: false,
            open: false,
            google: true,
            operators: vec![owner.email.clone()],
        },
        Blobs::memory(),
    );
    let (session, _) = app.sign_in(&owner, "", "Browser").await?;
    let user = app.session(&session).await?.user;
    let personal = app.workspaces(&user).await?.remove(0);
    let token = app
        .create_token(
            &user,
            &personal.id,
            "Agent",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let router = mind_mcp::routes(app.clone());
    Ok((
        app,
        router,
        user,
        personal.home,
        token,
    ))
}

async fn mcp_call(
    router: &Router,
    token: &str,
    method: &str,
    params: Value,
) -> (StatusCode, Value) {
    let body = json!({
        "jsonrpc": "2.0",
        "id": id(),
        "method": method,
        "params": params,
    });
    let req = Request::builder()
        .method(Method::POST)
        .uri("/mcp")
        .header(header::HOST, "127.0.0.1:8080")
        .header(
            header::CONTENT_TYPE,
            "application/json",
        )
        .header(
            header::ACCEPT,
            "application/json, text/event-stream",
        )
        .header(
            header::AUTHORIZATION,
            format!("Bearer {token}"),
        )
        .body(Body::from(body.to_string()))
        .unwrap();

    let resp = router.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = to_bytes(
        resp.into_body(),
        32 * 1024 * 1024,
    )
    .await
    .unwrap();
    if status != StatusCode::OK {
        return (status, Value::Null);
    }

    let text = String::from_utf8(bytes.to_vec()).unwrap();
    let payload = text
        .lines()
        .find(|line| line.starts_with("data:") && line.contains("jsonrpc"))
        .map(|line| line.trim_start_matches("data:").trim())
        .unwrap_or(text.as_str());
    let parsed: Value = serde_json::from_str(payload).unwrap();
    (
        status,
        parsed["result"].clone(),
    )
}

async fn call_tool(router: &Router, token: &str, name: &str, args: Value) -> Value {
    let (status, result) = mcp_call(
        router,
        token,
        "tools/call",
        json!({ "name": name, "arguments": args }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    result
}

fn error_text(result: &Value) -> &str {
    assert_eq!(
        result["isError"], true,
        "expected tool error, got: {result}"
    );
    result["content"][0]["text"].as_str().unwrap()
}

#[tokio::test]
async fn apply_changes_supports_symbolic_refs_optional_ids_and_idempotency() -> Result<()> {
    let (_app, router, _owner, board_id, token) = setup("sqlite::memory:").await?;

    // Omit operation_id, some place[].id, and connect[].id while wiring $refs across create/place/connect/columns/markdown.
    let res = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id": board_id,
            "create": [
                {
                    "id": "$frame_ux",
                    "kind": "frame",
                    "content": { "title": "UX Feedback" }
                },
                {
                    "id": "$card_1",
                    "kind": "note",
                    "content": { "title": "Card 1", "text": "Hello" }
                },
                {
                    "id": "$nav",
                    "kind": "columns",
                    "content": {
                        "columns": [{
                            "title": "Jump to",
                            "rows": [{ "label": "UX", "frame_id": "$frame_ux" }]
                        }]
                    }
                },
                {
                    "id": "$doc",
                    "kind": "document",
                    "content": { "title": "Summary" },
                    "markdown": "See [Card 1](mind://item/$card_1)."
                }
            ],
            "place": [
                {
                    "id": "$frame_ux_place",
                    "item_id": "$frame_ux",
                    "x": 0,
                    "y": 0,
                    "width": 600,
                    "height": 400,
                    "layer": -1
                },
                {
                    "id": "$card_1_place",
                    "item_id": "$card_1",
                    "x": 24,
                    "y": 64,
                    "width": 220,
                    "height": 120,
                    "group_id": "$frame_ux_place"
                },
                {
                    "item_id": "$nav",
                    "x": 680,
                    "y": 0,
                    "width": 260,
                    "height": 180
                },
                {
                    "id": "$doc_place",
                    "item_id": "$doc",
                    "x": 320,
                    "y": 64,
                    "width": 240,
                    "height": 160,
                    "group_id": "$frame_ux_place"
                }
            ],
            "connect": [
                {
                    "source": "$card_1_place",
                    "target": "$doc_place",
                    "label": "details"
                }
            ]
        }),
    )
    .await;

    assert_eq!(
        res["isError"], false,
        "unexpected error: {res}"
    );
    let sc = &res["structuredContent"];
    assert!(uuid::Uuid::try_parse(sc["operation_id"].as_str().unwrap()).is_ok());
    let id_map = sc["id_map"].as_object().unwrap();
    for key in [
        "$frame_ux",
        "$card_1",
        "$nav",
        "$doc",
        "$frame_ux_place",
        "$card_1_place",
        "$doc_place",
    ] {
        let resolved = id_map[key].as_str().unwrap();
        assert!(
            uuid::Uuid::try_parse(resolved).is_ok(),
            "{key} should resolve to a UUID, got {resolved}"
        );
    }

    // Verify deterministic idempotency when operation_id IS supplied with symbolic refs.
    let op_id = id();
    let payload = json!({
        "board_id": board_id,
        "operation_id": op_id,
        "create": [{
            "id": "$retry_card",
            "kind": "note",
            "content": { "title": "Retryable" }
        }],
        "place": [{
            "id": "$retry_place",
            "item_id": "$retry_card",
            "x": 1000,
            "y": 0,
            "width": 220,
            "height": 120
        }]
    });
    let first = call_tool(
        &router,
        &token,
        "apply_changes",
        payload.clone(),
    )
    .await;
    let second = call_tool(
        &router,
        &token,
        "apply_changes",
        payload,
    )
    .await;
    assert_eq!(first["isError"], false);
    assert_eq!(second["isError"], false);
    assert_eq!(
        first["structuredContent"]["id_map"],
        second["structuredContent"]["id_map"]
    );
    assert_eq!(
        first["structuredContent"]["version"],
        second["structuredContent"]["version"]
    );

    Ok(())
}

#[tokio::test]
async fn apply_changes_returns_actionable_path_errors() -> Result<()> {
    let (_app, router, _owner, board_id, token) = setup("sqlite::memory:").await?;

    // 1. 13-hex-digit malformed UUID in place[0].id reports exact path and offending value.
    let bad_uuid = "11000000-0000-4000-8000-0000000000012";
    let err = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id": board_id,
            "create": [{ "id": "$n", "kind": "note", "content": { "title": "Hi" } }],
            "place": [{
                "id": bad_uuid,
                "item_id": "$n",
                "x": 0,
                "y": 0,
                "width": 200,
                "height": 120
            }]
        }),
    )
    .await;
    let msg = error_text(&err);
    assert!(
        msg.contains("place[0].id"),
        "got: {msg}"
    );
    assert!(
        msg.contains(bad_uuid),
        "got: {msg}"
    );
    assert!(
        msg.contains("expected UUID"),
        "got: {msg}"
    );

    // 2. Nonexistent/uncreated frame_id in columns block returns path + missing ID (NOT bare "Access denied").
    let uncreated_frame = id();
    let err = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id": board_id,
            "create": [{
                "id": "$nav",
                "kind": "columns",
                "content": {
                    "columns": [{
                        "title": "Nav",
                        "rows": [{ "label": "Missing", "frame_id": uncreated_frame }]
                    }]
                }
            }],
            "place": [{
                "item_id": "$nav",
                "x": 0,
                "y": 0,
                "width": 260,
                "height": 180
            }]
        }),
    )
    .await;
    let msg = error_text(&err);
    assert!(
        msg.contains("create[0].content.columns[0].rows[0].frame_id"),
        "got: {msg}"
    );
    assert!(
        msg.contains(&uncreated_frame),
        "got: {msg}"
    );
    assert!(
        msg.contains("not found or is not accessible"),
        "got: {msg}"
    );
    assert_ne!(msg, "Access denied");

    // 3. Schema rejection (content: null) includes the exact JSON path.
    let err = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id": board_id,
            "create": [{
                "id": "$bad",
                "kind": "note",
                "content": null
            }],
            "place": [{
                "item_id": "$bad",
                "x": 0,
                "y": 0,
                "width": 200,
                "height": 120
            }]
        }),
    )
    .await;
    let msg = error_text(&err);
    assert!(
        msg.contains("create[0].content"),
        "got: {msg}"
    );

    // 4. Unknown symbolic ref reports exact field path and ref name.
    let err = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id": board_id,
            "create": [{ "id": "$n", "kind": "note", "content": { "title": "Hi" } }],
            "place": [{
                "item_id": "$n",
                "group_id": "$nonexistent_group",
                "x": 0,
                "y": 0,
                "width": 200,
                "height": 120
            }]
        }),
    )
    .await;
    let msg = error_text(&err);
    assert!(
        msg.contains("place[0].group_id"),
        "got: {msg}"
    );
    assert!(
        msg.contains("$nonexistent_group"),
        "got: {msg}"
    );

    // 5. Wrong-kind symbolic ref (passing an item ref to group_id) is caught with a clear hint.
    let err = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id": board_id,
            "create": [
                { "id": "$f", "kind": "frame", "content": { "title": "Frame" } },
                { "id": "$n", "kind": "note", "content": { "title": "Note" } }
            ],
            "place": [
                { "item_id": "$f", "x": 0, "y": 0, "width": 400, "height": 300 },
                { "item_id": "$n", "group_id": "$f", "x": 24, "y": 64, "width": 200, "height": 120 }
            ]
        }),
    )
    .await;
    let msg = error_text(&err);
    assert!(
        msg.contains("place[1].group_id"),
        "got: {msg}"
    );
    assert!(
        msg.contains("refers to a item"),
        "got: {msg}"
    );
    assert!(
        msg.contains("expected a placement ref"),
        "got: {msg}"
    );

    // 6. Reusing the same symbolic ref across create[].id and place[].id is caught clearly.
    let err = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id": board_id,
            "create": [{ "id": "$dup", "kind": "note", "content": { "title": "Hi" } }],
            "place": [{ "id": "$dup", "item_id": "$dup", "x": 0, "y": 0, "width": 200, "height": 120 }]
        }),
    )
    .await;
    let msg = error_text(&err);
    assert!(
        msg.contains("place[0].id"),
        "got: {msg}"
    );
    assert!(
        msg.contains("already defined at create[0].id"),
        "got: {msg}"
    );

    Ok(())
}

#[tokio::test]
async fn mcp_instructions_and_tool_descriptions_document_batching_and_uploads() -> Result<()>
{
    let (_app, router, _owner, _board_id, token) = setup("sqlite::memory:").await?;

    let (status, init) = mcp_call(
        &router,
        &token,
        "initialize",
        json!({
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "test", "version": "1.0" }
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let instructions = init["instructions"].as_str().unwrap();
    assert!(
        instructions.contains("10-15 items"),
        "got: {instructions}"
    );
    assert!(
        instructions.contains("id_map"),
        "got: {instructions}"
    );
    assert!(
        instructions.contains("create_asset_upload"),
        "got: {instructions}"
    );
    assert!(
        instructions.contains("infinite 2D canvas"),
        "got: {instructions}"
    );
    assert!(
        instructions.contains("reorganize"),
        "got: {instructions}"
    );

    let (status, tools_res) = mcp_call(
        &router,
        &token,
        "tools/list",
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let tools = tools_res["tools"].as_array().unwrap();
    let apply_tool = tools
        .iter()
        .find(|t| t["name"] == "apply_changes")
        .unwrap();
    let apply_desc = apply_tool["description"].as_str().unwrap();
    assert!(
        apply_desc.contains("id_map"),
        "got: {apply_desc}"
    );
    assert!(
        apply_desc.contains("10-15 items"),
        "got: {apply_desc}"
    );
    assert!(
        apply_desc.contains("frame_id"),
        "got: {apply_desc}"
    );
    assert!(
        apply_desc.contains("infinite 2D board"),
        "got: {apply_desc}"
    );
    assert!(
        apply_desc.contains("reorganize"),
        "got: {apply_desc}"
    );

    let upload_tool = tools
        .iter()
        .find(|t| t["name"] == "upload_asset")
        .unwrap();
    let upload_desc = upload_tool["description"].as_str().unwrap();
    assert!(
        upload_desc.contains("create_asset_upload"),
        "got: {upload_desc}"
    );

    Ok(())
}

#[tokio::test]
async fn account_moves_personal_folders_in_one_transaction() -> Result<()> {
    account_move("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_account_move() -> Result<()> {
    account_move(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}

async fn account_move(url: &str) -> Result<()> {
    let (app, router, user, home, legacy) = setup(url).await?;
    let token = app
        .create_token(
            &user,
            "",
            "Account",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let org = app
        .create_organization(&user, "Introvert")
        .await?;
    let actor = app.authenticate(&token).await?;

    for (key, expected) in [(&legacy, 1), (&token, 2)] {
        let response = call_tool(
            &router,
            key,
            "list_workspaces",
            json!({}),
        )
        .await;

        assert_eq!(
            response["structuredContent"]["workspaces"]
                .as_array()
                .unwrap()
                .len(),
            expected
        );
    }

    let mut ids = Vec::new();

    for title in ["A", "B", "C"] {
        let response = call_tool(
            &router,
            &token,
            "create_item",
            json!({"board_id":home, "kind":"board", "content":{"title":title}}),
        )
        .await;

        ids.push(
            response["structuredContent"]["item_id"]
                .as_str()
                .unwrap()
                .to_owned(),
        );
    }

    let nested = call_tool(
        &router,
        &token,
        "create_item",
        json!({"board_id":ids[0], "kind":"note", "content":{"text":"Nested"}}),
    )
    .await;
    let note = nested["structuredContent"]["item_id"]
        .as_str()
        .unwrap();

    let upload = call_tool(
        &router,
        &token,
        "upload_asset",
        json!({"name":"note.txt","base64":"aGVsbG8="}),
    )
    .await;
    let asset = upload["structuredContent"]["asset_id"]
        .as_str()
        .unwrap();
    let file = call_tool(
        &router,
        &token,
        "create_item",
        json!({"board_id":ids[1],"kind":"file","asset_id":asset,"content":{"title":"File"}}),
    ).await;

    assert!(
        file["structuredContent"]["item_id"].is_string(),
        "{file}"
    );

    let limited = app
        .create_token(
            &user,
            "",
            "Without uploads",
            vec!["knowledge:read".into(), "knowledge:write".into()],
        )
        .await?;
    let denied = call_tool(
        &router,
        &limited,
        "move_boards",
        json!({"board_ids":ids, "destination_workspace_id":org.id}),
    )
    .await;

    assert!(!error_text(&denied).is_empty());
    assert!(
        app.get_board(&actor, &org.home)
            .await?
            .items
            .is_empty()
    );

    let original = app.create_share(&user, &ids[0], true).await?;
    let public = original.rsplit('/').next().unwrap();
    app.read_share(public, "").await?;

    app.set_visibility(
        &user,
        &ids[2],
        "restricted",
        vec![],
    )
    .await?;
    app.create_share(&user, &org.home, true).await?;
    let blocked = call_tool(
        &router,
        &token,
        "move_boards",
        json!({"board_ids":ids, "destination_workspace_id":org.id}),
    )
    .await;

    assert!(error_text(&blocked).contains("publicly shares nested boards"));

    let (shares, _) = app.shares(&user, &org.home).await?;
    app.revoke_share(&user, &shares[0].id).await?;
    let shallow = app
        .create_share(&user, &org.home, false)
        .await?;
    let shallow_token = shallow.rsplit('/').next().unwrap();

    let mut args =
        json!({"board_ids":ids, "destination_workspace_id":org.id, "dry_run":true});
    let preview = call_tool(
        &router,
        &token,
        "move_boards",
        args.clone(),
    )
    .await;

    assert_eq!(
        preview["structuredContent"]["item_count"], 5,
        "{preview}"
    );
    assert_eq!(
        app.get_board(&actor, &home).await?.items.len(),
        3
    );

    args["dry_run"] = json!(false);
    let moved = call_tool(
        &router,
        &token,
        "move_boards",
        args.clone(),
    )
    .await;

    assert_eq!(
        moved["structuredContent"]["item_count"], 5,
        "{moved}"
    );
    assert!(
        app.get_board(&actor, &home)
            .await?
            .items
            .is_empty()
    );
    assert_eq!(
        app.get_board(&actor, &org.home)
            .await?
            .items
            .len(),
        3
    );
    assert_eq!(
        app.inspect(&actor, note).await?.0.workspace_id,
        org.id
    );
    assert!(
        app.inspect(
            &app.authenticate(&legacy).await?,
            note
        )
        .await
        .is_err()
    );

    let (metadata, data) = app.download(&actor, asset).await?;

    assert_eq!(metadata.workspace_id, org.id);
    assert_eq!(data.as_ref(), b"hello");
    assert!(
        app.download(
            &app.authenticate(&legacy).await?,
            asset
        )
        .await
        .is_err()
    );

    let mind_application::PublicView::Board(view) = app.read_share(public, "").await?
    else {
        panic!("Expected a shared board");
    };

    assert_eq!(view.board.id, ids[0]);
    assert!(view.items.iter().any(|item| item.id == note));
    assert!(app.read_share(public, &org.home).await.is_err());
    assert!(
        app.read_share(shallow_token, &ids[0])
            .await
            .is_err()
    );
    assert_eq!(
        app.inspect(&actor, &ids[2]).await?.0.visibility,
        "restricted"
    );

    let repeated = call_tool(
        &router,
        &token,
        "move_boards",
        args,
    )
    .await;
    assert!(!error_text(&repeated).is_empty());

    let search = call_tool(
        &router,
        &token,
        "search",
        json!({"workspace_id":org.id, "query":"Nested"}),
    )
    .await;

    assert_eq!(
        search["structuredContent"]["items"][0]["id"], note,
        "{search}"
    );

    Ok(())
}

#[tokio::test]
async fn sqlite_batch_tools() -> Result<()> {
    batch_tools("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_batch_tools() -> Result<()> {
    batch_tools(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}

async fn batch_tools(url: &str) -> Result<()> {
    let (app, router, user, home, legacy) = setup(url).await?;
    let token = app
        .create_token(
            &user,
            "",
            "Batch tools",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let org = app
        .create_organization(&user, "Introvert")
        .await?;
    let actor = app.authenticate(&token).await?;

    let create = |args| async {
        let response = call_tool(
            &router,
            &token,
            "create_item",
            args,
        )
        .await;

        response["structuredContent"]["item_id"]
            .as_str()
            .unwrap_or_else(|| panic!("{response}"))
            .to_owned()
    };

    let root =
        create(json!({"board_id":home,"kind":"board","content":{"title":"Folder"}})).await;
    let child =
        create(json!({"board_id":root,"kind":"board","content":{"title":"Nested"}})).await;
    let note =
        create(json!({"board_id":child,"kind":"note","content":{"text":"Original"}})).await;
    let upload = call_tool(
        &router,
        &token,
        "upload_asset",
        json!({"name":"note.txt","base64":"aGVsbG8="}),
    )
    .await;
    let asset = upload["structuredContent"]["asset_id"]
        .as_str()
        .unwrap();
    let file = create(
        json!({"board_id":root,"kind":"file","asset_id":asset,"content":{"title":"File"}}),
    )
    .await;
    let document = create(json!({
        "board_id":root,"kind":"document","content":{"title":"Report"},
        "markdown":format!("[Nested](mind://item/{note})"),
    }))
    .await;

    let outline = call_tool(
        &router,
        &token,
        "get_board_tree",
        json!({"board_id":root}),
    )
    .await;
    let entries = &outline["structuredContent"]["entries"];

    assert_eq!(
        entries.as_array().unwrap().len(),
        2
    );
    assert_eq!(entries[1]["id"], child);
    assert_eq!(entries[1]["depth"], 1);

    let copy = json!({"board_ids":[root], "destination_board_id":org.home});

    for (key, args) in [
        (&legacy, copy.clone()),
        (
            &token,
            json!({"board_ids":[root,child],"destination_board_id":org.home}),
        ),
    ] {
        let rejected = call_tool(
            &router,
            key,
            "copy_boards",
            args,
        )
        .await;

        assert!(!error_text(&rejected).is_empty());
        assert!(
            app.get_board(&actor, &org.home)
                .await?
                .items
                .is_empty()
        );
    }

    let response = call_tool(
        &router,
        &token,
        "copy_boards",
        copy,
    )
    .await;
    let mapping = &response["structuredContent"]["id_map"];

    assert_eq!(
        response["structuredContent"]["item_count"], 5,
        "{response}"
    );

    let copied = |old: &str| mapping[old].as_str().unwrap();
    let folder = app.get_board(&actor, copied(&root)).await?;
    let (attachment, _) = app.inspect(&actor, copied(&file)).await?;

    assert_eq!(folder.items.len(), 3);
    assert_eq!(folder.board.parent, org.home);
    assert_ne!(attachment.asset_id, asset);
    assert_eq!(
        app.download(&actor, &attachment.asset_id)
            .await?
            .1
            .as_ref(),
        b"hello"
    );
    assert_eq!(
        app.inspect(&actor, copied(&document))
            .await?
            .0
            .references,
        [copied(&note)]
    );

    let mut batch = json!({"updates":[
        {"id":copied(&note),"version":1,"content":{"text":"Changed"}},
        {"id":copied(&document),"version":2,"markdown":"New document"}
    ]});
    let rejected = call_tool(
        &router,
        &token,
        "bulk_update_items",
        batch.clone(),
    )
    .await;

    assert!(!error_text(&rejected).is_empty());
    assert_eq!(
        app.inspect(&actor, copied(&note))
            .await?
            .0
            .content
            .text,
        "Original"
    );

    batch["updates"][1]["version"] = json!(1);
    let response = call_tool(
        &router,
        &token,
        "bulk_update_items",
        batch,
    )
    .await;

    assert_eq!(
        response["structuredContent"]["items"][1]["version"], 2,
        "{response}"
    );

    let response = call_tool(
        &router,
        &token,
        "get_items",
        json!({"ids":[copied(&note), note, copied(&document)]}),
    )
    .await;
    let items = &response["structuredContent"]["items"];

    assert_eq!(
        items[0]["item"]["content"]["text"],
        "Changed"
    );
    assert_eq!(
        items[1]["item"]["content"]["text"],
        "Original"
    );
    assert_eq!(
        items[2]["item"]["content"]["text"],
        "New document"
    );

    let same_workspace = call_tool(
        &router,
        &legacy,
        "copy_boards",
        json!({"board_ids":[child], "destination_board_id":home}),
    )
    .await;

    assert_eq!(
        same_workspace["structuredContent"]["item_count"], 2,
        "{same_workspace}"
    );

    let login = identity("Editor");
    let invite = app
        .invite(
            &user,
            &org.id,
            &login.email,
            mind_domain::Role::Editor,
        )
        .await?;
    let hash = mind_domain::digest(invite.rsplit('/').next().unwrap());
    let (session, _) = app.sign_in(&login, &hash, "Editor").await?;
    let editor = app.session(&session).await?.user;
    let key = app
        .create_token(
            &editor,
            "",
            "Editor",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;

    app.set_visibility(
        &user,
        copied(&child),
        "private",
        vec![],
    )
    .await?;

    let outline = call_tool(
        &router,
        &key,
        "get_board_tree",
        json!({"board_id":copied(&root), "include_items":true}),
    )
    .await;
    let entries = outline["structuredContent"]["entries"]
        .as_array()
        .unwrap();

    assert_eq!(entries.len(), 3);
    assert!(
        !entries
            .iter()
            .any(|entry| entry["id"] == copied(&note) || entry["id"] == copied(&child))
    );

    for (name, args) in [
        (
            "get_items",
            json!({"ids":[copied(&file),copied(&note)]}),
        ),
        (
            "copy_boards",
            json!({"board_ids":[copied(&root)], "destination_board_id":org.home}),
        ),
        (
            "bulk_update_items",
            json!({"updates":[
                {"id":copied(&file),"version":1,"content":{"title":"Bad edit"}},
                {"id":copied(&note),"version":2,"content":{"text":"Bad edit"}}
            ]}),
        ),
    ] {
        let denied = call_tool(&router, &key, name, args).await;

        assert!(!error_text(&denied).is_empty());
    }

    assert_eq!(
        app.inspect(&actor, copied(&file))
            .await?
            .0
            .content
            .title,
        "File"
    );
    assert_eq!(
        app.get_board(&actor, &org.home)
            .await?
            .items
            .len(),
        1
    );

    Ok(())
}

#[tokio::test]
async fn sqlite_general_moves() -> Result<()> {
    general_moves("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_general_moves() -> Result<()> {
    general_moves(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}

async fn general_moves(url: &str) -> Result<()> {
    let (app, router, user, home, legacy) = setup(url).await?;
    let token = app
        .create_token(
            &user,
            "",
            "Move",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let actor = app.authenticate(&token).await?;
    let org = app.create_organization(&user, "Source").await?;
    let other = app
        .create_organization(&user, "Destination")
        .await?;
    let create = |args| async {
        let response = call_tool(
            &router,
            &token,
            "create_item",
            args,
        )
        .await;

        response["structuredContent"]["item_id"]
            .as_str()
            .unwrap_or_else(|| panic!("{response}"))
            .to_owned()
    };

    let parent =
        create(json!({"board_id":org.home,"kind":"board","content":{"title":"Parent"}}))
            .await;
    let target =
        create(json!({"board_id":other.home,"kind":"board","content":{"title":"Target"}}))
            .await;
    let response = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id":parent,
            "create":[
                {"id":"$frame","kind":"frame","content":{"title":"Frame"}},
                {"id":"$folder","kind":"board","content":{"title":"Folder"}}
            ],
            "place":[
                {"id":"$group","item_id":"$frame","x":0,"y":0,"width":600,"height":450},
                {"item_id":"$folder","x":42,"y":60,"width":300,"height":150,"group_id":"$group"}
            ]
        }),
    ).await;
    let folder = response["structuredContent"]["id_map"]["$folder"]
        .as_str()
        .unwrap_or_else(|| panic!("{response}"));
    let asset = app
        .upload(
            &actor,
            &org.id,
            "file.txt",
            "contents".into(),
        )
        .await?;
    let outside = create(json!({"board_id":parent,"kind":"file","asset_id":asset.id,"content":{"title":"Outside"}})).await;
    let inside = create(json!({"board_id":folder,"kind":"file","asset_id":asset.id,"content":{"title":"Inside"}})).await;
    let document = create(json!({"board_id":folder,"kind":"document","content":{"title":"Doc"},"markdown":format!("[Outside](mind://item/{outside})\n\n![Image](mind://asset/{})", asset.id)})).await;
    let collection = create(json!({"board_id":folder,"kind":"collection","content":{"title":"Picks"},"collection_item_ids":[outside]})).await;
    let scoped = app
        .create_token(
            &user,
            &other.id,
            "Scoped",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let limited = app.authenticate(&scoped).await?;

    let cycle = call_tool(
        &router,
        &token,
        "move_boards",
        json!({"board_ids":[parent],"destination_board_id":folder}),
    )
    .await;

    assert!(error_text(&cycle).contains("own tree"));

    let args = json!({"board_ids":[folder],"destination_board_id":target});
    let denied = call_tool(
        &router,
        &legacy,
        "move_boards",
        args.clone(),
    )
    .await;
    assert!(!error_text(&denied).is_empty());

    let result = call_tool(
        &router,
        &token,
        "move_boards",
        args,
    )
    .await;
    assert_eq!(
        result["structuredContent"]["item_count"], 4,
        "{result}"
    );

    let destination = app.get_board(&actor, &target).await?;
    let placement = destination
        .layout
        .placements
        .values()
        .next()
        .unwrap();

    assert_eq!(placement.item_id, folder);
    assert_eq!(
        (placement.x, placement.y),
        (42., 60.)
    );
    assert!(placement.group_id.is_empty());
    assert_eq!(
        app.inspect(&actor, folder).await?.0.parent,
        target
    );
    assert_eq!(
        app.inspect(&actor, &document)
            .await?
            .0
            .references,
        std::slice::from_ref(&outside)
    );
    assert!(
        app.inspect(&limited, &document)
            .await?
            .0
            .references
            .is_empty()
    );
    assert_eq!(
        app.collection(&actor, &collection).await?.1,
        std::slice::from_ref(&outside)
    );
    assert!(
        app.collection(&limited, &collection)
            .await?
            .0
            .is_empty()
    );

    let duplicate = app.inspect(&actor, &inside).await?.0.asset_id;

    assert_ne!(duplicate, asset.id);
    assert_eq!(
        app.inspect(&actor, &outside).await?.0.asset_id,
        asset.id
    );
    assert_eq!(
        app.download(&limited, &duplicate)
            .await?
            .1
            .as_ref(),
        b"contents"
    );
    assert!(app.download(&limited, &asset.id).await.is_err());

    let report = app.inspect(&actor, &document).await?.0;
    let images = mind_collaboration::document_assets(&report.state)?;

    assert!(images.contains(&duplicate));
    assert!(!images.contains(&asset.id));

    let revision = app.history(&actor, &document).await?.remove(0);
    app.restore(
        &actor,
        &document,
        &revision.id,
        report.version,
    )
    .await?;
    app.edit_collection(
        &actor,
        &collection,
        &[],
        std::slice::from_ref(&outside),
    )
    .await?;

    let unplaced = app.get_board(&actor, &target).await?;
    let remove = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({"board_id":target,"remove":[unplaced.layout.placements.keys().next().unwrap()]}),
    ).await;

    assert_eq!(
        remove["isError"], false,
        "{remove}"
    );

    let result = call_tool(
        &router,
        &token,
        "move_boards",
        json!({"board_ids":[folder],"destination_board_id":home}),
    )
    .await;

    assert_eq!(
        result["structuredContent"]["item_count"], 4,
        "{result}"
    );
    assert_eq!(
        app.inspect(&actor, folder).await?.0.parent,
        home
    );

    let mut ids = Vec::new();

    for _ in 0..101 {
        ids.push(
            create(json!({"board_id":home,"kind":"board","content":{"title":"Batch"}}))
                .await,
        );
    }

    let result = call_tool(
        &router,
        &legacy,
        "move_boards",
        json!({"board_ids":ids,"destination_board_id":folder}),
    )
    .await;

    assert_eq!(
        result["structuredContent"]["item_count"], 101,
        "{result}"
    );
    assert_eq!(
        app.get_board(&actor, folder).await?.items.len(),
        104
    );

    app.set_visibility(
        &user,
        folder,
        "private",
        vec![],
    )
    .await?;
    let result = call_tool(
        &router,
        &token,
        "move_boards",
        json!({"board_ids":[ids[0], parent], "destination_board_id":target}),
    )
    .await;

    assert_eq!(
        result["structuredContent"]["item_count"], 4,
        "{result}"
    );
    assert_eq!(
        app.inspect(&actor, &ids[0]).await?.0.visibility,
        "restricted"
    );
    assert_eq!(
        app.inspect(&actor, &parent).await?.0.parent,
        target
    );

    Ok(())
}
