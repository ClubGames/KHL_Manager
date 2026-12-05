extends Node

## GameState autoload singleton: central GM career state, transfers, saves, playoffs, and app router.

signal career_updated
signal screen_requested(screen_name: String, payload: Dictionary)
signal toast_requested(message: String, kind: String)

const SAVES_DIR := "user://saves"
const SAVE_INDEX_PATH := "user://saves/index.json"

var active: Dictionary = {} # Empty when in Main Menu
var current_save_id: String = ""
var pending_match_context: Dictionary = {}


func _ready() -> void:
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(SAVES_DIR))
	_check_cli_smoke_test()


func _check_cli_smoke_test() -> void:
	for arg: String in OS.get_cmdline_args() + OS.get_cmdline_user_args():
		if arg.begins_with("--smoke-test="):
			var out_path: String = arg.substr("--smoke-test=".length()).trim_prefix("\"").trim_suffix("\"")
			_run_smoke_test(out_path)
			return


func _run_smoke_test(out_path: String) -> void:
	var mods: Array[Dictionary] = ModManager.refresh_mods()
	var ok_flag: bool = not mods.is_empty()
	var team_cnt: int = 0
	var sim_ok: bool = false
	if ok_flag:
		var loaded: Dictionary = RosterLoader.load_mod_roster(mods[0])
		var order: Array = loaded.get("teamOrder", [])
		team_cnt = order.size()
		ok_flag = team_cnt >= 2
		if ok_flag and start_new_career(mods[0], str(order[0])):
			advance_one_day(true)
			sim_ok = has_career()
			ok_flag = sim_ok
	var report := {
		"ok": ok_flag,
		"engine": "Godot 4 + C++ HockeyCore",
		"nativeCore": NativeBridge.is_native_available(),
		"modsCount": mods.size(),
		"teamsLoaded": team_cnt,
		"careerSimOk": sim_ok,
	}
	var f := FileAccess.open(out_path, FileAccess.WRITE)
	if f:
		f.store_string(JSON.stringify(report) + "\n")
		f.close()
	get_tree().quit(0 if ok_flag else 1)


func has_career() -> bool:
	return not active.is_empty() and active.has("userTeamId")


func user_team() -> Dictionary:
	if not has_career():
		return {}
	return active["teams"].get(str(active["userTeamId"]), {})


func start_new_career(mod_entry: Dictionary, user_team_id: String, gm_name: String = "Главный Менеджер") -> bool:
	var loaded: Dictionary = RosterLoader.load_mod_roster(mod_entry)
	if loaded.is_empty() or not (loaded["teams"] as Dictionary).has(user_team_id):
		return false

	var teams_dict: Dictionary = loaded["teams"]
	var team_list: Array = []
	for tid: String in loaded["teamOrder"]:
		team_list.append(teams_dict[tid])

	var lg: Dictionary = loaded["league"]
	var sched: Dictionary = ScheduleBuilder.build_schedule(team_list, int(lg["gamesPerTeam"]), str(lg["season"]), 1)

	current_save_id = "career_%d" % Time.get_unix_time_from_system()
	active = {
		"version": 3,
		"saveId": current_save_id,
		"gmName": gm_name,
		"userTeamId": user_team_id,
		"phase": "season", # "season", "playoffs", "offseason"
		"day": int((ScheduleBuilder.season_layout(int(lg["gamesPerTeam"]), str(lg["season"])))["start"]),
		"mod": loaded["mod"],
		"league": lg,
		"teams": teams_dict,
		"teamOrder": loaded["teamOrder"],
		"players": loaded["players"],
		"freeAgents": loaded["freeAgents"],
		"freeCoaches": loaded["freeCoaches"],
		"scheduleDays": sched["days"],
		"breaks": sched["breaks"],
		"nextGameId": sched["nextId"],
		"playoffs": {"round": 0, "series": [], "champion": ""},
		"boardGoal": _compute_board_goal(teams_dict[user_team_id], loaded["players"]),
		"inbox": [
			{
				"id": 1,
				"day": 0,
				"title": "Добро пожаловать в %s!" % str(teams_dict[user_team_id]["name"]),
				"body": "Совет директоров поставил задачу на сезон %s: %s. Проверьте звенья, потолок зарплат и календарь перед стартовым вбрасыванием." % [str(lg["season"]), _compute_board_goal(teams_dict[user_team_id], loaded["players"])],
				"unread": true,
			}
		],
		"news": [
			"Стартует новый сезон %s (%s): %d клубов в борьбе за главный трофей!" % [str(lg["name"]), str(lg["season"]), team_list.size()]
		],
	}
	save_career()
	career_updated.emit()
	return true


