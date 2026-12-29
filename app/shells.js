'use strict';

// The free, equal-pressure films have radius R. Pin the partition 45%
// lower, keeping the ice socket and the apex fixed. Each meridian is now
// a circular arc through the pinned edge with a horizontal crown tangent.
const contact=.085,capRows=10,shellAltitude=1.14,shellShapes=new WeakMap();
function shellProfile(R,d2){
  const sag=R-Math.sqrt(Math.max(0,R*R-d2));
  const drop=.55*sag+.45*shellAltitude*(1-contact);
  return .5*(d2/drop+drop);
}
// Axial clearance for orbit planning. Store one half-plane per side, not
// the whole mesh. In the straight roof polygon, max(dot(edge,p)) = r/a,
// where a is the distance from the cell centre to the joint on this ray.
const shellPlanes=new WeakMap();
function shellRoofZ(cell,x,y,o){
  let planes=shellPlanes.get(cell);
  if(!planes){
    const rim=cell.edge,n=rim.length;
    planes=new Float64Array(n/6);
    for(let i=0;i<n;i+=12){
      const [a,b]=rim[i],[u,v]=rim[(i+12)%n];
      const [dx,dy]=Hive.offset(a,b),[du,dv]=Hive.offset(u,v);
      const nx=v+dv-b-dy,ny=a+dx-u-du;
      const h=nx*(a+dx-cell.x)+ny*(b+dy-cell.y);
      planes[i/6]=nx/h;planes[i/6+1]=ny/h;
    }
    shellPlanes.set(cell,planes);
  }
  const dx=x-cell.x,dy=y-cell.y,d2=dx*dx+dy*dy;
  let rise=shellAltitude;
  if(d2>0){
    let s=0;
    for(let i=0;i<planes.length;i+=2)s=Math.max(s,planes[i]*dx+planes[i+1]*dy);
    const rho=shellProfile(cell.filmRadius,d2/(s*s));
    rise+=Math.sqrt(Math.max(0,rho*rho-d2))-rho;
  }
  const z=.160+Hive.slope*(x*x+y*y)+rise*o.shellHeight*.01;
  return z>2.14?2.30-.16*Math.exp((2.14-z)/.16):z;
}
function shellShape(cell){
  if(shellShapes.has(cell))return shellShapes.get(cell);
  const {edge:rim,x:cx,y:cy}=cell;
  const R=cell.filmRadius;
  const base=(x,y)=>.160+Hive.slope*(x*x+y*y);
  const circle=rim.map(([x,y])=>{
    // Undo the salt-flat warp only above the ice. Rounding at 1e-7 scene
    // units keeps opposite copies exactly coincident in the GPU buffers.
    const [dx,dy]=Hive.offset(x,y);
    return [Math.round((x+dx)*1e7)*1e-7,Math.round((y+dy)*1e7)*1e-7];
  });
  let radius=0,extent=0;
  for(let i=0;i<rim.length;i++){
    const d=Math.hypot(circle[i][0]-cx,circle[i][1]-cy);
    radius+=d/rim.length;
    extent=Math.max(extent,d,Math.hypot(rim[i][0]-cx,rim[i][1]-cy));
  }
  const rows=[],bases=[];
  const seamDistance2=circle.map(([x,y])=>{
    // Both sides of a bisector, including a triple junction, must use
    // the same radius even after rounding their shared coordinates.
    let d2=Infinity;
    for(const site of Hive.sites)d2=Math.min(d2,(x-site.x)**2+(y-site.y)**2);
    return d2;
  });
  const radii=seamDistance2.map(d2=>shellProfile(R,d2));
  const angles=circle.map(([x,y],i)=>Math.asin(Math.hypot(x-cx,y-cy)/radii[i]));
  for(let j=1;j<=capRows;j++){
    // Sample by angle to resolve the steep shoulder.
    const row=circle.map(([u,v],i)=>{
      const f=Math.sin(angles[i]*j/capRows)/Math.sin(angles[i]);
      const x=j===capRows?u:cx+(u-cx)*f,y=j===capRows?v:cy+(v-cy)*f;
      const d2=j===capRows?seamDistance2[i]:(x-cx)**2+(y-cy)**2;
      const rho=radii[i];
      return [x,y,1+(Math.sqrt(rho*rho-d2)-rho)/shellAltitude];
    });
    rows.push(row);
    bases.push(Float32Array.from(row,([x,y])=>base(x,y)));
  }
  // A short bevel separates the arc normals from the vertical faces.
  // The straight seam at the top still belongs to the cap. The lower
  // edge of the pane and its buried socket BOTH sit on the ice centreline.
  // Extend the socket vertically through the actual rasterised crest even
  // at the lowest roof setting. Both neighbours use identical endpoints.
  rows.push(rows.at(-1).map(([x,y,z])=>[x,y,z-.012]),
            rim.map(([x,y])=>[x,y,contact]),
            rim.map(([x,y])=>[x,y,0]));
  bases.push(bases.at(-1),Float32Array.from(rim,([x,y])=>Hive.lift(x,y)+.145),
             Float32Array.from(rim,([x,y])=>Hive.lift(x,y)+.025));
  const shape={rows,apex:[cx,cy,1],radius,extent,bases,crown:base(cx,cy),R,radii};
  shellShapes.set(cell,shape);
  return shape;
}
// The offline ice and these rims share the very same chord endpoints.
function beltRims(cell){
  return cell.bands;
}

