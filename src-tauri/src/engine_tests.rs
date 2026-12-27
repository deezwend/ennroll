use super::*;
use crate::models::{DrawRules, Permissions};

const NOW: u64 = 1_800_000_000_000;

fn user(id: &str, host: bool) -> UserInfo {
    UserInfo {
        id: id.into(),
        name: id.to_uppercase(),
        color: "#d96b27".into(),
        is_host: host,
        bio: String::new(),
        avatar: String::new(),
        banner: String::new(),
        status: Default::default(),
        peer_ip: String::new(),
    }
}

/// Host "h" with guests "a" and "b".
fn room() -> Room {
    let state = RoomState {
        room_id: "r".into(),
        room_name: "Oda".into(),
        host_id: "h".into(),
        port: 45454,
        elimination_mode: false,
        ready_mode: false,
        is_spinning: false,
        users: vec![user("h", true), user("a", false), user("b", false)],
        offline_users: Vec::new(),
        options: Vec::new(),
        history: Vec::new(),
        permissions: Default::default(),
        rules: Default::default(),
        wheel: Vec::new(),
        repeat_relaxed: false,
        undo: None,
        music: Default::default(),
        decision: None,
    };
    Room::new(state, Vault::default(), NOW)
}

fn act(room: &mut Room, actor: &str, msg: ClientMsg) -> Outcome {
    room.apply(actor, None, msg, NOW).expect("action accepted")
}

fn add(room: &mut Room, actor: &str, texts: &[&str]) {
    for text in texts {
        act(room, actor, ClientMsg::AddOption { text: (*text).into() });
    }
}

fn suggest(room: &mut Room, actor: &str, text: &str) {
    act(room, actor, ClientMsg::DecisionSuggest { text: text.into() });
}

fn ready(room: &mut Room, actors: &[&str]) -> Outcome {
    let mut last = Outcome::default();
    for actor in actors {
        last = act(room, actor, ClientMsg::DecisionReady { ready: true });
    }
    last
}

fn start(room: &mut Room, settings: DecisionSettings) {
    act(room, "h", ClientMsg::DecisionStart { settings });
}

fn revealed(settings: DecisionSettings) -> Room {
    let mut room = room();
    start(&mut room, settings);
    for (actor, text) in [("h", "Pizza"), ("a", "Burger"), ("b", "Pide")] {
        suggest(&mut room, actor, text);
    }
    ready(&mut room, &["h", "a", "b"]);
    room
}

fn decision(room: &Room) -> &Decision {
    room.state.decision.as_ref().expect("decision")
}

fn option_id(room: &Room, text: &str) -> String {
    room.state
        .options
        .iter()
        .find(|o| o.text == text)
        .expect("option")
        .id
        .clone()
}

fn spin_to_end(room: &mut Room, countdown: Option<(u64, u64)>) -> SpinEvent {
    let (token, _) = countdown.expect("countdown started");
    let spin = room
        .countdown_elapsed(token, NOW)
        .and_then(|o| o.spin)
        .expect("spin");
    room.finish_spin(&spin, NOW);
    spin
}

fn past(text: &str, at_ms: u64) -> HistoryEntry {
    HistoryEntry {
        id: text.into(),
        text: text.into(),
        outcome: SpinOutcome::Draw,
        author_name: "A".into(),
        author_color: "#d96b27".into(),
        spinner_name: "A".into(),
        timestamp: "12:00".into(),
        at_ms,
    }
}

fn wheel_texts(room: &Room) -> Vec<String> {
    room.state
        .wheel
        .iter()
        .map(|s| {
            room.state
                .options
                .iter()
                .find(|o| o.id == s.id)
                .unwrap()
                .text
                .clone()
        })
        .collect()
}

#[test]
fn hidden_suggestions_never_reach_the_shared_state() {
    let mut room = room();
    start(&mut room, Default::default());
    suggest(&mut room, "a", "GizliSeçim");
    let shared = serde_json::to_string(&room.state).unwrap();
    assert!(!shared.contains("GizliSeçim"));
    assert_eq!(decision(&room).suggestion_count, 1);
    let own = serde_json::to_string(&room.private_view("a")).unwrap();
    let other = serde_json::to_string(&room.private_view("b")).unwrap();
    assert!(own.contains("GizliSeçim"));
    assert!(!other.contains("GizliSeçim"));
}

