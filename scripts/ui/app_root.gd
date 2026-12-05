extends Node

## AppRoot: switches cleanly between 2D Menus (MainMenuView / CareerView) and 3D Match (LiveMatch3D).

var _ui_layer: CanvasLayer
var _current_ui: Control = null
var _current_match: LiveMatch3D = null


func _ready() -> void:
	_ui_layer = CanvasLayer.new()
	_ui_layer.layer = 1
	add_child(_ui_layer)
	_show_main_menu()


func _clear_ui() -> void:
	if _current_ui != null:
		_current_ui.queue_free()
		_current_ui = null


func _clear_match() -> void:
	if _current_match != null:
		_current_match.queue_free()
		_current_match = null


func _show_main_menu() -> void:
	_clear_match()
	_clear_ui()
	_ui_layer.visible = true
	var menu := MainMenuView.new()
	menu.open_career_requested.connect(_show_career_hub)
	menu.start_quick_match_requested.connect(_launch_3d_match)
	_ui_layer.add_child(menu)
	_current_ui = menu


func _show_career_hub() -> void:
	_clear_match()
	_clear_ui()
	_ui_layer.visible = true
	var hub := CareerView.new()
	hub.play_career_match_requested.connect(_launch_3d_match)
	hub.exit_to_menu_requested.connect(_show_main_menu)
	_ui_layer.add_child(hub)
	_current_ui = hub


func _launch_3d_match(cfg: Dictionary) -> void:
	_clear_ui()
	_clear_match()
	_ui_layer.visible = false

	var m := LiveMatch3D.new()
	m.configure(cfg)
	m.match_finished.connect(func(res: Dictionary) -> void:
		var mode: String = str(cfg.get("mode", "quick"))
		if mode == "career" and cfg.has("gameRef"):
			GameState.apply_live_match_result(cfg["gameRef"], res)
			_show_career_hub()
		else:
			if NetSession.is_online:
				NetSession.close_session()
			_show_main_menu()
	)
	m.match_exited.connect(func() -> void:
		if str(cfg.get("mode", "quick")) == "career" and GameState.has_career():
			_show_career_hub()
		else:
			_show_main_menu()
	)
	add_child(m)
	_current_match = m
