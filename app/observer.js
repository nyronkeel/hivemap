'use strict';
// Observing and comparing use one clock, position and Hipparcos catalogue.
const Lookout=(()=>{
  let modeName='',saved,canvas,c,dirtyView=true,lastKey='',lastSky;
  let yaw=Math.PI,pitch=.39,viewAngle=79,lines=true,showLines=null,bend=true,clouds=true;
  let chartLines=true,clockZero,chosen=null,pan=null,zoomAnchor=0;
  let width,height,ratio,cx,cy,radius,focal,top,bottom;
  const touch=new Map(),visible=[],positions=Starlight.points.map(p=>({p}));
  const index=new Map(positions.map(b=>[b.p.hip,b])),pairs=StarCatalog.lines.map(hip=>index.get(hip));
  const wrap=d=>(d%360+360)%360,short=d=>wrap(d+180)-180;
  const cut=x=>Math.min(1,Math.max(0,x));
  const flat=()=>modeName==='flat',activeView=()=>!!modeName;
  const shared=()=>gpu&&(modeName==='ground'||modeName==='dome');
  const detached=()=>modeName==='clock'||(!gpu&&!flat());
  let scope,aimKey='',revision=0,displayYaw,displayPitch,adjusting=false,returning;
  // The lens is part of the street camera. The chart supplies only the
  // transparent sky radiance sampled behind the terrain, clouds and roofs.
  function follow(point,scale){
    if(!scope){
      scope={mode:modeName,lat:o.lat,lon:o.lon,yaw,pitch,viewAngle,scale:0};
      open('ground',true);
    }
    if(scope.point!==point){
      scope.point=point;scope.tracking=false;aimKey='';
      // Fly to a useful observing latitude if the selected star is below
      // the local horizon. Restore the user's site when the lens closes.
      if(ObserverMath.frame(o.lat,o.lon,time,bend).at(point).alt<6){
        const p=ObserverMath.frame(0,0,time,false).at(point);
        o.lat=clamp(Math.asin(clamp(p.north,-1,1))/RAD,-80,80);
        o.lon=wrap(Math.atan2(p.east,p.up)/RAD+150)-180;
      }
    }
    scope.scale=scale;
    refresh();
  }
  function releaseScope(){
    if(!scope)return;
    const previous=scope;scope=null;
    o.lat=previous.lat;o.lon=previous.lon;
    yaw=previous.yaw;pitch=previous.pitch;viewAngle=previous.viewAngle;
    if(previous.mode)setView(previous.mode);else exit();
  }
  function acquired(){
    return !!scope&&!!aimKey&&!!streetLens&&v?.flight.street?.weight>.999&&
      Math.hypot(goal.tx-cam.tx,goal.ty-cam.ty)<.1/2e7&&
      Math.abs(goal.yaw-cam.yaw)<.04&&Math.abs(streetLens.pitch-pitch/RAD)<.04;
  }
  function restoreLens(to){
    const height=(v?.flight?.alt??Infinity)*2e7;
    if(gpu&&!reduced&&ready&&(streetWeight(streetLens,height)>0||streetWeight(to,height)>0)){
      const from=streetLens??{pitch:-4,field:2*Math.atan(innerWidth/(1.9*innerHeight))/RAD,height:1.8,aperture:0};
      streetLens={...from};
      returning={lens:streetLens,from,to,elapsed:0};
    }else{
      streetLens=to;returning=null;
    }
    adjusting=!!returning;
  }
  function step(dt){
    adjusting=false;
    if(!shared()){
      if(returning){
        if(streetLens!==returning.lens){returning=null;return}
        const {from,to}=returning;
        // A remote street target can have very different optics. Swap
        // while both lenses are invisible, or ease a nearby change in place.
        const height=v.flight.alt*2e7;
        if(!streetWeight(from,height)&&!streetWeight(to,height)){
          streetLens=to;returning=null;dirty=true;return;
        }
        if(to&&Math.hypot(goal.tx-cam.tx,goal.ty-cam.ty)*2e7>150){
          adjusting=true;return;
        }
        const t=ease01((returning.elapsed+=Math.min(.1,dt))/.58);
        const field=to?.field??2*Math.atan(innerWidth/(1.9*innerHeight))/RAD;
        streetLens.pitch=from.pitch+((to?.pitch??-4)-from.pitch)*t;
        streetLens.height=from.height+((to?.height??1.8)-from.height)*t;
        streetLens.field=from.field*Math.pow(field/from.field,t);
        const aperture=from.aperture??1;
        streetLens.aperture=aperture+((to?1:0)-aperture)*t;
        if(t===1){streetLens=to;returning=null}else adjusting=true;
        dirty=true;
      }
      return;
    }
    let track=false;
    if(scope?.point){
      const p=ObserverMath.frame(o.lat,o.lon,time,bend).at(scope.point);
      track=scope.tracking&&Math.abs(short(p.az-yaw/RAD))<.4&&Math.abs(p.alt-pitch/RAD)<.4;
      yaw=p.az*RAD;pitch=p.alt*RAD;
    }
    const key=[o.lat,o.lon,yaw,innerWidth,innerHeight].join('/');
    if(aimKey!==key){
      streetTarget(o.lat,o.lon,yaw/RAD);aimKey=key;
    }
    // Similar star angles at different sites must never teleport the eye.
    // Only track sidereal drift at the same, fully acquired observing site.
    if(track)track=cam.zoom===maxZoom()&&Math.abs(goal.yaw-cam.yaw)<.4&&
      Math.hypot(goal.tx-cam.tx,goal.ty-cam.ty)*2e7<.3;
    // Interpolate angles, but interpolate focal length logarithmically so
    // pulling out of a magnified view does not jump to a wide field.
    const dome=modeName==='dome',elevation=dome?90:pitch/RAD;
    const field=scope?2*Math.atan(Math.tan(39*RAD)/2**(scope.scale/8.5))/RAD:dome?135:viewAngle;
    if(!streetLens?.observer){
      const source=streetLens??{pitch:-cam.tilt,field:2*Math.atan(innerWidth/(1.9*innerHeight))/RAD,height:1.8};
      streetLens={...source,observer:true,aperture:1};
    }
    // Let small sky corrections settle as quickly as the street camera,
    // retaining a longer easing interval for a large telescope slew.
    const change=Math.max(Math.abs(streetLens.pitch-elevation)/45,Math.abs(Math.log(streetLens.field/field)));
    const t=reduced?1:1-Math.exp(-Math.min(dt,.13)*(19-7*ease01(change)));
    const ease=(a,b)=>{
      if(reduced||Math.abs(a-b)<.0001)return b;
      adjusting=true;
      return a+(b-a)*t;
    };
    const lens=streetLens;
    // At high magnification even the sidereal drift during an easing
    // interval is visible. Track it exactly once the slew has finished.
    if(track){
      cam.yaw=goal.yaw;cam.tx=goal.tx;cam.ty=goal.ty;
    }
    lens.pitch=track?elevation:ease(lens.pitch,elevation);
    if(scope)scope.tracking=acquired()&&cam.zoom===maxZoom();
    lens.height=ease(lens.height,1.8);
    lens.field=Math.exp(ease(Math.log(lens.field),Math.log(field)));
    lens.exposure=ease(lens.exposure||0,scope?.point ? .96 : dome ? .68 : 0);
    if(adjusting)dirty=true;
  }
  function prepare(scene,sky){
    const f=v.flight,lens=f.street;
    const observing=shared();
    if(observing&&!clouds)scene.clouds=0;
    if(observing&&!lens){visible.length=0;return}
    if(!observing&&(activeView()||f.scale<1024||!v.adjusted))return;
    if(Math.hypot(f.ex,f.ey)>(observing?1.01:.95))return;
    const w=lens?.weight||0;
    cx=f.x0;cy=f.y0*(1-w)+innerHeight*.5*w;
    focal=f.D*f.R*(1-w)+(lens?.focal||0)*w;
    displayPitch=-(lens?.tilt??cam.tilt*RAD);
    if(!observing&&displayPitch+Math.atan2(cy,focal)<0)return;
    const [lat,lon]=observing?[o.lat,o.lon]:CityGeo.fromDisk(f.ex,f.ey);
    displayYaw=(Carto.forward(lat,lon)-cam.yaw)*RAD;
    if(observing)draw(sky);
    else if(!streetSky(sky,lat,lon))return;
    scene.catalog={canvas,revision,amount:observing?w:ease01(Math.log2(f.scale/1024)/2),
      exposure:observing?w*streetLens.exposure:0};
  }
  // The same ephemeris and catalogue are visible during an ordinary flight.
  // Skip the upload entirely when no celestial body intersects the frustum.
  function streetSky(sky,lat,lon){
    const frame=ObserverMath.frame(lat,lon,time,bend);
    const sun=frame.body(sky.sun),luna=frame.body(sky.moon);
    const stars=o.stars>0&&sun.alt<-2;
    width=innerWidth;height=innerHeight;
    if(!stars&&!(o.sun&&geometry(sun))&&!(o.moon&&geometry(luna)))return false;
    const key=[Math.floor(time/1000),lat.toFixed(3),lon.toFixed(3),displayYaw,displayPitch,
      focal,cy,width,height,o.stars,o.sun,o.moon].join('/');
    if(key===lastKey)return true;
    lastKey=key;lines=false;
    sizeCanvas(1048576);
    c.clearRect(0,0,width,height);revision++;
    if(stars){
      for(const b of positions)frame.at(b.p,b);
      drawStars(ease01((-sun.alt-2)/10)*o.stars*.01);
    }
    bodies(sky,sun,luna);
    return true;
  }
  const seaVisible=()=>modeName==='ground'&&Horizon.seaVisible()&&o.waves>0;
  const refresh=()=>{dirtyView=dirty=true};
  const text=(id,value)=>{const a=$(id);if(a.textContent!==value)a.textContent=value};
  const pressed=(id,b)=>$(id).setAttribute('aria-pressed',String(b));
  const label=b=>b.p.name||'HIP '+b.p.hip;
  const degree=v=>Math.abs(v)<.05?'0.0°':(v>0?'+':'')+v.toFixed(1)+'°';
  function sizeCanvas(limit){
    width=innerWidth;height=innerHeight;ratio=Math.min(devicePixelRatio,1.8,Math.sqrt(limit/(width*height)));
    const w=Math.round(width*ratio),h=Math.round(height*ratio);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    c.setTransform(ratio,0,0,ratio,0,0);
  }
  function measure(){
    if(innerWidth<2||innerHeight<2)return;
    sizeCanvas(2350000);
    const bar=$('.clock').getBoundingClientRect();
    $('#lookout').style.setProperty('--floor',(height-bar.top+10)+'px');
    top=$('.lookTop').getBoundingClientRect().bottom+7;
    bottom=$(modeName==='clock'?'#orlojTools':'.lookTools').getBoundingClientRect().top-9;
    if(width<=940&&height>550)top+=60;
    cx=width/2;cy=(top+bottom)/2;radius=Math.max(55,Math.min(width*.476,(bottom-top)*.5));
    focal=Math.min(width*1.1,(bottom-top)*1.12)/(2*Math.tan(viewAngle*RAD*.5));
    refresh();
  }
  function geometry(p){
    if(modeName==='dome'&&!shared()){
      const a=p.az*RAD-yaw,r=radius*.89*(90-p.alt)/90;
      p.x=cx+r*Math.sin(a);p.y=cy+r*Math.cos(a);
      return p.alt>=-.32;
    }
    const az=gpu?displayYaw:yaw,alt=gpu?displayPitch:pitch;
    const cos=Math.cos(az),sin=Math.sin(az),co=Math.cos(alt),si=Math.sin(alt);
    const along=p.east*sin+p.north*cos,depth=along*co+p.up*si;
    if(depth<=.001){p.x=p.y=-1e6;return false}
    p.x=cx+focal*(p.east*cos-p.north*sin)/depth;
    p.y=cy+focal*(along*si-p.up*co)/depth;
    return p.alt>=-.32&&p.x>-24&&p.x<width+24&&p.y>-24&&p.y<height+24;
  }
  function interpolate(a,b,t){return a.map((v,i)=>Math.round(v+(b[i]-v)*t))}
  const rgb=a=>'rgb('+a+')';
  let noise,cloudSheet;
  function cloudNoise(){
    if(noise)return noise;
    const random=randomSeries(18832),base=Float32Array.from({length:65536},()=>random());
    const lerp=(a,b,t)=>a+(b-a)*t;
    noise=new Uint8Array(512*512);
    for(let i=0;i<noise.length;i++){
      let total=0;
      for(let stride=64,amp=.47;stride>=1;stride/=2,amp*=.556){
        const x=(i%512)/stride,y=(i>>9)/stride,n=512/stride,m=n-1,j=x|0,k=y|0;
        const u=ease01(x-j),v=ease01(y-k);
        const row=l=>{const b=(l&m)*1297;return lerp(base[(b+j)&65535],base[(b+((j+1)&m))&65535],u)};
        total+=amp*lerp(row(k),row(k+1),v);
      }
      noise[i]=Math.round(230*total);
    }
    return noise;
  }
  // Project wind-advected cloud optical depth onto the view frustum.
  // Sample the same coverage as the map and generate fine structure locally.
  function weatherLayer(day,dusk,field){
    if(!clouds||!field||field.cloud<=0)return;
    const n=cloudNoise(),w=Math.min(560,Math.ceil(width*.57)),h=Math.ceil(w*height/width);
    if(!cloudSheet||cloudSheet.canvas.width!==w||cloudSheet.canvas.height!==h)cloudSheet=layer(w,h);
    const image=cloudSheet.createImageData(w,h),pixels=image.data;
    const frac=field.cloud*.01,gate=197-frac*166,wind=(time%DAY)/1000*.008*field.wind;
    const dx=Math.cos(field.direction*RAD)*wind+o.lat*53,dz=Math.sin(field.direction*RAD)*wind+o.lon*26;
    const sin=Math.sin(yaw),cos=Math.cos(yaw),co=Math.cos(pitch),si=Math.sin(pitch);
    const light=interpolate(interpolate([46,57,79],[255,172,140],dusk),[248,250,255],day);
    for(let j=0,k=0;j<h;j++){
      const y=(cy-j*height/h)/focal,u=si+y*co,a=co-y*si;
      if(u<=0){k+=w*4;continue}
      const depth=102/(.17+u);
      for(let i=0;i<w;i++,k+=4){
        const x=(i*width/w-cx)/focal;
        const l=Math.floor(depth*(sin*a+x*cos)+dz)&511,m=Math.floor(depth*(cos*a-x*sin)+dx)&511;
        const p=l+(m<<9),v=n[p],mass=cut((v-gate)/42);
        if(mass<=0)continue;
        const shade=.91-.24*mass+clamp((v-n[(p+1027)&262143])*.008,-.15,.22);
        pixels[k]=light[0]*shade;pixels[k+1]=light[1]*shade;pixels[k+2]=light[2]*shade;
        pixels[k+3]=252*mass*cut(u*10)*cut(frac*7);
      }
    }
    cloudSheet.putImageData(image,0,0);c.drawImage(cloudSheet.canvas,0,0,width,height);
  }
  function background(day,dusk,sun){
    c.fillStyle='#030813';c.fillRect(0,0,width,height);
    if(modeName==='dome'){
      const g=c.createRadialGradient(cx,cy,0,cx,cy,radius);
      g.addColorStop(0,'#071123');g.addColorStop(.85,'#112944');g.addColorStop(.89,'#224560');g.addColorStop(.903,'#071326');g.addColorStop(1,'#040b16');
      c.fillStyle=g;c.beginPath();c.arc(cx,cy,radius,0,TAU);c.fill();
      c.lineWidth=.85;c.strokeStyle='#83cbff52';
      for(const r of [.2967,.5933,.89]){c.beginPath();c.arc(cx,cy,r*radius,0,TAU);c.stroke()}
      c.beginPath();
      for(let i=0;i<24;i++){
        const a=i*TAU/24-yaw,s=Math.sin(a)*radius,k=Math.cos(a)*radius;
        c.moveTo(cx+s*(i%3?.86:.023),cy+k*(i%3?.86:.023));c.lineTo(cx+s*.89,cy+k*.89);
      }
      c.stroke();return;
    }
    const horizon=Math.min(height*4,cy+focal*Math.tan(pitch));
    const g=c.createLinearGradient(0,Math.max(-height,horizon-focal*1.57),0,horizon);
    const tone=(a,b,t)=>rgb(interpolate(interpolate(a,b,dusk),t,day));
    g.addColorStop(0,tone([1,4,13],[5,11,45],[8,58,139]));
    g.addColorStop(.68,tone([9,21,42],[45,68,122],[52,143,221]));
    g.addColorStop(.91,tone([19,40,61],[240,133,102],[153,205,235]));
    g.addColorStop(1,tone([45,62,81],[255,201,133],[232,239,238]));
    c.fillStyle=g;c.fillRect(0,0,width,height);
    if(sun.alt>-15&&sun.x>-width&&sun.x<width*2)
      glow(c,sun.x,sun.y,focal*1.12,[[0,'#fff6b8bf'],[.22,'#fff2bb5e'],[1,'#ffecb500']]);
  }
  function compass(){
    const dome=modeName==='dome'&&!shared();
    const az=shared()?displayYaw:yaw,alt=shared()?displayPitch:pitch;
    c.font='600 12px Inter, sans-serif';c.textAlign='center';c.textBaseline='middle';
    c.shadowBlur=4;c.shadowColor='#001424';
    for(let i=0;i<24;i++){
      const a=i*Math.PI/12-az;
      let x,y;
      if(dome){
        if(i%3)continue;
        x=cx+Math.sin(a)*radius*.95;y=cy+Math.cos(a)*radius*.95;
      }else{
        if(Math.cos(a)<=0||alt>1.3)continue;
        x=cx+focal*Math.tan(a)/Math.cos(alt);y=cy+focal*Math.tan(alt)+16;
        if(y>bottom||x<15||x>width-15)continue;
      }
      c.fillStyle=i%6?'#e1f3ffd9':'#8defff';
      c.fillText(i%3?i*15+'°':[tr("N"),tr("NE"),tr("E"),tr("SE"),tr("S"),tr("SW"),tr("W"),tr("NW")][i/3],x,y);
    }
    c.shadowBlur=0;
  }
  function drawStars(visibility){
    visible.length=0;
    for(const b of positions){
      b.show=b.alt>=0&&geometry(b);if(b.show)visible.push(b);
    }
    if(lines){
      c.lineWidth=.85;c.strokeStyle='rgba(151,213,247,'+(.24+.14*visibility)+')';c.beginPath();
      for(let i=0;i<pairs.length;i+=2){
        const a=pairs[i],b=pairs[i+1];
        if(a.show&&b.show){c.moveTo(a.x,a.y);c.lineTo(b.x,b.y)}
      }
      c.stroke();
    }
    const names=[];
    c.font='500 12px Inter, sans-serif';c.textAlign='left';c.textBaseline='middle';
    for(const b of visible){
      const p=b.p;
      if(visibility>.06||lines){
        Starlight.dot(c,p,b.x,b.y,(modeName==='dome'?1:1.26)*Math.max(lines?.63:.07,visibility));
      }
      if(chosen===p&&!scope&&activeView()){
        c.beginPath();c.arc(b.x,b.y,8,0,TAU);c.strokeStyle='#8fe8ff';c.stroke();
      }
      if(!lines||!p.name||p===scope?.point||(modeName==='ground'&&b.y<top+68&&(b.x<260||b.x>width-350))||b.y<top+8||b.y>bottom-6||b.x>width-104||b.x<4)continue;
      if(names.some(q=>Math.abs(q.x-b.x)<109&&Math.abs(q.y-b.y)<19))continue;
      names.push(b);
      c.fillStyle='#dbf1ff';c.shadowColor='#002349';c.shadowBlur=5;c.fillText(p.name,b.x+7,b.y-5);c.shadowBlur=0;
    }
  }
  function bodies(sky,sun,luna){
    for(const b of [sun,luna]){
      if(!activeView()&&!(b===sun?o.sun:o.moon))continue;
      if(!geometry(b))continue;
      const solar=b===sun;
      const r=modeName==='dome'?6:Math.max(6,focal*(solar?.00465:.0045));
      if(solar){
        glow(c,b.x,b.y,r*13,[[0,'#fffefd'],[.12,'#fffac7ef'],[.35,'#ffd17454'],[1,'#ff942000']]);
        c.fillStyle='#ffffed';c.beginPath();c.arc(b.x,b.y,r,0,TAU);c.fill();
      }else{
        const toward=sun.east*b.east+sun.north*b.north+sun.up*b.up;
        const rim={east:b.east+.001*(sun.east-toward*b.east),north:b.north+.001*(sun.north-toward*b.north),up:b.up+.001*(sun.up-toward*b.up)};
        rim.az=Math.atan2(rim.east,rim.north)/RAD;rim.alt=Math.asin(clamp(rim.up,-1,1))/RAD;geometry(rim);
        c.save();c.translate(b.x,b.y);c.rotate(Math.atan2(rim.y-b.y,rim.x-b.x)+(sky.phase>.5?Math.PI:0));
        moon(c,0,0,r,sky.phase);c.restore();
      }
    }
  }
  function align(){
    clockZero=OrlojDrive.align(time);refresh();
  }
  function dial(sky,frame){
    const type=+$('#gears').value;
    if(!clockZero)clockZero=OrlojDrive.align(time);
    if(type){
      const drive=OrlojDrive.advance(clockZero,time,o.lon,type===2);
      const error=short(sky.moon.lon-drive.moon);
      text('#lookBearing',(tr("Δ Moon")+" ")+degree(error)+' · '+drive.days.toFixed(1)+(" "+tr("d")));
      sky={sun:{...sky.sun,lon:drive.sun},moon:{...sky.moon,lon:drive.moon},phase:drive.phase};
      frame={...frame,lst:drive.lst};
    }else{
      const hour=wrap(o.lon-sky.sun.lon+180)/15;
      text('#lookBearing',(tr("Solar time")+" ")+fmt(Math.floor(hour))+':'+fmt(Math.floor(hour%1*60)));
    }
    const g=c.createRadialGradient(cx,cy,0,cx,cy,Math.max(width,height)*.64);
    g.addColorStop(0,'#1d3344');g.addColorStop(.69,'#08101d');g.addColorStop(1,'#030610');
    c.fillStyle=g;c.fillRect(0,0,width,height);
    Orloj.paint(c,{x:cx,y:cy,r:radius,time,lat:o.lat,lon:o.lon,sky,frame,mechanical:!!type});
  }
  function report(sun,luna,field){
    lastSky={sun,luna};
    const ab=sun.alt>=-.266?tr("Day"):sun.alt>=-6?tr("Twilight"):sun.alt>=-12?tr("Nautical twilight"):sun.alt>=-18?tr("Astronomical twilight"):tr("Night");
    text('#lookSeason',Sky.season(time,o.lat)+' · '+ab);
    text('#lookCoords',Math.abs(o.lat).toFixed(3)+'° '+(o.lat<0?tr("S"):tr("N"))+'  '+Math.abs(o.lon).toFixed(3)+'° '+(o.lon<0?tr("W"):tr("E")));
    text('#lookSun span',degree(sun.alt));text('#lookMoon span',degree(luna.alt));
    $('#lookSun').setAttribute('aria-label',(tr("Sun")+" ")+degree(sun.alt));
    $('#lookMoon').setAttribute('aria-label',(tr("Moon")+" ")+degree(luna.alt));
    text('#lookConditions',tr("Cloud cover")+' · '+Math.round(field.cloud)+'%');
    text('#lookModel',field.time===null?tr("Simulated clouds"):
      tr("GFS clouds ·")+' '+new Date(field.time).toISOString().slice(0,16).replace('T',' ')+' UTC');
    if(modeName!=='clock')text('#lookBearing',flat()?(chosen?(tr("At the zenith ·")+" ")+(chosen.name||'HIP '+chosen.hip):tr("Tap the map to select a point")):modeName==='dome'?tr("Zenith at center · visible stars"):(tr("Azimuth")+" ")+Math.round(wrap(yaw/RAD))%360+(tr("° · altitude")+" ")+degree(pitch/RAD));
  }
  function draw(sky=Sky.at(time)){
    const key=[Math.floor(time/1000),o.lat,o.lon,modeName,playing,speed,seeking,o.waves,o.glint,o.foam,
      displayYaw,displayPitch,focal,cy].join('/');
    if(!dirtyView&&key===lastKey&&!flat()){
      // Between sky updates only the water and its compass labels move.
      if(playing&&!seeking&&seaVisible()){Horizon.water(c,elapsed);compass()}
      return;
    }
    dirtyView=false;lastKey=key;
    const field=meteo.cloudAt(o.lat,o.lon,time);
    const dome=modeName==='dome';
    const physical=modeName==='ground'||dome;
    const frame=ObserverMath.frame(o.lat,o.lon,time,physical&&bend);
    const sun=frame.body(sky.sun),luna=frame.body(sky.moon);
    report(sun,luna,field);
    lines=scope?scope.scale<54:modeName==='ground'?(showLines??sun.alt<-2):chartLines;
    pressed('#lookLines',lines);
    if(flat()){
      visible.length=0;
      // Project the same catalogue onto the geographical disk. A chosen
      // star's subpoint is where its true direction is the local zenith.
      const ref=ObserverMath.frame(0,0,time,false),buf={},origin=mapAnchor(v,o.lat,o.lon);
      ctx.save();
      for(const b of positions){
        const p=b.p;if(p.mag>3.1&&chosen!==p)continue;
        ref.at(p,buf);
        const pos=mapAnchor(v,Math.asin(clamp(buf.north,-1,1))/RAD,Math.atan2(buf.east,buf.up)/RAD);
        if(!pos||pos[0]<0||pos[0]>innerWidth||pos[1]<0||pos[1]>innerHeight)continue;
        if(chosen===p){
          if(origin){
            ctx.beginPath();ctx.setLineDash([5,4]);ctx.moveTo(...origin);ctx.lineTo(...pos);
            ctx.strokeStyle='#8de8ff';ctx.stroke();ctx.setLineDash([]);
          }
          ctx.fillStyle='#fff';ctx.font='600 13px Inter,sans-serif';ctx.fillText(label(b),pos[0]+8,pos[1]);
        }
        if(lines||chosen===p)Starlight.dot(ctx,p,...pos,chosen===p?2:.78);
      }
      ctx.restore();return;
    }
    if(modeName==='clock'){visible.length=0;dial(sky,frame);return}
    const day=ease01((sun.alt+6)/20),dusk=ease01((sun.alt+14)/12)*(1-ease01((sun.alt+1)/15));
    geometry(sun);
    if(shared()){
      c.clearRect(0,0,width,height);revision++;
    }else background(day,dusk,sun);
    if(dome||scope||sun.alt<-2||lines){
      for(const b of positions)frame.at(b.p,b);
      drawStars(dome||scope?1:ease01((-sun.alt-2)/10));
    }else visible.length=0;
    if(!scope||scope.scale<24)bodies(sky,sun,luna);
    if(!dome&&!shared()){
      weatherLayer(day,dusk,field);
      Horizon.paint(c,{width,height,cx,cy,focal,yaw,pitch,lat:o.lat,lon:o.lon,sun,day,dusk,
        waves:o.waves,glint:o.glint,foam:o.foam,waveTime:elapsed,wx:{cover:clouds?field.cloud/100:0}});
    }
    if(!scope)compass();
  }
  // The replacement renderer may have a different zoom limit and canvas
  // role. Reattach the current pose without closing panels or moving focus.
  function recover(){
    lastKey=aimKey='';
    if(!gpu){returning=null;adjusting=false;streetLens=null}
    if(!activeView())return;
    canvas.style.opacity=shared()?'0':'';
    if(shared()){
      if(scope)scope.tracking=false;
      returning=null;
      if(streetLens?.observer)streetLens.aperture=1;
      Object.assign(o,{atlas:true,shading:true,districts:true,spin:0});
      selectedCode=null;step(0);
    }
    pan=null;touch.clear();measure();
  }
  function setView(name){
    if(!saved)return;
    closePanel(false);modeName=name;
    const clockFace=name==='clock';
    document.body.dataset.look=name;canvas.hidden=flat();
    $('#orlojTools').hidden=!clockFace;$('.lookTools').hidden=clockFace;
    $('#lookClouds').hidden=name!=='ground';$('#lookAir').hidden=flat();
    $('#lookLines').textContent=flat()?tr("Stars"):tr("Constellations");
    for(const id of ['flat','clock','dome','ground'])pressed('#'+id+'View',name===id);
    if(flat()){
      restoreLens(null);
      Object.assign(o,{atlas:true,shading:true,spin:0,marker:true,rays:true,orbits:false,sun:true,moon:true,labels:true,autoPhase:true});
      selectMode('top');goal.yaw=nearestYaw(0,cam.yaw);stage.focus({preventScroll:true});
    }else canvas.focus({preventScroll:true});
    recover();
  }
  function open(name,center=false){
    if(!ready)return;
    if(!activeView()){
      chosen=null;clockZero=null;
      const settings={};
      for(const k of ['outer','atlas','map','shading','spin','marker','rays','orbits','sun','moon','labels','autoPhase','overlay','beltSky','districts'])settings[k]=o[k];
      saved={settings,streetLens,goal:{...goal},selectedCode,mode,focus:document.activeElement};
      if(center&&tiled()&&cam.zoom>2){
        const {ex,ey}=v.flight;
        const [lat,lon]=CityGeo.fromDisk(ex,ey);
        const hit=cam.zoom>descentZoom&&Math.hypot(ex,ey)<1?{lat,lon}:pickPoint(v,v.flight.x0,v.flight.y0);
        if(hit)Object.assign(o,hit);
      }
      $('#lookout').hidden=false;document.body.classList.add('observing');
      const frame=ObserverMath.frame(o.lat,o.lon,time,bend),sky=Sky.at(time),s=frame.body(sky.sun);
      yaw=s.alt>-8?s.az*RAD:(o.lat<0?0:Math.PI);
      pitch=clamp(s.alt,17,46)*RAD;
      // The street camera may take several seconds to reach this site.
      // Populate the destination controls before the first sky pass.
      modeName=name;
      report(s,frame.body(sky.moon),meteo.cloudAt(o.lat,o.lon,time));
    }
    setView(name);
  }
  function exit(){
    if(!saved)return;
    closePanel(false);modeName='';$('#lookout').hidden=true;
    document.body.classList.remove('observing');delete document.body.dataset.look;
    cloudSheet=null;Horizon.release();
    canvas.width=canvas.height=1;
    Object.assign(o,saved.settings);goal=saved.goal;
    goal.zoom=Math.min(goal.zoom,maxZoom());
    goal.yaw=nearestYaw(goal.yaw,cam.yaw);
    restoreLens(saved.streetLens);
    selectedCode=saved.selectedCode;mode=saved.mode;
    all('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
    const focus=saved.focus;saved=null;
    (focus?.isConnected&&focus!==document.body?focus:stage).focus({preventScroll:true});
    resolution();dirty=true;
  }
  function aim(id){
    const b=lastSky?.[id];if(!b)return;
    yaw=b.az*RAD;pitch=Math.max(.018,b.alt*RAD);
    if(b.alt<0)notice((id==='sun'?tr("Sun"):tr("Moon"))+(" "+tr("below the horizon ·")+" ")+degree(b.alt));
    setView('ground');
  }
  function telescope(p){
    p??=visible.find(b=>b.x>=0&&b.x<width&&b.y>top&&b.y<bottom)?.p;
    const f=ObserverMath.frame(o.lat,o.lon,time,bend);
    p??=Starlight.points.find(b=>f.at(b).alt>0);
    if(p){chosen=p;Telescope.open(p)}
  }
  function zoomSight(factor){
    if(modeName==='dome'&&factor<1){pitch=1.567;setView('ground')}
    if(modeName==='ground'){viewAngle=clamp(viewAngle*factor,5,112);measure()}
  }
  function key(e){
    if(e.key===' '||e.key==='Escape'||flat()&&(e.key.startsWith('Arrow')||['+','-','='].includes(e.key)))return false;
    if(['t','T','е'].includes(e.key))telescope(chosen);
    else if(e.key==='='||e.key==='+')zoomSight(.82);
    else if(e.key==='-')zoomSight(1.22);
    else if(e.key==='ArrowRight')yaw+=.12;
    else if(e.key==='ArrowLeft')yaw-=.12;
    else if(e.key==='ArrowUp')pitch=Math.min(1.569,pitch+.075);
    else if(e.key==='ArrowDown')pitch=Math.max(-.25,pitch-.075);
    else if(e.key==='Tab')return false;
    else if(e.key.length!==1)return false;
    refresh();e.preventDefault();return true;
  }
  function photo(){
    if(flat()){$('#photo').click();return}
    const copy=layer(canvas.width,canvas.height);
    if(shared())capture(copy);else copy.drawImage(canvas,0,0);
    copy.scale(ratio,ratio);copy.fillStyle='white';copy.font='12px Inter,sans-serif';
    copy.shadowColor='#030916';copy.shadowBlur=5;
    const stamp=$('#lookCoords').textContent+' · '+new Date(time).toISOString().slice(0,19).replace('T',' ')+' UTC';
    copy.fillText(stamp,12,height-29,width-24);
    copy.fillText(modeName==='clock'?(tr("Orloj ·")+" ")+$('#gears').selectedOptions[0].textContent:
      modeName==='dome'?tr("XHIP · Sky"):$('#lookConditions').textContent+' · '+$('#lookModel').textContent,12,height-11,width-24);
    const file=modeName;
    copy.canvas.toBlob(blob=>{
      if(!blob)return;
      const link=document.createElement('a');link.download='HiveMap-'+file+'.png';link.href=URL.createObjectURL(blob);
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),4000);
    });
  }
  function capture(copy){
    render();
    for(const layer of [stars,earth,front])copy.drawImage(layer,0,0,copy.canvas.width,copy.canvas.height);
  }
  function bind(){
    canvas=$('#localSky');c=canvas.getContext('2d');
    for(const id of ['ground','dome','flat','clock'])$('#'+id+'View').onclick=()=>setView(id);
    $('#lookPlace').onclick=()=>showPanel('observer');$('#lookExit').onclick=exit;
    $('#lookScope').onclick=()=>telescope(chosen);$('#lookSave').onclick=photo;
    $('#lookSun').onclick=()=>aim('sun');$('#lookMoon').onclick=()=>aim('luna');
    $('#lookLines').onclick=()=>{if(modeName==='ground')showLines=!lines;else chartLines=!lines;refresh()};
    $('#lookAir').onclick=()=>{
      bend=!bend;pressed('#lookAir',bend);
      const ref=ObserverMath.frame(o.lat,o.lon,time,true);
      const lift=ref.ofDate(ref.lst+90,0).alt;
      notice(bend?tr("Horizon correction +")+(lift*60).toFixed(1)+'′':tr("Geometric altitudes without refraction"));refresh();
    };
    $('#lookClouds').onclick=()=>{clouds=!clouds;pressed('#lookClouds',clouds);refresh()};
    $('#lookConditions').onclick=()=>showPanel('weather');
    $('#toPrague').onclick=()=>{o.lat=50.08696;o.lon=14.42076;refresh()};
    $('#clockHelp').onclick=()=>showPanel('orloj');
    $('#alignGears').onclick=()=>{align();notice(tr("Hands aligned with the sky for the selected time"))};
    $('#gears').onchange=refresh;
    const span=()=>{const [a,b]=touch.values();return Math.hypot(a.x-b.x,a.y-b.y)||1};
    canvas.onpointerdown=e=>{
      if(active){closePanel(false);return}
      if(modeName==='clock')return;
      canvas.setPointerCapture(e.pointerId);touch.set(e.pointerId,{x:e.clientX,y:e.clientY});
      pan=touch.size===1?{x:e.clientX,y:e.clientY,yaw,pitch,moved:false}:null;
      if(touch.size===2)zoomAnchor=span();
    };
    canvas.onpointermove=e=>{
      if(!touch.has(e.pointerId))return;
      touch.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(touch.size===2&&modeName==='ground'){const next=span();zoomSight(zoomAnchor/next);zoomAnchor=next;return}
      if(!pan)return;
      const x=e.clientX-pan.x,y=e.clientY-pan.y;
      if(Math.hypot(x,y)>5)pan.moved=true;
      if(!pan.moved)return;
      if(modeName==='dome'){
        yaw=pan.yaw+Math.atan2(pan.x-cx,pan.y-cy)-Math.atan2(e.clientX-cx,e.clientY-cy);
      }else{
        yaw=pan.yaw-x/focal;pitch=clamp(pan.pitch+y/focal,-.25,1.569);
      }
      refresh();
    };
    canvas.onpointerup=e=>{
      touch.delete(e.pointerId);
      if(!pan||pan.moved)return;
      pan=null;
      let distance=e.pointerType==='touch'?21:13,target;
      for(const b of visible){
        const d=Math.hypot(e.clientX-b.x,e.clientY-b.y);
        if(d<distance){target=b;distance=d}
      }
      if(target)telescope(target.p);
      else if(modeName==='dome'){
        const d=Math.hypot(e.clientX-cx,e.clientY-cy);
        const r=shared()?Math.atan2(d,focal)/1.569:d/(radius*.89);
        if(r<=1){yaw+=Math.atan2(e.clientX-cx,e.clientY-cy);pitch=(1-r)*1.569;setView('ground')}
      }
    };
    canvas.onlostpointercapture=e=>{touch.delete(e.pointerId);pan=null};
    canvas.onwheel=e=>{e.preventDefault();zoomSight(Math.exp(clamp(e.deltaY,-180,180)*.0019))};
    window.addEventListener('resize',()=>{if(activeView())measure()});
  }
  function help(){
    return ("<p>"+tr("The golden hand turns once per solar day. The horizon divides the dial into day and night zones. The zodiac ring turns slightly faster than the Sun.")+"</p>")+
      ("<h3>"+tr("Comparing clock rates")+"</h3>"+"<p>"+tr("Choose a date, align the hands, then advance the clock by a few months. Δ Moon shows the difference between the hour angles of the mechanical hand and the calculated Moon position.")+"</p>")+
      ("<p>"+tr("Before 1866, the Sun, zodiac and Moon wheels had 366, 365 and 379 teeth respectively. The lunar hand gearing changed in 1866. The Moon sphere rotates independently. The earlier mechanism is reconstructed with a 12-to-13 ratio. In the later version, the wheel advances two of its 57 teeth per revolution of the lunar hand.")+"</p>")+
      ("<p>"+tr("Ephemeris mode shows calculated positions. The dial markings adjust to latitude. Select Prague to observe from Old Town Square.")+"</p>")+
      ("<p>"+"<a href=\"https://www.orloj.eu/download/clanky/VyvojPodobyAstrolabuPrazskehoOrloje_skala.pdf\" target=\"_blank\" rel=\"noopener\">"+tr("Dial before restoration")+"</a>"+" · "+"<a href=\"https://www.orloj.eu/cs/orloj_jici.htm\" target=\"_blank\" rel=\"noopener\">"+tr("Mechanism")+"</a>"+"</p>");
  }
  function selectStar(p){
    if(!activeView()||!p)return;
    chosen=Starlight.byHip.get(p.hip);
    refresh();
  }
  return {active:activeView,flat,detached,seaVisible,bind,draw,exit,open,key,help,selectStar,refresh,
    prepare,step,recover,adjusting:()=>adjusting,restoreLens,follow,releaseScope,acquired,visible,capture};
})();
