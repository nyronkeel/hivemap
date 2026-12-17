'use strict';
// Optional browser benchmark. Only local app files are served. Measures
// renderer submissions during travel, not the display refresh or video FPS.
// --tour runs the Kyiv and hive circuit. HIVE_TOUR_VIDEO=1 records a
// separate visual check in the OS temp directory, outside the checkout.
const {chromium}=require('playwright'),path=require('node:path');
const root=path.resolve(__dirname,'..');
async function fly(tour){
  const gl=sceneCanvas.getContext('webgl2');
  if(!gpu||!gl||reduced)throw Error('Requires WebGL2 and motion enabled');
  const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const dev=gl.getExtension('WEBGL_debug_renderer_info');
  const frames=[],passes={},pending=[];
  let active,previous=0,phase,stageStart=0,peakBytes=0,pass;
  const radius=MODEL_RADIUS_KM*1000;
  const checks={};
  const probe={
    poll(){
      if((tour||activeDraw)&&phase){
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
      while(pending.length){
        const [q,id]=pending[0];
        if(!invalid&&!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))break;
        if(!invalid)(passes[id]??=[]).push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);
        gl.deleteQuery(q);pending.shift();
      }
    },
    begin(name){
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
      if(!ext||pending.length>=72)return;
      const q=gl.createQuery();
      if(q){active=[q,frames.at(-1).area+'/'+name];gl.beginQuery(ext.TIME_ELAPSED_EXT,q)}
    },
    end(){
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
      if(active){gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push(active);active=null}
    }
  };
  const wait=async test=>{
    const limit=performance.now()+24000;
    while(!test()){
      if(performance.now()>limit)throw Error('Flight stalled at zoom '+cam.zoom+' '+JSON.stringify(renderer.cityStats()));
      await new Promise(requestAnimationFrame);
    }
  };
  const stop=()=>!cameraMoving()&&!activeDraw&&!settling;
  play(false);o.live=false;
  renderer.probe=probe;
  try{
    if(tour)return await circuit();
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
      zoom(p.zoom*(q.zoom/p.zoom)**u/goal.zoom);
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
}
function report({device,frames,passes,peakBytes,stats,readyMs,checks,cpuMs}){
  const round=v=>Math.round(v*10)/10;
  const quantile=(values,p)=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
  console.log(device,'ready ms',round(readyMs),'peak tracked ground + city MiB',round(peakBytes/1048576));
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
async function run(){
  const tour=process.argv.includes('--tour');
  let recordVideo;
  if(tour&&process.env.HIVE_TOUR_VIDEO==='1'){
    const fs=require('node:fs'),tmp=fs.realpathSync(require('node:os').tmpdir());
    const repo=path.dirname(root);
    if(tmp===repo||tmp.startsWith(repo+path.sep))throw Error('Use a temp directory outside the repository');
    recordVideo={dir:fs.mkdtempSync(path.join(tmp,'hive-tour-')),size:{width:1280,height:720}};
  }
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:720},reducedMotion:'no-preference',serviceWorkers:'block',recordVideo});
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
    await page.goto('http://127.0.0.1/index.html?demo=1&lang=en#'+(tour?'city-kyiv':'hive'));
    await page.waitForFunction(()=>typeof ready!=='undefined'&&ready,null,{timeout:60000});
    const readyMs=await page.evaluate(()=>performance.now());
    const result=await page.evaluate(fly,tour);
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
