'use strict';
// Directional wave packets for a wide range of map scales. No simulation
// textures or temporal buffers. See README.md for sources and limitations.
const waterGLSL=`
  uniform vec4 swell; // time, strength, glint, foam
  #ifdef CITY_WATER
    uniform vec3 waterOrigin;
    uniform vec4 waterBend,waterPhase;
  #else
    const vec3 waterOrigin=vec3(0.);
    const vec4 waterBend=vec4(0.),waterPhase=vec4(0.);
  #endif
  // xy = slope normal, z = breaking fraction, w = focusing of light.
  vec4 waveField(vec2 pos,float pixels,float fetchFactor){
    if(swell.y<.001||pixels<1.)return vec4(0.);
    const vec4 dx=vec4(.940,-.600,.351,.801);
    const vec4 dy=vec4(.341,.800,.936,-.599);
    const vec4 k=vec4(5.67,9.43,18.3,33.1);
    float t=swell.x;
    vec2 packet=pos*vec2(.92,.52)-t*vec2(.21,.07);
    float gust=.72+.28*sin(packet.x+waterOrigin.x+sin(packet.y+waterOrigin.y))*cos(.83*packet.y+waterOrigin.z);
    // The shorter reflected train enters intermittently. Suppress frequencies
    // that cannot be resolved at this obliquity and rendering resolution.
    // The compressed crest and its reflected sun contain harmonics above
    // the carrier. Fade the carrier well before the two-pixel limit.
    vec4 filterW=1.-smoothstep(vec4(.43),vec4(1.46),k/pixels);
    vec4 A=filterW*vec4(.31,.255,.245,.216)*vec4(.93,gust,1.,gust);
    A*=min(1.28,swell.y)*fetchFactor;
    // Break the lattice of long crossing wave trains with low-frequency
    // phase drift. Resolving a second scale never changes the mean level.
    vec2 swellBend=sin(pos.yx*vec2(1.54,1.22)+packet*.69+waterBend.xy);
    vec2 shifted=pos+.13*swellBend+.044*sin(mat2(2.3,-1.7,1.8,3.2)*pos+swellBend.yx+waterBend.zw);
    vec4 phase=k*(shifted.x*dx+shifted.y*dy)-t*vec4(1.62,2.09,2.91,3.92)+vec4(.6,4.2,1.8,2.6)+waterPhase;
    vec4 c=A*cos(phase),u=A*sin(phase);
    float xx=1.-dot(dx*dx,u), yy=1.-dot(dy*dy,u), xy=-dot(dx*dy,u);
    float J=xx*yy-xy*xy;
    vec2 slope=mat2(yy,-xy,-xy,xx)*vec2(dot(dx,c),dot(dy,c));
    vec2 n=normalize(vec3(-slope,max(.16,J))).xy;
    return vec4(n,(1.-smoothstep(.23,.51,J))*swell.w,clamp(.83-J,0.,.7));
  }
  vec3 waterLight(vec4 w,vec3 viewRay,vec3 sunRay,float shallow){
    // At grazing angles a pixel integrates many facets. Keep the mean
    // sky reflection but reduce the variation from the resolved slopes.
    float incidence=clamp(-viewRay.z,0.,1.);
    vec3 n=normalize(vec3(mix(.13,.36,smoothstep(.04,.54,incidence))*w.xy,1.));
    float graze=1.-clamp(dot(n,-viewRay),0.,1.);
    float f=.024+.77*pow(graze,5.);
    float h=clamp(dot(n,normalize(sunRay-viewRay)),0.,1.);
    float shine=(pow(h,74.)*.19+pow(h,285.)*.47)*smoothstep(-.01,.1,sunRay.z);
    vec3 sky=vec3(.16,.36,.53)*f;
    return sky+vec3(.98,.88,.69)*shine*swell.z+vec3(.21,.62,.65)*w.w*w.w*shallow+
           vec3(.72,.88,.91)*w.z*(.25+.42*shallow);
  }
`;
function setWater(gl,location,o){
  gl.uniform4f(location,o.waveTime,o.waves*.01,o.glint*.01,o.foam*.01);
}
// Reduce each spatial phase in double precision before the city shader
// adds the local coordinates. Large Mercator offsets would quantize ripples.
function setWaterOrigin(gl,u,x,y){
  const wrap=r=>r%(2*Math.PI),a=.92*x,b=.52*y;
  gl.uniform3f(u.waterOrigin,wrap(a),wrap(b),wrap(.83*b));
  gl.uniform4f(u.waterBend,wrap(1.54*y+.69*a),wrap(1.22*x+.69*b),wrap(2.3*x+1.8*y),wrap(-1.7*x+3.2*y));
  gl.uniform4f(u.waterPhase,wrap(5.67*(.940*x+.341*y)),wrap(9.43*(-.600*x+.800*y)),
    wrap(18.3*(.351*x+.936*y)),wrap(33.1*(.801*x-.599*y)));
}
