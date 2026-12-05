class_name LiveMatch3D
extends Node3D

## Full 3D Hockey Match, Spectator Coach Mode, Shootout, LAN Match & 3D Goal Replay Controller.

signal match_finished(result: Dictionary)
signal match_exited

const CAMERA_MODES: Array[String] = ["broadcast", "nhl", "high", "overhead", "ice"]
const CAMERA_LABELS := {
	"broadcast": "Трансляция",
	"nhl": "За воротами (НХЛ)",
	"high": "Высокая",
	"overhead": "Сверху",
	"ice": "У борта",
}
const MAX_REPLAY_FRAMES: int = 360 # 6 seconds @ 60 Hz

var match_config: Dictionary = {} # {mode, homeTeam, awayTeam, players, modBase, humanSide, gameRef, isPlayoff}

var _rink_sim: RefCounted
var _ik_solver: RefCounted
var _governor := AdaptiveGovernor.new()
var _tracks: SkateTracks
var _camera: Camera3D
var _puck_mesh: MeshInstance3D
var _puck_shadow: MeshInstance3D
var _figures: Array[PlayerFigure] = []
var _slot_player_ids: Array[String] = []

var _period: int = 1
var _period_real_duration: float = 180.0
var _period_elapsed: float = 0.0
var _active_line_idx: Array[int] = [0, 0]
var _line_shift_timer: float = 0.0
var _penalty_timers: Array[float] = [0.0, 0.0]
var _paused: bool = false
var _finished: bool = false

# Stats recorded during live 3D play for career integration
var _period_scores: Array = [[0, 0], [0, 0], [0, 0]]
var _hits_count: Array[int] = [0, 0]
var _pim_count: Array[int] = [0, 0]
var _scoring_plays: Array[Dictionary] = []
var _shot_map: Array[Dictionary] = []
var _player_lines: Dictionary = {}

# Shootout state
var _is_shootout_mode: bool = false
var _so_round: int = 0
var _so_turn_side: int = 0
var _so_goals: Array[int] = [0, 0]
var _so_attempt_timer: float = 0.0

# 3D Goal Replay ring buffer
var _replay_ring: Array[PackedFloat32Array] = []
var _in_replay: bool = false
var _replay_frames: Array[PackedFloat32Array] = []
var _replay_cursor: float = 0.0
var _replay_speed: float = 0.55
var _replay_paused: bool = false

# Input state (Keyboard + Gamepad + Touch)
var _queued_pass: bool = false
var _queued_wrist: bool = false
var _queued_slap: bool = false
var _queued_deke: bool = false
var _touch_move := Vector2.ZERO
var _touch_sprint: bool = false
var _joy_dragging: bool = false
var _joy_touch_idx: int = -1
var _joy_center := Vector2.ZERO

# HUD Nodes
var _hud_layer: CanvasLayer
var _score_label: Label
var _period_clock_label: Label
var _shots_label: Label
var _banner_panel: PanelContainer
var _banner_label: Label
var _banner_timer: float = 0.0
var _controlled_label: Label
var _stamina_bar: ProgressBar
var _fps_label: Label
var _fps_accum: float = 0.0
var _fps_frames: int = 0
var _replay_bar: PanelContainer
var _replay_slider: HSlider
var _pause_modal: PanelContainer
var _summary_modal: PanelContainer
var _summary_body: VBoxContainer
var _joy_knob: Control

# LAN Remote Snapshot buffer
var _latest_net_snap := PackedFloat32Array()


func configure(cfg: Dictionary) -> void:
	match_config = cfg


func _ready() -> void:
	_rink_sim = NativeBridge.create_rink_sim()
	_ik_solver = NativeBridge.create_ik_solver()

	var q: String = SettingsStore.resolved_quality()
	_governor.setup(1.15 if q == "ultra" else 1.0, 0.62 if SettingsStore.is_mobile_device() else 0.72)

	var home_team: Dictionary = match_config.get("homeTeam", {})
	var away_team: Dictionary = match_config.get("awayTeam", {})
	ArenaBuilder.build_arena(self, home_team, away_team, q)

	_tracks = SkateTracks.new()
	add_child(_tracks)

	_build_puck()
	_build_camera()
	_build_all_figures(home_team, away_team)
	_build_hud(home_team, away_team)

	_period_real_duration = float(maxi(2, SettingsStore.period_minutes)) * 60.0 * 0.45
	_is_shootout_mode = (str(match_config.get("mode", "play")) == "shootout")

	_rink_sim.setup_match(Time.get_ticks_usec() & 0x7FFFFFFF, false, _is_shootout_mode)
	_apply_lineup_to_sim(0, _active_line_idx[0], 0)
	_apply_lineup_to_sim(1, _active_line_idx[1], 0)

	if _is_shootout_mode:
		_so_turn_side = 0
		_rink_sim.start_shootout_attempt(0, 0)
		_show_banner("БУЛЛИТНАЯ СЕРИЯ · ПОПЫТКА 1", 2.0)
	else:
		_show_banner("1-Й ПЕРИОД · ВБРАСЫВАНИЕ", 2.2)

	if NetSession.is_online:
		NetSession.remote_input_received.connect(_on_remote_input)
		NetSession.remote_snapshot_received.connect(_on_remote_snapshot)

	SoundManager.set_arena_ambience(true)
	SoundManager.play_clip("whistle", 0.85)


func _exit_tree() -> void:
	SoundManager.set_arena_ambience(false)


func _build_puck() -> void:
	_puck_mesh = MeshInstance3D.new()
	var cyl := CylinderMesh.new()
	cyl.top_radius = 0.055
	cyl.bottom_radius = 0.055
	cyl.height = 0.032
	_puck_mesh.mesh = cyl
	var pmat := StandardMaterial3D.new()
	pmat.albedo_color = Color("#090c10")
	pmat.roughness = 0.42
	_puck_mesh.material_override = pmat
	add_child(_puck_mesh)

	_puck_shadow = MeshInstance3D.new()
	var scyl := CylinderMesh.new()
	scyl.top_radius = 0.085
	scyl.bottom_radius = 0.085
	scyl.height = 0.004
	_puck_shadow.mesh = scyl
	var smat := StandardMaterial3D.new()
	smat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	smat.albedo_color = Color(0.04, 0.08, 0.14, 0.42)
	smat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_puck_shadow.material_override = smat
	_puck_shadow.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_puck_shadow)