func _compute_board_goal(team: Dictionary, players: Dictionary) -> String:
	var ids: Array = team.get("players", [])
	var top_sum: int = 0
	var ovrs: Array[int] = []
	for pid_v: Variant in ids:
		var p: Dictionary = players.get(str(pid_v), {})
		if not p.is_empty():
			ovrs.append(int(p.get("overall", 70)))
	ovrs.sort()
	ovrs.reverse()
	var cnt: int = mini(12, ovrs.size())
	for i in range(cnt):
		top_sum += ovrs[i]
	var avg_top: float = float(top_sum) / float(maxi(1, cnt))
	if avg_top >= 81.5:
		return "Финал конференции / Борьба за Кубок"
	if avg_top >= 77.5:
		return "Второй раунд плей-офф"
	return "Выход в плей-офф (Топ-8 конференции)"


func find_next_user_game() -> Dictionary:
	if not has_career():
		return {}
	var utid: String = str(active["userTeamId"])
	var phase: String = str(active.get("phase", "season"))
	if phase == "season":
		var sdays: Array = active.get("scheduleDays", [])
		for d in range(int(active["day"]), sdays.size()):
			for g_var: Variant in sdays[d]:
				var g: Dictionary = g_var
				if g.get("result", null) == null and (str(g["home"]) == utid or str(g["away"]) == utid):
					return g
	elif phase == "playoffs":
		for ser_var: Variant in active.get("playoffs", {}).get("series", []):
			var ser: Dictionary = ser_var
			if str(ser.get("winner", "")).is_empty() and (str(ser["higher"]) == utid or str(ser["lower"]) == utid):
				return _next_series_game_preview(ser)
	return {}


func _next_series_game_preview(ser: Dictionary) -> Dictionary:
	var gp: int = int(ser["wins"][0]) + int(ser["wins"][1])
	var higher_home_pattern: Array[bool] = [true, true, false, false, true, false, true]
	var h_home: bool = higher_home_pattern[mini(gp, 6)]
	return {
		"id": -100 - gp,
		"day": int(active["day"]),
		"home": ser["higher"] if h_home else ser["lower"],
		"away": ser["lower"] if h_home else ser["higher"],
		"kind": "playoffs",
		"seriesId": ser["id"],
		"result": null,
	}


func advance_one_day(auto_sim_user: bool = false) -> Dictionary:
	if not has_career():
		return {}
	var phase: String = str(active.get("phase", "season"))
	if phase == "offseason":
		return {}

	var utid: String = str(active["userTeamId"])
	var user_game_result: Dictionary = {}

	if phase == "season":
		var d: int = int(active["day"])
		var sdays: Array = active.get("scheduleDays", [])
		if d < sdays.size():
			for g_var: Variant in sdays[d]:
				var g: Dictionary = g_var
				if g.get("result", null) != null:
					continue
				var is_user_g: bool = (str(g["home"]) == utid or str(g["away"]) == utid)
				if is_user_g and not auto_sim_user:
					return {"blockedByUserGame": true, "game": g}
				var res: Dictionary = MatchEngine.simulate_game(
					active["teams"][str(g["home"])],
					active["teams"][str(g["away"])],
					active["players"],
					false
				)
				g["result"] = res
				MatchEngine.credit_game_to_career(
					active["teams"][str(g["home"])],
					active["teams"][str(g["away"])],
					active["players"],
					res,
					false
				)
				_post_game_effects(str(g["home"]), str(g["away"]), res)
				if is_user_g:
					user_game_result = res

		_heal_and_train_day()
		active["day"] = d + 1
		if int(active["day"]) >= sdays.size() and _all_regular_games_finished():
			_start_playoffs()
	elif phase == "playoffs":
		user_game_result = _step_playoff_day(auto_sim_user)
		if user_game_result.get("blockedByUserGame", false):
			return user_game_result
		_heal_and_train_day()
		active["day"] = int(active["day"]) + 1

	save_career()
	career_updated.emit()
	return user_game_result


