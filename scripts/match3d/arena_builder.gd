class_name ArenaBuilder
extends RefCounted

## Builds the 3D IIHF 60x30m rounded-board arena, goals, benches, jumbotron,
## lighting, WorldEnvironment, and 1-draw-call MultiMesh spectators.

const RINK_L: float = 60.0
const RINK_W: float = 30.0
const CORNER_R: float = 8.5


static func to_world(rx: float, ry: float, h: float = 0.0) -> Vector3:
	return Vector3(rx - 30.0, h, ry - 15.0)


static func build_arena(root: Node3D, home_team: Dictionary, away_team: Dictionary, quality: String) -> Dictionary:
	var arena_node := Node3D.new()
	arena_node.name = "HockeyArena"
	root.add_child(arena_node)

	var home_col := Color.from_string(str(home_team.get("primaryColor", "#1F4E8C")), Color("#1F4E8C"))
	var away_col := Color.from_string(str(away_team.get("primaryColor", "#C8102E")), Color("#C8102E"))

	# 1. Ice Sheet with custom KHL markings shader
	var ice_mi := MeshInstance3D.new()
	ice_mi.name = "IceSurface"
	var ice_plane := PlaneMesh.new()
	ice_plane.size = Vector2(RINK_L, RINK_W)
	ice_plane.subdivide_width = 24
	ice_plane.subdivide_depth = 12
	ice_mi.mesh = ice_plane

	var ice_mat := ShaderMaterial.new()
	var sh: Resource = load("res://assets/shaders/ice_surface.gdshader")
	if sh is Shader:
		ice_mat.shader = sh
		ice_mat.set_shader_parameter("center_club_col", home_col)
		ice_mat.set_shader_parameter("base_roughness", 0.11 if quality != "standard" else 0.17)
	ice_mi.material_override = ice_mat
	arena_node.add_child(ice_mi)

	# Dark concrete sub-floor surrounding the rounded rink
	var floor_mi := MeshInstance3D.new()
	var floor_plane := PlaneMesh.new()
	floor_plane.size = Vector2(96.0, 66.0)
	floor_mi.mesh = floor_plane
	floor_mi.position = Vector3(0.0, -0.02, 0.0)
	var floor_mat := StandardMaterial3D.new()
	floor_mat.albedo_color = Color("#08111c")
	floor_mat.roughness = 0.92
	floor_mi.material_override = floor_mat
	arena_node.add_child(floor_mi)

	# 2. Extruded IIHF Rounded Dasher Boards + Kickplate + Cap Rail + Tempered Glass
	var perimeter: PackedVector2Array = _sample_rink_perimeter(96)
	arena_node.add_child(_build_wall_strip(perimeter, 0.0, 0.18, Color("#E5B53A"), 0.55, false)) # Yellow kickplate
	arena_node.add_child(_build_wall_strip(perimeter, 0.18, 1.02, Color("#F2F6FA"), 0.48, false)) # White dasher
	arena_node.add_child(_build_wall_strip(perimeter, 1.02, 1.08, Color("#C81D25"), 0.40, false)) # Red cap rail
	arena_node.add_child(_build_wall_strip(perimeter, 1.08, 2.55, Color(0.76, 0.89, 0.98, 0.18), 0.08, true)) # Glass

	# 3. Two Regulation Hockey Nets (x = -26.0 and x = +26.0)
	arena_node.add_child(_build_goal_net(-26.0, 1.0))
	arena_node.add_child(_build_goal_net(26.0, -1.0))

	# 4. Player Benches & Penalty Boxes
	_build_benches_and_boxes(arena_node, home_col, away_col)

	# 5. Overhead Center Jumbotron
	_build_jumbotron(arena_node, home_col, away_col)

	# 6. Bowl Stands & Single-Draw-Call MultiMesh Spectators
	_build_stands_and_crowd(arena_node, home_col, away_col, quality)

	# 7. Arena Lighting & WorldEnvironment
	var env_info: Dictionary = _build_lighting_and_env(arena_node, quality)
	return env_info


static func _sample_rink_perimeter(segments: int) -> PackedVector2Array:
	var pts := PackedVector2Array()
	var hx: float = RINK_L * 0.5 - CORNER_R # 21.5
	var hz: float = RINK_W * 0.5 - CORNER_R # 6.5
	var corners: Array[Vector2] = [
		Vector2(hx, hz),
		Vector2(-hx, hz),
		Vector2(-hx, -hz),
		Vector2(hx, -hz),
	]
	var quarter: int = maxi(6, int(segments / 4))
	for ci in range(4):
		var c: Vector2 = corners[ci]
		var a0: float = float(ci) * (PI * 0.5)
		for s in range(quarter):
			var ang: float = a0 + (float(s) / float(quarter)) * (PI * 0.5)
			pts.append(c + Vector2(cos(ang), sin(ang)) * CORNER_R)
	pts.append(pts[0])
	return pts