// The pressure on each inner cap rounds the crest while leaving its base
// pinned to its own ice ridge. Gently relax deviations near the pole.
function innerCap(cell,band,kind,n,rings){
  const centre=kind>1;
  const x0=band?.x0??0,y0=band?.y0??0;
  const span=kind===2?233/448:123/448;
  const base=centre?0:cell.water;
  const nodes=[];
  let radius=0,extent=0,smallest=Infinity;
  for(let i=0;i<n;i++){
    const a=i*Math.PI*2/n,x=Math.cos(a),y=Math.sin(a);
    const point=band?.rim[i];
    const r=point?Math.hypot(point[0]-x0,point[1]-y0):kind===2?Hive.secondRadius(x,y):Hive.firstRadius(x,y);
    nodes.push([x,y,r]);
    radius+=r/n;
    smallest=Math.min(smallest,r);
    extent=Math.max(extent,Math.hypot(x0+x*r-cell.x,y0+y*r-cell.y));
  }
  const height=centre?span*(kind===2?.885:1)/shellAltitude:radius*.78/shellAltitude;
  // A spherical segment of rise h and mean footprint a has R=(a²+h²)/2h.
  // Keep the calibrated polar sky on the inner chart. Relax noncircular
  // footprints into the spherical segment progressively away from the pole.
  const h=height*shellAltitude,theta=kind===3?Math.PI/2:2*Math.atan(h/radius);
  // d/ds [s*(core+(r-core)*s²)] must stay positive at every inset.
  const core=Math.min(radius,1.35*smallest);
  const rows=[],bases=[];
  for(let j=1;j<=rings;j++){
    const a=j*theta/rings,s=Math.sin(a)/Math.sin(theta);
    const z=j===rings?0:(Math.cos(a)-Math.cos(theta))/(1-Math.cos(theta));
    rows.push(nodes.map(([x,y,r])=>{
      const t=s*(core+(r-core)*s*s);
      return [x0+t*x,y0+t*y,height*z];
    }));
    bases.push(new Float32Array(n).fill(base));
  }
  return {cell,kind,rows,apex:[x0,y0,height],radius,extent,bases,crown:base};
}
function shellRecords(cells,chartOnly=false){
  const list=[];
  if(!chartOnly){
    for(const cell of cells)list.push({cell,kind:0,...shellShape(cell)});
    for(const cell of cells){
      for(const band of beltRims(cell))list.push(innerCap(cell,band,1,band.rim.length,8));
    }
  }
  const center=cells.find(c=>!c.id);
  if(center&&chartOnly){
    list.push(innerCap(center,null,2,144,24),innerCap(center,null,3,112,20));
  }
  return list;
}
function shellMesh(cells,chartOnly=false) {
  const records=shellRecords(cells,chartOnly);
  let vertices=0,faces=0;
  for(const {rows} of records){
    const n=rows[0].length;
    vertices+=1+n*rows.length;
    faces+=n*(2*rows.length-1);
  }
  const data=new Float32Array(6*vertices);
  // Both distances travel with the worker's existing buffer. Corners are
  // the actual three-cell intersections, not a projected hexagon pattern.
  const support=new ArrayBuffer(14*vertices);
  const elevation=new Float32Array(support,0,3*vertices);
  const profile=new Uint8Array(support,elevation.byteLength,vertices);
  const corner=new Uint8Array(support,elevation.byteLength+vertices,vertices);
  const Index=vertices>65535?Uint32Array:Uint16Array;
  const indices=new Index(3*faces);
  // Neighbours share all vertex attributes. Sample two chords per side,
  // retaining the actual triple junctions, curved crowns and ice sockets.
  const outer=[],inner=[];
  const bounds=new Int32Array([vertices,vertices,vertices]);
  let cursor=0,offset=0;
  const batches=records.map(({cell,kind,rows,apex,extent,bases,crown,radius,radii},serial)=>{
    const rings=rows.length,n=rows[0].length;
    const first=offset,top=cursor/6;
    // Both sides traverse a common wall in reverse. For a nonplanar
    // quad use the same physical diagonal on both sides, even in motion.
    // Otherwise the two pieces separate into overlapping wedges.
    function strip(target,k,prev,base,j,step=1){
      for(let i=0;i<n;i+=step){
        const next=(i+step)%n,u=base+i,v=base+next;
        if(prev===top){
          target[k++]=top;target[k++]=u;target[k++]=v;continue;
        }
        const a=prev+i,b=prev+next;
        const reverse=!kind&&j>=capRows&&
          (data[u*6]>data[v*6]||data[u*6]===data[v*6]&&data[u*6+1]>data[v*6+1]);
        target[k++]=a;target[k++]=u;target[k++]=reverse?b:v;
        target[k++]=reverse?u:a;target[k++]=v;target[k++]=b;
      }
      return k;
    }
    for(let k=0;k<kind;k++)bounds[k]=Math.min(bounds[k],top);
    elevation[3*top]=crown;
    if(!kind){
      elevation[3*top+1]=-2*Hive.slope*apex[0];
      elevation[3*top+2]=-2*Hive.slope*apex[1];
    }
    data.set([...apex,0,0,1],cursor);cursor+=6;
    for(let j=0;j<rings;j++){
      const row=rows[j],base=cursor/6;
      for(let i=0;i<n;i++){
        const left=row[(i+n-1)%n],right=row[(i+1)%n];
        const tx=right[0]-left[0],ty=right[1]-left[1];
        const above=j===0?apex:rows[j-1][i];
        const bottom=j>=rings-(kind?1:2)?j:j+1;
        const below=rows[bottom][i];
        const k=cursor/2;
        elevation[k]=bases[j][i];
        // 0 at the crown, 120 along the shared roof edge, 240 at the
        // socket. Inner shells have no flat pane and use Fresnel alone.
        if(!kind)profile[base+i]=j<capRows?Math.round(120*(j+1)/capRows):
          j===capRows?123:j===capRows+1?219:240;
        if(!kind&&j>=capRows-1){
          const end=row[i%12<6?i-i%12:(i-i%12+12)%n];
          corner[base+i]=Math.min(255,Math.round(255*Math.hypot(row[i][0]-end[0],row[i][1]-end[1])));
        }
        data.set(row[i],cursor);cursor+=3;
        if(!kind&&j<capRows){
          // The exact radial derivative and the circumferential tangent
          // give one smooth normal, shared by the neighbouring hives.
          const x=row[i][0],y=row[i][1],dx=x-apex[0],dy=y-apex[1];
          const d2=dx*dx+dy*dy,radial=d2/(shellAltitude*Math.sqrt(radii[i]**2-d2));
          const dz=left[2]-right[2],det=dx*ty-dy*tx;
          const a=(radial*ty-dy*dz)/det,b=(dx*dz-radial*tx)/det;
          const m=1/Math.hypot(a,b,1);
          elevation[k+1]=-2*Hive.slope*x*m;
          elevation[k+2]=-2*Hive.slope*y*m;
          data[cursor++]=a*m;data[cursor++]=b*m;data[cursor++]=m;
        }else{
          const a=(above[2]-below[2])*ty,b=(below[2]-above[2])*tx;
          const c=(below[0]-above[0])*ty-(below[1]-above[1])*tx;
          const m=1/Math.hypot(a,b,c);
          // Separate fixed offsets from inflation, avoiding a mesh update
          // when the height slider changes.
          const dz=(j?bases[j-1][i]:crown)-bases[bottom][i];
          const ds=bases[j][(i+1)%n]-bases[j][(i+n-1)%n];
          elevation[k+1]=(dz*ty+(below[1]-above[1])*ds)*m;
          elevation[k+2]=(-dz*tx-(below[0]-above[0])*ds)*m;
          data[cursor++]=a*m;data[cursor++]=b*m;data[cursor++]=c*m;
        }
      }
      offset=strip(indices,offset,j?base-n:top,base,j);
    }
    {
      const target=kind?inner:outer;
      let step=kind?Math.max(1,Math.floor(n/10)):6;
      while(n%step)step--;
      let prev=top;
      // The pane bends at the ice contact. Cutting directly from the
      // bevel to the buried socket displaces the foot and its reflection.
      for(const j of kind?[rings/2-1,rings-1]:[4,7,capRows-1,capRows,capRows+1,capRows+2]){
        const base=top+1+j*n;
        strip(target,target.length,prev,base,j,step);
        prev=base;
      }
    }
    return {cell,kind,radius,extent,serial,offset:first*indices.BYTES_PER_ELEMENT,count:offset-first};
  });
  // Shade nested caps before their enclosing shells. Reverse triangle
  // winding for the mirrored charts without changing transparency order.
  const count=inner.length+outer.length,colony=new Index(2*count);
  colony.set(inner);colony.set(outer,inner.length);
  for(let i=0;i<count;i+=3){
    colony[count+i]=colony[i];colony[count+i+1]=colony[i+2];colony[count+i+2]=colony[i+1];
  }
  return {data,elevation,indices,batches,bounds,colony};
}

