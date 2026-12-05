class_name MainMenuView
extends Control

## Main Menu: Continue Career, New Career (Mod + .zip Installer + Club Picker),
## Quick 3D Match, Shootout, LAN Multiplayer, Career Saves, and Settings.

signal start_quick_match_requested(cfg: Dictionary)
signal open_career_requested

var _right_host: VBoxContainer
var _loaded_preview: Dictionary = {}
var _conf_filter: String = "Все"
var _file_dialog: FileDialog
var _toast_lbl: Label


func _ready() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	theme = UiTheme.build_global_theme()

	var bg := ColorRect.new()
	bg.color = UiTheme.BG_DEEP
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)

	var main_split := HBoxContainer.new()
	main_split.set_anchors_preset(Control.PRESET_FULL_RECT)
	main_split.offset_left = 24
	main_split.offset_top = 20
	main_split.offset_right = -24
	main_split.offset_bottom = -20
	main_split.add_theme_constant_override("separation", 22)
	add_child(main_split)

	# Left Sidebar Navigation
	var left_panel := PanelContainer.new()
	left_panel.custom_minimum_size = Vector2(330, 0)
	left_panel.add_theme_stylebox_override("panel", UiTheme.make_box(UiTheme.BG_PANEL, UiTheme.BORDER_SUBTLE, 12, 1, 18, 18))
	main_split.add_child(left_panel)

	var left_vb := VBoxContainer.new()
	left_vb.add_theme_constant_override("separation", 10)
	left_panel.add_child(left_vb)

	if ResourceLoader.exists("res://assets/icons/icon-game.png"):
		var logo_rect := TextureRect.new()
		logo_rect.texture = load("res://assets/icons/icon-game.png") as Texture2D
		logo_rect.custom_minimum_size = Vector2(72, 72)
		logo_rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		logo_rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		left_vb.add_child(logo_rect)

	left_vb.add_child(UiTheme.make_title("ХОККЕЙНЫЙ СИМУЛЯТОР\nМЕНЕДЖЕРА", 25, Color.WHITE))
	left_vb.add_child(UiTheme.make_label(
		"Godot 4 · Нативное ядро %s" % ("C++17 (-O3)" if NativeBridge.is_native_available() else "GDScript"),
		12, UiTheme.ACCENT_CYAN, true
	))

	var saves: Array = GameState.list_saves()
	if GameState.has_career() or not saves.is_empty():
		var cont_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GREEN)
		cont_btn.text = "▶ Продолжить карьеру"
		cont_btn.pressed.connect(func() -> void:
			if not GameState.has_career() and not saves.is_empty():
				GameState.load_career(str(saves[0]["id"]))
			if GameState.has_career():
				open_career_requested.emit()
		)
		left_vb.add_child(cont_btn)

	var nav_items: Array = [
		["🏆 Новая карьера ГМ", UiTheme.ACCENT_BLUE, _show_new_career_panel],
		["🏒 Быстрый 3D-матч", Color("#1e3a5f"), func() -> void: _show_quick_match_panel(false)],
		["🎯 Буллитная серия 3D", Color("#1e3a5f"), func() -> void: _show_quick_match_panel(true)],
		["🌐 По сети / LAN (ПК ⇄ Android)", Color("#1e3a5f"), _show_lan_panel],
		["💾 Сохранения (%d)" % saves.size(), Color("#1e3a5f"), _show_saves_panel],
		["⚙ Настройки игры", Color("#1e3a5f"), _show_settings_panel],
	]
	for item: Array in nav_items:
		var b := UiTheme.style_primary_button(Button.new(), item[1])
		b.text = str(item[0])
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.pressed.connect(item[2])
		left_vb.add_child(b)

	var sp := Control.new()
	sp.size_flags_vertical = Control.SIZE_EXPAND_FILL
	left_vb.add_child(sp)

	_toast_lbl = UiTheme.make_label("", 12, UiTheme.ACCENT_GOLD, true)
	_toast_lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	left_vb.add_child(_toast_lbl)

	var quit_btn := Button.new()
	quit_btn.text = "Выход на рабочий стол"
	quit_btn.pressed.connect(func() -> void: get_tree().quit())
	left_vb.add_child(quit_btn)

	# Right Content Area
	var right_panel := PanelContainer.new()
	right_panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	right_panel.add_theme_stylebox_override("panel", UiTheme.make_box(UiTheme.BG_PANEL, UiTheme.BORDER_SUBTLE, 12, 1, 20, 18))
	main_split.add_child(right_panel)

	_right_host = VBoxContainer.new()
	_right_host.add_theme_constant_override("separation", 12)
	right_panel.add_child(_right_host)

	# Native FileDialog for .zip mod archives
	_file_dialog = FileDialog.new()
	_file_dialog.access = FileDialog.ACCESS_FILESYSTEM
	_file_dialog.file_mode = FileDialog.FILE_MODE_OPEN_FILE
	_file_dialog.filters = PackedStringArray(["*.zip ; Архивы модов (.zip)"])
	_file_dialog.title = "Выберите архив мода (.zip)"
	_file_dialog.file_selected.connect(_on_mod_zip_picked)
	add_child(_file_dialog)

	_reload_mod_preview()
	_show_new_career_panel()