func sim_to_next_user_game() -> void:
	for _guard in range(260):
		var ng: Dictionary = find_next_user_game()
		if not ng.is_empty() and int(ng.get("day", -1)) == int(active.get("day", 0)):
			break
		if str(active.get("phase", "")) == "offseason":
			break
		var r: Dictionary = advance_one_day(false)
		if r.get("blockedByUserGame", false):
			break


func apply_live_match_result(game_ref: Dictionary, result: Dictionary) -> void:
	if not has_career():
		return
	var home_id: String = str(game_ref["home"])
	var away_id: String = str(game_ref["away"])
	var is_po: bool = str(game_ref.get("kind", "season")) == "playoffs"

	MatchEngine.credit_game_to_career(active["teams"][home_id], active["teams"][away_id], active["players"], result, is_po)
	_post_game_effects(home_id, away_id, result)

	if not is_po:
		var d: int = int(game_ref["day"])
		for g_var: Variant in active["scheduleDays"][d]:
			var g: Dictionary = g_var
			if int(g["id"]) == int(game_ref["id"]):
				g["result"] = result
				break
		# Sim remaining AI games on the same matchday and advance day
		advance_one_day(true)
	else:
		var ser_id: String = str(game_ref.get("seriesId", ""))
		for ser_var: Variant in active["playoffs"]["series"]:
			var ser: Dictionary = ser_var
			if str(ser["id"]) == ser_id:
				_record_series_game(ser, home_id, result)
				break
		_step_playoff_day(true, ser_id)
		active["day"] = int(active["day"]) + 1
		save_career()
		career_updated.emit()


func _post_game_effects(home_id: String, away_id: String, res: Dictionary) -> void:
	var hs: int = int(res["homeScore"])
	var as_v: int = int(res["awayScore"])
	var ht: Dictionary = active["teams"][home_id]
	var at: Dictionary = active["teams"][away_id]
	# Gate revenue for home club
	var arena_lvl: int = int(ht.get("facilities", {}).get("arena", 1))
	ht["budget"] = int(ht["budget"]) + 8_500_000 + arena_lvl * 2_200_000
	var summary: String = "%s %d:%d %s%s" % [
		str(ht["short"]), hs, as_v, str(at["short"]),
		" (Б)" if bool(res.get("so", false)) else (" (ОТ)" if bool(res.get("ot", false)) else "")
	]
	if home_id == str(active["userTeamId"]) or away_id == str(active["userTeamId"]):
		(active["news"] as Array).push_front("Матч завершён: " + summary)
		if (active["news"] as Array).size() > 35:
			(active["news"] as Array).resize(35)


func _heal_and_train_day() -> void:
	var players: Dictionary = active["players"]
	for pid_v: Variant in players.keys():
		var p: Dictionary = players[pid_v]
		var inj: Variant = p.get("injury", null)
		if typeof(inj) == TYPE_DICTIONARY:
			var idict: Dictionary = inj
			idict["days"] = maxi(0, int(idict.get("days", 0)) - 1)
			if int(idict["days"]) <= 0:
				p["injury"] = null
				p["inLtir"] = false

	# Weekly youth & focus training every 7 days
	if int(active["day"]) % 7 == 0 and int(active["day"]) > 0:
		var ut: Dictionary = user_team()
		var focus: String = str(ut.get("trainingFocus", "balanced"))
		var tr_lvl: int = int(ut.get("facilities", {}).get("training", 1))
		for pid_v: Variant in ut.get("players", []):
			var p: Dictionary = players.get(str(pid_v), {})
			if p.is_empty() or int(p["age"]) > 25:
				continue
			if int(p["overall"]) < int(p["potential"]) and randf() < (0.14 + float(tr_lvl) * 0.03):
				var sk: Dictionary = p["skills"]
				var keys: Array = sk.keys()
				if not keys.is_empty():
					var target_k: String = str(keys[randi() % keys.size()])
					if focus == "attack" and sk.has("shooting"):
						target_k = "shooting"
					elif focus == "defense" and sk.has("defense"):
						target_k = "defense"
					sk[target_k] = mini(99, int(sk[target_k]) + 1)
					p["overall"] = Ratings.compute_overall(p)


