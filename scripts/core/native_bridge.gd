class_name NativeBridge
extends RefCounted

## Provides seamless access to the C++17 GDExtension classes (HockeyIKSolver & HockeyRinkSim)
## with an automatic GDScript fallback when opening the project in the editor without a prebuilt binary.

static func is_native_available() -> bool:
	return ClassDB.class_exists(&"HockeyRinkSim") and ClassDB.class_exists(&"HockeyIKSolver")


static func create_ik_solver() -> RefCounted:
	if ClassDB.class_exists(&"HockeyIKSolver"):
		return ClassDB.instantiate(&"HockeyIKSolver")
	return FallbackIKSolver.new()


static func create_rink_sim() -> RefCounted:
	if ClassDB.class_exists(&"HockeyRinkSim"):
		return ClassDB.instantiate(&"HockeyRinkSim")
	return FallbackRinkSim.new()


class FallbackIKSolver extends RefCounted:
	var _states: Dictionary = {}

	func calc_segment_distance(a: Vector3, b: Vector3, c: Vector3, d: Vector3) -> float:
		var u: Vector3 = b - a
		var v: Vector3 = d - c
		var w: Vector3 = a - c
		var uu: float = u.dot(u)
		var vv: float = v.dot(v)
		var uv: float = u.dot(v)
		var uw: float = u.dot(w)
		var vw: float = v.dot(w)
		var s: float = 0.0
		var t: float = 0.0
		if uu < 1e-12:
			t = 0.0 if vv < 1e-12 else clampf(vw / vv, 0.0, 1.0)
		elif vv < 1e-12:
			s = clampf(-uw / uu, 0.0, 1.0)
		else:
			var den: float = uu * vv - uv * uv
			s = clampf((uv * vw - uw * vv) / den, 0.0, 1.0) if den > 1e-12 else 0.0
			t = (uv * s + vw) / vv
			if t < 0.0:
				t = 0.0
				s = clampf(-uw / uu, 0.0, 1.0)
			elif t > 1.0:
				t = 1.0
				s = clampf((uv - uw) / uu, 0.0, 1.0)
		return ((a + u * s) - (c + v * t)).length()

	func solve_skate_steer(vel: Vector2, wish: Vector2, dt: float, acc: float, scrub: float, plain: bool) -> Vector3:
		if dt <= 0.0 or acc <= 0.0:
			return Vector3.ZERO
		var dv: Vector2 = wish - vel
		var sp: float = vel.length()
		var dl: float = dv.length()
		if dl < 1e-9:
			return Vector3.ZERO
		if plain or sp < 1.2:
			var lim: float = acc * dt * (1.0 if plain else (1.0 + 0.3 * (1.0 - sp / 4.0)))
			if dl > lim:
				dv *= lim / dl
			return Vector3(dv.x, dv.y, 0.0)
		var tdir: Vector2 = vel / sp
		var along: float = dv.dot(tdir)
		var across: float = -dv.x * tdir.y + dv.y * tdir.x
		var wsp: float = wish.length()
		var dot_w: float = wish.dot(tdir)
		var stop_flag: bool = (sp > 3.0 and wsp < 0.8) or (dot_w < -0.26 * wsp)
		if not stop_flag:
			along = (1.0 - scrub) * (wsp - sp) + scrub * along
		var lim_a: float = acc * dt * ((1.0 + 0.3 * maxf(0.0, 1.0 - sp / 4.0)) if along >= 0.0 else (2.125 if stop_flag else 1.7))
		var lim_n: float = acc * dt * (0.35 if stop_flag else 1.6)
		if stop_flag:
			along = minf(along, 0.0)
		var ell: float = sqrt((along / lim_a) * (along / lim_a) + (across / lim_n) * (across / lim_n))
		if ell > 1.0:
			along /= ell
			across /= ell
		var out_dv := Vector2(along * tdir.x - across * tdir.y, along * tdir.y + across * tdir.x)
		var nxt: Vector2 = vel + out_dv
		var max_sp: float = sp + maxf(0.0, minf(wsp - sp, lim_a))
		if nxt.length() > max_sp and nxt.length() > 0.0:
			out_dv = nxt.normalized() * max_sp - vel
		return Vector3(out_dv.x, out_dv.y, 1.0 if stop_flag else 0.0)

	func solve_skater_grip(
		skater_slot: int,
		desired_top: Vector3,
		desired_dir: Vector3,
		desired_gap: float,
		choke: float,
		stick_length: float,
		shoulder_top: Vector3,
		shoulder_low: Vector3,
		upper_len: float,
		lower_len: float,
		_body_capsules: PackedFloat32Array,
		dt: float
	) -> PackedFloat32Array:
		var dir: Vector3 = desired_dir.normalized()
		var gap: float = clampf(desired_gap, 0.24, 0.56)
		var top: Vector3 = desired_top
		if _states.has(skater_slot) and dt > 0.0:
			var prev: Dictionary = _states[skater_slot]
			top = (prev["top"] as Vector3).lerp(top, clampf(dt * 14.0, 0.0, 1.0))
			dir = ((prev["dir"] as Vector3).lerp(dir, clampf(dt * 14.0, 0.0, 1.0))).normalized()
		var max_r: float = (upper_len + lower_len) * 0.98
		if top.distance_to(shoulder_top) > max_r:
			top = shoulder_top + (top - shoulder_top).normalized() * max_r
		var low: Vector3 = top - dir * gap
		if low.distance_to(shoulder_low) > max_r:
			var corr: Vector3 = shoulder_low + (low - shoulder_low).normalized() * max_r - low
			top += corr
			low += corr
		var base: Vector3 = top - dir * minf(choke, stick_length - 0.11)
		var end_pt: Vector3 = base + dir * stick_length
		if end_pt.y < 0.002:
			var lift: float = 0.002 - end_pt.y
			top.y += lift
			low.y += lift
			base.y += lift
		var elbow_top: Vector3 = _simple_elbow(shoulder_top, top, upper_len, lower_len, Vector3(-0.25 if shoulder_top.x < 0.0 else 0.25, -0.35, -0.5))
		var elbow_low: Vector3 = _simple_elbow(shoulder_low, low, upper_len, lower_len, Vector3(-0.25 if shoulder_low.x < 0.0 else 0.25, -0.35, -0.5))
		_states[skater_slot] = {"top": top, "dir": dir}
		var out := PackedFloat32Array()
		out.resize(20)
		out[0] = top.x; out[1] = top.y; out[2] = top.z
		out[3] = low.x; out[4] = low.y; out[5] = low.z
		out[6] = base.x; out[7] = base.y; out[8] = base.z
		out[9] = dir.x; out[10] = dir.y; out[11] = dir.z
		out[12] = elbow_top.x; out[13] = elbow_top.y; out[14] = elbow_top.z
		out[15] = elbow_low.x; out[16] = elbow_low.y; out[17] = elbow_low.z
		out[18] = gap
		out[19] = 0.0
		return out

	func _simple_elbow(sh: Vector3, wr: Vector3, a: float, b: float, pole: Vector3) -> Vector3:
		var axis: Vector3 = wr - sh
		var dist: float = clampf(axis.length(), 0.05, (a + b) * 0.999)
		var dir: Vector3 = axis.normalized() if axis.length_squared() > 1e-8 else Vector3.DOWN
		var cos_a: float = clampf((a * a + dist * dist - b * b) / (2.0 * a * dist), -1.0, 1.0)
		var n: Vector3 = (pole - dir * pole.dot(dir)).normalized()
		return sh + dir * (a * cos_a) + n * (a * sqrt(maxf(0.0, 1.0 - cos_a * cos_a)))

	func reset_slot(skater_slot: int) -> void:
		_states.erase(skater_slot)

	func clear_all() -> void:
		_states.clear()


