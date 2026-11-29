\js
this.createUniform("Shadow floor", "u_shadow_floor", "float", 0.125);
this.createUniform("Shadow offset", "u_shadow_offset", "float", 0);
this._light_mode = 1;

\default.vs
precision mediump float;
attribute vec3 a_vertex;
uniform mat4 u_model;
uniform mat4 u_viewprojection;
uniform float u_shadow_offset;
varying vec3 v_pos;
#pragma shaderblock "testShadow"
void main() {
	v_pos = (u_model * vec4(a_vertex, 1.0)).xyz;
	applyLight(v_pos + vec3(u_shadow_offset, 0.0, 0.0));
	gl_Position = u_viewprojection * vec4(v_pos, 1.0);
}

\color.fs
precision mediump float;
varying vec3 v_pos;
uniform float u_shadow_floor;
#pragma snippet "light_structs"
#pragma shaderblock "testShadow"
void main() {
	float brightness = mix(u_shadow_floor, 0.75, testShadow(getLight()));
	gl_FragColor = vec4(vec3(brightness), 1.0);
}
