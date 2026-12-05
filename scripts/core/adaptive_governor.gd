class_name AdaptiveGovernor
extends RefCounted

## Dynamic 3D resolution governor ported from adaptiveResolution.ts.
## Adjusts Viewport.scaling_3d_scale with trial headroom and exponential reprobe backoff.

var max_scale: float = 1.0
var min_scale: float = 0.60
var slow_limit: int = 18
var down_cooldown_ms: int = 900
var fast_limit: int = 180

var _scale: float = 1.0
var _ceiling: float = 1.0
var _slow: int = 0
var _fast: int = 0
var _base_ms: float = 16.67
var _lowered_at: int = 0
var _trial_until: int = 0
var _trial_frames: int = 0
var _trial_dt: float = 0.0
var _reprobe_after: int = 30000
var _heavy_load: bool = false


func setup(p_max_scale: float, p_min_scale: float, p_slow: int = 18, p_down_cd: int = 900, p_fast: int = 180) -> void:
	max_scale = p_max_scale
	min_scale = p_min_scale
	slow_limit = p_slow
	down_cooldown_ms = p_down_cd
	fast_limit = p_fast
	_scale = max_scale
	_ceiling = max_scale


func current_scale() -> float:
	return _scale


func set_load_phase(heavy: bool) -> void:
	_heavy_load = heavy


func _step_scale(up: bool) -> float:
	return clampf(_scale + (0.12 if up else -0.12), min_scale, max_scale)


func observe(dt_sec: float, now_ms: int) -> float:
	var dt_ms: float = dt_sec * 1000.0
	if _heavy_load:
		if _scale > min_scale and now_ms - _lowered_at > 300:
			_scale = _step_scale(false)
			_ceiling = _scale
			_lowered_at = now_ms
			_slow = 0
			_fast = 0
			return _scale
		return -1.0

	if dt_ms <= 0.0 or dt_ms >= 250.0:
		return -1.0

	_base_ms = minf(_base_ms * 1.0005, maxf(4.0, dt_ms))
	if dt_ms > maxf(_base_ms * 1.7, 26.0):
		_slow += 1
		_fast = maxi(0, _fast - 2)
	elif dt_ms < _base_ms * 1.2:
		_fast += 1
		_slow = maxi(0, _slow - 1)
	else:
		_slow = maxi(0, _slow - 1)

	var trial_fail: int = maxi(8, slow_limit >> 2)
	if _trial_until > 0:
		_trial_frames += 1
		_trial_dt += dt_ms
		var avg: float = _trial_dt / float(_trial_frames)
		var headroom: float = maxf(_base_ms * 1.3, 17.0)
		var failed: bool = _slow > trial_fail or (_trial_frames >= 90 and avg >= headroom)
		if failed or now_ms >= _trial_until:
			var accepted: bool = (not failed) and avg < headroom
			_trial_until = 0
			_trial_frames = 0
			_trial_dt = 0.0
			_slow = 0
			_fast = 0
			if accepted:
				_reprobe_after = 30000
				return -1.0
			_scale = _step_scale(false)
			_ceiling = _scale
			_lowered_at = now_ms
			_reprobe_after = mini(120000, _reprobe_after * 2)
			return _scale
		return -1.0

	if _slow > slow_limit and _scale > min_scale and now_ms - _lowered_at > down_cooldown_ms:
		_scale = _step_scale(false)
		_ceiling = _scale
		_slow = 0
		_fast = 0
		_lowered_at = now_ms
		_reprobe_after = 30000
		return _scale

	if _fast > fast_limit and _scale < _ceiling - 1e-4 and now_ms - _lowered_at > 4000:
		_scale = _step_scale(true)
		_trial_until = now_ms + 4000
		_trial_frames = 0
		_trial_dt = 0.0
		_slow = 0
		_fast = 0
		return _scale

	if _fast > 1500 and _ceiling < max_scale - 1e-4 and now_ms - _lowered_at > _reprobe_after:
		_ceiling = minf(max_scale, _ceiling + 0.12)
		_fast = 0

	return -1.0