func _build_camera() -> void:
	_camera = Camera3D.new()
	_camera.fov = 46.0
	_camera.near = 0.25
	_camera.far = 160.0
	_camera.position = Vector3(0.0, 14.5, 22.5)
	_camera.look_at(Vector3.ZERO, Vector3.UP)
	add_child(_camera)
	_camera.make_current()


func _build_all_figures(home_team: Dictionary, away_team: Dictionary) -> void:
	var h_pri := Color.from_string(str(home_team.get("primaryColor", "#1F4E8C")), Color("#1F4E8C"))
	var h_sec := Color.from_string(str(home_team.get("secondaryColor", "#E8F1FA")), Color("#E8F1FA"))
	var a_pri := Color.from_string(str(away_team.get("primaryColor", "#C8102E")), Color("#C8102E"))
	var a_sec := Color.from_string(str(away_team.get("secondaryColor", "#FFFFFF")), Color("#FFFFFF"))

	# Away wears white road jerseys with primary club stripes (authentic KHL look!)
	var road_white := Color("#F2F6FA")
	_figures.clear()
	_slot_player_ids.resize(12)

	for i in range(12):
		var side: int = 0 if i < 6 else 1
		var role: int = i % 6
		var fig := PlayerFigure.new()
		var jersey_c: Color = h_pri if side == 0 else road_white
		var trim_c: Color = h_sec if side == 0 else a_pri
		var trim2_c: Color = h_pri.lightened(0.25) if side == 0 else a_sec.darkened(0.15)
		var pants_c: Color = h_pri.darkened(0.35) if side == 0 else a_pri.darkened(0.28)
		add_child(fig)
		fig.setup_figure(i, role == 5, jersey_c, trim_c, trim2_c, pants_c, str((i + 1) * 7 % 98 + 1), "", "L")
		_figures.append(fig)


func _apply_lineup_to_sim(side: int, fwd_line_idx: int, def_pair_idx: int) -> void:
	var team: Dictionary = match_config.get("homeTeam" if side == 0 else "awayTeam", {})
	var players: Dictionary = match_config.get("players", {})
	var lu: Dictionary = team.get("lineup", {})
	var fwds: Array = lu.get("forwards", [["", "", ""]])
	var defs: Array = lu.get("defense", [["", ""]])
	var gls: Array = lu.get("goalies", ["", ""])

	var fl: Array = fwds[clampi(fwd_line_idx, 0, maxi(0, fwds.size() - 1))] if not fwds.is_empty() else ["", "", ""]
	var dp: Array = defs[clampi(def_pair_idx, 0, maxi(0, defs.size() - 1))] if not defs.is_empty() else ["", ""]
	var gid: String = str(gls[0]) if not gls.is_empty() else ""

	# Roles in RinkCore: 0=C, 1=LW, 2=RW, 3=LD, 4=RD, 5=G
	var ordered_ids: Array[String] = [
		str(fl[1]) if fl.size() > 1 else "",
		str(fl[0]) if fl.size() > 0 else "",
		str(fl[2]) if fl.size() > 2 else "",
		str(dp[0]) if dp.size() > 0 else "",
		str(dp[1]) if dp.size() > 1 else "",
		gid,
	]

	var base: int = side * 6
	for r in range(6):
		var pid: String = ordered_ids[r]
		_slot_player_ids[base + r] = pid
		var p: Dictionary = players.get(pid, {})
		var sk: Dictionary = p.get("skills", {})
		_rink_sim.set_agent_skills(
			base + r,
			pid if not pid.is_empty() else ("%d_%d" % [side, r]),
			r,
			float(sk.get("skating", 75)),
			float(sk.get("shooting", 75)),
			float(sk.get("passing", 75)),
			float(sk.get("puckControl", 75)),
			float(sk.get("checking", 74)),
			float(sk.get("defense", 75)),
			float(sk.get("reflexes", 79))
		)

	var tac: Dictionary = team.get("tactics", {})
	var fc_map := {"aggressive": 0, "balanced": 1, "trap": 2}
	var st_map := {"shoot": 0, "balanced": 1, "cycle": 2}
	_rink_sim.set_team_tactics(
		side,
		int(fc_map.get(str(tac.get("forecheck", "balanced")), 1)),
		int(st_map.get(str(tac.get("style", "balanced")), 1)),
		false
	)