func _all_regular_games_finished() -> bool:
	for day_arr: Array in active.get("scheduleDays", []):
		for g_var: Variant in day_arr:
			if (g_var as Dictionary).get("result", null) == null:
				return false
	return true


func get_conference_standings(conf_name: String) -> Array[Dictionary]:
	var rows: Array[Dictionary] = []
	if not has_career():
		return rows
	for tid: String in active["teamOrder"]:
		var t: Dictionary = active["teams"][tid]
		if conf_name.is_empty() or str(t.get("conference", "")) == conf_name:
			rows.append(t)
	rows.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		var ra: Dictionary = a["record"]
		var rb: Dictionary = b["record"]
		var pa: int = int(ra["pts"])
		var pb: int = int(rb["pts"])
		if pa != pb:
			return pa > pb
		var rw_a: int = int(ra["w"]) + int(ra["otw"])
		var rw_b: int = int(rb["w"]) + int(rb["otw"])
		if rw_a != rw_b:
			return rw_a > rw_b
		var gd_a: int = int(ra["gf"]) - int(ra["ga"])
		var gd_b: int = int(rb["gf"]) - int(rb["ga"])
		return gd_a > gd_b
	)
	return rows


func _start_playoffs() -> void:
	active["phase"] = "playoffs"
	var west: Array[Dictionary] = get_conference_standings("Запад")
	var east: Array[Dictionary] = get_conference_standings("Восток")
	var ser: Array = ScheduleBuilder.build_playoff_series(west, east, 1)
	active["playoffs"] = {"round": 1, "series": ser, "champion": ""}
	(active["inbox"] as Array).push_front({
		"id": Time.get_ticks_msec(),
		"day": int(active["day"]),
		"title": "Старт розыгрыша Кубка Гагарина!",
		"body": "Регулярный чемпионат завершён. Определены пары первого раунда плей-офф (серии до 4 побед).",
		"unread": true,
	})


func _record_series_game(ser: Dictionary, home_id: String, res: Dictionary) -> void:
	var home_won: bool = int(res["homeScore"]) > int(res["awayScore"])
	var winner_id: String = home_id if home_won else (str(ser["lower"]) if home_id == str(ser["higher"]) else str(ser["higher"]))
	if winner_id == str(ser["higher"]):
		ser["wins"][0] = int(ser["wins"][0]) + 1
	else:
		ser["wins"][1] = int(ser["wins"][1]) + 1
	(ser["games"] as Array).append({"home": home_id, "score": [res["homeScore"], res["awayScore"]], "ot": res.get("ot", false)})
	if int(ser["wins"][0]) >= 4:
		ser["winner"] = ser["higher"]
	elif int(ser["wins"][1]) >= 4:
		ser["winner"] = ser["lower"]


func _step_playoff_day(auto_sim_user: bool, skip_series_id: String = "") -> Dictionary:
	var utid: String = str(active["userTeamId"])
	var po: Dictionary = active["playoffs"]
	var series_arr: Array = po["series"]
	var user_res: Dictionary = {}

	for ser_var: Variant in series_arr:
		var ser: Dictionary = ser_var
		if not str(ser.get("winner", "")).is_empty() or str(ser["id"]) == skip_series_id:
			continue
		var is_user_s: bool = (str(ser["higher"]) == utid or str(ser["lower"]) == utid)
		var g_prev: Dictionary = _next_series_game_preview(ser)
		if is_user_s and not auto_sim_user:
			return {"blockedByUserGame": true, "game": g_prev}
		var res: Dictionary = MatchEngine.simulate_game(
			active["teams"][str(g_prev["home"])],
			active["teams"][str(g_prev["away"])],
			active["players"],
			true
		)
		MatchEngine.credit_game_to_career(
			active["teams"][str(g_prev["home"])],
			active["teams"][str(g_prev["away"])],
			active["players"],
			res,
			true
		)
		_record_series_game(ser, str(g_prev["home"]), res)
		_post_game_effects(str(g_prev["home"]), str(g_prev["away"]), res)
		if is_user_s:
			user_res = res

	# Check if all series in the round finished
	var all_done: bool = true
	var winners: Array[String] = []
	for ser_var: Variant in series_arr:
		var w: String = str((ser_var as Dictionary).get("winner", ""))
		if w.is_empty():
			all_done = false
			break
		winners.append(w)

	if all_done and not winners.is_empty():
		if winners.size() == 1:
			po["champion"] = winners[0]
			active["phase"] = "offseason"
			var champ_name: String = str(active["teams"][winners[0]]["name"])
			(active["inbox"] as Array).push_front({
				"id": Time.get_ticks_msec(),
				"day": int(active["day"]),
				"title": "%s — обладатель Кубка!" % champ_name,
				"body": "Сезон завершён! Началось межсезонье: продление контрактов, рынок свободных агентов и подготовка к новому чемпионату.",
				"unread": true,
			})
		else:
			var next_r: int = int(po["round"]) + 1
			po["round"] = next_r
			po["series"] = ScheduleBuilder.build_playoff_series([], [], next_r, winners)
	return user_res


