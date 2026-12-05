class_name SkateTracks
extends MeshInstance3D

## Single-draw-call ring buffer of skate blade cuts on the ice (ported from src/components/skateTracks.ts).

const MAX_SEGMENTS: int = 3000

var _p0 := PackedVector3Array()
var _p1 := PackedVector3Array()
var _head: int = 0
var _count: int = 0
var _last_foot: Dictionary = {}
var _dirty: bool = false
var _im: ImmediateMesh


func _ready() -> void:
	_p0.resize(MAX_SEGMENTS)
	_p1.resize(MAX_SEGMENTS)
	_im = ImmediateMesh.new()
	mesh = _im
	cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF

	var mat := StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.albedo_color = Color(0.96, 0.99, 1.0, 0.34)
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material_override = mat


func clear_tracks() -> void:
	_head = 0
	_count = 0
	_last_foot.clear()
	_im.clear_surfaces()
	_dirty = false


func record_blade(key: String, world_pos: Vector3, lifted: bool) -> void:
	if lifted or absf(world_pos.x) > 29.2 or absf(world_pos.z) > 14.2:
		_last_foot.erase(key)
		return
	var on_ice := Vector3(world_pos.x, 0.005, world_pos.z)
	if _last_foot.has(key):
		var prev: Vector3 = _last_foot[key]
		var d: float = prev.distance_to(on_ice)
		if d >= 0.08 and d <= 0.95:
			_p0[_head] = prev
			_p1[_head] = on_ice
			_head = (_head + 1) % MAX_SEGMENTS
			_count = mini(MAX_SEGMENTS, _count + 1)
			_dirty = true
			_last_foot[key] = on_ice
		elif d > 0.95:
			# Teleport / shift change / rewind: break segment without connecting line
			_last_foot[key] = on_ice
	else:
		_last_foot[key] = on_ice


func flush_mesh() -> void:
	if not _dirty or _count == 0:
		return
	_dirty = false
	_im.clear_surfaces()
	_im.surface_begin(Mesh.PRIMITIVE_LINES)
	for i in range(_count):
		_im.surface_add_vertex(_p0[i])
		_im.surface_add_vertex(_p1[i])
	_im.surface_end()
