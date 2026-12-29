'use strict';
// All lengths are in radii of the complete map of the two ocean belts.
// Centroids are perturbed *before* computing shared Voronoi boundaries.
// A continuous displacement then bends both sides of each contact equally.
const Hive=(()=>{
  const span=9.3, cells=[],sites=[];
  let seed=85144387;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  // Relaxed Voronoi sites for IDs 7–36 and the 24 exterior neighbours.
  // Chosen offline on the same axial lattice to get a mixture of 4–7
  // neighbours, long shared edges and room for every glass cap. Store
  // centres only. All polygons and triple joints are still solved below.
  const layout=[
    // Second ring
    [-4.88217,0.52657], [-3.84688,2.16026], [-2.66335,4.27933],
    [-4.34799,-1.46918], [-0.73340,4.38547], [-2.74309,-4.38119],
    [2.57288,4.14698], [-0.18694,-3.88063], [4.40988,2.60601],
    [2.38111,-4.98546], [3.86680,-1.80725], [5.06330,0.26890],
    // Outer ring
    [-7.09689,-0.87814], [-6.34964,1.86505], [-4.97458,4.12077],
    [-3.77930,5.95741], [-5.90773,-2.62713], [-0.52642,6.37738],
    [-4.66375,-4.10094], [0.99178,5.20241], [-3.78620,-5.98702],
    [3.75105,5.65020], [-1.90176,-6.58613], [6.19317,3.71379],
    [0.76875,-6.45621], [6.17107,1.81565], [3.42523,-6.62407],
    [4.03174,-3.87480], [6.43304,-2.49171], [7.00382,0.10424],
    // Exterior support sites
    [-9.40769,0.33993], [-9.12889,2.43324], [-7.20758,4.02960],
    [-5.83393,7.02173], [-5.30742,8.77733], [-9.26870,-1.82642],
    [-2.98046,8.48179], [-7.51224,-3.68597], [-0.05785,8.88666],
    [-5.95526,-6.15008], [2.32908,8.35411], [-4.24787,-8.06602],
    [5.12796,8.59197], [-2.60867,-9.05750], [5.85895,6.10987],
    [-0.07430,-8.80811], [7.82093,4.69379], [3.09595,-8.50639],
    [8.07368,1.94348], [4.80479,-8.83512], [6.12217,-6.00131],
    [7.99916,-4.78243], [9.10380,-1.42030], [10.49911,-0.12772],
  ];
  for(let k=0;k<=4;k++)for(let q=-k;q<=k;q++)for(let r=-k;r<=k;r++){
    if(Math.max(Math.abs(q),Math.abs(r),Math.abs(q+r))!==k)continue;
    // Keep the chart centred. Vary the distance and bearing of each
    // immediate neighbour so its shared wall clears the outer Earth ring.
    const id=sites.length;
    let x=0,y=0;
    if(k===1){
      const radius=2.625+.16*(2*rand()-1);
      const angle=Math.atan2(Math.sqrt(.75)*r,q+.5*r)+.06*(2*rand()-1);
      x=radius*Math.cos(angle);y=radius*Math.sin(angle);
    }else if(k>1)[x,y]=layout[id-7];
    const belts=id&&k<4?[2,1,0,3,1,0,1,2,0,1,2,1,0,2,1,0,3][(id-1)%17]:0;
    // Hydraulically isolated basins have their own horizontal sea level.
    // The undulation of the divide is independent from the water surface.
    const water=id ? .009*(x*x+y*y)+.034*Math.sin(id*73.51):0;
    sites.push({id,x,y,ring:k,belts,water});
  }
  function offset(x,y){
    // The inverse, the two sides of each contact and the offline bed all
    // see the same continuous field. Never straighten just one polygon.
    const t=Math.max(0,Math.min(1,(Math.sqrt(x*x+y*y)-1.65)/1.1));
    // Let the unequal Voronoi sides set the salt polygons. Keep the
    // between-junction bow small, even on the outer rings (source/hive.cpp).
    const warp=.18+.10*t*t*(3-2*t);
    return [warp*(.109*Math.sin(2.46*y+1.28*x)+.033*Math.sin(4.36*x-3.17*y)+.008*Math.cos(9.1*y+6*x)),
            warp*(.118*Math.sin(2.17*x-1.03*y)+.037*Math.sin(4.32*y+2.75*x)+.009*Math.sin(8*x-7.2*y))];
  }
  function inverse(x,y){
    let u=x,v=y;
    for(let k=0;k<32;k++){
      const [a,b]=offset(u,v);
      if(Math.abs(u+a-x)+Math.abs(v+b-y)<1e-10)break;
      u=x-a;v=y-b;
    }
    return [u,v];
  }
  function nearest(x,y){
    const [dx,dy]=offset(x,y);let best=null,d=Infinity;
    for(const c of cells){
      const r=(x+dx-c.x)**2+(y+dy-c.y)**2;
      if(r<d){best=c;d=r}
    }
    return best;
  }
  // Shared by the glass mesh, the local sky and the offline bed. Work
  // inside the convex cell first. The inset reserves space for the bank,
  // its coordinate warp and the open channel beyond the last ice belt.
  function iceBands({id,belts},polygon){
    if(!belts)return [];
    let area=0,cx=0,cy=0;
    const planes=polygon.map(([x,y],i)=>{
      const [u,v]=polygon[(i+1)%polygon.length];
      const cross=x*v-y*u,len=Math.hypot(u-x,v-y);
      area+=cross;cx+=(x+u)*cross;cy+=(y+v)*cross;
      return [(v-y)/len,(x-u)/len,cross/len-.405];
    });
    // Keep a single star centre per family. Variation in the first
    // harmonic moves the apparent centre of each nested sweep.
    const phase=id*2.39996323;
    const x0=cx/(3*area)+.089*Math.cos(phase),y0=cy/(3*area)+.089*Math.sin(phase);
    for(const p of planes)p[2]-=x0*p[0]+y0*p[1];
    const limit=Math.min(...planes.map(p=>p[2]));
    const bands=[];
    for(let b=0;b<belts;b++){
      const k=(b+1)/belts,n=b===belts-1?64:48;
      const phi=phase+1.79*b;
      const size=belts===1?.79+.12*Math.sin(phase*2):
        k===1?.952+.026*Math.cos(phi):k+.033*Math.sin(phi);
      const rim=[];
      let minRadius=Infinity;
      for(let j=0;j<n;j++){
        const a=j*2*Math.PI/n,u=Math.cos(a),v=Math.sin(a);
        // A rounded intersection of the actual half-planes, independent
        // of side count. The higher exponent follows the outer facets.
        let sum=0;
        for(const [nx,ny,d] of planes){
          const h=Math.max(0,(nx*u+ny*v)/d),p=h*h*h*h;
          sum+=p*p*p*p;
        }
        const bound=sum**(-1/16);
        const shape=limit+(bound-limit)*(.22+.78*k);
        const sway=.062*Math.cos(a-phi)+.045*Math.sin(2*a+phase)+.028*Math.cos(3*a+phi)+.015*Math.sin(5*a-phase);
        const r=Math.min(bound,size*shape*(1+sway*(1-.58*k)));
        minRadius=Math.min(minRadius,r);
        rim.push([x0+u*r,y0+v*r]);
      }
      bands.push({x0,y0,rim,minRadius});
    }
    return bands;
  }
  for(const center of sites){
    if(center.ring>3)break;
    const {x,y}=center;
    let polygon=[[x-3,y-3],[x+3,y-3],[x+3,y+3],[x-3,y+3]];
    for(const c of sites){
      if(c===center||Math.hypot(c.x-x,c.y-y)>5)continue;
      const cut=([a,b])=>(a-(c.x+x)/2)*(c.x-x)+(b-(c.y+y)/2)*(c.y-y);
      const out=[];
      let p=polygon.at(-1),u=cut(p);
      for(const q of polygon){
        const v=cut(q);
        if((u>0)!==(v>0)){
          const t=u/(u-v);
          out.push([p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t]);
        }
        if(v<=0)out.push(q);
        p=q;u=v;
      }
      polygon=out;
    }
    const edge=[];
    polygon.forEach(([a,b],i)=>{
      const [u,v]=polygon[(i+1)%polygon.length];
      for(let j=0;j<12;j++)edge.push(inverse(a+(u-a)*j/12,b+(v-b)*j/12));
    });
    cells.push({...center,edge,bands:iceBands(center,polygon)});
  }
  // Equal pressure gives one curvature radius for all outer films.
  // At a free 120° junction the centres are R apart. The ice pins each
  // actual pair at distance D, so fit R to D by seam-length weighted
  // least squares. The bisectors stay exact even at triple contacts.
  let length=0,weighted=0;
  for(const c of cells){
    const rim=c.edge.map(([x,y])=>{const [u,v]=offset(x,y);return [x+u,y+v]});
    for(let i=0;i<rim.length;i+=12){
      const [x,y]=rim[i],[a,b]=rim[(i+12)%rim.length];
      const l=Math.hypot(a-x,b-y);
      const d=Math.abs((y-c.y)*(a-x)-(x-c.x)*(b-y))/l;
      length+=l;weighted+=l*2*d;
    }
  }
  for(const c of cells)c.filmRadius=weighted/length;
  // The central chart stays level. The same paraboloid supports the
  // floor, all membrane seams, the talus of the cave and hit testing.
  const slope=.0128;
  function lift(x,y){return slope*Math.max(0,Math.min(80,x*x+y*y-2))}
  function crest(x,y){
    return lift(x,y)+.235+.042*Math.sin(3.1*x-1.9*y)+.027*Math.sin(4.63*y+1.7*x);
  }
  // Measure the actual central cell along 512 rays. The inner shelf has
  // broader corners and a small independent drift. Keep each mean radius
  // calibrated to the source plate. Both heights fit exactly in 16 bits.
  const first=123/448,second=233/448,centralRims=new Float32Array(1024);
  {
    const edge=cells[0].edge,profile=new Float64Array(512);
    let mean=0;
    for(let i=0;i<512;i++){
      const a=i*Math.PI/256,x=Math.cos(a),y=Math.sin(a);
      let [u,v]=edge.at(-1),d=u*y-v*x;
      for(const [p,q] of edge){
        const h=p*y-q*x;
        if((h>0)!==(d>0)){
          const t=d/(d-h);
          profile[i]=Math.max(profile[i],(u+t*(p-u))*x+(v+t*(q-v))*y);
        }
        u=p;v=q;d=h;
      }
      mean+=profile[i]/512;
    }
    function deviation(i,n){
      let r=0;
      for(let j=1-n;j<n;j++)r+=profile[(i+j)&511]*(n-Math.abs(j));
      return r/(mean*n*n)-1;
    }
    for(let i=0;i<512;i++){
      const a=i*Math.PI/256;
      const inner=1+.39*deviation(i,18)+.017*Math.cos(2*a+.51)+.009*Math.sin(3*a-.7);
      const outer=1+.94*deviation(i,6);
      centralRims[2*i]=Math.round(65536*first*inner)/65536;
      centralRims[2*i+1]=Math.round(65536*second*outer)/65536;
    }
  }
  function ringIndex(u,v){return Math.atan2(v,u)*(256/Math.PI)}
  function ringRadius(t,channel){
    const i=Math.floor(t),k=t-i;
    const a=centralRims[2*(i&511)+channel];
    return a+k*(centralRims[2*((i+1)&511)+channel]-a);
  }
  function firstRadius(u,v){return ringRadius(ringIndex(u,v),0)}
  function secondRadius(u,v){return ringRadius(ringIndex(u,v),1)}
  // Spread the named archipelagos into the open sea beyond the second
  // shelf. Leave the cyclone strait, the shelf and the wall untouched.
  function coastReach(u,v,b){
    const r=Math.hypot(u,v),x=u/r,y=v/r;
    const open=Math.min(1,Math.max(0,(.948-.646*x-.763*y)*11));
    const reach=.056+.55*(b-second)+.027*x*(1-4*y*y)+.058*x*y*(x*x-y*y);
    return .745+open*open*(3-2*open)*Math.max(.003,Math.min(.11,reach));
  }
  // Forward for markers and input, inverse for imagery and heights.
  function chartRadius(u,v,r,inverse=false){
    const start=.835*first;
    if(r<=start||r>=1)return r;
    const t=ringIndex(u,v),a=ringRadius(t,0),b=ringRadius(t,1);
    const f=inverse?a:first,s=inverse?b:second;
    const F=inverse?first:a,S=inverse?second:b;
    if(r<f)return start+(r-start)*(F-start)/(f-start);
    if(r<s)return F+(r-f)*(S-F)/(s-f);
    const shelf=b+(.57-second)*(.745-b)/(.745-second);
    const c=inverse?shelf:.57,C=inverse?.57:shelf;
    if(r<c)return S+(r-s)*(C-S)/(c-s);
    const reach=coastReach(u,v,b),d=inverse?reach:.745,D=inverse?.745:reach;
    if(r<d)return C+(r-c)*(D-C)/(d-c);
    return D+(r-d)*(1-D)/(1-d);
  }
  function unbend(x,y,v){
    // Trace back from the hit on z=0 towards the camera, in cell units.
    const f=v.flight,z=f&&(f.z+f.D*v.s)*f.ratio;
    const m=z?(f.ex*f.ratio-x)/z:Math.sin(v.a)*v.c/v.s;
    const n=z?(f.ey*f.ratio-y)/z:Math.cos(v.a)*v.c/v.s;
    const b=1-2*slope*(x*m+y*n),d=slope*Math.max(0,x*x+y*y-2);
    const h=Math.min(80*slope,2*d/Math.max(.001,b+Math.sqrt(Math.max(0,b*b-4*slope*d*(m*m+n*n)))));
    return [x+m*h,y+n*h];
  }
  // Use the farthest outward intersection so an inlet never cuts a cell.
  // Smooth the swept contour over a narrow angular arc to form buttresses.
  const perimeter=new Float32Array(448);
  const outline=cells.filter(b=>b.ring===3);
  for(let i=0;i<perimeter.length;i++){
    const a=i*2*Math.PI/perimeter.length,x=Math.cos(a),y=Math.sin(a);
    let limit=0;
    for(const {edge} of outline){
      let [u,v]=edge.at(-1),e=u*y-v*x;
      for(const [p,q] of edge){
        const d=p*y-q*x;
        if((e>0)!==(d>0)){
          const t=e/(e-d);
          limit=Math.max(limit,(u+t*(p-u))*x+(v+t*(q-v))*y);
        }
        u=p;v=q;e=d;
      }
    }
    perimeter[i]=limit;
  }
  function wall(i,spread=3){
    let r=0,n=perimeter.length;
    for(let k=-spread;k<=spread;k++)r+=perimeter[(i+k+n)%n]*(spread+1-Math.abs(k));
    return Math.max(perimeter[i]-.055,r/(spread+1)**2);
  }
  // Follow the measured bays between the outermost ice cells. Widen
  // their shoulders towards the top, always leaving room for the foot.
  function cliff(i,lip){
    const foot=Math.min(wall(i,2),perimeter[i]+.024)-.075;
    const recess=Math.min(1.7,Math.max(0,8.65-wall(i,5)));
    return [foot,Math.max(foot+.29,lip-.74*recess)];
  }
  // The cut in the rock, its floor and the glass above it use one transform.
  // Keep the sparse row addresses used by the shelf builder.
  const lakes=[],spacing=23*Math.sqrt(.75);
  for(let j=-5;j<=5;j++)for(let i=-6;i<=6;i++){
    const x=23*(i+.5*j),y=spacing*j;
    if((!i&&!j)||Math.hypot(x,y)>101)continue;
    const a=2*i+j,b=j;
    const u=a*.19151+b*.83453,w=b*.51759+a*.73152;
    const f=u-Math.floor(u),g=w-Math.floor(w);
    lakes[13*(j+5)+i+6]={x,y,level:0,angle:Math.PI/3*(Math.floor(6*f)+.5)+.16*(g-.5),
      mirror:g>.5?-1:1,scale:1.07+.045*f,shoulder:.8*(g-.5)};
  }
  const lakeGLSL=`
    const vec2 spacing=vec2(23.,39.8371686);
    float shelfHorizon(float r){return smoothstep(41.,93.,r);}
    vec2 lakeOffset(vec2 p){
      vec2 a=mod(p+.5*spacing,spacing)-.5*spacing;
      vec2 b=mod(p,spacing)-.5*spacing;
      return dot(a,a)<dot(b,b)?a:b;
    }`;
  // Shared pinhole camera. R is the screen radius of the central map, r
  // the radius of a whole cell. The render buffer can change resolution
  // while CSS coordinates, focal length and the world target stay fixed.
  function lens(v){
    const f=v.flight,ratio=f.ratio,d=v.r*ratio/f.R;
    return [f.x0*d,f.y0*d,1/(v.r*ratio*f.D),
      ratio*((Math.sin(v.a)*f.tx+Math.cos(v.a)*f.ty)*v.c+f.z*v.s)];
  }
  // Test in homogeneous coordinates. Bounding boxes crossing the eye
  // plane must be clipped, not projected by a negative scale.
  function frustum(v,w,h,L){
    const [ox,oy,k,target]=L,r=v.r;
    return (x,y,dx,dy,low,high)=>{
      const maxW=1-(v.c*(y-dy)+v.s*low-target)*r*k;
      if(maxW<=.04)return false;
      const minW=Math.max(.04,1-(v.c*(y+dy)+v.s*high-target)*r*k);
      const X=v.x-ox+x*r,Y=v.y-oy+y*v.s*r;
      return X+dx*r>=-(ox+2)*maxW&&X-dx*r<=(w+2-ox)*maxW&&
        Y+(dy*v.s-low*v.c)*r>=-(oy+2)*(oy>=-2?maxW:minW)&&
        Y-(dy*v.s+high*v.c)*r<=(h+2-oy)*(oy<=h+2?maxW:minW);
    };
  }
  const lensGLSL=`
    uniform vec4 lens;
    vec4 hiveClip(vec2 px,float axial,vec2 size,float radius){
      float w=1.-(axial-lens.w)*radius*lens.z;
      vec2 xy=2.*(px-lens.xy+lens.xy*w)/size-w;
      return vec4(xy*vec2(1.,-1.),w-.08,w);
    }
    // Ray/plane intersection in rotated world units, screen Y downward.
    vec2 hivePlane(vec2 screenPx,float z,vec3 origin,vec2 sc){
      vec2 pixel=(screenPx-lens.xy)*lens.z;
      vec2 base=(screenPx-origin.xy)/origin.z;
      float y=(base.y+sc.y*z-pixel.y*(sc.x*z-lens.w))/max(.0001,sc.x+sc.y*pixel.y);
      return vec2(base.x-pixel.x*(y*sc.y+z*sc.x-lens.w),y);
    }
    vec3 hiveHit(vec2 screenPx,float depth,vec3 origin,vec2 sc){
      float w=.04/max(1e-6,1.-depth);
      float axial=(1.-w)/(origin.z*lens.z)+lens.w;
      vec2 q=(lens.xy-origin.xy+(screenPx-lens.xy)*w)/origin.z;
      return vec3(q.x,q.y*sc.x+axial*sc.y,axial*sc.x-q.y*sc.y);
    }`;
  // The chart overlay only covers the inner basin.
  const passage={clear:4.7,overlay:.34};
  // Crossfade in source coordinates, before either renderer bends the rings.
  const ringBlend=Object.freeze({start:.745,end:.812});
  // The entire spiral, including its cirrus, fits the strait in bays.webp.
  // Clockwise turns per cloud drift cycle in the map's Y-down coordinates.
  const storm={x:.625,y:.705,radius:.155,turns:13};
  return {cells,span,sites,nearest,offset,slope,lift,crest,firstRadius,secondRadius,centralRims,chartRadius,
    unbend,perimeter,wall,cliff,passage,storm,ringBlend,
    lakes,lakeGLSL,lens,lensGLSL,frustum};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Hive;
