'use strict';
// Optional browser benchmark. Only local app files are served. Measures
// renderer submissions during travel, not the display refresh or video FPS.
// --tour runs the Kyiv and hive circuit. HIVE_TOUR_VIDEO=1 records a
// separate visual check for either tour or descent in the OS temp directory.
// --movement measures turns, drags and stops on each layer. Add --short
// for one reversal on a smaller sample at 960 x 540 instead of 1280 x 720.
// --gestures drives trusted mouse and touch input from the default Earth
// view. --short rotates the gesture mix across layers at 960 x 540.
// --touch exercises the portrait layout, including parallel two-finger tilt.
// --descent starts in the hive and follows the first approach to Kyiv
// and street level. Use --short for 960x540 or --touch for portrait.
// --pan crosses district seams and tests a shallow drag over terrain.
// Add --touch for one finger in portrait mode.
const {chromium}=require('playwright'),path=require('node:path');
const root=path.resolve(__dirname,'..');
async function fly({tour,movement,short,gestures,portrait,panRoute,descent,timing}){
  const gl=sceneCanvas.getContext('webgl2');
  if(!gpu||!gl||reduced)throw Error('Requires WebGL2 and motion enabled');
  const ext=(!movement||timing)&&gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if(timing&&!ext)throw Error('GPU timing extension unavailable');
  const dev=gl.getExtension('WEBGL_debug_renderer_info');
  const frames=[],passes={},pending=[];
  let active,previous=0,phase,stageStart=0,peakBytes=0,pass,measure,trackedTile;
  const radius=MODEL_RADIUS_KM*1000;
  const checks={};
  function startQuery(id){
    if(!ext)return;
    const q=pending.length<72&&gl.createQuery();
    if(q){
      active=[q,id,v.flight.alt*radius];
      gl.beginQuery(ext.TIME_ELAPSED_EXT,q);
    }else if(timing)throw Error('Missing GPU sample for '+id);
  }
  const probe={
    poll(){
      if(movement&&!timing)return;
      if(!movement&&(tour||activeDraw)&&phase){
        const t=performance.now();
        const area=cam.zoom<.84?'hive':v.flight.scale<120?'map':v.flight.D*2e7>6000?'land':'city';
        const stats=renderer.cityStats();
        peakBytes=Math.max(peakBytes,stats.bytes+renderer.groundStats().bytes);
        const frame={area,w:earth.width,h:earth.height,ms:t-(previous||stageStart)};
        if(tour){
          frame.seconds=(t-stageStart)/1000;
          frame.alt=v.flight.alt*radius;
          frame.zoom=cam.zoom;
        }
        frames.push(frame);
        previous=t;
      }
      if(!ext)return;
      const invalid=gl.getParameter(ext.GPU_DISJOINT_EXT);
      if(timing&&invalid&&pending.length)throw Error('Disjoint GPU clock during descent');
      while(pending.length){
        const [q,id,alt]=pending[0];
        if(!invalid&&!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))break;
        if(!invalid){
          const ms=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
          (passes[id]??=[]).push(timing?{ms,alt}:ms);
        }
        gl.deleteQuery(q);pending.shift();
      }
    },
    begin(name){
      if(movement){
        if(phase&&name==='cavern')phase.cavern=true;
        if(phase&&timing)startQuery(phase.name+'/'+name);
        pass=name;return;
      }
      if(!phase||!tour&&!activeDraw)return;
      pass=name;
      if(tour&&name==='cavern'){
        const {seconds}=frames.at(-1),f=v.flight;
        const radius=Math.hypot(f.ex,f.ey)*f.ratio,height=(f.z+f.D*v.s)*f.ratio;
        if(radius>=6.6&&height<4.7)throw Error('Camera entered stone at '+seconds);
        if(cam.tilt<23.5&&radius>=6.6&&radius<9.5){
          if(seconds>26&&seconds<29)checks.rockExit=true;
          if(seconds>=29&&seconds<32)checks.rockEntry=true;
        }
        if(seconds>81&&Math.abs(cam.zoom-.067)<.002)checks.returned=true;
      }
      startQuery(frames.at(-1).area+'/'+name);
    },
    end(){
      if(active){gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push(active);active=null}
      if(movement){
        if(!phase||pass!=='antialias')return;
        // Timestamp the completed submission, including the first one
        // after an input. An idle clock tick is not a slow motion frame.
        const at=performance.now(),district=renderer.cityStats(),bytes=district.bytes+renderer.groundStats().bytes;
        if(phase.destination){
          const tiles=renderer.districts.tiles,tile=tiles.get(phase.destination);
          if(trackedTile&&trackedTile!==tile){
            if(trackedTile.born)phase.evictions++;
            else phase.cancelled++;
          }
          trackedTile=tile;
          phase.loaded=phase.keys.reduce((n,k)=>n+Number(!!tiles.get(k)?.born),0);
          if(phase.loaded!==9)phase.resident=null;
          else if(!phase.resident)phase.resident={ms:at-phase.start,alt:v.flight.alt*radius};
        }
        peakBytes=Math.max(peakBytes,bytes);
        const axis=measure?.();
        const prior=frames.at(-1);
        const moving=axis?phase.input>0&&axis.some((v,i)=>v!==(prior?.area===phase.name?prior.axis[i]:0)):activeDraw;
        frames.push({area:phase.name,at,ms:at-previous,w:earth.width,h:earth.height,
          bytes,yaw:cam.yaw,moving,axis,alt:v.flight.alt*radius});
        // A pointer held still can keep activeDraw set. Keep the entire
        // gap until a new pose actually reaches the renderer.
        if(!axis||moving)previous=at;
        return;
      }
      if(tour&&phase&&pass==='city'){
        const {seconds,alt}=frames.at(-1);
        const stats=renderer.cityStats();
        if(stats.buildings&&stats.roads&&stats.dem&&!stats.failed){
          if(seconds<3&&alt<100)checks.maidan=stats.buildings;
          if(seconds>45&&alt<3&&speed===1&&stats.street&&new Date(time).getUTCHours()>=20){
            const [lat,lon]=CityGeo.fromDisk(v.flight.ex,v.flight.ey);
            if(Math.abs(lat-50.44719)<.001&&Math.abs(lon-30.53637)<.001)checks.nightStreet=stats.buildings;
          }
        }
      }
      if(tour&&phase&&pass==='antialias')frames.at(-1).submission=performance.now()-previous;
    }
  };
  const wait=async (test,timeout=24000)=>{
    const limit=performance.now()+timeout;
    while(!test()){
      if(performance.now()>limit)throw Error('Flight stalled at zoom '+cam.zoom+' '+JSON.stringify(renderer.cityStats()));
      await new Promise(requestAnimationFrame);
    }
  };
  const stop=()=>!cameraMoving()&&!activeDraw&&!settling;
  play(false);
  renderer.probe=probe;
  try{
    if(tour||movement)return await circuit();
    setTime(Date.UTC(2026,8,26,10));
    goal.zoom=minZoom();cam={...goal};dirty=true;
    await new Promise(r=>setTimeout(r,1400));
    const [,,lat,lon]=CityGeo.samples.find(a=>a[0]==='prague');
    for(const action of [()=>cityVisit(lat,lon),cityWalk]){
      stageStart=performance.now();previous=0;phase=true;
      action();await wait(stop);phase=false;
      await wait(()=>renderer.cityStats().roads>0);
    }
    await wait(()=>renderer.cityStats().ready===9);
    await new Promise(r=>setTimeout(r,600));probe.poll();
    if(cam.zoom!==maxZoom()||!renderer.cityStats().buildings||gl.isContextLost())throw Error('Street did not render');
  }finally{
    delete renderer.probe;
    for(const [q] of pending)gl.deleteQuery(q);
  }
  return {device:dev&&gl.getParameter(dev.UNMASKED_RENDERER_WEBGL),frames,passes,peakBytes,stats:renderer.cityStats()};

  async function circuit(){
    const noon=Date.UTC(2026,11,17,12,41);
    setTime(noon);setSpeed(1);
    // City waypoints use metres above ground and compass headings. Solve
    // once with the actual projection, including the final street octave.
    function city(at,lat,lon,height,heading,tilt){
      const [tx,ty]=Carto.xy(lat,lon),yaw=Carto.forward(lat,lon)-heading;
      const pose={at,tx,ty,tilt,yaw,zoom:maxZoom()};
      let low=1;
      if(height>1.8)for(let i=0;i<30;i++){
        const z=Math.sqrt(low*pose.zoom);
        if(centralView({...pose,zoom:z}).flight.alt*radius>height)low=z;
        else pose.zoom=z;
      }
      return pose;
    }
    function map(at,zoom,tilt,yaw,lat=90,lon=0){
      const [tx,ty]=Carto.xy(lat,lon);
      return {at,tx,ty,zoom,tilt,yaw};
    }
    if(movement)return manoeuvres(city,map,steer);
    const path=[
      city(0,50.4501,30.5234,80,70,32),
      city(1.7,50.4505,30.5246,80,48,32),
      city(3.4,50.4499,30.5227,80,92,32),
      city(6,50.4501,30.5234,300,108,58),
      city(8,50.4513,30.533,300,75,60),
      city(10,50.4514,30.534,60,67,26),
      city(13,50.451,30.544,1450,81,48),
      map(20,2,43,-38,50.451,30.544),
      map(21,1,39,-12),
      map(22.5,.067,54,0),
      map(24,.224,44,12),
      map(26,.224,23,84),
      map(29,.067,23,84),
      map(32,.224,23,84),
      map(34,1,42,-12),
      map(36,9,67,12,51,16),
      map(37,13,64,16,50.437,30.50),
      city(44.5,50.437,30.50,440,53,48),
      city(46.5,50.442,30.518,1100,74,57),
      city(48.5,50.447,30.537,380,108,54),
      // Centre line of Hrushevskoho Street in the bundled Kyiv tile.
      city(50.5,50.44718881,30.53636760,65,130,32),
      city(53.5,50.44718881,30.53636760,1.8,130,5),
      city(55.5,50.44718881,30.53636760,1.8,155,5),
      map(65.5,11,68,0,50.44718881,30.53636760),
      map(68.5,18,90,0),
      map(72.5,18,90,155),
      map(75.5,10,75,38,51,16),
      map(79.5,1,39,-12),
      map(82.5,.067,54,0),
      map(84.5,.067,54,30)
    ];
    // Absolute targets prevent drift when a slow frame skips input samples.
    // Invert the normal drag projection and let the app ease the camera.
    function steer(p,q,u){
      const mix=(a,b)=>a+(b-a)*u;
      zoom(p.zoom*(q.zoom/p.zoom)**u/goal.zoom,null,null,true);
      turn(mix(p.yaw,q.yaw),mix(p.tilt,q.tilt));
      const {r,a,s}=centralView(goal),c=Math.cos(a),b=Math.sin(a);
      const x=goal.tx-mix(p.tx,q.tx),y=goal.ty-mix(p.ty,q.ty);
      pan(r*(x*c-y*b),r*s*(x*b+y*c));
    }
    steer(path[0],path[0],0);
    await wait(()=>stop()&&renderer.cityStats().ready===9);
    const stats=renderer.cityStats();
    await window.startTourMetrics();
    stageStart=performance.now();phase=true;play(true);
    let i=1;
    while(true){
      await new Promise(requestAnimationFrame);
      if(!gpu||gl.isContextLost())throw Error('WebGL lost during tour');
      const t=(performance.now()-stageStart)/1000;
      while(i<path.length-1&&t>=path[i].at)i++;
      const p=path[i-1],q=path[i];
      // Ramp for at most 750 ms at each end. Long zooms spend the
      // middle of the leg at a constant number of octaves per second.
      const duration=q.at-p.at,u=Math.min(1,(t-p.at)/duration),ramp=Math.min(.5,.75/duration);
      const pos=u<ramp?u*u/(2*ramp):u>1-ramp?1-ramp-(1-u)**2/(2*ramp):u-ramp*.5;
      steer(p,q,pos/(1-ramp));
      if(t>=24&&t<33&&speed!==3600)setSpeed(3600);
      if(t>=33&&speed!==1){setSpeed(1);setTime(noon+9*3600000)}
      if(t>=path.at(-1).at)break;
    }
    phase=false;play(false);
    await wait(stop);probe.poll();
    return {device:dev&&gl.getParameter(dev.UNMASKED_RENDERER_WEBGL),frames,passes,peakBytes,stats,checks};
  }

  async function manoeuvres(city,map,steer){
    const lat=50.44718881,lon=30.53636760;
    const neighbourhood=()=>[
      ['district',city(0,lat,lon,145,112,38)],
      ['street',city(0,lat,lon,1.8,130,5)]
    ];
    // Face north just west of each tile edge on the pan route. Even a
    // narrow portrait viewport crosses it in Kyiv and procedural London.
    const layers=descent?neighbourhood():panRoute?[
      ['kyiv',city(0,lat,CityGeo.geo(9582-.007,0)[1],145,0,38)],
      ['london',city(0,51.515,CityGeo.geo(8187-.007,0)[1],145,0,38)],
      ['shallow',map(0,8192,5,37,45.83,6.86)]
    ]:[
      ['hive',map(0,.067,39,12)],
      ['cells',map(0,.224,36,68)],
      ['map',map(0,1.8,53,-15,51,21)],
      ...(gestures||!short?[['top',map(0,10,90,0,50,24)]]:[]),
      ...(!short?[
        ['pole',map(0,18,77,32)],
        ['side',map(0,1,7,10)],
        ['clouds',city(0,45.83,6.86,23000,35,27)],
        ['mountains',city(0,45.83,6.86,1850,58,43)]
      ]:[]),
      ['land',city(0,47.02,30.43,650,126,37)],
      ...(!short?[
        ['coast',city(0,46.42,30.758,220,75,37)],
        // Cross the seam between a shore tile and a tile of open water.
        ['seam',city(0,46.42,30.78369140625,145,0,38)]
      ]:[]),
      ['water',city(0,46.42,30.8,22,121,18)],
      ...neighbourhood(),
      ['sky',null]
    ];
    const segments=[],leg=short?650:1100;
    const settled=()=>stop()&&!Lookout.adjusting()&&!dirty;
    const districtReady=()=>{
      const s=renderer.cityStats();
      return s.ready===9&&s.dem&&s.buildings&&s.roads&&!s.errors&&!s.demError&&!s.failed;
    };
    const begin=name=>{
      trackedTile=null;
      previous=performance.now();
      phase={name,start:previous,turns:[]};
      segments.push(phase);
    };
    const check=()=>{
      if(!gpu||gl.isContextLost())throw Error('WebGL lost during '+phase.name);
    };
    async function gesture(name,kind){
      begin(name+'/'+kind);
      const start={...cam},sky=name==='sky',field=streetLens?.field;
      const {r,a,s,flight}=centralView(start),pitch=start.tilt===90?-1:1;
      const shallow=name==='shallow',district=panRoute&&!shallow;
      let crossed=false,returned=false,lifted=false,shared;
      const scale=()=>100*Math.log(sky?streetLens.field/field:start.zoom/cam.zoom);
      // Positive on the outbound leg. Project the eye onto the original
      // drag direction, then check drift independently on both axes.
      if(shallow)measure=()=>{
        const f=v.flight;
        lifted||=cam.zoom!==start.zoom;
        return [r*s*((f.ex-flight.ex)*Math.sin(a)+(f.ey-flight.ey)*Math.cos(a))];
      };
      else if(district){
        const {tiles,current}=renderer.districts,{left,top}=current();
        const overlap=[...tiles.values()].filter(t=>t.x>left).map(t=>[t,t.slot,t.born]);
        shared=()=>overlap.filter(([t,slot,born])=>tiles.get(t.key)===t&&slot===t.slot&&born===t.born).length;
        measure=()=>{
          const grid=current(),f=v.flight;
          // At district range ox is the geographic eye relative to left.
          if(grid?.top===top){
            if(!phase.reverse&&grid.left===left+1&&grid.ox>=1)crossed=true;
            if(phase.reverse&&grid.left===left&&grid.ox<2)returned=true;
          }
          lifted||=cam.zoom!==start.zoom;
          return [r*((f.ex-flight.ex)*Math.cos(a)-(f.ey-flight.ey)*Math.sin(a))];
        };
      }else if(kind==='wheel'||sky&&kind==='pinch')measure=()=>[scale()];
      else if(kind==='pinch')measure=()=>[scale(),cam.yaw-start.yaw];
      else if(kind==='tilt')measure=()=>[pitch*(cam.tilt-start.tilt)];
      else if(kind==='right')measure=()=>[start.yaw-cam.yaw,pitch*(cam.tilt-start.tilt)];
      else if(sky)measure=()=>[cam.yaw-start.yaw];
      else measure=()=>[r*((start.tx-cam.tx)*Math.cos(a)-(start.ty-cam.ty)*Math.sin(a))];
      const element=sky?$('#localSky'):stage,event=kind==='wheel'?'wheel':'pointermove';
      const touch=kind==='finger'||kind==='pinch'||kind==='tilt';
      let back=false;
      function input(e){
        if(!e.isTrusted||event!=='wheel'&&(!e.buttons||e.pointerType!==(touch?'touch':'mouse')))return;
        if(!phase.input)previous=phase.input=performance.now();
        if(back&&!phase.reverse)phase.reverse=performance.now();
      }
      element.addEventListener(event,input,{passive:true});
      const first=frames.length;
      try{
        await window.driveGesture(kind,false,pitch,shallow);
        const deadline=performance.now()+2400;
        const outward=()=>phase.input&&frames.length>first&&frames.at(-1).axis.every(x=>x>1)&&
          (!panRoute||(shallow||crossed)&&frames.at(-1).axis[0]>(shallow?innerHeight:innerWidth)*.24);
        await wait(()=>performance.now()>deadline||outward());
        if(!outward())
          throw Error('Missing input or outward movement in '+phase.name);
        back=true;
        await window.driveGesture(kind,true,pitch,shallow);
        phase.release=performance.now();
        const limit=performance.now()+(panRoute?12000:3600);
        const done=()=>phase.reverse&&settled()&&!pointers.size&&(!district||districtReady());
        await wait(()=>performance.now()>limit||done());
        if(!done())throw Error('Gesture did not settle in '+phase.name);
        check();
        phase.rest=phase.end=performance.now();
        const samples=frames.slice(first);
        if(panRoute){
          const peak=Math.max(...samples.map(f=>f.axis[0]));
          const drift=r*Math.hypot(v.flight.ex-flight.ex,v.flight.ey-flight.ey);
          const out=samples.filter(f=>f.moving&&f.at<phase.reverse).length;
          const inbound=samples.filter((f,j)=>j&&f.at>=phase.reverse&&f.at<phase.release&&
            f.axis[0]<samples[j-1].axis[0]-.001).length;
          phase.pan={peak,drift,lifted,out,inbound};
          if(district)Object.assign(phase.pan,{shared:shared(),returned});
          if(district&&(!returned||phase.pan.shared!==6)||lifted||!(drift<=1)||Math.min(out,inbound)<4)
            throw Error('Invalid pan in '+phase.name+' '+JSON.stringify(phase.pan));
        }
        phase.delay=measure().map((_,k)=>{
          const hit=samples.find((f,j)=>j&&f.at>=phase.reverse&&f.axis[k]<samples[j-1].axis[k]-.001);
          const peak=Math.max(...samples.map(f=>f.axis[k]));
          if(!hit||Math.abs(samples.at(-1).axis[k])>peak*.4)
            throw Error('Missing reverse movement in '+phase.name+' axis '+k);
          return hit.at-phase.reverse;
        });
      }finally{
        measure=null;element.removeEventListener(event,input);
      }
    }
    if(descent){
      await wait(()=>!renderer.hivePending()&&stop(),36000);
      if(Math.abs(cam.zoom-.067)>.00001)throw Error('Missing hive departure');
    }
    const departure=performance.now();
    play(true);
    for(const [i,[name,p]] of layers.entries()){
      begin('to-'+name);
      const district=descent||panRoute&&name!=='shallow';
      if(p&&(district||['coast','district','street'].includes(name))){
        const [x,y]=CityGeo.tile(...CityGeo.fromDisk(p.tx,p.ty)).map(Math.floor);
        phase.keys=[];
        for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++)
          phase.keys.push('14/'+((i+16384)%16384)+'/'+j);
        phase.destination=phase.keys[4];
        phase.evictions=phase.cancelled=0;
      }
      if(p)steer(p,p,0);
      else{
        setTime(Date.UTC(2026,11,17,21));
        Lookout.open('ground',true);
        // The default night pitch sits below the roofs on this street.
        // Exercise the sky in the camera tour, while keeping the trusted
        // input benchmark at its original, reproducible starting pose.
        if(!gestures)for(let k=0;k<14;k++)Lookout.key({key:'ArrowUp',preventDefault(){}});
      }
      await wait(()=>settled()&&(!district||districtReady())&&(!p||p.zoom>=.84||!renderer.hivePending?.())&&
        (name!=='street'||renderer.cityStats().street&&renderer.cityStats().roads),name==='hive'?36000:24000);
      check();
      if(name==='hive'||name==='cells'){
        if(!phase.cavern||Math.abs(cam.zoom-p.zoom)>.00001)
          throw Error('Basin geometry missing or camera held at rim in '+name);
      }
      if(name==='street'&&(!renderer.cityStats().buildings||!renderer.cityStats().roads))
        throw Error('Missing Kyiv street geometry');
      if(!p&&!v.flight.street?.weight)throw Error('Missing observer lens');
      if(!p&&!gestures&&!(streetLens?.pitch>70))throw Error('Sky camera still below the rooftops');
      phase.end=performance.now();
      if(descent){
        if(!i&&!phase.cavern)throw Error('Missing hive geometry on departure');
        if(phase.loaded!==9||!(Math.hypot(v.flight.tx-p.tx,v.flight.ty-p.ty)*radius<1))
          throw Error('Missed Kyiv destination in '+name);
        if(name==='street'&&(cam.zoom!==maxZoom()||!(Math.abs(v.flight.alt*radius-1.8)<.01)))
          throw Error('Street height not reached');
        continue;
      }
      if(gestures){
        const mix=panRoute?[portrait?'finger':'left']:portrait?(p?['finger','pinch','tilt']:['finger','pinch']):
          short?(i%2?['finger','right','wheel']:['left','pinch']):
          ['left','finger','right','pinch','wheel'];
        for(const kind of mix)if(p||kind!=='right')await gesture(name,kind);
        continue;
      }

      begin(name);
      // Reconstruct absolute targets each RAF. A slow frame may skip
      // samples but cannot change the path or skip a turn entirely.
      const direction=i%2?-1:1,span=p?Math.min(150/centralView(p).r,.8):0;
      const aim=u=>({...p,tx:p.tx+u*span,ty:p.ty+u*span*(i%3-1)*.52,
        yaw:p.yaw+u*(24+i*2),tilt:p.tilt+Math.abs(u)*(p.tilt===90?-5:i%2?7:-5),
        zoom:Math.min(maxZoom(),p.zoom*2**(u*.46))});
      let u=0,steps=0;
      const key=key=>Lookout.key({key,preventDefault(){}});
      for(let j=0;j<(short?2:3);j++){
        const from=u,to=direction*(j%2?-1:1),sign=Math.sign(to-from);
        const at=performance.now();
        let reversed=false;
        if(!p)key(j%2?'-':'+');
        do{
          const progress=Math.min(1,(performance.now()-at)/leg);
          u=from+(to-from)*progress;
          const next=Math.round(u*6);
          if(j&&!reversed&&(p?u!==from:steps!==next)){
            phase.turns.push({at:performance.now(),sign});
            reversed=true;
          }
          if(p){
            const q=aim(u);
            steer(q,q,0);
          }else{
            while(steps!==next){
              const d=Math.sign(next-steps);
              key(d>0?'ArrowLeft':'ArrowRight');
              key(d>0?'ArrowUp':'ArrowDown');
              steps+=d;
            }
          }
          check();
          if(progress===1)break;
          await new Promise(requestAnimationFrame);
        }while(true);
      }
      phase.release=performance.now();
      await wait(settled);
      phase.rest=performance.now();
      await new Promise(r=>setTimeout(r,short?220:600));
      check();
      phase.end=performance.now();
    }
    phase=false;play(false);
    const seconds=(performance.now()-departure)/1000;
    if(timing)await wait(()=>{probe.poll();return !pending.length});
    return {device:dev&&gl.getParameter(dev.UNMASKED_RENDERER_WEBGL),frames,segments,peakBytes,
      departure:descent?departure:undefined,seconds,passes:timing?passes:undefined};
  }
}
function report({device,frames,passes,peakBytes,stats,readyMs,checks,cpuMs,segments,seconds,departure}){
  const round=v=>Math.round(v*10)/10;
  const quantile=(values,p)=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
  console.log(device,'ready ms',round(readyMs),'peak tracked ground + city MiB',round(peakBytes/1048576));
  if(segments){
    if(departure)console.log('Hive departure ms',round(departure),'street arrival ms',round(segments.at(-1).end));
    console.log('Movement',round(seconds),'s. Times in ms, renderer submissions only. Memory tracks ground + city.');
    for(const s of segments){
      const all=frames.filter(f=>f.area===s.name),part=all.filter(f=>f.moving);
      if(!part.length)throw Error('Missing motion samples for '+s.name);
      const dt=part.map(f=>f.ms),sum=dt.reduce((a,b)=>a+b,0);
      const sizes=part.slice().sort((a,b)=>a.w*a.h-b.w*b.h);
      const dims=[sizes[0],sizes[Math.floor(sizes.length/2)],sizes.at(-1)].map(f=>f.w+'x'+f.h);
      const peak=round(Math.max(...all.map(f=>f.bytes))/1048576);
      console.log(s.name,round(s.end-s.start),'ms',part.length,'frames',round(1000*part.length/sum),'fps',
        'p50/p95/peak',[quantile(dt,.5),quantile(dt,.95),Math.max(...dt)].map(round).join('/'),
        'gaps >50/>100',dt.filter(t=>t>50).length+'/'+dt.filter(t=>t>100).length,
        'min/median/max',dims.join('/'),'peak MiB',peak);
      if(departure){
        const worst=part.reduce((a,b)=>a.ms>b.ms?a:b);
        console.log('  Largest frame gap at',round(worst.alt),'m');
        if(passes)for(const [id,rows] of Object.entries(passes)){
          if(!id.startsWith(s.name+'/'))continue;
          const values=rows.map(r=>r.ms),peak=rows.reduce((a,b)=>a.ms>b.ms?a:b);
          console.log('  GPU',id,'samples',rows.length,'p50/p95/peak ms',
            [quantile(values,.5),quantile(values,.95),peak.ms].map(round).join('/'),'peak at',round(peak.alt),'m');
        }
      }
      if(s.destination)console.log('  Destination tile evictions',s.evictions,'cancellations',s.cancelled,
        'window',s.loaded+'/9',s.resident?'at '+round(s.resident.ms)+' ms, '+round(s.resident.alt)+' m':'');
      if(s.delay)console.log('  gesture reversal',s.delay.map(round).join('/'),'release to rest',round(s.rest-s.release));
      if(s.pan)console.log('  eye peak/drift px',round(s.pan.peak)+'/'+round(s.pan.drift),
        'reverse frames',s.pan.inbound,s.pan.shared?'shared tiles '+s.pan.shared+'/6, returned with 9 tiles and DEM':'');
      if(!s.turns.length)continue;
      const delays=s.turns.map(({at,sign},i)=>{
        // Require motion in the outgoing direction before measuring
        // reversal. Report dropped legs instead of a fictitious zero.
        const from=s.turns[i-1]?.at??s.start,until=s.turns[i+1]?.at??s.rest;
        const moving=(f,j)=>j>0&&Math.sign(f.yaw-all[j-1].yaw)===sign;
        if(!all.some((f,j)=>f.at>=from&&f.at<at&&j>0&&Math.sign(f.yaw-all[j-1].yaw)===-sign))return 'miss';
        const hit=all.find((f,j)=>f.at>=at&&f.at<until&&moving(f,j));
        return hit?round(hit.at-at):'miss';
      });
      const held=all.filter(f=>f.at>=s.rest);
      console.log('  yaw reversal',delays.join('/'),'release to rest',round(s.rest-s.release),
        'idle frames',held.length,'idle peak gap',held.length?round(Math.max(...held.map(f=>f.ms))):'n/a');
      if(delays.includes('miss'))throw Error('Missing reversal in '+s.name);
    }
    return;
  }
  console.log(checks?'Initial district':'Destination',stats.ready,'tiles',stats.roads,'roads',stats.buildings,'buildings');
  for(const area of ['hive','map','land','city','total']){
    const part=frames.filter(f=>area==='total'||f.area===area);
    if(!part.length)throw Error('Missing stage '+area);
    const dt=part.map(f=>f.ms),sum=dt.reduce((a,b)=>a+b,0);
    console.log(area,part.length,'frames',round(1000*dt.length/sum),'fps',round(quantile(dt,.95)),'p95 ms',round(Math.max(...dt)),'max ms',round(quantile(part.map(f=>f.w*f.h/1000),.5)),'median kpx');
    if(checks){
      const costs=part.map(f=>f.submission).filter(Number.isFinite);
      const worst=part.reduce((a,b)=>a.ms>b.ms?a:b);
      console.log('  Submission p95 ms',round(quantile(costs,.95)),'worst interval at',round(worst.seconds),'s',
        area==='city'||area==='land'?round(worst.alt)+' m':worst.zoom.toFixed(3)+'×');
    }
  }
  const timings=Object.entries(passes).map(([k,a])=>[k,round(quantile(a,.5))]);
  if(timings.length)console.log('GPU median ms',Object.fromEntries(timings.filter(([,ms])=>ms>0)));
  if(checks){
    console.log('Renderer main thread CPU ms',round(cpuMs),'tour checkpoints',checks);
    for(const key of ['maidan','rockExit','rockEntry','nightStreet','returned'])
      if(!checks[key])throw Error('Missing tour checkpoint '+key);
  }
}
// Dispatch through Chromium so hit testing, capture, pointer IDs, scroll
// prevention and touch coalescing go through the normal application path.
async function bindGestures(page,short,panRoute){
  const cdp=await page.context().newCDPSession(page);
  const {width,height}=page.viewportSize(),x=width/2,y=height/2;
  const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  await page.exposeFunction('driveGesture',async(kind,back,pitch,shallow)=>{
    const n=shallow?24:panRoute?(short?32:64):short?8:16;
    const dx=shallow?0:panRoute?-Math.round(width*.32):84,dy=shallow?-Math.round(height*.32):0;
    const finger=kind==='finger',pair=kind==='pinch'||kind==='tilt',wheel=kind==='wheel';
    const button=kind==='right'?'right':'left';
    const points=u=>{
      if(finger)return [{id:1,x:x+dx*u,y:y+dy*u}];
      if(kind==='tilt')return [-1,1].map((s,id)=>({id:id+1,x:x+s*78,y:y+pitch*32*u}));
      const a=u*.27,r=78*(1-.23*u);
      return [-1,1].map((s,id)=>({id:id+1,x:x+s*r*Math.cos(a),y:y+s*r*Math.sin(a)}));
    };
    if(!back){
      if(finger||pair)await touch('touchStart',points(0));
      else{
        await page.mouse.move(x,y);
        if(!wheel)await page.mouse.down({button});
      }
    }
    for(let i=1;i<=n;i++){
      // At 5° the first upward burst projects beyond two viewport heights.
      // A local drag must keep its zoom even at that travel distance.
      const u=back?1-i/n:shallow?.65+.35*i/n:i/n;
      if(finger||pair)await touch('touchMove',points(u));
      else if(wheel)await page.mouse.wheel(0,(back?-1:1)*144/n);
      else await page.mouse.move(x+dx*u,y+(button==='right'?pitch*32:dy)*u);
      await new Promise(resolve=>setTimeout(resolve,16));
    }
    if(back){
      if(finger||pair)await touch('touchEnd',[]);
      else if(!wheel)await page.mouse.up({button});
    }
  });
}
async function run(){
  const tour=process.argv.includes('--tour');
  const portrait=process.argv.includes('--touch');
  const panRoute=process.argv.includes('--pan');
  const descent=process.argv.includes('--descent');
  const timing=process.argv.includes('--gpu');
  if(timing&&!descent)throw Error('Use --gpu with --descent');
  if(descent&&(panRoute||process.argv.includes('--gestures')||process.argv.includes('--movement')))
    throw Error('Use --descent separately from movement and gesture routes');
  const gestures=!descent&&(panRoute||portrait||process.argv.includes('--gestures'));
  const movement=descent||gestures||process.argv.includes('--movement'),short=movement&&process.argv.includes('--short');
  if(tour&&movement)throw Error('Use --tour separately from --descent, --movement, --gestures, --pan or --touch');
  const viewport=portrait?{width:391,height:802}:short?{width:960,height:540}:{width:1280,height:720};
  let recordVideo;
  if((tour||descent)&&process.env.HIVE_TOUR_VIDEO==='1'){
    const fs=require('node:fs'),tmp=fs.realpathSync(require('node:os').tmpdir());
    const repo=path.dirname(root);
    if(tmp===repo||tmp.startsWith(repo+path.sep))throw Error('Use a temp directory outside the repository');
    recordVideo={dir:fs.mkdtempSync(path.join(tmp,'hive-tour-')),size:viewport};
  }
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const page=await browser.newPage({viewport,hasTouch:gestures||portrait,isMobile:portrait,reducedMotion:'no-preference',serviceWorkers:'block',recordVideo});
    if(gestures)await bindGestures(page,short,panRoute);
    let cpu,start;
    if(tour){
      const cdp=await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      cpu=async()=>(await cdp.send('Performance.getMetrics')).metrics.find(m=>m.name==='ThreadTime').value;
      await page.exposeFunction('startTourMetrics',async()=>{start=await cpu()});
    }
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    page.on('console',m=>{if(/GL_INVALID|shader error|WebGL: INVALID|link failed/i.test(m.text()))errors.push(m.text())});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
      if(url.origin!=='http://127.0.0.1'||!file.startsWith(root+path.sep))return route.abort();
      return route.fulfill({path:file}).catch(()=>route.abort());
    });
    await page.addInitScript(()=>{
      localStorage.setItem('hivemap.onlineCities','off');
      localStorage.setItem('hivemap.onlineWeather','off');
    });
    await page.goto('http://127.0.0.1/index.html?demo=1&lang=en#'+(tour?'city-kyiv':gestures?'':'hive'));
    await page.waitForFunction(()=>typeof ready!=='undefined'&&ready,null,{timeout:60000});
    const readyMs=await page.evaluate(()=>window.atlasStartup().readyMs);
    const result=await page.evaluate(fly,{tour,movement,short,gestures,portrait,panRoute,descent,timing});
    if(tour)result.cpuMs=1000*((await cpu())-start);
    result.readyMs=readyMs;
    if(recordVideo){
      const video=page.video();
      await page.close();
      console.log('Tour video',await video.path());
    }
    if(errors.length)throw Error(errors.join('\n'));
    report(result);
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