#[test]
fn suggestions_are_limited_and_owned() {
    let mut room = room();
    start(
        &mut room,
        DecisionSettings {
            suggestion_limit: 2,
            ..Default::default()
        },
    );
    suggest(&mut room, "a", "Bir");
    assert!(room
        .apply("a", None, ClientMsg::DecisionSuggest { text: "bir".into() }, NOW)
        .is_err());
    suggest(&mut room, "a", "İki");
    assert!(room
        .apply("a", None, ClientMsg::DecisionSuggest { text: "Üç".into() }, NOW)
        .is_err());
    let id = room.vault.suggestions[0].id.clone();
    act(&mut room, "b", ClientMsg::DecisionRemove { id: id.clone() });
    assert_eq!(room.vault.suggestions.len(), 2);
    act(&mut room, "a", ClientMsg::DecisionRemove { id });
    assert_eq!(room.vault.suggestions.len(), 1);
}

#[test]
fn reveal_hides_authors_and_restores_classic_options_on_stop() {
    let mut room = room();
    add(&mut room, "h", &["Klasik"]);
    start(&mut room, Default::default());
    suggest(&mut room, "a", "X");
    suggest(&mut room, "b", "Y");
    ready(&mut room, &["h", "a", "b"]);
    assert_eq!(decision(&room).phase, Phase::Veto);
    assert!(room
        .state
        .options
        .iter()
        .all(|o| o.author_id.is_empty() && o.author_name == ANONYMOUS_NAME));
    let shared = serde_json::to_value(&room.state).unwrap();
    assert!(shared.get("vault").is_none());
    assert!(!shared.to_string().contains("authors"));
    act(&mut room, "h", ClientMsg::DecisionStop);
    assert_eq!(room.state.options.len(), 1);
    assert_eq!(room.state.options[0].text, "Klasik");
}

#[test]
fn offline_members_do_not_block_readiness() {
    let mut room = room();
    start(&mut room, Default::default());
    suggest(&mut room, "h", "X");
    suggest(&mut room, "a", "Y");
    ready(&mut room, &["h", "a"]);
    assert_eq!(decision(&room).phase, Phase::Suggest);
    room.disconnect("b", false, NOW);
    assert_eq!(decision(&room).phase, Phase::Veto);
    assert_eq!(room.state.options.len(), 2);
}

#[test]
fn reveal_needs_two_suggestions() {
    let mut room = room();
    start(&mut room, Default::default());
    suggest(&mut room, "a", "Tek");
    ready(&mut room, &["h", "a", "b"]);
    assert_eq!(decision(&room).phase, Phase::Suggest);
    assert!(!decision(&room).notice.is_empty());
    assert!(room
        .apply("h", None, ClientMsg::DecisionAdvance, NOW)
        .is_err());
}

#[test]
fn secret_vetoes_stay_hidden_until_the_countdown() {
    let mut room = revealed(Default::default());
    let id = option_id(&room, "Pizza");
    act(
        &mut room,
        "a",
        ClientMsg::DecisionVeto { option_id: id.clone(), veto: true },
    );
    assert!(room.state.options.iter().all(|o| !o.vetoed && o.vetoed_by.is_empty()));
    assert_eq!(room.state.wheel.len(), 3);
    let second = option_id(&room, "Pide");
    assert!(room
        .apply("a", None, ClientMsg::DecisionVeto { option_id: second, veto: true }, NOW)
        .is_err());
    let out = ready(&mut room, &["h", "a", "b"]);
    assert!(out.countdown.is_some());
    assert!(room.state.options.iter().any(|o| o.text == "Pizza" && o.vetoed && o.vetoed_by.is_empty()));
    assert!(!wheel_texts(&room).contains(&"Pizza".to_string()));
}

