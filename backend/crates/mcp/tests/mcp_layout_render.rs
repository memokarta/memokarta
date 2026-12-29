use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use mind_application::{App, Settings};
use mind_domain::{Provider, Result, Role, SCOPES, User, VerifiedIdentity, digest, id};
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

async fn setup() -> Result<(App, Router, User)> {
    let owner = identity("Owner");
    let app = App::new(
        Database::connect("sqlite::memory:").await?,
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
    let router = mind_mcp::routes(app.clone());
    Ok((app, router, user))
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

#[tokio::test]
async fn layout_diagnostics_catalog_and_rendering_work_end_to_end() -> Result<()> {
    let (app, router, owner) = setup().await?;
    let personal = app.workspaces(&owner).await?.remove(0);
    let token = app
        .create_token(
            &owner,
            &personal.id,
            "Agent",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;

    // 1. list_blocks documents connector flow, sizing, framing, and visual inspection.
    let catalog = call_tool(
        &router,
        &token,
        "list_blocks",
        json!({}),
    )
    .await;
    assert_eq!(catalog["isError"], false);
    let guide = &catalog["structuredContent"]["layout_guide"];
    assert!(
        guide["canvas"]
            .as_str()
            .unwrap()
            .contains("infinite 2D canvases")
    );
    assert!(
        guide["connectors"]
            .as_str()
            .unwrap()
            .contains("left-to-right")
    );
    assert!(
        guide["sizing"]
            .as_str()
            .unwrap()
            .contains("auto_height")
    );
    assert!(
        guide["frames"]
            .as_str()
            .unwrap()
            .contains("group_id")
    );
    assert!(
        guide["inspection"]
            .as_str()
            .unwrap()
            .contains("render_board")
    );

    // 2. Create a frame and an auto_height tall note inside it -> reports frame_overflow!
    let frame = call_tool(
        &router,
        &token,
        "create_item",
        json!({
            "board_id": personal.home,
            "kind": "frame",
            "x": 0,
            "y": 0,
            "width": 360,
            "height": 220,
            "content": { "title": "Sprint Plan" }
        }),
    )
    .await;
    assert_eq!(frame["isError"], false);
    let frame_item_id = frame["structuredContent"]["item_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let frame_place_id = frame["structuredContent"]["placement_id"]
        .as_str()
        .unwrap()
        .to_owned();

    let op_id = id();
    let tall_input = json!({
        "board_id": personal.home,
        "operation_id": op_id,
        "kind": "note",
        "group_id": frame_place_id,
        "width": 300,
        "auto_height": true,
        "content": {
            "title": "Long checklist",
            "text": "Detailed requirements that wrap across many lines so the card expands past the frame height. ".repeat(5)
        }
    });
    let note = call_tool(
        &router,
        &token,
        "create_item",
        tall_input.clone(),
    )
    .await;
    assert_eq!(note["isError"], false);
    // Retrying with same operation_id is strictly idempotent.
    let retry = call_tool(
        &router,
        &token,
        "create_item",
        tall_input,
    )
    .await;
    assert_eq!(
        note["structuredContent"],
        retry["structuredContent"]
    );

    let note_sc = &note["structuredContent"];
    let note_item_id = note_sc["item_id"].as_str().unwrap().to_owned();
    let note_place_id = note_sc["placement_id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(
        note_sc["placement"]["estimated_height"]
            .as_f64()
            .unwrap()
            > 220.0
    );
    // Auto-placed inside the frame below its header!
    assert_eq!(
        note_sc["placement"]["x"],
        20.0
    );
    assert_eq!(
        note_sc["placement"]["y"],
        56.0
    );
    let warnings = note_sc["layout_warnings"].as_array().unwrap();
    assert!(
        warnings
            .iter()
            .any(|w| w["code"] == "frame_overflow")
    );

    // 3. Upload a real 1x1 PNG and place a cover image + connect right-to-left -> warns backwards_edge!
    let tiny_png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0sQAAAAASUVORK5CYII=";
    let uploaded = call_tool(
        &router,
        &token,
        "upload_asset",
        json!({ "name": "cover.png", "base64": tiny_png }),
    )
    .await;
    let asset_id = uploaded["structuredContent"]["asset_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let cover_item_id = id();
    let cover_place_id = id();
    let edge_id = id();

    let batch = call_tool(
        &router,
        &token,
        "apply_changes",
        json!({
            "board_id": personal.home,
            "operation_id": id(),
            "create": [{
                "id": cover_item_id,
                "kind": "image",
                "asset_id": asset_id,
                "content": {
                    "title": "Mockup",
                    "properties": { "display": "cover" }
                }
            }],
            "place": [{
                "id": cover_place_id,
                "item_id": cover_item_id,
                "x": 520,
                "y": 0,
                "width": 240,
                "height": 340
            }],
            "connect": [{
                "id": edge_id,
                "source": cover_place_id,
                "target": note_place_id,
                "label": "Backwards",
                "semantic": true
            }]
        }),
    )
    .await;
    assert_eq!(batch["isError"], false);
    let batch_warnings = batch["structuredContent"]["layout_warnings"]
        .as_array()
        .unwrap();
    assert!(
        batch_warnings
            .iter()
            .any(|w| w["code"] == "backwards_edge")
    );

    // 4. render_board (full board + diagnostics overlay + dark theme) returns valid PNG image block + metadata.
    let rendered = call_tool(
        &router,
        &token,
        "render_board",
        json!({
            "board_id": personal.home,
            "width": 960,
            "theme": "dark",
            "show_diagnostics": true
        }),
    )
    .await;
    assert_eq!(rendered["isError"], false);
    let content = rendered["content"].as_array().unwrap();
    assert_eq!(content[0]["type"], "image");
    assert_eq!(
        content[0]["mimeType"],
        "image/png"
    );
    let png_bytes = STANDARD
        .decode(content[0]["data"].as_str().unwrap())
        .unwrap();
    assert!(png_bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
    assert!(
        rendered["structuredContent"]["rendered_placements"]
            .as_u64()
            .unwrap()
            == 3
    );
    assert!(
        rendered["structuredContent"]["layout_warnings"]
            .as_array()
            .unwrap()
            .len()
            >= 2
    );

    // 5. render_board focused on a frame works via frame item UUID, and clean preview mode omits all diagnostics.
    let frame_render = call_tool(
        &router,
        &token,
        "render_board",
        json!({
            "board_id": personal.home,
            "frame_id": frame_item_id,
            "width": 640,
            "show_diagnostics": false,
            "include_warnings": false
        }),
    )
    .await;
    assert_eq!(frame_render["isError"], false);
    assert_eq!(
        frame_render["structuredContent"]["frame_id"],
        frame_item_id
    );
    assert_eq!(
        frame_render["structuredContent"]["frame_placement_id"],
        frame_place_id
    );
    assert!(frame_render["structuredContent"]["layout_warnings"].is_null());
    assert!(frame_render["structuredContent"]["estimated_heights"].is_null());

    // 6. render_item works standalone and with board_id + placement_id.
    let item_render = call_tool(
        &router,
        &token,
        "render_item",
        json!({
            "id": note_item_id,
            "board_id": personal.home,
            "placement_id": note_place_id
        }),
    )
    .await;
    assert_eq!(item_render["isError"], false);
    assert_eq!(
        item_render["content"][0]["type"],
        "image"
    );
    assert_eq!(
        item_render["structuredContent"]["auto_height"],
        true
    );

    // 7. Resource / input validation limits are enforced.
    for (tool_name, bad_args) in [
        (
            "render_board",
            json!({ "board_id": personal.home, "width": 100 }),
        ),
        (
            "render_board",
            json!({ "board_id": personal.home, "width": 5000 }),
        ),
        (
            "render_board",
            json!({ "board_id": personal.home, "theme": "sepia" }),
        ),
        (
            "render_board",
            json!({ "board_id": personal.home, "frame_id": id() }),
        ),
        (
            "render_item",
            json!({ "id": note_item_id, "placement_id": note_place_id }),
        ),
        (
            "render_item",
            json!({ "id": note_item_id, "width": 5000 }),
        ),
        (
            "render_item",
            json!({ "id": note_item_id, "output_width": 50 }),
        ),
    ] {
        let err = call_tool(
            &router, &token, tool_name, bad_args,
        )
        .await;
        assert_eq!(
            err["isError"], true,
            "{tool_name} should reject invalid args"
        );
    }

    Ok(())
}

#[tokio::test]
async fn rendering_enforces_workspace_scope_and_private_item_visibility() -> Result<()> {
    let (app, router, owner) = setup().await?;
    let personal = app.workspaces(&owner).await?.remove(0);
    let org = app
        .create_organization(&owner, "Studio")
        .await?;

    let member_id = identity("Member");
    let hash = {
        let link = app
            .invite(
                &owner,
                &org.id,
                &member_id.email,
                Role::Editor,
            )
            .await?;
        digest(link.rsplit('/').next().unwrap())
    };
    let (member_session, _) = app
        .sign_in(
            &member_id,
            &hash,
            "Member browser",
        )
        .await?;
    let member = app.session(&member_session).await?.user;

    let owner_token = app
        .create_token(
            &owner,
            &org.id,
            "Owner MCP",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let member_read_token = app
        .create_token(
            &member,
            &org.id,
            "Member ReadOnly",
            vec!["knowledge:read".into()],
        )
        .await?;

    // Member read-only token lists render_board and render_item (but not write tools).
    let (status, listed) = mcp_call(
        &router,
        &member_read_token,
        "tools/list",
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let names: Vec<&str> = listed["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"render_board"));
    assert!(names.contains(&"render_item"));
    assert!(!names.contains(&"create_item"));

    // Owner creates one workspace-visible note, one private note, and one private frame on org.home.
    let public_note = call_tool(
        &router,
        &owner_token,
        "create_item",
        json!({
            "board_id": org.home,
            "kind": "note",
            "x": 0,
            "y": 0,
            "content": { "title": "Public", "text": "Visible to team" }
        }),
    )
    .await;
    let secret_note = call_tool(
        &router,
        &owner_token,
        "create_item",
        json!({
            "board_id": org.home,
            "kind": "note",
            "x": 40,
            "y": 20,
            "content": { "title": "Top Secret", "text": "Do not leak" }
        }),
    )
    .await;
    let secret_frame = call_tool(
        &router,
        &owner_token,
        "create_item",
        json!({
            "board_id": org.home,
            "kind": "frame",
            "x": 500,
            "y": 0,
            "content": { "title": "Private Frame" }
        }),
    )
    .await;

    let public_id = public_note["structuredContent"]["item_id"]
        .as_str()
        .unwrap();
    let secret_id = secret_note["structuredContent"]["item_id"]
        .as_str()
        .unwrap();
    let secret_frame_id = secret_frame["structuredContent"]["item_id"]
        .as_str()
        .unwrap();

    // Mark secret_note and secret_frame private to Owner.
    app.set_visibility(
        &owner,
        secret_id,
        "private",
        Vec::new(),
    )
    .await?;
    app.set_visibility(
        &owner,
        secret_frame_id,
        "private",
        Vec::new(),
    )
    .await?;

    // Owner sees all 3 placements (including overlap between Public and Top Secret).
    let owner_render = call_tool(
        &router,
        &owner_token,
        "render_board",
        json!({ "board_id": org.home }),
    )
    .await;
    assert_eq!(owner_render["isError"], false);
    assert_eq!(
        owner_render["structuredContent"]["rendered_placements"],
        3
    );
    assert!(
        owner_render["structuredContent"]["layout_warnings"]
            .as_array()
            .unwrap()
            .iter()
            .any(|w| w["code"] == "card_overlap")
    );

    // Member (read-only) renders org.home: sees ONLY 1 placement (Public), zero mention of private items or overlap!
    let member_render = call_tool(
        &router,
        &member_read_token,
        "render_board",
        json!({ "board_id": org.home }),
    )
    .await;
    assert_eq!(
        member_render["isError"],
        false
    );
    assert_eq!(
        member_render["structuredContent"]["rendered_placements"],
        1
    );
    assert!(member_render["structuredContent"]["layout_warnings"].is_null());
    assert!(
        !member_render["content"][1]["text"]
            .as_str()
            .unwrap()
            .contains("Top Secret")
    );

    // Member CANNOT render private frame or private item directly, nor owner's personal workspace board.
    for (tool_name, args) in [
        (
            "render_board",
            json!({ "board_id": org.home, "frame_id": secret_frame_id }),
        ),
        (
            "render_item",
            json!({ "id": secret_id }),
        ),
        (
            "render_board",
            json!({ "board_id": personal.home }),
        ),
    ] {
        let denied = call_tool(
            &router,
            &member_read_token,
            tool_name,
            args,
        )
        .await;
        assert_eq!(
            denied["isError"], true,
            "Member must not render {tool_name}"
        );
    }

    // Member CAN render the public item.
    let ok_item = call_tool(
        &router,
        &member_read_token,
        "render_item",
        json!({ "id": public_id }),
    )
    .await;
    assert_eq!(ok_item["isError"], false);

    // Revoking member's connection blocks further rendering with 401.
    let member_conn = app.authenticate(&member_read_token).await?;
    app.revoke_connection(
        &member,
        member_conn.connection_id().unwrap(),
    )
    .await?;
    let (revoked_status, _) = mcp_call(
        &router,
        &member_read_token,
        "tools/call",
        json!({ "name": "render_board", "arguments": { "board_id": org.home } }),
    )
    .await;
    assert_eq!(
        revoked_status,
        StatusCode::UNAUTHORIZED
    );

    Ok(())
}

#[tokio::test]
async fn catalog_boards_apply_without_layout_warnings() -> Result<()> {
    let (app, router, owner) = setup().await?;
    let personal = app.workspaces(&owner).await?.remove(0);
    let token = app
        .create_token(
            &owner,
            &personal.id,
            "Agent",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let catalog = call_tool(
        &router,
        &token,
        "list_blocks",
        json!({}),
    )
    .await;
    let recipes = catalog["structuredContent"]["board_examples"]
        .as_array()
        .unwrap();

    assert_eq!(recipes.len(), 4);

    for (i, recipe) in recipes.iter().enumerate() {
        let mut batch = recipe["apply_changes"].clone();
        batch["board_id"] = json!(personal.home);

        for place in batch["place"].as_array_mut().unwrap() {
            place["x"] = json!(place["x"].as_u64().unwrap() + i as u64 * 1800);
        }

        let result = call_tool(
            &router,
            &token,
            "apply_changes",
            batch,
        )
        .await;

        assert_eq!(
            result["isError"], false,
            "{result}"
        );
        assert!(
            result["structuredContent"]["layout_warnings"].is_null(),
            "{result}"
        );
    }

    Ok(())
}
