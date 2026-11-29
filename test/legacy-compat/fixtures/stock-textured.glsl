

\js
this.createSampler("Texture","u_texture");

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
uniform float u_time;
uniform vec4 u_viewport;
uniform float u_point_size;

//camera
uniform vec3 u_camera_eye;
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
uniform sampler2D u_texture;

//material
uniform vec4 u_material_color; //color and alpha
void main() {
	vec4 color = u_material_color * texture2D( u_texture, v_uvs );
#ifdef DRAW_BUFFERS
        gl_FragData[0] = color;
    #else
        gl_FragColor = color;
    #endif
}

