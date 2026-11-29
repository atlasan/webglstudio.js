\js
this.createUniform("Glaze red", "u_glaze", "float", 0.22);
this.createSampler("Weave", "u_weave", null, "fixtures/painted-tiles.png");

\color.vs
precision mediump float;
attribute vec3 a_vertex;
attribute vec3 a_normal;
uniform mat4 u_model;
uniform mat4 u_normal_model;
uniform mat4 u_viewprojection;
varying vec3 v_normal;

void main() {
    v_normal = (u_normal_model * vec4(a_normal, 0.0)).xyz;
    gl_Position = u_viewprojection * u_model * vec4(a_vertex, 1.0);
}

\color.fs
precision mediump float;
uniform sampler2D u_weave;
uniform float u_glaze;
uniform vec4 u_viewport;
uniform vec4 u_material_color;
varying vec3 v_normal;

void main() {
    vec2 screenUV = (gl_FragCoord.xy - u_viewport.xy) / u_viewport.zw;
    vec2 weaveUV = vec2(screenUV.x < 0.5 ? 0.25 : 0.75, 0.25);
    vec4 weave = texture2D(u_weave, weaveUV);
    float face = abs(normalize(v_normal).z);
    gl_FragColor = vec4(u_glaze, weave.g, weave.b, weave.a) * vec4(vec3(face), 1.0) * u_material_color;
}
