\js
this.createUniform("Signal", "u_signal", "float", 0.7);
this._light_mode = 1;

\default.vs
precision highp float;
attribute vec3 a_vertex;
uniform mat4 u_model;
uniform mat4 u_viewprojection;
varying vec3 v_pos;
void main() {
    vec4 world = u_model * vec4(a_vertex, 1.0);
    v_pos = world.xyz;
    gl_Position = u_viewprojection * world;
}

\color.fs
precision highp float;
uniform vec3 u_camera_eye;
uniform vec4 u_light_info;
uniform float u_signal;
varying vec3 v_pos;
#pragma event "fs_functions"
void main() {
    vec4 final_color = vec4(u_signal, 0.2, 0.1, 1.0);
    #pragma event "fs_final_pass"
    gl_FragColor = final_color;
}
