'use strict';
// Hardware WebGL altitude sweep. Run with Node and Playwright installed.
// Metres above the local surface. Includes eye level when FROM=0.
// FROM=0 TO=22000 FRAMES=12 WIDTH=1280 HEIGHT=720 node app/source/altitude-profile.cjs
// Each JSON line measures frame submissions at one altitude above Kyiv.
// The camera orbits at 48 degrees, including at eye level. Use flight-profile.cjs
// --descent for the actual street lens. entryMs includes warm-up. CPU fields
// cover the pose solver and draw call separately. No forced GPU waits.
// Keep benchmark output outside the checkout.
const {chromium}=require('playwright');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const {FROM=0,TO=22000,FRAMES=12,WIDTH=1280,HEIGHT=720}=process.env;
const viewport={width:Number(WIDTH),height:Number(HEIGHT)};

async function measure({from,to,count}){
  play(false);
  setTime(Date.UTC(2026,5,11,9,30));
  const gl=sceneCanvas.getContext('webgl2');
  if(!gpu||!gl||reduced)throw Error('Requires WebGL 2 with motion enabled');
  const device=gl.getExtension('WEBGL_debug_renderer_info');
  const info=device&&gl.getParameter(device.UNMASKED_RENDERER_WEBGL);
  if(!info||/swiftshader|llvmpipe|software/i.test(info))throw Error('Hardware renderer required');
  const [tx,ty]=Carto.xy(50.44652011731806,30.550112767814426);
  const tilt=48,heading=Carto.forward(50.44652011731806,30.550112767814426);
  const limit=centralView({tx,ty,tilt,yaw:heading,zoom:minZoom()}).flight.alt*2e7;
  if(to>limit)throw Error('Outside the camera range '+limit);
  console.log('GPU',info,'height limit',Math.floor(limit));
  // Exercise the real frame queue at the selected resolution and fixed clock.
  // Change yaw in both directions. Re-solve each view so that the eye stays
  // at the requested height even when the terrain under it moves.
  streetLens=null;
  const draw=paintScene,next=()=>new Promise(requestAnimationFrame);
  let frame=0,altitude=1.8,busy=false,poseMs=0;
  const buffer=[];
  followCamera=()=>{
    const start=performance.now();
    const yaw=heading+14*Math.sin(.28*frame);
    const pose={tx,ty,tilt,yaw,zoom:maxZoom()};
    let low=minZoom();
    if(altitude>1.8)for(let i=0;i<(altitude>1e6?50:34);i++){
      const zoom=Math.sqrt(low*pose.zoom);
      if(centralView({...pose,zoom}).flight.alt*2e7>altitude)low=zoom;
      else pose.zoom=zoom;
    }
    cam=pose;goal={...pose};dirty=true;
    poseMs=performance.now()-start;
  };
  paintScene=(view,...args)=>{
    const start=performance.now();
    draw(view,...args);
    if(!busy)return;
    if(!view.flight||!Number.isFinite(view.flight.alt))throw Error('Missing camera altitude');
    // Keep every submitted frame, including a change of DEM under the
    // camera. Outside warm-up an off-target frame invalidates the run.
    buffer.push({start,poseMs,ms:performance.now()-start,h:view.flight.alt*2e7,
      width:gl.drawingBufferWidth,height:gl.drawingBufferHeight});
    frame++;
  };
  o.spin=1;
  for(let target=from;target<=to;target+=100){
    altitude=target||1.8;
    frame=0;buffer.length=0;
    const began=performance.now();
    busy=true;
    const warm=target===from?6:1;
    while(buffer.length<warm+count+1){
      await next();
      if(performance.now()-began>30000||gl.isContextLost())throw Error('Stalled at '+target);
    }
    busy=false;
    const samples=buffer.slice(warm);
    const size=samples.every(s=>s.width===innerWidth&&s.height===innerHeight);
    const error=Math.max(...samples.map(s=>Math.abs(s.h-altitude)));
    if(!size||error>.1||gl.getError())throw Error('Invalid sample '+JSON.stringify({target,error,sample:samples[0]}));
    const intervals=samples.slice(1).map((s,i)=>s.start-samples[i].start).sort((a,b)=>a-b);
    const n=intervals.length;
    const fps=1000*n/(samples[n].start-samples[0].start);
    const stats=renderer.cityStats();
    const round=x=>Math.round(x*100)/100;
    console.log('ALT',JSON.stringify({altitude,n,width:innerWidth,height:innerHeight,submissionFps:round(fps),
      entryMs:round(samples[0].start-began),heightError:round(error),p95:round(intervals[Math.ceil(.95*n)-1]),peak:round(intervals[n-1]),
      late:intervals.filter(t=>t>1000/30).length,trees:stats.trees,tiles:stats.ready,
      poseMs:round(samples.reduce((sum,s)=>sum+s.poseMs,0)/samples.length),
      drawMs:round(samples.reduce((sum,s)=>sum+s.ms,0)/samples.length)}));
  }
  o.spin=0;
}

async function run(){
  const cfg={from:Number(FROM),to:Number(TO),count:Number(FRAMES)};
  if(!Object.values(cfg).every(Number.isSafeInteger)||cfg.from<0||cfg.to<cfg.from||
    cfg.from%100||cfg.to%100||cfg.count<3||cfg.count>600)throw Error('Invalid altitude or frame range');
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const page=await browser.newPage({viewport,deviceScaleFactor:1,reducedMotion:'no-preference',serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',m=>{
      const s=m.text();
      if(s.startsWith('GPU '))console.error(s);
      if(s.startsWith('ALT '))console.log(s.slice(4));
      if(/GL_INVALID|shader error|WebGL: INVALID|link failed/i.test(s))errors.push(s);
    });
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
      if(url.origin!=='http://127.0.0.1'||!file.startsWith(root+path.sep))return route.abort();
      return route.fulfill({path:file}).catch(()=>route.abort());
    });
    await page.addInitScript(()=>{
      localStorage.setItem('hivemap.onlineCities','off');
      localStorage.setItem('hivemap.onlineWeather','off');
    });
    await page.clock.setFixedTime(new Date('2026-06-11T09:30:00Z'));
    await page.goto('http://127.0.0.1/index.html?demo=1&lang=en#view=50.44652011731806,30.550112767814426,0,21,1.8,78,2026-06-11T09:30Z');
    await page.waitForFunction(()=>typeof ready!=='undefined'&&ready&&renderer.cityStats().ready===9&&
      foliageCache.get(sceneCanvas.getContext('webgl2'))?.models,null,{timeout:60000});
    await page.evaluate(measure,cfg);
    if(errors.length)throw Error(errors.join('\n'));
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
