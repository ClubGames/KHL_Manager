class_name PlayerFigure
extends Node3D

## Rigged 3D hockey player / goalie figure built from assets/models/hockey_player.glb
## with club uniform shader, jersey numbers, procedural stick & C++ two-hand IK,
## FaceoffWait zero-drift pose hold, and 28m distance LOD.

const LOD_DIST_SQ: float = 28.0 * 28.0

static var _glb_scene: PackedScene = null
static var _kit_shader: Shader = null

var slot_index: int = 0
var is_goalie: bool = false
var hand_right: bool = false

var _rig_root: Node3D
var _lod_standin: MeshInstance3D
var _selection_ring: MeshInstance3D
var _stick_root: Node3D
var _stick_shaft: MeshInstance3D
var _stick_blade: MeshInstance3D
var _arm_l_vis: MeshInstance3D
var _arm_r_vis: MeshInstance3D
var _leg_l_pivot: Node3D
var _leg_r_pivot: Node3D
var _torso_pivot: Node3D

var _stride_phase: float = 0.0
var _faceoff_still_time: float = 0.0
var _faceoff_locked: bool = false
var _locked_anchor := Vector2.ZERO
var _body_capsules: PackedFloat32Array


func setup_figure(
	p_slot: int,
	p_goalie: bool,
	jersey_col: Color,
	trim_col: Color,
	trim2_col: Color,
	pants_col: Color,
	number_str: String,
	surname_str: String,
	shoot_hand: String
) -> void:
	slot_index = p_slot
	is_goalie = p_goalie
	hand_right = (shoot_hand.to_upper() == "R")

	if _glb_scene == null and ResourceLoader.exists("res://assets/models/hockey_player.glb"):
		var res: Resource = load("res://assets/models/hockey_player.glb")
		if res is PackedScene:
			_glb_scene = res
	if _kit_shader == null and ResourceLoader.exists("res://assets/shaders/kit_uniform.gdshader"):
		var sh: Resource = load("res://assets/shaders/kit_uniform.gdshader")
		if sh is Shader:
			_kit_shader = sh

	_rig_root = Node3D.new()
	_rig_root.name = "RigRoot"
	add_child(_rig_root)

	_torso_pivot = Node3D.new()
	_rig_root.add_child(_torso_pivot)

	var loaded_glb: bool = false
	if _glb_scene != null:
		var inst: Node = _glb_scene.instantiate()
		if inst is Node3D:
			(inst as Node3D).rotation.y = 0.0
			_torso_pivot.add_child(inst)
			_apply_kit_materials(inst, jersey_col, trim_col, trim2_col, pants_col)
			loaded_glb = true

	if not loaded_glb:
		_build_procedural_body(_torso_pivot, jersey_col, pants_col)

	_build_helmet_and_number(_torso_pivot, jersey_col, trim_col, number_str, surname_str)
	_build_legs_and_goalie_gear(_rig_root, pants_col, jersey_col, trim_col)
	_build_stick_and_arms(_rig_root, trim_col, jersey_col)
	_build_lod_and_ring(jersey_col, trim_col)
	_init_body_capsules()


func _apply_kit_materials(node: Node, jersey_col: Color, trim_col: Color, trim2_col: Color, pants_col: Color) -> void:
	if node is MeshInstance3D:
		var mi := node as MeshInstance3D
		if mi.mesh:
			for si in range(mi.mesh.get_surface_count()):
				var orig_mat: Material = mi.mesh.surface_get_material(si)
				var mname: String = orig_mat.resource_name if orig_mat else ""
				if mname == "Jersey" and _kit_shader:
					var sm := ShaderMaterial.new()
					sm.shader = _kit_shader
					sm.set_shader_parameter("base_color", jersey_col)
					sm.set_shader_parameter("trim_color", trim_col)
					sm.set_shader_parameter("trim2_color", trim2_col)
					sm.set_shader_parameter("u_kind", 0)
					mi.set_surface_override_material(si, sm)
				elif mname == "Pants" and _kit_shader:
					var sm_p := ShaderMaterial.new()
					sm_p.shader = _kit_shader
					sm_p.set_shader_parameter("base_color", pants_col)
					sm_p.set_shader_parameter("trim_color", trim_col)
					sm_p.set_shader_parameter("trim2_color", trim2_col)
					sm_p.set_shader_parameter("u_kind", 2)
					mi.set_surface_override_material(si, sm_p)
	for child: Node in node.get_children():
		_apply_kit_materials(child, jersey_col, trim_col, trim2_col, pants_col)


