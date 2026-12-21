'use strict';
// A single indexed sphere for both bodies. The first two triangles are
// the additive corona only. The opaque surfaces have real world normals,
// depth and perspective in the same camera as the glass and the cliffs.
function orbitalMesh(segments=64,rows=36){
  const vertices=[-1,-1,0,1, 1,-1,0,1, -1,1,0,1, 1,1,0,1];
  const indices=[0,1,2,2,1,3];
  for(let i=0;i<=rows;i++){
    const lat=Math.PI*(i/rows-.5),r=Math.cos(lat);
    for(let j=0;j<=segments;j++){
      const angle=TAU*(j/segments-.5);
      const k=vertices.length/4,h=k-segments-1;
      vertices.push(r*Math.sin(angle),Math.sin(lat),r*Math.cos(angle),0);
      if(!i||!j)continue;
      if(i>1)indices.push(h-1,h,k);
      if(i<rows)indices.push(h-1,k,k-1);
    }
  }
  const mesh=new THREE.BufferGeometry();
  mesh.setAttribute('position',new THREE.Float32BufferAttribute(vertices,4));
  mesh.setIndex(indices);
  return mesh;
}
function createLuminaries(gl,main,shaders){
  const job=shaders.begin('orbital spheres',{
    transparent:true,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,
    blendDst:THREE.OneMinusSrcAlphaFactor,depthWrite:false,depthFunc:THREE.LessDepth
  });
  job.shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    layout(location=0) in vec4 position;
    uniform vec4 body,eye;
    uniform vec3 viewport;
    uniform vec4 appearance;
    out vec3 worldN,face;
    flat out float corona;
    void main(){
      corona=position.w;
      worldN=position.xyz;
      vec2 p=mat2(eye.xy,-eye.y,eye.x)*position.xy;
      face=vec3(p.x,p.y*eye.z-position.z*eye.w,p.y*eye.w+position.z*eye.z);
      if(corona>0.)face=vec3(position.xy*appearance.w,0.);
      // body.xy is the projected centre in drawing-buffer pixels,
      // z its apparent radius, w its distance divided by focal length.
      float k=body.z/viewport.z;
      float w=1.-k*face.z;
      vec2 q=2.*(body.xy+face.xy*body.z)/viewport.xy-1.;
      q-=(2.*appearance.xy/viewport.xy-1.)*k*face.z;
      gl_Position=vec4(q*vec2(1.,-1.),w-.08/body.w,w);
    }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform sampler2D lunarMap;
    uniform vec4 body,appearance,light;
    uniform vec3 viewport;
    in vec3 worldN,face;
    flat in float corona;
    out vec4 color;
    float hash(vec3 p){
      p=fract(p*vec3(.1031,.11369,.13787));
      p+=dot(p,p.yzx+19.19);
      return fract((p.x+p.y)*p.z);
    }
    float grain(vec3 p){
      vec3 i=floor(p),f=fract(p);
      f=f*f*(3.-2.*f);
      vec3 x=vec3(1.,0.,0.),y=x.zxy,z=x.yzx;
      return mix(mix(mix(hash(i),hash(i+x),f.x),mix(hash(i+y),hash(i+x+y),f.x),f.y),
                 mix(mix(hash(i+z),hash(i+x+z),f.x),mix(hash(i+y+z),hash(i+1.),f.x),f.y),f.z);
    }
    void main(){
      bool solar=appearance.w>3.;
      if(corona>.5){
        float r=length(face.xy);
        if(r>=appearance.w)discard;
        float d=max(0.,r-1.);
        float halo=exp2(-2.2*d)*(1.-smoothstep(.59*appearance.w,appearance.w,r));
        vec3 rgb;
        if(solar){
          float a=atan(face.y,face.x+.00001);
          float strands=.85+.10*sin(a*13.+.38*sin(7.*a))+.05*sin(31.*a);
          rgb=light.w*(vec3(.73,.29,.041)*halo*strands+vec3(.58,.42,.12)*exp2(-13.*d));
        }else rgb=light.w*vec3(.105,.175,.245)*halo;
        color=vec4(rgb,.53*max(rgb.r,rgb.b))*appearance.z;
        return;
      }
      vec3 n=normalize(face);
      vec3 toEye=vec3(appearance.xy-body.xy,viewport.z);
      float mu=dot(n,normalize(toEye-face*body.z));
      if(mu<=0.)discard;
      vec3 at=normalize(worldN);
      vec3 rgb;
      if(solar){
        // Keep the photosphere attached to the sphere. Suppress granules
        // smaller than a pixel, particularly on the foreshortened limb.
        float scale=body.z*mu;
        float field=grain(at*5.)-.5;
        float filaments=grain(at*17.+field)-.5;
        float fine=(grain(at*47.)-.5)*smoothstep(19.,55.,scale);
        float heat=clamp(.05+.9*pow(mu,.52)+.25*field+.31*filaments+.34*fine,0.,1.);
        rgb=mix(vec3(1.,.43,.055),vec3(1.,.97,.65),heat);
        rgb.b+=.245*smoothstep(.72,1.,heat);
      }else{
        // Spherical coordinates of the world-space surface. Derivatives
        // wrap at the texture meridian to avoid a blurred vertical stripe.
        vec2 uv=vec2(atan(at.x,at.z)*.15915494,asin(clamp(at.y,-1.,1.))*.31830989)+.5;
        vec2 dx=dFdx(uv),dy=dFdy(uv);
        dx.x-=round(dx.x);dy.x-=round(dy.x);
        float albedo=textureGrad(lunarMap,uv,dx,dy).r;
        albedo=max(.063,1.25*albedo-.067);
        float direct=max(0.,dot(n,light.xyz));
        float scatter=.17+1.30*pow(direct,.42);
        rgb=vec3(.96,1.,1.08)*albedo*scatter+vec3(.008,.015,.029);
        rgb+=vec3(.055,.082,.11)*pow(1.-mu,4.);
      }
      float coverage=smoothstep(0.,min(.8,2.1/body.z),mu*mu);
      color=vec4(rgb,1.)*coverage*appearance.z;
    }`);
  const {program,material}=job;
  let geometry,texture,body,eye,viewport,appearance,light;
  shaders.afterLink(()=>{
    [body,eye,viewport,appearance,light]=['body','eye','viewport','appearance','light'].map(k=>gl.getUniformLocation(program,k));
  });
  return function paint(v,o,sky,depth,day){
    if(!o.orbit?.length)return;
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const f=v.flight,d=v.r*f.ratio/f.R;
    const cx=f.x0*d,cy=f.y0*d,focal=f.R*f.D*d;
    let bound=false;
    for(const orb of o.orbit){
      const {isSun,p,size,toward}=orb,x=p[0]*d,y=p[1]*d,r=size*d;
      const extent=isSun?4.6:2.6;
      if(x<-extent*r||y<-extent*r||x>w+extent*r||y>h+extent*r)continue;
      if(!bound){
        geometry??=orbitalMesh();
        gl.activeTexture(gl.TEXTURE0);
        if(!texture){
          texture=gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D,texture);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,800,400,0,gl.RED,gl.UNSIGNED_BYTE,moon.albedo);
          gl.generateMipmap(gl.TEXTURE_2D);
        }else gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.useProgram(program);
        material.depthTest=depth;
        gl.uniform3f(viewport,w,h,focal);
        gl.uniform4f(eye,Math.cos(v.a),Math.sin(v.a),v.s,v.c);
        bound=true;
      }
      gl.uniform4f(body,x,y,r,orb.depth);
      gl.uniform4f(appearance,cx,cy,orb.fade,extent);
      if(isSun)gl.uniform4f(light,0,0,0,orb.bloom*.01);
      else{
        // Keep the phase angle while the projected solar bearing rotates.
        const a=TAU*(o.autoPhase?sky.phase:o.phase*.01);
        const vx=(cx-x)/focal,vy=(cy-y)/focal,vz=1/Math.hypot(vx,vy,1);
        const tz=-vx*toward[0]-vy*toward[1],side=Math.abs(Math.sin(a))/Math.hypot(1,tz);
        const along=-Math.cos(a)*vz;
        gl.uniform4f(light,toward[0]*side+vx*along,toward[1]*side+vy*along,
          tz*side+along,.09+.455*(1.-Math.cos(a)));
      }
      renderMapMesh(gl,geometry,material);
    }
    if(bound){
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,day);
      gl.useProgram(main);
    }
  };
}