static func _build_wall_strip(pts: PackedVector2Array, y0: float, y1: float, col: Color, rough: float, transparent: bool) -> MeshInstance3D:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	for i in range(pts.size() - 1):
		var p0: Vector2 = pts[i]
		var p1: Vector2 = pts[i + 1]
		var n2: Vector2 = -(p0 + p1).normalized()
		var n := Vector3(n2.x, 0.0, n2.y)
		var v00 := Vector3(p0.x, y0, p0.y)
		var v10 := Vector3(p1.x, y0, p1.y)
		var v01 := Vector3(p0.x, y1, p0.y)
		var v11 := Vector3(p1.x, y1, p1.y)
		st.set_normal(n); st.add_vertex(v00)
		st.set_normal(n); st.add_vertex(v10)
		st.set_normal(n); st.add_vertex(v11)
		st.set_normal(n); st.add_vertex(v00)
		st.set_normal(n); st.add_vertex(v11)
		st.set_normal(n); st.add_vertex(v01)

	var mi := MeshInstance3D.new()
	mi.mesh = st.commit()
	var mat := StandardMaterial3D.new()
	mat.albedo_color = col
	mat.roughness = rough
	mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	if transparent:
		mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		mat.metallic = 0.25
	mi.material_override = mat
	if transparent:
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return mi


static func _build_goal_net(goal_x: float, open_dir: float) -> Node3D:
	var g := Node3D.new()
	g.position = Vector3(goal_x, 0.0, 0.0)

	var red_mat := StandardMaterial3D.new()
	red_mat.albedo_color = Color("#D61F2C")
	red_mat.metallic = 0.35
	red_mat.roughness = 0.32

	var net_mat := StandardMaterial3D.new()
	net_mat.albedo_color = Color(0.93, 0.96, 1.0, 0.42)
	net_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	net_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	net_mat.roughness = 0.85

	# Left & Right goal posts (z = +-0.915, height = 1.22)
	for side_z: float in [-0.915, 0.915]:
		var post := MeshInstance3D.new()
		var cyl := CylinderMesh.new()
		cyl.top_radius = 0.028
		cyl.bottom_radius = 0.028
		cyl.height = 1.22
		post.mesh = cyl
		post.position = Vector3(0.0, 0.61, side_z)
		post.material_override = red_mat
		g.add_child(post)

	# Crossbar
	var bar := MeshInstance3D.new()
	var bar_cyl := CylinderMesh.new()
	bar_cyl.top_radius = 0.028
	bar_cyl.bottom_radius = 0.028
	bar_cyl.height = 1.86
	bar.mesh = bar_cyl
	bar.rotation.x = PI * 0.5
	bar.position = Vector3(0.0, 1.22, 0.0)
	bar.material_override = red_mat
	g.add_child(bar)

	# Netting cage box behind goal line
	var depth: float = 1.05
	var net_box := MeshInstance3D.new()
	var bm := BoxMesh.new()
	bm.size = Vector3(depth, 1.20, 1.80)
	net_box.mesh = bm
	net_box.position = Vector3(-open_dir * (depth * 0.5 + 0.02), 0.60, 0.0)
	net_box.material_override = net_mat
	net_box.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	g.add_child(net_box)
	return g


static func _build_benches_and_boxes(parent: Node3D, home_col: Color, away_col: Color) -> void:
	var bench_specs: Array = [
		[Vector3(-6.5, 0.25, -15.8), Vector3(8.5, 0.5, 1.2), home_col],
		[Vector3(6.5, 0.25, -15.8), Vector3(8.5, 0.5, 1.2), away_col],
		[Vector3(-3.5, 0.25, 15.8), Vector3(4.2, 0.5, 1.1), Color("#1b2838")],
		[Vector3(3.5, 0.25, 15.8), Vector3(4.2, 0.5, 1.1), Color("#1b2838")],
	]
	for spec: Array in bench_specs:
		var mi := MeshInstance3D.new()
		var bm := BoxMesh.new()
		bm.size = spec[1]
		mi.mesh = bm
		mi.position = spec[0]
		var mat := StandardMaterial3D.new()
		mat.albedo_color = spec[2]
		mat.roughness = 0.72
		mi.material_override = mat
		parent.add_child(mi)