func _build_procedural_body(parent: Node3D, jersey_col: Color, pants_col: Color) -> void:
	var chest := MeshInstance3D.new()
	var cm := CapsuleMesh.new()
	cm.radius = 0.21
	cm.height = 0.72
	chest.mesh = cm
	chest.position = Vector3(0.0, 1.12, 0.0)
	var jmat := StandardMaterial3D.new()
	jmat.albedo_color = jersey_col
	jmat.roughness = 0.78
	chest.material_override = jmat
	parent.add_child(chest)

	var hips := MeshInstance3D.new()
	var hm := BoxMesh.new()
	hm.size = Vector3(0.38, 0.28, 0.26)
	hips.mesh = hm
	hips.position = Vector3(0.0, 0.74, 0.0)
	var pmat := StandardMaterial3D.new()
	pmat.albedo_color = pants_col
	hips.material_override = pmat
	parent.add_child(hips)


func _build_helmet_and_number(parent: Node3D, jersey_col: Color, trim_col: Color, number_str: String, surname_str: String) -> void:
	var helmet := MeshInstance3D.new()
	var sph := SphereMesh.new()
	sph.radius = 0.135
	sph.height = 0.26
	helmet.mesh = sph
	helmet.position = Vector3(0.0, 1.66, 0.02)
	var hmat := StandardMaterial3D.new()
	hmat.albedo_color = jersey_col.darkened(0.12)
	hmat.roughness = 0.28
	hmat.metallic = 0.15
	helmet.material_override = hmat
	parent.add_child(helmet)

	# Jersey back number + nameplate
	var num_lbl := Label3D.new()
	num_lbl.text = number_str
	num_lbl.font_size = 56
	num_lbl.pixel_size = 0.0042
	num_lbl.modulate = trim_col if jersey_col.get_luminance() < 0.55 else jersey_col.darkened(0.65)
	num_lbl.outline_modulate = Color.BLACK if jersey_col.get_luminance() < 0.55 else Color.WHITE
	num_lbl.outline_size = 8
	num_lbl.position = Vector3(0.0, 1.24, -0.21)
	num_lbl.rotation.y = PI
	parent.add_child(num_lbl)

	if not surname_str.is_empty():
		var name_lbl := Label3D.new()
		name_lbl.text = surname_str.to_upper()
		name_lbl.font_size = 24
		name_lbl.pixel_size = 0.0032
		name_lbl.modulate = num_lbl.modulate
		name_lbl.outline_size = 5
		name_lbl.position = Vector3(0.0, 1.42, -0.20)
		name_lbl.rotation.y = PI
		parent.add_child(name_lbl)


