\js
this.createUniform("Signal", "u_signal", "float", 0.75);
this._light_mode = 1;

\default.vs
precision highp float;
attribute vec3 a_vertex, a_normal;
attribute vec2 a_coord;
uniform mat4 u_model, u_normal_model, u_viewprojection;
varying vec3 v_pos, v_normal;
varying vec2 v_uvs;
void main() {
    v_pos = (u_model * vec4(a_vertex, 1.0)).xyz;
    v_normal = normalize((u_normal_model * vec4(a_normal, 0.0)).xyz);
    v_uvs = a_coord;
    gl_Position = u_viewprojection * vec4(v_pos, 1.0);
}

\color.fs
precision highp float;
uniform vec3 u_camera_eye;
uniform vec4 u_material_color;
uniform float u_signal;
varying vec3 v_pos, v_normal;
varying vec2 v_uvs;
#pragma snippet "input"
#pragma snippet "surface"
#pragma snippet "light_structs"
#pragma shaderblock "applyIrradiance"
void main() {
    Input data = getInput();
    SurfaceOutput surface = getSurfaceOutput();
    FinalLight light;
    light.Ambient = vec3(0.0);
    applyIrradiance(data, surface, light);
    gl_FragColor = vec4(u_signal * light.Ambient, 1.0);
}
