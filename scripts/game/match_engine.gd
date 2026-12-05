class_name MatchEngine
extends RefCounted

## Authoritative KHL match simulation engine & stat applicator ported from src/game/engine.ts & careerStats.ts.

const LINE_SHARE: Array[float] = [0.33, 0.27, 0.22, 0.18]
const PAIR_SHARE: Array[float] = [0.40, 0.34, 0.26]


static func simulate_game(home_team: Dictionary, away_team: Dictionary, players: Dictionary, is_playoff: bool = false, seed_val: int = 0) -> Dictionary:
	var rng := RandomNumberGenerator.new()
	if seed_val != 0:
		rng.seed = seed_val
	else:
		rng.randomize()

	var teams: Array[Dictionary] = [home_team, away_team]
	var scores: Array[int] = [0, 0]
	var shots: Array[int] = [0, 0]
	var hits: Array[int] = [0, 0]
	var pim: Array[int] = [0, 0]
	var pp_goals: Array[int] = [0, 0]
	var pp_chances: Array[int] = [0, 0]
	var period_scores: Array = [[0, 0], [0, 0], [0, 0]]
	var scoring_plays: Array[Dictionary] = []
	var shot_map: Array[Dictionary] = []
	var player_lines: Dictionary = {}

	var ensure_line := func(pid: String) -> Dictionary:
		if not player_lines.has(pid):
			player_lines[pid] = {
				"goals": 0, "assists": 0, "plusMinus": 0, "pim": 0,
				"shots": 0, "saves": 0, "shotsAgainst": 0, "minutes": 0
			}
		return player_lines[pid]

	# Pre-populate dressed players' ice time
	var starters: Array[String] = ["", ""]
	for s in range(2):
		var lu: Dictionary = teams[s].get("lineup", {})
		var gls: Array = lu.get("goalies", ["", ""])
		starters[s] = str(gls[0]) if not gls.is_empty() else ""
		if not starters[s].is_empty():
			ensure_line.call(starters[s])["minutes"] = 60
		var fwds: Array = lu.get("forwards", [])
		for li in range(mini(4, fwds.size())):
			var mins: int = roundi(60.0 * LINE_SHARE[li])
			for pid_v: Variant in fwds[li]:
				var pid: String = str(pid_v)
				if not pid.is_empty():
					ensure_line.call(pid)["minutes"] = mins
		var defs: Array = lu.get("defense", [])
		for pi in range(mini(3, defs.size())):
			var mins_d: int = roundi(60.0 * PAIR_SHARE[pi])
			for pid_v: Variant in defs[pi]:
				var pid: String = str(pid_v)
				if not pid.is_empty():
					ensure_line.call(pid)["minutes"] = mins_d

	# Team tactical & coaching modifiers
	var atk_bonus: Array[float] = [1.8, 0.0] # Home ice advantage +1.8
	var def_bonus: Array[float] = [1.2, 0.0]
	for s in range(2):
		var tac: Dictionary = teams[s].get("tactics", {})
		var fc: String = str(tac.get("forecheck", "balanced"))
		var st: String = str(tac.get("style", "balanced"))
		if fc == "aggressive":
			atk_bonus[s] += 2.2
			def_bonus[s] -= 1.4
		elif fc == "trap":
			atk_bonus[s] -= 1.6
			def_bonus[s] += 2.6
		if st == "shoot":
			atk_bonus[s] += 1.2
		elif st == "cycle":
			def_bonus[s] += 1.0
		for c_var: Variant in teams[s].get("coaches", []):
			if typeof(c_var) == TYPE_DICTIONARY and str((c_var as Dictionary).get("role", "")) == "head":
				var hc: Dictionary = c_var
				atk_bonus[s] += (float(hc.get("attack", 74)) - 74.0) * 0.18
				def_bonus[s] += (float(hc.get("defense", 74)) - 74.0) * 0.18

	var pick_line_idx := func(shares: Array[float]) -> int:
		var r: float = rng.randf()
		var acc: float = 0.0
		for i in range(shares.size()):
			acc += shares[i]
			if r <= acc:
				return i
		return shares.size() - 1

	var sim_minute := func(period_num: int, minute_in_per: int, three_on_three: bool) -> bool:
		for s in range(2):
			if rng.randf() < 0.24:
				hits[s] += 1
		# Power play roll (~3.2 per team per game)
		var pp_side: int = -1
		if not three_on_three and rng.randf() < 0.095:
			var pen_side: int = 0 if rng.randf() < 0.5 else 1
			pp_side = 1 - pen_side
			pim[pen_side] += 2
			pp_chances[pp_side] += 1
			var pen_lu: Array = teams[pen_side].get("lineup", {}).get("defense", [[]])[0]
			if not pen_lu.is_empty() and not str(pen_lu[0]).is_empty():
				ensure_line.call(str(pen_lu[0]))["pim"] = int(ensure_line.call(str(pen_lu[0]))["pim"]) + 2

		# Shots in this minute (average ~1.05 combined SOG/min -> ~63 total SOG per game = ~31.5 per team)
		for s in range(2):
			var opp: int = 1 - s
			var f_idx: int = 0 if three_on_three else pick_line_idx.call(LINE_SHARE)
			var d_idx: int = 0 if three_on_three else pick_line_idx.call(PAIR_SHARE)
			var lu_s: Dictionary = teams[s].get("lineup", {})
			var lu_o: Dictionary = teams[opp].get("lineup", {})
			var f_unit: Array = lu_s.get("forwards", [[""]])[f_idx]
			var d_unit: Array = lu_s.get("defense", [[""]])[d_idx]
			var opp_f: Array = lu_o.get("forwards", [[""]])[f_idx]
			var opp_d: Array = lu_o.get("defense", [[""]])[d_idx]

			var atk: float = Ratings.unit_attack(f_unit, 3, players) * 0.65 + Ratings.unit_attack(d_unit, 2, players) * 0.35 + atk_bonus[s]
			var dfn: float = Ratings.unit_defense(opp_f, 3, players) * 0.45 + Ratings.unit_defense(opp_d, 2, players) * 0.55 + def_bonus[opp]
			if pp_side == s:
				atk += 9.5
			elif pp_side == opp:
				atk -= 7.5

			var shot_prob: float = clampf(0.51 + (atk - dfn) * 0.011 + (0.14 if three_on_three else 0.0), 0.22, 0.85)
			if rng.randf() > shot_prob:
				continue

			shots[s] += 1
			var pool: Array[String] = []
			for pid_v: Variant in f_unit:
				if not str(pid_v).is_empty():
					pool.append(str(pid_v))
					pool.append(str(pid_v)) # Forwards shoot ~2x as often as D
			for pid_v: Variant in d_unit:
				if not str(pid_v).is_empty():
					pool.append(str(pid_v))
			if pool.is_empty():
				continue
			var shooter_id: String = pool[rng.randi_range(0, pool.size() - 1)]
			var shooter_p: Dictionary = players.get(shooter_id, {})
			ensure_line.call(shooter_id)["shots"] = int(ensure_line.call(shooter_id)["shots"]) + 1

			var opp_goalie_id: String = starters[opp]
			var opp_goalie: Dictionary = players.get(opp_goalie_id, {})
			var goalie_ovr: int = int(opp_goalie.get("overall", 76))
			if not opp_goalie_id.is_empty():
				ensure_line.call(opp_goalie_id)["shotsAgainst"] = int(ensure_line.call(opp_goalie_id)["shotsAgainst"]) + 1

			var shoot_sk: float = float(shooter_p.get("skills", {}).get("shooting", 74))
			var base_xg: float = clampf(0.082 + (shoot_sk - float(goalie_ovr)) * 0.0022 + (0.045 if pp_side == s else 0.0) + (0.035 if three_on_three else 0.0), 0.03, 0.28)
			var sx: float = rng.randf_range(68.0, 93.0) if s == 0 else rng.randf_range(7.0, 32.0)
			var sy: float = clampf(50.0 + rng.randfn(0.0, 18.0), 8.0, 92.0)
			var scored: bool = rng.randf() < base_xg

			shot_map.append({
				"side": s, "shooter": shooter_id, "x": sx, "y": sy,
				"xg": snappedf(base_xg, 0.001), "goal": scored, "period": period_num
			})

			if not scored:
				if not opp_goalie_id.is_empty():
					ensure_line.call(opp_goalie_id)["saves"] = int(ensure_line.call(opp_goalie_id)["saves"]) + 1
				continue

			# GOAL!
			scores[s] += 1
			if period_num <= 3:
				period_scores[period_num - 1][s] += 1
			if pp_side == s:
				pp_goals[s] += 1

			ensure_line.call(shooter_id)["goals"] = int(ensure_line.call(shooter_id)["goals"]) + 1

			var assists: Array[String] = []
			var mate_pool: Array[String] = []
			for pid_v: Variant in f_unit + d_unit:
				var m_id: String = str(pid_v)
				if not m_id.is_empty() and m_id != shooter_id and not mate_pool.has(m_id):
					mate_pool.append(m_id)
			mate_pool.shuffle()
			if not mate_pool.is_empty() and rng.randf() < 0.86:
				assists.append(mate_pool[0])
				ensure_line.call(mate_pool[0])["assists"] = int(ensure_line.call(mate_pool[0])["assists"]) + 1
				if mate_pool.size() >= 2 and rng.randf() < 0.62:
					assists.append(mate_pool[1])
					ensure_line.call(mate_pool[1])["assists"] = int(ensure_line.call(mate_pool[1])["assists"]) + 1

			# Plus/Minus on even strength & OT
			if pp_side == -1:
				for pid_v: Variant in f_unit + d_unit:
					if not str(pid_v).is_empty():
						ensure_line.call(str(pid_v))["plusMinus"] = int(ensure_line.call(str(pid_v))["plusMinus"]) + 1
				for pid_v: Variant in opp_f + opp_d:
					if not str(pid_v).is_empty():
						ensure_line.call(str(pid_v))["plusMinus"] = int(ensure_line.call(str(pid_v))["plusMinus"]) - 1

			scoring_plays.append({
				"period": period_num,
				"time": "%02d:%02d" % [minute_in_per, rng.randi_range(0, 59)],
				"side": s,
				"scorer": shooter_id,
				"assists": assists,
				"strength": "PP" if pp_side == s else ("3x3" if three_on_three else "EV"),
				"score": [scores[0], scores[1]],
			})

			if period_num >= 4:
				return true # Sudden death overtime winner!
		return false

	# 3 Regulation Periods (20 mins each)
	for per in range(1, 4):
		for m in range(20):
			sim_minute.call(per, m, false)

	var went_ot: bool = false
	var went_so: bool = false
	if scores[0] == scores[1]:
		went_ot = true
		if is_playoff:
			# Sudden-death 20-minute 5v5 playoff overtimes
			var ot_per: int = 4
			while scores[0] == scores[1] and ot_per <= 8:
				for m in range(20):
					if sim_minute.call(ot_per, m, false):
						break
				ot_per += 1
			if scores[0] == scores[1]:
				scores[0 if rng.randf() < 0.52 else 1] += 1
		else:
			# Regular season 5-minute 3v3 OT
			for m in range(5):
				if sim_minute.call(4, m, true):
					break
			if scores[0] == scores[1]:
				went_so = true
				var so_winner: int = 0 if rng.randf() < 0.51 else 1
				scores[so_winner] += 1
				var so_f: Array = teams[so_winner].get("lineup", {}).get("forwards", [[""]])[0]
				var so_scorer: String = str(so_f[0]) if not so_f.is_empty() else ""
				scoring_plays.append({
					"period": 5,
					"time": "ПБ",
					"side": so_winner,
					"scorer": so_scorer,
					"assists": [],
					"strength": "SO",
					"score": [scores[0], scores[1]],
				})

	return {
		"homeScore": scores[0],
		"awayScore": scores[1],
		"ot": went_ot and not went_so,
		"so": went_so,
		"periodScores": period_scores,
		"shots": shots,
		"hits": hits,
		"pim": pim,
		"ppGoals": pp_goals,
		"ppChances": pp_chances,
		"scoringPlays": scoring_plays,
		"shotMap": shot_map,
		"lines": player_lines,
		"starters": starters,
	}


