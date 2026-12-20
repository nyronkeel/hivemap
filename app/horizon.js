'use strict';
// An azimuth panorama in three depth bands. Reuse it across pans, changes
// in the weather and time travel. No texture downloads or DEM tile requests.
const Horizon=(()=>{
  const PI=Math.PI, turn=PI*2, deg=PI/180, size=4096, mask=size-1;
  const unit=t=>Math.max(0,Math.min(1,t));
  const lerp=(a,b,u)=>a+(b-a)*u;
  const rgb=(a,b,u)=>a.map((x,i)=>lerp(x,b[i],unit(u)));
  const css=c=>'rgb('+c.map(Math.round)+')';
  let cache;
  function value(data,x){
    const j=Math.floor(x);
    return lerp(data[j&mask],data[(j+1)&mask],x-j);
  }
  // Fill the small angular gaps between the DEM rays with periodic noise.
  // These ridges add sub-grid detail to the skyline.
  function detail(seed){
    const out=new Float32Array(size);
    const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648)-1;
    for(let stride=256,amp=.53;stride;stride>>=1,amp*=.66){
      const start=rand();
      let a=start;
      for(let i=0;i<size;i+=stride){
        const b=i+stride===size?start:rand();
        for(let j=0;j<stride;j++)out[i+j]+=amp*lerp(a,b,j/stride);
        a=b;
      }
    }
    return out;
  }
  function panorama(lat,lon){
    const ground=(a,b)=>unit(heightAt(...Carto.xy(a,b),a,b));
    const base=ground(lat,lon);
    if(cache&&cache.lat===lat&&cache.lon===lon&&cache.base===base&&cache.source===heightAt)return cache;
    const bands=[[55,80,115],[17,28,40],[3,6,10]];
    const distances=bands.map(a=>a.map(k=>[k,Math.sin(k/6371),Math.cos(k/6371)]));
    const sin=Math.sin(lat*deg),cos=Math.cos(lat*deg);
    const coarse=bands.map(()=>new Float32Array(257));
    const sea=base<.0015,ice=base>.44||Math.abs(lat)>67;
    // Follow great circles using a local north/east basis, including at the
    // poles. Rotate the meridian to lon only after computing the bearing.
    for(let i=0;i<256;i++){
      const n=Math.cos(i*turn/256),e=Math.sin(i*turn/256);
      distances.forEach((range,b)=>{
        let slope=0;
        for(const [km,s,c] of range){
          const x=cos*c-sin*s*n,y=e*s,z=sin*c+cos*n*s;
          const a=Math.atan2(z,Math.hypot(x,y))/deg,bearing=Math.atan2(y,x)/deg;
          const h=ground(a,(lon+bearing+540)%360-180);
          if(h<=.0015)continue;
          // Compress steep slopes and preserve the relief of low foothills.
          const relative=(h-base)*8/km;
          slope=Math.max(slope,.23*Math.tanh(relative*6)+.072*Math.sqrt(h)+.009);
        }
        coarse[b][i]=slope;
      });
    }
    let peak=0;
    const seed=Math.round((lat+90)*1e4+lon*1e6);
    const bandsHi=coarse.map((data,b)=>{
      data[256]=data[0];
      const noise=detail(seed+4717*b);
      for(let j=0;j<size;j++){
        const i=j>>4,v=lerp(data[i],data[i+1],(j%16)/16);
        const lift=sea?0:[.021,.001,-.034][b];
        const h=v*(1+.4*noise[j])+lift+(sea?0:.029*noise[j]);
        noise[j]=h;peak=Math.max(peak,h);
      }
      return noise;
    });
    return cache={lat,lon,base,source:heightAt,bandsHi,peak,sea,ice};
  }
  function gradient(ctx,y,depth,a,b,c){
    const g=ctx.createLinearGradient(0,y,0,y+Math.max(1,depth));
    g.addColorStop(0,css(a));g.addColorStop(.4,css(b));g.addColorStop(1,css(c));
    ctx.fillStyle=g;
  }
  let surface,frame,sea,spectrum;
  // Bilinear sampling of the same two periodic bands as the ground shader.
  // Accumulate the eye-facing slope and crest without allocating per pixel.
  let slope,fold;
  function sample(data,x,y,base,weight,sin,cos){
    const u=Math.floor(x),v=Math.floor(y),fx=x-u,fy=y-v;
    const a=base+(v&63)*256,b=base+((v+1)&63)*256;
    const l=4*(u&63),r=4*((u+1)&63);
    for(let i=1;i<=3;i++){
      const lo=lerp(data[a+l+i],data[a+r+i],fx);
      const hi=lerp(data[b+l+i],data[b+r+i],fx);
      const q=weight*(lerp(lo,hi,fy)-128);
      if(i===3)fold+=q/128;
      else slope+=q*(i===1?sin:cos)/320;
    }
  }
  function water(ctx,t){
    const {o,y,haze,cloud}=sea;
    const {width:w,height:h,sun,day,dusk,yaw,focal,cx,cy,pitch}=o;
    const bottom=rgb([3,8,17],[12,51,70],day),mid=rgb([6,14,25],[31,93,123],day);
    const edge=rgb(mid,haze,.63);
    gradient(ctx,y,focal*.4,edge,mid,bottom);
    ctx.fillRect(0,y,w,h-y);
    const delta=sun.az*deg-yaw;
    const co=Math.cos(pitch),si=Math.sin(pitch),sin=Math.sin(yaw),cos=Math.cos(yaw);
    const sx=cx+Math.tan(delta)*focal/co;
    const glint=Math.cos(delta)>0?unit((sun.alt+.7)/3)*o.glint*.01*(1-.88*cloud):0;
    const amp=o.waves*.01;
    if(!glint&&!amp)return;
    // Intersect view rays with a flat sea at eye height. Project only
    // visible rows, with a fixed memory ceiling even while tilting.
    const nx=Math.min(640,w),ny=Math.min(264,h);
    const data=amp?(spectrum??=seaSpectrum())(t):null;
    if(!surface||frame.width!==nx||frame.height!==ny){
      const sheet=document.createElement('canvas');
      sheet.width=nx;sheet.height=ny;
      surface=sheet.getContext('2d');
      frame=surface.createImageData(nx,ny);
    }
    const top=Math.max(0,y),rows=Math.ceil(ny*(h-top)/h),step=(h-top)/rows;
    const d=frame.data,light=.045+.83*day+.39*dusk;
    for(let j=0,k=0;j<rows;j++){
      const py=top+(j+.5)*step,down=(py-y)*co/focal,along=co+(py-cy)*si/focal;
      const depth=1.75/down,footprint=step*depth/(focal*down);
      const swell=amp*unit(1.22-footprint*.23);
      const chop=amp*unit(1.3-footprint*1.95),fine=amp*unit(1.32-footprint*7.);
      const incidence=unit(1.24-down*2.7);
      const distance=down-Math.sin(sun.alt*deg);
      const trace=glint/(1+distance*distance*13),width=focal*(.027+.15*down);
      for(let i=0;i<nx;i++,k+=4){
        const px=(i+.5)*w/nx,right=(px-cx)/focal;
        slope=fold=0;
        if(swell){
          const x=depth*(sin*along+cos*right),z=depth*(cos*along-sin*right);
          sample(data,.5*x,.5*z,0,swell,sin,cos);
          if(chop)sample(data,4*x,4*z,16384,chop,sin,cos);
          if(fine)sample(data,16*x+12*z-3*t,16*z-12*x-.83*t,16384,fine,.8*sin+.6*cos,.8*cos-.6*sin);
        }
        const foam=unit((fold-.54)*o.foam*.016);
        const sunPath=trace/(1+((px-sx)/width)**2);
        const specular=distance+2*slope;
        const bright=sunPath*(.12+1.76/(1+specular*specular*235));
        const crest=unit(slope*(1.9+incidence)+foam+.054*fold)*light;
        const shade=unit(-slope*2.46);
        const alpha=bright+crest+shade;
        if(!alpha){d[k+3]=0;continue}
        d[k]=(255*bright+137*crest+2*shade)/alpha;
        d[k+1]=((237-46*dusk)*bright+225*crest+14*shade)/alpha;
        d[k+2]=((183-68*dusk)*bright+248*crest+31*shade)/alpha;
        d[k+3]=255*alpha;
      }
    }
    surface.putImageData(frame,0,0,0,0,nx,rows);
    ctx.drawImage(surface.canvas,0,0,nx,rows,0,top,w,h-top);
  }
  // Broken sun-facing ribs. The texture follows the same bearings as the
  // silhouette; its screen length changes with focal distance.
  function facets(ctx,profile,bearing,scale,line,stride,f,light,alpha){
    if(alpha<.012)return;
    ctx.save();ctx.clip();ctx.beginPath();
    const dir=light<0?-1:1;
    for(let i=0;i<bearing.length;i+=2){
      const a=bearing[i],h=value(profile,a);
      const slope=h-value(profile,a+dir*6);
      if(slope<.0019)continue;
      const x=i*stride,y=line-h*scale[i];
      const len=f*Math.min(.086,slope*3.1),dx=dir*len*.46;
      ctx.moveTo(x,y);ctx.lineTo(x+dir*stride*2.7,y);
      ctx.lineTo(x+dx,y+len*.6);ctx.lineTo(x+dx*.84,y+len);
      ctx.lineTo(x+dx*.49,y+len*.57);ctx.closePath();
    }
    ctx.fillStyle='#ffedcd';ctx.globalAlpha=alpha;ctx.fill();ctx.restore();
  }
  function paint(ctx,o){
    const {width:w,height:h,cx,cy,focal:f,yaw,pitch,day,dusk,lat,lon,sun,wx}=o;
    const c=Math.cos(pitch),line=cy+f*Math.tan(pitch);
    sea=null;
    if(!(f>0)||pitch>=PI/2||line>=h)return;
    const p=panorama(lat,lon);
    const stretch=f/Math.max(.15,c*c);
    if(line-p.peak*stretch*Math.hypot(1,w*c/f)>h)return;
    const cloud=unit(Number(wx?.cover??wx?.cloud??wx?.low)||0);
    const sunward=Math.pow(Math.max(0,Math.cos(sun.az*deg-yaw)),4);
    const haze=rgb(rgb([18,30,51],[161,192,211],day),[242,151,108],dusk*(.35+.65*sunward));
    const stone=p.ice?[146,167,182]:[38,66,64];
    const ground=rgb(rgb([4,8,16],stone,day),[78,58,66],dusk*.56);
    const light=Math.sin(sun.az*deg-yaw);
    const contrast=(day+.57*dusk)*(1-.84*cloud)*(.3+.7*Math.abs(light));
    const stride=Math.max(1.25,w/950);
    const n=Math.ceil(w/stride),bearing=new Float32Array(n+1),scale=new Float32Array(n+1);
    for(let i=0;i<=n;i++){
      const right=(i*stride-cx)*c/f;
      bearing[i]=(yaw+Math.atan(right))*size/turn;
      scale[i]=stretch*Math.sqrt(1+right*right);
    }
    ctx.save();
    for(let b=0;b<3;b++){
      const profile=p.bandsHi[b],fog=[.66,.35,.035][b]+cloud*.13;
      const top=rgb(ground,haze,fog);
      const floor=rgb(ground,[2,6,14],.55);
      let high=h;
      ctx.beginPath();ctx.moveTo(0,h+1);
      for(let i=0;i<=n;i++){
        const y=line-scale[i]*value(profile,bearing[i]);
        high=Math.min(high,y);
        ctx.lineTo(i*stride,y);
      }
      ctx.lineTo(w+1,h+1);ctx.closePath();
      if(high>=h)continue;
      gradient(ctx,high,Math.max(f*.25,line-high+f*.08),top,rgb(top,haze,.14),b===2?floor:rgb(top,haze,.4));
      ctx.fill();
      if(high<line)facets(ctx,profile,bearing,scale,line,stride,f,light,contrast*(p.ice?.29:.12)*(1-.7*fog));
    }
    if(p.sea){
      sea={o,y:line,haze,cloud};
      water(ctx,o.waveTime);
    }
    ctx.restore();
  }
  function release(){surface=frame=sea=spectrum=null}
  return {paint,water,release,seaVisible:()=>!!sea};
})();