class FallbackRinkSim extends RefCounted:
	var _rng := RandomNumberGenerator.new()
	var _tau: float = 0.0
	var _clock: float = 0.0
	var _stop_phase: int = 2
	var _stop_timer: float = 1.1
	var _dot := Vector2(30.0, 15.0)
	var _puck := Vector3(30.0, 15.0, 0.0)
	var _puck_v := Vector3.ZERO
	var _carrier: int = -1
	var _score: Array[int] = [0, 0]
	var _shots: Array[int] = [0, 0]
	var _flipped: bool = false
	var _shootout: bool = false
	var _human_side: int = -1
	var _human_idx: int = 0
	var _human_move := Vector2.ZERO
	var _human_sprint: bool = false
	var _human_pass: bool = false
	var _human_wrist: bool = false
	var _human_slap: bool = false
	var _agents: Array[Dictionary] = []
	var _events: Array[Dictionary] = []

	func _init() -> void:
		setup_match(202627, false, false)

	func setup_match(seed_val: int, _three_on_three: bool, shootout_mode: bool) -> void:
		_rng.seed = seed_val
		_shootout = shootout_mode
		_tau = 0.0
		_clock = 0.0
		_score = [0, 0]
		_shots = [0, 0]
		_agents.clear()
		for i in range(12):
			_agents.append({
				"side": 0 if i < 6 else 1,
				"role": i % 6,
				"pos": Vector2(30.0, 15.0),
				"vel": Vector2.ZERO,
				"heading": 0.0 if i < 6 else PI,
				"active": true,
				"speed": 8.0,
				"shoot": 75.0,
				"reflex": 78.0,
				"action": 0,
				"action_t": 0.0,
				"stamina": 1.0
			})
		if shootout_mode:
			start_shootout_attempt(0, 0)
		else:
			trigger_faceoff(30.0, 15.0, 0)

	func set_ends_flipped(flipped: bool) -> void:
		_flipped = flipped

	func set_agent_skills(idx: int, _id: String, role: int, skating: float, shooting: float, _passing: float, _hands: float, _checking: float, _defense: float, reflex: float) -> void:
		if idx < 0 or idx >= 12:
			return
		_agents[idx]["role"] = role
		_agents[idx]["speed"] = 7.4 + (skating - 60.0) * 0.055 if role < 5 else 5.2
		_agents[idx]["shoot"] = shooting
		_agents[idx]["reflex"] = reflex

	func set_team_tactics(_side: int, _forecheck: int, _attack_style: int, pull_goalie: bool) -> void:
		if _side == 0 or _side == 1:
			_agents[_side * 6 + 5]["active"] = not pull_goalie

	func set_strength(home_skaters: int, away_skaters: int) -> void:
		for s in range(2):
			var sk: int = home_skaters if s == 0 else away_skaters
			var b: int = s * 6
			_agents[b + 0]["active"] = true
			_agents[b + 3]["active"] = true
			_agents[b + 1]["active"] = sk >= 3
			_agents[b + 4]["active"] = sk >= 4
			_agents[b + 2]["active"] = sk >= 5

	func set_human_control(side: int, controlled_idx: int, move_x: float, move_y: float, sprint: bool, pass_pressed: bool, wrist_pressed: bool, slap_pressed: bool, _deke_pressed: bool) -> void:
		_human_side = side
		_human_idx = controlled_idx
		_human_move = Vector2(move_x, move_y)
		_human_sprint = sprint
		_human_pass = pass_pressed
		_human_wrist = wrist_pressed
		_human_slap = slap_pressed

	func trigger_faceoff(dot_x: float, dot_y: float, reason: int) -> void:
		_dot = Vector2(dot_x, dot_y)
		_puck = Vector3(dot_x, dot_y, 0.0)
		_puck_v = Vector3.ZERO
		_carrier = -1
		_stop_phase = 2
		_stop_timer = 1.1
		for s in range(2):
			var d: float = 1.0 if s == 0 else -1.0
			var b: int = s * 6
			var spots: Array[Vector2] = [
				Vector2(dot_x - d * 0.95, dot_y),
				Vector2(dot_x - d * 2.2, clampf(dot_y - 4.6, 2.0, 28.0)),
				Vector2(dot_x - d * 2.2, clampf(dot_y + 4.6, 2.0, 28.0)),
				Vector2(clampf(dot_x - d * 6.8, 5.5, 54.5), clampf(dot_y - 3.8, 3.0, 27.0)),
				Vector2(clampf(dot_x - d * 6.8, 5.5, 54.5), clampf(dot_y + 3.8, 3.0, 27.0)),
				Vector2(4.95 if s == 0 else 55.05, 15.0)
			]
			for r in range(6):
				_agents[b + r]["pos"] = spots[r]
				_agents[b + r]["vel"] = Vector2.ZERO
				_agents[b + r]["heading"] = 0.0 if s == 0 else PI
		_events.append({"kind": 0, "side": reason, "actor_idx": -1, "target_idx": -1, "assist1_idx": -1, "assist2_idx": -1, "x": dot_x, "y": dot_y, "xg": 0.0, "game_clock": _clock, "detail": ""})

	func start_shootout_attempt(attacking_side: int, shooter_idx: int) -> void:
		_shootout = true
		for i in range(12):
			_agents[i]["active"] = false
			_agents[i]["pos"] = Vector2(24.0 if i < 6 else 36.0, 0.5)
		var sh: int = clampi(shooter_idx, attacking_side * 6, attacking_side * 6 + 4)
		var gl: int = (1 - attacking_side) * 6 + 5
		_agents[sh]["active"] = true
		_agents[sh]["pos"] = Vector2(30.0, 15.0)
		_agents[gl]["active"] = true
		_agents[gl]["pos"] = Vector2(54.9 if attacking_side == 0 else 5.1, 15.0)
		_carrier = sh
		_puck = Vector3(30.8 if attacking_side == 0 else 29.2, 15.0, 0.0)
		_stop_phase = 0

	func step(dt: float) -> void:
		var cdt: float = minf(dt, 0.1)
		_tau += cdt
		if _stop_phase != 0:
			_stop_timer -= cdt
			if _stop_timer <= 0.0:
				if _stop_phase == 4:
					trigger_faceoff(30.0, 15.0, 4)
				else:
					_stop_phase = 0
					_carrier = 0 if _rng.randf() < 0.5 else 6
			return
		_clock += cdt
		for i in range(12):
			var a: Dictionary = _agents[i]
			if not a["active"]:
				continue
			if a["action_t"] > 0.0:
				a["action_t"] = maxf(0.0, float(a["action_t"]) - cdt)
				if a["action_t"] == 0.0:
					a["action"] = 0
			var pos: Vector2 = a["pos"]
			var side: int = a["side"]
			var role: int = a["role"]
			if role == 5:
				var gx: float = 4.95 if side == 0 else 55.05
				var gy: float = 15.0 + clampf((_puck.y - 15.0) * 0.22, -1.1, 1.1)
				pos = pos.move_toward(Vector2(gx, gy), 5.0 * cdt)
				a["pos"] = pos
				a["heading"] = atan2(_puck.y - pos.y, _puck.x - pos.x)
				continue
			var target: Vector2 = Vector2(_puck.x, _puck.y)
			if _human_side == side and _human_idx == i:
				var mv: Vector2 = _human_move.limit_length(1.0) * float(a["speed"]) * (1.12 if _human_sprint else 1.0)
				a["vel"] = (a["vel"] as Vector2).move_toward(mv, 18.0 * cdt)
				if _carrier == i and (_human_wrist or _human_slap):
					_fire_shot(i, _human_slap)
				elif _carrier == i and _human_pass:
					_carrier = side * 6 + ((role + 1) % 5)
			elif _carrier == i:
				var gx: float = 55.5 if side == 0 else 4.5
				target = Vector2(gx - (1.0 if side == 0 else -1.0) * 6.0, 15.0 + sin(_tau + i) * 4.0)
				a["vel"] = (target - pos).normalized() * float(a["speed"]) * 0.94
				if pos.distance_to(Vector2(gx, 15.0)) < 11.5 and _rng.randf() < 0.035:
					_fire_shot(i, false)
			else:
				var off_x: float = clampf(_puck.x + (1.0 if side == 0 else -1.0) * (2.0 if role < 3 else -6.0), 5.5, 54.5)
				var lanes: Array[float] = [15.0, 7.5, 22.5, 10.5, 19.5]
				target = Vector2(_puck.x, _puck.y) if i == side * 6 else Vector2(off_x, lanes[role])
				a["vel"] = (target - pos).limit_length(1.0) * float(a["speed"]) * 0.88
			pos += (a["vel"] as Vector2) * cdt
			pos.x = clampf(pos.x, 1.0, 59.0)
			pos.y = clampf(pos.y, 1.0, 29.0)
			a["pos"] = pos
			if (a["vel"] as Vector2).length() > 0.25:
				a["heading"] = atan2((a["vel"] as Vector2).y, (a["vel"] as Vector2).x)
		_human_pass = false
		_human_wrist = false
		_human_slap = false
		if _carrier >= 0:
			var cp: Vector2 = _agents[_carrier]["pos"]
			var ch: float = _agents[_carrier]["heading"]
			_puck = Vector3(cp.x + cos(ch) * 0.85, cp.y + sin(ch) * 0.85, 0.0)
		else:
			_puck += _puck_v * cdt
			_puck.z = maxf(0.0, _puck.z - 4.0 * cdt)
			_puck_v *= exp(-0.3 * cdt)
			if _puck.x <= 4.0 or _puck.x >= 56.0:
				var def_side: int = 0 if _puck.x <= 4.0 else 1
				if absf(_puck.y - 15.0) <= 0.915:
					var g_idx: int = def_side * 6 + 5
					var save_p: float = 0.88 if _agents[g_idx]["active"] else 0.0
					_shots[1 - def_side] += 1
					if _rng.randf() < save_p:
						_agents[g_idx]["action"] = 6
						_agents[g_idx]["action_t"] = 0.6
						_events.append({"kind": 3, "side": def_side, "actor_idx": g_idx, "target_idx": -1, "assist1_idx": -1, "assist2_idx": -1, "x": _puck.x, "y": _puck.y, "xg": 0.08, "game_clock": _clock, "detail": ""})
						_puck_v.x = -_puck_v.x * 0.45
						_puck.x = clampf(_puck.x, 4.4, 55.6)
					else:
						_score[1 - def_side] += 1
						_stop_phase = 4
						_stop_timer = 2.4
						_events.append({"kind": 4, "side": 1 - def_side, "actor_idx": (1 - def_side) * 6, "target_idx": -1, "assist1_idx": -1, "assist2_idx": -1, "x": _puck.x, "y": _puck.y, "xg": 0.14, "game_clock": _clock, "detail": ""})
						return
				else:
					_puck_v.x = -_puck_v.x * 0.6
					_puck.x = clampf(_puck.x, 1.0, 59.0)
			if _puck.y < 0.5 or _puck.y > 29.5:
				_puck_v.y = -_puck_v.y * 0.6
				_puck.y = clampf(_puck.y, 0.5, 29.5)
			for i in range(12):
				if _agents[i]["active"] and int(_agents[i]["role"]) < 5:
					if (_agents[i]["pos"] as Vector2).distance_to(Vector2(_puck.x, _puck.y)) < 1.1:
						_carrier = i
						break

	func _fire_shot(shooter_idx: int, slap: bool) -> void:
		var side: int = _agents[shooter_idx]["side"]
		var gx: float = 56.0 if side == 0 else 4.0
		var gy: float = 15.0 + _rng.randf_range(-0.82, 0.82)
		var dir: Vector2 = (Vector2(gx, gy) - Vector2(_puck.x, _puck.y)).normalized()
		_carrier = -1
		_puck_v = Vector3(dir.x * (31.0 if slap else 25.0), dir.y * (31.0 if slap else 25.0), 0.35)
		_agents[shooter_idx]["action"] = 3 if slap else 2
		_agents[shooter_idx]["action_t"] = 0.4

	func get_snapshot() -> PackedFloat32Array:
		var out := PackedFloat32Array()
		out.resize(16 + 12 * 10)
		var mx := func(x: float) -> float: return 60.0 - x if _flipped else x
		var my := func(y: float) -> float: return 30.0 - y if _flipped else y
		var mv := func(v: float) -> float: return -v if _flipped else v
		out[0] = _tau
		out[1] = _clock
		out[2] = float(_stop_phase)
		out[3] = mx.call(_dot.x)
		out[4] = my.call(_dot.y)
		out[5] = mx.call(_puck.x)
		out[6] = my.call(_puck.y)
		out[7] = _puck.z
		out[8] = mv.call(_puck_v.x)
		out[9] = mv.call(_puck_v.y)
		out[10] = float(_carrier)
		out[11] = float(_score[0])
		out[12] = float(_score[1])
		out[13] = float(_shots[0])
		out[14] = float(_shots[1])
		out[15] = float(_human_idx)
		for i in range(12):
			var a: Dictionary = _agents[i]
			var p: Vector2 = a["pos"]
			var v: Vector2 = a["vel"]
			var o: int = 16 + i * 10
			out[o + 0] = mx.call(p.x)
			out[o + 1] = my.call(p.y)
			out[o + 2] = mv.call(v.x)
			out[o + 3] = mv.call(v.y)
			out[o + 4] = wrapf(float(a["heading"]) + PI, -PI, PI) if _flipped else float(a["heading"])
			out[o + 5] = 1.0 if a["active"] else 0.0
			out[o + 6] = float(a["role"])
			out[o + 7] = float(a["action"])
			out[o + 8] = float(a["action_t"])
			out[o + 9] = float(a["stamina"])
		return out

	func pop_events() -> Array:
		var cp: Array = _events.duplicate(true)
		_events.clear()
		return cp