static func credit_game_to_career(home_team: Dictionary, away_team: Dictionary, players: Dictionary, result: Dictionary, is_playoff: bool) -> void:
	var hs: int = int(result.get("homeScore", 0))
	var as_v: int = int(result.get("awayScore", 0))
	var is_ot: bool = bool(result.get("ot", false))
	var is_so: bool = bool(result.get("so", false))
	var home_won: bool = hs > as_v

	if not is_playoff:
		var hr: Dictionary = home_team["record"]
		var ar: Dictionary = away_team["record"]
		hr["gp"] = int(hr["gp"]) + 1
		ar["gp"] = int(ar["gp"]) + 1
		hr["gf"] = int(hr["gf"]) + hs
		hr["ga"] = int(hr["ga"]) + as_v
		ar["gf"] = int(ar["gf"]) + as_v
		ar["ga"] = int(ar["ga"]) + hs

		if home_won:
			if is_so:
				hr["sow"] = int(hr["sow"]) + 1
				ar["sol"] = int(ar["sol"]) + 1
			elif is_ot:
				hr["otw"] = int(hr["otw"]) + 1
				ar["otl"] = int(ar["otl"]) + 1
			else:
				hr["w"] = int(hr["w"]) + 1
				ar["l"] = int(ar["l"]) + 1
		else:
			if is_so:
				ar["sow"] = int(ar["sow"]) + 1
				hr["sol"] = int(hr["sol"]) + 1
			elif is_ot:
				ar["otw"] = int(ar["otw"]) + 1
				hr["otl"] = int(hr["otl"]) + 1
			else:
				ar["w"] = int(ar["w"]) + 1
				hr["l"] = int(hr["l"]) + 1

		hr["pts"] = KhlRules.recompute_points(hr)
		ar["pts"] = KhlRules.recompute_points(ar)

	# Credit individual player stats
	var lines: Dictionary = result.get("lines", {})
	var starters: Array = result.get("starters", ["", ""])
	for pid_var: Variant in lines.keys():
		var pid: String = str(pid_var)
		if not players.has(pid):
			continue
		var p: Dictionary = players[pid]
		var st: Dictionary = p["stats"]
		var gl: Dictionary = lines[pid]
		st["gp"] = int(st["gp"]) + 1
		st["goals"] = int(st["goals"]) + int(gl.get("goals", 0))
		st["assists"] = int(st["assists"]) + int(gl.get("assists", 0))
		st["plusMinus"] = int(st["plusMinus"]) + int(gl.get("plusMinus", 0))
		st["pim"] = int(st["pim"]) + int(gl.get("pim", 0))
		st["shots"] = int(st["shots"]) + int(gl.get("shots", 0))
		st["saves"] = int(st["saves"]) + int(gl.get("saves", 0))
		st["shotsAgainst"] = int(st["shotsAgainst"]) + int(gl.get("shotsAgainst", 0))
		st["minutes"] = int(st["minutes"]) + int(gl.get("minutes", 15))

	for s in range(2):
		var gid: String = str(starters[s]) if s < starters.size() else ""
		if gid.is_empty() or not players.has(gid):
			continue
		var gst: Dictionary = players[gid]["stats"]
		var won: bool = (s == 0 and home_won) or (s == 1 and not home_won)
		var opp_goals: int = as_v if s == 0 else hs
		if won:
			gst["wins"] = int(gst["wins"]) + 1
			if opp_goals == 0 or (is_so and opp_goals == 0):
				gst["shutouts"] = int(gst["shutouts"]) + 1
		elif is_ot or is_so:
			gst["otl"] = int(gst["otl"]) + 1
		else:
			gst["losses"] = int(gst["losses"]) + 1
