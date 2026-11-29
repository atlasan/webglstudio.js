\js
this.createUniform("Signal", "u_signal", "float", 0.50);
this._light_mode = 1;

\default.vs
precision highp float;
attribute vec3 a_vertex;
uniform mat4 u_model, u_viewprojection;
varying vec3 v_pos;
#pragma shaderblock "testShadow2D_hard"
#pragma shaderblock "testShadow2D_soft"
void main() {
    v_pos = (u_model * vec4(a_vertex, 1.0)).xyz;
    applyLight(v_pos);
    gl_Position = u_viewprojection * vec4(v_pos, 1.0);
}

\color.fs
precision highp float;
varying vec3 v_pos;
uniform float u_signal;
#pragma shaderblock "testShadow2D_hard"
#pragma shaderblock "testShadow2D_soft"
void main() {
    Light light = getLight();
    float hard = testShadow2D_hard(light);
    float soft = testShadow2D_soft(light);
    gl_FragColor = vec4(mix(u_signal, 0.875, hard), mix(u_signal, 0.875, soft), 0.125, 1.0);
}
