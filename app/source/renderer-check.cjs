'use strict';
// Optional local Playwright check. Requires Chromium with WebGL2 and
// WEBGL_lose_context. Each renderer gets a fresh mobile browser context.
const {chromium}=require('playwright'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),origin='http://127.0.0.1';

async function sample(page,mode,home=false){
  await page.waitForFunction(home=>{
    const tiles=atlas.status();
    return ready&&!dirty&&!activeDraw&&!settling&&!cameraMoving()&&
      cam.zoom===(home?1:.067)&&tiles.loaded+tiles.errors===tiles.total;
  },home);
  const frame=await page.evaluate(()=>{
    // Sample the visible canvas synchronously. A non-preserved GL buffer
    // may already be empty by the next frame, especially in sync mode.
    const target=document.createElement('canvas');
    target.width=80;target.height=160;
    const ctx=target.getContext('2d',{willReadFrequently:true});
    render();
    ctx.drawImage(earth,0,0,80,160);
    const gl=gpu&&sceneCanvas.getContext('webgl2');
    return {gpu,three:typeof THREE!=='undefined'&&THREE.REVISION,gl:!!gl&&gl.getError()===gl.NO_ERROR,
      visible:earth===document.querySelector('#earth'),flat:!!earth.getContext('2d'),
      detached:sceneCanvas!==earth,errors:atlas.status().errors,
      pixels:Array.from(ctx.getImageData(0,0,80,160).data)};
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
  return rgb;
}
const difference=(a,b)=>a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/a.length;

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
    await page.goto(origin+'/index.html?lang=en'+flag+'#hive');
    await page.waitForFunction(()=>typeof ready!=='undefined'&&ready);
    await page.evaluate(()=>{play(false);o.live=false;meteo.auto(false);o.wind=0;elapsed=mistClock=cloudShift=0;dirty=true});
    const hive=await sample(page,mode);
    assert(rock,mode+' missing rock texture');
    await page.tap('#worldHome');
    const home=await sample(page,mode,true);
    assert(difference(hive,home)>5,mode+' Earth view did not change');
    if(mode==='canvas'){
      const lose=()=>page.evaluate(()=>{
        const id=startupId;
        sceneCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
        return id;
      });
      const id=await lose();
      await page.waitForFunction(old=>startupId>old&&ready, id);
      await sample(page,'canvas',true);
      assert(await page.evaluate(()=>renderer.compact));
      // Repeated loss must not loop. The fallback can explicitly retry.
      await lose();
      await page.waitForFunction(()=>ready&&!gpu);
      await sample(page,'cpu',true);
      await page.tap('[data-panel="settings"]');
      await page.tap('[data-do="retry3d"]');
      await page.waitForFunction(()=>ready&&gpu);
      await sample(page,'canvas',true);
    }
    assert.deepEqual(errors,[]);
    return {hive,home};
  }finally{await page.context().close()}
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const reference=await check(browser,'default');
    for(const mode of ['sync','canvas']){
      const result=await check(browser,mode);
      for(const scene of ['hive','home']){
        const error=difference(reference[scene],result[scene]);
        console.log(mode,scene,'mean RGB difference',error.toFixed(3));
        assert(error<2,mode+' '+scene+' differs from default WebGL');
      }
    }
    await check(browser,'cpu');
    console.log('OK — mobile GPU presentations, CPU fallback and context loss');
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
