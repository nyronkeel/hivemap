'use strict';

// Cross-section of the open cavern, in radii of the entire central cell.
// The foot follows the individual ice basins. The upper rim meets the
// continuous stone shelf at the same elevation as the other openings.
function cavernMesh(contours=false){
  const n=Hive.perimeter.length, layers=112, stride=8;
  // A single, low-amplitude erosion field across the whole plateau.
  const field=new Float32Array(65536);
  let seed=79317;
  for(let k=0;k<field.length;k++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    field[k]=seed/2147483648-1;
  }
  function rock(u,v){
    const a=Math.floor(u),b=Math.floor(v),d=(a+256*b)&65535;
    u-=a;v-=b;u*=u*(3-2*u);v*=v*(3-2*v);
    return (1-v)*((1-u)*field[d]+u*field[(d+1)&65535])+
      v*((1-u)*field[(d+256)&65535]+u*field[(d+257)&65535]);
  }
  // Sample the central wall once in ice chart coordinates. All neighbours
  // use the same local bearings as the glass and colour maps in farColony.
  const feet=new Float32Array(n),lips=new Float32Array(n);
  for(let i=0;i<n;i+=contours===true?2:1){
    const a=i*2*Math.PI/n,x=Math.cos(a),y=Math.sin(a);
    // Keep buttresses aligned with the bays below the waterline. The
    // change in radius never varies the elevation of the plateau.
    const d=Math.hypot(x,.09),e=.5*d+Math.sqrt(.75)*Math.abs(y);
    const hex=.5*(d+e+Math.hypot(d-e,.069));
    [feet[i],lips[i]]=Hive.cliff(i,9.19/(.27+.73*hex)+.13*rock(4*x,4*y)
      +.079*rock(9*x,9*y)+.067*rock(16*x,16*y));
  }
  // Every neighbouring lake has a fixed floor and a rock lip. The same
  // contour describes the CPU shore and the height field on the GPU mesh.
  const valleys=[],spacing=23*Math.sqrt(.75);
  if(contours!==true)for(let j=-5;j<=5;j++)for(let i=-6;i<=6;i++){
    const x=23*(i+.5*j),y=spacing*j;
    if((!i&&!j)||Math.hypot(x,y)>101)continue;
    const a=2*i+j,b=j;
    const u=a*.19151+b*.83453,w=b*.51759+a*.73152;
    const f=u-Math.floor(u),g=w-Math.floor(w);
    const lake={x,y,level:2.60-.62*f,angle:Math.PI/3*(Math.floor(6*f)+.5)+.16*(g-.5),
      mirror:g>.5?-1:1,scale:1.07+.045*f,shoulder:.8*(g-.5)};
    valleys[13*(j+5)+i+6]=lake;
  }
  function bankWidth(lake,foot,lip){
    return Math.max(1.24,lip+lake.shoulder-foot);
  }
  // The radial grid crosses the bank obliquely. Span the half-width of
  // the ice seam on both sides so a triangle cannot pinch its corners.
  const support=contours?null:feet.map((r,i)=>
    .18+Math.max(r,feet[(i+n-2)%n],feet[(i+2)%n]));
  function shore(lake,x,y){
    // Rotate, then reflect. Interpolate across the closing ray as well.
    const a=Math.atan2(y,x)+lake.angle;
    const u=(lake.mirror<0?Math.PI-a:a)*(n/(2*Math.PI));
    const k=Math.floor(u),i=(k+n)%n,j=(i+1)%n,t=u-k;
    const foot=support[i]+t*(support[j]-support[i]);
    const lip=lips[i]+t*(lips[j]-lips[i]);
    return (Math.hypot(x,y)*lake.scale-foot)/bankWidth(lake,foot,lip);
  }
  if(contours==='valleys'){
    for(const lake of valleys)if(lake){
      const step=Math.hypot(lake.x,lake.y)<24?2:4;
      const bank=lake.bank=new Float32Array(n/step*4);
      for(let i=0;i<n;i+=step){
        const a=i*2*Math.PI/n;
        const b=(lake.mirror<0?Math.PI-a:a)-lake.angle;
        const x=Math.cos(b)/lake.scale,y=Math.sin(b)/lake.scale;
        const foot=feet[i],width=bankWidth(lake,foot,lips[i]),k=4*i/step;
        bank[k]=foot*x;bank[k+1]=foot*y;
        bank[k+2]=width*x;bank[k+3]=width*y;
      }
    }
    return valleys.filter(Boolean);
  }
  // Canvas only needs alternate bearings and the main cross-section
  // rows through the shoulder. Sample the same relief without allocating
  // normals, terrain indices or the distant colony texture.
  const rows=contours?Array.from({length:17},()=>new Float32Array(n/2*3)):null;
  const vertices=contours?null:new Float32Array(n*(layers+1)*stride);
  // The first coordinate describes progress from the foot to the shoulder.
  // Beyond 1 it measures the distance along the shelf. The second is the
  // fraction of the climb. Both are monotone, even in the decimated mesh.
  const profile=[[0,0],[.12,.04],[.16,.107],[.194,.194],[.30,.286],[.33,.382],
    [.36,.481],[.51,.572],[.55,.664],[.59,.749],[.75,.824],[.81,.892],
    [1,.945],[1.16,.981],[1.41,.997],[1.83,1],[3.2,1],[5.9,1],[9.1,1],
    [12.9,1],[16.9,1],[20.7,1],[24.3,1],[29.2,1],[35.4,1],[43.2,1],
    [53.8,1],[69.8,1],[98.2,1]];
  if((profile.length-1)*4!==layers)throw Error('Incomplete cavern profile');
  for(let i=0;i<n;i+=contours?2:1){
    const a=i*2*Math.PI/n,x=Math.cos(a),y=Math.sin(a);
    const foot=feet[i],lip=lips[i];
    const base=Hive.lift(foot,0);
    const spur=.063*rock(23*x,23*y)+.031*rock(47*x,47*y);
    // Snowmelt collects in a few gullies and splits into hanging tongues.
    // Ice coverage never carves a notch into the supporting rock.
    const catchment=.43*rock(6*x+.27,6*y+4.1)+.43*rock(18*x-3,18*y+.22)
                    +.22*rock(45*x+.18,45*y-7);
    const vein=rock(55*x,55*y+11);
    for(let j=0;j<=(contours?4*(rows.length-1):layers);j+=contours?4:1){
      const m=Math.min(profile.length-2,j>>2),t=j*.25-m;
      const [r,z]=profile[m],[r2,z2]=profile[m+1];
      const climb=z+t*(z2-z),run=r+t*(r2-r);
      const buttress=Math.min(1,run),bench=4*buttress*(1-buttress);
      const fold=.042*rock(14*x+buttress,14*y-buttress)+spur;
      let radius=foot+(lip-foot)*(buttress+bench*fold)+Math.max(0,run-1);
      const plains=Math.max(0,Math.min(1,(run-2)/7));
      radius+=(9.8-lip)*plains*plains*(3-2*plains);
      // Height depends only on the world point, never on a crest row or
      // the camera. Keep the foreground slope below the grazing sightline.
      const X=radius*x,Y=radius*y;
      const mass=rock(.158*X,.143*Y);
      const u=.21*X+.102*Y+.23*mass,across=.46*Y-.202*X;
      const strata=rock(u,across);
      const top=4.24+.062*mass+.032*strata+.012*rock(1.65*u,1.7*across);
      let h=base+(top-base)*climb;
      // Carve the actual shelf, including the coarse mesh. A ray grazing
      // the front bank must hit rock before it can see the submerged hive.
      if(!contours&&radius>11.5){
        const row=Math.floor(Y/spacing),col=Math.round(X/23-.5*row);
        const nextCol=Math.round(X/23-.5*(row+1));
        const k=13*(row+5)+col+6;
        const x=X-23*(col+.5*row),y=Y-spacing*row;
        const lake=x*x+y*y<(11.5-Math.abs(x))**2+(spacing-y)**2?
          valleys[k]:valleys[k+13+nextCol-col];
        if(lake){
          const t=Math.max(0,Math.min(1,shore(lake,X-lake.x,Y-lake.y)));
          h=lake.level+(h-lake.level)*t*t*(3-2*t);
        }
      }
      if(contours){
        const row=rows[j/4],offset=i/2*3;
        row[offset]=X;row[offset+1]=Y;row[offset+2]=h;
        continue;
      }
      // Ice fills troughs of the same two fields that lift the plateau.
      // Hanging glaciers fork along recessed buttresses on the cliff.
      const pocket=rock(2.4*u+.38*strata,1.56*across+.63*mass);
      const basin=.42-3.8*(top-4.24)-.19*strata+.20*pocket;
      const chute=catchment+.11*vein+.22*rock(16*x+climb,16*y+climb);
      const branch=rock(31*x+2.7*climb+catchment,31*y-climb+vein*.23);
      const tongue=.3+chute*.65+branch*.18+1.6*bench*fold;
      const apron=Math.min(1,Math.max(0,(j-37)/20));
      const flow=Math.max(0,Math.min(1,tongue+(basin-tongue)*apron,(j-4)*.078));
      const off=(j*n+i)*stride;
      vertices[off]=x*radius;vertices[off+1]=y*radius;vertices[off+2]=h;
      // The integer row and fractional flow split before interpolation.
      vertices[off+6]=j+.5*flow;
    }
  }
  if(contours)return rows;
  for(let j=0;j<=layers;j++)for(let i=0;i<n;i++){
    const offset=(j*n+i)*stride,prev=(j*n+(i+n-1)%n)*stride,next=(j*n+(i+1)%n)*stride;
    const l=offset-(j>0?n*stride:0),r=offset+(j<layers?n*stride:0);
    const ax=vertices[r]-vertices[l],ay=vertices[r+1]-vertices[l+1],az=vertices[r+2]-vertices[l+2];
    const bx=vertices[next]-vertices[prev],by=vertices[next+1]-vertices[prev+1],bz=vertices[next+2]-vertices[prev+2];
    const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx,scale=1/Math.hypot(x,y,z);
    vertices[offset+3]=x*scale;vertices[offset+4]=y*scale;vertices[offset+5]=z*scale;
    // Ambient occlusion from two scales of neighbouring geometry. A ledge
    // above a recess masks the sky whereas an exposed crest remains bright.
    let cover=0;
    for(let step=2;step<=8;step*=4){
      for(let dir=0;dir<4;dir++){
        const row=dir<2 ? j : Math.max(0,Math.min(layers,j+(dir===2?step:-step)));
        const col=dir>=2 ? i : (i+(dir?step:-step)+n)%n;
        const k=(row*n+col)*stride;
        const u=vertices[k]-vertices[offset],v=vertices[k+1]-vertices[offset+1],w=vertices[k+2]-vertices[offset+2];
        cover+=Math.max(0,(x*u+y*v+z*w)*scale/Math.sqrt(.0001+u*u+v*v+w*w)-.08);
      }
    }
    vertices[offset+7]=1/(1+.32*cover);
  }
  // A common pair of index buffers, tiled into 4 rings of 16 sectors.
  // Each sector includes its final row and column for bounds at both LODs.
  const tile=28,bounds=new Float32Array((n/tile)*(layers/tile)*6);
  const full=n*layers*6,indices=new Uint16Array(full+full/4);
  let offset=0,bound=0;
  for(const step of [1,2])for(let y=0;y<layers;y+=tile)for(let x=0;x<n;x+=tile){
    if(step===1){
      let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
      let low=Infinity,high=-Infinity;
      for(let j=y;j<=y+tile;j++)for(let i=x;i<=x+tile;i++){
        const k=(n*j+i%n)*stride,X=vertices[k],Y=vertices[k+1],Z=vertices[k+2];
        left=Math.min(left,X);right=Math.max(right,X);
        top=Math.min(top,Y);bottom=Math.max(bottom,Y);
        low=Math.min(low,Z);high=Math.max(high,Z);
      }
      bounds.set([(left+right)/2,(top+bottom)/2,(right-left)/2,(bottom-top)/2,low,high],bound);
      bound+=6;
    }
    for(let j=y;j<y+tile;j+=step)for(let i=x;i<x+tile;i+=step){
      const a=j*n+i,b=j*n+(i+step)%n,c=a+step*n,d=b+step*n;
      indices[offset++]=a;indices[offset++]=c;indices[offset++]=b;
      indices[offset++]=b;indices[offset++]=c;indices[offset++]=d;
    }
  }
  // One reusable impostor for all distant openings. Bake the same glass
  // normals, shared walls and inner shelves as the detailed geometry.
  // No lights or colours are baked; reflections follow the eye on flight.
  const width=384,scale=width/(2*Hive.span),mid=(width-1)/2;
  const glass=new Uint8Array(width*width*4);
  function imprint(path,channel,half){
    let [a,b]=path.at(-1);
    for(const [x,y] of path){
      const u=x-a,v=y-b,len=u*u+v*v;
      const pad=half+1;
      const left=Math.max(0,Math.ceil(mid+scale*Math.min(a,x)-pad));
      const right=Math.min(width-1,Math.floor(mid+scale*Math.max(a,x)+pad));
      const top=Math.max(0,Math.ceil(mid+scale*Math.min(b,y)-pad));
      const bottom=Math.min(width-1,Math.floor(mid+scale*Math.max(b,y)+pad));
      for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
        const dx=(i-mid)/scale-a,dy=(j-mid)/scale-b;
        const t=Math.max(0,Math.min(1,(dx*u+dy*v)/len));
        const rx=dx-t*u,ry=dy-t*v;
        const d=scale*Math.sqrt(rx*rx+ry*ry);
        const k=4*(j*width+i)+channel;
        const value=Math.min(1,Math.max(0,(half+.7-d)/(half*.61+.55)));
        glass[k]=Math.max(glass[k],Math.round(value*255));
      }
      a=x;b=y;
    }
  }
  for(const cell of Hive.cells){
    // Scan-convert the actual boundary in the worker. The two unused
    // normal codes (0,0) are reserved for exposed rock outside the hive.
    const {edge,x:cx,y:cy,filmRadius}=cell;
    let low=Infinity,high=-Infinity;
    for(const pt of edge){low=Math.min(low,pt[1]);high=Math.max(high,pt[1])}
    for(let j=Math.max(0,Math.ceil(mid+scale*low));j<=mid+scale*high&&j<width;j++){
      const y=(j-mid)/scale;
      let a=edge.at(-1),left=Infinity,right=-Infinity;
      for(const b of edge){
        if((a[1]>y)!==(b[1]>y)){
          const x=a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]);
          left=Math.min(left,x);right=Math.max(right,x);
        }
        a=b;
      }
      const ny=Math.round(127.5*(1+(y-cy)/filmRadius));
      for(let i=Math.max(0,Math.ceil(mid+scale*left));i<=mid+scale*right&&i<width;i++){
        const k=4*(j*width+i);
        glass[k]=Math.round(127.5*(1+((i-mid)/scale-cx)/filmRadius));
        glass[k+1]=ny;
      }
    }
    imprint(edge,2,.19*scale);
    for(const {rim} of cell.bands)imprint(rim,3,.046*scale);
  }
  for(let k=0;k<2;k++){
    const rim=[];
    for(let i=0;i<512;i+=8){
      const r=Hive.centralRims[2*i+k],a=i*Math.PI/256;
      rim.push([r*Math.cos(a),r*Math.sin(a)]);
    }
    imprint(rim,3,.046*scale);
  }
  return {vertices,indices,full,bounds,glass};
}