func _clear_right() -> void:
	NetSession.stop_lan_scan()
	for c: Node in _right_host.get_children():
		c.queue_free()


func _reload_mod_preview() -> void:
	ModManager.refresh_mods()
	var m: Dictionary = ModManager.get_mod_by_id(ModManager.selected_mod_id)
	if not m.is_empty():
		_loaded_preview = RosterLoader.load_mod_roster(m)


func _on_mod_zip_picked(path: String) -> void:
	var res: Dictionary = ModManager.install_mod_zip(path)
	if bool(res.get("ok", false)):
		_toast_lbl.text = "Мод «%s» установлен (%d файлов)!" % [str(res["id"]), int(res["files"])]
		_reload_mod_preview()
		_show_new_career_panel()
	else:
		_toast_lbl.text = "Ошибка установки: " + str(res.get("error", ""))


func _show_new_career_panel() -> void:
	_clear_right()
	var hdr := HBoxContainer.new()
	hdr.add_theme_constant_override("separation", 12)
	_right_host.add_child(hdr)

	hdr.add_child(UiTheme.make_title("НОВАЯ КАРЬЕРА ГЕНЕРАЛЬНОГО МЕНЕДЖЕРА", 24, UiTheme.ACCENT_GOLD))
	var sp := Control.new()
	sp.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	hdr.add_child(sp)

	# Mod selector dropdown + .zip install button
	var mod_opt := OptionButton.new()
	var mods: Array[Dictionary] = ModManager.available_mods
	for i in range(mods.size()):
		mod_opt.add_item(str(mods[i]["name"]), i)
		if str(mods[i]["id"]) == ModManager.selected_mod_id:
			mod_opt.selected = i
	mod_opt.item_selected.connect(func(idx: int) -> void:
		ModManager.selected_mod_id = str(mods[idx]["id"])
		_reload_mod_preview()
		_show_new_career_panel()
	)
	hdr.add_child(mod_opt)

	var zip_btn := Button.new()
	zip_btn.text = "📦 Установить мод (.zip)"
	zip_btn.pressed.connect(func() -> void: _file_dialog.popup_centered_ratio(0.7))
	hdr.add_child(zip_btn)

	# Conference Filter Bar
	var filter_bar := HBoxContainer.new()
	filter_bar.add_theme_constant_override("separation", 8)
	_right_host.add_child(filter_bar)

	var lg_info: Dictionary = _loaded_preview.get("league", {})
	filter_bar.add_child(UiTheme.make_label(
		"Лига: %s (%s) · Потолок: %s · Лимит легионеров: %d" % [
			str(lg_info.get("name", "ХЛ")),
			str(lg_info.get("season", "2026/27")),
			Ratings.format_money(int(lg_info.get("salaryCap", 950_000_000))),
			int(lg_info.get("foreignLimit", 5)),
		],
		13, UiTheme.TEXT_MUTED, true
	))
	var f_sp := Control.new()
	f_sp.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	filter_bar.add_child(f_sp)

	for cf: String in ["Все", "Запад", "Восток"]:
		var fb := Button.new()
		fb.text = cf
		if _conf_filter == cf:
			UiTheme.style_primary_button(fb, UiTheme.ACCENT_BLUE)
		fb.pressed.connect(func() -> void:
			_conf_filter = cf
			_show_new_career_panel()
		)
		filter_bar.add_child(fb)

	# Scrollable Club Grid
	var sc := ScrollContainer.new()
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_right_host.add_child(sc)

	var grid := GridContainer.new()
	grid.columns = 3
	grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	grid.add_theme_constant_override("h_separation", 12)
	grid.add_theme_constant_override("v_separation", 12)
	sc.add_child(grid)

	var teams: Dictionary = _loaded_preview.get("teams", {})
	var players: Dictionary = _loaded_preview.get("players", {})
	var mod_base: String = str(_loaded_preview.get("mod", {}).get("base", "res://mods/HL_2627"))

	for tid: String in _loaded_preview.get("teamOrder", []):
		var t: Dictionary = teams[tid]
		if _conf_filter != "Все" and str(t.get("conference", "")) != _conf_filter:
			continue
		var card := PanelContainer.new()
		card.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		card.add_theme_stylebox_override("panel", UiTheme.make_box(UiTheme.BG_CARD, UiTheme.BORDER_SUBTLE, 10, 1, 12, 10))
		grid.add_child(card)

		var cv := VBoxContainer.new()
		cv.add_theme_constant_override("separation", 6)
		card.add_child(cv)

		var top_r := HBoxContainer.new()
		top_r.add_theme_constant_override("separation", 10)
		cv.add_child(top_r)
		top_r.add_child(UiTheme.make_club_badge(t, mod_base, 40))

		var title_col := VBoxContainer.new()
		title_col.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		top_r.add_child(title_col)
		title_col.add_child(UiTheme.make_title(str(t["name"]), 18, Color.WHITE))
		title_col.add_child(UiTheme.make_label("%s · %s" % [str(t.get("city", "")), str(t.get("conference", ""))], 12, UiTheme.TEXT_MUTED))

		var cap_s: Dictionary = KhlRules.get_cap_summary(t, players, int(lg_info.get("salaryCap", 950_000_000)))
		cv.add_child(UiTheme.make_label(
			"Бюджет: %s · Под потолком: %s" % [Ratings.format_money(int(t["budget"])), Ratings.format_money(int(cap_s["space"]))],
			12, UiTheme.TEXT_MUTED
		))

		var pick_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
		pick_btn.text = "Возглавить «%s»" % str(t["short"])
		var captured_tid: String = tid
		pick_btn.pressed.connect(func() -> void:
			var mod_e: Dictionary = ModManager.get_mod_by_id(ModManager.selected_mod_id)
			if GameState.start_new_career(mod_e, captured_tid):
				open_career_requested.emit()
		)
		cv.add_child(pick_btn)