func _build_legs_and_goalie_gear(parent: Node3D, pants_col: Color, jersey_col: Color, trim_col: Color) -> void:
	_leg_l_pivot = Node3D.new()
	_leg_l_pivot.position = Vector3(0.11, 0.72, 0.0)
	parent.add_child(_leg_l_pivot)

	_leg_r_pivot = Node3D.new()
	_leg_r_pivot.position = Vector3(-0.11, 0.72, 0.0)
	parent.add_child(_leg_r_pivot)

	var blade_mat := StandardMaterial3D.new()
	blade_mat.albedo_color = Color("#dce6f2")
	blade_mat.metallic = 0.85
	blade_mat.roughness = 0.18

	var pad_mat := StandardMaterial3D.new()
	pad_mat.albedo_color = trim_col.lerp(Color.WHITE, 0.5)
	pad_mat.roughness = 0.45

	for idx in range(2):
		var piv: Node3D = _leg_l_pivot if idx == 0 else _leg_r_pivot
		var blade := MeshInstance3D.new()
		var bm := BoxMesh.new()
		bm.size = Vector3(0.012, 0.045, 0.29)
		blade.mesh = bm
		blade.position = Vector3(0.0, -0.695, 0.02)
		blade.material_override = blade_mat
		piv.add_child(blade)

		if is_goalie:
			var pad := MeshInstance3D.new()
			var pm := BoxMesh.new()
			pm.size = Vector3(0.24, 0.68, 0.16)
			pad.mesh = pm
			pad.position = Vector3(0.0, -0.34, 0.09)
			pad.material_override = pad_mat
			piv.add_child(pad)
		else:
			var shin := MeshInstance3D.new()
			var sm := CylinderMesh.new()
			sm.top_radius = 0.068
			sm.bottom_radius = 0.055
			sm.height = 0.42
			shin.mesh = sm
			shin.position = Vector3(0.0, -0.44, 0.0)
			var sock_mat := StandardMaterial3D.new()
			sock_mat.albedo_color = jersey_col if pants_col != jersey_col else trim_col
			shin.material_override = sock_mat
			piv.add_child(shin)


func _build_stick_and_arms(parent: Node3D, trim_col: Color, jersey_col: Color) -> void:
	_stick_root = Node3D.new()
	parent.add_child(_stick_root)

	var carbon_mat := StandardMaterial3D.new()
	carbon_mat.albedo_color = Color("#161b22")
	carbon_mat.roughness = 0.35
	carbon_mat.metallic = 0.25

	var tape_mat := StandardMaterial3D.new()
	tape_mat.albedo_color = Color("#f1f5f9")
	tape_mat.roughness = 0.88

	_stick_shaft = MeshInstance3D.new()
	var sh_box := BoxMesh.new()
	sh_box.size = Vector3(0.026, 0.018, 1.52)
	_stick_shaft.mesh = sh_box
	_stick_shaft.position = Vector3(0.0, 0.0, 0.76)
	_stick_shaft.material_override = carbon_mat
	_stick_root.add_child(_stick_shaft)

	_stick_blade = MeshInstance3D.new()
	var bl_box := BoxMesh.new()
	bl_box.size = Vector3(0.014, 0.075 if not is_goalie else 0.095, 0.27)
	_stick_blade.mesh = bl_box
	_stick_blade.position = Vector3(0.04 if hand_right else -0.04, -0.02, 1.54)
	_stick_blade.rotation.y = 0.22 if hand_right else -0.22
	_stick_blade.material_override = tape_mat
	_stick_root.add_child(_stick_blade)

	# Visual IK forearm/glove connectors driven by HockeyIKSolver
	var glove_mat := StandardMaterial3D.new()
	glove_mat.albedo_color = jersey_col.darkened(0.18).lerp(trim_col, 0.2)
	glove_mat.roughness = 0.65

	_arm_l_vis = _make_glove_mesh(glove_mat)
	_arm_r_vis = _make_glove_mesh(glove_mat)
	parent.add_child(_arm_l_vis)
	parent.add_child(_arm_r_vis)


func _make_glove_mesh(mat: Material) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var bm := BoxMesh.new()
	bm.size = Vector3(0.11, 0.11, 0.16)
	mi.mesh = bm
	mi.material_override = mat
	return mi


