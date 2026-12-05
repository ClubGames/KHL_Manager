class_name CareerView
extends Control

## Full GM Career Hub: Dashboard, Lines & Tactics, Roster & VHL, Schedule & Playoffs,
## Standings & Leaders, Free Agents & Trade Builder, Club Staff & Infrastructure.

signal play_career_match_requested(cfg: Dictionary)
signal exit_to_menu_requested

var _active_tab: int = 0
var _content_box: VBoxContainer
var _header_box: HBoxContainer
var _status_banner: Label

# State for sub-tabs
var _selected_player_id: String = ""
var _swap_slot_key: String = ""
var _trade_partner_id: String = ""
var _trade_give_ids: Array[String] = []
var _trade_get_ids: Array[String] = []
var _trade_cash: int = 0


func _ready() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	theme = UiTheme.build_global_theme()

	var bg := ColorRect.new()
	bg.color = UiTheme.BG_DEEP
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)

	var outer := VBoxContainer.new()
	outer.set_anchors_preset(Control.PRESET_FULL_RECT)
	outer.offset_left = 18
	outer.offset_top = 14
	outer.offset_right = -18
	outer.offset_bottom = -14
	outer.add_theme_constant_override("separation", 10)
	add_child(outer)

	# Persistent Top Club & Next Match Bar
	var top_panel := PanelContainer.new()
	top_panel.add_theme_stylebox_override("panel", UiTheme.make_box(UiTheme.BG_PANEL, UiTheme.BORDER_SUBTLE, 10, 1, 14, 10))
	outer.add_child(top_panel)
	_header_box = HBoxContainer.new()
	_header_box.add_theme_constant_override("separation", 14)
	top_panel.add_child(_header_box)

	# Navigation Tab Bar
	var nav_row := HBoxContainer.new()
	nav_row.add_theme_constant_override("separation", 8)
	outer.add_child(nav_row)

	var tab_titles: Array[String] = [
		"🏠 Обзор сезона",
		"📋 Звенья и тактика",
		"👥 Состав и ВХЛ",
		"📅 Календарь и Кубок",
		"🏆 Таблица и Лидеры",
		"🔁 Рынок и Обмены",
		"🏟 Клуб и Штаб",
	]
	for ti in range(tab_titles.size()):
		var tb := Button.new()
		tb.text = tab_titles[ti]
		tb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var captured_i: int = ti
		tb.pressed.connect(func() -> void:
			_active_tab = captured_i
			refresh_all()
		)
		nav_row.add_child(tb)

	_status_banner = UiTheme.make_label("", 13, UiTheme.ACCENT_GOLD, true)
	outer.add_child(_status_banner)

	var content_panel := PanelContainer.new()
	content_panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content_panel.add_theme_stylebox_override("panel", UiTheme.make_box(UiTheme.BG_PANEL, UiTheme.BORDER_SUBTLE, 10, 1, 16, 14))
	outer.add_child(content_panel)

	_content_box = VBoxContainer.new()
	_content_box.add_theme_constant_override("separation", 10)
	content_panel.add_child(_content_box)

	GameState.career_updated.connect(refresh_all)
	refresh_all()


func _notify(msg: String) -> void:
	_status_banner.text = msg


func refresh_all() -> void:
	if not is_inside_tree() or not GameState.has_career():
		return
	_rebuild_header()
	for c: Node in _content_box.get_children():
		c.queue_free()
	match _active_tab:
		0: _build_dashboard_tab()
		1: _build_lines_tab()
		2: _build_roster_tab()
		3: _build_schedule_tab()
		4: _build_standings_tab()
		5: _build_transfers_tab()
		6: _build_club_tab()