func _build_hud(home_team: Dictionary, away_team: Dictionary) -> void:
	_hud_layer = CanvasLayer.new()
	_hud_layer.layer = 5
	add_child(_hud_layer)

	var root_ui := Control.new()
	root_ui.set_anchors_preset(Control.PRESET_FULL_RECT)
	root_ui.mouse_filter = Control.MOUSE_FILTER_PASS
	root_ui.theme = UiTheme.build_global_theme()
	_hud_layer.add_child(root_ui)

	# 1. Top Broadcast Scorebug
	var top_bar := HBoxContainer.new()
	top_bar.set_anchors_preset(Control.PRESET_TOP_WIDE)
	top_bar.offset_left = 16
	top_bar.offset_top = 12
	top_bar.offset_right = -16
	top_bar.offset_bottom = 68
	top_bar.add_theme_constant_override("separation", 12)
	root_ui.add_child(top_bar)

	var scorebug := PanelContainer.new()
	scorebug.add_theme_stylebox_override("panel", UiTheme.make_box(Color(0.05, 0.10, 0.18, 0.90), UiTheme.BORDER_SUBTLE, 10, 1, 14, 6))
	top_bar.add_child(scorebug)

	var sb_row := HBoxContainer.new()
	sb_row.add_theme_constant_override("separation", 14)
	scorebug.add_child(sb_row)

	var mod_base: String = str(match_config.get("modBase", "res://mods/HL_2627"))
	sb_row.add_child(UiTheme.make_club_badge(home_team, mod_base, 34))
	sb_row.add_child(UiTheme.make_title(str(home_team.get("short", "ДОМ")), 22))
	_score_label = UiTheme.make_title("0 : 0", 28, UiTheme.ACCENT_GOLD)
	sb_row.add_child(_score_label)
	sb_row.add_child(UiTheme.make_title(str(away_team.get("short", "ГОС")), 22))
	sb_row.add_child(UiTheme.make_club_badge(away_team, mod_base, 34))

	var sep := VSeparator.new()
	sb_row.add_child(sep)
	_period_clock_label = UiTheme.make_title("П1 · 20:00", 20, UiTheme.ACCENT_CYAN)
	sb_row.add_child(_period_clock_label)
	_shots_label = UiTheme.make_label("Броски 0–0", 13, UiTheme.TEXT_MUTED, true)
	sb_row.add_child(_shots_label)

	var spacer := Control.new()
	spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	top_bar.add_child(spacer)

	# Quick Tactical & Camera Controls on Top-Right
	var line_btn := Button.new()
	line_btn.text = "Звено 1"
	line_btn.pressed.connect(func() -> void:
		var hs: int = maxi(0, int(match_config.get("humanSide", 0)))
		_active_line_idx[hs] = (_active_line_idx[hs] + 1) % 4
		_apply_lineup_to_sim(hs, _active_line_idx[hs], _active_line_idx[hs] % 3)
		line_btn.text = "Звено %d" % (_active_line_idx[hs] + 1)
	)
	top_bar.add_child(line_btn)

	var cam_btn := Button.new()
	cam_btn.text = "Камера: %s" % str(CAMERA_LABELS.get(SettingsStore.camera_mode, "Трансляция"))
	cam_btn.pressed.connect(func() -> void:
		var idx: int = (CAMERA_MODES.find(SettingsStore.camera_mode) + 1) % CAMERA_MODES.size()
		SettingsStore.camera_mode = CAMERA_MODES[idx]
		SettingsStore.save_settings()
		cam_btn.text = "Камера: %s" % str(CAMERA_LABELS.get(SettingsStore.camera_mode, ""))
	)
	top_bar.add_child(cam_btn)

	var pause_btn := Button.new()
	pause_btn.text = "Пауза ⏸"
	pause_btn.pressed.connect(_toggle_pause)
	top_bar.add_child(pause_btn)

	# FPS · 3D Overlay (Settings -> Match -> Show FPS)
	_fps_label = UiTheme.make_label("60 FPS · 3D", 13, UiTheme.ACCENT_GREEN, true)
	_fps_label.position = Vector2(20, 74)
	_fps_label.visible = SettingsStore.show_fps
	root_ui.add_child(_fps_label)

	# Center Goal / Faceoff Broadcast Banner
	_banner_panel = PanelContainer.new()
	_banner_panel.set_anchors_preset(Control.PRESET_CENTER_TOP)
	_banner_panel.offset_left = -240
	_banner_panel.offset_top = 86
	_banner_panel.offset_right = 240
	_banner_panel.offset_bottom = 136
	_banner_panel.add_theme_stylebox_override("panel", UiTheme.make_box(Color(0.06, 0.13, 0.24, 0.92), UiTheme.ACCENT_GOLD, 10, 2, 18, 8))
	_banner_label = UiTheme.make_title("", 22, UiTheme.ACCENT_GOLD)
	_banner_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_banner_panel.add_child(_banner_label)
	_banner_panel.visible = false
	root_ui.add_child(_banner_panel)

	# Bottom Active Player & Controls Hint Bar
	var bottom_info := PanelContainer.new()
	bottom_info.set_anchors_preset(Control.PRESET_BOTTOM_MID)
	bottom_info.offset_left = -270
	bottom_info.offset_top = -54
	bottom_info.offset_right = 270
	bottom_info.offset_bottom = -10
	bottom_info.add_theme_stylebox_override("panel", UiTheme.make_box(Color(0.05, 0.10, 0.18, 0.85), UiTheme.BORDER_SUBTLE, 8, 1, 14, 6))
	var bi_row := HBoxContainer.new()
	bi_row.add_theme_constant_override("separation", 12)
	bottom_info.add_child(bi_row)
	_controlled_label = UiTheme.make_label("", 13, UiTheme.TEXT_PRIMARY, true)
	bi_row.add_child(_controlled_label)
	_stamina_bar = ProgressBar.new()
	_stamina_bar.custom_minimum_size = Vector2(90, 14)
	_stamina_bar.max_value = 100.0
	_stamina_bar.value = 100.0
	_stamina_bar.show_percentage = false
	bi_row.add_child(_stamina_bar)
	var hint_lbl := UiTheme.make_label("WASD: коньки · Пробел: Пас/Смена · K: Бросок · L: Щелчок/Хит · E: Финт", 12, UiTheme.TEXT_MUTED)
	hint_lbl.visible = not SettingsStore.is_mobile_device()
	bi_row.add_child(hint_lbl)
	root_ui.add_child(bottom_info)

	# 3D Replay Scrub Bar (visible during instant goal replay)
	_build_replay_bar(root_ui)

	# Mobile / Touchscreen On-Screen Controls
	if SettingsStore.is_mobile_device():
		_build_touch_controls(root_ui)

	# Pause Modal & Post-Match Summary Modal
	_build_pause_modal(root_ui)
	_build_summary_modal(root_ui)


func _build_replay_bar(root_ui: Control) -> void:
	_replay_bar = PanelContainer.new()
	_replay_bar.set_anchors_preset(Control.PRESET_BOTTOM_MID)
	_replay_bar.offset_left = -310
	_replay_bar.offset_top = -120
	_replay_bar.offset_right = 310
	_replay_bar.offset_bottom = -64
	_replay_bar.add_theme_stylebox_override("panel", UiTheme.make_box(Color(0.08, 0.15, 0.26, 0.95), UiTheme.ACCENT_CYAN, 10, 2, 14, 8))
	_replay_bar.visible = false
	root_ui.add_child(_replay_bar)

	var hb := HBoxContainer.new()
	hb.add_theme_constant_override("separation", 10)
	_replay_bar.add_child(hb)

	hb.add_child(UiTheme.make_title("ПОВТОР ГОЛА · 3D", 18, UiTheme.ACCENT_CYAN))
	var play_btn := Button.new()
	play_btn.text = "⏯"
	play_btn.pressed.connect(func() -> void: _replay_paused = not _replay_paused)
	hb.add_child(play_btn)

	_replay_slider = HSlider.new()
	_replay_slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_replay_slider.min_value = 0.0
	_replay_slider.max_value = 1.0
	_replay_slider.step = 0.01
	_replay_slider.value_changed.connect(func(v: float) -> void:
		if _in_replay and not _replay_frames.is_empty():
			_replay_cursor = v * float(_replay_frames.size() - 1)
	)
	hb.add_child(_replay_slider)

	var spd_btn := Button.new()
	spd_btn.text = "0.5×"
	spd_btn.pressed.connect(func() -> void:
		_replay_speed = 1.0 if _replay_speed < 0.8 else 0.55
		spd_btn.text = "1.0×" if _replay_speed >= 0.9 else "0.5×"
	)
	hb.add_child(spd_btn)

	var skip_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_RED)
	skip_btn.text = "Пропустить ⏭"
	skip_btn.pressed.connect(_end_replay)
	hb.add_child(skip_btn)


