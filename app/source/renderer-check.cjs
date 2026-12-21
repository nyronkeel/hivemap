'use strict';
// Optional local Playwright check. Requires Chromium with WebGL2 and
// WEBGL_lose_context. Each renderer gets a fresh mobile browser context.
const {chromium}=require('playwright'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),origin='http://127.0.0.1';

async function sample(page,mode,scene='hive'){
  await page.waitForFunction(scene=>{
    if(!ready||dirty||activeDraw||settling||cameraMoving())return false;
    if(scene==='rim')return cam.zoom===.224&&!renderer.hivePending();
    if(scene==='mountains'){
      const field=renderer.groundStats();
      return !dem.loading()&&!dem.failed()&&dem.sample(6.89,45.844,0)>.1&&field.ready;
    }
    if(scene==='coast'){
      const s=renderer.cityStats(),a=renderer.districts.current();
      return s.ready===9&&s.buildings>0&&s.roads>0&&a?.level===1&&!a.changing&&
        a.amount>0&&a.amount<1&&!dem.loading()&&renderer.groundStats().ready;
    }
    if(scene==='street'){
      const s=renderer.cityStats(),a=renderer.districts.current();
      // Geometry can be resident while the height, shadow and tile fades are still live.
      return s.street&&s.ready===9&&s.cars>0&&s.lamps>0&&v.flight.street?.weight===1&&
        a?.level===1&&a.horizon&&!a.changing;
    }
    if(scene==='hive'&&renderer.hivePending?.())return false;
    const tiles=atlas.status();
    return cam.zoom===(scene==='home'?1:.067)&&tiles.loaded+tiles.errors===tiles.total;
  },scene);
  const frame=await page.evaluate(()=>{
    // Sample the visible canvas synchronously. A non-preserved GL buffer
    // may already be empty by the next frame, especially in sync mode.
    const target=document.createElement('canvas');
    target.width=80;target.height=160;
    const ctx=target.getContext('2d',{willReadFrequently:true});
    render();
    ctx.drawImage(earth,0,0,80,160);
    const pixels=Array.from(ctx.getImageData(0,0,80,160).data);
    ctx.drawImage(front,0,0,80,160);
    const gl=gpu&&sceneCanvas.getContext('webgl2');
    return {gpu,three:typeof THREE!=='undefined'&&THREE.REVISION,gl:!!gl&&gl.getError()===gl.NO_ERROR,
      visible:earth===document.querySelector('#earth'),flat:!!earth.getContext('2d'),
      detached:sceneCanvas!==earth,errors:atlas.status().errors,
      pixels,composite:Array.from(ctx.getImageData(0,0,80,160).data)};
  });
  const gpu=mode!=='cpu';
  assert.equal(frame.gpu,gpu,mode+' renderer');
  assert.equal(frame.gl,gpu,mode+' GL context');
  if(gpu)assert(frame.three,'Three.js unavailable');
  assert(frame.visible&&!frame.errors,mode+' visible map and tiles');
  assert.equal(frame.flat,!gpu||mode==='canvas',mode+' presentation');
  assert.equal(frame.detached,mode==='canvas',mode+' scene canvas');
  const rgb=frame.pixels.filter((_,i)=>i%4!==3);
  assert(Math.max(...rgb)-Math.min(...rgb)>45,mode+' blank map');
  return {rgb,composite:frame.composite.filter((_,i)=>i%4!==3)};
}
const difference=(a,b,layer='rgb')=>a[layer].reduce((sum,v,i)=>sum+Math.abs(v-b[layer][i]),0)/a[layer].length;

async function checkGlow(page){
  const {lit,spill,scaled}=await page.evaluate(()=>{
    // Sample a close overhead pose with the shore crossing the viewport.
    // A scaled blur must not bleed onto the chart when composited.
    const view=centralView({zoom:6,tx:0,ty:0,yaw:25,tilt:90});
    const {width:w,height:h}=front;
    const overlay=layer(w,h),mask=layer(w,h);
    for(const c of [overlay,mask])beginOverlay(c,innerWidth,innerHeight);
    atmosphere(overlay,view,o,true);
    mask.fill(skyRing(view,o,1,0,1));
    const paint=overlay.getImageData(0,0,w,h).data;
    const land=mask.getImageData(0,0,w,h).data;
    let lit=0,spill=0;
    for(let i=3;i<paint.length;i+=4){
      if(paint[i]>8)lit++;
      if(paint[i]>8&&land[i]===255)spill++;
    }
    return {lit,spill,scaled:glowLayer?.canvas.width<w};
  });
  assert(scaled&&lit>100,'moving glow absent');
  assert.equal(spill,0,'glow leaked through the shore mask');
}