func _rebuild_header() -> void:
	for c: Node in _header_box.get_children():
		c.queue_free()

	var st: Dictionary = GameState.active
	var ut: Dictionary = GameState.user_team()
	var mod_base: String = str(st.get("mod", {}).get("base", "res://mods/HL_2627"))
	var lg: Dictionary = st["league"]
	var cap_s: Dictionary = KhlRules.get_cap_summary(ut, st["players"], int(lg["salaryCap"]), str(st["phase"]))
	var rec: Dictionary = ut["record"]

	_header_box.add_child(UiTheme.make_club_badge(ut, mod_base, 42))
	var club_vb := VBoxContainer.new()
	_header_box.add_child(club_vb)
	club_vb.add_child(UiTheme.make_title("%s (%s)" % [str(ut["name"]), str(lg["season"])], 20, Color.WHITE))
	club_vb.add_child(UiTheme.make_label(
		"%s · %d И, %d О (%d–%d) · Под потолком: %s · Бюджет: %s" % [
			ScheduleBuilder.format_day_ru(int(st["day"]), str(lg["season"])),
			int(rec["gp"]), int(rec["pts"]),
			int(rec["w"]) + int(rec["otw"]) + int(rec["sow"]),
			int(rec["l"]) + int(rec["otl"]) + int(rec["sol"]),
			Ratings.format_money(int(cap_s["space"])),
			Ratings.format_money(int(ut["budget"])),
		],
		12, UiTheme.TEXT_MUTED, true
	))

	var sp := Control.new()
	sp.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_header_box.add_child(sp)

	if str(st["phase"]) == "offseason":
		var next_s_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GOLD)
		next_s_btn.text = "🚀 Начать новый сезон!"
		next_s_btn.pressed.connect(func() -> void:
			GameState.start_next_season()
			_notify("Стартовал новый сезон %s!" % str(GameState.active["league"]["season"]))
		)
		_header_box.add_child(next_s_btn)
		return

	var ng: Dictionary = GameState.find_next_user_game()
	if not ng.is_empty():
		var is_today: bool = int(ng["day"]) == int(st["day"])
		var opp_id: String = str(ng["away"]) if str(ng["home"]) == str(ut["id"]) else str(ng["home"])
		var opp_short: String = str(st["teams"][opp_id]["short"])
		var loc_str: String = "дома" if str(ng["home"]) == str(ut["id"]) else "в гостях"

		if is_today:
			var play_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GREEN)
			play_b.text = "🏒 Играть 3D (%s)" % opp_short
			play_b.pressed.connect(func() -> void: _launch_3d_career_game(ng, true))
			_header_box.add_child(play_b)

			var watch_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
			watch_b.text = "🎥 Смотреть 3D"
			watch_b.pressed.connect(func() -> void: _launch_3d_career_game(ng, false))
			_header_box.add_child(watch_b)

			var sim_b := Button.new()
			sim_b.text = "⚡ Быстрая сим."
			sim_b.pressed.connect(func() -> void:
				var res: Dictionary = GameState.advance_one_day(true)
				if res.has("homeScore"):
					_notify("Сыгран матч: %s %d:%d %s" % [
						str(st["teams"][str(ng["home"])]["short"]),
						int(res["homeScore"]), int(res["awayScore"]),
						str(st["teams"][str(ng["away"])]["short"])
					])
			)
			_header_box.add_child(sim_b)
		else:
			var jump_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
			jump_b.text = "⏭ К матчу с %s (%s)" % [opp_short, loc_str]
			jump_b.pressed.connect(func() -> void: GameState.sim_to_next_user_game())
			_header_box.add_child(jump_b)
	else:
		var adv_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
		adv_b.text = "⏭ Следующий день"
		adv_b.pressed.connect(func() -> void: GameState.advance_one_day(true))
		_header_box.add_child(adv_b)


func _launch_3d_career_game(game_ref: Dictionary, human_controls: bool) -> void:
	var st: Dictionary = GameState.active
	var home_id: String = str(game_ref["home"])
	var away_id: String = str(game_ref["away"])
	var u_side: int = -1
	if human_controls:
		u_side = 0 if home_id == str(st["userTeamId"]) else 1

	play_career_match_requested.emit({
		"mode": "career",
		"gameRef": game_ref.duplicate(true),
		"homeTeam": (st["teams"][home_id] as Dictionary).duplicate(true),
		"awayTeam": (st["teams"][away_id] as Dictionary).duplicate(true),
		"players": (st["players"] as Dictionary).duplicate(true),
		"modBase": str(st.get("mod", {}).get("base", "res://mods/HL_2627")),
		"humanSide": u_side,
		"isPlayoff": str(game_ref.get("kind", "season")) == "playoffs",
	})


