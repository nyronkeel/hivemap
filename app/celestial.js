'use strict';
// A conservative quad bounds each sphere. Intersect the actual camera
// ray so even off-axis limbs, normals and depth follow Hive.lens.
// All systems share one instance buffer, one halo pass and one solid pass.
function createLuminaries(gl,main,shaders){
  const job=shaders.begin('orbital spheres',{
    transparent:true,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,
    blendDst:THREE.OneMinusSrcAlphaFactor,depthWrite:false,depthFunc:THREE.LessDepth
  });
  job.shader(gl.VERTEX_SHADER,`#version 300 es
    precision highp float;
    layout(location=0) in vec4 sphere;
    layout(location=1) in vec2 style;
    layout(location=2) in vec4 lighting;
    uniform vec3 viewport;
    uniform vec2 principal;
    uniform bool corona;
    flat out vec4 body,light;
    flat out vec2 appearance;
    out vec2 offset;
    void main(){
      body=sphere;light=lighting;appearance=style;
      vec2 corner=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
      // Projected centre in buffer pixels, radius in the plane through
      // the centre, distance divided by focal length.
      vec2 bounds=(1.+abs(body.xy-principal)/viewport.z)/max(.2,1.-body.z/viewport.z);
      offset=corner*(corona?vec2(style.y):bounds+1./body.z);
      vec2 q=2.*(body.xy+offset*body.z)/viewport.xy-1.;
      gl_Position=vec4(q*vec2(1.,-1.),1.-.08/body.w,1.);
    }`);
  job.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform sampler2D lunarMap;
    uniform vec4 eye;
    uniform vec3 viewport;
    uniform vec2 principal;
    uniform bool corona;
    flat in vec4 body,light;
    flat in vec2 appearance;
    in vec2 offset;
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
      bool solar=appearance.y>3.;
      gl_FragDepth=gl_FragCoord.z;
      if(corona){
        float r=length(offset);
        if(r>=appearance.y)discard;
        float d=max(0.,r-1.);
        float halo=exp2(-2.2*d)*(1.-smoothstep(.59*appearance.y,appearance.y,r));
        vec3 rgb;
        if(solar){
          float a=atan(offset.y,offset.x+.00001);
          float strands=.85+.10*sin(a*13.+.38*sin(7.*a))+.05*sin(31.*a);
          rgb=light.w*(vec3(.73,.29,.041)*halo*strands+vec3(.58,.42,.12)*exp2(-13.*d));
        }else rgb=light.w*vec3(.105,.175,.245)*halo;
        color=vec4(rgb,.53*max(rgb.r,rgb.b))*appearance.x;
        return;
      }

      // Work in radius units near the centre, avoiding subtraction of
      // squared camera distances for bodies only a few pixels across.
      vec3 toEye=normalize(vec3(principal-body.xy-offset*body.z,viewport.z));
      float b=dot(offset,toEye.xy);
      float disc=1.-dot(offset,offset)+b*b;
      float aa=clamp(.5*fwidth(disc),.00001,.75);
      if(disc< -aa)discard;
      float mu=sqrt(clamp(disc,0.,1.));
      vec3 n=normalize(vec3(offset,0.)+toEye*(mu-b));
      float hit=body.w*(1.-n.z*body.z/viewport.z);
      if(hit<=.04)discard;
      gl_FragDepth=1.-.04/hit;
      // Inverse camera rotation anchors surface detail to the 3D body.
      vec2 xy=mat2(eye.x,-eye.y,eye.y,eye.x)*vec2(n.x,n.y*eye.z+n.z*eye.w);
      vec3 at=vec3(xy,n.z*eye.z-n.y*eye.w);
      vec3 rgb;
      if(solar){
        // Keep the photosphere attached to the sphere. Suppress granules
        // smaller than a pixel, particularly on the foreshortened limb.
        float scale=body.z*mu;
        float field=scale>2.?(grain(at*5.)-.5)*smoothstep(2.,7.,scale):0.;
        float filaments=scale>7.?(grain(at*17.+field)-.5)*smoothstep(7.,20.,scale):0.;
        float fine=scale>19.?(grain(at*47.)-.5)*smoothstep(19.,55.,scale):0.;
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
      float coverage=smoothstep(-aa,aa,disc);
      color=vec4(rgb,1.)*coverage*appearance.x;
    }`);
  const {program,material}=job;
  let geometry,instances,texture,eye,viewport,principal,corona;
  shaders.afterLink(()=>{
    [eye,viewport,principal,corona]=['eye','viewport','principal','corona'].map(k=>gl.getUniformLocation(program,k));
  });
  return function paint(v,o,sky,depth,day,neighbours){
    if(!o.orbit?.length&&!neighbours?.count)return;
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const [cx,cy,k,target]=Hive.lens(v),focal=1/k;
    const f=v.flight,d=v.r*f.ratio/f.R,ca=Math.cos(v.a),sa=Math.sin(v.a);
    if(!geometry){
      geometry=new THREE.InstancedBufferGeometry();
      geometry.setIndex([0,1,2,2,1,3]);
      instances=new THREE.InstancedInterleavedBuffer(new Float32Array((skyCount*4+2)*10),10)
        .setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('sphere',new THREE.InterleavedBufferAttribute(instances,4,0));
      geometry.setAttribute('style',new THREE.InterleavedBufferAttribute(instances,2,4));
      geometry.setAttribute('lighting',new THREE.InterleavedBufferAttribute(instances,4,6));
    }
    const data=instances.array;
    let n=0;
    function append(solar,x,y,r,distance,fade,bloom,phase,tx,ty){
      const extent=solar?4.6:2.6;
      if(fade<.001||r<=0||x<-extent*r||y<-extent*r||x>w+extent*r||y>h+extent*r)return;
      data[n++]=x;data[n++]=y;data[n++]=r;data[n++]=distance;
      data[n++]=fade;data[n++]=extent;
      if(solar){
        data[n++]=0;data[n++]=0;data[n++]=0;data[n++]=bloom;
      }else{
        // Resolve phase along the eye vector and bright limb bearing in
        // its tangent plane. The bearing comes from this moon's own sun.
        const vx=(cx-x)/focal,vy=(cy-y)/focal,vz=1/Math.hypot(vx,vy,1);
        const tz=-vx*tx-vy*ty,side=Math.abs(Math.sin(phase))/Math.hypot(1,tz);
        const along=-Math.cos(phase)*vz;
        data[n++]=tx*side+vx*along;data[n++]=ty*side+vy*along;
        data[n++]=tz*side+along;data[n++]=.09+.455*(1.-Math.cos(phase));
      }
    }
    if(neighbours){
      const p=neighbours.points,pxScale=clamp(Math.min(w,h)/600,.72,2);
      for(let i=0;i<8*neighbours.count;i+=8){
        if(!p[i+3]||p[i+5]<.001)continue;
        const x=p[i],y=p[i+1],z=p[i+2],along=sa*x+ca*y;
        const distance=1-(along*v.c+z*v.s-target)*v.r*k;
        if(distance<=.08)continue;
        const px=cx+(v.x-cx+(ca*x-sa*y)*v.r)/distance;
        const py=cy+(v.y-cy+(along*v.s-z*v.c)*v.r)/distance;
        const span=v.r/distance,solar=p[i+3]>0;
        const size=p[i+4]*skyBodyRadius(solar,span,pxScale);
        const fade=p[i+5]*ease01((distance-.08)/.25)*ease01((span/pxScale-10)/28);
        append(solar,px,py,size,distance,fade,p[i+7],p[i+6],Math.cos(p[i+7]),Math.sin(p[i+7]));
      }
    }
    for(const orb of o.orbit??[]){
      const {isSun,p,size,toward}=orb;
      append(isSun,p[0]*d,p[1]*d,size*d,orb.depth,orb.fade,orb.bloom*.01,
        TAU*(o.autoPhase?sky.phase:o.phase*.01),toward?.[0],toward?.[1]);
    }
    if(!n)return;
    geometry.instanceCount=n/10;
    instances.clearUpdateRanges();
    instances.addUpdateRange(0,n);
    instances.needsUpdate=true;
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
    gl.uniform3f(viewport,w,h,focal);
    gl.uniform2f(principal,cx,cy);
    gl.uniform4f(eye,ca,sa,v.s,v.c);
    material.depthTest=!!depth;
    material.depthWrite=false;
    gl.uniform1i(corona,1);
    renderMapMesh(gl,geometry,material);
    gl.useProgram(program);
    material.depthWrite=!!depth;
    gl.uniform1i(corona,0);
    renderMapMesh(gl,geometry,material);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,day);
    gl.useProgram(main);
  };
}