func start_next_season() -> void:
	if not has_career():
		return
	var cur_s: String = str(active["league"]["season"])
	var y0: int = ScheduleBuilder.season_start_year(cur_s) + 1
	var next_s: String = "%d/%02d" % [y0, (y0 + 1) % 100]
	active["league"]["season"] = next_s

	# Age players, archive stats, expire 1-yr contracts to Free Agents
	var players: Dictionary = active["players"]
	var fa_list: Array = active["freeAgents"]
	for tid: String in active["teamOrder"]:
		var t: Dictionary = active["teams"][tid]
		t["record"] = RosterLoader.empty_record()
		t["deadCap"] = 0
		var kept: Array[String] = []
		for pid_v: Variant in t["players"]:
			var pid: String = str(pid_v)
			var p: Dictionary = players[pid]
			p["age"] = int(p["age"]) + 1
			(p["history"] as Array).append({
				"season": cur_s,
				"teamId": tid,
				"overall": p["overall"],
				"gp": p["stats"]["gp"],
				"goals": p["stats"]["goals"],
				"assists": p["stats"]["assists"],
			})
			p["stats"] = RosterLoader.empty_stats()
			var c: Dictionary = p["contract"]
			c["years"] = int(c["years"]) - 1
			if int(c["years"]) <= 0 and tid != str(active["userTeamId"]):
				c["years"] = 2
			if int(c["years"]) <= 0:
				p["teamId"] = ""
				if not fa_list.has(pid):
					fa_list.append(pid)
			else:
				kept.append(pid)
		t["players"] = kept
		t["lineup"] = RosterLoader.auto_lineup(kept, players)

	var team_list: Array = []
	for tid: String in active["teamOrder"]:
		team_list.append(active["teams"][tid])
	var sched: Dictionary = ScheduleBuilder.build_schedule(team_list, int(active["league"]["gamesPerTeam"]), next_s, 1)
	active["scheduleDays"] = sched["days"]
	active["breaks"] = sched["breaks"]
	active["phase"] = "season"
	active["day"] = int((ScheduleBuilder.season_layout(int(active["league"]["gamesPerTeam"]), next_s))["start"])
	active["playoffs"] = {"round": 0, "series": [], "champion": ""}
	save_career()
	career_updated.emit()


## Transfers, Contracts, VHL, Coaching & Facilities
func sign_free_agent(player_id: String, offered_salary: int, offered_years: int, two_way: bool = false) -> Dictionary:
	if not has_career():
		return {"ok": false, "msg": "Нет активной карьеры"}
	var ut: Dictionary = user_team()
	var p: Dictionary = active["players"].get(player_id, {})
	if p.is_empty():
		return {"ok": false, "msg": "Игрок не найден"}

	var cap_info: Dictionary = KhlRules.get_cap_summary(ut, active["players"], int(active["league"]["salaryCap"]), str(active["phase"]))
	if int(cap_info["space"]) < offered_salary and not two_way:
		return {"ok": false, "msg": "Недостаточно места под потолком зарплат (%s свободно)" % Ratings.format_money(int(cap_info["space"]))}

	var fl_limit: int = int(active["league"]["foreignLimit"])
	if KhlRules.is_legionnaire(p) and KhlRules.count_legionnaires(ut["players"], active["players"]) >= fl_limit:
		return {"ok": false, "msg": "Превышен лимит на легионеров (%d)" % fl_limit}

	var ask: int = roundi(float(Ratings.fair_salary(int(p["overall"]))) * 0.92)
	if offered_salary < ask:
		return {"ok": false, "msg": "Агент отклонил предложение: игрок ждёт минимум %s в год" % Ratings.format_money(ask)}

	(active["freeAgents"] as Array).erase(player_id)
	p["teamId"] = str(ut["id"])
	p["inVhl"] = false
	p["contract"] = {"salary": offered_salary, "years": clampi(offered_years, 1, 5), "twoWay": two_way, "nmc": false}
	(ut["players"] as Array).append(player_id)
	ut["lineup"] = RosterLoader.auto_lineup(ut["players"], active["players"])
	save_career()
	career_updated.emit()
	return {"ok": true, "msg": "%s подписал контракт с клубом!" % str(p["name"])}


