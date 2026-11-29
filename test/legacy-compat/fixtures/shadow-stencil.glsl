\js
this.createUniform("Cutout", "u_shadow_cutout", "float", 0.25);
this.createUniform("Shadow shift", "u_shadow_shift", "float", 0);
this.render_state.cull_face = false;

\color.fs
precision mediump float;
void main() {
	gl_FragColor = vec4(0.85, 0.6, 0.25, 1.0);
}

\shadow.vs
precision mediump float;
attribute vec3 a_vertex;
attribute vec2 a_coord;
uniform mat4 u_model;
uniform mat4 u_viewprojection;
uniform float u_shadow_shift;
varying vec2 v_uvs;
void main() {
	v_uvs = a_coord;
	gl_Position = u_viewprojection * u_model * vec4(a_vertex + vec3(u_shadow_shift, 0.0, 0.0), 1.0);
}

\shadow.fs
precision mediump float;
varying vec2 v_uvs;
uniform float u_shadow_cutout;
#pragma snippet "PackDepth32"
void main() {
	if (v_uvs.x < u_shadow_cutout) discard;
	gl_FragColor = PackDepth32(gl_FragCoord.z);
}
