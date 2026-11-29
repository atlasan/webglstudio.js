precision highp float;
varying vec2 v_coord;
uniform sampler2D in_texture;
uniform float time;
uniform vec4 texSize;
uniform float u_value, amount;
uniform vec4 u_color;

void main() {
	vec4 tile = texture2D(in_texture, v_coord);
	gl_FragColor = vec4(tile.r + amount, texSize.y / 64.0, tile.b * u_value, u_color.a);
}