# --- TAB 0: DASHBOARD ---
func _build_dashboard_tab() -> void:
	var st: Dictionary = GameState.active
	var ut: Dictionary = GameState.user_team()
	var cols := HBoxContainer.new()
	cols.size_flags_vertical = Control.SIZE_EXPAND_FILL
	cols.add_theme_constant_override("separation", 14)
	_content_box.add_child(cols)

	# Col 1: Next Game & Inbox / Board Goal
	var c1 := VBoxContainer.new()
	c1.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	c1.add_theme_constant_override("separation", 10)
	cols.add_child(c1)

	var goal_card := PanelContainer.new()
	c1.add_child(goal_card)
	var gvb := VBoxContainer.new()
	goal_card.add_child(gvb)
	gvb.add_child(UiTheme.make_title("ЗАДАЧА СОВЕТА ДИРЕКТОРОВ", 18, UiTheme.ACCENT_GOLD))
	gvb.add_child(UiTheme.make_label(str(st.get("boardGoal", "Выход в плей-офф")), 15, Color.WHITE, true))

	var inbox_card := PanelContainer.new()
	inbox_card.size_flags_vertical = Control.SIZE_EXPAND_FILL
	c1.add_child(inbox_card)
	var ivb := VBoxContainer.new()
	ivb.add_theme_constant_override("separation", 8)
	inbox_card.add_child(ivb)
	ivb.add_child(UiTheme.make_title("ПОЧТА И ЛЕНТА СОБЫТИЙ ЛИГИ", 18, UiTheme.ACCENT_CYAN))

	var sc := ScrollContainer.new()
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	ivb.add_child(sc)
	var msg_vb := VBoxContainer.new()
	msg_vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	msg_vb.add_theme_constant_override("separation", 8)
	sc.add_child(msg_vb)

	for m_var: Variant in st.get("inbox", []):
		var m: Dictionary = m_var
		msg_vb.add_child(UiTheme.make_label("📩 " + str(m.get("title", "")), 14, UiTheme.ACCENT_GOLD, true))
		var bl := UiTheme.make_label(str(m.get("body", "")), 13, UiTheme.TEXT_MUTED)
		bl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		msg_vb.add_child(bl)

	for nw_var: Variant in st.get("news", []):
		msg_vb.add_child(UiTheme.make_label("• " + str(nw_var), 13, UiTheme.TEXT_PRIMARY))

	# Col 2: Club Leaders & Conference Snapshot
	var c2 := VBoxContainer.new()
	c2.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	c2.add_theme_constant_override("separation", 10)
	cols.add_child(c2)

	var lead_card := PanelContainer.new()
	c2.add_child(lead_card)
	var lvb := VBoxContainer.new()
	lead_card.add_child(lvb)
	lvb.add_child(UiTheme.make_title("БОМБАРДИРЫ ВАШЕГО КЛУБА", 18, UiTheme.ACCENT_GOLD))

	var club_skaters: Array[Dictionary] = []
	for pid_v: Variant in ut["players"]:
		var p: Dictionary = st["players"][str(pid_v)]
		if not Ratings.is_goalie(p):
			club_skaters.append(p)
	club_skaters.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		var pa: int = int(a["stats"]["goals"]) + int(a["stats"]["assists"])
		var pb: int = int(b["stats"]["goals"]) + int(b["stats"]["assists"])
		return pa > pb if pa != pb else int(a["overall"]) > int(b["overall"])
	)
	for i in range(mini(5, club_skaters.size())):
		var p: Dictionary = club_skaters[i]
		var s: Dictionary = p["stats"]
		lvb.add_child(UiTheme.make_label(
			"%d. #%d %s (%s) — %d О (%d Г + %d П) в %d И" % [
				i + 1, int(p["number"]), str(p["name"]), str(Ratings.POS_RU.get(str(p["position"]), "Ц")),
				int(s["goals"]) + int(s["assists"]), int(s["goals"]), int(s["assists"]), int(s["gp"])
			],
			13
		))

	var conf_card := PanelContainer.new()
	conf_card.size_flags_vertical = Control.SIZE_EXPAND_FILL
	c2.add_child(conf_card)
	var st_vb := VBoxContainer.new()
	conf_card.add_child(st_vb)
	var u_conf: String = str(ut.get("conference", "Запад"))
	st_vb.add_child(UiTheme.make_title("ТАБЛИЦА КОНФЕРЕНЦИИ «%s» (ТОП-8)" % u_conf.to_upper(), 18, UiTheme.ACCENT_CYAN))
	var conf_rows: Array[Dictionary] = GameState.get_conference_standings(u_conf)
	for i in range(mini(10, conf_rows.size())):
		var rt: Dictionary = conf_rows[i]
		var r: Dictionary = rt["record"]
		var col: Color = UiTheme.ACCENT_GOLD if str(rt["id"]) == str(ut["id"]) else (UiTheme.TEXT_PRIMARY if i < 8 else UiTheme.TEXT_MUTED)
		st_vb.add_child(UiTheme.make_label(
			"%2d. %-18s  И:%2d  О:%2d  Ш:%d-%d" % [i + 1, str(rt["name"]), int(r["gp"]), int(r["pts"]), int(r["gf"]), int(r["ga"])],
			13, col, str(rt["id"]) == str(ut["id"])
		))


