extends Node

## SettingsStore autoload singleton: graphics presets, audio, controls, camera, and FPS counter.

signal settings_changed

const SETTINGS_PATH := "user://settings.json"

var quality: String = "auto" # "auto", "standard", "high", "ultra"
var adaptive_resolution: bool = true
var show_fps: bool = false
var camera_mode: String = "broadcast" # "broadcast", "nhl", "high", "overhead", "ice"
var camera_zoom: float = 1.0
var period_minutes: int = 5 # 3, 5, 10, 20
var show_replays: bool = true
var show_intro: bool = true
var master_volume: float = 0.85
var sfx_volume: float = 0.90
var crowd_volume: float = 0.75
var muted: bool = false
var touch_scale: float = 1.0
var touch_opacity: float = 0.82
var fullscreen: bool = false


func _ready() -> void:
	load_settings()
	apply_runtime_settings()


func is_mobile_device() -> bool:
	var os_name: String = OS.get_name()
	return os_name == "Android" or os_name == "iOS" or DisplayServer.is_touchscreen_available()


func resolved_quality() -> String:
	if quality != "auto":
		return quality
	return "standard" if is_mobile_device() else "high"


func reset_defaults() -> void:
	quality = "auto"
	adaptive_resolution = true
	show_fps = false
	camera_mode = "broadcast"
	camera_zoom = 1.0
	period_minutes = 5
	show_replays = true
	show_intro = true
	master_volume = 0.85
	sfx_volume = 0.90
	crowd_volume = 0.75
	muted = false
	touch_scale = 1.0
	touch_opacity = 0.82
	save_settings()
	apply_runtime_settings()


func load_settings() -> void:
	if not FileAccess.file_exists(SETTINGS_PATH):
		return
	var text: String = FileAccess.get_file_as_string(SETTINGS_PATH)
	var data: Variant = JSON.parse_string(text)
	if typeof(data) != TYPE_DICTIONARY:
		return
	var d: Dictionary = data
	quality = str(d.get("quality", quality))
	adaptive_resolution = bool(d.get("adaptive_resolution", adaptive_resolution))
	show_fps = bool(d.get("show_fps", show_fps))
	camera_mode = str(d.get("camera_mode", camera_mode))
	camera_zoom = clampf(float(d.get("camera_zoom", camera_zoom)), 0.70, 1.45)
	period_minutes = clampi(int(d.get("period_minutes", period_minutes)), 2, 20)
	show_replays = bool(d.get("show_replays", show_replays))
	show_intro = bool(d.get("show_intro", show_intro))
	master_volume = clampf(float(d.get("master_volume", master_volume)), 0.0, 1.0)
	sfx_volume = clampf(float(d.get("sfx_volume", sfx_volume)), 0.0, 1.0)
	crowd_volume = clampf(float(d.get("crowd_volume", crowd_volume)), 0.0, 1.0)
	muted = bool(d.get("muted", muted))
	touch_scale = clampf(float(d.get("touch_scale", touch_scale)), 0.75, 1.35)
	touch_opacity = clampf(float(d.get("touch_opacity", touch_opacity)), 0.35, 1.0)
	fullscreen = bool(d.get("fullscreen", fullscreen))


func save_settings() -> void:
	var payload := {
		"quality": quality,
		"adaptive_resolution": adaptive_resolution,
		"show_fps": show_fps,
		"camera_mode": camera_mode,
		"camera_zoom": camera_zoom,
		"period_minutes": period_minutes,
		"show_replays": show_replays,
		"show_intro": show_intro,
		"master_volume": master_volume,
		"sfx_volume": sfx_volume,
		"crowd_volume": crowd_volume,
		"muted": muted,
		"touch_scale": touch_scale,
		"touch_opacity": touch_opacity,
		"fullscreen": fullscreen,
	}
	var f := FileAccess.open(SETTINGS_PATH, FileAccess.WRITE)
	if f:
		f.store_string(JSON.stringify(payload, "\t") + "\n")
	settings_changed.emit()


func apply_runtime_settings() -> void:
	var bus_idx: int = AudioServer.get_bus_index("Master")
	if bus_idx >= 0:
		AudioServer.set_bus_mute(bus_idx, muted or master_volume <= 0.001)
		AudioServer.set_bus_volume_db(bus_idx, linear_to_db(maxf(0.001, master_volume)))

	var vp := get_viewport()
	if vp:
		var q: String = resolved_quality()
		if q == "ultra":
			vp.msaa_3d = Viewport.MSAA_4X
			vp.scaling_3d_scale = 1.15
			RenderingServer.directional_soft_shadow_filter_set_quality(RenderingServer.SHADOW_QUALITY_SOFT_HIGH)
		elif q == "high":
			vp.msaa_3d = Viewport.MSAA_2X
			vp.scaling_3d_scale = 1.0
			RenderingServer.directional_soft_shadow_filter_set_quality(RenderingServer.SHADOW_QUALITY_SOFT_MEDIUM)
		else:
			vp.msaa_3d = Viewport.MSAA_DISABLED
			vp.scaling_3d_scale = 0.88 if is_mobile_device() else 1.0
			RenderingServer.directional_soft_shadow_filter_set_quality(RenderingServer.SHADOW_QUALITY_SOFT_LOW)

	if not is_mobile_device() and DisplayServer.get_name() != "headless":
		var target_mode := DisplayServer.WINDOW_MODE_FULLSCREEN if fullscreen else DisplayServer.WINDOW_MODE_WINDOWED
		if DisplayServer.window_get_mode() != target_mode:
			DisplayServer.window_set_mode(target_mode)
	settings_changed.emit()


func toggle_fullscreen() -> void:
	fullscreen = not fullscreen
	save_settings()
	apply_runtime_settings()


func _unhandled_key_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo:
		var ke := event as InputEventKey
		if ke.keycode == KEY_F11 or (ke.keycode == KEY_ENTER and ke.alt_pressed):
			toggle_fullscreen()
			get_viewport().set_input_as_handled()
