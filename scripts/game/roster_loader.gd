class_name RosterLoader
extends RefCounted

## Loads and normalizes KHL_Manager mod folders (roster.json, uniforms.json, logos/*.svg).

static var _logo_cache: Dictionary = {}


static func empty_stats() -> Dictionary:
	return {
		"gp": 0, "goals": 0, "assists": 0, "plusMinus": 0, "pim": 0, "shots": 0,
		"wins": 0, "losses": 0, "otl": 0, "shutouts": 0, "saves": 0, "shotsAgainst": 0, "minutes": 0,
	}


static func empty_record() -> Dictionary:
	return {
		"gp": 0, "w": 0, "otw": 0, "sow": 0, "sol": 0, "otl": 0, "l": 0,
		"gf": 0, "ga": 0, "pts": 0, "capPenaltyPoints": 0,
	}


static func default_tactics() -> Dictionary:
	return {
		"forecheck": "balanced", # "aggressive", "balanced", "trap"
		"style": "balanced",     # "shoot", "balanced", "cycle"
		"pullGoalie": "normal",  # "early", "normal", "never"
		"autoGoalie": true,
	}


static func empty_lineup() -> Dictionary:
	return {
		"forwards": [["", "", ""], ["", "", ""], ["", "", ""], ["", "", ""]],
		"defense": [["", ""], ["", ""], ["", ""]],
		"goalies": ["", ""],
		"extraSkater": "",
		"extraDefense": "",
		"pp1": ["", "", "", "", ""],
		"pp2": ["", "", "", "", ""],
		"pk1": ["", "", "", ""],
		"pk2": ["", "", "", ""],
	}


static func read_json_any(path: String) -> Variant:
	if not FileAccess.file_exists(path):
		return null
	var text: String = FileAccess.get_file_as_string(path)
	if text.is_empty():
		return null
	return JSON.parse_string(text)


static func load_club_logo(mod_base: String, rel_logo: String) -> Texture2D:
	if rel_logo.strip_edges().is_empty():
		return null
	var full_path: String = rel_logo if (rel_logo.begins_with("res://") or rel_logo.begins_with("user://") or rel_logo.contains(":/") or rel_logo.begins_with("/")) else (mod_base.trim_suffix("/") + "/" + rel_logo.trim_prefix("./"))
	if _logo_cache.has(full_path):
		return _logo_cache[full_path]

	if full_path.begins_with("res://") and ResourceLoader.exists(full_path):
		var res: Resource = load(full_path)
		if res is Texture2D:
			_logo_cache[full_path] = res
			return res

	if FileAccess.file_exists(full_path):
		var bytes: PackedByteArray = FileAccess.get_file_as_bytes(full_path)
		var img := Image.new()
		var err: int = ERR_FILE_UNRECOGNIZED
		var lower: String = full_path.to_lower()
		if lower.ends_with(".svg"):
			err = img.load_svg_from_buffer(bytes, 2.0)
		elif lower.ends_with(".png"):
			err = img.load_png_from_buffer(bytes)
		elif lower.ends_with(".jpg") or lower.ends_with(".jpeg"):
			err = img.load_jpg_from_buffer(bytes)
		elif lower.ends_with(".webp"):
			err = img.load_webp_from_buffer(bytes)
		if err == OK and not img.is_empty():
			var tex := ImageTexture.create_from_image(img)
			_logo_cache[full_path] = tex
			return tex
	return null


