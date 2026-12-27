'use strict';
const assert=require('node:assert/strict');
const app=require('node:fs').readFileSync(__dirname+'/../app.js','utf8');
const helpers=app.slice(app.indexOf('function snapshotPng('),app.indexOf("$('#photo').onclick="));
// A stand-in for the encoded pixels plus a real IEND. Only the ancillary
// text chunk should change, even for translated credits.
const original=Buffer.from('89504e470d0a1a0a0000000049454e44ae426082','hex');
const credit='© OpenStreetMap · Облака';
async function check(width,height){
  const logo={complete:true,naturalWidth:150},labels=[];
  let mark,png,download;
  const save=Function('$','document','URL','setTimeout','tr','notice','renderer',helpers+';return saveSnapshot')(
    selector=>selector==='img.logo'?logo:null,
    {createElement:()=>({click(){download=this.download}})},
    {createObjectURL:blob=>{png=blob}},()=>{},String,()=>{},null);
  await save({
    canvas:{width,height,toBlob:cb=>cb(new Blob([original]))},
    drawImage(image,x,y,w,h){assert.equal(image,logo);mark={x,y,w,h}},
    measureText(text){return {width:text.length*parseFloat(this.font.split(' ')[1])*.8}},
    strokeText(){},fillText(text,x,y){
      labels.push({text,x,y,font:this.font,color:this.fillStyle,width:this.measureText(text).width});
      assert(x>mark.x+mark.w&&x<width&&y>mark.y&&y<height);
    }
  },'ground',credit);
  assert.deepEqual(labels.map(l=>l.text),['HIVE','MAP']);
  const [hive,map]=labels;
  assert.equal(map.x,hive.x+hive.width);
  assert.equal(map.y,hive.y);
  assert.equal(map.font,hive.font);
  assert.notEqual(map.color,hive.color);
  assert(mark.x>0&&mark.y>height/2&&mark.y+mark.h<height);
  assert.equal(download,'HiveMap-ground.png');
  assert.equal(png.type,'image/png');
  const data=Buffer.from(await png.arrayBuffer());
  assert.deepEqual(data.subarray(0,8),original.subarray(0,8));
  assert.deepEqual(data.subarray(-12),original.subarray(-12));
  const chunk=data.subarray(8,-12);
  assert.equal(chunk.readUInt32BE(),chunk.length-12);
  assert.equal(chunk.subarray(4,-4).toString(),'iTXtDescription\0\0\0\0\0HIVEMAP\n'+credit+
    '\nhttps://github.com/nyronkeel/hivemap#sources-and-licenses');
  assert.equal(chunk.readUInt32BE(chunk.length-4),0x4cbc96fe); // Independent CRC-32 of this UTF-8 fixture.
}
async function checkCapture(){
  const size=Function(helpers+';return snapshotSize')();
  assert.deepEqual(size(391,802,false),{width:1872,height:3840});
  assert.deepEqual(size(1920,1080,false),{width:3840,height:2160});
  assert.deepEqual(size(1920,1080,true),{width:2560,height:1440});
  assert(size(1024,1024,false).width**2<=8300000);

  // Simulate a queued GPU frame, a missing tile and an unrelated change
  // of focus and UTC between retries. Encode only the completed still.
  const exercise=Function('assert','fail',app.slice(app.indexOf('let encodingSnapshot='),app.indexOf("$('#photo').onclick="))+`
    const ready=true,gpu=true,innerWidth=391,innerHeight=802,navigator={deviceMemory:8};
    const Lookout={active:()=>false,withSnapshot:(w,h,fn)=>fn()},Telescope={active:()=>false};
    const messages=[],notice=m=>messages.push(m),tr=m=>m;
    let cam={yaw:45},goal={yaw:125},o={quality:.7,playbackPreview:true,onlineCities:true,onlineWeather:true},streetLens={field:56};
    let time=1000,elapsed=2,mistClock=3,cloudShift=4,selectedCode='UA',wide,v,bodies;
    let dirty=false,snapshotPending=false,busy=true,attempts=0,copies=0,saves=0;
    const renderer={busy:()=>busy},snapshotLoading=()=>false;
    const requestAnimationFrame=cb=>{busy=false;time=1100;cam.yaw=49;streetLens.field=25;o.onlineWeather=false;cb()};
    const setTimeout=cb=>{time=1500;cam.yaw=91;o.onlineCities=false;o.onlineWeather=true;cb()};
    const layer=(w,h)=>({canvas:{width:w,height:h}});
    function renderFrame(shot,size){
      assert(snapshotPending);assert.equal(time,1000);assert.equal(cam.yaw,45);
      assert.equal(goal.yaw,45);assert.equal(streetLens.field,56);
      assert.equal(o.quality,1.4);assert(!o.playbackPreview);
      assert.equal(o.onlineCities,attempts===0);assert.equal(o.onlineWeather,false);
      assert.deepEqual(size,shot.canvas);
      if(++attempts===1)return false;
      if(fail)throw Error('lost context');
    }
    function composeSnapshot(){copies++;assert.equal(time,1000)}
    function saveSnapshot(){
      assert(!snapshotPending);assert(encodingSnapshot);assert.equal(copies,1);
      saves++;
    }
    return captureSnapshot('test').then(()=>{
      assert.equal(attempts,2);assert.equal(saves,fail?0:1);assert.equal(copies,saves);
      assert.equal(time,1500);assert.equal(cam.yaw,91);assert.equal(goal.yaw,125);
      assert.equal(streetLens.field,25);assert.equal(o.quality,.7);assert(o.playbackPreview);
      assert(!o.onlineCities&&o.onlineWeather);
      assert(!snapshotPending&&!encodingSnapshot&&dirty);
      assert.equal(messages.length,fail?2:1);
    });
  `+app.slice(app.indexOf('function snapshotSize('),app.indexOf('function snapshotLoading(')));
  await exercise(assert,false);
  await exercise(assert,true);
}
check(784,1744).then(()=>check(1920,1080)).then(checkCapture)
  .then(()=>console.log('OK — snapshot pose, resolution, recovery, signature and PNG credits'));