func _build_touch_controls(root_ui: Control) -> void:
	var pad_zone := Panel.new()
	pad_zone.custom_minimum_size = Vector2(150, 150) * SettingsStore.touch_scale
	pad_zone.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	pad_zone.offset_left = 28
	pad_zone.offset_top = -185
	pad_zone.offset_right = 178
	pad_zone.offset_bottom = -35
	pad_zone.modulate.a = SettingsStore.touch_opacity
	pad_zone.add_theme_stylebox_override("panel", UiTheme.make_box(Color(0.08, 0.16, 0.28, 0.55), UiTheme.ACCENT_CYAN, 75, 2, 0, 0))
	root_ui.add_child(pad_zone)

	_joy_knob = Panel.new()
	_joy_knob.size = Vector2(54, 54)
	_joy_knob.position = Vector2(48, 48)
	_joy_knob.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_joy_knob.add_theme_stylebox_override("panel", UiTheme.make_box(UiTheme.ACCENT_CYAN, Color.WHITE, 27, 2, 0, 0))
	pad_zone.add_child(_joy_knob)

	# Action Cluster Bottom-Right
	var cluster := GridContainer.new()
	cluster.columns = 2
	cluster.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	cluster.offset_left = -250
	cluster.offset_top = -180
	cluster.offset_right = -24
	cluster.offset_bottom = -28
	cluster.add_theme_constant_override("h_separation", 10)
	cluster.add_theme_constant_override("v_separation", 10)
	cluster.modulate.a = SettingsStore.touch_opacity
	root_ui.add_child(cluster)

	var btn_defs: Array = [
		["КИСТЕВОЙ", UiTheme.ACCENT_BLUE, func() -> void: _queued_wrist = true],
		["ЩЕЛЧОК / ХИТ", UiTheme.ACCENT_RED, func() -> void: _queued_slap = true],
		["ПАС / СМЕНА", UiTheme.ACCENT_GREEN, func() -> void: _queued_pass = true],
		["ФИНТ", UiTheme.ACCENT_GOLD, func() -> void: _queued_deke = true],
	]
	for bd: Array in btn_defs:
		var b := UiTheme.style_primary_button(Button.new(), bd[1])
		b.text = str(bd[0])
		b.custom_minimum_size = Vector2(106, 62) * SettingsStore.touch_scale
		b.pressed.connect(bd[2])
		cluster.add_child(b)


func _build_pause_modal(root_ui: Control) -> void:
	_pause_modal = PanelContainer.new()
	_pause_modal.set_anchors_preset(Control.PRESET_CENTER)
	_pause_modal.offset_left = -210
	_pause_modal.offset_top = -170
	_pause_modal.offset_right = 210
	_pause_modal.offset_bottom = 170
	_pause_modal.visible = false
	root_ui.add_child(_pause_modal)

	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 12)
	_pause_modal.add_child(vb)
	vb.add_child(UiTheme.make_title("ПАУЗА МАТЧА", 24, UiTheme.ACCENT_GOLD))

	var resume_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_BLUE)
	resume_btn.text = "Продолжить игру"
	resume_btn.pressed.connect(_toggle_pause)
	vb.add_child(resume_btn)

	var fps_chk := CheckButton.new()
	fps_chk.text = "Показывать FPS · 3D"
	fps_chk.button_pressed = SettingsStore.show_fps
	fps_chk.toggled.connect(func(on: bool) -> void:
		SettingsStore.show_fps = on
		SettingsStore.save_settings()
		_fps_label.visible = on
	)
	vb.add_child(fps_chk)

	var sim_end_btn := Button.new()
	sim_end_btn.text = "Симулировать остаток матча"
	sim_end_btn.visible = not _is_shootout_mode and not NetSession.is_online
	sim_end_btn.pressed.connect(_instant_finish_match)
	vb.add_child(sim_end_btn)

	var quit_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_RED)
	quit_btn.text = "Выйти из матча"
	quit_btn.pressed.connect(func() -> void:
		if NetSession.is_online:
			NetSession.close_session()
		match_exited.emit()
	)
	vb.add_child(quit_btn)


func _build_summary_modal(root_ui: Control) -> void:
	_summary_modal = PanelContainer.new()
	_summary_modal.set_anchors_preset(Control.PRESET_CENTER)
	_summary_modal.offset_left = -270
	_summary_modal.offset_top = -195
	_summary_modal.offset_right = 270
	_summary_modal.offset_bottom = 195
	_summary_modal.visible = false
	root_ui.add_child(_summary_modal)

	_summary_body = VBoxContainer.new()
	_summary_body.add_theme_constant_override("separation", 10)
	_summary_modal.add_child(_summary_body)


func _toggle_pause() -> void:
	if _finished:
		return
	_paused = not _paused
	_pause_modal.visible = _paused


func _show_banner(txt: String, duration: float = 2.2) -> void:
	_banner_label.text = txt
	_banner_panel.visible = true
	_banner_timer = duration