func extend_or_renegotiate(player_id: String, salary: int, years: int) -> Dictionary:
	var p: Dictionary = active["players"].get(player_id, {})
	if p.is_empty():
		return {"ok": false, "msg": "Игрок не найден"}
	var min_ask: int = roundi(float(Ratings.fair_salary(int(p["overall"]))) * 0.90)
	if salary < min_ask:
		return {"ok": false, "msg": "%s просит не менее %s за сезон" % [str(p["name"]), Ratings.format_money(min_ask)]}
	p["contract"]["salary"] = salary
	p["contract"]["years"] = clampi(years, 1, 5)
	save_career()
	career_updated.emit()
	return {"ok": true, "msg": "Контракт игрока %s продлён на %d г." % [str(p["name"]), years]}


func buyout_contract(player_id: String) -> Dictionary:
	var ut: Dictionary = user_team()
	var p: Dictionary = active["players"].get(player_id, {})
	if p.is_empty() or str(p.get("teamId", "")) != str(ut["id"]):
		return {"ok": false, "msg": "Игрок не в вашем клубе"}
	var cost: int = KhlRules.buyout_cost(p)
	if int(ut["budget"]) < cost:
		return {"ok": false, "msg": "Не хватает бюджета клуба на выкуп (%s)" % Ratings.format_money(cost)}
	var dead: int = KhlRules.buyout_dead_cap(int(p["contract"]["salary"]))
	ut["budget"] = int(ut["budget"]) - cost
	ut["deadCap"] = int(ut.get("deadCap", 0)) + dead
	(ut["players"] as Array).erase(player_id)
	p["teamId"] = ""
	(active["freeAgents"] as Array).append(player_id)
	ut["lineup"] = RosterLoader.auto_lineup(ut["players"], active["players"])
	save_career()
	career_updated.emit()
	return {"ok": true, "msg": "Контракт %s выкуплен (штраф под потолком: %s)" % [str(p["name"]), Ratings.format_money(dead)]}


func toggle_player_vhl(player_id: String) -> Dictionary:
	var ut: Dictionary = user_team()
	var p: Dictionary = active["players"].get(player_id, {})
	if p.is_empty():
		return {"ok": false, "msg": "Игрок не найден"}
	var to_vhl: bool = not bool(p.get("inVhl", false))
	if to_vhl and bool(p.get("contract", {}).get("nmc", false)):
		return {"ok": false, "msg": "У игрока действует запрет на обмен и спуск в ВХЛ (ЗНО)"}
	p["inVhl"] = to_vhl
	ut["lineup"] = RosterLoader.auto_lineup(ut["players"], active["players"])
	save_career()
	career_updated.emit()
	return {"ok": true, "msg": "%s переведён в %s" % [str(p["name"]), str(active["league"]["farm"]) if to_vhl else str(active["league"]["name"])]}


func player_trade_value(p: Dictionary) -> float:
	var ovr: float = float(p.get("overall", 70))
	var pot: float = float(p.get("potential", ovr))
	var age: float = float(p.get("age", 27))
	var youth_bonus: float = maxf(0.0, (26.0 - age) * 1.4) + maxf(0.0, pot - ovr) * 0.8
	return pow(maxf(1.0, ovr - 58.0), 1.65) + youth_bonus