#[test]
fn open_vetoes_are_named_and_vetoing_everything_is_void() {
    let mut room = revealed(DecisionSettings {
        veto_secret: false,
        ..Default::default()
    });
    for (actor, text) in [("h", "Pizza"), ("a", "Burger"), ("b", "Pide")] {
        let id = option_id(&room, text);
        act(&mut room, actor, ClientMsg::DecisionVeto { option_id: id, veto: true });
    }
    assert!(room.state.options.iter().all(|o| o.vetoed && o.vetoed_by.len() == 1));
    ready(&mut room, &["h", "a", "b"]);
    assert_eq!(decision(&room).phase, Phase::Countdown);
    assert!(room.state.options.iter().all(|o| !o.vetoed));
    assert_eq!(room.state.wheel.len(), 3);
}

#[test]
fn countdown_spins_and_stale_timers_are_ignored() {
    let mut room = revealed(Default::default());
    let out = ready(&mut room, &["h", "a", "b"]);
    let (token, delay) = out.countdown.unwrap();
    assert_eq!(delay, 5000);
    assert_eq!(decision(&room).countdown_ms, 5000);
    assert!(room.countdown_elapsed(token - 1, NOW).is_none());
    act(&mut room, "h", ClientMsg::DecisionStop);
    assert!(room.countdown_elapsed(token, NOW).is_none());
}

#[test]
fn majority_accepts_and_only_then_records_history() {
    let mut room = revealed(Default::default());
    let out = ready(&mut room, &["h", "a", "b"]);
    spin_to_end(&mut room, out.countdown);
    assert_eq!(decision(&room).phase, Phase::Vote);
    assert!(room.state.history.is_empty());
    act(&mut room, "h", ClientMsg::DecisionVote { accept: true });
    assert_eq!(decision(&room).voted, vec!["h".to_string()]);
    act(&mut room, "a", ClientMsg::DecisionVote { accept: true });
    assert_eq!(decision(&room).phase, Phase::Done);
    assert_eq!(room.state.history.len(), 1);
    act(&mut room, "h", ClientMsg::DecisionNewRound);
    assert_eq!(decision(&room).round, 2);
    assert!(room.state.options.is_empty());
}

#[test]
fn rejection_respins_without_the_rejected_option_then_gives_up() {
    let mut room = revealed(DecisionSettings {
        accept: AcceptRule::Unanimous,
        ..Default::default()
    });
    let out = ready(&mut room, &["h", "a", "b"]);
    let first = spin_to_end(&mut room, out.countdown);
    let out = act(&mut room, "a", ClientMsg::DecisionVote { accept: false });
    assert_eq!(decision(&room).respins_used, 1);
    assert!(room.state.history.is_empty());
    let second = spin_to_end(&mut room, out.countdown);
    assert_ne!(first.target_option_id, second.target_option_id);
    act(&mut room, "a", ClientMsg::DecisionVote { accept: false });
    assert_eq!(decision(&room).phase, Phase::Done);
    assert_eq!(room.state.history[0].text, second.target_text);
}

#[test]
fn elimination_awards_the_last_enabled_option_on_the_same_spin() {
    let mut room = room();
    add(&mut room, "h", &["Kapalı", "A"]);
    add(&mut room, "a", &["B"]);
    add(&mut room, "b", &["C"]);
    let id = option_id(&room, "Kapalı");
    act(&mut room, "h", ClientMsg::ToggleOption { id, disabled: true });
    act(&mut room, "h", ClientMsg::SetEliminationMode { enabled: true });
    act(&mut room, "h", ClientMsg::SetReadyMode { enabled: true });

    let first = act(&mut room, "h", ClientMsg::Spin).spin.unwrap();
    let (entry, removed) = room.finish_spin(&first, NOW);
    assert_eq!(removed, Some(first.target_option_id));
    assert_eq!(entry.outcome, SpinOutcome::Eliminated);
    assert_eq!(entry.text, first.target_text);
    assert!(room.state.ready_mode);
    assert_eq!(room.state.wheel.len(), 2);

    let last = act(&mut room, "a", ClientMsg::Spin).spin.unwrap();
    let winner = room.state.options.iter()
        .find(|o| !o.disabled && o.id != last.target_option_id)
        .unwrap().clone();
    let (entry, removed) = room.finish_spin(&last, NOW + 5000);
    assert_eq!(removed, Some(last.target_option_id));
    assert_eq!(entry.outcome, SpinOutcome::Winner {
        option_id: winner.id.clone(),
        eliminated_text: last.target_text,
    });
    assert_eq!(entry.text, winner.text);
    assert_eq!(entry.author_name, winner.author_name);
    assert_eq!(entry.author_color, winner.author_color);
    assert_eq!(entry.spinner_name, "A");
    assert_eq!(room.state.history.len(), 2);
    assert_eq!(room.state.history[0], entry);
    assert_eq!(room.state.options.len(), 2);
    assert!(room.state.options[0].disabled);
    assert_eq!(room.state.options[1], winner);
    assert_eq!(room.state.wheel[0].id, winner.id);
    assert!(!room.state.ready_mode);
    assert!(room.apply("h", None, ClientMsg::Spin, NOW).is_err());
}