static func auto_lineup(player_ids: Array, players: Dictionary) -> Dictionary:
	var lu: Dictionary = empty_lineup()
	var fwds: Array[Dictionary] = []
	var defs: Array[Dictionary] = []
	var gls: Array[Dictionary] = []

	for pid_var: Variant in player_ids:
		var p: Dictionary = players.get(str(pid_var), {})
		if p.is_empty() or KhlRules.is_unavailable(p):
			continue
		if Ratings.is_goalie(p):
			gls.append(p)
		elif Ratings.is_defense(p):
			defs.append(p)
		else:
			fwds.append(p)

	var by_ovr := func(a: Dictionary, b: Dictionary) -> bool:
		return int(a.get("overall", 65)) > int(b.get("overall", 65))

	fwds.sort_custom(by_ovr)
	defs.sort_custom(by_ovr)
	gls.sort_custom(by_ovr)

	# Separate centers and wingers where possible, then fill remaining slots
	var centers: Array[Dictionary] = []
	var wings: Array[Dictionary] = []
	for f: Dictionary in fwds:
		if str(f.get("position", "")) == "C" and centers.size() < 4:
			centers.append(f)
		else:
			wings.append(f)

	var used: Dictionary = {}
	for line_i in range(4):
		var lw_id: String = ""
		var c_id: String = ""
		var rw_id: String = ""
		if line_i < centers.size():
			c_id = str(centers[line_i]["id"])
			used[c_id] = true
		for w: Dictionary in wings:
			var wid: String = str(w["id"])
			if used.has(wid):
				continue
			if lw_id.is_empty():
				lw_id = wid
				used[wid] = true
			elif rw_id.is_empty():
				rw_id = wid
				used[wid] = true
				break
		# Fallback if short on centers
		if c_id.is_empty():
			for f: Dictionary in fwds:
				var fid: String = str(f["id"])
				if not used.has(fid):
					c_id = fid
					used[fid] = true
					break
		lu["forwards"][line_i] = [lw_id, c_id, rw_id]

	for pair_i in range(3):
		var ld: String = str(defs[pair_i * 2]["id"]) if pair_i * 2 < defs.size() else ""
		var rd: String = str(defs[pair_i * 2 + 1]["id"]) if pair_i * 2 + 1 < defs.size() else ""
		if not ld.is_empty():
			used[ld] = true
		if not rd.is_empty():
			used[rd] = true
		lu["defense"][pair_i] = [ld, rd]

	if gls.size() >= 1:
		lu["goalies"][0] = str(gls[0]["id"])
		used[str(gls[0]["id"])] = true
	if gls.size() >= 2:
		lu["goalies"][1] = str(gls[1]["id"])
		used[str(gls[1]["id"])] = true

	# 13th Forward & 7th Defenseman
	for f: Dictionary in fwds:
		var fid: String = str(f["id"])
		if not used.has(fid):
			lu["extraSkater"] = fid
			used[fid] = true
			break
	for d: Dictionary in defs:
		var did: String = str(d["id"])
		if not used.has(did):
			lu["extraDefense"] = did
			used[did] = true
			break

	# Special Teams PP1 / PP2 (3F + 2D) and PK1 / PK2 (2F + 2D)
	lu["pp1"] = [
		lu["forwards"][0][0], lu["forwards"][0][1], lu["forwards"][0][2],
		lu["defense"][0][0], lu["defense"][0][1]
	]
	lu["pp2"] = [
		lu["forwards"][1][0], lu["forwards"][1][1], lu["forwards"][1][2],
		lu["defense"][1][0], lu["defense"][1][1]
	]
	lu["pk1"] = [
		lu["forwards"][2][1], lu["forwards"][2][0],
		lu["defense"][0][0], lu["defense"][0][1]
	]
	lu["pk2"] = [
		lu["forwards"][3][1], lu["forwards"][3][0],
		lu["defense"][1][0], lu["defense"][1][1]
	]
	return lu


