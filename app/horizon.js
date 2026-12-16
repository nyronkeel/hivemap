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
  // These fine ridges are illustrative, not a local survey of the skyline.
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
  function water(ctx,o,y,haze){
    const {width:w,height:h,sun,day,dusk,time,yaw,focal,cx}=o;
    const bottom=rgb([3,8,17],[12,51,70],day),mid=rgb([6,14,25],[31,93,123],day);
    const edge=rgb(mid,haze,.63);
    gradient(ctx,y,focal*.4,edge,mid,bottom);
    ctx.fillRect(0,y,w,h-y);
    const delta=sun.az*deg-yaw;
    const sx=cx+Math.tan(delta)*focal/Math.cos(o.pitch);
    const light=sun.alt>=-.7&&Math.cos(delta)>0&&sx>-.24*w&&sx<1.24*w;
    const clock=time/1000%6283;
    if(light){
      const r=focal*.38;
      const g=ctx.createRadialGradient(sx,y,0,sx,y,r);
      g.addColorStop(0,'rgba(255,221,157,.49)');g.addColorStop(1,'rgba(255,192,109,0)');
      ctx.fillStyle=g;ctx.fillRect(sx-r,y,2*r,r);
    }
    // Short foreshortened wavelets. The distribution is stationary in
    // azimuth, the individual crests oscillate in time.
    const span=w+focal*.1,angle=yaw/turn*Math.max(1,Math.round(turn*focal/span))*span;
    for(let pass=0;pass<(light?3:2);pass++){
      ctx.beginPath();
      const glint=pass===2,count=glint?180:450;
      for(let j=0;j<count;j++){
        const i=j*3+pass;
        const u=(i*.61803398875)%1,d=u*u;
        const offset=(i*.326781)%1-.5,shift=Math.sin(i*47+clock*(1.3+u));
        const py=y+d*focal*.53+(1+shift)*focal*.002*u;
        if(py>=h||py<0)continue;
        const px=glint?sx+(offset+.07*shift)*focal*(.04+d*.24):
          ((offset*span-angle)%span+span)%span-focal*.05;
        ctx.moveTo(px,py);
        ctx.lineTo(px+focal*(.002+.021*u)*(.75+.47*shift),py);
      }
      ctx.lineWidth=glint?1.32:1;
      ctx.strokeStyle=glint?'#ffeac9':pass?'#d8f6ff':'#061632';
      ctx.globalAlpha=glint?.24+.34*dusk:.055+.17*day;
      ctx.stroke();
    }
    ctx.globalAlpha=1;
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
    if(p.sea&&line<h)water(ctx,o,line,haze);
    ctx.restore();
  }
  return {paint};
})();