#[test]
fn elimination_counts_repeat_blocked_options_and_identifies_equal_labels_by_id() {
    let mut room = room();
    add(&mut room, "h", &["A", "B"]);
    add(&mut room, "a", &["B"]);
    room.state.history = vec![past("B", NOW)];
    let rules = DrawRules { repeat: RepeatMode::LastN, repeat_value: 1, ..Default::default() };
    act(&mut room, "h", ClientMsg::SetDrawRules { rules });
    act(&mut room, "h", ClientMsg::SetEliminationMode { enabled: true });
    act(&mut room, "h", ClientMsg::SetReadyMode { enabled: true });
    assert_eq!(wheel_texts(&room), ["A"]);
    let spin = act(&mut room, "h", ClientMsg::Spin).spin.unwrap();
    assert_eq!(room.finish_spin(&spin, NOW).0.outcome, SpinOutcome::Eliminated);
    assert!(room.state.ready_mode);
    let spin = act(&mut room, "h", ClientMsg::Spin).spin.unwrap();
    let (entry, _) = room.finish_spin(&spin, NOW);
    let winner = &room.state.options[0];
    assert_ne!(winner.id, spin.target_option_id);
    assert_ne!(entry.author_name, spin.author_name);
    assert_eq!(entry.author_name, winner.author_name);
    assert_eq!(serde_json::to_value(entry).unwrap()["outcome"]["option_id"], winner.id);
}

#[test]
fn repeat_blocking_does_not_protect_the_winner_from_elimination() {
    let mut room = room();
    add(&mut room, "h", &["A", "B"]);
    let rules = DrawRules { repeat: RepeatMode::LastN, repeat_value: 1, ..Default::default() };
    act(&mut room, "h", ClientMsg::SetDrawRules { rules });
    act(&mut room, "h", ClientMsg::SetEliminationMode { enabled: true });
    act(&mut room, "h", ClientMsg::SetReadyMode { enabled: true });
    let last = act(&mut room, "h", ClientMsg::Spin).spin.unwrap();
    let (winner, _) = room.finish_spin(&last, NOW);
    add(&mut room, "h", &[&last.target_text]);
    assert_eq!(wheel_texts(&room), [winner.text]);
    act(&mut room, "h", ClientMsg::SetEliminationMode { enabled: false });
    assert_eq!(wheel_texts(&room), [last.target_text]);
}

#[test]
fn ordinary_draw_still_picks_the_pointer_target_with_two_options() {
    let mut room = room();
    add(&mut room, "h", &["A", "B"]);
    act(&mut room, "h", ClientMsg::SetReadyMode { enabled: true });
    let spin = act(&mut room, "h", ClientMsg::Spin).spin.unwrap();
    let (entry, removed) = room.finish_spin(&spin, NOW);
    assert!(removed.is_none());
    assert_eq!(entry.outcome, SpinOutcome::Draw);
    assert_eq!(entry.text, spin.target_text);
    assert_eq!(room.state.options.len(), 2);
    assert!(room.state.ready_mode);
}

#[test]
fn equal_chance_splits_weight_per_person() {
    let mut room = room();
    add(&mut room, "h", &["1", "2", "3"]);
    add(&mut room, "a", &["4"]);
    let rules = DrawRules { equal_chance: true, ..Default::default() };
    act(&mut room, "h", ClientMsg::SetDrawRules { rules });
    let weights: Vec<f64> = room.state.wheel.iter().map(|s| s.weight).collect();
    assert!((weights[..3].iter().sum::<f64>() - weights[3]).abs() < 1e-9);
    act(&mut room, "h", ClientMsg::SetReadyMode { enabled: true });
    let mut guest = 0;
    for _ in 0..600 {
        let spin = act(&mut room, "h", ClientMsg::Spin).spin.unwrap();
        guest += usize::from(spin.target_text == "4");
        room.state.is_spinning = false;
    }
    assert!((220..380).contains(&guest), "guest won {guest} of 600");
}