func _show_quick_match_panel(shootout_only: bool) -> void:
	_clear_right()
	_right_host.add_child(UiTheme.make_title(
		"БУЛЛИТНАЯ СЕРИЯ 3D" if shootout_only else "БЫСТРЫЙ 3D-МАТЧ НА ЛЬДУ",
		24, UiTheme.ACCENT_GOLD
	))

	var teams: Dictionary = _loaded_preview.get("teams", {})
	var order: Array = _loaded_preview.get("teamOrder", [])
	if order.size() < 2:
		_right_host.add_child(UiTheme.make_label("Не найдены клубы в выбранном моде.", 14, UiTheme.ACCENT_RED))
		return

	var box := PanelContainer.new()
	_right_host.add_child(box)
	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 14)
	box.add_child(vb)

	var home_opt := OptionButton.new()
	var away_opt := OptionButton.new()
	for i in range(order.size()):
		var t: Dictionary = teams[order[i]]
		var label: String = "%s (%s)" % [str(t["name"]), str(t.get("city", ""))]
		home_opt.add_item(label, i)
		away_opt.add_item(label, i)
	home_opt.selected = 0
	away_opt.selected = 1

	var row1 := HBoxContainer.new()
	row1.add_theme_constant_override("separation", 16)
	vb.add_child(row1)
	row1.add_child(UiTheme.make_label("Хозяева льда:", 15, UiTheme.TEXT_PRIMARY, true))
	row1.add_child(home_opt)
	row1.add_child(UiTheme.make_label("Гости:", 15, UiTheme.TEXT_PRIMARY, true))
	row1.add_child(away_opt)

	var side_opt := OptionButton.new()
	side_opt.add_item("Играть за Хозяев", 0)
	side_opt.add_item("Играть за Гостей", 1)
	side_opt.add_item("Смотреть 3D (ИИ против ИИ)", 2)
	vb.add_child(side_opt)

	var launch_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GREEN)
	launch_btn.text = "🏒 Выйти на лёд в 3D!"
	launch_btn.pressed.connect(func() -> void:
		var h_id: String = str(order[home_opt.selected])
		var a_id: String = str(order[away_opt.selected])
		var h_side: int = -1 if side_opt.selected == 2 else side_opt.selected
		start_quick_match_requested.emit({
			"mode": "shootout" if shootout_only else "quick",
			"homeTeam": teams[h_id].duplicate(true),
			"awayTeam": teams[a_id].duplicate(true),
			"players": (_loaded_preview.get("players", {}) as Dictionary).duplicate(true),
			"modBase": str(_loaded_preview.get("mod", {}).get("base", "res://mods/HL_2627")),
			"humanSide": h_side,
			"isPlayoff": false,
		})
	)
	vb.add_child(launch_btn)


