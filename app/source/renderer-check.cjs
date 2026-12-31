'use strict';
// Optional local Playwright check. Requires Chromium with WebGL2 and
// WEBGL_lose_context. Each renderer gets a fresh mobile browser context.
const {chromium}=require('playwright'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),origin='http://127.0.0.1';

async function sample(page,mode,scene='hive'){
  await page.waitForFunction(scene=>{
    if(!ready||dirty||activeDraw||settling||cameraMoving())return false;
    if(scene==='rim')return cam.zoom===.224&&!renderer.hivePending();
    if(scene==='shelf')return !renderer.terrainLinks&&!refining&&!dem.loading()&&cam.zoom===115;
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
    const zoom=scene==='dome'?4.5:scene==='home'?1:.067;
    return Math.abs(cam.zoom-zoom)<1e-6&&tiles.loaded+tiles.errors===tiles.total;
  },scene);
  // Capture what was actually presented before render() refreshes the
  // drawing buffer. Stars, orbit lines and a bright Sun alone pass a
  // full-screen contrast check even when the map layer is transparent.
  if(scene==='dome'){
    const {width,height}=page.viewportSize();
    const clip={x:Math.round(width*.25),y:Math.round(height*.4),
      width:Math.round(width*.5),height:Math.round(height*.16)};
    const png=await page.screenshot({clip,scale:'css'});
    const coverage=await page.evaluate(async bytes=>{
      const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
      const {width,height}=bitmap,c=document.createElement('canvas');
      c.width=width;c.height=height;
      const ctx=c.getContext('2d');
      ctx.drawImage(bitmap,0,0);bitmap.close();
      const {data}=ctx.getImageData(0,0,width,height);
      let lit=0;
      for(let i=0;i<data.length;i+=4)if(data[i]+2*data[i+1]+data[i+2]>120)lit++;
      return lit/(width*height);
    },Array.from(png));
    assert(coverage>.35,mode+' missing surface in the presented frame: '+coverage);
  }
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
  if(scene==='dome'){
    let solid=0;
    for(let y=64;y<90;y++)for(let x=20;x<60;x++)
      if(frame.pixels[4*(80*y+x)+3]>=240)solid++;
    assert(solid>.9*40*26,mode+' transparent surface below the dome');
  }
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
    // Compare float and packed atmosphere targets at identical poses.
    if(mode==='sync')await page.addInitScript(()=>{
      const prototype=WebGL2RenderingContext.prototype,get=prototype.getExtension;
      prototype.getExtension=function(name){
        return name==='EXT_color_buffer_float'?null:get.call(this,name);
      };
    });
    // Match a device with 16 fragment texture slots. Keep float targets
    // available so the atmosphere can still resolve the integrated hit.
    if(mode==='canvas')await page.addInitScript(()=>{
      const prototype=WebGL2RenderingContext.prototype,get=prototype.getParameter;
      prototype.getParameter=function(key){
        return key===this.MAX_TEXTURE_IMAGE_UNITS?16:get.call(this,key);
      };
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
      assert(early.includes('earth')&&!early.some(name=>['flight','ground','detail','center','plain_center','rim','resolve','march','plain_march'].includes(name)),
        'Deep terrain must not block first map paint');
    }
    await page.evaluate(()=>{play(false);o.wind=0;elapsed=mistClock=cloudShift=o.airtime=0;dirty=true});
    const hive=await sample(page,mode);
    assert(rock,mode+' missing rock texture');
    let rim,shelf,mountains,coast;
    if(mode!=='cpu'){
      const glass=await page.evaluate(()=>Array.from(
        mapEngines.get(sceneCanvas.getContext('webgl2')).materials.values(),m=>m.name)
        .filter(name=>name==='shells'||name==='chart_caps'));
      assert.deepEqual(glass,['shells'],'Chart and hive must share one glass program');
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
    const previous=await page.evaluate(()=>{
      const previous=time;
      setTime(Date.UTC(2026,11,17,11,21,27));
      goal.yaw=12;goal.tilt=39;
      manualZoom(4.5/goal.zoom);
      return previous;
    });
    const dome=await sample(page,mode,'dome');
    await page.evaluate(t=>setTime(t),previous);
    if(mode!=='cpu'){
      // A single frame across the ice must resolve both halves through
      // the same depth and air. Compare it to the integrated paths below.
      await page.evaluate(()=>{
        Object.assign(goal,{zoom:115,tilt:41,yaw:32,tx:.93*Math.sin(.53),ty:.93*Math.cos(.53)});
        cam={...goal};dirty=true;
      });
      shelf=await sample(page,mode,'shelf');
      const sector=await page.evaluate(()=>{
        const gl=sceneCanvas.getContext('webgl2');
        const shared=!!gl.getExtension('EXT_color_buffer_float')&&navigator.deviceMemory>4&&
          gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)>16;
        const passes=[],restore=[];
        for(const m of mapEngines.get(gl).materials.values()){
          if(!['march','plain_march','center','plain_center','earth','detail','resolve'].includes(m.name))continue;
          const before=m.onBeforeRender;
          restore.push(()=>{m.onBeforeRender=before});
          m.onBeforeRender=function(...args){passes.push(m.name);return before.apply(this,args)};
        }
        try{render()}finally{for(const reset of restore)reset()}
        return {shared,passes};
      });
      if(sector.shared)assert.deepEqual(sector.passes,['march','center','earth','resolve']);
      else assert.deepEqual(sector.passes.filter(name=>name!=='resolve'),['detail']);
      await page.evaluate(()=>{
        const [tx,ty]=Carto.xy(45.844,6.89);
        Object.assign(goal,{tx,ty,tilt:24,yaw:Carto.forward(45.844,6.89)-111,zoom:46000});
        if(centralView(goal).flight.scale<3400)throw Error('Mountain pose is outside the ground detail range');
        cam={...goal};dirty=true;
      });
      mountains=await sample(page,mode,'mountains');
      const air=await page.evaluate(()=>{
        const gl=sceneCanvas.getContext('webgl2');
        const available=!!gl.getExtension('EXT_color_buffer_float');
        const shared=available&&navigator.deviceMemory>4&&gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)>16;
        // Count actual draws on a settled mountain frame. Counting linked
        // programs alone would miss a duplicate or absent ray pass.
        let traces=0;
        const restore=[];
        for(const pass of mapEngines.get(gl).materials.values()){
          if(!['march','plain_march'].includes(pass.name))continue;
          const saved=pass.onBeforeRender;
          pass.onBeforeRender=function(...args){traces++;return saved.apply(this,args)};
          restore.push(()=>{pass.onBeforeRender=saved});
        }
        try{render()}finally{for(const reset of restore)reset()}
        const bytes=renderer.groundStats().airBytes;
        const minimum=Math.ceil(gl.drawingBufferWidth/64)*Math.ceil(gl.drawingBufferHeight/64)*4096;
        return {available,shared,traces,bytes,minimum};
      });
      assert.equal(air.traces,Number(air.shared),mode+' unexpected terrain trace count');
      const bpp=air.shared?16:air.available?12:8;
      assert(air.bytes>=air.minimum*bpp&&air.bytes%(4096*bpp)===0,mode+' unexpected atmosphere path');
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
    return {hive,rim,home,dome,shelf,mountains,coast,street};
  }finally{await page.context().close()}
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const reference=await check(browser,'default');
    for(const mode of ['sync','canvas']){
      const result=await check(browser,mode);
      for(const scene of ['hive','rim','home','dome','shelf','mountains','coast','street']){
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
