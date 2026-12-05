extends Node

## SoundManager autoload singleton: plays arena MP3 clips and procedurally synthesized ice SFX.

const MP3_PATHS := {
	"crowd_bed": "res://assets/sounds/crowd_bed.mp3",
	"crowd_boo": "res://assets/sounds/crowd_boo.mp3",
	"crowd_joy": "res://assets/sounds/crowd_joy.mp3",
	"whistle": "res://assets/sounds/crowd_whistle.mp3",
	"goal_horn": "res://assets/sounds/goal_horn.mp3",
	"period_end": "res://assets/sounds/period_end.mp3",
	"applause": "res://assets/crowd/applause.mp3",
	"cheer": "res://assets/crowd/cheer.mp3",
	"ooh": "res://assets/crowd/ooh.mp3",
	"stands": "res://assets/crowd/stands.mp3",
}

var _streams: Dictionary = {}
var _synth_streams: Dictionary = {}
var _crowd_bed_player: AudioStreamPlayer
var _sfx_pool: Array[AudioStreamPlayer] = []
var _pool_cursor: int = 0


func _ready() -> void:
	if DisplayServer.get_name() == "headless":
		return
	for k: String in MP3_PATHS.keys():
		var path: String = MP3_PATHS[k]
		if ResourceLoader.exists(path):
			var s: Resource = load(path)
			if s is AudioStream:
				_streams[k] = s

	_build_procedural_sfx()

	_crowd_bed_player = AudioStreamPlayer.new()
	add_child(_crowd_bed_player)
	if _streams.has("crowd_bed"):
		var bed := _streams["crowd_bed"] as AudioStreamMP3
		if bed:
			bed.loop = true
			_crowd_bed_player.stream = bed

	for i in range(8):
		var p := AudioStreamPlayer.new()
		add_child(p)
		_sfx_pool.append(p)


func set_arena_ambience(active: bool) -> void:
	if not _crowd_bed_player or not _crowd_bed_player.stream:
		return
	if active:
		_crowd_bed_player.volume_db = linear_to_db(maxf(0.001, SettingsStore.crowd_volume * 0.42))
		if not _crowd_bed_player.playing:
			_crowd_bed_player.play()
	else:
		_crowd_bed_player.stop()


func play_clip(key: String, vol_scale: float = 1.0, pitch: float = 1.0) -> void:
	if DisplayServer.get_name() == "headless" or SettingsStore.muted or _sfx_pool.is_empty():
		return
	var stream: AudioStream = _streams.get(key, _synth_streams.get(key, null))
	if not stream:
		return
	var p: AudioStreamPlayer = _sfx_pool[_pool_cursor]
	_pool_cursor = (_pool_cursor + 1) % _sfx_pool.size()
	var is_crowd: bool = key in ["crowd_joy", "crowd_boo", "applause", "cheer", "ooh", "stands"]
	var base_v: float = SettingsStore.crowd_volume if is_crowd else SettingsStore.sfx_volume
	p.stream = stream
	p.volume_db = linear_to_db(maxf(0.001, base_v * vol_scale))
	p.pitch_scale = pitch
	p.play()


func _build_procedural_sfx() -> void:
	_synth_streams["pass"] = _make_synth_wav(0.065, 220.0, 45.0, 0.55)
	_synth_streams["shot"] = _make_synth_wav(0.11, 165.0, 32.0, 0.85)
	_synth_streams["slap"] = _make_synth_wav(0.14, 130.0, 26.0, 1.0)
	_synth_streams["save"] = _make_synth_wav(0.09, 190.0, 40.0, 0.7)
	_synth_streams["post"] = _make_bell_wav(0.38, 1280.0)
	_synth_streams["hit"] = _make_synth_wav(0.16, 85.0, 18.0, 0.95)
	_synth_streams["ui_click"] = _make_synth_wav(0.03, 520.0, 90.0, 0.25)


func _make_synth_wav(duration: float, freq: float, decay: float, noise_mix: float) -> AudioStreamWAV:
	var rate: int = 22050
	var count: int = int(duration * rate)
	var pcm := PackedByteArray()
	pcm.resize(count * 2)
	var rng := RandomNumberGenerator.new()
	rng.seed = int(freq * 100.0)
	for i in range(count):
		var t: float = float(i) / float(rate)
		var env: float = exp(-t * decay)
		var tone: float = sin(TAU * freq * t * (1.0 - t * 2.2))
		var nz: float = rng.randf_range(-1.0, 1.0)
		var s: float = clampf((tone * (1.0 - noise_mix) + nz * noise_mix) * env * 0.65, -1.0, 1.0)
		var iv: int = int(s * 32767.0)
		pcm[i * 2] = iv & 0xFF
		pcm[i * 2 + 1] = (iv >> 8) & 0xFF
	var wav := AudioStreamWAV.new()
	wav.format = AudioStreamWAV.FORMAT_16_BITS
	wav.mix_rate = rate
	wav.stereo = false
	wav.data = pcm
	return wav


func _make_bell_wav(duration: float, freq: float) -> AudioStreamWAV:
	var rate: int = 22050
	var count: int = int(duration * rate)
	var pcm := PackedByteArray()
	pcm.resize(count * 2)
	for i in range(count):
		var t: float = float(i) / float(rate)
		var env: float = exp(-t * 9.5)
		var s: float = clampf((sin(TAU * freq * t) * 0.65 + sin(TAU * freq * 2.71 * t) * 0.35) * env * 0.7, -1.0, 1.0)
		var iv: int = int(s * 32767.0)
		pcm[i * 2] = iv & 0xFF
		pcm[i * 2 + 1] = (iv >> 8) & 0xFF
	var wav := AudioStreamWAV.new()
	wav.format = AudioStreamWAV.FORMAT_16_BITS
	wav.mix_rate = rate
	wav.stereo = false
	wav.data = pcm
	return wav
