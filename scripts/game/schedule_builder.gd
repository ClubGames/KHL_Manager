class_name ScheduleBuilder
extends RefCounted

## KHL Regular-Season Calendar & Gagarin Cup Playoff Series Builder ported from src/game/schedule.ts.

const MONTH_SHORT_RU: Array[String] = [
	"янв", "фев", "мар", "апр", "мая", "июн",
	"июл", "авг", "сен", "окт", "ноя", "дек"
]

const WEEKDAY_SHORT_RU: Array[String] = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"]


static func season_start_year(season: String = "2026/27") -> int:
	if season.length() >= 4 and season.substr(0, 4).is_valid_int():
		return int(season.substr(0, 4))
	return 2026


static func is_leap_year(y: int) -> bool:
	return (y % 4 == 0 and y % 100 != 0) or (y % 400 == 0)


## Day 0 = September 1 of season start year
static func day_to_ymd(day_index: int, season: String = "2026/27") -> Dictionary:
	var y: int = season_start_year(season)
	var m: int = 9 # September
	var d: int = 1 + maxi(0, day_index)
	while true:
		var dim: int = _days_in_month(y, m)
		if d <= dim:
			break
		d -= dim
		m += 1
		if m > 12:
			m = 1
			y += 1
	# Zeller-like weekday (0=Sun..6=Sat)
	var t_offsets: Array[int] = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]
	var yy: int = y - (1 if m < 3 else 0)
	var wd: int = (yy + int(yy / 4) - int(yy / 100) + int(yy / 400) + t_offsets[m - 1] + d) % 7
	return {"year": y, "month": m, "day": d, "weekday": wd}


static func format_day_ru(day_index: int, season: String = "2026/27") -> String:
	var dt: Dictionary = day_to_ymd(day_index, season)
	return "%d %s (%s)" % [int(dt["day"]), MONTH_SHORT_RU[int(dt["month"]) - 1], WEEKDAY_SHORT_RU[int(dt["weekday"])]]


static func _days_in_month(y: int, m: int) -> int:
	match m:
		1, 3, 5, 7, 8, 10, 12:
			return 31
		4, 6, 9, 11:
			return 30
		2:
			return 29 if is_leap_year(y) else 28
	return 30


static func season_layout(games_per_team: int, season: String = "2026/27") -> Dictionary:
	if games_per_team < 40:
		return {"days": maxi(1, roundi(games_per_team * 2.6)), "start": 0, "breaks": []}
	var start_d: int = 2
	while int(day_to_ymd(start_d, season)["weekday"]) != 6:
		start_d += 1
	var total_days: int = start_d + roundi(games_per_team * 2.9)
	var nov: int = floori(total_days * 0.39)
	var dec_p: int = roundi(total_days * 0.525)
	var asg: int = clampi(roundi(total_days * 0.62), 12, maxi(12, total_days - 8))
	var feb_p: int = roundi(total_days * 0.80)
	return {
		"days": total_days,
		"start": start_d,
		"breaks": [
			[nov, nov + 5, "Пауза сборных (ноябрь)"],
			[dec_p, dec_p + 4, "Кубок Первого канала"],
			[asg - 1, asg + 1, "Уик-энд Звёзд ХЛ"],
			[feb_p, feb_p + 5, "Февральское окно сборных"],
		]
	}


