shader_type spatial;
render_mode cull_back, diffuse_burley, specular_schlick_ggx;

uniform vec3 base_color : source_color = vec3(0.12, 0.31, 0.55);
uniform vec3 trim_color : source_color = vec3(0.91, 0.95, 0.98);
uniform vec3 trim2_color : source_color = vec3(0.85, 0.20, 0.24);
// 0 = jersey, 1 = socks, 2 = pants, 3 = referee, 4 = linesman
uniform int u_kind = 0;
uniform float base_roughness : hint_range(0.1, 1.0) = 0.82;

varying vec2 v_rest;

float band(float v, float a, float b) {
	return step(a, v) * step(v, b);
}

void vertex() {
	// Baked in hockey_player.glb COLOR_0: r = |x|, g = y / 2.0 in rest pose
	v_rest = vec2(COLOR.r, COLOR.g * 2.0);
}

void fragment() {
	float ax = abs(v_rest.x);
	float y = v_rest.y;
	vec3 col = base_color;

	if (u_kind >= 3) {
		// On-ice officials: black & white vertical stripes + collar; referee (3) gets orange armbands
		float st = step(0.5, fract(ax * 9.0 + 0.25)) * step(ax, 0.30) + step(0.5, fract(y * 9.0)) * step(0.30, ax);
		float collar = step(1.46, y) * step(ax, 0.29) * step(0.03, ax);
		col = mix(col, trim_color, clamp(st + collar, 0.0, 1.0));
		if (u_kind == 3) {
			col = mix(col, trim2_color, band(ax, 0.30, 0.36));
		}
	} else if (u_kind == 0) {
		// Jersey: chest hem band, sleeve bands, and collar trim
		float t1 = band(y, 1.065, 1.115) * step(ax, 0.30) + band(ax, 0.435, 0.48) + step(1.475, y) * step(ax, 0.29) * step(0.04, ax);
		float t2 = band(y, 1.13, 1.15) * step(ax, 0.30) + band(ax, 0.495, 0.512);
		col = mix(mix(col, trim_color, clamp(t1, 0.0, 1.0)), trim2_color, clamp(t2, 0.0, 1.0));
	} else if (u_kind == 1) {
		// Socks: twin horizontal hoops
		col = mix(mix(col, trim_color, band(y, 0.34, 0.40)), trim2_color, band(y, 0.42, 0.445));
	} else {
		// Pants: leg cuff trim & outer seam stripe
		col = mix(col, trim_color, clamp(band(y, 0.645, 0.675) + band(ax, 0.175, 0.20) * step(0.70, y), 0.0, 1.0));
	}

	// Subtle fabric knit micro-variation
	float knit = sin(ax * 180.0) * sin(y * 180.0) * 0.015;
	ALBEDO = clamp(col + vec3(knit), vec3(0.0), vec3(1.0));
	ROUGHNESS = clamp(base_roughness - knit * 0.5, 0.25, 0.95);
	METALLIC = 0.02;
}