function shellHeights(o){
  const alt=shellAltitude*o.shellHeight/100,inner=(o.domeKm??16000)/20000;
  const medium=Math.max(alt,shellAltitude*(inner*123/448+.065)/(.885*233/448));
  return [alt,alt,medium,shellAltitude*inner];
}
function shellPose(v,o,w,h){
  if(!o.outer||!o.shells||!o.shellOpacity||!o.shellHeight||v.zoom>=2.35)return;
  const hive=o.hive?(o.hiveFade??1):0;
  const middle=o.nested?1-ease01((v.zoom-.95)/1.4):0;
  // At the central disk hand off to the sky in scene.js at exactly the
  // same zoom and height, without layering a second copy over it.
  const inside=o.hive&&o.nested&&o.dome?1-ease01((v.zoom-Hive.passage.overlay)/.38):0;
  if(!hive&&!middle&&!inside)return;
  const weights=[hive,o.nested?hive:0,middle,inside];
  const heights=shellHeights(o);
  const ca=Math.cos(v.a),sa=Math.sin(v.a);
  return {ca,sa,heights,weights,innerRadius:(o.radius??100)/100,opacity:o.shellOpacity*.01,
    along:(sa*v.flight.tx+ca*v.flight.ty)*OUTER_RATIO,w,h};
}

