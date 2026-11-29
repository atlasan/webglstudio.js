

\js
//define exported uniforms from the shader (name, uniform, widget)
this.createUniform("ground_color","u_ground_color","color",[0.5,0.5,0.5]);
this.render_state.cull_face = false;
this.render_state.depth_test = false;
this.flags.ignore_lights = true;
this.flags.ignore_frustum = true;

\color.vs

precision mediump float;
attribute vec3 a_vertex;
attribute vec3 a_normal;
attribute vec2 a_coord;

//varyings
varying vec3 v_pos;
varying vec3 v_normal;
varying vec2 v_uvs;

//matrices
uniform mat4 u_model;
uniform mat4 u_normal_model;
uniform mat4 u_view;
uniform mat4 u_viewprojection;

//globals
uniform vec3 u_camera_eye;
uniform float u_time;
uniform vec4 u_viewport;
uniform float u_point_size;

void main() {
	
	vec4 vertex4 = vec4(a_vertex,1.0);
	v_normal = a_normal;
	v_uvs = a_coord;
	
	//vertex
	v_pos = (u_model * vertex4).xyz;
	//normal
	v_normal = (u_normal_model * vec4(v_normal,0.0)).xyz;
	gl_Position = u_viewprojection * vec4(v_pos,1.0);
}

\color.fs

#ifdef DRAW_BUFFERS
	#extension GL_EXT_draw_buffers : require 
#endif
precision mediump float;
//varyings
varying vec3 v_pos;
varying vec3 v_normal;
varying vec2 v_uvs;
//globals
uniform vec3 u_camera_eye;
uniform vec4 u_clipping_plane;
uniform float u_time;
uniform vec3 u_background_color;
uniform vec3 u_ambient_light;

//material
uniform vec4 u_material_color; //color and alpha
uniform vec3 u_ground_color; //color and alpha

void main() {
	vec3 N = normalize( v_normal );
	vec4 color = u_material_color;
	vec3 fog_color = vec3(1.0);
	if(N.y < 0.0)
		color.xyz = u_ground_color * (1.0 - abs(N.y));
	else
		color.xyz = mix( color.xyz, fog_color, 1.0 - N.y );
	#ifdef DRAW_BUFFERS
		gl_FragData[0] = color;
	#else
		gl_FragColor = color;
	#endif
}