func evaluate_and_execute_trade(partner_team_id: String, give_ids: Array, get_ids: Array, cash_to_partner: int, execute: bool) -> Dictionary:
	var ut: Dictionary = user_team()
	var pt: Dictionary = active["teams"].get(partner_team_id, {})
	if pt.is_empty():
		return {"ok": false, "msg": "Выберите клуб-партнёр"}
	if give_ids.is_empty() and get_ids.is_empty():
		return {"ok": false, "msg": "Добавьте игроков в сделку"}

	var give_val: float = float(cash_to_partner) / 3_500_000.0
	var get_val: float = 0.0
	var give_sal: int = 0
	var get_sal: int = 0

	for gid_v: Variant in give_ids:
		var p: Dictionary = active["players"].get(str(gid_v), {})
		if bool(p.get("contract", {}).get("nmc", false)):
			return {"ok": false, "msg": "%s имеет пункт ЗНО (запрет на обмен)" % str(p["name"])}
		give_val += player_trade_value(p)
		give_sal += int(p["contract"]["salary"])

	for rid_v: Variant in get_ids:
		var p: Dictionary = active["players"].get(str(rid_v), {})
		if bool(p.get("contract", {}).get("nmc", false)):
			return {"ok": false, "msg": "%s имеет ЗНО и отказывается от перехода" % str(p["name"])}
		get_val += player_trade_value(p)
		get_sal += int(p["contract"]["salary"])

	var cap_u: Dictionary = KhlRules.get_cap_summary(ut, active["players"], int(active["league"]["salaryCap"]), str(active["phase"]))
	if int(cap_u["totalPayroll"]) - give_sal + get_sal > int(active["league"]["salaryCap"]):
		return {"ok": false, "msg": "Сделка нарушает потолок зарплат вашего клуба"}

	var cap_p: Dictionary = KhlRules.get_cap_summary(pt, active["players"], int(active["league"]["salaryCap"]), str(active["phase"]))
	if int(cap_p["totalPayroll"]) - get_sal + give_sal > int(active["league"]["salaryCap"]):
		return {"ok": false, "msg": "Клуб %s не вписывается в потолок зарплат при этом обмене" % str(pt["name"])}

	var accepted: bool = give_val >= get_val * 0.96
	if not accepted:
		return {
			"ok": false,
			"msg": "ГМ «%s» отклонил обмен (ценность вашего пакета %.0f против %.0f)" % [str(pt["name"]), give_val, get_val]
		}
	if not execute:
		return {"ok": true, "msg": "ГМ «%s» готов принять это предложение! (%.0f ⇄ %.0f)" % [str(pt["name"]), give_val, get_val]}

	for gid_v: Variant in give_ids:
		var pid: String = str(gid_v)
		(ut["players"] as Array).erase(pid)
		(pt["players"] as Array).append(pid)
		active["players"][pid]["teamId"] = partner_team_id

	for rid_v: Variant in get_ids:
		var pid: String = str(rid_v)
		(pt["players"] as Array).erase(pid)
		(ut["players"] as Array).append(pid)
		active["players"][pid]["teamId"] = str(ut["id"])

	ut["budget"] = int(ut["budget"]) - cash_to_partner
	pt["budget"] = int(pt["budget"]) + cash_to_partner
	ut["lineup"] = RosterLoader.auto_lineup(ut["players"], active["players"])
	pt["lineup"] = RosterLoader.auto_lineup(pt["players"], active["players"])
	(active["news"] as Array).push_front("Обмен между «%s» и «%s» официально зарегистрирован лигой." % [str(ut["name"]), str(pt["name"])])
	save_career()
	career_updated.emit()
	return {"ok": true, "msg": "Обмен успешно проведён!"}


func hire_free_coach(coach_id: String) -> Dictionary:
	var ut: Dictionary = user_team()
	var fc_arr: Array = active.get("freeCoaches", [])
	for i in range(fc_arr.size()):
		var c: Dictionary = fc_arr[i]
		if str(c["id"]) == coach_id:
			var role: String = str(c["role"])
			var sal: int = int(c["salary"])
			if int(ut["budget"]) < sal:
				return {"ok": false, "msg": "Недостаточно бюджета клуба"}
			ut["budget"] = int(ut["budget"]) - roundi(float(sal) * 0.25)
			var club_coaches: Array = ut["coaches"]
			for j in range(club_coaches.size() - 1, -1, -1):
				if str(club_coaches[j]["role"]) == role:
					fc_arr.append(club_coaches[j])
					club_coaches.remove_at(j)
			club_coaches.append(c)
			fc_arr.remove_at(i)
			save_career()
			career_updated.emit()
			return {"ok": true, "msg": "%s назначен в тренерский штаб!" % str(c["name"])}
	return {"ok": false, "msg": "Специалист не найден"}