func _show_lan_panel() -> void:
	_clear_right()
	_right_host.add_child(UiTheme.make_title("СЕТЕВОЙ МАТЧ ПО WI-FI / LAN (WINDOWS ⇄ ANDROID)", 24, UiTheme.ACCENT_CYAN))
	_right_host.add_child(UiTheme.make_label(
		"Компьютеры и смартфоны в одной локальной сети находят друг друга автоматически по UDP (порт 47855) либо по прямому IP.",
		13, UiTheme.TEXT_MUTED
	))

	var teams: Dictionary = _loaded_preview.get("teams", {})
	var order: Array = _loaded_preview.get("teamOrder", [])
	if order.size() < 2:
		return

	var status_lbl := UiTheme.make_label("Готов к созданию или поиску комнаты.", 14, UiTheme.ACCENT_GOLD, true)
	_right_host.add_child(status_lbl)

	var host_box := PanelContainer.new()
	_right_host.add_child(host_box)
	var hvb := VBoxContainer.new()
	hvb.add_theme_constant_override("separation", 10)
	host_box.add_child(hvb)
	hvb.add_child(UiTheme.make_title("Создать комнату (Хост)", 18))

	var host_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
	host_btn.text = "Открыть сервер матча в LAN"
	var start_net_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GREEN)
	start_net_btn.text = "Начать сетевой 3D-матч!"
	start_net_btn.disabled = true

	host_btn.pressed.connect(func() -> void:
		var err: String = NetSession.host_match("Матч ХЛ", str(order[0]))
		status_lbl.text = err if not err.is_empty() else "Сервер запущен! Ожидание второго игрока…"
	)
	hvb.add_child(host_btn)
	hvb.add_child(start_net_btn)

	var join_box := PanelContainer.new()
	_right_host.add_child(join_box)
	var jvb := VBoxContainer.new()
	jvb.add_theme_constant_override("separation", 10)
	join_box.add_child(jvb)
	jvb.add_child(UiTheme.make_title("Подключиться к комнате", 18))

	var ip_row := HBoxContainer.new()
	ip_row.add_theme_constant_override("separation", 10)
	jvb.add_child(ip_row)
	var ip_edit := LineEdit.new()
	ip_edit.placeholder_text = "IP-адрес хоста (например, 192.168.1.10)"
	ip_edit.text = "127.0.0.1"
	ip_edit.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	ip_row.add_child(ip_edit)

	var join_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
	join_btn.text = "Подключиться по IP"
	join_btn.pressed.connect(func() -> void:
		var err: String = NetSession.join_match(ip_edit.text, NetSession.DEFAULT_GAME_PORT, str(order[1]))
		if not err.is_empty():
			status_lbl.text = err
	)
	ip_row.add_child(join_btn)

	var rooms_vb := VBoxContainer.new()
	jvb.add_child(rooms_vb)

	NetSession.peer_status_changed.connect(func(txt: String, ok_conn: bool) -> void:
		if is_instance_valid(status_lbl):
			status_lbl.text = txt
			start_net_btn.disabled = not ok_conn
			if ok_conn and not NetSession.is_host:
				start_quick_match_requested.emit({
					"mode": "lan",
					"homeTeam": teams[str(order[0])].duplicate(true),
					"awayTeam": teams[str(order[1])].duplicate(true),
					"players": (_loaded_preview.get("players", {}) as Dictionary).duplicate(true),
					"modBase": str(_loaded_preview.get("mod", {}).get("base", "res://mods/HL_2627")),
					"humanSide": 1,
					"isPlayoff": false,
				})
	)

	start_net_btn.pressed.connect(func() -> void:
		start_quick_match_requested.emit({
			"mode": "lan",
			"homeTeam": teams[str(order[0])].duplicate(true),
			"awayTeam": teams[str(order[1])].duplicate(true),
			"players": (_loaded_preview.get("players", {}) as Dictionary).duplicate(true),
			"modBase": str(_loaded_preview.get("mod", {}).get("base", "res://mods/HL_2627")),
			"humanSide": 0,
			"isPlayoff": false,
		})
	)

	NetSession.rooms_changed.connect(func(rooms: Array) -> void:
		if not is_instance_valid(rooms_vb):
			return
		for c: Node in rooms_vb.get_children():
			c.queue_free()
		for rm_v: Variant in rooms:
			var rm: Dictionary = rm_v
			var rb := Button.new()
			rb.text = "Найдена комната: %s (%s) — Войти" % [str(rm["title"]), str(rm["ip"])]
			rb.pressed.connect(func() -> void:
				ip_edit.text = str(rm["ip"])
				NetSession.join_match(str(rm["ip"]), int(rm["port"]), str(order[1]))
			)
			rooms_vb.add_child(rb)
	)
	NetSession.start_lan_scan()


