\js
const base = 1 / 4;
const tuned = base + 0.5;
this.createUniform("Signal", "u_signal", "float", tuned);
this.render_state.cull_face = false;

\default.vs
precision highp float;
attribute vec3 a_vertex;
uniform mat4 u_model, u_viewprojection;
varying vec3 v_pos;
void main() {
    v_pos = (u_model * vec4(a_vertex, 1.0)).xyz;
    gl_Position = u_viewprojection * vec4(v_pos, 1.0);
}

\color.fs
precision highp float;
uniform float u_signal;
#pragma include "legacy-marker-utils.glsl:marker"
void main() {
    gl_FragColor = vec4(markerColor(u_signal), 1.0);
}

\picking.fs
precision highp float;
varying vec3 v_pos;
uniform vec4 u_material_color;
uniform float u_signal;
void main() {
    if (v_pos.x < u_signal - 0.5) discard;
    gl_FragColor = vec4(u_material_color.rgb, gl_FragCoord.z);
}

\picking.vs
precision highp float;
attribute vec3 a_vertex;
uniform mat4 u_model, u_viewprojection;
varying vec3 v_pos;
void main() {
    v_pos = (u_model * vec4(a_vertex, 1.0)).xyz;
    gl_Position = u_viewprojection * vec4(v_pos + vec3(0.15, 0.0, 0.0), 1.0);
}
