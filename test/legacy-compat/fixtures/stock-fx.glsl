
\fx.fs
	precision highp float;
	
	uniform float u_time;
	uniform vec4 u_viewport;
	uniform sampler2D u_texture;
	varying vec2 v_coord;
	void main() {
		gl_FragColor = texture2D( u_texture, v_coord );
	}