async function check(browser,mode){
  const page=await browser.newPage({viewport:{width:393,height:780},deviceScaleFactor:1.64,
    isMobile:true,hasTouch:true,locale:'en-US',reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  let rock=false;
  try{
    page.setDefaultTimeout(60000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(/GL_INVALID|WebGL: INVALID|link failed|shader error/i.test(m.text()))errors.push(m.text())});
    await page.context().route('**/*',route=>{
      const url=new URL(route.request().url()),file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
      if(url.origin!==origin||!file.startsWith(root+path.sep))return route.abort();
      return route.fulfill({path:file}).then(()=>{if(url.pathname==='/terrain/ledge.jpg')rock=true},()=>route.abort());
    });
    if(mode==='cpu')await page.addInitScript(()=>{
      const get=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        return type==='webgl2'?null:get.call(this,type,...args);
      };
    });
    await page.clock.setFixedTime(new Date('2026-12-17T11:27:57Z'));
    const flag=mode==='sync'||mode==='canvas'?'&'+mode+'=1':'';
    await page.addInitScript(()=>{
      localStorage.setItem('hivemap.onlineCities','off');
      localStorage.setItem('hivemap.onlineWeather','off');
    });
    await page.goto(origin+'/index.html?lang=en'+flag+'#hive');
    await page.waitForFunction(()=>typeof ready!=='undefined'&&ready);
    if(mode!=='cpu'){
      const early=await page.evaluate(()=>Array.from(
        mapEngines.get(sceneCanvas.getContext('webgl2')).materials.values(),m=>m.name));
      assert(early.includes('earth')&&!early.some(name=>['flight','ground','detail'].includes(name)),
        'Deep terrain must not block first map paint');
    }
    await page.evaluate(()=>{play(false);o.wind=0;elapsed=mistClock=cloudShift=o.airtime=0;dirty=true});
    const hive=await sample(page,mode);
    assert(rock,mode+' missing rock texture');
    let rim,mountains,coast;
    if(mode!=='cpu'){
      await page.evaluate(()=>{
        Object.assign(goal,{zoom:.224,tilt:23,yaw:68});
        cam={...goal};dirty=true;
      });
      rim=await sample(page,mode,'rim');
      assert(difference(rim,hive)>5,mode+' missing approach to the ice cells');
    }
    await page.tap('#worldHome');
    const home=await sample(page,mode,'home');
    if(mode==='default')await checkGlow(page);
    assert(difference(hive,home)>5,mode+' Earth view did not change');
    if(mode!=='cpu'){
      await page.evaluate(()=>{
        const [tx,ty]=Carto.xy(45.844,6.89);
        Object.assign(goal,{tx,ty,tilt:24,yaw:Carto.forward(45.844,6.89)-111,zoom:46000});
        if(centralView(goal).flight.scale<3400)throw Error('Mountain pose is outside the ground detail range');
        cam={...goal};dirty=true;
      });
      mountains=await sample(page,mode,'mountains');
      assert(difference(mountains,home)>5,mode+' missing mountain detail');
      await page.evaluate(()=>{
        const [tx,ty]=Carto.xy(46.42,30.758);
        Object.assign(goal,{tx,ty,tilt:37,yaw:Carto.forward(46.42,30.758)-75});
        // Compare both passes together midway through the handoff.
        let low=1,high=maxZoom();
        for(let i=0;i<28;i++){
          goal.zoom=Math.sqrt(low*high);
          if(centralView(goal).flight.D*2e7>3950)low=goal.zoom;
          else high=goal.zoom;
        }
        cam={...goal};dirty=true;
      });
      coast=await sample(page,mode,'coast');
      assert(difference(coast,mountains)>5,mode+' missing coastal district');
    }
    async function streetFrame(){
      assert(await page.evaluate(()=>streetPose('50.44718881,30.53636760,130,-4,1.8,78,2026-12-17T12:41Z')));
      const frame=await sample(page,mode,'street');
      assert(difference(frame,home)>5,mode+' missing street geometry');
      return frame;
    }
    // Compare the same resolution before context loss selects the compact recovery path.
    const street=mode==='cpu'?null:await streetFrame();
    if(mode==='canvas'){
      await page.tap('#resetView');
      await sample(page,'canvas','home');
      const lose=()=>page.evaluate(()=>{
        const id=startupId;
        sceneCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
        return id;
      });
      const id=await lose();
      await page.waitForFunction(old=>startupId>old&&ready, id);
      await sample(page,'canvas','home');
      assert(await page.evaluate(()=>renderer.compact));
      // Repeated loss must not loop. The fallback can explicitly retry.
      await lose();
      await page.waitForFunction(()=>ready&&!gpu);
      await sample(page,'cpu','home');
      await page.tap('[data-panel="settings"]');
      await page.tap('[data-do="retry3d"]');
      await page.waitForFunction(()=>ready&&gpu);
      await sample(page,'canvas','home');
      const recovered=await streetFrame();
      assert(difference(street,recovered)<2,'compact recovery changed the street');
    }
    assert.deepEqual(errors,[]);
    return {hive,rim,home,mountains,coast,street};
  }finally{await page.context().close()}
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const reference=await check(browser,'default');
    for(const mode of ['sync','canvas']){
      const result=await check(browser,mode);
      for(const scene of ['hive','rim','home','mountains','coast','street']){
        for(const layer of ['rgb','composite']){
          const error=difference(reference[scene],result[scene],layer);
          console.log(mode,scene,layer,'mean RGB difference',error.toFixed(3));
          assert(error<2,mode+' '+scene+' '+layer+' differs from default WebGL');
        }
      }
    }
    await check(browser,'cpu');
    console.log('OK — mobile GPU presentations, CPU fallback and context loss');
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
