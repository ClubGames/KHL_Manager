shader_type spatial;
render_mode cull_back, diffuse_burley, specular_schlick_ggx;

uniform vec3 ice_tint : source_color = vec3(0.90, 0.95, 0.99);
uniform vec3 red_line_col : source_color = vec3(0.80, 0.14, 0.18);
uniform vec3 blue_line_col : source_color = vec3(0.10, 0.34, 0.72);
uniform vec3 crease_col : source_color = vec3(0.56, 0.80, 0.96);
uniform vec3 center_club_col : source_color = vec3(0.12, 0.31, 0.55);
uniform float base_roughness : hint_range(0.03, 0.5) = 0.13;

float aa_band(float coord, float center, float half_w) {
	float d = abs(coord - center);
	return 1.0 - smoothstep(half_w - 0.02, half_w + 0.02, d);
}

float aa_ring(vec2 p, vec2 c, float radius, float half_w) {
	float d = abs(length(p - c) - radius);
	return 1.0 - smoothstep(half_w - 0.02, half_w + 0.02, d);
}

float aa_disc(vec2 p, vec2 c, float radius) {
	return 1.0 - smoothstep(radius - 0.02, radius + 0.02, length(p - c));
}

void fragment() {
	// UV maps [0..1] -> Rink metres [0..60] x [0..30]
	vec2 m = UV * vec2(60.0, 30.0);

	// Rounded corner mask (R = 8.5m)
	vec2 cc = clamp(m, vec2(8.5), vec2(51.5, 21.5));
	if (length(m - cc) > 8.55) {
		discard;
	}

	// Subtle Zamboni pass bands along the length of the rink
	float zamboni = sin(m.y * 2.094) * 0.012;
	vec3 paint = ice_tint + vec3(zamboni);

	// Goal creases (semicircles R = 1.83m in front of x = 4.0 and x = 56.0)
	if (m.x >= 4.0 && length(m - vec2(4.0, 15.0)) <= 1.83) {
		paint = mix(paint, crease_col, 0.68);
	}
	if (m.x <= 56.0 && length(m - vec2(56.0, 15.0)) <= 1.83) {
		paint = mix(paint, crease_col, 0.68);
	}
	if (m.x >= 4.0) {
		paint = mix(paint, red_line_col, aa_ring(m, vec2(4.0, 15.0), 1.83, 0.025) * 0.85);
	}
	if (m.x <= 56.0) {
		paint = mix(paint, red_line_col, aa_ring(m, vec2(56.0, 15.0), 1.83, 0.025) * 0.85);
	}

	// Center club emblem ring + circle (R = 4.5m)
	paint = mix(paint, center_club_col, aa_disc(m, vec2(30.0, 15.0), 1.9) * 0.22);
	paint = mix(paint, blue_line_col, aa_ring(m, vec2(30.0, 15.0), 4.5, 0.03) * 0.85);

	// Red center line & goal lines, Blue zone lines
	paint = mix(paint, red_line_col, aa_band(m.x, 30.0, 0.15) * 0.82);
	paint = mix(paint, blue_line_col, aa_band(m.x, 22.86, 0.15) * 0.85);
	paint = mix(paint, blue_line_col, aa_band(m.x, 37.14, 0.15) * 0.85);
	paint = mix(paint, red_line_col, aa_band(m.x, 4.0, 0.035) * 0.88);
	paint = mix(paint, red_line_col, aa_band(m.x, 56.0, 0.035) * 0.88);

	// 4 End-zone faceoff circles (R = 4.5m) + 8 faceoff dots + center dot
	vec2 end_dots[4] = vec2[4](
		vec2(10.0, 8.0), vec2(10.0, 22.0),
		vec2(50.0, 8.0), vec2(50.0, 22.0)
	);
	for (int i = 0; i < 4; i++) {
		paint = mix(paint, red_line_col, aa_ring(m, end_dots[i], 4.5, 0.03) * 0.82);
		paint = mix(paint, red_line_col, aa_disc(m, end_dots[i], 0.30) * 0.88);
	}
	vec2 nz_dots[4] = vec2[4](
		vec2(20.0, 8.0), vec2(20.0, 22.0),
		vec2(40.0, 8.0), vec2(40.0, 22.0)
	);
	for (int i = 0; i < 4; i++) {
		paint = mix(paint, red_line_col, aa_disc(m, nz_dots[i], 0.30) * 0.88);
	}
	paint = mix(paint, blue_line_col, aa_disc(m, vec2(30.0, 15.0), 0.22) * 0.92);

	// Clear ice coat over the painted markings
	float slot_wear = exp(-pow((m.y - 15.0) / 8.5, 2.0)) * 0.05;
	ALBEDO = mix(paint, ice_tint, 0.16);
	ROUGHNESS = clamp(base_roughness + slot_wear - zamboni * 0.4, 0.05, 0.42);
	METALLIC = 0.06;
	SPECULAR = 0.65;
}