func _show_saves_panel() -> void:
	_clear_right()
	_right_host.add_child(UiTheme.make_title("СОХРАНЁННЫЕ КАРЬЕРЫ", 24, UiTheme.ACCENT_GOLD))
	var saves: Array = GameState.list_saves()
	if saves.is_empty():
		_right_host.add_child(UiTheme.make_label("Пока нет сохранённых карьер. Начните новую карьеру в меню слева!", 14, UiTheme.TEXT_MUTED))
		return

	var sc := ScrollContainer.new()
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_right_host.add_child(sc)
	var vb := VBoxContainer.new()
	vb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vb.add_theme_constant_override("separation", 10)
	sc.add_child(vb)

	for sv_v: Variant in saves:
		var sv: Dictionary = sv_v
		var card := PanelContainer.new()
		vb.add_child(card)
		var row := HBoxContainer.new()
		row.add_theme_constant_override("separation", 14)
		card.add_child(row)

		var info := VBoxContainer.new()
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(info)
		info.add_child(UiTheme.make_title("%s (%s)" % [str(sv.get("teamName", "Клуб")), str(sv.get("season", "2026/27"))], 19))
		info.add_child(UiTheme.make_label("День сезона: %d · Этап: %s" % [int(sv.get("day", 0)), str(sv.get("phase", "season"))], 13, UiTheme.TEXT_MUTED))

		var load_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GREEN)
		load_b.text = "Загрузить"
		var sid: String = str(sv["id"])
		load_b.pressed.connect(func() -> void:
			if GameState.load_career(sid):
				open_career_requested.emit()
		)
		row.add_child(load_b)

		var del_b := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_RED)
		del_b.text = "Удалить"
		del_b.pressed.connect(func() -> void:
			GameState.delete_save(sid)
			_show_saves_panel()
		)
		row.add_child(del_b)