#[test]
fn anonymous_weights_do_not_show_grouping() {
    let mut room = room();
    let rules = DrawRules { equal_chance: true, ..Default::default() };
    act(&mut room, "h", ClientMsg::SetDrawRules { rules });
    start(&mut room, Default::default());
    for (actor, text) in [("a", "1"), ("a", "2"), ("b", "3")] {
        suggest(&mut room, actor, text);
    }
    ready(&mut room, &["h", "a", "b"]);
    assert!(room.state.wheel.iter().all(|s| s.weight == 1.0));
}

fn blocked(repeat: RepeatMode, value: u32, history: Vec<HistoryEntry>) -> (Vec<String>, bool) {
    let mut room = room();
    add(&mut room, "h", &["Istanbul", "B", "C"]);
    room.state.history = history;
    let rules = DrawRules { repeat, repeat_value: value, ..Default::default() };
    act(&mut room, "h", ClientMsg::SetDrawRules { rules });
    (wheel_texts(&room), room.state.repeat_relaxed)
}

#[test]
fn repeat_rules_block_recent_winners() {
    let hour = 3_600_000;
    let history = vec![past("ıstanbul", NOW - hour), past("B", NOW - 50 * hour)];
    assert_eq!(blocked(RepeatMode::Off, 1, history.clone()).0.len(), 3);
    assert_eq!(blocked(RepeatMode::LastN, 1, history.clone()).0, ["B", "C"]);
    assert_eq!(blocked(RepeatMode::LastN, 2, history.clone()).0, ["C"]);
    assert_eq!(blocked(RepeatMode::Hours, 2, history.clone()).0, ["B", "C"]);
    assert_eq!(blocked(RepeatMode::Days, 30, history).0, ["C"]);
}

#[test]
fn full_cycle_resets_and_total_block_is_relaxed() {
    let history = vec![past("B", NOW), past("C", NOW), past("Istanbul", NOW)];
    assert_eq!(blocked(RepeatMode::Cycle, 1, history.clone()).0.len(), 3);
    let mut next = vec![past("B", NOW)];
    next.extend(history.clone());
    assert_eq!(blocked(RepeatMode::Cycle, 1, next).0, ["Istanbul", "C"]);
    let (texts, relaxed) = blocked(RepeatMode::LastN, 5, history);
    assert_eq!(texts.len(), 3);
    assert!(relaxed);
}

#[test]
fn permissions_limit_guests_but_not_the_host() {
    let mut room = room();
    add(&mut room, "h", &["Host"]);
    let closed = Permissions { add: false, manage: false, spin: false, settings: false };
    assert!(room
        .apply("a", None, ClientMsg::SetPermissions { permissions: closed }, NOW)
        .is_err());
    act(&mut room, "h", ClientMsg::SetPermissions { permissions: closed });
    let id = option_id(&room, "Host");
    for msg in [
        ClientMsg::AddOption { text: "x".into() },
        ClientMsg::DeleteOption { id: id.clone() },
        ClientMsg::ToggleOption { id, disabled: true },
        ClientMsg::ClearOptions,
        ClientMsg::LoadOptions { items: vec!["x".into()], replace: false },
        ClientMsg::SetReadyMode { enabled: true },
        ClientMsg::Spin,
        ClientMsg::ClearHistory,
        ClientMsg::SetEliminationMode { enabled: true },
        ClientMsg::DecisionStart { settings: Default::default() },
    ] {
        assert!(room.apply("a", None, msg, NOW).is_err());
    }
    assert_eq!(room.state.options.len(), 1);
    add(&mut room, "h", &["Yine"]);
}