func upgrade_club_facility(fac_key: String) -> Dictionary:
	var ut: Dictionary = user_team()
	var facs: Dictionary = ut.get("facilities", {})
	var cur_lvl: int = int(facs.get(fac_key, 1))
	if cur_lvl >= 5:
		return {"ok": false, "msg": "Объект уже максимального 5-го уровня"}
	var cost: int = cur_lvl * 65_000_000
	if int(ut["budget"]) < cost:
		return {"ok": false, "msg": "Нужно %s в бюджете клуба" % Ratings.format_money(cost)}
	ut["budget"] = int(ut["budget"]) - cost
	facs[fac_key] = cur_lvl + 1
	save_career()
	career_updated.emit()
	return {"ok": true, "msg": "Инфраструктура улучшена до ур. %d!" % (cur_lvl + 1)}


## Multi-slot Career Saves (user://saves/)
func save_career() -> bool:
	if not has_career():
		return false
	if current_save_id.is_empty():
		current_save_id = str(active.get("saveId", "career_default"))
	active["saveId"] = current_save_id
	active["savedAt"] = int(Time.get_unix_time_from_system())

	var save_path: String = "%s/%s.json" % [SAVES_DIR, current_save_id]
	var f := FileAccess.open(save_path, FileAccess.WRITE)
	if not f:
		return false
	f.store_string(JSON.stringify(active))
	f.close()

	_update_save_index()
	return true


func _update_save_index() -> void:
	var list: Array = list_saves()
	var ut: Dictionary = user_team()
	var entry := {
		"id": current_save_id,
		"teamName": str(ut.get("name", "")),
		"teamShort": str(ut.get("short", "")),
		"season": str(active["league"]["season"]),
		"day": int(active["day"]),
		"phase": str(active["phase"]),
		"savedAt": int(active["savedAt"]),
	}
	var replaced: bool = false
	for i in range(list.size()):
		if str(list[i].get("id", "")) == current_save_id:
			list[i] = entry
			replaced = true
			break
	if not replaced:
		list.push_front(entry)
	var idx_f := FileAccess.open(SAVE_INDEX_PATH, FileAccess.WRITE)
	if idx_f:
		idx_f.store_string(JSON.stringify(list, "\t") + "\n")


func list_saves() -> Array:
	var data: Variant = RosterLoader.read_json_any(SAVE_INDEX_PATH)
	if typeof(data) == TYPE_ARRAY:
		var valid: Array = []
		for item: Variant in data:
			if typeof(item) == TYPE_DICTIONARY and FileAccess.file_exists("%s/%s.json" % [SAVES_DIR, str((item as Dictionary).get("id", ""))]):
				valid.append(item)
		return valid
	return []


func load_career(save_id: String) -> bool:
	var path: String = "%s/%s.json" % [SAVES_DIR, save_id]
	var data: Variant = RosterLoader.read_json_any(path)
	if typeof(data) != TYPE_DICTIONARY or not (data as Dictionary).has("userTeamId"):
		return false
	active = data
	current_save_id = save_id
	career_updated.emit()
	return true


func delete_save(save_id: String) -> void:
	var path: String = "%s/%s.json" % [SAVES_DIR, save_id]
	if FileAccess.file_exists(path):
		DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
	var list: Array = list_saves()
	for i in range(list.size() - 1, -1, -1):
		if str(list[i].get("id", "")) == save_id:
			list.remove_at(i)
	var idx_f := FileAccess.open(SAVE_INDEX_PATH, FileAccess.WRITE)
	if idx_f:
		idx_f.store_string(JSON.stringify(list, "\t") + "\n")
	if current_save_id == save_id:
		active = {}
		current_save_id = ""
		career_updated.emit()