# --- TAB 1: LINES & TACTICS ---
func _build_lines_tab() -> void:
	var st: Dictionary = GameState.active
	var ut: Dictionary = GameState.user_team()
	var lu: Dictionary = ut["lineup"]
	var players: Dictionary = st["players"]

	var top_bar := HBoxContainer.new()
	top_bar.add_theme_constant_override("separation", 12)
	_content_box.add_child(top_bar)
	top_bar.add_child(UiTheme.make_title("СОЧЕТАНИЯ ЗВЕНЬЕВ И ТАКТИКА", 20, UiTheme.ACCENT_GOLD))

	var auto_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
	auto_b.text = "✨ Автоподбор оптимального состава"
	auto_b.pressed.connect(func() -> void:
		ut["lineup"] = RosterLoader.auto_lineup(ut["players"], players)
		_swap_slot_key = ""
		GameState.save_career()
		refresh_all()
		_notify("Тренерский штаб обновил звенья по текущим рейтингам и здоровью.")
	)
	top_bar.add_child(auto_b)

	# Tactics selectors
	var tac: Dictionary = ut["tactics"]
	var fc_opt := OptionButton.new()
	var fc_keys: Array[String] = ["aggressive", "balanced", "trap"]
	var fc_names: Array[String] = ["Прессинг: Высокий 2-1-2", "Прессинг: Сбалансированный", "Прессинг: Откат 1-3-1"]
	for i in range(3):
		fc_opt.add_item(fc_names[i], i)
		if str(tac.get("forecheck", "balanced")) == fc_keys[i]:
			fc_opt.selected = i
	fc_opt.item_selected.connect(func(idx: int) -> void:
		tac["forecheck"] = fc_keys[idx]
		GameState.save_career()
	)
	top_bar.add_child(fc_opt)

	var st_opt := OptionButton.new()
	var st_keys: Array[String] = ["shoot", "balanced", "cycle"]
	var st_names: Array[String] = ["Атака: Бросковая", "Атака: Комбинационная", "Атака: Контроль в зоне"]
	for i in range(3):
		st_opt.add_item(st_names[i], i)
		if str(tac.get("style", "balanced")) == st_keys[i]:
			st_opt.selected = i
	st_opt.item_selected.connect(func(idx: int) -> void:
		tac["style"] = st_keys[idx]
		GameState.save_career()
	)
	top_bar.add_child(st_opt)

	_content_box.add_child(UiTheme.make_label(
		"Нажмите на двух игроков в сетке звеньев, чтобы поменять их местами.",
		12, UiTheme.TEXT_MUTED
	))

	var sc := ScrollContainer.new()
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_content_box.add_child(sc)
	var vb := VBoxContainer.new()
	vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vb.add_theme_constant_override("separation", 8)
	sc.add_child(vb)

	# 4 Forward lines
	for li in range(4):
		var row := HBoxContainer.new()
		row.add_theme_constant_override("separation", 10)
		vb.add_child(row)
		var unit_atk: float = Ratings.unit_attack(lu["forwards"][li], 3, players)
		row.add_child(UiTheme.make_title("Звено %d (АТК %.0f):" % [li + 1, unit_atk], 16, UiTheme.ACCENT_CYAN))
		for pos_i in range(3):
			var pid: String = str(lu["forwards"][li][pos_i])
			var slot_k: String = "F|%d|%d" % [li, pos_i]
			row.add_child(_make_lineup_slot_btn(slot_k, ["ЛК", "Ц", "ПК"][pos_i], pid, players))

	# 3 Defense pairs
	for pi in range(3):
		var row := HBoxContainer.new()
		row.add_theme_constant_override("separation", 10)
		vb.add_child(row)
		var unit_def: float = Ratings.unit_defense(lu["defense"][pi], 2, players)
		row.add_child(UiTheme.make_title("Пара З %d (ОБОР %.0f):" % [pi + 1, unit_def], 16, UiTheme.ACCENT_GOLD))
		for pos_i in range(2):
			var pid: String = str(lu["defense"][pi][pos_i])
			var slot_k: String = "D|%d|%d" % [pi, pos_i]
			row.add_child(_make_lineup_slot_btn(slot_k, ["ЛЗ", "ПЗ"][pos_i], pid, players))

	# Goalies
	var grow := HBoxContainer.new()
	grow.add_theme_constant_override("separation", 10)
	vb.add_child(grow)
	grow.add_child(UiTheme.make_title("Вратари:", 16, UiTheme.ACCENT_GREEN))
	for gi in range(2):
		var gid: String = str(lu["goalies"][gi])
		grow.add_child(_make_lineup_slot_btn("G|0|%d" % gi, "Осн. ВР" if gi == 0 else "Бэкап", gid, players))


func _make_lineup_slot_btn(slot_key: String, role_lbl: String, pid: String, players: Dictionary) -> Button:
	var p: Dictionary = players.get(pid, {})
	var b := Button.new()
	b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	if p.is_empty():
		b.text = "[%s] Пусто" % role_lbl
	else:
		b.text = "[%s] #%d %s · %d" % [role_lbl, int(p["number"]), str(p["name"]), int(p["overall"])]
	if _swap_slot_key == slot_key:
		UiTheme.style_primary_button(b, UiTheme.ACCENT_GOLD)
	b.pressed.connect(func() -> void:
		if _swap_slot_key.is_empty():
			_swap_slot_key = slot_key
			refresh_all()
		elif _swap_slot_key == slot_key:
			_swap_slot_key = ""
			refresh_all()
		else:
			_swap_two_slots(_swap_slot_key, slot_key)
			_swap_slot_key = ""
			GameState.save_career()
			refresh_all()
	)
	return b


func _swap_two_slots(k1: String, k2: String) -> void:
	var lu: Dictionary = GameState.user_team()["lineup"]
	var p1: PackedStringArray = k1.split("|")
	var p2: PackedStringArray = k2.split("|")
	if p1[0] != p2[0]:
		_notify("Менять местами можно игроков внутри одной линии (нападающих с нападающими, вратарей с вратарями).")
		return
	if p1[0] == "G":
		var tmp: Variant = lu["goalies"][int(p1[2])]
		lu["goalies"][int(p1[2])] = lu["goalies"][int(p2[2])]
		lu["goalies"][int(p2[2])] = tmp
	else:
		var grp: String = "forwards" if p1[0] == "F" else "defense"
		var tmp: Variant = lu[grp][int(p1[1])][int(p1[2])]
		lu[grp][int(p1[1])][int(p1[2])] = lu[grp][int(p2[1])][int(p2[2])]
		lu[grp][int(p2[1])][int(p2[2])] = tmp


