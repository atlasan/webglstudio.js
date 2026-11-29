\js
this.createUniform("Tint mix", "u_mix", "float", 0.25);
this.createUniform("Ink", "u_ink", "color", [0.8, 0.2, 0.4]);

\color.fs
precision highp float;
varying vec3 v_local_pos;
uniform vec3 u_ink;

void main() {
    gl_FragColor = vec4(u_ink * step(0.01, v_local_pos.z), 1.0);
}

\fx.fs
precision highp float;
varying vec2 v_coord;
uniform sampler2D u_texture;
uniform float u_mix;
uniform vec3 u_ink;
uniform float u_time;
uniform vec4 u_viewport;

void main() {
    vec4 paper = texture2D(u_texture, v_coord);
    gl_FragColor = vec4(mix(paper.rgb, u_ink, u_mix), paper.a);
}
