\js
this.createUniform("Signal", "u_signal", "float", 0.7);
this.createUniform("Point size", "u_point_size", "float", 0.15);

\default.vs
precision highp float;
attribute vec3 a_vertex;
uniform mat4 u_model;
uniform mat4 u_viewprojection;
uniform vec4 u_viewport;
uniform vec3 u_camera_perspective;
uniform float u_point_size;
#pragma shaderblock "pointparticles"
#pragma event "vs_attributes"
void main() {
    gl_Position = u_viewprojection * u_model * vec4(a_vertex, 1.0);
    gl_PointSize = u_point_size;
    #pragma event "vs_final"
}

\color.fs
precision highp float;
uniform float u_signal;
void main() {
    if (length(gl_PointCoord - 0.5) > 0.45) discard;
    gl_FragColor = vec4(u_signal, 0.4, 0.1, 1.0);
}