func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo:
		var ke := event as InputEventKey
		if ke.keycode == KEY_ESCAPE:
			_toggle_pause()
			return
		if _paused or _finished:
			return
		match ke.keycode:
			KEY_SPACE, KEY_J:
				_queued_pass = true
			KEY_K:
				_queued_wrist = true
			KEY_L:
				_queued_slap = true
			KEY_E, KEY_Q:
				_queued_deke = true
			KEY_C:
				var idx: int = (CAMERA_MODES.find(SettingsStore.camera_mode) + 1) % CAMERA_MODES.size()
				SettingsStore.camera_mode = CAMERA_MODES[idx]

	elif event is InputEventMouseButton and event.pressed and not _paused and not _finished:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_WHEEL_UP:
			SettingsStore.camera_zoom = clampf(SettingsStore.camera_zoom - 0.06, 0.70, 1.45)
		elif mb.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			SettingsStore.camera_zoom = clampf(SettingsStore.camera_zoom + 0.06, 0.70, 1.45)

	elif event is InputEventJoypadButton and event.pressed and not _paused and not _finished:
		var jb := event as InputEventJoypadButton
		match jb.button_index:
			JOY_BUTTON_A:
				_queued_pass = true
			JOY_BUTTON_X:
				_queued_wrist = true
			JOY_BUTTON_B:
				_queued_slap = true
			JOY_BUTTON_Y:
				_queued_deke = true
			JOY_BUTTON_START:
				_toggle_pause()

	elif event is InputEventScreenTouch:
		var st := event as InputEventScreenTouch
		var vp_size: Vector2 = get_viewport().get_visible_rect().size
		if st.pressed and st.position.x < vp_size.x * 0.42 and st.position.y > vp_size.y * 0.45:
			_joy_dragging = true
			_joy_touch_idx = st.index
			_joy_center = st.position
		elif not st.pressed and st.index == _joy_touch_idx:
			_joy_dragging = false
			_joy_touch_idx = -1
			_touch_move = Vector2.ZERO
			_touch_sprint = false
			if _joy_knob:
				_joy_knob.position = Vector2(48, 48)

	elif event is InputEventScreenDrag:
		var sd := event as InputEventScreenDrag
		if _joy_dragging and sd.index == _joy_touch_idx:
			var delta_v: Vector2 = (sd.position - _joy_center) / 56.0
			_touch_sprint = delta_v.length() > 0.92
			_touch_move = delta_v.limit_length(1.0)
			if _joy_knob:
				_joy_knob.position = Vector2(48, 48) + _touch_move * 38.0


func _gather_human_move() -> Vector2:
	if _touch_move.length_squared() > 0.01:
		return _touch_move
	var mv := Vector2.ZERO
	if Input.is_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT):
		mv.x += 1.0
	if Input.is_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT):
		mv.x -= 1.0
	if Input.is_key_pressed(KEY_S) or Input.is_key_pressed(KEY_DOWN):
		mv.y += 1.0
	if Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP):
		mv.y -= 1.0
	if mv.length_squared() < 0.01:
		var jx: float = Input.get_joy_axis(0, JOY_AXIS_LEFT_X)
		var jy: float = Input.get_joy_axis(0, JOY_AXIS_LEFT_Y)
		if Vector2(jx, jy).length() > 0.16:
			mv = Vector2(jx, jy)
	# Transform screen-space input according to camera orientation
	if SettingsStore.camera_mode == "nhl":
		mv = Vector2(-mv.y, mv.x) if int(match_config.get("humanSide", 0)) == 1 else Vector2(mv.y, mv.x)
	return mv.limit_length(1.0)


func _process(delta: float) -> void:
	# 1. FPS · 3D Counter & Adaptive Resolution Governor
	_fps_accum += delta
	_fps_frames += 1
	if _fps_accum >= 0.5:
		if SettingsStore.show_fps and _fps_label:
			var fps_v: int = roundi(float(_fps_frames) / _fps_accum)
			var ms_v: float = (_fps_accum / float(maxi(1, _fps_frames))) * 1000.0
			_fps_label.text = "%d FPS · 3D (%.1f мс)%s" % [
				fps_v, ms_v, " · C++" if NativeBridge.is_native_available() else ""
			]
		_fps_accum = 0.0
		_fps_frames = 0

	if SettingsStore.adaptive_resolution:
		var next_sc: float = _governor.observe(delta, Time.get_ticks_msec())
		if next_sc > 0.0:
			get_viewport().scaling_3d_scale = next_sc

	if _banner_timer > 0.0:
		_banner_timer -= delta
		if _banner_timer <= 0.0:
			_banner_panel.visible = false

	if _paused or _finished:
		return

	# 2. Instant 3D Goal Replay Playback
	if _in_replay:
		if not _replay_paused and not _replay_frames.is_empty():
			_replay_cursor += delta * 60.0 * _replay_speed
			if _replay_cursor >= float(_replay_frames.size() - 1):
				_end_replay()
				return
			_replay_slider.set_value_no_signal(_replay_cursor / float(maxi(1, _replay_frames.size() - 1)))
		var r_idx: int = clampi(roundi(_replay_cursor), 0, _replay_frames.size() - 1)
		_render_snapshot(_replay_frames[r_idx], delta, true)
		return

	# 3. Live Simulation Step (Local or LAN Host/Client)
	var human_side: int = int(match_config.get("humanSide", 0))
	var mv: Vector2 = _gather_human_move()
	var sprinting: bool = _touch_sprint or Input.is_key_pressed(KEY_SHIFT) or Input.get_joy_axis(0, JOY_AXIS_TRIGGER_RIGHT) > 0.4

	if NetSession.is_online and not NetSession.is_host:
		NetSession.send_client_input({
			"mx": mv.x, "my": mv.y, "sp": sprinting,
			"pa": _queued_pass, "wr": _queued_wrist, "sl": _queued_slap, "dk": _queued_deke
		})
		_queued_pass = false; _queued_wrist = false; _queued_slap = false; _queued_deke = false
		if not _latest_net_snap.is_empty():
			_render_snapshot(_latest_net_snap, delta, false)
		return

	if human_side >= 0:
		var cur_snap: PackedFloat32Array = _rink_sim.get_snapshot()
		var c_idx: int = int(cur_snap[15]) if cur_snap.size() > 15 else (human_side * 6)
		_rink_sim.set_human_control(
			human_side, c_idx, mv.x, mv.y, sprinting,
			_queued_pass, _queued_wrist, _queued_slap, _queued_deke
		)
	_queued_pass = false; _queued_wrist = false; _queued_slap = false; _queued_deke = false

	# Power-play penalty countdowns & auto AI line shifts
	for s in range(2):
		if _penalty_timers[s] > 0.0:
			_penalty_timers[s] = maxf(0.0, _penalty_timers[s] - delta)
			if _penalty_timers[s] == 0.0:
				_rink_sim.set_strength(5 if _penalty_timers[0] == 0.0 else 4, 5 if _penalty_timers[1] == 0.0 else 4)

	_line_shift_timer += delta
	if _line_shift_timer >= 28.0 and not _is_shootout_mode:
		_line_shift_timer = 0.0
		for s in range(2):
			if s != human_side:
				_active_line_idx[s] = (_active_line_idx[s] + 1) % 4
				_apply_lineup_to_sim(s, _active_line_idx[s], _active_line_idx[s] % 3)

	_rink_sim.step(delta)
	var snap: PackedFloat32Array = _rink_sim.get_snapshot()
	var evs: Array = _rink_sim.pop_events()

	if NetSession.is_online and NetSession.is_host:
		NetSession.broadcast_host_snapshot(snap, evs)

	# Push into 6-second replay ring buffer
	_replay_ring.append(snap)
	if _replay_ring.size() > MAX_REPLAY_FRAMES:
		_replay_ring.pop_front()

	_handle_sim_events(evs, snap)
	_render_snapshot(snap, delta, false)
	_step_match_clock(delta, snap)


