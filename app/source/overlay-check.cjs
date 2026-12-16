'use strict';
// Regression for lost 2D transforms between frames, including a paused map.
const fs=require('node:fs'),assert=require('node:assert/strict');
const app=fs.readFileSync(__dirname+'/../app.js','utf8');
const read=name=>app.match(new RegExp('function '+name+'\\([^]*?\\n\\}'))[0];
assert.match(read('render'),/beginOverlay\(ctx,innerWidth,innerHeight\)/);
const {frame,fit}=Function(`
  const stars={},front={},ready=false,starfield=()=>{},resolution=()=>{};
  let innerWidth,innerHeight,devicePixelRatio,dpr,dirty;
  ${read('beginOverlay')}
  ${read('resize')}
  return {frame:beginOverlay,fit(w,h,density){
    innerWidth=w;innerHeight=h;devicePixelRatio=density;
    resize();
    return front;
  }};
`)();
const identity=[1,0,0,1,0,0];
let clears=0;
const ctx={
  resetTransform(){this.setTransform(...identity)},
  setTransform(...m){this.matrix=m},
  clearRect(...box){
    assert.deepEqual(this.matrix,identity);
    assert.deepEqual(box,[0,0,this.canvas.width,this.canvas.height]);
    clears++;
  }
};
for(const [w,h,dpr] of [[1508,738,2.5],[390,844,3],[1921,1081,1.25],[3770,1844,1],[1280,720,1]]){
  ctx.canvas=fit(w,h,dpr);
  const {width,height}=ctx.canvas;
  for(const initial of [identity,[.5,0,0,.5,90,-17],[width/w,0,0,height/h,0,0]]){
    ctx.setTransform(...initial);
    frame(ctx,w,h);
    const [sx,b,c,sy,tx,ty]=ctx.matrix;
    assert.deepEqual([b,c,tx,ty],[0,0,0,0]);
    // Convert back to CSS pixels as the browser does when compositing.
    for(const [x,y] of [[w/2,h/2],[w*.48,h*.535],[w*.83,h*.64],[w,h]]){
      assert(Math.abs(x*sx*w/width-x)<1e-8);
      assert(Math.abs(y*sy*h/height-y)<1e-8);
    }
  }
}
assert.equal(clears,15);
// WebGL -> Canvas at the same camera pose must regenerate the outlines,
// as must a restored offscreen bitmap, even with no clock updates.
const names=fs.readFileSync(__dirname+'/../names.js','utf8');
const cacheTest=Function(`
  const innerWidth=1508,innerHeight=738,document={};
  let gpu=true,dirty=false,lines=0,labels=0;
  const screen={getTransform:()=>({a:2455/1508}),save(){},restore(){},drawImage(){}};
  const layer=(width,height)=>({canvas:Object.assign(new EventTarget(),{width,height}),
    clearRect(){},setTransform(){}});
  const countryLabels=()=>labels++,countryLines=()=>lines++;
  ${names.match(/function drawCountries\([^]*?\n\}/)[0]}
  return {
    draw(hardware){
      gpu=hardware;dirty=false;
      drawCountries(screen,{adjusted:true,r:2300,flight:{scale:3}},{borders:true,names:true});
      return [lines,labels];
    },
    restore(){
      drawCountries.cache.ctx.canvas.dispatchEvent(new Event('contextrestored'));
      return dirty;
    }
  };
`)();
assert.deepEqual(cacheTest.draw(true),[0,1]);
assert.deepEqual(cacheTest.draw(false),[1,2]);
assert.deepEqual(cacheTest.draw(false),[1,2]);
assert.equal(cacheTest.restore(),true);
assert.deepEqual(cacheTest.draw(false),[2,3]);
console.log('OK: 15 overlay frames, CSS alignment, WebGL fallback and restored borders');
