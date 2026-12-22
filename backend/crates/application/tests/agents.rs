mod common;

use common::{identity, invite, setup};
use mind_application::App;
use mind_domain::{
    Actor, Changes, Content, Error, EventQuery, NewItem, Placement, Result, Role, Rule,
    SCOPES, Selection, Transition, id,
};

async fn post(app: &App, actor: &Actor, board: &str) -> Result<String> {
    let item = id();
    let placement = id();
    let changes = Changes {
        board_id: board.to_string(),
        operation_id: id(),
        create: vec![NewItem {
            id: item.clone(),
            kind: "bookmark".into(),
            collection_item_ids: Vec::new(),
            content: Content {
                title: "Source".into(),
                url: "https://example.org".into(),
                ..Default::default()
            },
            asset_id: String::new(),
        }],
        place: vec![Placement {
            id: placement.clone(),
            item_id: item,
            x: 10.,
            y: 30.,
            width: 120.,
            height: 240.,
            layer: 0,
            group_id: String::new(),
        }],
        ..Default::default()
    };

    app.apply(actor, changes).await?;

    Ok(placement)
}

async fn contract(url: &str) -> Result<()> {
    let (app, owner) = setup(url).await?;
    let personal = app.workspaces(&owner).await?.remove(0);
    let org = app
        .create_organization(&owner, "Studio")
        .await?;
    let login = identity("Member");
    let hash = invite(
        &app,
        &owner,
        &org.id,
        &login,
        Role::Editor,
    )
    .await?;
    let (session, _) = app.sign_in(&login, &hash, "Member").await?;
    let member = Actor::Human(app.session(&session).await?.user);
    let me = Actor::Human(owner.clone());
    let token = app
        .connect_agent(
            &owner,
            &org.id,
            "Research",
            SCOPES.map(String::from).to_vec(),
        )
        .await?;
    let read = app
        .connect_agent(
            &owner,
            &org.id,
            "Reader",
            vec!["knowledge:read".into()],
        )
        .await?;
    let agent = app.authenticate(&token).await?;
    let reader = app.authenticate(&read).await?;

    assert!(
        app.get_board(&agent, &personal.home)
            .await
            .is_err()
    );
    assert!(app.get_board(&reader, &org.home).await.is_ok());
    assert!(post(&app, &reader, &org.home).await.is_err());
    assert!(app.list_work(&reader, &org.home).await.is_err());

    let mut query = EventQuery {
        board_id: org.home.clone(),
        since: None,
        max_age: 60_000,
        limit: 50,
    };
    let (cursor, empty, _) = app.poll_events(&agent, &query).await?;

    assert!(empty.is_empty());
    query.since = Some(cursor);

    for trigger in ["mine", "workspace"] {
        let rule = Rule {
            id: String::new(),
            kind: "bookmark".into(),
            instruction: format!("Summarize {trigger}"),
            agent_id: agent.agent_id().unwrap().into(),
            group_id: String::new(),
            trigger_source: trigger.into(),
        };

        app.set_rule(&me, &org.home, rule, false)
            .await?;
    }

    post(&app, &member, &org.home).await?;

    let (_, mut events, more) = app.poll_events(&agent, &query).await?;

    assert_eq!(events.len(), 1);
    assert!(!more);

    let task = events.remove(0).request;

    assert_eq!(
        task.instruction,
        "Summarize workspace"
    );

    app.transition(
        &agent,
        &task.id,
        Transition::Claim,
    )
    .await?;

    assert!(matches!(
        app.transition(
            &agent,
            &task.id,
            Transition::Claim
        )
        .await,
        Err(Error::Conflict(_))
    ));

    post(&app, &agent, &org.home).await?;
    app.transition(
        &agent,
        &task.id,
        Transition::Resolve("Done".into()),
    )
    .await?;

    assert!(
        app.poll_events(&agent, &query)
            .await?
            .1
            .is_empty()
    );

    let place = post(&app, &me, &org.home).await?;
    let board = app.get_board(&me, &org.home).await?;
    let item = &board.layout.placements[&place].item_id;
    let resources = app.changed_resources(&token, item).await?;

    assert_eq!(resources.len(), 2);
    assert!(resources.contains(item) && resources.contains(&org.home));
    assert!(
        app.changed_resources(&token, &personal.home)
            .await?
            .is_empty()
    );

    assert_eq!(
        app.poll_events(&agent, &query).await?.1.len(),
        2
    );

    let request = app
        .request_work(
            &owner,
            &org.home,
            "Write a report",
            "",
            Selection {
                placements: vec![place],
                ..Default::default()
            },
        )
        .await?;

    let (one, two) = tokio::join!(
        app.transition(
            &agent,
            &request,
            Transition::Claim
        ),
        app.transition(
            &agent,
            &request,
            Transition::Claim
        ),
    );

    assert_ne!(one.is_ok(), two.is_ok());

    app.revoke_agent(
        &owner,
        agent.agent_id().unwrap(),
    )
    .await?;

    assert!(app.authenticate(&token).await.is_err());
    assert!(
        app.changed_resources(&token, item)
            .await
            .is_err()
    );
    assert!(app.get_board(&agent, &org.home).await.is_err());
    assert!(app.poll_events(&agent, &query).await.is_err());
    assert!(app.rules(&me, &org.home).await?.is_empty());

    let history = app.list_work(&me, &org.home).await?;

    assert_eq!(history.len(), 4);
    assert!(
        history.iter().any(|work| work.id == task.id
            && work.status == "resolved"
            && work.result == "Done")
    );
    assert!(
        history
            .iter()
            .filter(|work| work.id != task.id)
            .all(|work| work.status == "cancelled")
    );

    Ok(())
}

#[tokio::test]
async fn sqlite_agents() -> Result<()> {
    contract("sqlite::memory:").await
}

#[tokio::test]
#[ignore = "requires MIND_TEST_POSTGRES"]
async fn postgres_agents() -> Result<()> {
    contract(&std::env::var("MIND_TEST_POSTGRES").unwrap()).await
}