func _on_remote_input(pkt: Dictionary) -> void:
	var client_side: int = 1
	var snap: PackedFloat32Array = _rink_sim.get_snapshot()
	var c_idx: int = int(snap[15]) if (snap.size() > 15 and int(snap[15]) >= 6) else 6
	_rink_sim.set_human_control(
		client_side, c_idx,
		float(pkt.get("mx", 0.0)), float(pkt.get("my", 0.0)),
		bool(pkt.get("sp", false)), bool(pkt.get("pa", false)),
		bool(pkt.get("wr", false)), bool(pkt.get("sl", false)), bool(pkt.get("dk", false))
	)


func _on_remote_snapshot(snap: PackedFloat32Array, evs: Array) -> void:
	_latest_net_snap = snap
	_handle_sim_events(evs, snap)


func _ensure_p_line(pid: String) -> Dictionary:
	if not _player_lines.has(pid):
		_player_lines[pid] = {
			"goals": 0, "assists": 0, "plusMinus": 0, "pim": 0,
			"shots": 0, "saves": 0, "shotsAgainst": 0, "minutes": 18
		}
	return _player_lines[pid]


func _handle_sim_events(evs: Array, snap: PackedFloat32Array) -> void:
	var players: Dictionary = match_config.get("players", {})
	for ev_var: Variant in evs:
		var ev: Dictionary = ev_var
		var kind: int = int(ev.get("kind", 0))
		var side: int = int(ev.get("side", 0))
		var actor: int = int(ev.get("actor_idx", -1))
		var pid: String = _slot_player_ids[actor] if (actor >= 0 and actor < _slot_player_ids.size()) else ""
		var pname: String = str(players.get(pid, {}).get("name", "Игрок"))

		match kind:
			1: # Pass
				SoundManager.play_clip("pass", 0.65)
			3: # Save
				SoundManager.play_clip("save", 0.8)
				if not pid.is_empty():
					_ensure_p_line(pid)["saves"] = int(_ensure_p_line(pid)["saves"]) + 1
					_ensure_p_line(pid)["shotsAgainst"] = int(_ensure_p_line(pid)["shotsAgainst"]) + 1
				if _is_shootout_mode:
					_show_banner("СЕЙВ ВРАТАРЯ!", 1.5)
					_so_attempt_timer = 99.0
			4: # GOAL!
				SoundManager.play_clip("goal_horn", 0.95)
				SoundManager.play_clip("crowd_joy", 0.90)
				if _is_shootout_mode:
					_so_goals[side] += 1
					_show_banner("ГОЛ! БУЛЛИТ РЕАЛИЗОВАН (%s)" % pname, 2.0)
					_so_attempt_timer = 99.0
				else:
					if _period <= 3:
						_period_scores[_period - 1][side] += 1
					if not pid.is_empty():
						_ensure_p_line(pid)["goals"] = int(_ensure_p_line(pid)["goals"]) + 1
						_ensure_p_line(pid)["shots"] = int(_ensure_p_line(pid)["shots"]) + 1
					var a1_idx: int = int(ev.get("assist1_idx", -1))
					var a1_id: String = _slot_player_ids[a1_idx] if (a1_idx >= 0 and a1_idx < 12) else ""
					var assists_arr: Array[String] = []
					if not a1_id.is_empty() and a1_id != pid:
						assists_arr.append(a1_id)
						_ensure_p_line(a1_id)["assists"] = int(_ensure_p_line(a1_id)["assists"]) + 1
					_scoring_plays.append({
						"period": _period,
						"time": "%02d:%02d" % [int((_period_elapsed / _period_real_duration) * 20.0), randi() % 60],
						"side": side,
						"scorer": pid,
						"assists": assists_arr,
						"strength": "PP" if _penalty_timers[1 - side] > 0.0 else "EV",
						"score": [int(snap[11]), int(snap[12])],
					})
					_show_banner("ШАЙБА В ВОРОТАХ! %s (%d:%d)" % [pname.to_upper(), int(snap[11]), int(snap[12])], 2.6)
					if SettingsStore.show_replays and not NetSession.is_online and _replay_ring.size() > 30:
						_start_goal_replay()
					if _period >= 4:
						# Sudden-death OT winner!
						_finish_match_with_scores(int(snap[11]), int(snap[12]), true, false)
			6: # Post
				SoundManager.play_clip("post", 0.95)
				SoundManager.play_clip("ooh", 0.75)
				_show_banner("ШТАНГА!", 1.4)
			7: # Hit
				SoundManager.play_clip("hit", 0.85)
				_hits_count[side] += 1
			8: # Penalty
				SoundManager.play_clip("whistle", 0.9)
				SoundManager.play_clip("crowd_boo", 0.7)
				_pim_count[side] += 2
				_penalty_timers[side] = 28.0
				_rink_sim.set_strength(4 if side == 0 else 5, 4 if side == 1 else 5)
				_show_banner("УДАЛЕНИЕ 2 МИН · %s (%s)" % [pname, str(ev.get("detail", "Подножка"))], 2.4)
			9: # Goalie Freeze
				SoundManager.play_clip("whistle", 0.8)
				_show_banner("ШАЙБА ЗАФИКСИРОВАНА · ВБРАСЫВАНИЕ", 1.5)