static func _build_jumbotron(parent: Node3D, home_col: Color, away_col: Color) -> void:
	var jumbo := MeshInstance3D.new()
	var bm := BoxMesh.new()
	bm.size = Vector3(6.8, 2.8, 4.4)
	jumbo.mesh = bm
	jumbo.position = Vector3(0.0, 13.5, 0.0)
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color("#0c1624")
	mat.emission_enabled = true
	mat.emission = home_col.lerp(away_col, 0.5) * 0.35
	mat.roughness = 0.35
	jumbo.material_override = mat
	jumbo.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(jumbo)


static func _build_stands_and_crowd(parent: Node3D, home_col: Color, away_col: Color, quality: String) -> void:
	# Tiered dark bowl steps around the rink
	var tier_mat := StandardMaterial3D.new()
	tier_mat.albedo_color = Color("#101b2b")
	tier_mat.roughness = 0.90

	for row in range(6):
		var dist_z: float = 17.8 + float(row) * 1.65
		var y_h: float = 0.8 + float(row) * 0.95
		for sign_z: float in [-1.0, 1.0]:
			var stand := MeshInstance3D.new()
			var bm := BoxMesh.new()
			bm.size = Vector3(58.0, 0.9, 1.55)
			stand.mesh = bm
			stand.position = Vector3(0.0, y_h * 0.5, sign_z * dist_z)
			stand.material_override = tier_mat
			stand.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			parent.add_child(stand)

	# Single-draw-call MultiMeshInstance3D crowd!
	var fan_count: int = 480 if quality == "standard" else (1100 if quality == "high" else 1800)
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	var fan_mesh := CapsuleMesh.new()
	fan_mesh.radius = 0.22
	fan_mesh.height = 0.78
	fan_mesh.radial_segments = 6
	fan_mesh.rings = 2
	var fan_mat := StandardMaterial3D.new()
	fan_mat.vertex_color_use_as_albedo = true
	fan_mat.roughness = 0.85
	fan_mesh.material = fan_mat
	mm.mesh = fan_mesh
	mm.instance_count = fan_count

	var rng := RandomNumberGenerator.new()
	rng.seed = 202627
	var neutral_cols: Array[Color] = [Color("#1e293b"), Color("#334155"), Color("#e2e8f0")]

	for i in range(fan_count):
		var row: int = i % 6
		var side_sign: float = -1.0 if (i % 2 == 0) else 1.0
		var fx: float = rng.randf_range(-27.5, 27.5)
		var fz: float = side_sign * (17.7 + float(row) * 1.65 + rng.randf_range(-0.25, 0.25))
		var fy: float = 0.95 + float(row) * 0.95
		var basis := Basis.from_euler(Vector3(0.0, PI if side_sign < 0.0 else 0.0, 0.0))
		mm.set_instance_transform(i, Transform3D(basis, Vector3(fx, fy, fz)))

		var r_pick: float = rng.randf()
		var c: Color = home_col if r_pick < 0.52 else (away_col if r_pick < 0.68 else neutral_cols[i % neutral_cols.size()])
		mm.set_instance_color(i, c.lightened(rng.randf_range(-0.08, 0.12)))

	var mmi := MultiMeshInstance3D.new()
	mmi.name = "ArenaCrowdMultiMesh"
	mmi.multimesh = mm
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(mmi)


static func _build_lighting_and_env(parent: Node3D, quality: String) -> Dictionary:
	var dir_light := DirectionalLight3D.new()
	dir_light.name = "ArenaKeyLight"
	dir_light.light_color = Color(0.96, 0.98, 1.0)
	dir_light.light_energy = 1.35
	dir_light.rotation_degrees = Vector3(-58.0, 26.0, 0.0)
	dir_light.shadow_enabled = true
	dir_light.shadow_bias = 0.03
	dir_light.directional_shadow_max_distance = 72.0 if quality != "standard" else 48.0
	parent.add_child(dir_light)

	# Soft stadium bounce fills (no shadow cost)
	for lx: float in [-18.0, 18.0]:
		var omni := OmniLight3D.new()
		omni.position = Vector3(lx, 14.0, 0.0)
		omni.light_color = Color(0.88, 0.94, 1.0)
		omni.light_energy = 1.6
		omni.omni_range = 42.0
		omni.shadow_enabled = false
		parent.add_child(omni)

	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color("#07111d")
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.66, 0.75, 0.88)
	env.ambient_light_energy = 0.72
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	env.ssr_enabled = (quality == "ultra")
	env.glow_enabled = (quality != "standard")
	env.glow_intensity = 0.35

	var we := WorldEnvironment.new()
	we.environment = env
	parent.add_child(we)

	return {"light": dir_light, "env": env}
