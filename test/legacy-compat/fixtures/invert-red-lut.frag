precision highp float;
varying vec2 v_coord;
void main() {
	vec2 pixel = floor(v_coord * 512.0);
	vec2 atlas = vec2(pixel.x, 511.0 - pixel.y);
	vec2 tile = floor(atlas / 64.0);
	vec2 rg = mod(atlas, 64.0) / 63.0;
	gl_FragColor = vec4(1.0 - rg.x, rg.y, (tile.x + tile.y * 8.0) / 63.0, 1.0);
}