function shellVisible(batch,v,p){
  const {cell,kind}=batch;
  const extent=batch.extent*(kind===3?p.innerRadius:1);
  if(p.weights[kind]<=.001)return false;
  const x=p.ca*cell.x-p.sa*cell.y,y=p.sa*cell.x+p.ca*cell.y;
  batch.depth=y;
  // The compressed crown never reaches 2.30. Clip the entire prism in
  // homogeneous space, including panels that cross the camera plane.
  return p.visible(x,y,extent,extent,0,2.30);
}

// Shared angular clearance for transparent films and aerial lights.
// In scaled coordinates the Earth cap is the upper unit hemisphere.
const skyClearanceGLSL=`
    uniform vec3 eyePosition;
    uniform vec2 inverseRadius;
    float skyDistance(vec3 site){
      vec3 ray=site*inverseRadius.xxy-eyePosition;
      float along=max(0.,-dot(ray,eyePosition)/max(.000001,dot(ray,ray)));
      if(ray.z<0.)along=min(along,-eyePosition.z/ray.z);
      return length(eyePosition+along*ray);
    }`;
function setSkyClearance(gl,eyePosition,inverseRadius,v,o){
  const f=v.flight,r=1/Math.max(1,o.radius*.01),h=MODEL_RADIUS_KM/o.domeKm;
  gl.uniform2f(inverseRadius,r/f.ratio,h/f.ratio);
  gl.uniform3f(eyePosition,f.ex*r,f.ey*r,(f.z+f.D*v.s)*h);
}
function createShells(gl,main,preparedScene,shaders){
  // The vertex shader inverts screen Y. Keep the clockwise faces and
  // composite the transparent caps from the inside out in one draw.
  const job=shaders.begin('shells',{
    side:THREE.BackSide,transparent:true,blending:THREE.NormalBlending,depthFunc:THREE.LessDepth
  });
  const {shader}=job;
  shader(gl.VERTEX_SHADER,`#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec3 elevation;
    layout(location=3) in float profile;
    layout(location=4) in float corner;
    ${Hive.lensGLSL}
    ${Hive.lakeGLSL}
    ${skyClearanceGLSL}
    uniform vec4 frame; // center in pixels, scene radius, central chart weight
    uniform vec4 pose;  // yaw cosine & sine, opacity and inner radius scale
    uniform ivec3 bounds;
    uniform float mirror;
    uniform vec4 openings[${Hive.lakes.filter(Boolean).length}];
    uniform vec4 heights,weights;
    uniform vec4 eye;   // tilt sine & cosine, viewport dimensions
    out vec3 N,site;
    flat out vec3 observer;
    out float transmission;
    out float arc;
    out vec2 wall;
    void main(){
      mat2 rot=mat2(pose.x,pose.y,-pose.y,pose.x);
      int kind=gl_VertexID<bounds.x?0:gl_VertexID<bounds.y?1:gl_VertexID<bounds.z?2:3;
      float scale=kind==3?pose.w:1.;
      vec2 local=position.xy*scale;
      vec2 center=vec2(0.);
      mat2 basis=mat2(1.);
      if(mirror!=0.){
        vec4 opening=openings[gl_InstanceID];
        center=opening.xy;
        basis=mat2(opening.zw*mirror,-opening.w,opening.z);
        local=basis*local;
      }
      vec2 q=rot*(center+local);
      transmission=pose.z*weights[kind];
      if(mirror!=0.)transmission*=1.-shelfHorizon(length(center+local));
      if(kind<2)transmission*=1.-smoothstep(8.87,9.13,length(position.xy));
      float z=position.z*heights[kind]+elevation.x;
      // Leave a film of liquid over the tallest cap even at 160% inflation.
      // A continuous slope keeps the highlights smooth across the limit.
      float compression=1.;
      if(z>2.14){
        compression=exp((2.14-z)/.16);
        z=2.30-.16*compression;
      }
      vec2 px=frame.xy+frame.z*vec2(q.x,q.y*eye.x-z*eye.y);
      gl_Position=hiveClip(px,q.y*eye.y+z*eye.x,eye.zw,frame.z);
      // Undo the sky-clearance scaling. Keep the eye, reflected sky
      // and the cliff aperture in the same fixed frame as the ice.
      observer=eyePosition/inverseRadius.xxy;
      observer.xy-=center;
      site=vec3(local,z);
      transmission*=smoothstep(.08,.26,gl_Position.w);
      // The near wall of a neighbouring cell can span the chart as
      // the eye descends. Soften those panels before revealing the grid.
      if(mirror==0.&&kind<3&&frame.w>0.){
        float distanceFromChart=skyDistance(vec3(position.xy,z));
        transmission*=mix(1.,smoothstep(1.22,2.02,distanceFromChart),frame.w);
      }
      vec2 n=(normal.xy*heights[kind]+elevation.yz)*(compression/scale);
      if(mirror!=0.)n=basis*n/dot(basis[0],basis[0]);
      N=normalize(vec3(n,normal.z));
      arc=profile/120.;
      wall=vec2(corner,eye.y);
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform highp sampler3D vapor;
    uniform vec3 weather;
    in vec3 N,site;
    flat in vec3 observer;
    in float transmission;
    in float arc;
    in vec2 wall;
    out vec4 color;
    void main(){
      vec3 n=normalize(N),v=normalize(observer-site);
      float incidence=dot(n,v);
      float mu=min(1.,abs(incidence));
      vec3 ray=2.*incidence*n-v;
      // Unpolarized air/glass Fresnel, IOR 1.5. Sum the internal
      // reflections of the two faces as a single transparent sheet.
      float cosT=sqrt(1.-.44444444*(1.-mu*mu));
      vec2 ab=vec2(mu,1.5*mu),ba=vec2(1.5*cosT,cosT);
      vec2 f=(ab-ba)/(ab+ba);
      float F=.5*dot(f,f);
      float fresnel=2.*F/(1.+F);
      float rim=1.-smoothstep(.0,.17+min(.32,fwidth(mu)),mu);
      float panel=smoothstep(1.,1.045,arc);
      float joint=1.-smoothstep(.0,.023+min(.13,1.32*fwidth(arc)),abs(arc-1.));
      float shoulder=smoothstep(.42,.99,arc)*(1.-panel);
      // Project the reflected ray through the same circular opening
      // as the water pass, without dividing by the ray's elevation.
      float lip=9.55*ray.z-length(site.xy*ray.z+(3.98-site.z)*ray.xy);
      vec3 dx=dFdx(ray),dy=dFdy(ray);
      float variance=dot(dx,dx)+dot(dy,dy);
      float resolved=1.-smoothstep(.00035,.007,variance);
      float width=.38+min(2.,.7*fwidth(lip));
      float sky=smoothstep(-width,width,lip);
      float snow=1.-smoothstep(.0,.53+width,abs(lip+.32));
      // The broad octave of the actual cloud deck, filtered back to
      // its mean when a small cap cannot resolve the moving clouds.
      vec3 p=ray*vec3(.86,.86,1.92)-vec3(weather.y,0.,0.);
      float bank=dot(textureLod(vapor,p,0.),vec4(.54,.27,.13,.06));
      float cover=weather.x*mix(.45,smoothstep(.40,.58,bank),resolved);
      vec3 skylight=mix(vec3(.86,.95,1.),vec3(.09,.29,.51),smoothstep(.06,.9,ray.z));
      skylight=mix(skylight,vec3(.76,.88,.96),.85*cover);
      // Evaluate the reflection in world space, even with the rock
      // itself out of view. Filter detail by the reflected footprint.
      vec3 cliffs=mix(vec3(.018,.056,.09),vec3(.13,.272,.36),smoothstep(-.8,.24,ray.z));
      float streak=textureLod(vapor,ray*vec3(3.2,3.2,.82)+site*.045,0.).x;
      float frost=smoothstep(.49,.74,streak)*resolved;
      cliffs=mix(cliffs,vec3(.57,.77,.85),frost*smoothstep(-.72,.05,ray.z));
      snow*=.6+.4*frost;
      vec3 sun=${caveSunGLSL};
      float beam=max(0.,dot(ray,sun));
      skylight+=vec3(.66,.59,.46)*beam*beam*beam*beam;
      vec3 tint=mix(cliffs,skylight,sky);
      tint=mix(tint,vec3(.83,.94,1.),snow*.88);
      // Widen the specular lobe with the pixel footprint while keeping
      // its integrated energy. The cliff hides the light below its lip.
      float delta=max(0.,1.-dot(ray,sun));
      float spread=.0032+.125*variance;
      float lobe=spread/(spread+delta);
      float shine=lobe*lobe*(.0032/spread)*sky*weather.z*(1.-.65*cover);
      float cool=clamp(.45+.54*dot(n,sun),0.,1.);
      tint=mix(tint,vec3(.78,.932,1.),min(1.,.70*rim+.61*joint+.12*shoulder));
      // Approximate the transfer from linear radiance to display
      // light before the transparent pass blends onto a dark basin.
      float alpha=.88*fresnel+.096*rim+.051*shoulder+.24*snow+.14*sky;
      alpha=alpha*mix(1.,.24,panel)+joint*(.29+.17*cool);
      float w=min(.074,.66*fwidth(wall.x));
      float side=panel*smoothstep(.035,.46,wall.y);
      if(side>0.){
        float edge=1.-smoothstep(.002,.015+w,wall.x);
        float shoulder=1.-smoothstep(.0,.066+w,wall.x);
        float foot=smoothstep(1.70,1.98,arc);
        float facing=smoothstep(-.83,.91,dot(n,sun));
        float depth=smoothstep(1.08,1.94,arc);
        float facet=clamp(.23+.51*facing+.17*sky-.15*depth,.0,1.);
        vec3 film=mix(vec3(.016,.095,.205),vec3(.41,.736,.922),facet);
        float sparkle=min(1.,.93*edge+.24*shoulder+.48*foot+.27*rim+.48*joint);
        film=mix(film,vec3(.72,.91,1.),sparkle);
        float density=.256+.114*depth+.10*fresnel+.16*foot+.46*edge+.1*shoulder;
        tint=mix(tint,film,side);
        alpha=mix(alpha,density,side);
      }
      // Optical path inside glass (IOR 1.5). The reinforced wall base has
      // a greater thickness. Use extinction without a costly scene copy.
      float path=(.32+.51*side+.35*joint+.18*shoulder)/cosT;
      vec3 pass=exp(-path*vec3(.205,.071,.032));
      tint*=pass;
      alpha+=(1.-alpha)*(1.-pass.g)*(1.-fresnel);
      tint=mix(tint,vec3(1.,.949,.827),min(1.,shine*2.6));
      alpha+=(1.-alpha)*min(1.,1.62*shine);
      float coverage=min(.93,alpha)*transmission;
      if(coverage<.001)discard;
      color=vec4(tint,coverage);
    }`);
  // Both layers use the same glass. Keep their geometry and draw order
  // independent, but only link and look up the program once per context.
  const uniforms={};
  shaders.afterLink(()=>{
    for(const key of ['frame','pose','eye','bounds','heights','weights','lens','eyePosition','inverseRadius','weather','vapor','mirror','openings'])
      uniforms[key]=gl.getUniformLocation(job.program,key);
  });
  return {chartCaps:shellLayer(gl,main,job,uniforms,null),caps:shellLayer(gl,main,job,uniforms,preparedScene)};
}
// A change of glass chords also changes refraction and ocean depth.
// Keep the full surface at every zoom. Only reorder visible byte ranges.
function shellIndexPlan({batches}){
  const starts=new Int32Array(batches.length),counts=new Int32Array(batches.length);
  let length=-1;
  function order(visible){
    let changed=visible.length!==length;
    length=visible.length;
    for(let i=0;i<length;i++){
      const {offset,count}=visible[i];
      if(starts[i]!==offset||counts[i]!==count)changed=true;
      starts[i]=offset;
      counts[i]=count;
    }
    return changed;
  }
  function pack(indices,packet){
    let count=0;
    for(let i=0;i<length;i++){
      const first=starts[i]/indices.BYTES_PER_ELEMENT;
      packet.set(indices.subarray(first,first+counts[i]),count);
      count+=counts[i];
    }
    return count;
  }
  return {starts,counts,order,pack};
}
function shellLayer(gl,main,{program,material},uniforms,preparedScene){
  const chartOnly=!preparedScene;
  let geometry,mesh,plan,colonies;
  function upload(){
    const source=preparedScene?.shells??shellMesh(Hive.cells,chartOnly);
    if(preparedScene)preparedScene.shells=null;
    mesh={batches:source.batches,bounds:source.bounds};
    geometry=new THREE.BufferGeometry();
    const vertices=new THREE.InterleavedBuffer(source.data,6).onUpload(releaseMapArray);
    geometry.setAttribute('position',new THREE.InterleavedBufferAttribute(vertices,3,0));
    geometry.setAttribute('normal',new THREE.InterleavedBufferAttribute(vertices,3,3));
    // View the worker's packed bytes directly. Only corner is normalized,
    // since the vertex shader already scales profile by 1/120.
    const {elevation,indices}=source,offset=elevation.byteOffset+elevation.byteLength;
    const profile=new Uint8Array(elevation.buffer,offset,vertices.count);
    const corner=new Uint8Array(elevation.buffer,offset+vertices.count,vertices.count);
    geometry.setAttribute('elevation',new THREE.BufferAttribute(elevation,3).onUpload(releaseMapArray));
    geometry.setAttribute('profile',new THREE.BufferAttribute(profile,1).onUpload(releaseMapArray));
    geometry.setAttribute('corner',new THREE.BufferAttribute(corner,1,true).onUpload(releaseMapArray));
    {
      const group=new THREE.InstancedBufferGeometry();
      for(const [name,attribute] of Object.entries(geometry.attributes))group.setAttribute(name,attribute);
      group.setIndex(new THREE.BufferAttribute(source.colony,1).onUpload(releaseMapArray));
      const lakes=Hive.lakes.filter(lake=>Math.hypot(lake.x,lake.y)<102).map(({x,y,angle,scale,mirror})=>
        ({x,y,mirror,c:Math.cos(angle)/scale,s:-Math.sin(angle)/scale}));
      colonies={group,lakes,origins:new Float32Array(lakes.length*4)};
    }
    plan=shellIndexPlan(mesh);
    if(!chartOnly&&gl.getExtension('WEBGL_multi_draw')){
      geometry.setIndex(new THREE.BufferAttribute(indices,1).onUpload(releaseMapArray));
    }else{
      // Rebuild this list in JS whenever transparency order changes.
      mesh.indices=indices;
      const packet=new indices.constructor(indices.length);
      geometry.setIndex(new THREE.BufferAttribute(packet,1).setUsage(THREE.DynamicDrawUsage));
    }
    if(!chartOnly)for(const c of Hive.cells)shellShapes.delete(c);
  }
  function drawShells(v,o,writeDepth=false){
    const p=shellPose(v,o,gl.drawingBufferWidth,gl.drawingBufferHeight);
    if(!p||preparedScene?.pending||(chartOnly?!p.weights[2]&&!p.weights[3]:!p.weights[0]))return;
    const projection=Hive.lens(v);
    p.visible=Hive.frustum(v,p.w,p.h,projection);
    if(!geometry)upload();
    const visible=mesh.batches.filter(b=>shellVisible(b,v,p)).sort((a,b)=>a.depth-b.depth||a.radius-b.radius);
    // Repack the single-draw fallback only when the submitted order changes.
    if(plan.order(visible)&&mesh.indices){
      const {index}=geometry,count=plan.pack(mesh.indices,index.array);
      geometry.setDrawRange(0,count);
      index.clearUpdateRanges();
      index.addUpdateRange(0,count);
      index.needsUpdate=true;
    }
    const {frame,pose,eye,bounds,heights,weights,lens,eyePosition,inverseRadius}=uniforms;
    gl.useProgram(program);
    setSkyClearance(gl,eyePosition,inverseRadius,v,o);
    gl.uniform1i(uniforms.vapor,12);
    gl.uniform3f(uniforms.weather,o.clouds*.01,o.cloudShift,o.glint*.01);
    gl.uniform4f(frame,v.x,v.y,v.r,ease01((v.zoom-.30)/.31));
    gl.uniform4f(pose,p.ca,p.sa,p.opacity,p.innerRadius);
    gl.uniform3iv(bounds,mesh.bounds);gl.uniform4fv(weights,p.weights);gl.uniform4fv(heights,p.heights);
    gl.uniform4f(eye,v.s,v.c,p.w,p.h);
    gl.uniform4fv(lens,projection);
    material.depthTest=!!o.hive;
    material.depthWrite=!!writeDepth&&!!o.hive;
    if(o.hive){
      const {group,lakes,origins}=colonies,count=group.index.count/2;
      // Cull whole openings in camera space. Two orientations, at most
      // two submissions, no per-lake buffers, images or render targets.
      for(let sign=1;sign>=-1;sign-=2){
        let k=0;
        for(const lake of lakes){
          if(lake.mirror!==sign)continue;
          const x=p.ca*lake.x-p.sa*lake.y,y=p.sa*lake.x+p.ca*lake.y;
          if(!p.visible(x,y,9,9,0,2.30))continue;
          origins[k++]=lake.x;origins[k++]=lake.y;
          origins[k++]=lake.c;origins[k++]=lake.s;
        }
        if(!k)continue;
        group.instanceCount=k/4;
        group.setDrawRange(sign>0?0:count,count);
        gl.uniform1f(uniforms.mirror,sign);
        gl.uniform4fv(uniforms.openings,origins,0,k);
        renderMapMesh(gl,group,material);
      }
      gl.uniform1f(uniforms.mirror,0);
    }
    if(visible.length){
      if(mesh.indices)renderMapMesh(gl,geometry,material);
      else renderMapBatch(gl,geometry,material,plan.starts,plan.counts,visible.length);
    }
    gl.useProgram(main);
  }
  drawShells.release=()=>{
    geometry?.dispose();
    colonies?.group.dispose();
    geometry=plan=mesh=colonies=null;
  };
  return drawShells;
}

