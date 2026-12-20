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
// Only the moving halo may use a smaller surface. Reuse its allocation
// across motion and rotation, and keep the original context on loss.
const scene=fs.readFileSync(__dirname+'/../scene.js','utf8');
const glow=Function('layer','beginOverlay',`
  const innerWidth=1280,innerHeight=720;
  ${scene.slice(scene.indexOf('let glowLayer;'),scene.indexOf('function atmosphere('))}
  return skyGlow;
`)((width,height)=>({...ctx,canvas:{width,height}}),frame);
assert.equal(glow(ctx,false),ctx);
const reduced=glow(ctx,true);
assert.notEqual(reduced,ctx);
for(const [width,height] of [[1280,720],[720,1280],[3400,1820],[2240,3150]]){
  ctx.canvas={width,height};
  assert.equal(glow(ctx,true),reduced);
  const c=reduced.canvas;
  assert(c.width*c.height<=235000&&Math.abs(c.width-c.height*width/height)<3);
  assert.equal(glow(ctx,false),ctx);
}
reduced.isContextLost=()=>true;
assert.equal(glow(ctx,true),ctx);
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
// Pan from one surveyed rectangle to the next. The same two suburbs swap
// visibility without rebuilding their paths or retaining the old survey.
let queries=0,hits=0,uploads=0;
const fills=[],texture={};
class Outline {
  points=[];
  lineTo(x,y){this.points.push([x,y])}
  closePath(){this.closed=true}
}
const layer=()=>({resetTransform(){},fillRect(){},setTransform(){},fill(path){fills.push(path)},
  isPointInPath(path,x,y){
    hits++;
    const [[l,t],,[r,b]]=path.points;
    return x>l&&x<r&&y>t&&y<b;
  }});
const catalog={near(lat,lon){
  queries++;
  const place=(id,x,measured=false)=>({id,lon:x,lat:1,population:10000-id,measured});
  return [lon<2?place(1,2,true):place(2,8,true),place(3,2),place(4,8)];
}};
const geo={fromDisk:x=>[0,x*1000],outline:({lon:x})=>[[x-2,0],[x+2,0],[x+2,2],[x-2,2]]};
const coverage=Function('Path2D','layer','CityCatalog','CityGeo',`
  const MODEL_RADIUS_KM=20000,Carto={xy:(lat,lon)=>[lon/1000,lat/1000]},ease01=x=>Math.min(x,1);
  ${names.slice(names.indexOf('function urbanGroup('))}
  return {urbanCoverage,urbanGroup};
`)(Outline,layer,catalog,geo);
const gl={activeTexture(){},bindTexture(){},texImage2D(){},texSubImage2D(){},generateMipmap(){uploads++}};
function pan(tx){
  coverage.urbanCoverage(gl,texture,{tx,ty:0,scale:512},{districts:true});
  return coverage.urbanGroup.cache;
}
const first=pan(0),survey=first.shapes.get(1);
assert(survey.path.closed);
assert.deepEqual(survey.path.points,[[0,0],[.004,0],[.004,.002],[0,.002]]);
assert.deepEqual([survey.left,survey.top,survey.right,survey.bottom],[0,0,.004,.002]);
assert.equal(fills[0],survey.path);
assert.equal(fills[1],first.shapes.get(4).path);
assert.equal(pan(.001),first);
assert.deepEqual([queries,hits,uploads,fills.length],[1,1,1,2]);
const second=pan(.003);
assert(!second.shapes.has(1));
for(const id of [3,4])assert.equal(second.shapes.get(id),first.shapes.get(id));
assert.deepEqual([queries,hits,uploads,fills.length],[2,2,2,4]);
assert.equal(fills[2],second.shapes.get(2).path);
assert.equal(fills[3],first.shapes.get(3).path);
console.log('OK: 15 overlay frames, CSS alignment, WebGL fallback, restored borders and cached urban paths');