func _build_lod_and_ring(jersey_col: Color, trim_col: Color) -> void:
	_lod_standin = MeshInstance3D.new()
	var cap := CapsuleMesh.new()
	cap.radius = 0.24
	cap.height = 1.68
	cap.radial_segments = 8
	_lod_standin.mesh = cap
	_lod_standin.position = Vector3(0.0, 0.84, 0.0)
	var lmat := StandardMaterial3D.new()
	lmat.albedo_color = jersey_col
	_lod_standin.material_override = lmat
	_lod_standin.visible = false
	add_child(_lod_standin)

	_selection_ring = MeshInstance3D.new()
	var torus := TorusMesh.new()
	torus.inner_radius = 0.52
	torus.outer_radius = 0.64
	torus.rings = 16
	torus.ring_segments = 6
	_selection_ring.mesh = torus
	_selection_ring.position = Vector3(0.0, 0.015, 0.0)
	var rmat := StandardMaterial3D.new()
	rmat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	rmat.albedo_color = trim_col.lerp(Color("#FFD166"), 0.65)
	_selection_ring.material_override = rmat
	_selection_ring.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_selection_ring.visible = false
	add_child(_selection_ring)


func _init_body_capsules() -> void:
	# 3 core capsules (torso + both thighs) * 7 floats each = 21 floats
	_body_capsules = PackedFloat32Array([
		0.0, 0.82, 0.0, 0.0, 1.38, 0.0, 0.17,
		-0.11, 0.44, 0.02, -0.12, 0.82, 0.0, 0.085,
		0.11, 0.44, 0.02, 0.12, 0.82, 0.0, 0.085,
	])