# --- TAB 2: ROSTER & VHL ---
func _build_roster_tab() -> void:
	var st: Dictionary = GameState.active
	var ut: Dictionary = GameState.user_team()
	var players: Dictionary = st["players"]

	var split := HBoxContainer.new()
	split.size_flags_vertical = Control.SIZE_EXPAND_FILL
	split.add_theme_constant_override("separation", 14)
	_content_box.add_child(split)

	var sc := ScrollContainer.new()
	sc.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	split.add_child(sc)

	var list_vb := VBoxContainer.new()
	list_vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	list_vb.add_theme_constant_override("separation", 5)
	sc.add_child(list_vb)

	var squad: Array[Dictionary] = []
	for pid_v: Variant in ut["players"]:
		squad.append(players[str(pid_v)])
	squad.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a["overall"]) > int(b["overall"]))

	for p: Dictionary in squad:
		var pid: String = str(p["id"])
		var row_btn := Button.new()
		row_btn.alignment = HORIZONTAL_ALIGNMENT_LEFT
		var tags: Array[String] = [KhlRules.status_tag(p)]
		if KhlRules.is_legionnaire(p):
			tags.append("ЛЕГ")
		if bool(p.get("inVhl", false)):
			tags.append(str(st["league"]["farm"]))
		var s: Dictionary = p["stats"]
		row_btn.text = "%-3s #%2d %-22s | Возр:%2d | ОВР:%2d | %-14s | И:%2d О:%2d | %s (%d г.) [%s]" % [
			str(Ratings.POS_RU.get(str(p["position"]), "Ц")),
			int(p["number"]),
			str(p["name"]),
			int(p["age"]),
			int(p["overall"]),
			Ratings.archetype_label(p),
			int(s["gp"]),
			int(s["goals"]) + int(s["assists"]),
			Ratings.format_money(int(p["contract"]["salary"])),
			int(p["contract"]["years"]),
			"/".join(tags),
		]
		if _selected_player_id == pid:
			UiTheme.style_primary_button(row_btn, UiTheme.ACCENT_BLUE)
		row_btn.pressed.connect(func() -> void:
			_selected_player_id = pid
			refresh_all()
		)
		list_vb.add_child(row_btn)

	# Right Player Inspector Card
	var inspector := PanelContainer.new()
	inspector.custom_minimum_size = Vector2(310, 0)
	split.add_child(inspector)
	var ivb := VBoxContainer.new()
	ivb.add_theme_constant_override("separation", 8)
	inspector.add_child(ivb)

	if _selected_player_id.is_empty() and not squad.is_empty():
		_selected_player_id = str(squad[0]["id"])
	var sp: Dictionary = players.get(_selected_player_id, {})
	if sp.is_empty():
		return

	ivb.add_child(UiTheme.make_title("#%d %s" % [int(sp["number"]), str(sp["name"])], 21, UiTheme.ACCENT_GOLD))
	ivb.add_child(UiTheme.make_label(
		"%s · %d лет · %s · ОВР %d (Пот. %d)" % [
			str(Ratings.POS_NAME_RU.get(str(sp["position"]), "")),
			int(sp["age"]), str(sp["country"]), int(sp["overall"]), int(sp["potential"])
		],
		13, UiTheme.TEXT_MUTED, true
	))

	var sk_dict: Dictionary = sp["skills"]
	for sk_k: Variant in sk_dict.keys():
		ivb.add_child(UiTheme.make_label("%s: %d" % [str(Ratings.SKILL_LABELS.get(str(sk_k), str(sk_k))), int(sk_dict[sk_k])], 13))

	var vhl_b := Button.new()
	vhl_b.text = "Вызвать в основу" if bool(sp.get("inVhl", false)) else ("Отправить в %s" % str(st["league"]["farm"]))
	vhl_b.pressed.connect(func() -> void:
		var r: Dictionary = GameState.toggle_player_vhl(str(sp["id"]))
		_notify(str(r["msg"]))
	)
	ivb.add_child(vhl_b)

	var ext_sal: int = Ratings.fair_salary(int(sp["overall"]))
	var ext_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GREEN)
	ext_b.text = "Продлить на 2 г. (%s/год)" % Ratings.format_money(ext_sal)
	ext_b.pressed.connect(func() -> void:
		var r: Dictionary = GameState.extend_or_renegotiate(str(sp["id"]), ext_sal, 2)
		_notify(str(r["msg"]))
	)
	ivb.add_child(ext_b)

	var buy_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_RED)
	buy_b.text = "Выкупить контракт (%s)" % Ratings.format_money(KhlRules.buyout_cost(sp))
	buy_b.pressed.connect(func() -> void:
		var r: Dictionary = GameState.buyout_contract(str(sp["id"]))
		_selected_player_id = ""
		_notify(str(r["msg"]))
	)
	ivb.add_child(buy_b)


