'use strict';
// Optional browser benchmark. Only local app files are served. Measures
// renderer submissions during travel, not the display refresh or video FPS.
const {chromium}=require('playwright'),path=require('node:path');
const root=path.resolve(__dirname,'..');
async function fly(){
  const gl=sceneCanvas.getContext('webgl2');
  if(!gpu||!gl||reduced)throw Error('Requires WebGL2 and motion enabled');
  const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const dev=gl.getExtension('WEBGL_debug_renderer_info');
  const frames=[],passes={},pending=[];
  let active,previous=0,phase,stageStart=0,peakBytes=0;
  const probe={
    poll(){
      if(activeDraw&&phase){
        const t=performance.now();
        const area=cam.zoom<.84?'hive':v.flight.scale<120?'map':v.flight.D*2e7>6000?'land':'city';
        peakBytes=Math.max(peakBytes,renderer.cityStats().bytes+renderer.groundStats().bytes);
        frames.push({area,w:earth.width,h:earth.height,ms:previous?t-previous:t-stageStart});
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
      if(!ext||!activeDraw||!phase||pending.length>=72)return;
      const q=gl.createQuery();
      if(q){active=[q,frames.at(-1).area+'/'+name];gl.beginQuery(ext.TIME_ELAPSED_EXT,q)}
    },
    end(){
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
  play(false);setTime(Date.UTC(2026,8,26,10));o.live=false;
  goal.zoom=minZoom();cam={...goal};dirty=true;
  await new Promise(r=>setTimeout(r,1400));
  const [,,lat,lon]=CityGeo.samples.find(a=>a[0]==='prague');
  renderer.probe=probe;
  try{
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
}
function report({device,frames,passes,peakBytes,stats,readyMs}){
  const round=v=>Math.round(v*10)/10;
  const quantile=(values,p)=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
  console.log(device,'ready ms',round(readyMs),'peak tracked ground + city MiB',round(peakBytes/1048576));
  console.log(stats.ready,'tiles',stats.roads,'roads',stats.buildings,'buildings');
  for(const area of ['hive','map','land','city','total']){
    const part=frames.filter(f=>area==='total'||f.area===area);
    if(!part.length)throw Error('Missing stage '+area);
    const dt=part.map(f=>f.ms),sum=dt.reduce((a,b)=>a+b,0);
    console.log(area,part.length,'frames',round(1000*dt.length/sum),'fps',round(quantile(dt,.95)),'p95 ms',round(Math.max(...dt)),'max ms',round(quantile(part.map(f=>f.w*f.h/1000),.5)),'median kpx');
  }
  const timings=Object.entries(passes).map(([k,a])=>[k,round(quantile(a,.5))]);
  if(timings.length)console.log('GPU median ms',Object.fromEntries(timings.filter(([,ms])=>ms>0)));
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:720},reducedMotion:'no-preference',serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    page.on('console',m=>{if(/GL_INVALID|shader error|WebGL: INVALID|link failed/i.test(m.text()))errors.push(m.text())});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
      if(url.origin!=='http://127.0.0.1'||!file.startsWith(root+path.sep))return route.abort();
      return route.fulfill({path:file}).catch(()=>route.abort());
    });
    await page.goto('http://127.0.0.1/index.html?demo=1&lang=en#hive');
    await page.waitForFunction(()=>typeof ready!=='undefined'&&ready,null,{timeout:60000});
    const readyMs=await page.evaluate(()=>performance.now());
    const result=await page.evaluate(fly);
    result.readyMs=readyMs;
    if(errors.length)throw Error(errors.join('\n'));
    report(result);
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
