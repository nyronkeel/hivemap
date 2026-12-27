// Shared by the temporary silhouette and the permanent 2D cliff.
function hiveContours(){
  return hiveContours.rows??=cavernMesh(true);
}

// Project a horizontal patch through the eye onto the plane that will
// receive the final camera warp. The shore can clip it in that plane.
function rockPlane(v,z,plane=0){
  const f=v.flight,height=(f.z+f.D*v.s)*f.ratio;
  if(height<=z)return null;
  const scale=(height-plane)/(height-z);
  return {x:(1-scale)*f.ex*f.ratio,y:(1-scale)*f.ey*f.ratio,scale};
}

// Invert the smoothstep used to raise the shelf, then follow each
// buttress separately. A uniform zoom floods the narrower rock spurs.
function lakeContour(bank,height){
  const t=.5+Math.sin(Math.asin(2*height-1)/3);
  const path=new Path2D();
  for(let k=0;k<bank.length;k+=4)
    path.lineTo(bank[k]+t*bank[k+2],bank[k+1]+t*bank[k+3]);
  path.closePath();
  return path;
}

// Coordinates are in tile units relative to the projected centre. Allow
// three tile texels for antialiasing and filtering, plus two screen pixels.
function rockProjector(v,canvas,size,dx,dy,scale,target){
  const {a,r,s,c,x,y}=v,ca=Math.cos(a),sa=Math.sin(a);
  const pad=3*72/size+2/r;
  const left=-x/r-pad,right=(canvas.width-x)/r+pad;
  const top=-y/r-pad,bottom=(canvas.height-y)/r+pad;
  return (row,out)=>{
    for(let i=0,j=0;i<row.length;i+=3,j+=4){
      const u=ca*row[i]-sa*row[i+1],w=sa*row[i]+ca*row[i+1],z=row[i+2];
      const axial=(w*c+z*s-target)*scale;
      const X=u+dx*axial,Y=w*s-z*c+dy*axial,W=1-axial;
      out[j]=X;out[j+1]=Y;out[j+2]=W;
      out[j+3]=(W<.04)|((X<left*W)<<1)|((X>right*W)<<2)|
        ((Y<top*W)<<3)|((Y>bottom*W)<<4);
    }
  };
}

// Project a closed strip of cliff faces with the same homogeneous near
// plane as hiveClip. A contour can cross the eye plane during entry, so
// clip each face before division and give all visible faces one winding.
function rockStrip(path,lower,upper){
  const n=lower.length,xy=new Float64Array(12),edges=[lower,upper,upper,lower];
  let count=0;
  for(let i=0,j=n-4;i<n;j=i,i+=4){
    // A face can span the whole screen with every vertex offscreen.
    // Reject only if all four lie outside the same homogeneous plane.
    if(lower[i+3]&lower[j+3]&upper[i+3]&upper[j+3])continue;
    let m=0,area=0,x=lower[i],y=lower[i+1],w=lower[i+2];
    for(let k=0;k<4;k++){
      const row=edges[k],p=k<2?j:i,u=row[p],v=row[p+1],q=row[p+2];
      if((w<.04)!==(q<.04)){
        const t=(.04-w)/(q-w);
        xy[m++]=(x+t*(u-x))/.04;xy[m++]=(y+t*(v-y))/.04;
      }
      if(q>=.04){xy[m++]=u/q;xy[m++]=v/q}
      x=u;y=v;w=q;
    }
    if(m<6)continue;
    for(let a=m-2,b=0;b<m;a=b,b+=2)area+=xy[a]*xy[b+1]-xy[a+1]*xy[b];
    path.moveTo(xy[0],xy[1]);
    for(let a=2;a<m;a+=2){
      const b=area>0?a:m-a;
      path.lineTo(xy[b],xy[b+1]);
    }
    path.closePath();
    count++;
  }
  return count;
}

// CPU path for browsers with hardware acceleration disabled. Panning and
// orbiting reuse the polar maps. Waves use a bounded, lower-resolution layer.
// A CPU counterpart of waveField for the overview and the hive.
// The same three directions and phase velocities travel in world space.
// Suppress the shorter train when a sample spans too much of its period.
function cpuWave(x,y,t,detail){
  const bend=.66*Math.sin(.63*x+1.54*y-.14*t)+.47*Math.sin(1.22*x+.36*y-.07*t);
  const swell=Math.sin(5.33*x+1.93*y-1.62*t+bend);
  const cross=Math.sin(-5.66*x+7.54*y-2.09*t-bend+.74*swell);
  return .49*swell+.32*cross+.19*detail*Math.sin(6.42*x+17.1*y-2.91*t+swell+1.3*cross);
}

// The map and ground observer sample a 512² field in wind coordinates.
// Broad oblique fronts bend the finer banks. The lattice has a much
// longer period than the source and the streaks cross it at another angle.
function canvasCloudMass(field,x,y){
  const u=.0061*x+.0037*y,v=.0133*y-.0079*x;
  const i=Math.floor(u),j=Math.floor(v),a=ease01(u-i),b=ease01(v-j);
  const k=1523*i+29989*j;
  const top=(1-a)*field[k&262143]+a*field[(k+1523)&262143];
  const bottom=(1-a)*field[(k+29989)&262143]+a*field[(k+31512)&262143];
  const front=top+(bottom-top)*b-119;
  const body=(Math.floor(.79*x+.17*y+.28*front)&511)+
    512*(Math.floor(.81*y-.21*x-.15*front)&511);
  const wisp=(Math.floor(.38*x+.29*y-.17*front)&511)+
    512*(Math.floor(1.37*y-.86*x+.39*front)&511);
  return Math.max(0,Math.min(255,.68*field[body]+.32*field[wisp]+.46*front));
}