func _start_goal_replay() -> void:
	_in_replay = true
	_replay_frames = _replay_ring.duplicate()
	_replay_cursor = 0.0
	_replay_paused = false
	_replay_bar.visible = true


func _end_replay() -> void:
	_in_replay = false
	_replay_bar.visible = false


func _step_match_clock(delta: float, snap: PackedFloat32Array) -> void:
	if _is_shootout_mode:
		_score_label.text = "%d : %d" % [_so_goals[0], _so_goals[1]]
		_period_clock_label.text = "БУЛЛИТЫ · РАУНД %d" % (int(_so_round / 2) + 1)
		_shots_label.text = "Попытка %s" % ("Хозяев" if _so_turn_side == 0 else "Гостей")
		_so_attempt_timer += delta
		if _so_attempt_timer >= 9.5:
			_so_attempt_timer = 0.0
			_so_round += 1
			if _so_round >= 6 and (_so_round % 2 == 0) and _so_goals[0] != _so_goals[1]:
				_finish_match_with_scores(_so_goals[0], _so_goals[1], false, true)
				return
			_so_turn_side = _so_round % 2
			_rink_sim.start_shootout_attempt(_so_turn_side, _so_turn_side * 6 + (int(_so_round / 2) % 5))
		return

	var stop_phase: int = int(snap[2])
	if stop_phase == 0:
		_period_elapsed += delta

	var hs: int = int(snap[11])
	var as_v: int = int(snap[12])
	_score_label.text = "%d : %d" % [hs, as_v]
	_shots_label.text = "Броски %d–%d" % [int(snap[13]), int(snap[14])]

	var rem_ratio: float = clampf(1.0 - _period_elapsed / _period_real_duration, 0.0, 1.0)
	var disp_total_sec: int = roundi(rem_ratio * (300.0 if (_period >= 4 and not bool(match_config.get("isPlayoff", false))) else 1200.0))
	var per_tag: String = ("ОТ" if _period == 4 else ("ОТ%d" % (_period - 3))) if _period >= 4 else ("П%d" % _period)
	var pp_tag: String = ""
	if _penalty_timers[0] > 0.0 and _penalty_timers[1] == 0.0:
		pp_tag = " · 4x5"
	elif _penalty_timers[1] > 0.0 and _penalty_timers[0] == 0.0:
		pp_tag = " · 5x4"
	_period_clock_label.text = "%s · %02d:%02d%s" % [per_tag, int(disp_total_sec / 60), disp_total_sec % 60, pp_tag]

	if _period_elapsed >= _period_real_duration:
		_period_elapsed = 0.0
		SoundManager.play_clip("period_end", 0.90)
		if _period < 3:
			_period += 1
			_rink_sim.set_ends_flipped(_period % 2 == 0)
			_rink_sim.trigger_faceoff(30.0, 15.0, 0)
			_show_banner("%d-Й ПЕРИОД · СМЕНА ВОРОТ" % _period, 2.5)
		elif hs != as_v:
			_finish_match_with_scores(hs, as_v, _period >= 4, false)
		elif _period == 3:
			_period = 4
			var is_po: bool = bool(match_config.get("isPlayoff", false))
			if not is_po:
				_rink_sim.set_strength(3, 3)
				_period_real_duration *= 0.45
			_rink_sim.trigger_faceoff(30.0, 15.0, 0)
			_show_banner("ОВЕРТАЙМ %s · ДО ПЕРВОЙ ШАЙБЫ!" % ("5x5" if is_po else "3x3"), 2.8)
		else:
			if bool(match_config.get("isPlayoff", false)):
				_period += 1
				_rink_sim.trigger_faceoff(30.0, 15.0, 0)
			else:
				# Switch to Shootout tiebreaker!
				_is_shootout_mode = true
				_so_round = 0
				_so_goals = [0, 0]
				_so_turn_side = 0
				_so_attempt_timer = 0.0
				_rink_sim.start_shootout_attempt(0, 0)
				_show_banner("ПОСЛЕМАТЧЕВЫЕ БУЛЛИТЫ!", 2.6)


func _render_snapshot(snap: PackedFloat32Array, dt: float, is_replay_view: bool) -> void:
	if snap.size() < 136:
		return
	var stop_phase: int = int(snap[2])
	var px: float = snap[5]
	var py: float = snap[6]
	var pz: float = snap[7]
	var carrier_idx: int = int(snap[10])
	var ctrl_idx: int = int(snap[15])
	var human_side: int = int(match_config.get("humanSide", -1))

	var puck_w: Vector3 = ArenaBuilder.to_world(px, py, 0.018 + pz)
	_puck_mesh.position = puck_w
	_puck_shadow.position = Vector3(puck_w.x, 0.004, puck_w.z)

	# Smooth camera tracking
	_update_camera(puck_w, ctrl_idx, snap, dt, is_replay_view)

	var cam_pos: Vector3 = _camera.global_position
	var players: Dictionary = match_config.get("players", {})

	for i in range(12):
		var o: int = 16 + i * 10
		var active: bool = snap[o + 5] > 0.5
		var fig: PlayerFigure = _figures[i]
		fig.visible = active
		if not active:
			continue
		var wx_z: Vector3 = ArenaBuilder.to_world(snap[o + 0], snap[o + 1], 0.0)
		var vel2 := Vector2(snap[o + 2], snap[o + 3])
		var hdg: float = snap[o + 4]
		var role: int = int(snap[o + 6])
		var act_k: int = int(snap[o + 7])
		var act_t: float = snap[o + 8]
		var stam: float = snap[o + 9]
		var is_ctrl: bool = (not is_replay_view) and (human_side >= 0) and (i == ctrl_idx)

		fig.update_from_frame(
			wx_z, vel2, hdg, stop_phase, role, act_k, act_t,
			carrier_idx == i, is_ctrl, cam_pos, _ik_solver, _tracks, dt
		)

		if is_ctrl:
			var pid: String = _slot_player_ids[i]
			var pname: String = str(players.get(pid, {}).get("name", "Игрок #%d" % (i + 1)))
			_controlled_label.text = "На льду: %s" % pname
			_stamina_bar.value = stam * 100.0

	_tracks.flush_mesh()