static func build_matchups(teams: Array, games_per_team: int, rng: RandomNumberGenerator) -> Array:
	var n: int = teams.size()
	if n < 2:
		return []
	var need: Array[int] = []
	var counts: Array = []
	for i in range(n):
		need.append(games_per_team)
		var row: Array[int] = []
		row.resize(n)
		row.fill(0)
		counts.append(row)

	var add_pair := func(a: int, b: int, k: int) -> void:
		counts[a][b] += k
		counts[b][a] += k
		need[a] -= k
		need[b] -= k

	# Full home-and-away round robins while everyone has room
	while true:
		var ok_all: bool = true
		for x: int in need:
			if x < 2 * (n - 1):
				ok_all = false
				break
		if not ok_all:
			break
		for a in range(n):
			for b in range(a + 1, n):
				add_pair.call(a, b, 2)

	# Intra-conference double round if room permits
	var conf_ok: bool = true
	for i in range(n):
		var c_str: String = str(teams[i].get("conference", ""))
		var c_sz: int = 0
		for j in range(n):
			if str(teams[j].get("conference", "")) == c_str:
				c_sz += 1
		if c_str.is_empty() or need[i] < 2 * (c_sz - 1):
			conf_ok = false
			break
	if conf_ok:
		for a in range(n):
			for b in range(a + 1, n):
				if str(teams[a].get("conference", "")) == str(teams[b].get("conference", "")):
					add_pair.call(a, b, 2)

	# Remaining extra games (Havel-Hakimi style)
	var extra: Array = []
	for _guard in range(6000):
		var open_idx: Array[int] = []
		for i in range(n):
			if need[i] > 0:
				open_idx.append(i)
		if open_idx.size() < 2:
			break
		open_idx.sort_custom(func(x: int, y: int) -> bool:
			return need[x] > need[y] if need[x] != need[y] else x < y
		)
		var a: int = open_idx[0]
		var cands: Array = []
		for idx_k in range(1, open_idx.size()):
			var b: int = open_idx[idx_k]
			var same_div: float = 3.0 if (str(teams[a].get("division", "")) != "" and teams[a].get("division") == teams[b].get("division")) else 0.0
			var same_conf: float = 1.5 if teams[a].get("conference") == teams[b].get("conference") else 0.0
			var score: float = float(need[b]) * 10.0 + same_div + same_conf - float(counts[a][b]) * 0.2 + rng.randf() * 0.2
			cands.append({"b": b, "k": score})
		cands.sort_custom(func(u: Dictionary, v: Dictionary) -> bool: return float(u["k"]) > float(v["k"]))
		var take_n: int = mini(need[a], cands.size())
		if take_n <= 0:
			break
		for ti in range(take_n):
			var b: int = int(cands[ti]["b"])
			add_pair.call(a, b, 1)
			extra.append([a, b])

	var homes: Array[int] = []
	var aways: Array[int] = []
	homes.resize(n); homes.fill(0)
	aways.resize(n); aways.fill(0)

	var out: Array = []
	for a in range(n):
		for b in range(a + 1, n):
			var ext_cnt: int = 0
			for e: Array in extra:
				if (e[0] == a and e[1] == b) or (e[0] == b and e[1] == a):
					ext_cnt += 1
			var base_cnt: int = int(counts[a][b]) - ext_cnt
			for k in range(base_cnt):
				var h: int = b if (k % 2 == 1) else a
				var v: int = a if (k % 2 == 1) else b
				out.append([str(teams[h]["id"]), str(teams[v]["id"])])
				homes[h] += 1
				aways[v] += 1

	for e: Array in extra:
		var a: int = int(e[0])
		var b: int = int(e[1])
		var h: int = a if (homes[a] - aways[a] <= homes[b] - aways[b]) else b
		var v: int = b if h == a else a
		out.append([str(teams[h]["id"]), str(teams[v]["id"])])
		homes[h] += 1
		aways[v] += 1

	return out