static func normalize_player(raw: Dictionary, team_id: String, idx: int, prefix: String) -> Dictionary:
	var pname: String = str(raw.get("name", "")).strip_edges()
	if pname.is_empty():
		pname = "Игрок %d" % (idx + 1)
	var raw_pos: String = str(raw.get("position", raw.get("pos", "C"))).strip_edges().to_upper()
	var pos: String = str(Ratings.POS_MAP.get(raw_pos, "C"))
	var age: int = clampi(int(raw.get("age", 26)), 17, 45)
	var pid: String = str(raw.get("id", "%s-%02d" % [prefix, idx + 1]))

	var explicit_ovr: int = clampi(int(raw.get("overall", 0)), 0, 99)
	var base_ovr: int = explicit_ovr if explicit_ovr > 0 else 72
	var raw_skills: Variant = raw.get("skills", null)
	var skills: Dictionary = {}
	if typeof(raw_skills) == TYPE_DICTIONARY and not (raw_skills as Dictionary).is_empty():
		for k: Variant in (raw_skills as Dictionary).keys():
			skills[str(k)] = clampi(int((raw_skills as Dictionary)[k]), 35, 99)
	else:
		if pos == "G":
			skills = {
				"reflexes": base_ovr, "positioning": base_ovr,
				"reboundControl": base_ovr - 1, "puckHandling": maxi(45, base_ovr - 6),
				"endurance": base_ovr
			}
		else:
			skills = {
				"skating": base_ovr, "shooting": base_ovr + (3 if pos != "D" else -6),
				"passing": base_ovr + (2 if pos == "C" else 0), "puckControl": base_ovr,
				"checking": base_ovr + (5 if pos == "D" else -2),
				"defense": base_ovr + (6 if pos == "D" else -2),
			}

	var p_dict := {
		"id": pid,
		"name": pname,
		"position": pos,
		"age": age,
		"height": int(raw.get("height", 185)),
		"weight": int(raw.get("weight", 87)),
		"number": clampi(int(raw.get("number", (idx % 97) + 1)), 1, 99),
		"country": str(raw.get("country", "Россия")),
		"hand": "R" if str(raw.get("hand", "L")).to_upper() == "R" else "L",
		"skills": skills,
		"overall": explicit_ovr if explicit_ovr > 0 else 0,
		"potential": clampi(int(raw.get("potential", maxi(base_ovr, base_ovr + maxi(0, 24 - age)))), 50, 99),
		"morale": clampi(int(raw.get("morale", 78)), 25, 99),
		"teamId": team_id,
		"inVhl": bool(raw.get("inVhl", raw.get("farm", false))),
		"inLtir": false,
		"injury": null,
		"playingThroughInjury": false,
		"youthPlan": "balanced",
		"stats": empty_stats(),
		"history": raw.get("history", []).duplicate(true) if typeof(raw.get("history", null)) == TYPE_ARRAY else [],
	}
	if int(p_dict["overall"]) <= 0:
		p_dict["overall"] = Ratings.compute_overall(p_dict)

	var raw_c: Variant = raw.get("contract", null)
	var sal: int = Ratings.fair_salary(int(p_dict["overall"]))
	var yrs: int = 2 if age < 29 else 1
	var two_way: bool = age <= 22 or bool(p_dict["inVhl"])
	var nmc: bool = false
	if typeof(raw_c) == TYPE_DICTIONARY:
		var cd: Dictionary = raw_c
		sal = maxi(2_000_000, int(cd.get("salary", sal)))
		yrs = clampi(int(cd.get("years", yrs)), 1, 6)
		if cd.has("twoWay"):
			two_way = bool(cd["twoWay"])
		nmc = bool(cd.get("nmc", false))

	p_dict["contract"] = {
		"salary": sal,
		"years": yrs,
		"twoWay": two_way,
		"nmc": nmc,
	}
	return p_dict


static func normalize_coach(raw: Dictionary, fallback_id: String, role: String) -> Dictionary:
	return {
		"id": str(raw.get("id", fallback_id)),
		"name": str(raw.get("name", "Тренер клуба")),
		"role": role,
		"profile": str(raw.get("profile", "balanced")),
		"label": str(raw.get("label", "Системный")),
		"attack": clampi(int(raw.get("attack", 74)), 45, 99),
		"defense": clampi(int(raw.get("defense", 74)), 45, 99),
		"special": clampi(int(raw.get("special", 73)), 45, 99),
		"development": clampi(int(raw.get("development", 72)), 45, 99),
		"motivation": clampi(int(raw.get("motivation", 75)), 45, 99),
		"salary": maxi(5_000_000, int(raw.get("salary", 18_000_000 if role == "head" else 8_000_000))),
	}


