

\js
//define exported uniforms from the shader (name, uniform, widget)
this.createSampler("Texture","u_texture",{ missing:'white' });
this.createSampler("Spec. Texture","u_specular_texture");
this.createSampler("Normal Texture","u_normal_texture",{ missing:'normal' });
this._light_mode = 1;

\default.vs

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

#pragma shaderblock "light"
#pragma shaderblock "morphing"
#pragma shaderblock "skinning"

//camera
uniform vec3 u_camera_eye;
void main() {
	
	vec4 vertex4 = vec4(a_vertex,1.0);
	v_normal = a_normal;
	v_uvs = a_coord;
  
  //deforms
  applyMorphing( vertex4, v_normal );
  applySkinning( vertex4, v_normal );
	
	//vertex
	v_pos = (u_model * vertex4).xyz;
  
  applyLight(v_pos);
  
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
uniform vec4 u_background_color;
uniform vec4 u_material_color;

uniform sampler2D u_texture;
uniform sampler2D u_specular_texture;
uniform sampler2D u_normal_texture;

#pragma snippet "input"
#pragma shaderblock "light"
#pragma shaderblock "applyReflection"

#pragma snippet "perturbNormal"

void main() {
	Input IN = getInput();
	SurfaceOutput o = getSurfaceOutput();
	vec4 surface_color = texture2D( u_texture, IN.uv ) * u_material_color;
	o.Albedo = surface_color.xyz;
	vec4 spec = texture2D( u_specular_texture, IN.uv );
	o.Specular = spec.x;  
	o.Gloss = spec.y * 10.0;
	o.Reflectivity = spec.x * 0.5;
	vec4 normal_pixel = texture2D( u_normal_texture, IN.uv );
	o.Normal = perturbNormal( IN.worldNormal, IN.worldPos, v_uvs, normal_pixel.xyz );
	  
	vec4 final_color = vec4(0.0);
	Light LIGHT = getLight();
	FinalLight FINALLIGHT = computeLight( o, IN, LIGHT );
	final_color.xyz = applyLight( o, FINALLIGHT );
	final_color.a = surface_color.a;
	if( o.Reflectivity > 0.0 )
		final_color = applyReflection( IN, o, final_color );
	#ifdef DRAW_BUFFERS
		gl_FragData[0] = final_color;
	#else
		gl_FragColor = final_color;
	#endif
}