// Canvas fallback uses the projected silhouette of the same caps. A projected
// footprint alone would collapse into a thin strip when the camera tilts.
function drawFlatShells(ctx,v,o){
  const p=shellPose(v,o,ctx.canvas.width,ctx.canvas.height);
  if(!p)return;
  // Canvas applies the perspective transform to the entire composite.
  p.visible=Hive.frustum(v,p.w,p.h,[0,0,0,0]);
  const chart=drawFlatShells.chart??=shellRecords(Hive.cells,true);
  const fields=p.weights[0]?(drawFlatShells.fields??=shellRecords(Hive.cells)):[];
  const visible=chart.concat(fields).filter(b=>shellVisible(b,v,p))
    .sort((a,b)=>a.depth-b.depth||a.radius-b.radius);
  function height(z){return z>2.14?2.30-.16*Math.exp((2.14-z)/.16):z}
  function cross(a,b,c){
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  }
  function half(points){
    const line=[];
    for(const q of points){
      while(line.length>1&&cross(line[line.length-2],line[line.length-1],q)<=0)line.pop();
      line.push(q);
    }
    line.pop();return line;
  }
  ctx.save();
  for(const {cell,kind,depth,rows,apex,radius,bases,crown} of visible){
    const fade=kind>=2?1:(1-ease01((Math.abs(depth-p.along)*v.r*v.c/p.h-.65)/1.17))*
               (1-ease01((Math.hypot(cell.x,cell.y)-6.8)/1.4));
    if(!fade)continue;
    const alt=p.heights[kind],peak=height(alt*apex[2]+crown)-crown;
    const scale=kind===3?p.innerRadius:1;
    const x=v.x+(p.ca*apex[0]-p.sa*apex[1])*v.r;
    const y=v.y+((p.sa*apex[0]+p.ca*apex[1])*v.s-crown*v.c)*v.r;
    const points=[[x,y-v.r*peak*v.c]],rim=[];
    for(let j=0;j<rows.length;j+=j===rows.length-2?1:2){
      const bottom=j===rows.length-1;
      for(let i=0;i<rows[j].length;i+=bottom?1:2){
        const [u,w,z]=rows[j][i];
        const h=bottom?Hive.lift(u,w):height(z*alt+bases[j][i]);
        const q=[v.x+(u*p.ca-w*p.sa)*scale*v.r,v.y+((u*p.sa+w*p.ca)*scale*v.s-h*v.c)*v.r];
        points.push(q);
        if(bottom)rim.push(q);
      }
    }
    points.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
    // At the front use the actual shoreline, including concave bays.
    // The projected raster follows the bowl, with no displaced ice crest.
    const line=half(points);
    let left=0,right=0;
    for(let i=1;i<rim.length;i++){
      if(rim[i][0]<rim[left][0])left=i;
      if(rim[i][0]>rim[right][0])right=i;
    }
    if(v.c<.025)line.splice(0,line.length,...rim);
    else{
      line.push(points.at(-1));
      for(let i=right;i!==left;i=(i+1)%rim.length)line.push(rim[i]);
      line.push(rim[left]);
    }
    const top=y-v.r*Math.hypot(radius*scale*v.s,peak*v.c);
    const sky=ctx.createLinearGradient(x,top,x,y+radius*scale*v.r*v.s);
    sky.addColorStop(0,'rgba(183,228,251,.44)');
    sky.addColorStop(.16,'rgba(116,184,218,.17)');
    sky.addColorStop(.53,'rgba(65,145,194,.054)');
    sky.addColorStop(1,'rgba(22,76,125,.25)');
    ctx.globalAlpha=Math.min(1,fade*p.opacity*p.weights[kind]);
    ctx.beginPath();for(const q of line)ctx.lineTo(q[0],q[1]);ctx.closePath();
    ctx.fillStyle=sky;ctx.fill();
    ctx.lineWidth=Math.max(1,v.r*.005);ctx.strokeStyle='rgba(201,239,255,.79)';ctx.stroke();
    // The fallback has no depth buffer. Draw just the facing half of
    // each shared pane, projected between the same ice foot and bevel.
    if(!kind&&v.c>.03){
      const seam=rows[capRows],n=seam.length;
      ctx.globalAlpha*=Math.min(1,(v.c-.03)*2);
      ctx.fillStyle='rgba(47,136,188,.25)';
      ctx.strokeStyle='rgba(200,242,255,.77)';
      for(let i=0;i<n;i+=12){
        const end=(i+12)%n;
        const edge=k=>{
          const [u,w,z]=seam[k],h=height(z*alt+bases[capRows][k]);
          return [v.x+(u*p.ca-w*p.sa)*v.r,v.y+((u*p.sa+w*p.ca)*v.s-h*v.c)*v.r];
        };
        const a=edge(i),b=edge(end);
        if(a[0]<=b[0])continue;
        ctx.beginPath();ctx.moveTo(...a);
        for(let j=1;j<=12;j++)ctx.lineTo(...edge((i+j)%n));
        for(let j=12;j>=0;j--)ctx.lineTo(...rim[(i+j)%n]);
        ctx.closePath();ctx.fill();
        ctx.beginPath();ctx.moveTo(...rim[i]);ctx.lineTo(...a);
        for(let j=1;j<=12;j++)ctx.lineTo(...edge((i+j)%n));
        ctx.lineTo(...rim[end]);ctx.stroke();
      }
    }
  }
  ctx.restore();
}