func _show_settings_panel() -> void:
	_clear_right()
	_right_host.add_child(UiTheme.make_title("НАСТРОЙКИ ГРАФИКИ, МАТЧА И ЗВУКА", 24, UiTheme.ACCENT_GOLD))

	var box := PanelContainer.new()
	_right_host.add_child(box)
	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 12)
	box.add_child(vb)

	# Quality Preset
	var q_row := HBoxContainer.new()
	q_row.add_theme_constant_override("separation", 14)
	vb.add_child(q_row)
	q_row.add_child(UiTheme.make_label("Качество 3D-сцены:", 15, UiTheme.TEXT_PRIMARY, true))
	var q_opt := OptionButton.new()
	var q_keys: Array[String] = ["auto", "standard", "high", "ultra"]
	var q_names: Array[String] = ["Авто", "Стандарт (для телефонов)", "Высокое", "Ультра (SSR + MSAA 4x)"]
	for i in range(q_keys.size()):
		q_opt.add_item(q_names[i], i)
		if SettingsStore.quality == q_keys[i]:
			q_opt.selected = i
	q_opt.item_selected.connect(func(idx: int) -> void:
		SettingsStore.quality = q_keys[idx]
		SettingsStore.save_settings()
		SettingsStore.apply_runtime_settings()
	)
	q_row.add_child(q_opt)

	# Adaptive Resolution
	var adap_chk := CheckButton.new()
	adap_chk.text = "Адаптивное масштабирование 3D-разрешения (удержание плавных 60 FPS)"
	adap_chk.button_pressed = SettingsStore.adaptive_resolution
	adap_chk.toggled.connect(func(v: bool) -> void:
		SettingsStore.adaptive_resolution = v
		SettingsStore.save_settings()
	)
	vb.add_child(adap_chk)

	# Show FPS · 3D
	var fps_chk := CheckButton.new()
	fps_chk.text = "Показывать счётчик FPS · 3D и время кадра в матче"
	fps_chk.button_pressed = SettingsStore.show_fps
	fps_chk.toggled.connect(func(v: bool) -> void:
		SettingsStore.show_fps = v
		SettingsStore.save_settings()
	)
	vb.add_child(fps_chk)

	# Goal Replays
	var rep_chk := CheckButton.new()
	rep_chk.text = "Автоматический 3D-повтор голов"
	rep_chk.button_pressed = SettingsStore.show_replays
	rep_chk.toggled.connect(func(v: bool) -> void:
		SettingsStore.show_replays = v
		SettingsStore.save_settings()
	)
	vb.add_child(rep_chk)

	# Period duration
	var p_row := HBoxContainer.new()
	p_row.add_theme_constant_override("separation", 14)
	vb.add_child(p_row)
	p_row.add_child(UiTheme.make_label("Темп периода в 3D-матче:", 15, UiTheme.TEXT_PRIMARY, true))
	var p_opt := OptionButton.new()
	var p_vals: Array[int] = [3, 5, 10, 20]
	for i in range(p_vals.size()):
		p_opt.add_item("%d мин" % p_vals[i], i)
		if SettingsStore.period_minutes == p_vals[i]:
			p_opt.selected = i
	p_opt.item_selected.connect(func(idx: int) -> void:
		SettingsStore.period_minutes = p_vals[idx]
		SettingsStore.save_settings()
	)
	p_row.add_child(p_opt)

	# Master Volume Slider
	var vol_row := HBoxContainer.new()
	vol_row.add_theme_constant_override("separation", 14)
	vb.add_child(vol_row)
	vol_row.add_child(UiTheme.make_label("Общая громкость:", 15, UiTheme.TEXT_PRIMARY, true))
	var vol_sl := HSlider.new()
	vol_sl.custom_minimum_size = Vector2(220, 24)
	vol_sl.min_value = 0.0
	vol_sl.max_value = 1.0
	vol_sl.step = 0.05
	vol_sl.value = SettingsStore.master_volume
	vol_sl.value_changed.connect(func(v: float) -> void:
		SettingsStore.master_volume = v
		SettingsStore.save_settings()
		SettingsStore.apply_runtime_settings()
	)
	vol_row.add_child(vol_sl)

	var reset_btn := Button.new()
	reset_btn.text = "↺ Сбросить настройки по умолчанию"
	reset_btn.pressed.connect(func() -> void:
		SettingsStore.reset_defaults()
		_show_settings_panel()
	)
	vb.add_child(reset_btn)