func update_from_frame(
	world_pos: Vector3,
	vel_2d: Vector2,
	heading_rad: float,
	stop_phase: int,
	role: int,
	action_kind: int,
	action_timer: float,
	has_puck: bool,
	is_controlled: bool,
	cam_pos: Vector3,
	ik_solver: RefCounted,
	tracks: SkateTracks,
	dt: float
) -> void:
	_selection_ring.visible = is_controlled
	var speed: float = vel_2d.length()

	# FaceoffWait zero-drift pose hold (from docs/faceoff-performance-fix.md)
	if (stop_phase == 2 or stop_phase == 3) and speed <= 0.18 and action_kind == 0:
		if not _faceoff_locked:
			if _faceoff_still_time == 0.0:
				_locked_anchor = Vector2(world_pos.x, world_pos.z)
			if Vector2(world_pos.x, world_pos.z).distance_to(_locked_anchor) <= 0.025:
				_faceoff_still_time += dt
				if _faceoff_still_time >= 0.65:
					_faceoff_locked = true
			else:
				_locked_anchor = Vector2(world_pos.x, world_pos.z)
				_faceoff_still_time = 0.0
		if _faceoff_locked:
			return
	else:
		_faceoff_still_time = 0.0
		_faceoff_locked = false

	position = world_pos
	# Character +Z faces forward; convert rink heading (0 = +X, +PI/2 = +Z) -> Godot yaw
	rotation.y = PI * 0.5 - heading_rad

	# Distance LOD switch at 28 metres
	var dist_sq: float = cam_pos.distance_squared_to(world_pos)
	if dist_sq > LOD_DIST_SQ and not is_controlled:
		_rig_root.visible = false
		_lod_standin.visible = true
		return
	_rig_root.visible = true
	_lod_standin.visible = false

	# Procedural skating stride & body lean
	_stride_phase = fmod(_stride_phase + speed * dt * 1.95, TAU)
	var stride_amp: float = clampf(speed / 7.5, 0.0, 1.0)
	var crouch: float = 0.06 * stride_amp + (0.14 if (stop_phase >= 2 and role == 0) else 0.0)
	if is_goalie and action_kind == 6:
		crouch = 0.34 # Butterfly save drop!

	_torso_pivot.position.y = -crouch
	_torso_pivot.rotation.x = 0.14 * stride_amp + (0.28 if (stop_phase >= 2 and role == 0) else 0.04)

	var swing_l: float = sin(_stride_phase) * 0.42 * stride_amp
	var swing_r: float = sin(_stride_phase + PI) * 0.42 * stride_amp
	if is_goalie and action_kind == 6:
		_leg_l_pivot.rotation = Vector3(0.15, 0.0, 0.65)
		_leg_r_pivot.rotation = Vector3(0.15, 0.0, -0.65)
	else:
		_leg_l_pivot.rotation = Vector3(swing_l, 0.0, 0.05 * stride_amp)
		_leg_r_pivot.rotation = Vector3(swing_r, 0.0, -0.05 * stride_amp)

	# Record real steel blade cuts on the ice
	if tracks != null and speed > 0.35:
		var lift_l: bool = cos(_stride_phase) > 0.45 and stride_amp > 0.25
		var lift_r: bool = cos(_stride_phase + PI) > 0.45 and stride_amp > 0.25
		tracks.record_blade("%d_L" % slot_index, to_global(Vector3(0.12, 0.0, 0.0)), lift_l)
		tracks.record_blade("%d_R" % slot_index, to_global(Vector3(-0.12, 0.0, 0.0)), lift_r)

	# Solve coupled two-hand stick grip via C++ HockeyIKSolver!
	var side_sign: float = -1.0 if hand_right else 1.0
	var desired_top := Vector3(-0.18 * side_sign, 0.90 - crouch, 0.22)
	var desired_dir := Vector3(0.36 * side_sign, -0.60, 0.71)
	var gap: float = 0.38

	if stop_phase >= 2 and role == 0:
		# Low center faceoff draw stance
		desired_top = Vector3(-0.14 * side_sign, 0.74, 0.28)
		desired_dir = Vector3(0.22 * side_sign, -0.48, 0.84)
		gap = 0.46
	elif action_kind == 3: # Slap shot windup / follow-through
		var phase_u: float = clampf(action_timer / 0.48, 0.0, 1.0)
		var swing_z: float = -0.45 if phase_u > 0.5 else 0.85
		desired_top = Vector3(-0.20 * side_sign, 1.02, 0.18)
		desired_dir = Vector3(0.42 * side_sign, 0.15 if phase_u > 0.5 else -0.35, swing_z)
		gap = 0.48
	elif action_kind == 2 or action_kind == 1: # Wrist shot / Pass
		desired_dir = Vector3(0.28 * side_sign, -0.52, 0.88)
		gap = 0.42
	elif action_kind == 7: # Goal celebration (stick raised!)
		desired_top = Vector3(-0.22 * side_sign, 1.48, 0.18)
		desired_dir = Vector3(0.25 * side_sign, 0.75, 0.35)
		gap = 0.40
	elif has_puck:
		desired_dir.x += sin(_stride_phase * 2.0) * 0.08

	var sh_top := Vector3(-0.21 * side_sign, 1.34 - crouch, 0.02)
	var sh_low := Vector3(0.21 * side_sign, 1.34 - crouch, 0.02)
	var sol: PackedFloat32Array = ik_solver.solve_skater_grip(
		slot_index, desired_top, desired_dir, gap, 0.08, 1.52,
		sh_top, sh_low, 0.30, 0.28, _body_capsules, dt
	)
	if sol.size() >= 18:
		var top_h := Vector3(sol[0], sol[1], sol[2])
		var low_h := Vector3(sol[3], sol[4], sol[5])
		var st_base := Vector3(sol[6], sol[7], sol[8])
		var st_dir := Vector3(sol[9], sol[10], sol[11]).normalized()
		_stick_root.position = st_base
		if st_dir.length_squared() > 0.1:
			var up_ref: Vector3 = Vector3.UP if absf(st_dir.dot(Vector3.UP)) < 0.95 else Vector3.RIGHT
			_stick_root.look_at(to_global(st_base + st_dir), up_ref)
			# look_at aligns -Z; flip 180 deg around Y so +Z shaft points along st_dir
			_stick_root.rotate_object_local(Vector3.UP, PI)
		_arm_l_vis.position = low_h if side_sign > 0.0 else top_h
		_arm_r_vis.position = top_h if side_sign > 0.0 else low_h
