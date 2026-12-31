'use strict';
// Radii in the guide image, centred at (444, 447).
const OUTER_RATIO=123/448;
// Polar, continuous atlas. Normalise physical area on land by balancing
// angular scale along a parallel with its radial spacing. Longitude surplus
// is carried in open water, not along the main continental margins.
function createProjection(OUTER_RATIO){
  const D=Math.PI/180,W=2049,H=1025, steps=18000;
  const e=Math.sqrt(.0066943799901413165),K=.330;
  function q(deg){
    const t=Math.sin(deg*D);
    return (1-e*e)*(t/(1-e*e*t*t)+Math.atanh(e*t)/e);
  }
  const qp=q(90);
  function ease(t){return Math.max(0,Math.min(1,t))}
  function gap(l,a,b){const u=ease((l-a)/(b-a));return u*u*(3-2*u)}
  // Accumulated angular redistribution. Constant within continental sectors.
  const gaps=[[8,-167.9,-166.1],[12,-165.55,-162.65],[10,-153.7,-152.5],[12,-138.2,-137.3],
    [24,-134.7,-131],[10,-129.85,-128.6],[13,-128,-125.05],[26,-124.5,-119.3],
    [22,-34.55,-32.7],[28,-32.15,-29.7],[36,-22.43,-18.3],[48,60.15,63.05],
    [47,63.75,66.1],[64,163.17,163.5]];
  function center(x){
    let c=-180;
    for(const [w,start,end] of gaps){
      if(x<=start)break;
      if(x<end)return c+w*gap(x,start,end);
      c+=w;
    }
    return c;
  }
  const knots=[[90,1,0],[22,1,0],[0,.693,.009],[-28,.453,.0084],[-57,.222,.0076],[-83,.051,.003],[-90,.04,0]];
  function angular(lat){
    if(lat>=22)return 1;
    for(let i=2;i<knots.length;i++){
      const [x,a,da]=knots[i-1],[y,b,db]=knots[i];
      if(lat>=y){
        const h=y-x,t=(lat-x)/h;
        return a+(b-a)*t*t*(3-2*t)+h*t*(1-t)*((1-t)*da-t*db);
      }
    }
    return .04;
  }
  // Jacobian on the continents: r dr dTheta = K² d(sin(authalic latitude)) dLambda.
  const rings=new Float64Array(steps+1);
  let total=0;
  for(let i=1;i<=steps;i++){
    const lat=90-i/100;
    total+=2*K*K*(q(lat+.01)-q(lat))/qp/angular(lat+.005);
    rings[i]=Math.sqrt(total);
  }
  function radius(lat){
    const pos=ease((90-lat)/180)*steps,i=Math.min(steps-1,pos|0);
    return rings[i]+(rings[i+1]-rings[i])*(pos-i);
  }
  function latitude(r){
    let a=0,b=steps;
    if(r>=rings[b])return -90;
    while(b-a>1){let i=(a+b)>>1;if(rings[i]<r)a=i;else b=i}
    return 90-.01*(a+(r-rings[a])/(rings[b]-rings[a]));
  }
  function forward(lat,x){
    if(lat>=22)return x;
    return x+(center(x)-x)*(1-angular(lat));
  }
  function inverse(lat,x){
    if(lat>=22)return x;
    const k=angular(lat);
    let lo=-180,hi=180;
    for(let i=0;i<42;i++){
      const mid=(lo+hi)*.5;
      if(mid*k+center(mid)*(1-k)<x)lo=mid;else hi=mid;
    }
    return (lo+hi)*.5;
  }
  // The atlas and its lookup tables use circular parallels. World positions
  // follow the actual rim, including the last strip of measured elevation.
  // Offline cartography runs without Hive and stays in the source chart.
  function chartRadius(x,y,r,inverse=false){
    if(r<=.835||r*OUTER_RATIO>=1||typeof Hive==='undefined')return r;
    return Hive.chartRadius(x,y,r*OUTER_RATIO,inverse)/OUTER_RATIO;
  }
  function xy(lat,lon){
    const a=forward(lat,lon)*D,x=Math.sin(a),y=Math.cos(a);
    const r=chartRadius(x,y,radius(lat));
    return [r*x,r*y];
  }
  function grid(){
    const table=new Float32Array(W*H);
    // Sample the transitions densely, including the narrow Pacific passages.
    const xs=[-180],ys=[-180];
    for(const [,start,end] of gaps)for(let i=0;i<=512;i++){
      const x=start+(end-start)*i/512;
      xs.push(x);ys.push(center(x));
    }
    xs.push(180);ys.push(180);
    for(let j=0;j<H;j++){
      const k=angular(latitude(j/(H-1)));
      if(k===1)continue;
      let t=0,b=-180,a=b;
      for(let i=1;i<W-1;i++){
        const at=i*360/(W-1)-180;
        while(b<at){t++;a=b;b=xs[t]*k+ys[t]*(1-k)}
        table[j*W+i]=xs[t-1]+(at-a)*(xs[t]-xs[t-1])/(b-a)-at;
      }
    }
    return table;
  }
  // Keep identical quantized coordinates for both GPU paths. Latitude
  // only depends on the row, so one extra column fits both fields in R32F
  // at nearly the cost of the original pairs of packed RGBA8 channels.
  function textureFields(linear=false){
    const offsets=grid(),encoded=linear?new Float32Array((W+1)*H):new Uint8Array(offsets.length*4);
    for(let y=0;y<H;y++){
      const lat=Math.round((90-latitude(y/(H-1)))*65535/180);
      if(linear)encoded[(y+1)*(W+1)-1]=lat;
      for(let x=0;x<W;x++){
        const i=y*W+x,n=Math.round(32768+offsets[i]*360);
        if(linear){encoded[i+y]=n;continue}
        encoded[4*i]=n>>8;encoded[4*i+1]=n&255;
        encoded[4*i+2]=lat>>8;encoded[4*i+3]=lat&255;
      }
    }
    return {offsets,encoded};
  }
  // Central differences in two tangent directions on the reference ellipsoid.
  // Preserve the cross term: the map grid is generally not orthogonal.
  function localScale(lat,lon){
    const h=.005,phi=lat*D, d=1-e*e*Math.sin(phi)**2;
    const k=Math.sqrt(qp/2)/(2*h*D*K);
    function column(a,b,scale){
      const [x,y]=xy(lat+a,lon+b),[u,v]=xy(lat-a,lon-b);
      return [(x-u)*k/scale,(y-v)*k/scale];
    }
    const east=column(0,h,Math.cos(phi)/Math.sqrt(d));
    const north=column(h,0,(1-e*e)/Math.pow(d,1.5));
    return {east:Math.hypot(...east),north:Math.hypot(...north),area:Math.abs(east[0]*north[1]-east[1]*north[0])};
  }
  return {localScale,OUTER_RATIO,W,H,gaps,forward,inverse,grid,textureFields,xy,chartRadius,radius,latitude,q,qp,K,angular,km:6378.137*Math.sqrt(qp/2)/K};
}
const Carto=createProjection(OUTER_RATIO);
if(typeof module!=='undefined'&&module.exports)module.exports=Carto;
