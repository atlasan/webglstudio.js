\js
this.createUniform("Reflectivity", "u_reflectivity", "float", 1);
this._light_mode = 1;

\default.vs
precision mediump float;
attribute vec3 a_vertex;
attribute vec3 a_normal;
attribute vec2 a_coord;
uniform mat4 u_model;
uniform mat4 u_normal_model;
uniform mat4 u_viewprojection;
varying vec3 v_pos, v_normal;
varying vec2 v_uvs;
void main() {
	v_pos = (u_model * vec4(a_vertex, 1.0)).xyz;
	v_normal = normalize((u_normal_model * vec4(a_normal, 0.0)).xyz);
	v_uvs = a_coord;
	gl_Position = u_viewprojection * vec4(v_pos, 1.0);
}

\color.fs
precision mediump float;
varying vec3 v_pos, v_normal;
varying vec2 v_uvs;
uniform vec4 u_material_color;
uniform float u_reflectivity;
uniform vec3 u_camera_eye;
uniform mat4 u_view;
uniform vec4 u_viewport;
uniform vec4 u_background_color;
#pragma snippet "input"
#pragma snippet "surface"
#pragma shaderblock "lastPass"
#pragma shaderblock "applyReflection"
void main() {
	Input data = getInput();
	SurfaceOutput surface = getSurfaceOutput();
	surface.Reflectivity = u_reflectivity;
	gl_FragColor = applyReflection(data, surface, u_material_color);
}