static func build_schedule(teams: Array, games_per_team: int, season: String = "2026/27", first_id: int = 1) -> Dictionary:
	var rng := RandomNumberGenerator.new()
	rng.seed = season_start_year(season) * 7919 + teams.size() * 131 + games_per_team
	var layout: Dictionary = season_layout(games_per_team, season)
	var total_days: int = int(layout["days"])
	var start_day: int = int(layout["start"])
	var breaks: Array = layout["breaks"]

	var is_break := func(d: int) -> bool:
		for br: Array in breaks:
			if d >= int(br[0]) and d <= int(br[1]):
				return true
		return false

	var active_days: Array[int] = []
	for d in range(start_day, total_days):
		if not is_break.call(d):
			active_days.append(d)
	if active_days.is_empty():
		active_days.append(0)

	var pairings: Array = build_matchups(teams, games_per_team, rng)
	# Shuffle deterministically
	for i in range(pairings.size() - 1, 0, -1):
		var j: int = rng.randi_range(0, i)
		var tmp: Variant = pairings[i]
		pairings[i] = pairings[j]
		pairings[j] = tmp

	var days: Array = []
	for d in range(total_days):
		days.append([])

	var busy_on_day: Dictionary = {} # "day|teamId" -> true
	var next_id: int = first_id
	var cursor: int = 0
	var n_active: int = active_days.size()

	for pair: Array in pairings:
		var home_id: String = str(pair[0])
		var away_id: String = str(pair[1])
		var placed_day: int = -1
		# Prefer days where neither played yesterday or today
		for pass_idx in range(2):
			for step in range(n_active):
				var cand: int = active_days[(cursor + step) % n_active]
				if busy_on_day.has("%d|%s" % [cand, home_id]) or busy_on_day.has("%d|%s" % [cand, away_id]):
					continue
				if pass_idx == 0:
					if busy_on_day.has("%d|%s" % [cand - 1, home_id]) or busy_on_day.has("%d|%s" % [cand - 1, away_id]):
						continue
				placed_day = cand
				cursor = (cursor + step + 1) % n_active
				break
			if placed_day >= 0:
				break
		if placed_day < 0:
			# Append an overflow matchday if needed
			placed_day = days.size()
			days.append([])
			active_days.append(placed_day)
			n_active = active_days.size()

		busy_on_day["%d|%s" % [placed_day, home_id]] = true
		busy_on_day["%d|%s" % [placed_day, away_id]] = true
		days[placed_day].append({
			"id": next_id,
			"day": placed_day,
			"home": home_id,
			"away": away_id,
			"kind": "season",
			"result": null,
		})
		next_id += 1

	return {
		"days": days,
		"nextId": next_id,
		"breaks": breaks,
	}


## Builds Gagarin Cup Playoff Round (1=1/8 conf, 2=1/4 cross-conf, 3=1/2, 4=Final)
static func build_playoff_series(standings_west: Array, standings_east: Array, round_num: int, prev_winners: Array = []) -> Array:
	var series_list: Array = []
	if round_num == 1:
		# Conference Quarterfinals: 1v8, 2v7, 3v6, 4v5 in West & East
		for conf_pair: Array in [["Запад", standings_west], ["Восток", standings_east]]:
			var cname: String = str(conf_pair[0])
			var arr: Array = conf_pair[1]
			var count_pairs: int = mini(4, int(arr.size() / 2))
			for i in range(count_pairs):
				var high_id: String = str(arr[i]["id"])
				var low_id: String = str(arr[count_pairs * 2 - 1 - i]["id"])
				series_list.append({
					"id": "r1_%s_%d" % [cname, i + 1],
					"round": 1,
					"title": "1/8 Кубка · %s" % cname,
					"higher": high_id,
					"lower": low_id,
					"wins": [0, 0],
					"games": [],
					"winner": "",
				})
	else:
		var r_titles := {2: "1/4 финала Кубка", 3: "Полуфинал Кубка", 4: "Финал Кубка Гагарина"}
		var half: int = int(prev_winners.size() / 2)
		for i in range(half):
			var h_id: String = str(prev_winners[i])
			var l_id: String = str(prev_winners[prev_winners.size() - 1 - i])
			series_list.append({
				"id": "r%d_%d" % [round_num, i + 1],
				"round": round_num,
				"title": str(r_titles.get(round_num, "Плей-офф")),
				"higher": h_id,
				"lower": l_id,
				"wins": [0, 0],
				"games": [],
				"winner": "",
			})
	return series_list