#[test]
fn delete_clear_replace_and_history_can_be_undone() {
    let mut room = room();
    add(&mut room, "h", &["1", "2", "3"]);
    let id = option_id(&room, "2");
    act(&mut room, "h", ClientMsg::DeleteOption { id });
    assert_eq!(room.state.undo.as_ref().unwrap().kind, UndoKind::Delete);
    act(&mut room, "h", ClientMsg::LoadOptions { items: vec!["9".into()], replace: true });
    act(&mut room, "h", ClientMsg::ClearOptions);
    for expected in [vec!["9"], vec!["1", "3"], vec!["1", "2", "3"]] {
        act(&mut room, "h", ClientMsg::Undo);
        let texts: Vec<&str> = room.state.options.iter().map(|o| o.text.as_str()).collect();
        assert_eq!(texts, expected);
    }
    room.state.history = vec![past("eski", NOW)];
    act(&mut room, "h", ClientMsg::ClearHistory);
    act(&mut room, "h", ClientMsg::Undo);
    assert_eq!(room.state.history.len(), 1);
}

#[test]
fn disabled_options_stay_listed_but_off_the_wheel() {
    let mut room = room();
    add(&mut room, "h", &["1", "2"]);
    let id = option_id(&room, "2");
    act(&mut room, "h", ClientMsg::ToggleOption { id, disabled: true });
    assert_eq!(room.state.options.len(), 2);
    assert_eq!(wheel_texts(&room), ["1"]);
    assert!(room
        .apply("h", None, ClientMsg::SetReadyMode { enabled: true }, NOW)
        .is_err());
}

#[test]
fn member_ids_need_their_rejoin_key() {
    let mut room = room();
    act(
        &mut room,
        "c",
        ClientMsg::Join {
            user_id: "c".into(),
            name: "C".into(),
            color: "red".into(),
            bio: String::new(),
            avatar: String::new(),
            banner: String::new(),
            status: Default::default(),
            key: "secret".into(),
        },
    );
    room.disconnect("c", false, NOW);
    assert!(room.authorize("c", "secret"));
    assert!(!room.authorize("c", "guess"));
    assert!(!room.authorize("c", ""));
    assert!(!serde_json::to_string(&room.state).unwrap().contains("secret"));
}

#[test]
fn restored_rooms_return_to_the_veto_step() {
    let mut room = revealed(Default::default());
    ready(&mut room, &["h", "a", "b"]);
    let restored = Room::new(room.state.clone(), room.vault.clone(), NOW);
    assert_eq!(decision(&restored).phase, Phase::Veto);
    assert!(decision(&restored).ready.is_empty());
    assert_eq!(restored.state.options.len(), 3);
}

#[test]
fn option_lengths_counts_and_colors_are_bounded() {
    let mut room = room();
    act(
        &mut room,
        "h",
        ClientMsg::AddOption {
            text: "a".repeat(120),
        },
    );
    assert_eq!(room.state.options[0].text.chars().count(), 48);

    act(
        &mut room,
        "h",
        ClientMsg::LoadOptions {
            items: (0..250).map(|i| format!("opt-{i}")).collect(),
            replace: true,
        },
    );
    assert_eq!(room.state.options.len(), 200);
    assert!(room
        .apply(
            "h",
            None,
            ClientMsg::AddOption {
                text: "overflow".into()
            },
            NOW
        )
        .is_err());

    act(
        &mut room,
        "h",
        ClientMsg::UpdateProfile {
            name: "Host".into(),
            color: "url(https://evil.test)".into(),
            bio: String::new(),
            avatar: String::new(),
            banner: String::new(),
        },
    );
    assert_eq!(room.state.users[0].color, "#D96B27");

    // Undo must not push total options above MAX_OPTIONS.
    let mut full = self::room();
    act(
        &mut full,
        "h",
        ClientMsg::LoadOptions {
            items: (0..200).map(|i| format!("full-{i}")).collect(),
            replace: true,
        },
    );
    let del_id = full.state.options[0].id.clone();
    act(&mut full, "h", ClientMsg::DeleteOption { id: del_id });
    act(
        &mut full,
        "h",
        ClientMsg::AddOption {
            text: "replacement".into(),
        },
    );
    assert_eq!(full.state.options.len(), 200);
    assert!(full.apply("h", None, ClientMsg::Undo, NOW).is_err());
    assert_eq!(full.state.options.len(), 200);
}