static func load_mod_roster(mod_entry: Dictionary) -> Dictionary:
	var base: String = str(mod_entry.get("base", "res://mods/HL_2627"))
	var roster_rel: String = str(mod_entry.get("roster", "roster.json"))
	var roster_path: String = base.trim_suffix("/") + "/" + roster_rel.trim_prefix("./")
	var parsed: Variant = read_json_any(roster_path)
	if typeof(parsed) != TYPE_DICTIONARY:
		push_error("Не удалось прочитать файл ростера: " + roster_path)
		return {}

	var root: Dictionary = parsed
	var lg: Dictionary = root.get("league", {}) if typeof(root.get("league", null)) == TYPE_DICTIONARY else {}
	var league_name: String = str(lg.get("name", "ХЛ")).strip_edges()
	var farm_name: String = str(lg.get("farm", "ВХЛ")).strip_edges()
	var season_str: String = str(lg.get("season", "2026/27")).strip_edges()
	var games_per_team: int = clampi(int(lg.get("gamesPerTeam", 68)), 10, 84)
	var salary_cap: int = maxi(300_000_000, int(lg.get("salaryCap", 950_000_000)))
	var foreign_limit: int = clampi(int(lg.get("foreignLimit", 5)), 0, 20)

	# Optional uniforms.json
	var uniforms_map: Dictionary = {}
	var uni_data: Variant = read_json_any(base.trim_suffix("/") + "/uniforms.json")
	if typeof(uni_data) == TYPE_DICTIONARY:
		var ud: Dictionary = uni_data
		uniforms_map = ud.get("teams", ud) if typeof(ud.get("teams", null)) == TYPE_DICTIONARY else ud

	var teams_out: Dictionary = {}
	var team_order: Array[String] = []
	var players_out: Dictionary = {}
	var raw_teams: Array = root.get("teams", []) if typeof(root.get("teams", null)) == TYPE_ARRAY else []

	for ti in range(raw_teams.size()):
		if typeof(raw_teams[ti]) != TYPE_DICTIONARY:
			continue
		var rt: Dictionary = raw_teams[ti]
		var tid: String = str(rt.get("id", "club_%d" % (ti + 1)))
		var p_ids: Array[String] = []
		var r_players: Array = rt.get("players", []) if typeof(rt.get("players", null)) == TYPE_ARRAY else []
		for pi in range(r_players.size()):
			if typeof(r_players[pi]) != TYPE_DICTIONARY:
				continue
			var np: Dictionary = normalize_player(r_players[pi], tid, pi, tid)
			var pid: String = str(np["id"])
			players_out[pid] = np
			p_ids.append(pid)

		var coaches_list: Array = []
		var r_coaches: Array = rt.get("coaches", []) if typeof(rt.get("coaches", null)) == TYPE_ARRAY else []
		for ci in range(r_coaches.size()):
			if typeof(r_coaches[ci]) == TYPE_DICTIONARY:
				var rc: Dictionary = r_coaches[ci]
				coaches_list.append(normalize_coach(rc, "%s-coach-%d" % [tid, ci], str(rc.get("role", "head" if ci == 0 else "assistant"))))
		if coaches_list.is_empty():
			coaches_list.append(normalize_coach({}, tid + "-head", "head"))
			coaches_list.append(normalize_coach({}, tid + "-asst", "assistant"))

		var conf: String = str(rt.get("conference", "Запад" if ti < int(raw_teams.size() / 2) else "Восток"))
		var primary_col: String = str(rt.get("primaryColor", "#1F4E8C"))
		var secondary_col: String = str(rt.get("secondaryColor", "#E8F1FA"))

		var t_obj := {
			"id": tid,
			"name": str(rt.get("name", "Клуб %d" % (ti + 1))),
			"short": str(rt.get("short", tid.substr(0, 3).to_upper())),
			"city": str(rt.get("city", "")),
			"conference": conf,
			"division": str(rt.get("division", "")),
			"primaryColor": primary_col,
			"secondaryColor": secondary_col,
			"budget": maxi(500_000_000, int(rt.get("budget", 1_350_000_000))),
			"deadCap": 0,
			"logo": str(rt.get("logo", "")),
			"captainId": str(rt.get("captainId", p_ids[0] if not p_ids.is_empty() else "")),
			"assistantIds": rt.get("assistantIds", []),
			"players": p_ids,
			"coaches": coaches_list,
			"lineup": auto_lineup(p_ids, players_out),
			"tactics": default_tactics(),
			"record": empty_record(),
			"uniforms": uniforms_map.get(tid, {}),
			"facilities": {"medical": 1, "training": 1, "academy": 1, "arena": 1},
			"trainingFocus": "balanced",
			"morale": 78,
		}
		teams_out[tid] = t_obj
		team_order.append(tid)

	var free_agents: Array[String] = []
	var raw_fa: Array = root.get("freeAgents", []) if typeof(root.get("freeAgents", null)) == TYPE_ARRAY else []
	for fi in range(raw_fa.size()):
		if typeof(raw_fa[fi]) == TYPE_DICTIONARY:
			var fp: Dictionary = normalize_player(raw_fa[fi], "", fi, "fa")
			var fid: String = str(fp["id"])
			players_out[fid] = fp
			free_agents.append(fid)

	# Generate additional free agents if the mod didn't list many
	if free_agents.size() < 18:
		var sample_names: Array[String] = [
			"Артём Воронов", "Максим Громов", "Илья Березин", "Денис Ковалёв",
			"Никита Соловьёв", "Кирилл Захаров", "Павел Морозов", "Егор Лебедев",
			"Роман Белов", "Антон Климов", "Лукас Линдстрём", "Тайлер Брукс",
			"Якуб Новак", "Алексей Титов", "Сергей Орлов", "Даниил Крылов",
			"Владислав Панков", "Матвей Гусев", "Глеб Сафонов", "Тимур Жданов",
		]
		var sample_pos: Array[String] = ["C", "LW", "RW", "D", "D", "G"]
		for gi in range(sample_names.size()):
			var fid: String = "gen-fa-%02d" % (gi + 1)
			if players_out.has(fid):
				continue
			var pos_code: String = sample_pos[gi % sample_pos.size()]
			var ovr_v: int = 69 + (gi * 3) % 12
			var country_v: String = "Швеция" if gi == 10 else ("Канада" if gi == 11 else ("Чехия" if gi == 12 else "Россия"))
			var fp: Dictionary = normalize_player({
				"id": fid,
				"name": sample_names[gi],
				"position": pos_code,
				"age": 22 + (gi * 2) % 13,
				"overall": ovr_v,
				"country": country_v,
			}, "", gi, "fa")
			players_out[fid] = fp
			free_agents.append(fid)

	var free_coaches: Array = [
		normalize_coach({"id": "fc-1", "name": "Олег Знаменский", "profile": "motivator", "label": "Плей-офф", "attack": 81, "defense": 79, "motivation": 88, "salary": 32_000_000}, "fc-1", "head"),
		normalize_coach({"id": "fc-2", "name": "Игорь Ларионовский", "profile": "attack", "label": "Комбинационный", "attack": 86, "defense": 74, "development": 83, "salary": 28_000_000}, "fc-2", "head"),
		normalize_coach({"id": "fc-3", "name": "Дмитрий Кварталов", "profile": "defense", "label": "Силовой прессинг", "attack": 75, "defense": 85, "motivation": 82, "salary": 26_000_000}, "fc-3", "head"),
		normalize_coach({"id": "fc-4", "name": "Андрей Козырев", "profile": "development", "label": "Молодёжь", "attack": 79, "defense": 77, "development": 87, "salary": 14_000_000}, "fc-4", "assistant"),
		normalize_coach({"id": "fc-5", "name": "Константин Шафранов", "profile": "attack", "label": "Большинство", "attack": 83, "special": 89, "defense": 72, "salary": 13_000_000}, "fc-5", "assistant"),
	]

	return {
		"mod": mod_entry.duplicate(true),
		"league": {
			"name": league_name,
			"farm": farm_name,
			"season": season_str,
			"gamesPerTeam": games_per_team,
			"salaryCap": salary_cap,
			"foreignLimit": foreign_limit,
		},
		"teams": teams_out,
		"teamOrder": team_order,
		"players": players_out,
		"freeAgents": free_agents,
		"freeCoaches": free_coaches,
	}
