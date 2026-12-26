'use strict';
// node app/source/cinematic.cjs --check | --proof DIR | --film FILE.mp4 [shot ...]
// --live [shot ...] measures warmed, fixed-resolution submissions on the same paths.
// Forward flight stress routes: --film Pilot.mp4 midtown alpine, --live midtown alpine
// The Innsbruck river approach reads a local OpenFreeMap and Terrarium
// window from MAP_PREVIEW/terrain/city (3×3 centred on 14/8710/5744).
// HIVE_SSAA=2 renders four samples per output pixel for offline captures.
// Each clip is an uninterrupted path in the real renderer. The export clock
// is independent of GPU speed. Use flight-profile.cjs to measure live FPS.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const fps=24,flightFPS=30;
// Position keys are east, north and up in metres from the geographic anchor.
// Pan, pitch and horizontal FOV have their own timing, independent of speed.
const tour=[
  ['summits','14:15',45.83,6.86,7,[[0,0,4700],[325,400,4550],[670,890,4380],[990,1510,4250]],[48,-26,68],[29,-21,68],'air'],
  ['downtown','18:45',40.758,-73.9855,7,[[-155,-215,334],[-112,-148,301],[-54,-91,275],[24,-41,246]],[36,-38,72],[7,-31,72]],
  ['avenue','18:00',40.758,-73.9855,6,[[-28,-47,13],[-22,-37,12],[-16,-26,10],[-10,-16,9]],[23,-7,79],[32,4,79]],
  // Follow Broadway through Prince Street using the surveyed road axis.
  ['broadway','18:10',40.7242430,-73.9977865,7,[[12.7,17.1,1.66],[5.3,5.6,1.65],[-1.6,-5.1,1.64],[-8.9,-16.4,1.66]],[209,-3,79],[216,3,79]],
  ['mott','15:12',40.7230442,-73.9949101,6,[[3,12,1.71],[6.9,24,1.69],[10.5,35,1.68],[14.5,47,1.72]],[22,3,78],[11,8,78]],
  ['walk','12:41',50.44718881,30.53636760,7,[[-3,18.3,1.71],[.3,15.5,1.71],[3,13.1,1.71],[6,10.45,1.71]],[125,-4,76],[137,1,76],'foot'],
  ['soho','21:20',40.722,-73.9955,6,[[-130,22,127],[-87,52,137],[-44,73,143],[8,89,147]],[102,-33,64],[165,-48,64]],
  ['harbour','16:10',20,-38,7,[[13,-18,3.8],[5,-7,3.4],[-3,4,3.25],[-12,14,3.1]],[-45,-7,75],[-33,-4,75],'boat'],
  ['evening','16:48',50.0873,14.4211,7,[[-100,-31,55],[-60,-49,66],[-17,-57,78],[24,-47,89]],[68,-18,69],[3,-32,69]]
];
// The avenue axis follows the 14/4824/6157 street centreline. Stay
// inside the measured tile and keep the skyline in front of the camera.
const approaches=[
  ['innsbruck','12:35',47.2677793244,11.3895703125,20,1321.385,31.75609754,128,5.6,76],
  ['midtown','18:45',40.748328566,-73.996276599,26,1769.87,28.90826,128,4.2,76],
  ['alpine','13:25',45.8341667,6.8975,22,2210,44,235,14,76]
];
// Separate views along and beneath the same surveyed spans. Require the
// same local preview tiles and DEM as the valley approach.
const crossings=[
  ['under','12:35',47.27327649,11.39515042,8,[[-31,-60,3.8],[-15,-29,2.1],[-4,-7.7,1.58],[11,21,1.76]],[27.418,-3,76],[27.418,4,76],'boat'],
  ['walkway','12:35',47.27327649,11.39515042,8,[[-34,17.64,1.7],[-25,12.97,1.7],[-16,8.3,1.7],[-7,3.63,1.7]],[117.42,-6,80],[107.42,-4,80],'foot'],
  ['quay','12:35',47.26862466,11.39094204,8,[[-55,-57,8.8],[-31,-28,4.2],[-16,-12,1.65],[-9,-5,1.65]],[42,-4,78],[38,6,78],'boat'],
  ['roadway','12:35',47.26862466,11.39094204,8,[[-23,25,1.75],[-13,14,1.75],[-3,3.27,1.75],[10,-10.9,1.75]],[137,-5,80],[137,-1,80],'foot'],
  ['ridgewalk','12:35',47.27834463,11.39967531,8,[[-35,-36,8.8],[-26,-26,5.2],[-17,-16,3.45],[-9,-8,2.2]],[41,-6,78],[36,1,78],'boat']
];
const probes=[
  ...crossings,
  ['sand','15:12',23.59,13.46,1,[[0,0,2],[4,2,2]],[53,-30,73],[54,-30,73]],
  ['snow','13:25',46.537,8.05,1,[[0,0,7],[5,4,7]],[73,-38,70],[74,-38,70]],
  ['rim','10:00',-80,0,1,[[0,0,6],[1,1,6]],[0,-90,70],[0,-90,70],'map'],
  ['outer','10:00',90,0,1,[[0,0,.7],[0,0,.70001]],[0,-90,70],[0,-90,70],'map'],
  ['ring','10:00',90,0,1,[[0,0,1],[0,0,1.00001]],[0,-90,70],[0,-90,70],'map']
];
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const turn=(a,b)=>((b-a)%360+540)%360-180;
function railway(keys){
  // Centripetal knots tame turns at unevenly spaced waypoints. Sample arc
  // length once per shot, then invert it to travel at a predictable speed.
  const ends=[mix(keys[0],keys[1],-1),...keys,mix(keys.at(-1),keys.at(-2),-1)];
  const samples=[keys[0]],length=[0];
  for(let i=0;i<keys.length-1;i++){
    const [a,b,c,d]=ends.slice(i,i+4);
    const l=Math.sqrt(distance(a,b)),m=Math.sqrt(distance(b,c)),r=Math.sqrt(distance(c,d));
    assert(Math.min(l,m,r)>0,'Repeated control point');
    for(let j=1;j<=96;j++){
      const u=j/96,t=u*m;
      const mid=mix(b,c,u);
      const left=mix(mix(a,b,1+t/l),mid,(t+l)/(m+l));
      const right=mix(mid,mix(c,d,(t-m)/r),t/(m+r));
      const p=mix(left,right,u);
      length.push(length.at(-1)+distance(samples.at(-1),p));samples.push(p);
    }
  }
  return u=>{
    const s=length.at(-1)*u;
    let a=0,b=length.length-1;
    while(b-a>1){const mid=(a+b)>>1;if(length[mid]<s)a=mid;else b=mid}
    return mix(samples[a],samples[b],(s-length[a])/(length[b]-length[a]));
  };
}
function forward(shot,rate){
  const [id,utc,lat,lon,seconds,length,heading,peak,eye,field]=shot;
  const a=heading*Math.PI/180,n=seconds*rate;
  const start=Date.parse('2026-09-26T'+utc+'Z');
  const smooth=x=>x*x*(3-2*x);
  const ramp=x=>smooth(Math.max(0,Math.min(1,x)));
  return Array.from({length:n},(_,i)=>{
    const u=i/(n-1),t=i/rate,progress=.52*u+.48*smooth(u);
    const climb=ramp((u-.09)/.38),sink=ramp((u-.53)/.38);
    const height=eye+(peak-eye)*(climb-sink);
    const pitch=-2+6*ramp((u-.04)/.12)-10*ramp((u-.31)/.22)+4*ramp((u-.79)/.13);
    return {lat:lat+length*progress*Math.cos(a)/111320,
      lon:lon+length*progress*Math.sin(a)/(111320*Math.cos(lat*Math.PI/180)),
      heading,pitch,field,height,t,stamp:start+1000*t,kind:id};
  });
}
function sequence(shot,rate=fps){
  if(approaches.includes(shot))return forward(shot,rate);
  const [id,utc,lat,lon,seconds,points,from,to,kind]=shot;
  const rail=railway(points),frames=seconds*rate,angle=turn(from[0],to[0]);
  const start=Date.parse('2026-09-26T'+utc+'Z');
  return Array.from({length:frames},(_,i)=>{
    const u=i/(frames-1),t=i/rate,w=u*u*(3-2*u);
    // Keep forward momentum at the cut. Only acceleration and the pan
    // settle, instead of lurching to a stop before every new landmark.
    const [east,north,z]=rail(.8*u+.2*w);
    const sway=kind==='boat'?.13*Math.sin(t*1.72)+.05*Math.cos(t*2.35):kind==='foot'?.016*Math.sin(t*10.4):0;
    const [,pitch,field]=mix(from,to,w);
    return {lat:lat+north/111320,lon:lon+east/(111320*Math.cos(lat*Math.PI/180)),height:z+sway,
      heading:from[0]+angle*w,pitch:pitch+sway*(kind==='boat'?1.8:0),field,kind,t,stamp:start+1000*t};
  });
}
function check(){
  assert.equal(turn(350,2),12);assert.equal(turn(8,350),-18);
  for(const shot of [...tour,...probes,...approaches]){
    const approach=approaches.includes(shot);
    const seq=sequence(shot,approach?flightFPS:fps),steps=[];
    if(approach){
      const [,,,,seconds,,heading,peak,eye,field]=shot;
      assert.equal(seq.length,seconds*flightFPS);
      assert.equal(seq[0].height,eye);
      assert.equal(seq.at(-1).height,eye);
      assert.equal(seq[Math.floor(seq.length/2)].height,peak);
      assert(seq.every(p=>p.heading===heading&&p.field===field&&Math.abs(p.pitch)<=6));
    }
    for(const [i,p] of seq.entries()){
      assert(Number.isFinite(p.lat+p.lon+p.heading+p.pitch+p.height+p.stamp+p.field));
      if(!i)continue;
      const q=seq[i-1];
      assert(Math.abs(p.heading-q.heading)<1);
      const step=Math.hypot((p.lat-q.lat)*111320,(p.lon-q.lon)*111320*Math.cos(p.lat*Math.PI/180),p.height-q.height);
      if(approach){
        const east=(p.lon-q.lon)*Math.cos(shot[2]*Math.PI/180);
        const bearing=Math.atan2(east,p.lat-q.lat)*180/Math.PI;
        assert(Math.abs(turn(bearing,p.heading))<.001);
        assert(i<seq.length/2?p.height>=q.height:p.height<=q.height);
        assert(Math.abs(p.pitch-q.pitch)<.13);
      }
      assert(step>0);steps.push(step);
    }
    // The approach accelerates on takeoff and flares on landing.
    const maxRatio=approach?2.45:1.55;
    assert(Math.max(...steps)<maxRatio*Math.min(...steps),shot[0]);
  }
}
// Executed inside a private browser context, never shipped in the app.
function setup(scale){
  if(!gpu||!presentation)throw Error('WebGL 2 and Canvas presentation are required');
  play(false);centralMap();cancelAnimationFrame(tickFrame);tickFrame=0;
  clearTimeout(settle);settling=activeDraw=playbackDraw=false;
  Object.assign(o,{quality:1,names:false,borders:false,streetNames:false,labels:false,orbits:false,marker:false,
    grid:false,polarNames:false,realmLabels:false,clouds:9,spin:0,hive:false});
  resolution(true);
  const film=document.createElement('canvas'),gl=sceneCanvas.getContext('webgl2');
  film.width=earth.width;film.height=earth.height;
  if(film.width!==innerWidth*scale||film.height!==innerHeight*scale)throw Error('Unexpected capture resolution');
  const ctx=film.getContext('2d',{alpha:false});
  // Resolve only after compositing the sky, scene and foreground. The
  // optional 2× raster stays out of playback and timing measurements.
  const output=scale===1?film:document.createElement('canvas');
  if(output!==film){output.width=innerWidth;output.height=innerHeight}
  const resolve=output===film?null:output.getContext('2d',{alpha:false});
  window.drawShot=(p,begin=false,save='')=>{
    if(!gpu||gl.isContextLost())throw Error('Context lost');
    if(tickFrame){cancelAnimationFrame(tickFrame);tickFrame=0}
    const {lat,lon,height,heading,pitch,field,kind,t,stamp}=p;
    const map=kind==='map',air=kind==='air';
    if(begin){
      if(!map&&!air&&!streetPose([lat,lon,heading,pitch,height,field].join(',')))throw Error('Bad view');
      o.borders=o.streetNames=o.labels=o.orbits=o.marker=o.hive=false;
      o.outer=map&&height<1;
      o.shading=!map;o.clouds=map?0:air?18:6;
      setSpeed(1);
    }
    if(air||map){
      streetLens=null;
      const [tx,ty]=Carto.xy(lat,lon);
      Object.assign(goal,{tx,ty,tilt:-pitch,zoom:map?height:maxZoom(),yaw:Carto.forward(lat,lon)-heading});
      if(air){
        let lo=1;
        for(let j=0;j<28;j++){
          const zoom=Math.sqrt(lo*goal.zoom);
          if(centralView({...goal,zoom}).flight.alt*MODEL_RADIUS_KM*1000>height)lo=zoom;else goal.zoom=zoom;
        }
      }
    }else{
      streetTarget(lat,lon,heading);
      Object.assign(streetLens,{lat,lon,height,heading,pitch,field});
    }
    cam={...goal};
    setTime(stamp);elapsed=mistClock=4+t;cloudShift=.12+t/432000;o.airtime=831+t;
    render();
    if(save){
      ctx.fillStyle='#061325';ctx.fillRect(0,0,film.width,film.height);
      if(map||air)ctx.drawImage(stars,0,0,film.width,film.height);
      ctx.drawImage(earth,0,0,film.width,film.height);
      if(map)ctx.drawImage(front,0,0,film.width,film.height);
      if(resolve)resolve.drawImage(film,0,0,output.width,output.height);
      const data=output.toDataURL(save,.97);
      if(data.length<1200)throw Error('Empty frame');
      return data.split(',')[1];
    }
  };
  const hardware=gl.getExtension('WEBGL_debug_renderer_info');
  return [film.width,film.height,gl.getParameter(hardware?.UNMASKED_RENDERER_WEBGL||gl.RENDERER)];
}
// Run in the browser without readbacks, encoding or a Playwright round trip
// per pose. A slow GPU can skip poses, but never slow down the route clock.
async function ride(seq){
  const start=performance.now(),end=seq.at(-1).t*1000,dt=[];
  const bySecond=new Uint32Array(Math.ceil(end/1000));
  let prev=start,peakBytes=0;
  for(;;){
    await new Promise(requestAnimationFrame);
    const now=performance.now();
    if(now-start>end+10000)throw Error('GPU queue failed to drain');
    if(renderer.busy?.())continue;
    const progress=Math.min(1,(now-start)/end);
    window.drawShot(seq[Math.round((seq.length-1)*progress)]);
    const at=performance.now();
    const second=Math.min(bySecond.length-1,Math.floor((at-start)/1000));
    if(!bySecond[second]++)peakBytes=Math.max(peakBytes,renderer.cityStats().bytes+renderer.groundStats().bytes);
    dt.push(at-prev);prev=at;
    if(progress===1)break;
  }
  const average=1000*dt.length/(prev-start);
  dt.sort((a,b)=>a-b);
  return {frames:dt.length,fps:+average.toFixed(1),p95ms:+dt[Math.ceil(.95*dt.length)-1].toFixed(1),
    maxMs:+dt.at(-1).toFixed(1),over50:dt.filter(x=>x>50).length,
    slowestSecond:1+bySecond.indexOf(Math.min(...bySecond)),minFrames:Math.min(...bySecond),
    trackedMiB:+(peakBytes/1048576).toFixed(1)};
}
// Advertise optional measured tiles to the isolated page without rebuilding
// the offline catalogue. No preview scripts or remote URLs are loaded.
function previewCityKeys(root){
  if(!root)return [];
  const dir=path.join(root,'terrain','city');
  if(!fs.existsSync(dir))return [];
  return fs.readdirSync(dir,{recursive:true}).map(f=>f.split(path.sep).join('/'))
    .filter(f=>/^(?:12\/\d+\/\d+\.png|14\/\d+\/\d+\.pbf\.gz)$/.test(f))
    .map(f=>f.split('.')[0]);
}
async function record(mode,out,...names){
  const film=mode==='--film',live=mode==='--live';
  if(live){if(out)names.unshift(out)}
  else{assert(film||mode==='--proof');assert(out&&!fs.existsSync(out),'Choose a new output path')}
  const shots=names.length?names.map(n=>[...tour,...probes,...approaches].find(s=>s[0]===n)):tour;
  assert(shots.every(Boolean),'Unknown route');
  const cadence=shots.some(s=>approaches.includes(s))?flightFPS:fps;
  const scale=Number(process.env.HIVE_SSAA||1);
  assert(scale===1||scale===2,'HIVE_SSAA must be 1 or 2');
  const width=Number(process.env.WIDTH||(scale===2?960:1152)),height=width*9/16;
  assert(width>=320&&width<=1920&&width%32===0);
  // Respect the same pixel budget as resize() for all three canvases.
  assert(width*height*scale**2<=2950000,'Use WIDTH <= 1120 for HIVE_SSAA=2');
  const root=path.resolve(__dirname,'..'),override=process.env.MAP_PREVIEW&&path.resolve(process.env.MAP_PREVIEW);
  const extra=previewCityKeys(override);
  const {chromium}=require('playwright');
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  let encoder,finish;
  try{
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:scale,serviceWorkers:'block'});
    const errors=[],sources=new Set();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(/error|warn/.test(m.type())&&!/readpixels/i.test(m.text()))console.warn(m.text().slice(-190))});
    await page.route('**/*',async r=>{
      const url=new URL(r.request().url()),rel=decodeURIComponent(url.pathname).slice(1);
      const file=path.resolve(root,rel);
      if(url.origin!=='http://127.0.0.1'||!file.startsWith(root+path.sep)){
        errors.push('Outbound request blocked');return r.abort();
      }
      if(rel==='city-packs.js'&&extra.length){
        const body=fs.readFileSync(file,'utf8')+'\nglobalThis.CITY_PACKS.push(...'+JSON.stringify(extra)+');';
        return r.fulfill({contentType:'text/javascript',body});
      }
      const preview=override&&rel.startsWith('terrain/')&&path.resolve(override,rel);
      if(preview&&preview.startsWith(override+path.sep)&&fs.existsSync(preview)){
        sources.add(rel);return r.fulfill({path:preview});
      }
      return r.fulfill({path:file}).catch(()=>r.abort());
    });
    await page.clock.setFixedTime(new Date('2026-09-26T14:00:00Z'));
    await page.addInitScript(()=>{
      localStorage.setItem('hivemap.onlineCities','off');
      localStorage.setItem('hivemap.onlineWeather','off');
    });
    await page.goto('http://127.0.0.1/index.html?demo=1&canvas=1&lang=en',{waitUntil:'domcontentloaded',timeout:85000});
    await page.waitForFunction(()=>typeof ready!=='undefined'&&ready,null,{timeout:85000});
    console.log('Render',await page.evaluate(setup,scale),'Output',width,height);
    if(film){
      encoder=spawn('ffmpeg',['-loglevel','error','-n','-f','image2pipe','-framerate',String(cadence),'-vcodec','mjpeg','-threads','1',
        '-i','pipe:0','-an','-c:v','libx264','-threads','1','-preset','veryfast','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',path.resolve(out)],
        {stdio:['pipe','ignore','inherit']});
      finish=once(encoder,'close');
      encoder.stdin.on('error',e=>errors.push(e.message));
    }else if(!live)fs.mkdirSync(out,{recursive:true});
    for(const shot of shots){
      const seq=sequence(shot,live?240:cadence),key=shot[0];
      const frames=film?seq.map((_,i)=>i):[0,Math.floor(seq.length/2),seq.length-1];
      await page.evaluate(p=>window.drawShot(p,true),seq[0]);
      const valley=key==='innsbruck'||crossings.includes(shot);
      if(valley)assert(await page.evaluate(()=>CityGeo.seeds.has('14/8710/5744')),
        'Innsbruck requires the measured city window in MAP_PREVIEW/terrain/city');
      const city=valley||key==='midtown'||tour.includes(shot)&&!['air','boat'].includes(shot.at(-1));
      for(let i=0;i<100;i++){
        await page.waitForTimeout(100);
        const info=await page.evaluate(p=>{window.drawShot(p);return renderer.cityStats()},seq[0]);
        if(i>=12&&(!city||info.ready===9)&&(!valley||info.dem&&
           await page.evaluate(()=>renderer.districts.current()?.horizon&&!dem.loading())))break;
      }
      const stats=await page.evaluate(()=>renderer.cityStats());
      console.log(key,stats.ready,stats.buildings);
      if(city)assert.equal(stats.ready,9,'City tiles are still loading');
      if(valley)assert(stats.dem&&!stats.demError&&stats.buildings>0&&!stats.errors,'Incomplete valley');
      if(crossings.includes(shot))assert(stats.bridges>0&&stats.bridgeBytes>0,'Missing river crossings');
      await page.waitForTimeout(430);
      if(live){
        console.log(key,'fixed resolution',await page.evaluate(ride,seq));
        assert.deepEqual(errors,[]);
      }else for(const i of frames){
        // Proof shots teleport by hundreds of metres. A film must keep the
        // skyline throughout the actual movement without waiting per pose.
        if(valley&&!film)await page.waitForFunction(p=>{
          window.drawShot(p);
          const view=renderer.districts.current();
          return view?.horizon&&!view.changing;
        },seq[i],{timeout:10000});
        const encoded=await page.evaluate(([p,mime])=>window.drawShot(p,false,mime),[seq[i],film?'image/jpeg':'image/png']);
        assert.deepEqual(errors,[]);
        if(valley)assert(await page.evaluate(()=>renderer.districts.current()?.horizon),'Missing ridge at '+i);
        const buffer=Buffer.from(encoded,'base64');
        if(film){
          await new Promise((ok,fail)=>encoder.stdin.write(buffer,e=>e?fail(e):ok()));
          if((i+1)%(cadence*5)===0)console.log(key,(i+1)/cadence,'s encoded');
        }
        else fs.writeFileSync(path.join(out,key+'-'+i+'.png'),buffer);
      }
      assert.equal(await page.evaluate(()=>sceneCanvas.getContext('webgl2').getError()),0);
    }
    if(encoder){encoder.stdin.end();assert.equal((await finish)[0],0)}
    console.log('Preview files',sources.size,[...sources].filter(s=>s.includes('/base/')).join(' '));
  }finally{
    if(encoder&&!encoder.stdin.writableEnded)encoder.stdin.destroy();
    await browser.close();
  }
}
if(require.main===module){
  check();
  if(process.argv[2]!=='--check')record(...process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1});
}