# --- TAB 3: SCHEDULE & PLAYOFFS ---
func _build_schedule_tab() -> void:
	var st: Dictionary = GameState.active
	var ut: Dictionary = GameState.user_team()
	var teams: Dictionary = st["teams"]
	var season_s: String = str(st["league"]["season"])

	if str(st["phase"]) == "playoffs" or not (st["playoffs"]["series"] as Array).is_empty():
		_content_box.add_child(UiTheme.make_title("СЕТКА ПЛЕЙ-ОФФ КУБКА ГАГАРИНА (ДО 4 ПОБЕД)", 20, UiTheme.ACCENT_GOLD))
		for ser_v: Variant in st["playoffs"]["series"]:
			var ser: Dictionary = ser_v
			var h_name: String = str(teams[str(ser["higher"])]["name"])
			var l_name: String = str(teams[str(ser["lower"])]["name"])
			_content_box.add_child(UiTheme.make_label(
				"%s:  %s  [%d : %d]  %s" % [str(ser["title"]), h_name, int(ser["wins"][0]), int(ser["wins"][1]), l_name],
				15, UiTheme.ACCENT_CYAN if (str(ser["higher"]) == str(ut["id"]) or str(ser["lower"]) == str(ut["id"])) else Color.WHITE, true
			))

	_content_box.add_child(UiTheme.make_title("КАЛЕНДАРЬ МАТЧЕЙ ВАШЕГО КЛУБА", 20, UiTheme.ACCENT_GOLD))
	var sc := ScrollContainer.new()
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_content_box.add_child(sc)
	var vb := VBoxContainer.new()
	vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vb.add_theme_constant_override("separation", 5)
	sc.add_child(vb)

	var sdays: Array = st["scheduleDays"]
	for d in range(sdays.size()):
		for g_var: Variant in sdays[d]:
			var g: Dictionary = g_var
			if str(g["home"]) != str(ut["id"]) and str(g["away"]) != str(ut["id"]):
				continue
			var ht: Dictionary = teams[str(g["home"])]
			var at: Dictionary = teams[str(g["away"])]
			var res: Variant = g.get("result", null)
			var score_txt: String = "— : —"
			var col: Color = UiTheme.TEXT_PRIMARY
			if typeof(res) == TYPE_DICTIONARY:
				var rd: Dictionary = res
				var suf: String = " Б" if bool(rd.get("so", false)) else (" ОТ" if bool(rd.get("ot", false)) else "")
				score_txt = "%d : %d%s" % [int(rd["homeScore"]), int(rd["awayScore"]), suf]
				var user_won: bool = (str(g["home"]) == str(ut["id"]) and int(rd["homeScore"]) > int(rd["awayScore"])) or (str(g["away"]) == str(ut["id"]) and int(rd["awayScore"]) > int(rd["homeScore"]))
				col = UiTheme.ACCENT_GREEN if user_won else UiTheme.TEXT_MUTED
			elif d == int(st["day"]):
				col = UiTheme.ACCENT_GOLD
			vb.add_child(UiTheme.make_label(
				"%-14s | %-20s  %8s  %-20s" % [ScheduleBuilder.format_day_ru(d, season_s), str(ht["name"]), score_txt, str(at["name"])],
				13, col, d == int(st["day"])
			))


# --- TAB 4: STANDINGS & LEADERS ---
func _build_standings_tab() -> void:
	var st: Dictionary = GameState.active
	var ut_id: String = str(st["userTeamId"])
	var cols := HBoxContainer.new()
	cols.size_flags_vertical = Control.SIZE_EXPAND_FILL
	cols.add_theme_constant_override("separation", 16)
	_content_box.add_child(cols)

	for conf_n: String in ["Запад", "Восток"]:
		var vb := VBoxContainer.new()
		vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		vb.add_theme_constant_override("separation", 4)
		cols.add_child(vb)
		vb.add_child(UiTheme.make_title("КОНФЕРЕНЦИЯ «%s»" % conf_n.to_upper(), 18, UiTheme.ACCENT_GOLD))
		vb.add_child(UiTheme.make_label(" М  Клуб                 И   В  ВО  ПО   П    Ш     О", 12, UiTheme.TEXT_MUTED, true))
		var rows: Array[Dictionary] = GameState.get_conference_standings(conf_n)
		for i in range(rows.size()):
			var t: Dictionary = rows[i]
			var r: Dictionary = t["record"]
			var is_u: bool = str(t["id"]) == ut_id
			vb.add_child(UiTheme.make_label(
				"%2d. %-18s %3d %3d %3d %3d %3d %3d-%-3d %3d" % [
					i + 1, str(t["name"]).substr(0, 18), int(r["gp"]), int(r["w"]),
					int(r["otw"]) + int(r["sow"]), int(r["otl"]) + int(r["sol"]),
					int(r["l"]), int(r["gf"]), int(r["ga"]), int(r["pts"])
				],
				12, UiTheme.ACCENT_GOLD if is_u else (Color.WHITE if i < 8 else UiTheme.TEXT_MUTED), is_u
			))

	# League Scoring Leaders Column
	var lead_vb := VBoxContainer.new()
	lead_vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	lead_vb.add_theme_constant_override("separation", 4)
	cols.add_child(lead_vb)
	lead_vb.add_child(UiTheme.make_title("ЛИДЕРЫ ЛИГИ (Г+П)", 18, UiTheme.ACCENT_CYAN))

	var all_sk: Array[Dictionary] = []
	for pid_v: Variant in st["players"].keys():
		var p: Dictionary = st["players"][pid_v]
		if not str(p.get("teamId", "")).is_empty() and not Ratings.is_goalie(p):
			all_sk.append(p)
	all_sk.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		var pa: int = int(a["stats"]["goals"]) + int(a["stats"]["assists"])
		var pb: int = int(b["stats"]["goals"]) + int(b["stats"]["assists"])
		return pa > pb if pa != pb else int(a["stats"]["goals"]) > int(b["stats"]["goals"])
	)
	for i in range(mini(14, all_sk.size())):
		var p: Dictionary = all_sk[i]
		var s: Dictionary = p["stats"]
		var t_short: String = str(st["teams"].get(str(p["teamId"]), {}).get("short", ""))
		lead_vb.add_child(UiTheme.make_label(
			"%2d. %-18s (%s) — %d О (%d+%d)" % [
				i + 1, str(p["name"]).substr(0, 18), t_short,
				int(s["goals"]) + int(s["assists"]), int(s["goals"]), int(s["assists"])
			],
			12
		))


