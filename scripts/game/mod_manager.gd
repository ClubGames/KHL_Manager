extends Node

## ModManager autoload singleton: discovers bundled res://mods/*, external <exe_dir>/mods/*,
## and user://mods/*, and unpacks .zip mod archives natively using Godot 4's ZIPReader.

signal mods_updated

const DEFAULT_MOD_ID := "HL_2627"

var available_mods: Array[Dictionary] = []
var selected_mod_id: String = DEFAULT_MOD_ID


func _ready() -> void:
	_ensure_external_mods_folder()
	refresh_mods()


func external_mods_dir() -> String:
	if OS.get_name() == "Windows" and not OS.has_feature("editor"):
		var exe_dir: String = OS.get_executable_path().get_base_dir()
		if not exe_dir.is_empty():
			return exe_dir.path_join("mods")
	return "user://mods"


func _ensure_external_mods_folder() -> void:
	var dir_path: String = external_mods_dir()
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir_path) if dir_path.begins_with("user://") else dir_path)
	var readme_path: String = dir_path.path_join("README.txt")
	if not FileAccess.file_exists(readme_path):
		var f := FileAccess.open(readme_path, FileAccess.WRITE)
		if f:
			f.store_string(
				"Папка пользовательских модов «Хоккейного Симулятора Менеджера».\n"
				+ "Каждый мод — отдельная подпапка с файлом roster.json (и необязательными mod.json, uniforms.json, logos/).\n"
				+ "Архив .zip также можно установить прямо из игры: Новая карьера → «Установить мод (.zip)».\n"
			)


func refresh_mods() -> Array[Dictionary]:
	var by_id: Dictionary = {}

	# 1. Bundled mods (res://mods/index.json + res://mods/HL_2627)
	var bundled_ids: Array[String] = [DEFAULT_MOD_ID]
	var idx_data: Variant = RosterLoader.read_json_any("res://mods/index.json")
	if typeof(idx_data) == TYPE_DICTIONARY and typeof((idx_data as Dictionary).get("mods", null)) == TYPE_ARRAY:
		for item: Variant in (idx_data as Dictionary)["mods"]:
			var mid: String = str(item).strip_edges()
			if not mid.is_empty() and not bundled_ids.has(mid):
				bundled_ids.append(mid)

	for mid: String in bundled_ids:
		var base: String = "res://mods/" + mid
		if FileAccess.file_exists(base + "/roster.json"):
			by_id[mid] = _build_mod_entry(mid, base, false)

	# 2. User / External mods override or extend bundled mods
	for root_dir: String in ["user://mods", external_mods_dir()]:
		var da := DirAccess.open(root_dir)
		if not da:
			continue
		da.list_dir_begin()
		while true:
			var dname: String = da.get_next()
			if dname.is_empty():
				break
			if da.current_is_dir() and not dname.begins_with("."):
				var cand_base: String = root_dir.path_join(dname)
				if FileAccess.file_exists(cand_base.path_join("roster.json")):
					by_id[dname] = _build_mod_entry(dname, cand_base, true)
		da.list_dir_end()

	available_mods.clear()
	for k: Variant in by_id.keys():
		available_mods.append(by_id[k])
	available_mods.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		if str(a["id"]) == DEFAULT_MOD_ID:
			return true
		if str(b["id"]) == DEFAULT_MOD_ID:
			return false
		return str(a["name"]) < str(b["name"])
	)

	if get_mod_by_id(selected_mod_id).is_empty() and not available_mods.is_empty():
		selected_mod_id = str(available_mods[0]["id"])

	mods_updated.emit()
	return available_mods


func get_mod_by_id(mod_id: String) -> Dictionary:
	for m: Dictionary in available_mods:
		if str(m["id"]) == mod_id:
			return m
	return available_mods[0] if not available_mods.is_empty() else {}


func _build_mod_entry(mod_id: String, base_path: String, is_user: bool) -> Dictionary:
	var meta: Variant = RosterLoader.read_json_any(base_path.path_join("mod.json"))
	var md: Dictionary = meta if typeof(meta) == TYPE_DICTIONARY else {}
	return {
		"id": mod_id,
		"name": str(md.get("name", mod_id.replace("_", " "))),
		"description": str(md.get("description", "Пользовательская лига")),
		"author": str(md.get("author", "Сообщество" if is_user else "ClubGames")),
		"version": str(md.get("version", "1.0")),
		"base": base_path,
		"roster": str(md.get("roster", "roster.json")),
		"cover": str(md.get("cover", "")),
		"userMod": is_user,
	}


## Unpacks a .zip mod archive into external_mods_dir()/<mod_id>/ and refreshes the list.
func install_mod_zip(zip_path: String) -> Dictionary:
	var zr := ZIPReader.new()
	var err: int = zr.open(zip_path)
	if err != OK:
		return {"ok": false, "error": "Не удалось открыть архив .zip (код %d)" % err}

	var files: PackedStringArray = zr.get_files()
	var roster_entry: String = ""
	for f: String in files:
		if f.ends_with("roster.json") and not f.contains("__MACOSX"):
			roster_entry = f
			break
	if roster_entry.is_empty():
		zr.close()
		return {"ok": false, "error": "В архиве не найден файл roster.json"}

	var prefix: String = roster_entry.get_base_dir()
	var mod_id: String = prefix.get_file() if not prefix.is_empty() else zip_path.get_file().get_basename()
	mod_id = mod_id.strip_edges().replace(" ", "_")
	if mod_id.is_empty():
		mod_id = "Custom_Mod"

	var target_root: String = external_mods_dir().path_join(mod_id)
	var abs_target: String = ProjectSettings.globalize_path(target_root) if target_root.begins_with("user://") else target_root
	DirAccess.make_dir_recursive_absolute(abs_target)

	var written: int = 0
	for entry: String in files:
		if entry.ends_with("/") or entry.contains("__MACOSX") or entry.contains(".."):
			continue
		var rel: String = entry
		if not prefix.is_empty() and entry.begins_with(prefix + "/"):
			rel = entry.substr(prefix.length() + 1)
		elif not prefix.is_empty():
			continue
		var dest_file: String = target_root.path_join(rel)
		var dest_dir: String = dest_file.get_base_dir()
		DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dest_dir) if dest_dir.begins_with("user://") else dest_dir)
		var buf: PackedByteArray = zr.read_file(entry)
		var wf := FileAccess.open(dest_file, FileAccess.WRITE)
		if wf:
			wf.store_buffer(buf)
			written += 1

	zr.close()
	refresh_mods()
	selected_mod_id = mod_id
	return {"ok": true, "id": mod_id, "files": written}