function createFallback(canvas, images) {
  'use strict';
  // Both perspective steps read back the completed map. Keep both sides
  // CPU-backed so an accelerated canvas cannot stall on each strip copy.
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  const skies=makeCellSkies();
  const tau = 2 * Math.PI;
  const N = Math.min(screen.width, screen.height) < 650 || navigator.deviceMemory <= 2 ? 1024 : 1536;
  const clamp = t => Math.max(0, Math.min(1, t));
  function smooth(t) {
    const x = clamp(t);
    return x * x * (3 - 2 * x);
  }
  function layer(width, height = width, read = false) {
    const tile = document.createElement('canvas');
    tile.width = width;
    tile.height = height;
    return tile.getContext('2d', {willReadFrequently: read});
  }

  // The atlas comes from the same resident chart as its outer lands.
  // The shared chart supplies the complete day layer in every view.
  const W=2*N,lookup=new Uint32Array(N*N),fade=new Uint8Array(N*N);
  const clouds=layer(N),lights=layer(N);
  const source={};
  for(const key of ['day','elevation']){images[key]?.close?.();delete images[key]}
  for(const key of ['land','lights','pack']){
    source[key]=images[key];
    delete images[key]; // ownership passes to this renderer
  }
  function sample(key){
    const src=layer(W,N,true);
    src.imageSmoothingQuality='high';
    src.drawImage(source[key],0,0,W,N);
    const pixels=src.getImageData(0,0,W,N).data;
    src.canvas.width=1;
    const channel=new Uint8Array(N*N);
    for(let i=0;i<channel.length;i++)channel[i]=pixels[4*lookup[i]];
    return channel;
  }
  let adjusted,land,weather;
  function project(atlas){
    if(adjusted===atlas)return;
    adjusted=atlas;
    const delta=atlas&&Carto.grid();
    for(let y=0,i=0;y<N;y++){
      const v=(y+.5)*2/N-1;
      for(let x=0;x<N;x++,i++){
        const u=(x+.5)*2/N-1,r=Math.sqrt(u*u+v*v);
        const f=Hive.chartRadius(u,v,r*OUTER_RATIO,true)/OUTER_RATIO;
        fade[i]=255*(1-smooth((f-.91)/.086));
        if(!fade[i])continue;
        const angle=Math.atan2(u,v)/tau+.5;
        const lon=atlas?angle+delta[Math.round(f*1024)*2049+Math.round(angle*2048)]/360:angle;
        const row=atlas?(90-Carto.latitude(f))/180:f;
        lookup[i]=Math.min(N-1,Math.floor(row*N))*W+Math.floor(W*((lon+1)%1));
      }
    }
    land=sample('land');
    const tmp=lights.createImageData(N,N),d=tmp.data,value=sample('lights');
    for(let i=0,p=0;i<value.length;i++,p+=4){
      const v=value[i];
      d[p]=255;d[p+1]=142+v*.32;d[p+2]=44+v*.42;d[p+3]=Math.max(0,v-3)*2.65*fade[i]/255;
    }
    lights.putImageData(tmp,0,0);
    // Both lights use the disk bearing, independent of the longitude
    // correction on the satellite layer. Cache one normal per sample.
    for(let i=0;i<nz.length;i++){
      const x=((i%M+.5)*2/M-1)*shelfHalf,y=((Math.floor(i/M)+.5)*2/M-1)*shelfHalf;
      const distance=Math.hypot(x,y);
      const r=Hive.chartRadius(x,y,distance*OUTER_RATIO,true)/OUTER_RATIO;
      nightFade[i]=1-shelfLightBlend(r*OUTER_RATIO);
      if(!nightFade[i])continue;
      const lat=(atlas?Carto.latitude(r):90-180*Math.min(1,r))*tau/360;
      const radial=Math.cos(lat)/distance;
      nx[i]=x*radial;ny[i]=y*radial;nz[i]=Math.sin(lat);
      // Reuse the terrain's inverse projection grid. Never run a
      // longitude search per pixel when preparing the twilight mask.
      const bearing=Math.atan2(x,y)/tau+.5;
      const turn=atlas?delta[Math.min(1024,Math.round(r*1024))*2049+Math.round(bearing*2048)]*RAD:0;
      dx[i]=nx[i]*(Math.cos(turn)-1)+ny[i]*Math.sin(turn);
      dy[i]=ny[i]*(Math.cos(turn)-1)-nx[i]*Math.sin(turn);
    }
    lastLight=null;
    if(weather){run='';draw.setWeather(weather)}
  }
  const M=256,shelfHalf=1.18;
  const shade = layer(M);
  const mask = shade.createImageData(M, M);
  const nx=new Float32Array(M*M),ny=new Float32Array(M*M),nz=new Float32Array(M*M);
  const dx=new Float32Array(M*M),dy=new Float32Array(M*M);
  const nightFade = new Float32Array(M*M);
  const night = layer(Math.min(1024, N));
  let lastLight;
  function twilight(sky,o,weight){
    const {sun,moon}=sky,flux=moonFlux(sky,o);
    const prev=lastLight;
    if(prev&&prev.lights===o.lights&&prev.brightness===o.brightness&&Math.abs(prev.weight-weight)<.001&&
       Math.abs(prev.sunLon-sun.lon)<.07&&Math.abs(prev.sunLat-sun.lat)<.04&&
       Math.abs(prev.flux-flux)<.0001&&(!flux||
       Math.abs(prev.moonLon-moon.lon)<.07&&Math.abs(prev.moonLat-moon.lat)<.04))return;
    lastLight={sunLon:sun.lon,sunLat:sun.lat,moonLon:moon.lon,moonLat:moon.lat,
               flux,weight,lights:o.lights,brightness:o.brightness};
    const [sx,sy,sz]=skyDirection(sun),[mx,my,mz]=skyDirection(moon),gain=o.brightness/100;
    const d = mask.data;
    for(let i=0,p=0;i<nz.length;i++,p+=4){
      if(!nightFade[i]){d[p+3]=0;continue}
      let x=nx[i]+weight*dx[i],y=ny[i]+weight*dy[i];
      if(weight>0&&weight<1&&(dx[i]||dy[i])){
        const k=Math.sqrt((nx[i]*nx[i]+ny[i]*ny[i])/Math.max(1e-16,x*x+y*y));
        x*=k;y*=k;
      }
      const alt=x*sx+y*sy+nz[i]*sz;
      if(alt>=twilightWidth){d[p+3]=0;continue}
      const darkness=1-smooth(.5+.5*alt/twilightWidth),dusk=Math.exp(-Math.abs(alt)*21);
      const lunar=x*mx+y*my+nz[i]*mz;
      const fill=flux&&lunar>0?flux*Math.sqrt(lunar)*smooth(.5+.5*lunar/twilightWidth):0;
      d[p]=(6+70*dusk+7*fill)*gain;
      d[p+1]=(11+25*dusk+12*fill)*gain;
      d[p+2]=(23+19*fill)*gain;
      d[p+3]=(196-32*fill)*darkness*nightFade[i];
    }
    shade.putImageData(mask, 0, 0);
    const w = night.canvas.width;
    night.clearRect(0, 0, w, w);
    night.save();
    night.drawImage(shade.canvas,0,0,w,w);
    night.translate(w/2,w/2);
    night.scale(1/shelfHalf,1/shelfHalf);
    night.globalCompositeOperation = 'source-atop';
    const strength = o.lights*o.brightness/12000;
    for (let k = strength; k > 0; k--) {
      night.globalAlpha = Math.min(1, k);
      night.drawImage(lights.canvas,-w/2,-w/2,w,w);
    }
    night.restore();
  }

  // Canvas has no fragment shader. Resample a completed chart once per
  // mosaic update. Only the annulus needs a readback. With large tiles,
  // interpolate the inverse radius on a fine grid in screen space.
  function shapeChart(context,x,y,rx,ry,a=0,sx=0,sy=0){
    const {width:w,height:h}=context.canvas,near=.835*OUTER_RATIO,far=1;
    if(Math.hypot(Math.max(x,w-x)/rx,Math.max(y,h-y)/ry)<=near||
       Math.hypot(Math.max(0,-x,x-w)/rx,Math.max(0,-y,y-h)/ry)>=far)return;
    const stride=Math.min(12,1+Math.floor(Math.min(rx,ry)/240));
    const pad=stride+1;
    const l=sx?0:Math.max(0,Math.floor(x-rx*far)-pad),t=sy?0:Math.max(0,Math.floor(y-ry*far)-pad);
    const width=(sx?w:Math.min(w,Math.ceil(x+rx*far)+pad))-l;
    const height=(sy?h:Math.min(h,Math.ceil(y+ry*far)+pad))-t;
    const image=context.getImageData(l,t,width,height),out=image.data,src=out.slice();
    const n=Math.ceil(width/stride)+1,c=Math.cos(a),s=Math.sin(a);
    let upper=new Float64Array(n),lower=new Float64Array(n);
    function row(line,j){
      const v=(j+t+.5-y)/ry;
      for(let i=0;i<n;i++){
        const u=(i*stride+l+.5-x)/rx,r=Math.sqrt(u*u+v*v);
        line[i]=r<=near||r>=far?1:Hive.chartRadius(c*u+s*v,c*v-s*u,r,true)/r;
      }
    }
    row(lower,0);
    for(let j=0,p=0;j<height;j++){
      if(!(j%stride)){[upper,lower]=[lower,upper];row(lower,j+stride)}
      const v=(j%stride)/stride;
      for(let i=0;i<width;i++,p+=4){
        const z=i/stride,m=z|0,f=z-m;
        const k=(upper[m]*(1-f)+upper[m+1]*f)*(1-v)+(lower[m]*(1-f)+lower[m+1]*f)*v;
        if(k===1&&!sx&&!sy)continue;
        const u=i+sx+(i+l+.5-x)*(k-1),b=j+sy+(j+t+.5-y)*(k-1);
        const edge=Math.min(u,b,width-1-u,height-1-b);
        if(edge<=0){out[p+3]=0;continue}
        const dx=u-(u|0),dy=b-(b|0),q=((u|0)+(b|0)*width)*4;
        for(let d=0;d<4;d++){
          const r=q+d,e=r+4*width;
          out[p+d]=(src[r]*(1-dx)+src[r+4]*dx)*(1-dy)+(src[e]*(1-dx)+src[e+4]*dx)*dy;
        }
        // Blend a cropped tile into the registered overview underneath.
        if(edge<pad)out[p+3]*=smooth(edge/pad);
      }
    }
    context.putImageData(image,l,t);
  }
  // Rasterise each deck once. Neighbouring basins share one field across
  // their divides instead of stamping a copy inside every dome.
  function cloudDeck(density,neighbours){
    const tile=layer(512),image=tile.createImageData(512,512),out=image.data;
    const span=neighbours?Hive.span:1,scale=neighbours?2.43:1;
    for(let y=0,k=0;y<512;y++)for(let x=0;x<512;x++,k+=4){
      const r=Math.hypot(x-256,y-256)*span/256;
      if(r>span)continue;
      const edge=neighbours?smooth((r-.85)/.15)*(1-smooth((r-8.6)/.55)):
        smooth((r-OUTER_RATIO)/.04)*(1-smooth((r-.85)/.15));
      if(!edge)continue;
      const n=canvasCloudMass(density,(x-256)*scale,(y-256)*scale);
      out[k]=203+.10*n;out[k+1]=222+.09*n;out[k+2]=248+.027*n;
      out[k+3]=n*edge;
    }
    tile.putImageData(image,0,0);
    return tile.canvas;
  }
  // Keep the fog tile seamless when the camera moves beyond the mapped area.
  function surroundings() {
    const tile = layer(512,512,true);
    const mist = tile.createImageData(512,512), t = mist.data;
    // A periodic, multi-scale density field is prelit once for Canvas 2D.
    // Unlike the projected satellite strip it has no mirrored polar rows.
    const fogTile=layer(512,512,true),volume=noiseVolume();
    function slice(u,v,z){
      return volume[4*((u&31)+32*(v&31)+1024*(z&31))+(z>>5)]/255;
    }
    function fogSample(x,y,n,z){
      const u=x*n/512,v=y*n/512,i=Math.floor(u),j=Math.floor(v);
      const a=smooth(u-i),b=smooth(v-j);
      return (1-b)*((1-a)*slice(i,j,z)+a*slice(i+1,j,z))+
        b*((1-a)*slice(i,j+1,z)+a*slice(i+1,j+1,z));
    }
    const hazeImage=tile.createImageData(512,512),density=new Uint8Array(512*512);
    for(let y=0;y<512;y++)for(let x=0;x<512;x++){
      const i=4*(x+y*512);
      const warp=fogSample(x,y,32,14)*32;
      const f=.37*fogSample(x+warp,y,64,5)+.31*fogSample(y,x-warp,96,10)+
        .19*fogSample(x+y,y-x,160,21)+.13*fogSample(y,x,512,30);
      t[i]=60+151*f;t[i+1]=85+136*f;t[i+2]=113+117*f;t[i+3]=255;
      const h=hazeImage.data;
      h[i]=7+6*f;h[i+1]=18+10*f;h[i+2]=33+17*f;h[i+3]=255;
      // Higher-frequency channels give the cloud edge detail without
      // changing the lower-frequency haze used for the ice and the sea.
      const fine=.4*fogSample(x+warp,y,64,37)+.33*fogSample(y,x-warp,96,74)+
        .18*fogSample(x-2*y,y+x,176,112)+.09*fogSample(y+warp,x,512,126);
      const n=smooth((.45*f+.55*fine-.405)/.26);
      density[i>>2]=255*n;
    }
    tile.putImageData(hazeImage,0,0);
    const haze=ctx.createPattern(tile.canvas,'repeat');
    fogTile.putImageData(mist,0,0);
    const fogBank=ctx.createPattern(fogTile.canvas,'repeat');
    const ice=layer(N,N,true);
    ice.drawImage(images.ice,0,0,N,N);
    const sheet=ice.getImageData(0,0,N,N), d=sheet.data;
    // Keep a single channel for the shared sheet and offshore bands.
    const iceData=new Uint8Array(N*N);
    for(let i=0;i<iceData.length;i++)iceData[i]=d[i*4];
    for (let y=0,i=0;y<N;y++) for (let x=0;x<N;x++,i++) {
      const u=(x+.5)*2/N-1, v=(y+.5)*2/N-1;
      const r=Math.sqrt(u*u+v*v);
      const p=i*4;
      const vapor=(hazeImage.data[4*((x&511)+(y&511)*512)+2]-33)/17;
      if(1.62*r>.92){
        if(1.62*r>1.45){d[p+3]=0;continue}
        const radius=Hive.chartRadius(u,v,1.62*r*OUTER_RATIO,true)/OUTER_RATIO;
        const a=u*radius/r,b=v*radius/r;
        const t=iceData[Math.floor((.5+a/3.24)*N)+N*Math.floor((.5+b/3.24)*N)]/255;
        const plate=smooth((t-.24)/.5),lit=.82+.17*a-.09*b;
        d[p]=(41+163*plate)*lit;
        d[p+1]=(99+133*plate)*lit;
        d[p+2]=(140+110*plate)*lit;
        d[p+3]=255*(1-smooth((radius-1.11+.035*(vapor-.5)+.055*(.5-t))/.075));
        continue;
      }
      // The stone cavern reuses the opaque core as a detail overlay.
      const detail=d[p]/255;
      const f=clamp(.65+1.72*(detail-.58)+.3*vapor);
      const lit=.8+.24*detail-.076*v;
      d[p]=(12+182*f)*lit;
      d[p+1]=(41+183*f)*lit;
      d[p+2]=(64+176*f)*lit;
      d[p+3]=255*(1-smooth((1.62*r-.91+.16*(vapor-.4)+.09*(detail-.5))/.55));
    }
    ice.putImageData(sheet,0,0);
    // Keep the entire cell, including the corners outside the ring tiles.
    const size=images.overview.width,guide=layer(size,size,true);
    guide.drawImage(images.overview,0,0);
    shapeChart(guide,size/2,size/2,size/4,size/4);
    // Sample the procedural deck, never the projected weather inside the dome.
    const storm=layer(384,384),swirl=storm.createImageData(384,384);
    const sample=(u,v)=>density[(u&511)+512*(v&511)]/255-.32;
    for(let j=0;j<384;j++)for(let i=0;i<384;i++){
      const x=(i-192)/145,y=(j-192)/145,r=Math.hypot(x,y);
      if(r>1.29)continue;
      const angle=Math.atan2(y,x)+3.2*Math.log(.22+r);
      const u=r*Math.cos(angle),v=r*Math.sin(angle);
      const curl=sample(111+120*u,111+120*v),cirrus=sample(110+428*u,110+428*v);
      const wisps=sample(i*2-j+81,j*2+i),grain=sample(890*u+21,890*v+30);
      const wave=Math.cos(4*angle+1.65*curl+.52*cirrus);
      const arms=smooth((wave+.68*curl+.65*cirrus+.29*grain+.21)/1.21);
      const eye=smooth((r+curl*.027-.024)/.076);
      const core=1-smooth((r-.18*curl-.13)/.65);
      const body=clamp(.83*core+.61*arms+.44*curl+.33*cirrus+.2*grain);
      const light=clamp(.80+.15*core+.11*cirrus+.12*wisps+.1*grain);
      const k=(j*384+i)*4;
      swirl.data[k]=234*light;swirl.data[k+1]=242*light;swirl.data[k+2]=255*light;
      swirl.data[k+3]=255*eye*body*(1-smooth(r-.28));
    }
    storm.putImageData(swirl,0,0);
    const world={ice:ice.canvas,haze,fogBank,density,clouds:cloudDeck(density,false),guide:guide.canvas,storm:storm.canvas};
    return {...world,sample};
  }
  function preview(image){
    const {sample}=world;
    const side=image.width,hive=layer(side,side,true);
    hive.drawImage(image,0,0);
    // The overview encodes positive relief above 128 in alpha. Bake the
    // snow only once, before converting the overview to an opaque map.
    const owner=basinLevels(Hive.cells,Hive.span,side,true);
    const basinWater=new Uint8Array(Math.ceil(side*side/8));
    for(let y=0;y<side;y+=32){
      const block=hive.getImageData(0,y,side,32);
      const pixels=block.data;
      for(let k=3,i=y*side;k<pixels.length;k+=4,i++){
        if(skies.homes[4*owner[i]+3]){
          const x=i%side,z=Math.floor(i/side);
          const pack=smooth((sample(x,z)+.38*sample(3*z,3*x)-.22)/.29);
          const land=smooth((pixels[k]-128)/6);
          const ice=Math.max(.56*pack,.88*land);
          pixels[k-3]+=(198-pixels[k-3])*ice;
          pixels[k-2]+=(224-pixels[k-2])*ice;
          pixels[k-1]+=(241-pixels[k-1])*ice;
        }
        // Keep one bit of the relief before discarding the alpha channel.
        if(owner[i]&&pixels[k]===128)basinWater[i>>3]|=1<<(i&7);
        pixels[k]=255;
      }
      hive.putImageData(block,0,y);
    }
    const rim=hive.createRadialGradient(side/2,side/2,side*.486,side/2,side/2,side*.5);
    rim.addColorStop(0,'black');rim.addColorStop(1,'transparent');
    hive.globalCompositeOperation='destination-in';hive.fillStyle=rim;hive.fillRect(0,0,side,side);
    Object.assign(world,{hive:hive.canvas,basinWater});
    sheet=null;
  }
  const world=surroundings();
  let sheet,wet,filmImage;
  // WebGL uploads just the red channel of ledge.jpg. Snapshot that same
  // relief before startup closes the bitmap. Overlay uses 128 as neutral.
  function rockPattern(photo){
    if(!photo)return null;
    const n=photo.width,src=layer(n,n,true);
    src.drawImage(photo,0,0);
    const pixels=src.getImageData(0,0,n,n),p=pixels.data;
    for(let i=0;i<p.length;i+=4){
      const mineral=128+2.1*(p[i]-110);
      p[i]=p[i+1]=p[i+2]=mineral;
    }
    src.putImageData(pixels,0,0);
    const pattern=ctx.createPattern(src.canvas,'repeat');
    src.canvas.width=1;
    if(!pattern?.setTransform)return null;
    // Invert the shader's scar * shelf XY projection. Both the nearby
    // lip and the distant plateau sample the same world-space coordinates.
    const a=.02609,b=-.0562,c=.04661,d=.05948,k=1/(n*(a*d-b*c));
    pattern.setTransform({a:d*k,b:-b*k,c:-c*k,d:a*k});
    return pattern;
  }
  let rock=null;
  // Only the dry plateau is shared. The lip and water below each opening
  // must project at their own elevations before the final pinhole warp.
  const horizon=90;
  let plateau,lakes,basinPreview,basinFilm;
  function distantCaverns(){
    const side=N===1024?768:1024;
    const sheet=layer(side);
    if(!lakes){
      lakes=cavernMesh('valleys');
      const preview=layer(256);
      preview.imageSmoothingQuality='high';
      preview.drawImage(world.hive,0,0,256,256);
      // Reinforce the same thin shelves that would disappear in the
      // reduction. Draw all contacts once, never per lake or per frame.
      preview.translate(128,128);preview.scale(128/Hive.span,128/Hive.span);
      function outline(points){
        preview.moveTo(...points[0]);
        for(const [x,y] of points)preview.lineTo(x,y);
        preview.closePath();
      }
      preview.beginPath();
      for(const cell of Hive.cells)outline(cell.edge);
      preview.lineWidth=.21;preview.strokeStyle='#b8e4f9cc';preview.stroke();
      preview.beginPath();
      for(const cell of Hive.cells)for(const {rim} of cell.bands)outline(rim);
      for(let j=0;j<2;j++){
        for(let i=0;i<512;i+=8){
          const a=i*tau/512,r=Hive.centralRims[i*2+j];
          if(!i)preview.moveTo(r,0);
          else preview.lineTo(r*Math.cos(a),r*Math.sin(a));
        }
        preview.closePath();
      }
      preview.lineWidth=.075;preview.strokeStyle='#ace6ffbb';preview.stroke();
      basinPreview=preview.canvas;
      basinFilm=ctx.createRadialGradient(-1,-1,0,0,0,8.9);
      basinFilm.addColorStop(0,'#83deef66');
      basinFilm.addColorStop(.56,'#14719875');
      basinFilm.addColorStop(.87,'#0c4967c9');
      basinFilm.addColorStop(1,'#87dbe2ed');
    }
    sheet.translate(side/2,side/2);sheet.scale(side/(2*horizon),side/(2*horizon));
    sheet.fillStyle='#434950';sheet.fillRect(-horizon,-horizon,2*horizon,2*horizon);
    sheet.globalCompositeOperation='overlay';
    if(rock){
      sheet.fillStyle=rock;
      sheet.fillRect(-horizon,-horizon,2*horizon,2*horizon);
    }
    sheet.globalAlpha=rock ? .42 : .72;
    // The source bitmap is released after boot. Reuse the opaque core
    // of the resident ice field, mirroring the seams of adjacent sheets.
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      sheet.save();sheet.translate(i*60,j*60);sheet.scale(i?-1:1,j?-1:1);
      sheet.drawImage(world.ice,N*.3,N*.3,N*.4,N*.4,-30,-30,60,60);
      sheet.restore();
    }
    sheet.globalAlpha=1;
    sheet.globalCompositeOperation='source-over';

    const mist=sheet.createRadialGradient(0,0,10,0,0,horizon);
    mist.addColorStop(0,'#52708a00');mist.addColorStop(.29,'#52708a38');
    mist.addColorStop(.7,'#52708aa1');mist.addColorStop(1,'#52708a');
    sheet.fillStyle=mist;sheet.fillRect(-horizon,-horizon,2*horizon,2*horizon);
    sheet.fillStyle='rgba(2,9,19,.29)';sheet.fillRect(-horizon,-horizon,2*horizon,2*horizon);
    sheet.globalCompositeOperation='destination-in';
    const fade=sheet.createRadialGradient(0,0,52,0,0,horizon);
    fade.addColorStop(0,'#fff');fade.addColorStop(.5,'#fffa');fade.addColorStop(1,'#fff0');
    sheet.fillStyle=fade;sheet.fillRect(-horizon,-horizon,2*horizon,2*horizon);
    return sheet.canvas;
  }
  function drawValleys(v,o){
    const {a,x,y,r,s}=v,top=4.24;
    const shelf=rockPlane(v,top);
    if(!shelf)return;
    const {x:cx,y:cy,scale:k}=shelf,ca=Math.cos(a),sa=Math.sin(a);
    const dx=x+(ca*cx-sa*cy)*r,dy=y+(sa*cx+ca*cy)*r*s;
    const radius=k*r;
    if(Math.hypot(Math.max(dx,canvas.width-dx),Math.max(dy,canvas.height-dy)/s)<10.3*radius)return;
    plateau??=distantCaverns();
    ctx.save();ctx.translate(dx,dy);ctx.scale(radius,radius*s);ctx.rotate(a);
    ctx.beginPath();ctx.rect(-horizon,-horizon,2*horizon,2*horizon);
    ctx.moveTo(10.3,0);ctx.arc(0,0,10.3,0,tau);ctx.clip('evenodd');
    ctx.globalAlpha=o.hiveFade??1;
    ctx.drawImage(plateau,-horizon,-horizon,2*horizon,2*horizon);
    const {volume,lakeDepth}=oceanState(v,o);
    for(const lake of lakes){
      const {x:u,y:w,level,angle,mirror,scale}=lake;
      const X=dx+radius*(ca*u-sa*w),Y=dy+radius*s*(sa*u+ca*w);
      if(X< -11.2*radius||X>canvas.width+11.2*radius||
         Y< -11.2*radius*s||Y>canvas.height+11.2*radius*s)continue;
      const strength=1-smooth((Math.hypot(u,w)-16)/70);
      if(!strength)continue;
      lake.lip??=lakeContour(lake.bank,1);
      lake.floor??=lakeContour(lake.bank,0);
      ctx.save();ctx.translate(u,w);ctx.clip(lake.lip);
      ctx.globalAlpha*=strength;
      ctx.fillStyle='#192330';ctx.fill(lake.lip);
      if(rock){
        ctx.save();ctx.translate(-u,-w);
        ctx.globalAlpha*=.24;ctx.fillStyle=rock;
        ctx.fillRect(u-11,w-11,22,22);ctx.restore();
      }
      // Intersect the ray from the eye through the floor with the upper
      // plane. Clipping there makes the near wall occlude the water.
      const {x:fx,y:fy,scale:ratio}=rockPlane(v,level,top);
      ctx.save();
      ctx.translate(fx-u*(1-ratio),fy-w*(1-ratio));
      ctx.scale(ratio,ratio);ctx.clip(lake.floor);
      ctx.fillStyle='#0f324b';ctx.fill(lake.floor);
      ctx.rotate(-angle);ctx.scale(mirror,1);
      const half=Hive.span/scale;
      ctx.globalAlpha*=.88;
      const texture=2*half*radius*ratio>256?world.hive:basinPreview;
      ctx.drawImage(texture,-half,-half,2*half,2*half);
      ctx.restore();
      if(lakeDepth>0){
        // Project the surface separately from the chart. The upper lip
        // still hides both at shallow angles. Cache the local waterline.
        if(lake.depth!==lakeDepth){
          lake.surface=lakeContour(lake.bank,clamp(lakeDepth/(top-level)));
          lake.depth=lakeDepth;
        }
        const water=rockPlane(v,level+lakeDepth,top);
        ctx.translate(water.x-u*(1-water.scale),water.y-w*(1-water.scale));
        ctx.scale(water.scale,water.scale);
        ctx.globalAlpha*=volume;
        ctx.fillStyle=basinFilm;ctx.fill(lake.surface);
      }
      ctx.restore();
    }
    ctx.restore();
  }
  // Draw the wall after the ground's raster warp. Its height and the
  // position of the eye both affect which ice cells it should hide.
  let cave,rows,lower,upper;
  function rockOpening(v,o){
    const {a,r,s,c,x,y}=v,[ox,oy,k,target]=Hive.lens(v);
    const dx=(x-ox)/r,dy=(y-oy)/r,scale=k*r;
    const size=o.moving?512:Math.min(1280,Math.max(640,Math.ceil(28*r/128)*128));
    const key=[size,a,s,c,dx,dy,scale,target,x,y,r,canvas.width,canvas.height].join('/');
    if(cave?.key!==key){
      if(!rows){
        rows=hiveContours();
        lower=new Float64Array(rows[0].length/3*4);
        upper=new Float64Array(lower.length);
      }
      const tile=cave?.tile.canvas.width===size?cave.tile:layer(size);
      cave={key,tile,visible:false};
      const project=rockProjector(v,canvas,size,dx,dy,scale,target);
      project(rows[0],lower);
      const face=new Path2D();
      let j=0;
      function stratum(dark,lit,opacity=1){
        const path=new Path2D();
        project(rows[++j],upper);
        const faces=rockStrip(path,lower,upper);
        const tmp=lower;lower=upper;upper=tmp;
        if(!faces)return;
        if(!cave.visible){
          cave.visible=true;
          tile.clearRect(0,0,size,size);
          tile.save();tile.scale(size/72,size/72);tile.translate(36,36);
        }
        const light=tile.createLinearGradient(-8,6,7,-8);
        light.addColorStop(0,dark);light.addColorStop(1,lit);
        tile.globalAlpha=opacity;tile.fillStyle=light;
        tile.fill(path);
        if(opacity===1)face.addPath(path);
      }
      // Glacial shelf at the foot, sedimentary rock, then the exposed scree.
      stratum('#4e8094','#aed6e0');
      stratum('#9fbfcc','#e7f5f6');
      stratum('#3e6275','#93b5c7');
      stratum('#182334','#354352');
      stratum('#1c2731','#435161');
      stratum('#141e28','#2e3b46');
      stratum('#25303a','#556675');
      stratum('#1c242c','#3e4955');
      stratum('#2c3640','#5b6b78');
      stratum('#202931','#404c56');
      stratum('#333f4c','#64798a');
      stratum('#627480','#a9bcc9');
      stratum('#4c5860','#7e8d98');
      stratum('#373f47','#606971');
      stratum('#32383e','#50565b');
      stratum('#32383e','#50565b',.72);
      if(!cave.visible)return;
      tile.globalAlpha=1;
      // Seal antialiased edges shared by adjacent bands.
      tile.globalCompositeOperation='destination-over';
      tile.fillStyle='#37404a';tile.fill(face);
      tile.clip(face);
      if(rock){
        tile.save();
        tile.beginPath();tile.rect(-36,-36,72,72);
        tile.translate(0,-4.24*c);tile.scale(1,s);tile.rotate(a);
        tile.globalCompositeOperation='overlay';tile.fillStyle=rock;
        tile.fill();
        tile.restore();
      }
      // Pockets of snow sit on the lip where the strata turn away from light.
      tile.globalCompositeOperation='source-atop';
      tile.globalAlpha=.47;
      for(const [t,length,depth] of [[.5,.34,.9],[2.04,.22,.54],[2.45,.7,.93],[4.94,.32,.72],[5.49,.15,.61]]){
        for(let j=0;j<28;j++){
          const alpha=j/28,phi=t+alpha*length;
          const width=(.048+.23*Math.sin(alpha*Math.PI))*(.8+.34*Math.cos(171*phi));
          const rad=Hive.wall(Math.round(phi*448/tau)%448)+.83+.14*Math.cos(12*phi)+width;
          const u=rad*Math.cos(phi+a),w=rad*Math.sin(phi+a);
          const axial=(w*c+4.24*s-target)*scale;
          if(1-axial<.04)continue;
          tile.fillStyle=j%4?'#ccdbe3':'#86aabc';
          tile.beginPath();
          tile.ellipse((u+dx*axial)/(1-axial),(w*s-4.24*c+dy*axial)/(1-axial),
            width*depth*1.6/(1-axial),width*.52*s/(1-axial),phi+a+.46,0,tau);
          tile.fill();
        }
      }
      tile.rotate(a);
      tile.globalCompositeOperation='overlay';
      tile.globalAlpha=rock ? .44 : .75;
      tile.drawImage(world.ice,-39,-39,78,78);
      tile.globalCompositeOperation='source-atop';
      tile.globalAlpha=rock ? .14 : .31;
      tile.drawImage(world.ice,-39,-39,78,78);
      tile.restore();
    }
    if(!cave.visible)return;
    ctx.save();
    ctx.globalAlpha=o.hiveFade??1;
    ctx.drawImage(cave.tile.canvas,x-36*r,y-36*r,72*r,72*r);
    ctx.restore();
  }
  function drawChart(image,half,brightness){
    ctx.save();
    if(brightness!==100)ctx.filter='brightness('+brightness+'%)';
    ctx.drawImage(image,-half,-half,2*half,2*half);
    ctx.restore();
  }
  function backdrop({x,y,r,s,a},o) {
    const w=canvas.width, h=canvas.height;
    const extent=2+Math.max(Math.abs(x),Math.abs(w-x))/r+
      Math.max(Math.abs(y),Math.abs(h-y))/(r*Math.max(.001,s));
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(r,r*Math.max(.001,s));
    ctx.rotate(a);
    ctx.save();
    ctx.scale(1/320,1/320);
    ctx.fillStyle=world.haze;
    ctx.fillRect(-320*extent,-320*extent,640*extent,640*extent);
    ctx.restore();
    if(o.outer&&o.hive&&world.hive){
      ctx.save();ctx.globalAlpha=(.04+.12*clamp(o.fog/105))*(o.hiveFade??1);ctx.fillStyle=world.fogBank;
      ctx.translate(o.fogTime*.063%(512/18),-o.fogTime*.02%(512/18));
      ctx.scale(1/18,1/18);ctx.fillRect(-18*extent-512,-18*extent-512,36*extent+1024,36*extent+1024);ctx.restore();
      drawChart(world.hive,Hive.span,o.brightness);
    }
    if(o.outer){
      drawChart(world.guide,2,o.brightness);
      ctx.restore();
      return;
    }
    ctx.drawImage(world.ice,-1.62,-1.62,3.24,3.24);
    const fog=ctx.createRadialGradient(0,0,1.12,0,0,1.65);
    fog.addColorStop(0,'rgba(49,92,139,0)');
    fog.addColorStop(.44,'rgba(47,86,123,.84)');
    fog.addColorStop(1,'rgba(16,39,69,.19)');
    ctx.fillStyle=fog;
    ctx.globalAlpha=clamp(o.fog/150);
    ctx.fillRect(-extent,-extent,2*extent,2*extent);
    ctx.restore();
  }
  // Keep the 2-D renderer useful when the browser has disabled WebGL.
  // Project the same weather data once per snapshot instead of per frame.

  let shelf,secondIce;
  draw.setAtlas=(canvas,v)=>{
    if(!canvas)return;
    const u=canvas.width/innerWidth,w=canvas.height/innerHeight;
    shapeChart(canvas.getContext('2d'),v.x*u,v.y*w,v.r*u/OUTER_RATIO,
      v.r*v.s*w/OUTER_RATIO,v.a,v.shiftX,v.shiftY);
  };
  let run='';
  draw.setWeather=feed=>{
    weather=feed;
    if(adjusted===undefined)return;
    const {forecast}=feed.state();
    const next=forecast?forecast.time+'/'+forecast.run:'simulation';
    if(run===next)return;
    run=next;
    const {bands}=feed.pack();
    const observed=(u,v)=>{
      const x0=u*720+360,y0=v*360,l=Math.floor(x0)%720,r=(l+1)%720;
      const t=720*Math.floor(y0),b1=Math.min(t+720,720*360);
      const fx=x0-Math.floor(x0),fy=y0-Math.floor(y0);
      const b=(1-fy)*((1-fx)*bands[4*(t+l)+3]+fx*bands[4*(t+r)+3])+
        fy*((1-fx)*bands[4*(b1+l)+3]+fx*bands[4*(b1+r)+3]);
      return b;
    };
    const polar=clouds;
    {
      const dst=polar,n=N;
      const image=dst.createImageData(n,n),out=image.data;
      const scale=896/n;
      for(let j=0,k=0;j<n;j++){
        for(let i=0;i<n;i++,k+=4){
          const p=k>>2;
          if(!fade[p])continue;
          const idx=lookup[p],u=(idx%(2*n)+.5)/(2*n),v=(Math.floor(idx/(2*n))+.5)/n;
          // As in the volume shader, break up stretched ocean arcs with
          // detail in disk space. Leave the observed positions on land intact.
          const ocean=smooth((v-.36)/.3)*(1-land[p]/255);
          const field=canvasCloudMass(world.density,(i-n/2)*scale,(j-n/2)*scale)/255;
          const a=observed(u,clamp(v+.065*(field-.5)*ocean));
          const density=clamp(.65+.57*field-ocean*(.59-.33*field));
          out[k]=235;out[k+1]=245;out[k+2]=255;out[k+3]=a*density*fade[p]/255;
        }
      }
      dst.putImageData(image,0,0);
    }
  };
  streamHive(draw,{
    compact:innerWidth<700||navigator.deviceMemory<=4,alive:()=>true,preview,
    finish(photo){rock=rockPattern(photo);cave=plateau=null}
  });
  return draw;
  // Both shelf canvases use one readback of the periodic calving field.
  function paintShelf(outer=false){
    if(!world.pack){
      const {width,height}=source.pack,src=layer(width,height,true);
      src.drawImage(source.pack,0,0);
      const rgba=src.getImageData(0,0,width,height).data;
      src.canvas.width=1;
      const data=new Uint8Array(width*height);
      for(let i=0;i<data.length;i++)data[i]=rgba[4*i];
      world.pack={width,height,data};
      source.pack.close?.();delete source.pack;
    }
    const {width,height,data}=world.pack;
    const n=N, tile=layer(n,n,true),img=tile.createImageData(n,n),d=img.data;
    const half=outer?.64:shelfHalf*OUTER_RATIO,pitch=2*half/n;
    const px=(outer?1/2.78:OUTER_RATIO)/pitch;
    const step=2.25/512,pad=Math.SQRT2*step;
    // Both dimensions are powers of two. Wrap all four texels, including
    // the pair on either side of the zero meridian, before interpolating.
    const sample=(u,v)=>{
      const x=u*width-.5,y=v*height-.5,i=Math.floor(x),j=Math.floor(y);
      const p=x-i,q=y-j,a=i&(width-1),b=(i+1)&(width-1);
      const top=(j&(height-1))*width,bottom=((j+1)&(height-1))*width;
      return ((1-q)*(data[top+a]*(1-p)+data[top+b]*p)+
               q*(data[bottom+a]*(1-p)+data[bottom+b]*p))/255;
    };
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const u=(i+.5-n/2)*pitch,v=(j+.5-n/2)*pitch;
      const [x,y,r]=outer?secondShelf(u,v):firstShelf(u,v);
      // Only cull outside makeGlacier's full bilinear footprint, after
      // mapping the irregular divide back to its own chart coordinates.
      if(r<.84-pad||r>1.114+pad)continue;
      const h=shelfSample(x,y),land=shelfCoverage(h,px);
      const u1=.78*x-.32*y,v1=.64*x+1.56*y;
      let plate=sample(u1,v1),ice=Math.max(land,floeCoverage(h,plate,px));
      if(ice<1&&h>.045){
        const chip=sample(3.8*u1-1.35*v1,5.4*u1+3.8*v1);
        const area=floeCoverage(h-.032,chip,px);
        plate+=(chip-plate)*area*(1-ice);
        ice=Math.max(ice,area);
      }
      const alpha=ice+(1-ice)*smooth((h-.07)/.15);
      if(alpha<=0)continue;
      const slope=land>0?(glacierHeight(x+step,y+step)-glacierHeight(x-step,y-step))*.0029/step:0;
      const light=clamp(.63+.43*(h-.2)+slope+.31*(plate-.5));
      const crack=1-smooth((plate-.16)/.17);
      // Canvas stores straight alpha. Fade only the water at the seam.
      const snow=ice*(1-crack)/alpha,blue=ice*crack/alpha,water=1-ice/alpha;
      const k=(j*n+i)*4;
      d[k]=9*water+(81+163*light)*snow+(15+31*light)*blue;
      d[k+1]=52*water+(137+115*light)*snow+(61+49*light)*blue;
      d[k+2]=82*water+(178+77*light)*snow+(100+57*light)*blue;
      d[k+3]=255*alpha;
    }
    tile.putImageData(img,0,0);
    return tile.canvas;
  }
  // Sample the projected colours before atmosphere and clouds. This also
  // catches islands and streamed shorelines absent from the base land mask.
  // Keep the readback and all wave work independent of display pixel ratio.
  function wetRow(k,i,n){
    return wet[k]&&(!i||wet[k-1])&&(i===n-1||wet[k+1]);
  }
  function ripples(v,o,level,solar){
    const film=level!==null,amp=o.waves*.01,glint=o.glint*.01;
    if(!amp&&(film||!glint))return;
    const {width:w,height:h}=canvas;
    const step=Math.max(2,w/256,h/192),nx=Math.ceil(w/step),ny=Math.ceil(h/step);
    if(!sheet||sheet.canvas.width!==nx||sheet.canvas.height!==ny){
      sheet=layer(nx,ny,true);
      wet=new Uint8Array(nx*ny);
      filmImage=null;
    }
    const ratio=o.outer?OUTER_RATIO:1,r=v.r*ratio,pitch=Math.max(.001,v.s);
    const ca=Math.cos(v.a),sa=Math.sin(v.a),t=o.waveTime;
    const dx=w/nx/r,dy=h/ny/r/pitch;
    const x0=.5*dx-v.x/r,y0=.5*dy-(v.y-(level??0)*v.r*v.c)/(r*pitch);
    let image;
    if(film)image=filmImage??=sheet.createImageData(nx,ny);
    else{
      sheet.globalCompositeOperation='copy';
      sheet.drawImage(canvas,0,0,nx,ny);
      image=sheet.getImageData(0,0,nx,ny);
      const d=image.data,side=world.hive?.width;
      for(let j=0,k=0;j<ny;j++){
        const y=y0+j*dy;
        for(let i=0;i<nx;i++,k++){
          const p=k*4,x=x0+i*dx,u=ca*x+sa*y,z=ca*y-sa*x;
          wet[k]=0;
          if(d[p+2]<1.08*d[p+1]||d[p+1]<1.36*d[p]||d[p+2]<24)continue;
          const d2=u*u+z*z;
          if(d2<1){
            const index=Math.floor((z+1)*N/2)*N+Math.floor((u+1)*N/2);
            wet[k]=land[index]<24&&fade[index]>224;
          }else if(o.outer){
            if(d2*ratio*ratio<1)wet[k]=1;
            else if(o.hive&&side&&d2*ratio*ratio<Hive.span*Hive.span){
              const s=ratio*side/(2*Hive.span);
              const index=Math.floor(z*s+side/2)*side+Math.floor(u*s+side/2);
              wet[k]=(world.basinWater[index>>3]>>(index&7))&1;
            }
          }
        }
      }
    }
    const d=image.data;
    const sx=film?0:ca*solar.x-sa*solar.y,sy=film?0:ca*solar.y+sa*solar.x;
    // Crossfade world-anchored octaves instead of sliding a screen-space
    // pattern under the camera on zoom.
    const footprint=Math.max(dx,dy),lod=Math.log2(.086/footprint);
    const freq=2**Math.floor(lod),mix=smooth(lod-Math.floor(lod));
    const detail=clamp(2-11*freq*footprint),fine=clamp(2-22*freq*footprint);
    const tap=o.waterTap,age=t-tap?.at;
    const active=amp&&age>=0&&age<2.8&&tap.radius>0&&(film?tap.layer==='ocean':
      tap.layer==='earth'||o.outer&&tap.layer==='hive');
    const tapScale=active&&tap.layer!=='earth'?ratio:1;
    const reach=active?tap.radius/(footprint*tapScale):0;
    const gain=active?Math.min(1,amp)*(1-smooth(age/2.8))*smooth(reach/5):0;
    const energy=film?1:smooth((v.r-18)/240);
    for(let j=0,k=0;j<ny;j++){
      const y=y0+j*dy;
      for(let i=0;i<nx;i++,k++){
        const p=4*k;
        // Erode by one sample to keep bilinear glints off dry neighbours.
        if(!film&&(!wetRow(k,i,nx)||j&&!wetRow(k-nx,i,nx)||j+1<ny&&!wetRow(k+nx,i,nx))){
          d[p+3]=0;continue;
        }
        const x=x0+i*dx,u=ca*x+sa*y,z=ca*y-sa*x;
        const a=u*freq,b=z*freq;
        let wave=amp?amp*((1-mix)*cpuWave(a,b,t,detail)+mix*cpuWave(2*a,2*b,t,fine)):0;
        let ring=0;
        if(gain){
          const dist=Math.hypot(u*tapScale-tap.x,z*tapScale-tap.y)/tap.radius;
          const edge=dist-(.05+.95*age/2.8);
          if(Math.abs(edge)<.31)ring=Math.sin(edge*Math.min(42,1.5*reach))*2**(-62*edge*edge)*gain;
        }
        wave+=ring;
        const reflection=film?0:glint*clamp(1-296*(x-sx)**2-9.2*(y-sy)**2)*clamp(.24+.54*wave);
        const foam=(clamp(wave-.63)*energy+.64*Math.max(0,ring))*o.foam*.0055;
        const face=Math.abs(wave)*energy*(film?.25:.14)+.18*Math.abs(ring),alpha=face+foam+reflection;
        if(!alpha){d[p+3]=0;continue}
        const neighbour=!film&&o.outer&&(x*x+y*y)*ratio*ratio>1;
        d[p]=((wave>0?82:4)*face+207*foam+255*reflection)/alpha;
        d[p+1]=((wave>0?173:21)*face+241*foam+233*reflection)/alpha;
        d[p+2]=((wave>0?214:44)*face+255*foam+181*reflection)/alpha;
        d[p+3]=255*alpha*(neighbour?(o.hiveFade??1):1);
      }
    }
    sheet.putImageData(image,0,0);
    ctx.save();ctx.resetTransform();ctx.drawImage(sheet.canvas,0,0,w,h);ctx.restore();
  }
  function draw(v, o, sky, atlas) {
    const camera=v;
    const lens=rasterLens(v,v.r*v.flight.ratio/v.flight.R);
    if(lens){
      const {ox,oy,m}=lens;
      v={...v,x:ox+(v.x-ox)/m,y:oy+(v.y-oy)/m,r:v.r/m};
    }
    const {x,y,s,c,a} = v;
    const r = v.r*(o.outer ? OUTER_RATIO : 1);
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    project(true);
    backdrop(v,o);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(r, r*Math.max(s,.001));
    ctx.rotate(a);
    if(!o.outer){
      // A missing central tile must still show the polar lands.
      ctx.save();ctx.beginPath();ctx.arc(0,0,1,0,tau);ctx.clip();
      drawChart(world.guide,2/OUTER_RATIO,o.brightness);ctx.restore();
    }
    if(atlas){
      ctx.save();ctx.resetTransform();
      if(o.brightness!==100)ctx.filter='brightness('+o.brightness+'%)';
      if(lens){
        const {ox,oy,m}=lens;
        ctx.drawImage(atlas,ox*(1-1/m),oy*(1-1/m),atlas.width/m,atlas.height/m);
      }else ctx.drawImage(atlas,0,0);
      ctx.restore();
    }
    if(o.outer&&o.hive&&o.hiveFade<1){
      // Cover the overview and streamed neighbour tiles in a single pass.
      // The central chart and both its outer belts retain full opacity.
      ctx.save();
      ctx.scale(1/OUTER_RATIO,1/OUTER_RATIO);
      ctx.beginPath();ctx.rect(-10,-10,20,20);
      const border=Hive.cells[0].edge;
      ctx.moveTo(...border[0]);
      for(let j=1;j<border.length;j++)ctx.lineTo(...border[j]);
      ctx.closePath();ctx.clip('evenodd');
      ctx.globalAlpha=1-o.hiveFade;
      ctx.scale(1/320,1/320);ctx.fillStyle=world.haze;
      ctx.fillRect(-3200,-3200,6400,6400);
      ctx.restore();
    }
    // Keep the soft daytime glow separate from the ocean-only glint.
    // The existing twilight mask below attenuates both on the night side.
    const local=o.atlas?smooth((Math.log2(v.flight.scale)+.28)/2.75):0;
    const overview=o.shading?1-local:0;
    const solar=skyOrbit(sky.sun,o.atlas),{x:u,y:w}=solar;
    ripples(v,o,null,solar);
    if(overview>0){
      ctx.save();
      ctx.beginPath();ctx.arc(0,0,1,0,tau);ctx.clip();
      const pool=ctx.createRadialGradient(u,w,.05,u,w,.59);
      pool.addColorStop(0,'#ff9634');
      pool.addColorStop(1,'#ff963400');
      ctx.globalCompositeOperation='lighter';
      ctx.globalAlpha=clamp(.078*overview*o.brightness/100);
      ctx.fillStyle=pool;
      ctx.fillRect(u-.59,w-.59,1.18,1.18);
      ctx.restore();
    }
    if (o.clouds) {
      ctx.save();
      ctx.beginPath();ctx.arc(0,0,1,0,tau);ctx.clip();
      ctx.rotate(-a);
      ctx.translate(0,-.009*o.cloudHeight*.01*c/Math.max(.05,s));
      ctx.rotate(a + .0015*Math.sin(32*tau*o.cloudShift));
      const opacity = o.clouds*o.brightness/8500;
      for (let k = opacity; k > 0; k--) {
        ctx.globalAlpha = Math.min(1, k);
        ctx.drawImage(clouds.canvas, -1,-1,2,2);
      }
      ctx.restore();
    }
    // The ice belongs under the same night mask as the central terrain.
    ctx.drawImage(shelf??=paintShelf(),-shelfHalf,-shelfHalf,2*shelfHalf,2*shelfHalf);
    if(o.shading){
      twilight(sky,o,localBearingWeight(v.flight.scale));
      ctx.drawImage(night.canvas,-shelfHalf,-shelfHalf,2*shelfHalf,2*shelfHalf);
    }
    if (o.atmosphere) {
      ctx.rotate(-a);
      const fog = ctx.createRadialGradient(0,-.52,0,0,-.52,.98);
      fog.addColorStop(0,'rgba(57,151,238,.25)');
      fog.addColorStop(1,'rgba(31,107,195,0)');
      ctx.globalAlpha = clamp(o.atmosphere/150);
      ctx.fillStyle = fog;
      ctx.fillRect(-1,-1.5,2,2);
    }
    ctx.restore();
    ctx.save();ctx.translate(x,y);ctx.scale(r,r*Math.max(s,.001));ctx.rotate(a);
    if(o.outer){
      const half=.64/OUTER_RATIO;
      ctx.drawImage(secondIce??=paintShelf(true),-half,-half,2*half,2*half);
    }
    ctx.restore();
    if(o.outer&&o.clouds){
      ctx.save();ctx.translate(x,y);ctx.scale(v.r,v.r*s);ctx.rotate(a+tau*o.cloudShift);
      ctx.globalAlpha=clamp(o.clouds/140);ctx.drawImage(world.clouds,-1,-1,2,2);
      if(o.hive&&world.hive){
        ctx.globalAlpha*=.57*(o.hiveFade??1);
        ctx.drawImage(world.neighbourClouds??=cloudDeck(world.density,true),
          -Hive.span,-Hive.span,2*Hive.span,2*Hive.span);
      }
      ctx.restore();
    }
    if(o.outer){
      ctx.save();
      ctx.translate(x,y);ctx.scale(v.r,v.r*s);ctx.rotate(a);
      const veil=ctx.createRadialGradient(0,0,.84,0,0,1.42);
      veil.addColorStop(0,'rgba(46,86,126,0)');
      veil.addColorStop(.48,'rgba(45,79,110,.16)');
      veil.addColorStop(1,'rgba(16,39,69,0)');
      ctx.globalAlpha=(o.hive?1-(o.hiveFade??1):1)*clamp(o.fog/110);ctx.fillStyle=veil;
      ctx.fillRect(-1.43,-1.43,2.86,2.86);
      const {x:cx,y:cy,radius,turns}=Hive.storm;
      ctx.translate(cx,cy);ctx.rotate(o.cloudShift*tau*turns);
      ctx.globalAlpha=smooth(o.clouds/24);
      ctx.drawImage(world.storm,-radius,-radius,2*radius,2*radius);
      ctx.restore();
    }
    if(!o.outer||!o.hive){
      cave=null;
      if(!lens&&draw.floor){draw.floor.canvas.width=1;draw.floor=null}
      if(plateau){plateau.width=1;plateau=null}
    }
    if(o.outer&&o.hive){
      ctx.save();
      const h=canvas.height,fade=ctx.createLinearGradient(0,0,0,h);
      const k=clamp((.72-s)*1.4);
      fade.addColorStop(0,'rgba(60,94,139,'+k+')');
      fade.addColorStop(.33,'rgba(43,86,122,0)');
      fade.addColorStop(.73,'rgba(13,36,60,0)');
      fade.addColorStop(1,'rgba(8,24,50,'+k+')');
      ctx.fillStyle=fade;ctx.fillRect(0,0,canvas.width,h);ctx.restore();
      // In the 2D fallback warp the completed layer in narrow screen
      // strips before the caps. The central chart stays exactly level.
      if(v.c>.01){
        const copy=draw.floor??=layer(canvas.width,canvas.height,true);
        const w=canvas.width,h=canvas.height;
        if(copy.canvas.width!==w||copy.canvas.height!==h){
          copy.canvas.width=w;copy.canvas.height=h;
        }
        copy.clearRect(0,0,w,h);copy.drawImage(canvas,0,0);
        const pitch=v.r*v.s,step=o.moving?26:16;
        for(let u=0;u<w;u+=step){
          const a=(u+step*.5-x)/v.r;
          let prev=0;
          for(let j=0;j<h;j+=step){
            const bottom=Math.min(h,j+step),b=(bottom-y)/pitch;
            const shift=Hive.lift(a,b)*v.r*v.c;
            const top=j-prev;
            ctx.drawImage(copy.canvas,u,j,step,bottom-j,u,top,step,bottom-shift-top+1);
            prev=shift;
          }
        }
      }
      if(v.zoom>.104){
        updateCellSkies(skies,v,o,sky,Hive.frustum(v,canvas.width,canvas.height,[0,0,0,0]));
        flatNeighbours(ctx,v,o,skies);
      }
      flatCellLights(ctx,v,o);
      drawFlatShells(ctx,v,o);
      flatOcean(ctx,v,o,ripples);
    }else if (s<.93) {

      ctx.save();
      const horizon=ctx.createLinearGradient(0,y-v.r*(1.48*s+.13),0,y-v.r*(1.03*s-.05));
      horizon.addColorStop(0,'rgba(0,0,0,'+smooth((s-.46)/.47)+')');
      horizon.addColorStop(1,'black');
      ctx.globalCompositeOperation='destination-in';
      ctx.fillStyle=horizon;
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.restore();
    }
    if(o.homeSky&&!o.hive){
      updateCellSkies(skies,v,o,sky);
      flatNeighbours(ctx,v,o,skies);
    }
    if(o.outer&&!o.hive){
      flatCellLights(ctx,v,o);
      if(o.nested&&o.shells)drawFlatShells(ctx,v,o);
    }
    if(o.outer&&o.hive&&world.hive)drawValleys(v,o);
    if(lens){
      const w=canvas.width,h=canvas.height;
      const copy=draw.floor??=layer(w,h,true);
      if(copy.canvas.width!==w||copy.canvas.height!==h){
        copy.canvas.width=w;copy.canvas.height=h;
      }
      copy.clearRect(0,0,w,h);copy.drawImage(canvas,0,0);
      ctx.clearRect(0,0,w,h);
      projectRaster(ctx,copy.canvas,lens);
      // On very tall screens a grazing ray can go past the last sampled
      // row. Continue the sky haze across the cutoff without enlarging
      // the scratch canvas or leaving a line of stars above the stone.
      if(o.hive&&o.outer){
        const edge=lens.oy-lens.oy/(1/lens.m+lens.oy*lens.k);
        if(edge>0){
          const end=edge+.16*h;
          const mist=ctx.createLinearGradient(0,edge,0,end);
          mist.addColorStop(0,'#2c415b');mist.addColorStop(1,'#2c415b00');
          ctx.save();ctx.globalAlpha=o.hiveFade??1;
          ctx.fillStyle=mist;ctx.fillRect(0,0,w,end);ctx.restore();
        }
      }
    }
    if(o.hive&&o.outer&&rock)rockOpening(camera,o);
  };
}