# --- TAB 5: FREE AGENTS & TRADE BUILDER ---
func _build_transfers_tab() -> void:
	var st: Dictionary = GameState.active
	var ut: Dictionary = GameState.user_team()
	var players: Dictionary = st["players"]

	var cols := HBoxContainer.new()
	cols.size_flags_vertical = Control.SIZE_EXPAND_FILL
	cols.add_theme_constant_override("separation", 16)
	_content_box.add_child(cols)

	# Left: Free Agents Market
	var fa_vb := VBoxContainer.new()
	fa_vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	fa_vb.add_theme_constant_override("separation", 8)
	cols.add_child(fa_vb)
	fa_vb.add_child(UiTheme.make_title("РЫНОК СВОБОДНЫХ АГЕНТОВ", 19, UiTheme.ACCENT_GOLD))

	var fa_sc := ScrollContainer.new()
	fa_sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	fa_vb.add_child(fa_sc)
	var fa_list := VBoxContainer.new()
	fa_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	fa_list.add_theme_constant_override("separation", 6)
	fa_sc.add_child(fa_list)

	var fas: Array[Dictionary] = []
	for fid_v: Variant in st["freeAgents"]:
		if players.has(str(fid_v)):
			fas.append(players[str(fid_v)])
	fas.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a["overall"]) > int(b["overall"]))

	for fp: Dictionary in fas:
		var row := HBoxContainer.new()
		fa_list.add_child(row)
		var ask_sal: int = Ratings.fair_salary(int(fp["overall"]))
		var lbl := UiTheme.make_label(
			"%s %s (%d л., ОВР %d) · %s" % [
				str(Ratings.POS_RU.get(str(fp["position"]), "Ц")), str(fp["name"]),
				int(fp["age"]), int(fp["overall"]), Ratings.format_money(ask_sal)
			],
			13
		)
		lbl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(lbl)

		var sign_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GREEN)
		sign_b.text = "Подписать"
		var fpid: String = str(fp["id"])
		sign_b.pressed.connect(func() -> void:
			var r: Dictionary = GameState.sign_free_agent(fpid, ask_sal, 2, int(fp["age"]) <= 22)
			_notify(str(r["msg"]))
		)
		row.add_child(sign_b)

	# Right: Club-to-Club Trade Builder
	var tr_vb := VBoxContainer.new()
	tr_vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	tr_vb.add_theme_constant_override("separation", 8)
	cols.add_child(tr_vb)
	tr_vb.add_child(UiTheme.make_title("ОБМЕН С КЛУБАМИ ЛИГИ", 19, UiTheme.ACCENT_CYAN))

	var partner_opt := OptionButton.new()
	var other_ids: Array[String] = []
	for tid: String in st["teamOrder"]:
		if tid != str(ut["id"]):
			other_ids.append(tid)
			partner_opt.add_item(str(st["teams"][tid]["name"]), other_ids.size() - 1)
	if _trade_partner_id.is_empty() and not other_ids.is_empty():
		_trade_partner_id = other_ids[0]
	partner_opt.selected = maxi(0, other_ids.find(_trade_partner_id))
	partner_opt.item_selected.connect(func(idx: int) -> void:
		_trade_partner_id = other_ids[idx]
		_trade_get_ids.clear()
		refresh_all()
	)
	tr_vb.add_child(partner_opt)

	var lists_hb := HBoxContainer.new()
	lists_hb.size_flags_vertical = Control.SIZE_EXPAND_FILL
	lists_hb.add_theme_constant_override("separation", 10)
	tr_vb.add_child(lists_hb)

	lists_hb.add_child(_build_trade_side_picker(ut, _trade_give_ids, players))
	if st["teams"].has(_trade_partner_id):
		lists_hb.add_child(_build_trade_side_picker(st["teams"][_trade_partner_id], _trade_get_ids, players))

	var act_hb := HBoxContainer.new()
	act_hb.add_theme_constant_override("separation", 10)
	tr_vb.add_child(act_hb)

	var cash_btn := Button.new()
	cash_btn.text = "Доплата: %s" % Ratings.format_money(_trade_cash)
	cash_btn.pressed.connect(func() -> void:
		_trade_cash = (_trade_cash + 25_000_000) % 150_000_000
		refresh_all()
	)
	act_hb.add_child(cash_btn)

	var check_b := Button.new()
	check_b.text = "Проверить ответ ГМ"
	check_b.pressed.connect(func() -> void:
		var r: Dictionary = GameState.evaluate_and_execute_trade(_trade_partner_id, _trade_give_ids, _trade_get_ids, _trade_cash, false)
		_notify(str(r["msg"]))
	)
	act_hb.add_child(check_b)

	var exec_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
	exec_b.text = "Провести обмен!"
	exec_b.pressed.connect(func() -> void:
		var r: Dictionary = GameState.evaluate_and_execute_trade(_trade_partner_id, _trade_give_ids, _trade_get_ids, _trade_cash, true)
		if bool(r["ok"]):
			_trade_give_ids.clear()
			_trade_get_ids.clear()
			_trade_cash = 0
		_notify(str(r["msg"]))
	)
	act_hb.add_child(exec_b)