func _update_camera(puck_w: Vector3, _ctrl_idx: int, _snap: PackedFloat32Array, dt: float, is_replay_view: bool) -> void:
	var z: float = SettingsStore.camera_zoom
	var target_pos: Vector3
	var look_pt: Vector3 = Vector3(clampf(puck_w.x * 0.72, -21.0, 21.0), 0.75, clampf(puck_w.z * 0.45, -7.0, 7.0))

	if is_replay_view:
		# Dramatic low broadcast replay angle closer to the goal action
		target_pos = puck_w + Vector3(-signf(puck_w.x) * 8.5, 4.4, 9.5) * z
		look_pt = puck_w + Vector3(0.0, 0.65, 0.0)
	else:
		match SettingsStore.camera_mode:
			"nhl":
				var behind_sign: float = -1.0 if int(match_config.get("humanSide", 0)) == 0 else 1.0
				target_pos = Vector3(clampf(puck_w.x + behind_sign * 14.5 * z, -36.0, 36.0), 9.2 * z, puck_w.z * 0.55)
				look_pt = Vector3(puck_w.x - behind_sign * 6.0, 0.8, puck_w.z * 0.6)
			"high":
				target_pos = Vector3(look_pt.x * 0.85, 20.5 * z, 25.0 * z)
			"overhead":
				target_pos = Vector3(look_pt.x * 0.65, 31.0 * z, 3.5)
			"ice":
				target_pos = Vector3(clampf(puck_w.x * 0.8, -22.0, 22.0), 3.6 * z, 15.2 * z)
			_: # "broadcast"
				target_pos = Vector3(look_pt.x * 0.82, 13.8 * z, 21.5 * z)

	_camera.position = _camera.position.lerp(target_pos, clampf(dt * 6.5, 0.0, 1.0))
	_camera.look_at(look_pt, Vector3.UP)


func _instant_finish_match() -> void:
	_paused = false
	_pause_modal.visible = false
	var sim_res: Dictionary = MatchEngine.simulate_game(
		match_config.get("homeTeam", {}),
		match_config.get("awayTeam", {}),
		match_config.get("players", {}),
		bool(match_config.get("isPlayoff", false))
	)
	_show_final_summary(sim_res)


func _finish_match_with_scores(hs: int, as_v: int, went_ot: bool, went_so: bool) -> void:
	var snap: PackedFloat32Array = _rink_sim.get_snapshot()
	var final_hs: int = hs
	var final_as: int = as_v
	if went_so:
		var reg_h: int = int(snap[11])
		var reg_a: int = int(snap[12])
		final_hs = reg_h + (1 if hs > as_v else 0)
		final_as = reg_a + (1 if as_v > hs else 0)

	var home_team: Dictionary = match_config.get("homeTeam", {})
	var away_team: Dictionary = match_config.get("awayTeam", {})
	var h_gls: Array = home_team.get("lineup", {}).get("goalies", [""])
	var a_gls: Array = away_team.get("lineup", {}).get("goalies", [""])

	var res := {
		"homeScore": final_hs,
		"awayScore": final_as,
		"ot": went_ot,
		"so": went_so,
		"periodScores": _period_scores,
		"shots": [maxi(final_hs, int(snap[13])), maxi(final_as, int(snap[14]))],
		"hits": _hits_count,
		"pim": _pim_count,
		"ppGoals": [0, 0],
		"ppChances": [0, 0],
		"scoringPlays": _scoring_plays,
		"shotMap": _shot_map,
		"lines": _player_lines,
		"starters": [str(h_gls[0]) if not h_gls.is_empty() else "", str(a_gls[0]) if not a_gls.is_empty() else ""],
	}
	_show_final_summary(res)


func _show_final_summary(res: Dictionary) -> void:
	_finished = true
	for c: Node in _summary_body.get_children():
		c.queue_free()

	var ht: Dictionary = match_config.get("homeTeam", {})
	var at: Dictionary = match_config.get("awayTeam", {})
	var suffix: String = " (Б)" if bool(res.get("so", false)) else (" (ОТ)" if bool(res.get("ot", false)) else "")

	_summary_body.add_child(UiTheme.make_title("ФИНАЛЬНАЯ СИРЕНА", 24, UiTheme.ACCENT_GOLD))
	_summary_body.add_child(UiTheme.make_title(
		"%s  %d : %d  %s%s" % [str(ht.get("name", "Хозяева")), int(res["homeScore"]), int(res["awayScore"]), str(at.get("name", "Гости")), suffix],
		26, Color.WHITE
	))
	_summary_body.add_child(UiTheme.make_label(
		"Броски в створ: %d — %d   |   Силовые приёмы: %d — %d   |   Штраф: %d — %d мин" % [
			int(res["shots"][0]), int(res["shots"][1]),
			int(res["hits"][0]), int(res["hits"][1]),
			int(res["pim"][0]), int(res["pim"][1]),
		],
		14, UiTheme.TEXT_MUTED
	))

	var plays: Array = res.get("scoringPlays", [])
	var players: Dictionary = match_config.get("players", {})
	if not plays.is_empty():
		var sc := ScrollContainer.new()
		sc.custom_minimum_size = Vector2(0, 130)
		var list_vb := VBoxContainer.new()
		sc.add_child(list_vb)
		for sp_v: Variant in plays:
			var sp: Dictionary = sp_v
			var sc_name: String = str(players.get(str(sp.get("scorer", "")), {}).get("name", "Гол"))
			var side_tag: String = str(ht.get("short", "ДОМ")) if int(sp.get("side", 0)) == 0 else str(at.get("short", "ГОС"))
			list_vb.add_child(UiTheme.make_label(
				"• [%s · П%d %s] %s (%d:%d)" % [side_tag, int(sp.get("period", 1)), str(sp.get("time", "")), sc_name, int(sp["score"][0]), int(sp["score"][1])],
				13
			))
		_summary_body.add_child(sc)

	var cont_btn := UiTheme.style_primary_button(Button.new(), UiTheme.ACCENT_GREEN)
	cont_btn.text = "Завершить и продолжить"
	cont_btn.pressed.connect(func() -> void: match_finished.emit(res))
	_summary_body.add_child(cont_btn)

	_summary_modal.visible = true