// The last shelves and the world behind them meet at the same radiance.
// Volumetric fog is composited separately over the actual scene depth.
const caveAir=[.213,.292,.378];
const caveSunGLSL='normalize(vec3(-.75,.35,.63))';
const caveMistGLSL=`
    vec3 caveMist(sampler2D rockNoise,vec2 xy,float time,float density){
      return vec3(${caveAir.join(',')});
    }
`;

function createCavern(gl,main,preparedScene,shaders){
  const job=shaders.begin('cavern',{
    transparent:true,blending:THREE.NormalBlending,
    depthTest:true,depthWrite:true,depthFunc:THREE.LessDepth
  });
  const {shader}=job;
  shader(gl.VERTEX_SHADER,`#version 300 es
    ${Hive.lensGLSL}
    layout(location=0) in vec3 p;
    layout(location=1) in vec3 norm;
    layout(location=2) in vec2 slope;
    uniform vec4 frame,eye;
    uniform vec2 size;
    out vec3 position,normal;
    out vec3 band;
    void main(){
      vec2 q=mat2(eye.x,eye.y,-eye.y,eye.x)*p.xy;
      // The same fixed crest occludes the basin and terminates the water
      // column in every view. Camera motion must never deform the spillway.
      float depth=q.y*eye.w+p.z*eye.z;
      vec2 px=frame.xy+frame.z*vec2(q.x,q.y*eye.z-p.z*eye.w);
      gl_Position=hiveClip(px,depth,size,frame.z);
      position=p;normal=norm;
      band=vec3(floor(slope.x),slope.y,2.*fract(slope.x));
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    ${Hive.lensGLSL}
    ${cellDayGLSL}
    ${glacierMaterialGLSL}
    uniform vec4 homes[${skyCount}];
    uniform highp usampler3D levels;
    uniform sampler2D iceMap,stone,alpine,colony,colonyCaps;
    uniform highp sampler3D waves;
    uniform vec2 membrane;
    uniform vec4 frame,eye;
    uniform vec4 tide,swell;
    uniform vec3 cameraCell;
    uniform vec2 size;
    uniform vec3 optics;
    ${caveMistGLSL}
    in vec3 position,normal;
    in vec3 band;
    out vec4 color;
    // Two steep sets of joints and a shallow bedding plane. The absolute
    // folds break their strike into uneven facets. Use world coordinates so
    // each fracture continues over the lip and down into the exposed wall.
    // Return a bump height and a mineral contrast, without displacing rock.
    vec2 rockFaces(vec3 p,float mass,float grain,float chips,float footprint){
      vec3 strata=vec3(dot(p,vec3(.39,.21,-.14)),
                       dot(p,vec3(-.25,.78,.27)),
                       dot(p,vec3(.11,-.16,1.66)));
      vec3 fold=abs(fract(strata.yzx*vec3(.43,.64,.71)+strata.zxy*.23)-.5);
      vec3 planes=strata+.62*fold-.34*fold.zxy;
      planes+=vec3(.26*mass,.19*mass-.12*grain,.13*grain)+.047*chips;
      vec3 d=abs(fract(planes)-.5);
      // Interrupt individual joints. A plane dying out inside a block
      // produces a short shelf rather than a continuous rectangular grid.
      d.x+=max(.0,.42-mass)*.72;
      d.y+=max(.0,mass-.54)*.59;
      d.z+=max(.0,.57-grain)*.56;
      float edge=min(1.43*d.x,min(d.y,.78*d.z));
      float split=1.-smoothstep(.004,.038+.4*footprint,edge);
      float lip=1.-smoothstep(.0,.056+.3*footprint,abs(edge-.068));
      float relief=min(edge,.23)+.14*(d.x-d.y);
      float contrast=.45*(relief-.14)-.32*split+.10*lip;
      // Filter the narrow fracture shadows below their projected width.
      float weight=1.-smoothstep(.037,.20,footprint);
      return vec2(.185*relief-.013*split,contrast)*weight;
    }
    vec4 farColony(float grain,float snow,float pixelSize,inout float waterline){
      // These are perspective-correct coordinates of the triangles that
      // write the depth buffer. Never slide a second chart over the bank.
      vec2 P=position.xy;
      const vec2 spacing=vec2(23.,39.8371686);
      vec2 a=mod(P+.5*spacing,spacing)-.5*spacing;
      vec2 b=mod(P,spacing)-.5*spacing;
      vec2 cell=dot(a,a)<dot(b,b)?a:b;
      vec2 id=P-cell;
      if(dot(id,id)<1.)return vec4(0.);
      vec2 index=round(id/spacing*2.);
      vec2 f=fract(index*vec2(.19151,.51759)+index.yx*vec2(.83453,.73152));
      float bed=2.60-.62*f.x;
      waterline=bed+tide.z;
      float rise=position.z-bed;
      float detail=1.-smoothstep(24.,46.,length(id));
      if(rise>=1.52)return vec4(0.);
      float ang=1.04719755*(floor(6.*f.x)+.5)+.16*(f.y-.5);
      vec2 axis=vec2(cos(ang),sin(ang));
      mat2 turn=mat2(axis,-axis.y,axis.x);
      vec2 mirror=vec2(f.y>.5?-1.:1.,1.);
      float scale=(1.07+.045*f.x)/(2.*${Hive.span});
      vec2 uv=.5+mirror*(turn*cell)*scale;
      float lod=log2(max(.00001,pixelSize*scale));
      // A coarse triangle can bridge a narrow inlet. Recover the actual
      // footprint from the baked glass normals and the ice wall itself.
      // Outside the cells the reserved normal code is (0,0).
      vec4 cap=vec4(0.);
      float level=0.;
      if(detail>0.||rise>.005){
        level=max(.0,log2(float(textureSize(colonyCaps,0).x))+lod-.48);
        cap=textureLod(colonyCaps,uv,level);
        float inside=max(cap.b,smoothstep(.03,.24,max(cap.r,cap.g)));
        rise*=1.-inside*(1.-smoothstep(.90,1.52,rise));
      }
      float coast=1.-smoothstep(.005,.16,rise);
      float depth=tide.z-max(0.,rise);
      if(coast==0.&&depth<=0.)return vec4(0.);
      float mip=max(.0,log2(float(textureSize(colony,0).x))+lod-.48);
      // The overview already carries terrain elevation in alpha. Preserve
      // the islands under glass and let the blue belts show through.
      vec4 chart=textureLod(colony,uv,mip);
      float land=smoothstep(128.,134.,255.*chart.a);
      vec3 sea=chart.rgb*vec3(.92,.97,1.)+vec3(.012,.076,.12)*(1.-land);
      vec3 view=normalize(cameraCell-position);
      // The colony texture and light map share the same mirrored local
      // coordinates. Reuse emitters, never build another terrain mesh.
      vec2 site=(uv-.5)*(2.*${Hive.span});
      int zone=int(textureLod(levels,vec3(uv,.5),0.).r);
      if(zone==0&&length(site)<.52)zone=length(site)<.275?2:1;
      int k=zone*4;
      vec4 primary=lamps[k],second=lamps[k+1];
      vec3 up=vec3(0.,0.,1.);
      vec2 weights=sunWeights(site,primary,second,homes[zone].xyw);
      vec3 beam=emitterDirection(primary,site),other=emitterDirection(second,site);
      if(detail>0.&&coast>0.){
        // The mineral edge, ice and glass share one footprint. Only the
        // lighting changes with the viewer, never the material coordinates.
        vec2 n=2.*cap.rg-1.;
        vec2 sun=weights.x*beam.xy+weights.y*other.xy;
        float lit=clamp(.65-dot(n,sun)*.43+.46*(grain+snow-1.),.12,1.);
        vec3 ice=mix(vec3(.08,.31,.46),vec3(.82,.94,1.),lit);
        float shade=weights.x*textureLod(colonyCaps,uv+.011*beam.xy,level).b;
        if(weights.y>0.)shade+=weights.y*textureLod(colonyCaps,uv+.011*other.xy,level).b;
        sea*=1.-.52*shade*detail*localStrength;
        sea+=vec3(.36,.63,.77)*(.67*glacierFringe(cap.a,grain,snow-.5)*detail);
        sea=mix(sea,ice,glacierFringe(cap.b,grain,snow-.5)*detail);
        if(membrane.x>0.){
          vec2 slope=n*(1.31+.25*dot(n,n))*membrane.y;
          vec3 N=normalize(vec3(slope,sqrt(max(.012,1.-dot(slope,slope)))));
          vec3 V=vec3(mirror*(turn*view.xy),view.z);
          float grazing=1.-clamp(dot(N,V),0.,1.);
          vec3 reflection=reflect(-V,N);
          // A curved cap sees dark rock below the rim and sky above
          // it. The bright arc follows the eye even over a still lake.
          float arc=1.-smoothstep(.0,.23+.24*pixelSize,abs(reflection.z-.27));
          vec3 sky=mix(vec3(.035,.13,.21),vec3(.39,.71,.94),
                       smoothstep(-.21,.36,reflection.z));
          float film=.19+.58*grazing*grazing+.34*arc;
          film*=membrane.x*detail*(1.-smoothstep(.78,1.28,dot(n,n)));
          sea=mix(sea,mix(sky,vec3(.79,.94,1.),arc),min(.9,film));
        }
      }
      if(depth>0.){
        // Intersect the actual view ray with the local water plane. Let
        // the submerged chart stay fixed while the reflected sky moves.
        float path=depth/max(.001,view.z);
        float cover=smoothstep(.0,.10,depth);
        float rim=1.-smoothstep(.0,.30,depth);
        vec3 blue=mix(vec3(.014,.23,.34),vec3(.08,.51,.60),rim);
        sea=mix(blue,sea,mix(1.,coast,cover)*exp2(-min(path,4.)*vec3(.56,.28,.16)));
        if(detail>0.){
          vec2 water=P+view.xy*path;
          // One sample from the main ocean's wind volume. Fade the
          // shorter waves first when viewed at a grazing angle.
          vec3 wind=textureLod(waves,vec3(water*vec2(.24,.39),swell.x*.014),1.).rgb;
          vec2 ripple=(wind.gb-.5)*(1.-smoothstep(vec2(.08,.04),vec2(.43,.23),vec2(pixelSize)));
          vec3 wave=normalize(vec3(ripple*(.48*swell.y),1.));
          vec3 ray=reflect(-view,wave);
          float graze=1.-clamp(dot(view,wave),0.,1.);
          vec3 reflected=vec3(mirror*(turn*ray.xy),ray.z);
          vec2 shine=max(vec2(0.),vec2(dot(reflected,beam),dot(reflected,other)));
          float light=.04+.54*graze*graze+.72*dot(weights,pow(shine,vec2(32.)))*swell.z;
          float spray=rim*swell.w*swell.y*smoothstep(.28,.76,wind.g);
          float edge=smoothstep(5.5,8.2,length(water-id));
          float floe=edge*tide.w*smoothstep(.94,1.10,wind.r+.34*wind.b+.22*tide.w);
          sea=mix(sea,vec3(.73,.92,1.),min(.92,light+spray+floe)*detail*cover*tide.y);
        }
        coast=max(coast,cover);
      }
      if(localStrength>0.){
        vec2 flux=localFlux(site,up,homes[zone].xyw,primary,second,lamps[k+2],lamps[k+3],vec2(1.));
        sea=mix(sea,lightLand(sea,flux),coast*(1.-.28*cap.b));
      }
      return vec4(sea*(.76+.24*band.y),coast);
    }
    void main(){
      vec3 N=normalize(normal);
      vec2 P=position.xy;
      float z=position.z;
      float deep=max(0.,z-${Hive.slope}*clamp(dot(P,P)-2.,0.,80.))*.72;
      // Approximate cylindrical coordinates avoid stretching a horizontal
      // texture over steep cliffs. Integral repeats across atan's cut.
      float r=length(P);
      float plateau=smoothstep(43.,56.,band.x);
      // Quartz bands and abrasion tracks run along the same axis as the
      // large, glacially rounded granite slabs in the vertex field.
      vec2 shelf=mat2(.71,-.54,.35,1.14)*P+vec2(.21,-.28)*z;
      float cap=texture(stone,shelf*.046).r;
      float drift=texture(iceMap,abs(fract(shelf*.061+.009*cap)*2.-1.)).r;
      vec2 scar=mat2(.055,-.032,.024,.062)*shelf;
      float seamRock=texture(alpine,scar+.032*cap).r;
      float bedrock=texture(alpine,mat2(.081,.109,-.13,.094)*P+.019*drift+.047*z).r;
      float mineral=mix(seamRock,bedrock,smoothstep(.15,.83,cap));
      vec3 skyLight=caveMist(stone,P,optics.z,optics.y);
      float range=r+.94*(cap-.48)+1.2*(drift-.55);
      // A low veil at the rim, then several wide overlapping air layers.
      // The final loss of terrain contrast is independent of fog density.
      float haze=(.10*smoothstep(9.,24.,range)+.28*smoothstep(19.,43.,range)+
                  .36*smoothstep(31.,72.,range))*clamp(optics.y,0.,1.35);
      float horizon=smoothstep(41.,93.,range);
      float veil=mix(haze,1.,horizon);
      if(r>95.){
        color=vec4(skyLight*optics.x,frame.w);
        return;
      }
      vec4 colonyColor=vec4(0.);
      // Interpolate the actual rock position. The ray is independent
      // of framebuffer orientation, multisampling and resolution changes.
      vec3 dx=dFdx(position),dy=dFdy(position);
      float pixelSize=max(length(dx.xy),length(dy.xy));
      float waterline=tide.x;
      if(r>11.4&&z<4.08){
        colonyColor=farColony(cap,drift,pixelSize,waterline);
        if(colonyColor.a>=1.){
          color=vec4(mix(colonyColor.rgb,skyLight,veil)*optics.x,frame.w);return;
        }
      }
      // Keep the central mineral, crack and relief model on every rock
      // bridge. Fragments covered by a lake have already returned.
      float mass=cap,cliff=cap,grit=cap,block=cap,ice=drift,splinters=drift;
      // On the plateau skip the cylindrical wall maps. A small overlap
      // on the lip blends the two projections without a visible join.
      float face=mineral;
      if(band.x<56.){
        float u=atan(P.y,P.x)*1.27323954;
        vec2 plane=vec2(u*6.25,z+.44*r);
        mass=texture(stone,plane*.04).r;
        // Separate the joint, block and grain directions. Along the wall
        // plane.x turns through 50, so each map closes at the angle seam.
        cliff=texture(stone,mat2(.14,.08,-.075,.15)*plane).r;
        grit=texture(stone,mat2(.40,-.22,.21,.41)*plane).r;
        block=texture(stone,mat2(.08,-.02,.022,.088)*plane+.009*mass).r;
        // Keep the natural ledge grain sharp. A large offset by mass
        // stretches the stone and selects cloudy mip levels on steep faces.
        face=texture(alpine,mat2(.08,.06,-.063,.092)*plane+.005*mass).r;
        vec2 g=vec2(u*1.5,z*.136+.038*r)+.005*cliff;
        ice=texture(iceMap,abs(fract(g)*2.-1.)).r;
        splinters=texture(iceMap,abs(fract(g*vec2(2.,1.3))*2.-1.)).r;
      }
      if(band.x>43.){
        cliff=mix(cliff,texture(stone,shelf*vec2(.077,.109)+.015*cap).r,plateau);
        grit=mix(grit,texture(stone,shelf*vec2(.23,.32)+.006*cliff).r,plateau);
        mass=mix(mass,cap,plateau);
        ice=mix(ice,drift,plateau);
        splinters=mix(splinters,.54*drift+.46*grit,plateau);
      }
      float scree=mix(face,mineral,plateau)-.48;
      vec2 facets=rockFaces(position,cap,cliff,scree,max(length(dx),length(dy)));
      float bedding=sin(8.*(z+.13*mass+.11*cliff+.058*grit+.095*scree)+.72*P.x-.45*P.y);
      float seam=abs(.69*cliff+.31*cap-.424+.024*bedding);
      float joint=(1.-smoothstep(.002,.036+fwidth(seam),seam))*smoothstep(.24,.56,grit-.43*scree);
      vec3 shale=mix(vec3(.211,.238,.266),vec3(.545,.493,.425),
                     clamp(.43*mass+.35*cliff+.11*grit+.095*bedding,0.,1.));
      shale*=max(.53,.86+.18*cliff+.14*grit+.038*bedding-.10*joint+1.16*scree);
      float chute=smoothstep(.34,.8,block+.09*mass+.09*cliff);
      float snowline=.48*chute+.24*mass+.14*cliff+.15*grit+.08*N.z+.22*cap+.26*scree;
      float frost=smoothstep(.42,.74,snowline-.177*deep);
      frost=max(frost,1.-smoothstep(.03,.49,deep-.38*(ice-.46)));
      // Snow survives in high pockets and settles on low-angle shelves.
      float snow=.55*cap+.14*cliff+.16*drift+.13*N.z+.057*(z-4.6)+.25*scree;
      frost=mix(frost,.35*smoothstep(.73,.98,snow),plateau);
      // The mesh carries the wide basins and hanging tongues down the
      // face. Narrow tributaries follow the mineral bedding; the same
      // fields on both sides of the brink join them to the surface ice.
      float pocket=band.z+.23*(drift-.5)+.26*(cliff-.5)+.24*scree;
      float feeder=abs(.56*cliff+.44*block-.43+.074*(mass-.5)+.028*bedding);
      float fork=1.-smoothstep(.012,.095,feeder);
      float flow=smoothstep(.25,.54,pocket+.119*fork+.16*(ice-.5));
      // Pack snow into sheltered joints and ledges. Read the unperturbed
      // grade so moving the eye never changes which slopes hold powder.
      float wet=tide.y*(1.-smoothstep(0.,.16,z-waterline+.072*(grit-.5)));
      float ledge=smoothstep(.08,.67,N.z);
      float lee=clamp(2.*(1.-band.y)-1.85*facets.y+.34*joint,0.,1.);
      float pocketSnow=ledge*smoothstep(.39,.66,snow+.51*lee+.12*(grit-.53))*(1.-wet);
      // Broken threads under the ledges. Keep narrow deposits on the
      // wetted side of the joint, independent of the screen and view ray.
      float trickle=(1.-plateau)*(1.-wet)*smoothstep(.42,.91,
        .36*fork+.36*lee+.33*ice+.21*band.z-.19*grit);
      frost=max(max(frost,flow),max(pocketSnow,trickle*.78));
      shale*=1.+.20*plateau*(cap-.53)+facets.y;
      // Two sets of finite, offset crevasses. Deep blue cores meet
      // raised pale edges. Dark debris follows the length of the ice.
      float footprint=max(length(dx),length(dy));
      float resolve=1.-smoothstep(.075,.36,footprint);
      vec2 stress=vec2(.78*shelf.x+.24*shelf.y-1.62*z,
                       .57*shelf.y-.31*shelf.x+1.18*z);
      stress+=vec2(.77*cap+.53*drift,.51*cap-.63*drift)+.24*band.z;
      vec2 fracture=abs(fract(stress+.42*abs(fract(stress.yx*.57)-.5)
                        +.16*scree+.13*(grit-.5))-.5);
      fracture+=max(vec2(.0),vec2(.46-mass,drift-.57))*.69;
      float distanceToCrack=min(fracture.x,1.31*fracture.y);
      float width=.022+.032*cap+.09*footprint;
      float crack=(1.-smoothstep(.004,width,distanceToCrack))*resolve;
      float crest=(1.-smoothstep(.0,width,abs(distanceToCrack-width*1.52)))*resolve;
      float dirt=abs(band.z+.25*(cap-.5)+.095*(grit-.5)+.11*scree-.42);
      float moraine=(1.-smoothstep(.008,.045,dirt))*smoothstep(.29,.64,cliff);
      float firn=smoothstep(.15,.96,.46*ice+.33*splinters+.17*N.z+.20*grit+.18*scree);
      // Thin frozen runnels show the underlying stone. As the ice gets
      // thicker the red component attenuates first. Snow diffuses the edge.
      float powder=max(pocketSnow,ledge*smoothstep(.24,.77,firn+.18*lee)*(1.-wet));
      float thickness=clamp(.31+.51*flow+.36*ice-.27*grit+.18*trickle,0.,1.);
      vec3 clearIce=mix(shale*vec3(.52,.89,.98),vec3(.065,.457,.648),thickness);
      vec3 frozen=mix(clearIce,vec3(.948,.975,1.),mix(firn*.69,1.,powder));
      frozen+=crest*vec3(.16,.20,.21)+trickle*vec3(.03,.055,.062);
      frozen=mix(frozen,vec3(.03,.166,.28),crack*(.92-.43*powder));
      frozen=mix(frozen,vec3(.064,.074,.094)*(.69+grit),moraine*(.84-.38*powder));
      // Perturb the actual facet normal with a surface gradient, so details
      // retain their lighting direction on overhangs as well as on the top.
      float iceBump=.017*splinters+.024*ice+.011*crest-.042*crack+.014*flow-.022*moraine
                   +.006*trickle+.024*scree;
      float bump=mix(facets.x+.025*scree+.004*grit-.004*joint,iceBump*(1.-.40*powder),frost);
      vec3 sx=cross(dy,N),sy=cross(N,dx);
      float det=dot(dx,sx);
      vec3 slope=sign(det)*(sx*dFdx(bump)+sy*dFdy(bump));
      slope/=max(abs(det)+1.4*length(slope),1e-7);
      N=normalize(N-slope);
      // Water darkens the exposed mineral near the waterline.
      vec3 stoneColor=mix(shale*(1.-.24*wet),frozen,frost);
      vec3 sun=${caveSunGLSL};
      float light=max(0.,dot(N,sun));
      float sky=smoothstep(.03,2.68,deep);
      float ambient=.32+.36*sky+.12*N.z;
      vec3 lighting=vec3(.69,.83,1.)*ambient+vec3(1.03,.92,.782)*light*(.33+.41*sky);
      lighting+=vec3(.32,.46,.61)*(1.-smoothstep(.0,.57,deep));
      vec3 col=stoneColor*lighting*(.85+.22*grit+.14*ice)*band.y;
      // Reflect the cold sky along the camera ray, including near the
      // sides of the lens. Broaden the sun lobe as facets become subpixel.
      vec3 V=normalize(cameraCell-position);
      // Diffuse sky light carried through the ice is strongest on blue
      // shaded faces. Preserve dark breaks and the rock behind thin ice.
      float scatter=frost*band.y*(1.-.79*light)*(.35+.65*sky)*(1.-.66*crack-.32*moraine);
      col+=mix(vec3(.046,.156,.198)*thickness,vec3(.182,.196,.21),powder)*scatter;
      float glass=frost*(1.-powder)*(1.-.64*firn-.30*moraine);
      float gloss=mix(glass*(.44+.56*resolve),.41,wet);
      float grazing=1.-clamp(dot(N,V),0.,1.);
      float skyFilm=smoothstep(-.36,.44,reflect(-V,N).z);
      float fresnel=.056+.68*grazing*grazing*grazing;
      vec3 bounce=mix(vec3(.18,.37,.49),vec3(.68,.84,.96),skyFilm);
      col=mix(col,bounce*band.y,gloss*fresnel);
      float shine=pow(max(0.,dot(reflect(-sun,N),V)),8.);
      float glint=shine*shine;glint*=glint;
      col+=vec3(.89,.94,1.)*band.y*light*
        (.10*shine*(wet+frost)+.51*glint*gloss);
      col-=.64*max(col-.84,0.);
      // Leave the rocky approach clear. Only the farthest ridges need
      // a gradual fade to the horizon before the geometry runs out.
      col*=1.-.26*smoothstep(7.7,12.,r);
      col=mix(col,colonyColor.rgb,colonyColor.a);
      col=mix(col,skyLight,veil)*optics.x;
      color=vec4(col,frame.w);
    }`);
  const {program,material}=job;
  // The same distant light illuminates the cliff and the air above it.
  // Clip the shared screen triangle at the pinhole horizon. All solid
  // geometry, glass, celestial bodies and foreground mist follow this pass.
  const sky=shaders.begin('air above the rim'),skyLoc={};
  sky.shader(gl.VERTEX_SHADER,`#version 300 es
    uniform vec3 viewport,lens;
    uniform vec4 eye;
    out vec3 direction;
    void main(){
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      vec2 px=vec2(p.x*viewport.x,(1.-p.y)*viewport.z);
      gl_Position=vec4((2.*px/viewport.xy-1.)*vec2(1.,-1.),0.,1.);
      vec2 q=(px-lens.xy)*lens.z;
      vec2 xy=mat2(eye.x,-eye.y,eye.y,eye.x)*vec2(q.x,q.y*eye.z-eye.w);
      direction=vec3(xy,-eye.z-q.y*eye.w);
    }`);
  sky.shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform highp sampler3D vapor;
    uniform vec3 air;
    uniform vec2 cloud;
    in vec3 direction;
    out vec4 color;
    void main(){
      vec3 ray=normalize(direction),horizon=vec3(${caveAir.join(',')});
      float h=max(0.,ray.z);
      float haze=exp(-5.*h/(1.+.54*air.z));
      float beam=pow(max(0.,dot(ray,${caveSunGLSL})),6.);
      vec3 tint=mix(vec3(.032,.096,.194),horizon,haze);
      tint+=vec3(.17,.148,.108)*beam;
      if(cloud.x>0.){
        // Sample in viewing direction, periodic in the shared wind phase.
        vec3 p=ray*vec3(.86,.86,1.92)-vec3(cloud.y,0.,0.);
        vec4 bank=textureLod(vapor,p,0.);
        vec4 curl=textureLod(vapor,3.*p+.21*bank.rgb,0.);
        float density=dot(.68*bank+.32*curl,vec4(.54,.27,.13,.06));
        float cover=smoothstep(.35,.68,density);
        float light=.48+.34*beam+.27*(1.-cover)+.14*(curl.y-.5);
        vec3 ice=vec3(.63,.77,.89)*light+vec3(.18,.12,.064)*beam;
        tint=mix(tint,ice,cover*cloud.x);
      }
      vec3 sky=mix(horizon,tint,smoothstep(0.,.16,h)*air.y);
      color=vec4(sky*air.x,1.);
    }`);
  shaders.afterLink(()=>{
    gl.useProgram(sky.program);
    for(const name of ['viewport','lens','eye','air','cloud'])
      skyLoc[name]=gl.getUniformLocation(sky.program,name);
    gl.uniform1i(gl.getUniformLocation(sky.program,'vapor'),12);
    gl.useProgram(main);
  });
  draw.sky=(v,o)=>{
    const fade=o.hiveFade*(1-v.flight.blend);
    if(!o.hive||o.catalog||fade<=0||v.c<=0||!o.atmosphere)return;
    const L=Hive.lens(v),h=gl.drawingBufferHeight;
    const rows=Math.min(h,L[1]-v.s/(v.c*L[2]));
    if(rows<=0)return;
    gl.useProgram(sky.program);
    gl.uniform3f(skyLoc.viewport,gl.drawingBufferWidth,h,rows);
    gl.uniform3f(skyLoc.lens,L[0],L[1],L[2]);
    gl.uniform4f(skyLoc.eye,Math.cos(v.a),Math.sin(v.a),v.s,v.c);
    gl.uniform3f(skyLoc.air,o.brightness*.01,Math.min(1,o.atmosphere*.01),o.fog*.01);
    gl.uniform2f(skyLoc.cloud,o.clouds*.01,o.cloudShift);
    renderMapPass(gl,sky.program,fade);
    gl.useProgram(main);
  };
  let eye,size,frame,optics,tide,swell,lens,cameraCell,membrane,lighting;
  shaders.afterLink(()=>{
    const loc=n=>gl.getUniformLocation(program,n);
    eye=loc('eye');size=loc('size');frame=loc('frame');optics=loc('optics');tide=loc('tide');
    lens=loc('lens');
    cameraCell=loc('cameraCell');
    membrane=loc('membrane');
    swell=loc('swell');
    gl.useProgram(program);
    gl.uniform1i(loc('alpine'),0);
    gl.uniform1i(loc('colony'),15);
    gl.uniform1i(loc('levels'),2);
    lighting=cellDayBinding(gl,program,preparedScene);
    gl.uniform1i(loc('colonyCaps'),1);
    gl.uniform1i(loc('waves'),12);
    gl.uniform1i(loc('iceMap'),6);gl.uniform1i(loc('stone'),14);gl.useProgram(main);
  });
  let mesh,geometry,counts,offsets,rockMap,dayMap,glassMap;
  draw.stone=(photo,day)=>{
    dayMap=day;
    if(!photo)return;
    gl.activeTexture(gl.TEXTURE0);
    rockMap=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,rockMap);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,gl.RED,gl.UNSIGNED_BYTE,photo);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);gl.bindTexture(gl.TEXTURE_2D,day);
  };
  function upload(){
    mesh??=preparedScene?.cavern??cavernMesh();
    const {vertices,indices,glass}=mesh;
    // The Earth elevation sampler uses the array target on unit 1.
    // Its separate 2D target stays resident until the hive is released.
    const width=Math.sqrt(glass.length/4);
    gl.activeTexture(gl.TEXTURE1);
    glassMap=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,glassMap);
    for(const dir of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,dir,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width,width,0,gl.RGBA,gl.UNSIGNED_BYTE,glass);
    gl.generateMipmap(gl.TEXTURE_2D);
    const tiles=mesh.bounds.length/6;
    counts??=new Int32Array(tiles);offsets??=new Int32Array(tiles);
    // Both LODs reference the same packed worker vertices and index buffer.
    geometry=new THREE.BufferGeometry();
    const data=new THREE.InterleavedBuffer(vertices,8);
    geometry.setAttribute('p',new THREE.InterleavedBufferAttribute(data,3,0));
    geometry.setAttribute('norm',new THREE.InterleavedBufferAttribute(data,3,3));
    geometry.setAttribute('slope',new THREE.InterleavedBufferAttribute(data,2,6));
    geometry.setIndex(new THREE.BufferAttribute(indices,1));
  }
  // Project each sector's fixed bounding box. Joining adjacent
  // runs costs no per-frame allocations and never copies triangle indices.
  function visible(v,w,h,ca,sa,coarse,L){
    const {bounds:b,full:count}=mesh,unit=count/(b.length/6)/(coarse?4:1);
    const start=coarse?count:0,c=Math.abs(ca),s=Math.abs(sa);
    const intersects=Hive.frustum(v,w,h,L);
    let size=0,contiguous=false;
    for(let k=0;k<b.length;k+=6){
      const x=ca*b[k]-sa*b[k+1],dx=c*b[k+2]+s*b[k+3];
      const y=sa*b[k]+ca*b[k+1],dy=s*b[k+2]+c*b[k+3];
      if(!intersects(x,y,dx,dy,b[k+4],b[k+5])){
        contiguous=false;continue;
      }
      if(contiguous)counts[size-1]+=unit;
      else {offsets[size]=2*(start+unit*(k/6));counts[size++]=unit;contiguous=true}
    }
    return size;
  }
  function draw(v,o,neighbours){
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    if(!o.hive)return;
    const L=Hive.lens(v);
    if(!geometry)upload();
    const ca=Math.cos(v.a),sa=Math.sin(v.a),runs=visible(v,w,h,ca,sa,o.moving||v.r<12,L);
    if(!runs)return;
    if(rockMap){gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,rockMap)}
    gl.useProgram(program);
    lighting(neighbours);
    gl.uniform2f(size,w,h);gl.uniform4f(eye,ca,sa,v.s,v.c);
    gl.uniform4fv(lens,L);
    const f=v.flight;
    gl.uniform3f(cameraCell,f.ex*f.ratio,f.ey*f.ratio,(f.z+f.D*v.s)*f.ratio);
    const water=oceanState(v,o);
    gl.uniform4f(tide,water.level,water.volume,water.lakeDepth,o.iceCover*.01);
    setWater(gl,swell,o);
    gl.uniform2f(membrane,o.shells&&o.shellHeight?o.shellOpacity*.01:0,o.shellHeight*.01);
    gl.uniform4f(frame,v.x,v.y,v.r,o.hiveFade);gl.uniform3f(optics,o.brightness*.01,o.fog*.01,o.cloudShift);
    renderMapBatch(gl,geometry,material,offsets,counts,runs);
    gl.useProgram(main);
    if(rockMap){gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,dayMap)}
  }
  draw.release=()=>{
    lighting.release();
    if(glassMap){gl.deleteTexture(glassMap);glassMap=null}
    if(rockMap){gl.deleteTexture(rockMap);rockMap=null}
    geometry?.dispose();
    geometry=null;
  };
  return draw;
}