func _build_trade_side_picker(team: Dictionary, picked: Array[String], players: Dictionary) -> ScrollContainer:
	var sc := ScrollContainer.new()
	sc.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var vb := VBoxContainer.new()
	vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sc.add_child(vb)
	for pid_v: Variant in team["players"]:
		var pid: String = str(pid_v)
		var p: Dictionary = players[pid]
		var cb := CheckBox.new()
		cb.button_pressed = picked.has(pid)
		cb.text = "%s %s (%d)" % [str(Ratings.POS_RU.get(str(p["position"]), "Ц")), str(p["name"]).substr(0, 15), int(p["overall"])]
		cb.toggled.connect(func(on: bool) -> void:
			if on and not picked.has(pid):
				picked.append(pid)
			elif not on:
				picked.erase(pid)
		)
		vb.add_child(cb)
	return sc


# --- TAB 6: CLUB, COACHING & INFRASTRUCTURE ---
func _build_club_tab() -> void:
	var st: Dictionary = GameState.active
	var ut: Dictionary = GameState.user_team()

	var cols := HBoxContainer.new()
	cols.size_flags_vertical = Control.SIZE_EXPAND_FILL
	cols.add_theme_constant_override("separation", 16)
	_content_box.add_child(cols)

	# Coaching Staff & Training Focus
	var c1 := VBoxContainer.new()
	c1.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	c1.add_theme_constant_override("separation", 10)
	cols.add_child(c1)
	c1.add_child(UiTheme.make_title("ТРЕНЕРСКИЙ ШТАБ И ТРЕНИРОВКИ", 19, UiTheme.ACCENT_GOLD))

	for ch_var: Variant in ut.get("coaches", []):
		var ch: Dictionary = ch_var
		c1.add_child(UiTheme.make_label(
			"• %s (%s): АТК %d · ОБОР %d · РАЗВ %d · МОТ %d" % [
				str(ch["name"]), "Гл. тренер" if str(ch["role"]) == "head" else "Ассистент",
				int(ch["attack"]), int(ch["defense"]), int(ch["development"]), int(ch["motivation"])
			],
			13, Color.WHITE, true
		))

	c1.add_child(UiTheme.make_title("Доступные специалисты на рынке:", 16, UiTheme.ACCENT_CYAN))
	for fc_var: Variant in st.get("freeCoaches", []):
		var fc: Dictionary = fc_var
		var hb := HBoxContainer.new()
		c1.add_child(hb)
		var l := UiTheme.make_label(
			"%s (%s · АТК %d / ОБОР %d) — %s" % [
				str(fc["name"]), str(fc["label"]), int(fc["attack"]), int(fc["defense"]), Ratings.format_money(int(fc["salary"]))
			],
			13
		)
		l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		hb.add_child(l)
		var hb_btn := Button.new()
		hb_btn.text = "Нанять"
		var cid: String = str(fc["id"])
		hb_btn.pressed.connect(func() -> void:
			var r: Dictionary = GameState.hire_free_coach(cid)
			_notify(str(r["msg"]))
		)
		hb.add_child(hb_btn)

	# Facilities & Save/Exit
	var c2 := VBoxContainer.new()
	c2.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	c2.add_theme_constant_override("separation", 10)
	cols.add_child(c2)
	c2.add_child(UiTheme.make_title("ИНФРАСТРУКТУРА КЛУБА", 19, UiTheme.ACCENT_GOLD))

	var fac_names := {
		"medical": "Медицинский центр (скорость восстановления)",
		"training": "Тренировочный комплекс (прогресс игроков)",
		"academy": "Молодёжная академия",
		"arena": "Ледовая арена (выручка с домашних матчей)",
	}
	var facs: Dictionary = ut.get("facilities", {})
	for fk: String in fac_names.keys():
		var lvl: int = int(facs.get(fk, 1))
		var row := HBoxContainer.new()
		c2.add_child(row)
		var fl := UiTheme.make_label("%s — Ур. %d/5" % [str(fac_names[fk]), lvl], 13)
		fl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(fl)
		var up_b := Button.new()
		up_b.disabled = lvl >= 5
		up_b.text = "Макс." if lvl >= 5 else ("Улучшить (%s)" % Ratings.format_money(lvl * 65_000_000))
		var cap_fk: String = fk
		up_b.pressed.connect(func() -> void:
			var r: Dictionary = GameState.upgrade_club_facility(cap_fk)
			_notify(str(r["msg"]))
		)
		row.add_child(up_b)

	var sp := Control.new()
	sp.size_flags_vertical = Control.SIZE_EXPAND_FILL
	c2.add_child(sp)

	var menu_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_RED)
	menu_btn.text = "💾 Сохранить карьеру и выйти в главное меню"
	menu_btn.pressed.connect(func() -> void:
		GameState.save_career()
		exit_to_menu_requested.emit()
	)
	c2.add_child(menu_btn)
