'use strict';
HiveI18n.localizeCountries(NATIONS);
const $=q=>document.querySelector(q), all=q=>[...document.querySelectorAll(q)];
const icons={
  tour:'M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z M10 8l6 4-6 4z',
  hide:'M3 3l18 18 M6 6.5A16 16 0 0 0 2 12s4 7 10 7a10 10 0 0 0 5-1.5 M9.5 5.4A9 9 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-2.5 3.2 M10 10a3 3 0 0 0 4 4',
  scope:'M3 11 17 3l4 8-15 5z M14 5l4 7 M3 14l-2 1 1 2 3-1 M12 15l-4 7 M12 15l4 7',
  hive:'M12 2 21 7v10l-9 5-9-5V7z M12 7l4.5 2.5v5L12 17l-4.5-2.5v-5z M12 2v5 M3 17l4.5-2.5 M21 17l-4.5-2.5',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  weather:'M6 17a4 4 0 0 1-1-7.9 6.5 6.5 0 0 1 12.6-.6 4.3 4.3 0 0 1 .4 8.5H6 M8 21h7',
  mountain:'M2 19 9 5l4 8 3-6 6 12z M6.5 10l2.5 2 2.5-2 M13 13l1.5 3',
  cube:'M12 2 3 7v10l9 5 9-5V7z M3 7l9 5 9-5 M12 12v10',
  map:'M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2z M9 3v15 M15 6v15',
  horizon:'M2 16h20 M5 20h14 M6 16a6 6 0 0 1 12 0 M12 3v3 M4 7l2 2 M20 7l-2 2',
  camera:'M3.5 6.5H7l1.8-3h6.4l1.8 3h3.5A1.5 1.5 0 0 1 22 8v11a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 19V8a1.5 1.5 0 0 1 1.5-1.5z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  expand:'M3 9V4a1 1 0 0 1 1-1h5 M15 3h5a1 1 0 0 1 1 1v5 M3 15v5a1 1 0 0 0 1 1h5 M15 21h5a1 1 0 0 0 1-1v-5',
  shrink:'M9 3v6H3 M15 3v6h6 M9 21v-6H3 M15 21v-6h6',
  tune:'M3 6h3 M10 6h11 M3 12h10 M17 12h4 M3 18h4 M11 18h10 M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M11 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  layers:'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  orbit:'M10 4a8 8 0 0 1 10 10 M14 20A8 8 0 0 1 4 10 M5 15C0 23 10 21 17 13S23 1 14 6 M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M8 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M20 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  dome:'M2 16a10 10 0 0 1 20 0 M2 16a10 3 0 1 0 20 0 10 3 0 1 0-20 0 M8 16C8 3 16 3 16 16 M4 10q8-2 16 0',
  pin:'M19.5 10c0 5-7.5 12-7.5 12S4.5 15 4.5 10a7.5 7.5 0 1 1 15 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 11v6 M12 7v.5',
  plus:'M4 12h16 M12 4v16',minus:'M4 12h16',
  focus:'M2 12h4 M18 12h4 M12 2v4 M12 18v4 M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
  pause:'M6 5h4v14H6z M14 5h4v14h-4z',play:'M7 4l13 8-13 8Z',
  prev:'M5 5h1.7v14H5z M19 5 8.5 12 19 19Z',next:'M19 5h-1.7v14H19z M5 5l10.5 7L5 19Z',
  close:'M5 5l14 14 M5 19 19 5',down:'M6 9l6 6 6-6'
};
const icon=k=>'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path '+(['prev','next','play','pause'].includes(k)?'fill="currentColor" stroke-width="1"':'')+' d="'+icons[k]+'"/></svg>';
all('[data-icon]').forEach(n=>n.insertAdjacentHTML('afterbegin',icon(n.dataset.icon)));
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const DAY=86400000,demo=/[?&](?:run|demo)=/.test(location.search),initialTime=demo?Date.UTC(2026,8,26,7,40):Date.now();
// A portable bundle remains offline even when served over HTTP.
const webSources=['http:','https:'].includes(location.protocol)&&typeof atlasEntries!=='function';
function networkPreferences(){
  const saved={};
  for(const key of ['onlineCities','onlineWeather']){
    saved[key]=webSources;
    try{if(localStorage.getItem('hivemap.'+key)==='off')saved[key]=false}catch{}
  }
  return saved;
}
const defaults={
  onlineCities:false,onlineWeather:false,
  districts:true,buildings:true,woods:true,streetNames:true,
  domeKm:16000,sunKm:6000,moonKm:5500,iceAnchor:true,radius:100,opacity:83,dome:true,meridians:true,
  hive:true,ocean:true,waterLevel:50,iceCover:45,waves:82,foam:65,nested:true,shells:true,shellOpacity:80,shellHeight:100,
  outer:true,expanded:true,realmLabels:false,currents:false,extra:false,fog:94,
  clouds:45,wind:100,cloudHeight:90,volume:true,airtime:0,borders:true,names:true,lights:115,glint:105,terrain:105,brightness:100,atmosphere:80,stars:100,
  moon:true,sun:true,orbits:true,labels:true,shading:true,grid:false,
  sunSize:129,moonSize:136,bloom:96,autoPhase:true,phase:50,
  marker:false,rays:false,lat:50.45,lon:30.52,spin:0,quality:1,atlas:true,polarNames:true,cities:false,lost:true
};
const startingTilt=()=>innerWidth<=770&&innerHeight>550?39:23;
const initialCamera={yaw:-12,tilt:startingTilt(),zoom:1,tx:0,ty:0};
let o={...defaults,...networkPreferences()}, cam={...initialCamera}, goal={...cam};
let realtime=!demo&&!reduced,playing=!reduced, time=initialTime, speed=demo?60:1, active='', opener=null,dirty=true;
let wide, v, renderer,moon,earth=$('#earth'), last,elapsed=0,mistClock=0,mode='3d',ready=false;
const stars=$('#stars'),stage=$('#stage'),front=$('#front');
const ctx=front.getContext('2d');
const panel=$('#panel'), fields=$('#fields');
const scrub=$('#scrub'),dayFormat=new Intl.DateTimeFormat(HiveI18n.language,{day:'numeric', month:'long',year:'numeric',timeZone:'UTC'});
const fmt=n=>String(n).padStart(2,'0');
// Presentation is independent of scene quality, camera and resource selection.
// With ?canvas=1 copy the finished frame immediately, before the next swap.
const canvasOutput=new URLSearchParams(location.search).get('canvas')==='1';
let presentation=canvasOutput?earth.getContext('2d'):null;
let sceneCanvas=presentation?document.createElement('canvas'):earth;
let dpr=1,gpu=false, bodies={}, prevDate, cloudShift=0, lastCloudTime=time;
const atlas=createAtlas(()=>dirty=true);
const tiled=()=>o.atlas;
const minZoom=()=>o.outer&&o.hive ? .022 : .5;
const maxZoom=()=>tiled()?(gpu?33554432:256):9;
let weatherStartup;
const meteo=createMeteo(()=>{
  renderer?.setWeather?.(meteo);dirty=true;
  if(Lookout.active())Lookout.refresh();
  if(active==='weather')weatherStatus();
});
function displayDetail(){
  const el=$('#detail'), text=$('#detailText');
  const {level,loaded,total,errors:missing}=atlas.status();
  const errors=missing+(dem?.failed()?1:0);
  const focus=tiled()&&(cam.zoom>=3||selectedCode&&!beyondCenter(cam))&&(total>0||!!v.flight.street);
  const hide=!focus&&!errors;
  if(el.hidden!==hide)el.hidden=hide;
  if(el.hidden)return;
  $('#retry').hidden=errors===0;
  const height=v.flight.street?.height??v.flight.alt*MODEL_RADIUS_KM*1000;
  const heightText=height<10?height.toFixed(1).replace('.',HiveI18n.decimal)+(" "+tr("m")):height<1000?Math.round(height)+(" "+tr("m")):
      (height/1000).toFixed(1).replace('.',HiveI18n.decimal)+(" "+tr("km"));
  const msg=errors?tr("Overview map available"):dem?.loading()?tr("Loading terrain…"):loaded<total?(tr("Tiles")+" ")+loaded+' / '+total:
    gpu&&v.flight.scale>160?(tr("Altitude ≈")+" ")+heightText:
    gpu&&v.flight.blend>.98?(v.flight.alt<Math.min(.00008,.000096*o.cloudHeight/100)?tr("Near the surface"):v.flight.alt<.00048*o.cloudHeight/100?tr("Cloud altitude"):tr("Above the map"))+'  ·  '+Math.round(cam.zoom)+'×':
    cam.zoom.toFixed(1).replace('.',HiveI18n.decimal)+(tr("×  ·  Level")+" ")+(level+1);
  $('#groundShortcut').hidden=!focus||!!errors||Math.hypot(cam.tx,cam.ty)>1;
  $('#lower').hidden=gpu&&errors>0;
  const urban=renderer?.districts?.current(),district=urban&&urban.D<2700&&cityStreet(urban);
  const action=!gpu?tr("Retry 3D"):v.flight.street||district&&height<12?tr("To the city"):district&&urban.D<2700?tr("Street level"):v.flight.scale>160?(height<12?tr("Ascend"):tr("To the surface")):tr("Descend");
  if($('#lower').textContent!==action)$('#lower').textContent=action;
  if(text.textContent!==msg)text.textContent=msg;
}
$('#groundShortcut').onclick=()=>Lookout.open('ground',true);
$('#retry').onclick=()=>{atlas.retry();dem?.retry()};
$('#cityRetry').onclick=()=>{renderer?.districts?.stop();dirty=true};
$('#lower').onclick=()=>{
  if(!gpu)return retry3D();
  if($('#lower').textContent===tr("Street level"))return cityWalk();
  if($('#lower').textContent===tr("To the city"))return cityVisit(...CityGeo.fromDisk(cam.tx,cam.ty));
  if($('#lower').textContent===tr("To the surface"))landHere();
  else if($('#lower').textContent===tr("Ascend")){
    goal.zoom=innerHeight*12/centralView({...goal,zoom:1}).r;
    turn(goal.yaw,65);
  }else descend();
};
// Camera coordinates are CSS pixels. A restored 2D context starts at
// identity, even if the canvas size and the device pixel ratio never changed.
function beginOverlay(context,width,height){
  const {canvas}=context;
  context.resetTransform();
  context.clearRect(0,0,canvas.width,canvas.height);
  context.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
}
function resize(){
  if(innerWidth<2||innerHeight<2)return;
  if(ready&&mode==="3d"&&goal.zoom<=1&&(goal.tilt===23||goal.tilt===39))goal.tilt=startingTilt();
  dpr=Math.min(devicePixelRatio,2,Math.sqrt(2950000/(innerWidth*innerHeight)));
  for(const canvas of [stars,front]){
    canvas.width=Math.round(innerWidth*dpr);canvas.height=Math.round(innerHeight*dpr);
  }
  starfield(stars);
  resolution();dirty=true;
}
let tickFrame=0,lastIdle=0;
let snapshotPending=false,restoreDisplay=false;
const heldKeys=new Map();
function nextTick(){
  if(!tickFrame)tickFrame=requestAnimationFrame(tick);
}
let activeDraw=false,playbackDraw=false,firstReady=0,lastHiveFrame=0;
let gesturePixels=0;
const pacing=framePacer(),fadeDetail=detailFade();
let fenceBlocked=false,emptyFront=false,refining=false;
// Only a paused scene needs a final still. While the clock runs, let the
// same GPU budget follow the camera through release and into playback.
let settle=0,settling=false;
// Drag, wheel and pinch events can straddle a few playback frames.
// Avoid replacing the atlas and rasterising every border in that gap.
// A running clock supplies the next frame, without a separate timer.
let atlasUntil=0;
function motionAtlas(){
  if(activeDraw)atlasUntil=last+210;
  else if(!playbackDraw||!o.playbackPreview)atlasUntil=0;
  return activeDraw||settling||gpu&&playing&&playbackDraw&&last<atlasUntil;
}
function settleResolution(afterFlight=false){
  clearTimeout(settle);
  settling=gpu&&!playbackDraw&&(afterFlight||dpr>1&&o.quality<=1);
  if(settling)settle=setTimeout(()=>{
    if(activeDraw||!ready){settling=false;return}
    refining=reduced||renderer.keepsFrame?'restore':'capture';dirty=true;
  },afterFlight?165:900);
}
function overHive(){
  return gpu&&o.outer&&o.hive&&cam.zoom<2.8;
}
function resolution(capture=false){
  // Canvas warps the hive in strips. Limit that work to one sample per
  // CSS pixel during gestures, independent of GPU timing feedback.
  // Standard and High keep the same drawing buffer through a gesture,
  // a flight and playback. On overload drop stale poses before rendering.
  // Only Eco and the Canvas fallback trade pixel count for cadence.
  const fixed=gpu&&o.quality>=1;
  const refine=!fixed&&!capture&&(settling&&o.quality<=1||!gpu&&activeDraw);
  const adaptive=!fixed&&(activeDraw||playbackDraw)&&!capture;
  // Over the hive the same scene keeps animating between gestures.
  // Keep a proven playback size on press, and don't force an overloaded
  // GPU back up to the playback floor on release.
  const area=innerWidth*innerHeight;
  const hive=overHive();
  const floor=Math.min(410000,area*.245,gpu&&(activeDraw||hive)?Math.max(128000,area*.072):Infinity);
  const limit=!capture&&renderer?.compact?Math.min(780000,innerWidth*innerHeight*1.6):4000000;
  const motionLimit=hive?Math.max(1370000,gesturePixels):1370000;
  const ceiling=Math.min(activeDraw?motionLimit:4000000,limit,area*(dpr*o.quality)**2);
  if(adaptive)pacing.fit(floor,ceiling);
  const cap=adaptive?Math.min(ceiling,Math.max(floor,pacing.pixels)):refine?Math.min(limit,1100000):limit;
  // Compare to the attainable resolution, even on a 4K screen or when
  // the user selected a lower quality setting.
  o.playbackPreview=playbackDraw&&!capture&&cap<.8*ceiling;
  const density=Math.min(refine?Math.min(1,dpr*o.quality):dpr*o.quality,Math.sqrt(cap/(innerWidth*innerHeight)));
  const w=Math.max(1,Math.round(innerWidth*density)),h=Math.max(1,Math.round(innerHeight*density));
  if(earth.width!==w||earth.height!==h){earth.width=w;earth.height=h}

}
// Cache layout across all camera evaluations in the same viewport.
let layout;
function resetLayout(){layout=null;dirty=true}
if(typeof ResizeObserver!=='undefined'){
  const watch=new ResizeObserver(()=>{
    resetLayout();
    if(Lookout.active())Lookout.measure();
  });
  for(const name of ['#modes','.clock','#cityCredit','#lookout','.lookTools','#orlojTools'])if($(name))watch.observe($(name));
}
window.addEventListener('resize',resetLayout);
function getView(camera=cam){
  const w=innerWidth,h=innerHeight,mobile=w<=770&&h>550, short=h<=550;
  const observing=Lookout.flat()&&!gpu;
  if(!layout||layout.w!==w||layout.h!==h||layout.observing!==observing){
    const top=observing?(w<=940&&!short?189:short?(w<=410?94:51):85):mobile?Math.min(h*.25,190):$('#modes').getBoundingClientRect().bottom+(short?6:18);
    // Credits can move the clock mid-drag. Frame the camera from its
    // height and a viewport margin so the inverse projection stays fixed.
    const bottom=observing?h-$('.lookTools').getBoundingClientRect().top+6:
      mobile?Math.min(h*.30,213):
      $('.clock').getBoundingClientRect().height+(short?11:clamp(h*.038,18,46)+12);
    layout={w,h,observing,top,bottom};
  }
  const {top,bottom}=layout;
  const c=Math.cos(camera.tilt*RAD),s=Math.sin(camera.tilt*RAD);
  const ratio=o.outer?OUTER_RATIO:1;
  const upper=Math.max(s,ratio*Math.hypot(s*o.radius/100,c*o.domeKm/MODEL_RADIUS_KM)),lower=s;
  const room=Math.max(138,h-top-bottom);
  const capacity=Math.max(144,w-(mobile?10:short?120:170))*.5/Math.max(1,o.radius*ratio/100);
  // Keep the eye on one orbit when tilting around the basin. Previously
  // the radius changed by up to 2.5× as a function of camera pitch.
  const field=o.outer&&o.hive?1-ease01((camera.zoom-.4)/.6):0;
  const framing=room/Math.max(1.05,upper+lower);
  const base=.96*Math.min(capacity,framing+(room/1.49-framing)*field);
  const entry=o.hive&&o.outer?1-ease01((camera.zoom-.093)/.14):0;
  const y=(top+h-bottom)/2+(upper-lower)*base/2+entry*(base*camera.zoom*3.60*c-(mobile?27:0));
  return viewFrame(camera,base,ratio,w/2,y,s,c);
}
function paintScene(view,options,sky,mosaic){
  if(presentation&&(sceneCanvas.width!==earth.width||sceneCanvas.height!==earth.height)){
    sceneCanvas.width=earth.width;sceneCanvas.height=earth.height;
  }
  renderer(view,options,sky,mosaic);
  if(presentation){
    presentation.globalCompositeOperation='copy';
    presentation.drawImage(sceneCanvas,0,0);
  }
}
function render(){
  if(restoreDisplay){restoreDisplay=false;resolution()}
  renderFrame(ctx);
}
function renderFrame(ctx,output){
  meteo.follow(time,playing?speed:0,o.onlineWeather);
  if(Lookout.active()&&Lookout.detached()){
    $('#cityCredit').hidden=true;renderer?.districts?.stop();dirty=false;Lookout.draw();return;
  }
  wide=getView();wide.zoom=cam.zoom;v={...wide,adjusted:tiled(),r:wide.r*(o.outer?OUTER_RATIO:1)};
  if(CityCatalog.pending&&v.adjusted&&(v.flight?.scale>=16||goal.zoom>64))void CityCatalog.ready;
  const sky=Sky.at(time);
  o.moving=!output&&(activeDraw||settling);
  o.lowMotion=!output&&(!gpu||o.quality<1)&&(activeDraw||playbackDraw)&&pacing.preview;
  o.cloudShift=cloudShift;
  o.fogTime=mistClock;o.waveTime=elapsed;
  if(stars.chart!==!o.outer)starfield(stars);
  const opacity=String(o.stars/100);
  if(stars.style.opacity!==opacity)stars.style.opacity=opacity;
  const placeholder=o.outer&&o.hive&&renderer.loadingCells?.();
  const pendingRim=o.outer&&o.hive&&renderer.hivePending?.();
  const clearOnly=!pendingRim&&!placeholder&&gpu&&o.outer&&o.hive&&cam.zoom<=Hive.passage.overlay&&!Lookout.flat();
  if(output||!clearOnly||!emptyFront)beginOverlay(ctx,innerWidth,innerHeight);
  if(!output)emptyFront=clearOnly;
  const zoomApproach=activeDraw&&goal.zoom>cam.zoom&&goal.zoom>128;
  const destination=!output&&gpu&&v.adjusted&&(selectedCode||zoomApproach)?(activeDraw?centralView(goal):v):null;
  if(o.borders&&destination)prefetchCountryPaths(v,destination);
  if(gpu){
    if(destination){
      atlas.prefetch(destination);
      const target=destination.flight;
      if(o.districts&&target.scale>=32)urbanCoverage.prefetch(target.tx,target.ty);
    }
    dem?.prefetch(destination,v);
  }
  if(dem?.update(v)){
    // The GPU now sees a different height patch. Re-anchor the eye in
    // this same frame, even when the clock is paused and no input follows.
    wide=getView();wide.zoom=cam.zoom;
    v={...wide,adjusted:tiled(),r:wide.r*(o.outer?OUTER_RATIO:1)};
  }
  // The new DEM may have replaced the entire flight record this frame.
  streetFrame(v);
  // Near Earth, stop submitting the cavern and all neighbouring worlds.
  const hiveFade=o.outer&&o.hive?hiveVisibility(v):0;
  const scene={...o,simTime:time,orbit:orbitalBodies(v,o,sky),solidBodies:gpu,hive:hiveFade>0,hiveFade,homeSky:o.outer&&o.hive,approach:destination?.flight};
  scene.wavePaused=!playing||seeking;
  if(gpu)Lookout.prepare(scene,sky);
  scene.streetOnly=!!renderer.districts?.covers(v,scene,o.atlas?v.flight.scale:0);
  if(!output&&pacing.streetOnly(scene.streetOnly)&&(activeDraw||playbackDraw)){
    resolution();
    scene.lowMotion=(!gpu||o.quality<1)&&pacing.preview;
    scene.playbackPreview=o.playbackPreview;
  }
  const target=output||earth,d=target.width/innerWidth;
  renderer.prepareHive?.(scene.hive,o.hive&&o.outer,Math.min(cam.zoom,goal.zoom)<.96,!output&&(activeDraw&&!o.spin||pointers.size>0));
  // Do not build and upload a 3 MB tile mosaic to replace a 50 px island.
  // The resident plate covers four radii in 1536–2048 texels.
  // Skip redundant uploads while the current render size cannot resolve
  // extra texels. A paused or full-detail view still refines the atlas.
  const resident=!output&&gpu&&o.outer&&(o.moving||o.playbackPreview)&&wide.r*d<=384;
  // A low-resolution gesture can still use the window loaded at full DPR.
  const useTiles=!scene.hive||(gpu?resident||wide.r*d>111:cam.zoom>.17);
  const mosaic=atlas.update(v,tiled()&&useTiles,target,renderer,o.lost,
    o.outer&&o.expanded?wide:null,o.borders,gpu,scene.hive,!output&&motionAtlas(),resident);
  // Promote useful predictions to visible requests before dropping the rest.
  if(gpu&&!destination)atlas.prefetch(null);
  if(output){
    // The full-size atlas can request different tiles from the preview.
    // Leave the displayed frame intact until those requests have settled.
    const q=atlas.status();
    if(gpu&&o.districts&&v.adjusted&&v.flight.scale>800&&v.flight.D*2e7<22000&&CityCatalog.pending||
       dem?.loading()||tiled()&&useTiles&&q.loaded+q.errors<q.total||
       scene.hive&&(pendingRim||placeholder))return false;
    if(earth.width!==target.width||earth.height!==target.height){
      earth.width=target.width;earth.height=target.height;restoreDisplay=true;
    }
  }else{
    displayDetail();
    displayHive();
  }
  paintScene({...wide,x:wide.x*d,y:wide.y*d,r:wide.r*d,zoom:cam.zoom},scene,sky,mosaic);
  if(output&&snapshotLoading())return false;
  if((placeholder||pendingRim)&&scene.hive){
    lastHiveFrame=performance.now();
    const phase=reduced?0:lastHiveFrame*.00033;
    if(placeholder)drawLoadingCells(ctx,wide,hiveFade*placeholder,phase);
    if(pendingRim)drawLoadingRim(ctx,wide,hiveFade,phase);
  }
  if(clearOnly||scene.catalog&&Lookout.active()){
    if(output)return;
    bodies={};
    cityHud(v);
    $('#dial').style.transform='rotate('+cam.yaw+'deg)';
    if(active==='settings')syncCamera();
    if(active==='observer')observations(sky);
    dirty=false;return;
  }
  // Retire the sky layer as the camera passes into the central dome.
  const under=ease01((v.flight.scale-.52)/.31);
  const below=v.flight.scale>.94;
  // The glass is a shared canvas overlay, including in the 2D fallback.
  const close=tiled()&&under>0;
  // Let details on the central map recede as the surrounding cells appear.
  const detail=o.outer&&o.hive?ease01((cam.zoom-Hive.passage.overlay)/.38):1;
  // Canvas has no access to the GL depth buffer. Restrict its chart and
  // lights to the part of the basin already clear of foreground rock.
  if(scene.hive){
    ctx.save();ctx.beginPath();
    ringPath(ctx,v,Hive.passage.clear/OUTER_RATIO);ctx.clip();
  }
  const skyLayer=detail===1?o:{...o,labels:false,marker:false,cities:false,orbits:false,grid:false,
    opacity:o.opacity*detail,atmosphere:o.atmosphere*detail};
  if(detail>0){
    ctx.save();ctx.globalAlpha=detail;
    outerFeatures(ctx,v,skyLayer,time);ctx.restore();
  }
  if(detail>0&&(!close||under<1)){
    atmosphere(ctx,v,close?{...o,opacity:o.opacity*(1-under),atmosphere:o.atmosphere*(1-under)}:skyLayer,
      (o.moving||o.playbackPreview)&&earth.width<front.width*.8);
  }
  drawCountries(ctx,v,o,detail===1?selectedCode:null);
  const overlays=close?{...skyLayer,dome:under<1&&o.dome,opacity:o.opacity*(1-under),orbits:!below&&o.orbits}:skyLayer;
  bodies=detail===0?{}:foreground(ctx,v,overlays,sky,moon,elapsed,time,scene.orbit,gpu);
  if(scene.hive)ctx.restore();
  if(Lookout.flat())Lookout.draw(sky,ctx);
  if(output)return;
  cityHud(v);
  $('#dial').style.transform='rotate('+cam.yaw+'deg)';
  if(active==='observer')observations(sky);
  if(active==='settings')syncCamera();
  dirty=false;
}
let lastClock;
function clock(){
  const second=Math.floor(time/1000);
  if(lastClock===second&&!seeking)return;
  lastClock=seeking?null:second;
  const dt=new Date(time);
  const str=[dt.getUTCHours(),dt.getUTCMinutes(),dt.getUTCSeconds()].map(fmt).join(':');
  if($('#time').textContent!==str)$('#time').textContent=str;
  if(prevDate!==Math.floor(time/DAY)){
    prevDate=Math.floor(time/DAY);$('#dateText').textContent=dayFormat.format(dt).replace(/ г\.$/,'');
  }
  if(!seeking){
    scrub.value=Math.floor((time-prevDate*DAY)/1000);
    scrub.setAttribute('aria-valuetext',str+' UTC');track(scrub);
  }
}
function setTime(ms,auto=false){
  if(!auto){realtime=false;pacing.resetClock()}
  const bounded=clamp(ms,Date.UTC(1410,0,1),Date.UTC(2101,0,1)-1);
  if(bounded!==ms)play(false);
  time=bounded;
  const delta=time-lastCloudTime;
  if(auto||Math.abs(delta)<3600000)o.airtime=(o.airtime+delta*.001*o.wind/100)%2400;
  cloudShift=(cloudShift+delta/DAY*o.wind/500)%1;
  lastCloudTime=time;dirty=true;
}
function tick(t){
  tickFrame=0;
  if(!ready)return;
  if(snapshotPending){nextTick();return}
  if(!playing||document.hidden||!last)pacing.resetClock();
  if(!innerWidth||!innerHeight){last=t;nextTick();return}
  if(!last)last=t;
  if(Lookout.active()&&Lookout.detached()){
    const step=Math.max(0,(t-last)/1000);
    const interval=Lookout.seaVisible()?.049:Math.max(.049,.5/Math.max(1,Math.abs(speed)));
    if(!document.hidden&&(dirty||playing&&step>=interval)){
      if(playing&&!seeking){
        elapsed+=Math.min(1,step);
        setTime(realtime?Date.now():time+pacing.clockStep(Math.min(1,step),speed)*speed*1000,true);
      }
      last=t;render();clock();
      if(active==='observer')observations(Sky.at(time));
    }
    if(document.hidden||!playing)last=t;
    nextTick();return;
  }
  // Loading follows wall time, even when the simulation clock is paused.
  if(!document.hidden&&!reduced&&t-lastHiveFrame>=32&&renderer.animateHive?.())dirty=true;
  const aiming=Lookout.adjusting?.();
  const touring=CameraTours.active();
  const moving=touring||cameraMoving()||aiming||heldKeys.size>0;
  const interactive=moving||pointers.size>0&&moved||!!o.spin;
  // An idle clock may paint only five times per second. A new motion
  // starts at the last idle RAF, without inheriting that entire interval.
  if(!interactive)lastIdle=t;
  if(document.hidden||(!playing&&!dirty&&!interactive&&!activeDraw&&!playbackDraw)){last=t;nextTick();return}
  // Input updates the target independently. Leave last untouched on a
  // busy refresh so the first free frame uses all elapsed time once.
  if(renderer.busy?.(interactive||dirty)){fenceBlocked=true;return nextTick()}
  // Latch the first free RAF. Intentional waits between 5 or 30 Hz clock
  // updates are not GPU work and must not suppress detail recovery.
  if(!firstReady)firstReady=t;
  const dt=Math.max(0,(t-last)/1000);
  const motionDt=Math.max(0,(t-Math.max(last,lastIdle))/1000);
  const currents=o.waves>0&&o.waterTap&&elapsed-o.waterTap.at<2.8||gpu&&(o.waves>0&&cam.zoom>30||renderer.traffic?.()||
    o.outer&&o.hive&&o.waves>0&&cam.zoom<.84||
    o.outer&&o.stars>0&&cam.zoom>1.3&&cam.zoom<40);
  // Give rapid celestial motion a frame on every available refresh.
  // Keep the 30 Hz quality budget even when a faster display is present.
  const rapid=Math.abs(speed)>=900&&cam.zoom<=5&&(o.sun||o.moon||o.shading);
  const rate=Math.min(rapid?(gpu?60:30):(gpu?30:16),Math.max(currents?30:5,Math.abs(speed)/15));
  const fps=(moving||pointers.size||dirty||o.spin)?60:rate;
  if(dt>=1/fps-.001||dirty||moving||!gpu&&activeDraw&&!interactive){
    const playback=gpu&&playing&&!interactive;
    const hive=overHive();
    if(activeDraw!==interactive||playbackDraw!==playback){
      // Short gestures must not erase the queue samples or retry delay.
      const handoff=hive&&(activeDraw||playbackDraw||settling);
      // A temporary drop must not lower the ceiling for this whole flight.
      gesturePixels=interactive&&hive?pacing.pixels:0;
      activeDraw=interactive;
      playbackDraw=playback;
      if(!handoff)pacing.begin(!gpu||interactive&&renderer.compact&&!hive);
      if(gpu){
        refining=false;fadeDetail.cancel();
        if(!interactive&&!playback)settleResolution(true);else if(settling){clearTimeout(settle);settling=false}
      }
      document.body.classList.toggle('travelling',activeDraw);
      // Only WebGL has a delayed refinement pass. Repaint Canvas at full
      // resolution on release, even when the clock is paused.
      if(interactive||playback||!gpu){resolution();dirty=true}
    }
    // Ignore compositor stalls for resolution feedback, not motion time.
    else if(hive&&!fenceBlocked&&firstReady-last>=50){
      pacing.stalled(firstReady-last);
    }else if(interactive){
      // Only a rejected submission needs the tighter hive budget. At a
      // free 60 Hz, normalizing 16.67 ms to 23 ms would give 24.15 ms,
      // just above the recovery threshold, locking in the lower detail.
      const budget=hive&&fenceBlocked?23:1000/30;
      if(pacing.update(dt*1000,fenceBlocked||!gpu&&dt>.043,budget,hive)){
        resolution();dirty=true;
      }
    }else if(playback&&!seeking){
      const ms=firstReady-last,budget=Math.min(75,1000/Math.min(30,rate));
      if(pacing.update(ms,fenceBlocked&&ms>budget+1,budget,hive,fenceBlocked)){resolution();dirty=true}
    }
    fenceBlocked=false;
    firstReady=0;
    last=t;
    if(playing&&!seeking){
      elapsed+=dt;mistClock+=dt*o.wind*.01;
      // The UTC clock and clouds must follow the shot across missed
      // refreshes, without repaying a previous idle clock delay later.
      if(interactive)pacing.resetClock();
      const step=interactive?dt:pacing.clockStep(dt,speed);
      setTime(realtime?Date.now():time+step*speed*1000,true);
    }
    if(heldKeys.size)repeatMotion(t);
    if(o.spin&&!pointers.size)turn(goal.yaw+motionDt*o.spin,goal.tilt);
    if(aiming||Lookout.active())Lookout.step(motionDt);
    if(touring)CameraTours.step(motionDt);
    else if(moving||o.spin)followCamera(motionDt);
    if(dirty||moving){
      if(refining&&!interactive){
        if(refining==='capture'){
          // A transient back buffer must be copied in the frame that
          // draws it. Let the next RAF handle the full resolution.
          render();
          if(ready){fadeDetail.hold(earth);refining='restore';dirty=true}
        }else{
          if(!reduced&&renderer.keepsFrame)fadeDetail.hold(earth);
          settling=refining=false;
          resolution();render();
          if(ready)fadeDetail.reveal(renderer.lastFrameReady?.());
        }
      }else render();
      clock();
    }
  }
  nextTick();
}
function play(flag){
  dirty=true;
  if(!flag)realtime=false;
  playing=flag;
  $('#play').innerHTML=icon(flag?'pause':'play');
  $('#play').setAttribute('aria-label',flag?tr("Pause"):tr("Play"));
  $('#tip').hidden=true;
}
function setSpeed(n){
  if(n!==1)realtime=false;
  speed=n;$('#speed span').textContent=n+'×';
}
function selectMode(name,reset=false){
  selectedCode=null;mode=name;
  if(o.beltSky&&(name==='3d'||name==='side'||name==='hive')){
    Object.assign(o,o.beltSky);
    delete o.beltSky;
  }
  if(reset){goal={...initialCamera,yaw:nearestYaw(0,cam.yaw)};o.spin=0}
  if(name==='hive'){
    if(!o.outer&&!o.dome&&!o.sun&&!o.moon&&tiled()){
      for(const k of ['dome','sun','moon','labels','orbits','shading'])o[k]=defaults[k];
    }
    Object.assign(o,{atlas:true,outer:true,hive:true,expanded:true,marker:false,spin:0});
    Object.assign(goal,{tx:0,ty:0,yaw:nearestYaw(0,cam.yaw),tilt:54,zoom:.067});
  }
  if(name==='north'){
    Object.assign(o,{atlas:true,spin:0,marker:false,polarNames:true});
    Object.assign(goal,{zoom:1,tx:0,ty:0,yaw:0,tilt:90});
    const diameter=.105*getView(goal).r*(o.outer?OUTER_RATIO:1);
    const fit=Math.min((innerWidth-(innerWidth<=770?42:168))*.91,
      (innerHeight-(innerHeight<551?134:innerWidth<=770?399:231))*.88);
    goal.zoom=clamp(Math.max(148,fit)/diameter,5,maxZoom());
  }
  const angle={'3d':startingTilt(),top:90,side:7}[name];
  if(angle)Object.assign(goal,{tilt:angle,zoom:1,tx:0,ty:0});
  all('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===name)));
  dirty=true;
}
function centralMap(){
  
  Object.assign(o,{outer:false,atlas:true,marker:false,spin:0,orbits:false,dome:false,
    labels:false,sun:false,moon:false,shading:false});
  selectMode('top',true);goal.yaw=0;
}
function beyondCenter(camera){
  return o.outer&&o.hive&&(camera.zoom<.69);
}
function matchMode(){
  const m=beyondCenter(goal)?'hive':goal.tilt>89?(!selectedCode&&tiled()&&goal.zoom>=10&&Math.hypot(goal.tx,goal.ty)<.205?'north':'top'):goal.tilt<=8?'side':'3d';
  if(mode!==m){mode=m;all('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===m)))}
}
function visitIce(){
  Object.assign(o,{outer:true,atlas:true,expanded:true,spin:0,marker:false});
  selectMode('top');
  const radius=centralView(goal).r;
  // Match the Antarctic coast in the 107× reference view. Fit both shores
  // on narrow screens and approach over the shortest angle.
  const zoom=clamp(Math.min(107,innerWidth*5.4/radius),1,maxZoom());
  Object.assign(goal,{zoom,tx:innerWidth<700?-.985:-.966,ty:0,
                     yaw:cam.yaw+wrapX((-12-cam.yaw)/180)*180});
  matchMode();dirty=true;
}
function visitHive(){selectMode('hive')}
function enterHive(){
  Object.assign(goal,{tx:0,ty:0,zoom:.224,tilt:44});
  matchMode();dirty=true;
}
function displayHive(){
  const nav=$('#hiveNav');
  const hidden=!beyondCenter(cam)||!$('#detail').hidden;
  if(nav.hidden!==hidden)nav.hidden=hidden;
  if(nav.hidden)return;
  const label=goal.zoom<.14?tr("Fly inside"):tr("To exit");
  if($('#worldName').textContent!==label)$('#worldName').textContent=label;
}
$('#worldPrev').onclick=()=>turn(goal.yaw-30,goal.tilt);
$('#worldNext').onclick=()=>turn(goal.yaw+30,goal.tilt);
$('#worldName').onclick=()=>{
  if(goal.zoom<.14)enterHive();
  else{Object.assign(goal,{zoom:.067,tilt:54,tx:0,ty:0});matchMode();dirty=true}
};
$('#worldHome').onclick=()=>{homeView();stage.focus({preventScroll:true})};

let lastWorldTap=-Infinity;
function pickWorld(x,y){
  if(!beyondCenter(cam))return false;
  const hit=screenToDisk(v,x,y);
  if(!hit)return false;
  const [u,w]=Hive.unbend(hit[0]*OUTER_RATIO,hit[1]*OUTER_RATIO,v);
  if(Math.hypot(u,w)>9)return false;
  lastWorldTap=performance.now();
  if(cam.zoom<.14)enterHive();
  else if(Math.hypot(u,w)<1.5)homeView();
  else{
    const cell=Hive.nearest(u,w);
    Object.assign(goal,{tx:cell.x/OUTER_RATIO,ty:cell.y/OUTER_RATIO,zoom:.26});
    constrain();matchMode();dirty=true;
  }
  return true;
}
const pointers=new Map();
let moved=false,rotateDrag=false,gesture=null;
function point(e){return {x:e.clientX,y:e.clientY}}
stage.onpointerdown=e=>{
  if(pointers.size>=2)return;
  stage.setPointerCapture(e.pointerId);
  moved=pointers.size>0;
  if(!moved)rotateDrag=e.button===2||e.shiftKey||e.altKey;
  pointers.set(e.pointerId,point(e));$('#tip').hidden=true;
  if(pointers.size===2)beginPinch();
};
function takeControl(){
  // Interrupt a long preset flight at the visible pose, before choosing
  // the pinch anchor or converting screen motion into map distance.
  if(Math.abs(Math.log(goal.zoom/cam.zoom))>.65||
     !followingPan()&&Math.hypot(goal.tx-cam.tx,goal.ty-cam.ty)*cam.zoom>2){
    Object.assign(goal,cam);
    matchMode();
  }
}
function manualZoom(f,cx,cy){
  // Keep accumulating wheel bursts, but reverse a long flight at the
  // visible scale instead of stepping back from its distant endpoint.
  if((goal.zoom-cam.zoom)*(f-1)<0)takeControl();
  zoom(f,cx,cy);
}
function beginPinch(){
  takeControl();
  const [a,b]=pointers.values();
  gesture={...pinch(),pose:{...goal},twist:0,ay:a.y,by:b.y};
}
function pinch(){
  const [a,b]=pointers.values();
  return {a:Math.atan2(a.y-b.y,a.x-b.x),d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),x:(a.x+b.x)/2,y:(a.y+b.y)/2};
}
stage.onpointermove=e=>{
  if(!pointers.has(e.pointerId)||!v)return;
  const old=pointers.get(e.pointerId),dx=e.clientX-old.x,dy=e.clientY-old.y;
  if(!moved&&Math.hypot(dx,dy)<3)return;
  if(!moved)takeControl();
  moved=true;
  const previous=gesture&&pinch();
  pointers.set(e.pointerId,point(e));
  if(gesture){
    // Touch events arrive separately. Recompute from the initial pose so
    // alternating fingers do not accumulate drift or tilt on a pinch.
    const q=pinch(),start=gesture,[a,b]=pointers.values();
    start.twist+=wrapX((q.a-previous.a)/Math.PI)*180;
    Object.assign(goal,start.pose);
    const dyA=a.y-start.ay,dyB=b.y-start.by;
    const slide=dyA*dyB>0?Math.sign(dyA)*Math.min(Math.abs(dyA),Math.abs(dyB)):0;
    zoom(q.d/start.d,start.x,start.y);
    turn(goal.yaw+start.twist,goal.tilt+slide*.32);
  }else if(rotateDrag){
    turn(goal.yaw-dx*150/Math.max(360,innerWidth*.65),goal.tilt+dy*90/Math.max(320,innerHeight*.66));
  }else pan(dx,dy);
  dirty=true;
};
function releasePointer(e){
  if(!pointers.delete(e.pointerId))return false;
  gesture=null;dirty=true;
  return true;
}
stage.onpointercancel=stage.onlostpointercapture=releasePointer;
stage.onpointerup=e=>{
  if(!releasePointer(e)||!v||moved||e.button!==0)return;
  if(document.body.classList.contains('clean-view')){CameraTours.stop();return}
  const {x,y}=point(e);
  if(Lookout.flat()){
    if(active){closePanel(false);return}
    const pos=pickPoint(v,x,y);
    if(pos){Object.assign(o,pos,{marker:true});dirty=true}
    return;
  }
  if(active&&active!=='observer'){closePanel(false);return}
  if(playing&&o.waves>0)o.waterTap=waterContact(v,x,y,o,renderer?.districts);
  if(pickWorld(x,y))return;
  if(Object.values(bodies).some(([cx,cy,r])=>Math.hypot(x-cx,y-cy)<Math.max(20,r+5))){
    showPanel('celestial');return;
  }
  const geo=pickPoint(v,x,y);
  const outerHit=!geo&&o.outer&&screenToDisk(v,x,y,true);
  if(outerHit&&Math.hypot(...outerHit)*OUTER_RATIO<=1){
    o.realmLabels=!o.realmLabels;dirty=true;
    if(active)closePanel(false);
    notice(o.realmLabels?tr("Land names shown"):tr("Land names hidden"));return;
  }
  if(geo){
    Object.assign(o,geo,{marker:true});showPanel('observer');dirty=true;
  }else if(geo){showPanel('layers')}
  else closePanel(false);
};
stage.oncontextmenu=e=>e.preventDefault();
stage.ondblclick=e=>{
  if(!tiled()||performance.now()-lastWorldTap<450)return;
  closePanel(false);o.marker=false;manualZoom(2,e.clientX,e.clientY);
};
// A tap returns to the saved shot. For gestures hand control to the user
// before computing the pinch anchor or the first pan delta.
stage.addEventListener('pointerdown',()=>{
  if(pointers.size&&CameraTours.active())CameraTours.stop(true);
},true);
stage.addEventListener('pointermove',e=>{
  if(!CameraTours.active())return;
  const old=pointers.get(e.pointerId);
  if(old&&Math.hypot(e.clientX-old.x,e.clientY-old.y)>=3)CameraTours.stop(true);
},true);
stage.addEventListener('wheel',e=>{
  if(e.ctrlKey&&Math.abs(e.deltaY)>60)return;
  if(CameraTours.active())CameraTours.stop(true);
  e.preventDefault();manualZoom(Math.exp(-clamp(e.deltaY,-240,240)*.0016),e.clientX,e.clientY);
},{passive:false});
let seeking=false,seekDay;
scrub.onpointerdown=()=>{seeking=true;seekDay=Math.floor(time/DAY)*DAY};
scrub.oninput=()=>{
  const seconds=Math.min(+scrub.value,86399);
  setTime((seeking?seekDay:Math.floor(time/DAY)*DAY)+seconds*1000);
  track(scrub);
};
function endSeek(){seeking=false;dirty=true}
scrub.onchange=endSeek;scrub.onpointerup=endSeek;scrub.onpointercancel=endSeek;
function track(el){el.style.setProperty('--pos',(el.value-el.min)*100/(el.max-el.min)+'%')}
$('#ticks').innerHTML='<i></i>'.repeat(97);
$('#prev').onclick=()=>setTime(time-3600000);
$('#next').onclick=()=>setTime(time+3600000);
$('#play').onclick=()=>play(!playing);
$('#plus').onclick=()=>manualZoom(1.25);
$('#minus').onclick=()=>manualZoom(.8);
$('#compass').onclick=()=>{o.spin=0;turn(360*Math.round(goal.yaw/360),goal.tilt)};
function homeView(){
  if(!o.dome&&!o.sun&&!o.moon&&!o.outer&&tiled()){
    for(const k of ['outer','dome','sun','moon','labels','orbits','shading'])o[k]=defaults[k];
  }
  selectMode('3d',true);
}
$('#resetView').onclick=homeView;
function angleButton(name){
  closePanel(false);
  // An angle change in the hive must not send the viewer through the
  // water to the map. Retain the orbit target, distance and current yaw.
  const tilt={'3d':54,top:90,side:23}[name];
  if(tilt&&beyondCenter(goal)){
    turn(goal.yaw,tilt);
    mode=name;
    all('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===name)));
  }else selectMode(name);
}
all('[data-mode]').forEach(b=>b.onclick=()=>angleButton(b.dataset.mode));
function now(){setTime(Date.now());setSpeed(1);play(true);realtime=true;closePanel(false);notice(tr("Time set to current UTC"))}
$('#now').onclick=now;
function notice(message){
  $('#message').textContent=message;$('#message').hidden=false;
  clearTimeout(notice.timer);notice.timer=setTimeout(()=>$('#message').hidden=true,2600);
}
$('#fullscreen').onclick=async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  }catch{notice(tr("This browser doesn’t support full screen"))}
};
document.onfullscreenchange=()=>{
  $('#fullscreen').innerHTML=icon(document.fullscreenElement?'shrink':'expand');
  $('#fullscreen').setAttribute('aria-label',document.fullscreenElement?tr("Exit full screen"):tr("Full screen"));
};
// Store UTF-8 data credits in the PNG without reading back or recompressing
// the pixels. A canvas PNG always ends in the 12-byte IEND chunk.
function snapshotPng(blob,credit){
  const text='HIVEMAP\n'+credit+'\nhttps://github.com/nyronkeel/hivemap#sources-and-licenses';
  const body=new TextEncoder().encode('iTXtDescription\0\0\0\0\0'+text);
  const chunk=new Uint8Array(body.length+8),view=new DataView(chunk.buffer);
  view.setUint32(0,body.length-4);
  chunk.set(body,4);
  let crc=-1;
  for(const byte of body){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  view.setUint32(chunk.length-4,~crc);
  return new Blob([blob.slice(0,-12),chunk,blob.slice(-12)],{type:'image/png'});
}
async function saveSnapshot(shot,file,caption){
  const credit=[];
  if(renderer?.districts?.current())credit.push('OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors · VersaTiles · Mapzen · © Mapterhorn','NYC Open Data · IGN BD TOPO · Microsoft · GeoNames');
  else if(renderer?.regionalWater)credit.push("© OpenStreetMap contributors · VersaTiles");
  if(caption)credit.push(caption);
  const logo=$('img.logo'),{width,height}=shot.canvas;
  if(!logo.complete)await logo.decode().catch(()=>{});
  const size=Math.min(width/10,height/4,Math.max(14,Math.round(Math.min(width,height)/48)));
  shot.shadowColor='#031022';shot.shadowBlur=size*.25;
  shot.strokeStyle='#031022c9';shot.lineWidth=size*.15;shot.lineJoin='round';
  shot.letterSpacing=size*.08+'px';
  let x=size;
  if(logo.naturalWidth){
    shot.drawImage(logo,x,height-size*3,size*2,size*2);
    x+=size*2.35;
  }
  shot.font='750 '+size+'px Inter,Arial,sans-serif';
  for(const [part,color] of [['HIVE','#f2f7ff'],['MAP','#9cecff']]){
    shot.fillStyle=color;
    shot.strokeText(part,x,height-size*1.63);
    shot.fillText(part,x,height-size*1.63);
    x+=shot.measureText(part).width;
  }
  const blob=await new Promise(resolve=>shot.canvas.toBlob(resolve,'image/png'));
  if(!blob)throw Error('PNG encoding failed');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(snapshotPng(blob,credit.join('\n')));
  link.download='HiveMap-'+file+'.png';
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
  notice(tr("Map snapshot created"));
}
// One still uses its own pixel budget. Keep the CSS projection (including
// portrait and off-axis lenses) independent of DPI and playback quality.
function snapshotSize(w,h,compact){
  const scale=Math.min((compact?2560:3840)/Math.max(w,h),
    Math.sqrt((compact?4000000:3840*2160)/(w*h)));
  return {width:Math.max(1,Math.round(w*scale)),height:Math.max(1,Math.round(h*scale))};
}
function snapshotLoading(){
  if(Lookout.active()&&Lookout.detached())return false;
  const ground=renderer.groundStats?.();
  return renderer.terrainLinks||ground?.loading||ground?.refining||renderer.districts?.loading?.()||Telescope.loading();
}
function composeSnapshot(shot,sky,decorate){
  const {width,height}=shot.canvas;
  // The overlay was drawn at export resolution. Composite behind it
  // before returning to the event loop: WebGL's back buffer is transient.
  shot.resetTransform();
  shot.globalCompositeOperation='destination-over';
  if(Lookout.active()&&Lookout.detached())shot.drawImage(sky,0,0);
  else{
    if(gpu){
      const gl=sceneCanvas.getContext('webgl2');
      if(gl.isContextLost()||gl.drawingBufferWidth!==width||gl.drawingBufferHeight!==height)
        throw Error('Snapshot framebuffer unavailable');
    }
    shot.drawImage(earth,0,0);
    shot.globalAlpha=o.stars/100;
    shot.drawImage(stars,0,0,width,height);
  }
  shot.globalAlpha=1;
  shot.fillStyle='#030814';shot.fillRect(0,0,width,height);
  shot.globalCompositeOperation='source-over';
  if(decorate){shot.save();shot.scale(width/innerWidth,height/innerHeight);decorate(shot);shot.restore()}
}
let encodingSnapshot=false;
// The sky catalogue and telescope optics belong to the open observer.
// Keep that view mounted during an asynchronous tile/GL wait. Release
// the controls as soon as the pixels are copied, before encoding starts.
function holdObserver(signal){
  if(!Lookout.active()&&!Telescope.active())return;
  const hold=e=>{
    if(e.type==='keydown'&&(e.key==='Tab'||e.ctrlKey||e.altKey||e.metaKey))return;
    e.stopPropagation();
    e.preventDefault();
  };
  for(const name of ['keydown','pointerdown','click','wheel','cancel'])
    document.addEventListener(name,hold,{capture:true,passive:false,signal});
}
async function captureSnapshot(file,caption,decorate){
  if(!ready||snapshotPending||encodingSnapshot||!innerWidth||!innerHeight)return;
  const w=innerWidth,h=innerHeight,engine=renderer;
  const size=snapshotSize(w,h,!gpu||renderer.compact||navigator.deviceMemory<=4);
  const frame={cam:{...cam},options:{...o,quality:1.4,playbackPreview:false},
    lens:streetLens&&{...streetLens},time,elapsed,mistClock,cloudShift,selectedCode};
  const deadline=performance.now()+15000;
  const observer=new AbortController();
  let shot;
  snapshotPending=true;
  notice(tr("Rendering snapshot…"));
  try{
    holdObserver(observer.signal);
    shot=layer(size.width,size.height);
    // Streaming callbacks still run. Never step the camera or advance
    // simulation time to obtain a better version of the requested pose.
    for(;;){
      if(!ready||renderer!==engine||innerWidth!==w||innerHeight!==h||performance.now()>deadline)
        throw Error('Snapshot interrupted');
      if(renderer.busy?.()){await new Promise(requestAnimationFrame);continue}
      // A frozen view must never re-enable a data source the user
      // turned off while waiting for the GPU or a missing tile.
      frame.options.onlineCities &&= o.onlineCities;
      frame.options.onlineWeather &&= o.onlineWeather;
      const live={cam,goal,o,streetLens,time,elapsed,mistClock,cloudShift,selectedCode,wide,v,bodies};
      try{
        ({cam,options:o,lens:streetLens,time,elapsed,mistClock,cloudShift,selectedCode}=frame);
        goal=cam;
        if(snapshotLoading()){
          // Give streaming a chance to schedule the next road band or
          // finish a fade without drawing a 4K frame for each tile.
          render();
        }else if(Lookout.withSnapshot(size.width,size.height,sky=>{
          o.playbackPreview=false;
          if(renderFrame(shot,size)===false)return false;
          composeSnapshot(shot,sky,decorate);
          return true;
        }))break;
      }finally{
        ({cam,goal,o,streetLens,time,elapsed,mistClock,cloudShift,selectedCode,wide,v,bodies}=live);
      }
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    observer.abort();
    snapshotPending=false;dirty=true;
    encodingSnapshot=true;
    await saveSnapshot(shot,file,caption);
  }catch{
    notice(tr("Couldn’t create snapshot"));
  }finally{
    observer.abort();
    snapshotPending=encodingSnapshot=false;dirty=true;
    if(shot)shot.canvas.width=1;
  }
}
$('#photo').onclick=()=>{
  let weather='';
  if(o.clouds){
    const m=meteo.state();
    weather=m.forecast?'NOAA GFS · '+new Date(m.forecast.time).toISOString().slice(0,16).replace('T',' ')+' UTC'+
      (m.valid?'':(" "+tr("· previous forecast"))):tr("Simulated clouds");
  }
  captureSnapshot(new Date(time).toISOString().slice(0,19).replaceAll(':','-'),weather);
};

const captions={tours:tr("Camera tours"),orloj:tr("How the Orloj works"),countries:tr("Countries, cities and streets"),weather:tr("Clouds and wind"),belt:tr("Lands beyond the ice"),rare:tr("Island guide"),settings:tr("Settings"),layers:tr("Map layers"),celestial:tr("Sun and Moon"),dome:tr("Sky dome"),observer:tr("Observer"),help:tr("About HIVEMAP"),date:tr("Date and time"),speed:tr("Playback speed")};
function checkbox(key,text){
  return '<label>'+text+'<input type="checkbox" role="switch" data-key="'+key+'" '+(o[key]?'checked':'')+'></label>';
}
function sourceSettings(){
  const generated=window.surfaceSource==='generated';
  return '<label class="locale" for="surfaceSource">'+tr("Surface textures")+
    '<select id="surfaceSource" aria-describedby="surfaceHint">'+
    '<option value="original"'+(generated?'':' selected')+'>'+tr("From open sources")+'</option>'+
    '<option value="generated"'+(generated?' selected':'')+'>'+tr("HIVEMAP · procedural")+'</option></select></label>'+
    '<p class="source" id="surfaceHint">'+tr("Changing textures reloads the map at this view")+'</p>'+
    (webSources?(gpu?checkbox('onlineCities',tr("Online city data")):'')+checkbox('onlineWeather',tr("Online forecasts"))+
      '<p class="source">'+tr("Map providers receive tile requests for the area in view. Search stays on this device")+'</p>':'');
}
// One complete texture set per scene, including the fallback canvas. Save
// the camera in this tab's current entry only, never in the request URL.
function changeSurfaceSource(value,keepView=true){
  if(!['original','generated'].includes(value)||value===window.surfaceSource)return;
  const url=new URL(location.href);
  url.searchParams.set('surface',value);
  try{localStorage.setItem('hivemap.surface',value)}catch{}
  const state=keepView?{source:value,cam,mode,streetLens,selectedCode,time,speed,playing,realtime,
    options:Object.fromEntries(Object.keys(defaults).map(k=>[k,o[k]]))}:null;
  try{
    // Some file viewers reject changing the query of a file: URL.
    history.replaceState({hiveView:state},'',location.protocol==='file:'?location.href:url);
    location.reload();
  }catch{location.replace(url.href)}
}
function restoreSurfaceView(){
  const state=history.state?.hiveView;
  if(!state||state.source!==window.surfaceSource)return false;
  history.replaceState(null,'');
  Object.assign(o,state.options);
  if(!webSources)o.onlineCities=o.onlineWeather=false;
  cam={...state.cam,zoom:Math.min(state.cam.zoom,maxZoom())};
  goal={...cam};mode=state.mode;selectedCode=state.selectedCode;
  streetLens=gpu?state.streetLens:null;
  time=state.realtime?Date.now():state.time;speed=state.speed;
  playing=state.playing;realtime=state.realtime;
  matchMode();
  return true;
}
function range(key,text,min,max,unit='%',step=1){
  const n=Number((camValue(key)??o[key]).toFixed(2));
  return '<label class="range"><span class="value">'+text+'<output data-unit="'+unit+'">'+rangeText(n,unit)+'</output></span><input aria-label="'+text+'" type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+n+'" data-key="'+key+'"></label>';
}
function zoomInput(){
  const v=clamp(goal.zoom,minZoom(),maxZoom());
  return ("<label class=\"range\">"+"<span class=\"value\">"+tr("Scale")+"<output data-unit=\"×\">")+Number(v.toFixed(2))+("×"+"</output>"+"</span>"+"<input aria-label=\""+tr("Scale")+"\" type=\"range\" min=\"")+Math.log2(minZoom())+'" max="'+Math.log2(maxZoom())+'" step="any" value="'+Math.log2(v)+'" data-key="zoom"></label>';
}
function camValue(key){
  return key==='yaw'?((goal.yaw%360+540)%360-180):['tilt','zoom'].includes(key)?goal[key]:null;
}
function control(cmd,label,className=''){
  return '<button data-do="'+cmd+'" class="'+className+'">'+label+'</button>';
}
const options=items=>'<div class="options">'+items.join('')+'</div>';
function rangeText(n,unit){
  return (unit===(" "+tr("km"))?Math.round(n).toLocaleString(HiveI18n.language):Number(Number(n).toFixed(2)))+unit;
}
function camRead(input,n){
  const output=input.parentElement.querySelector('output');
  output.textContent=rangeText(n,output.dataset.unit);input.setAttribute("aria-valuetext",output.textContent);track(input);
}
function syncCamera(){
  for(const key of ['yaw','tilt','zoom']){
    const el=fields.querySelector('[data-key='+key+']');
    if(el&&document.activeElement!==el){
      el.value=key==='zoom'?Math.log2(goal.zoom):camValue(key);camRead(el,camValue(key));
    }
  }
}
function observations(sky){
  const d=$('#obResult');if(!d)return;
  const result=['sun','moon'].map(k=>{
    const pos=Sky.observe(sky[k],o.lat,o.lon);
    return '<h3>'+(k==='sun'?tr("Sun"):tr("Moon"))+("</h3>"+tr("Azimuth")+" ")+pos.az.toFixed(1)+(tr("° · Altitude")+" ")+pos.alt.toFixed(1)+'°';
  }).join('');
  if(d.innerHTML!==result)d.innerHTML=result;
}
function localScaleReport(){
  const place=NATIONS.find(n=>n.code===selectedCode);
  const {lat,lon,name}=place||{lat:o.lat,lon:o.lon,name:tr("Observation point")};
  if(Math.abs(lat)>89.98||place?.code==='ATA')return '';
  const {east,north,area}=Carto.localScale(lat,lon);
  const ratio=n=>n.toLocaleString(HiveI18n.language,{minimumFractionDigits:2,maximumFractionDigits:3})+'×';
  return ("<h3>"+tr("Local scale")+"</h3>"+"<p>")+name+' · '+lat.toFixed(2)+'°, '+lon.toFixed(2)+("°"+"<br>"+tr("Along the parallel")+" ")+ratio(east)+(" "+tr("· along the meridian")+" ")+ratio(north)+("<br>"+tr("By area")+" ")+ratio(area)+("</p>"+"<p class=\"source\">"+tr("1× is the original scale. These factors describe the area around the selected point on the flat map.")+"</p>");
}
function areaPanel(){
  const codes=selectedCode&&selectedCode!=='ATA'&&AREAS[selectedCode]?[selectedCode,'AFR','RUS','GRL']:['AFR','RUS','GRL'];
  return [...new Set(codes)].map(code=>{
    const a=AREAS[code].geodetic;
    const label=code==='AFR'?tr("Africa"):NATIONS.find(n=>n.code===code).name;
    return '<div class="areaRow"><span>'+label+'</span><b>'+a.toLocaleString(HiveI18n.language)+(" "+tr("km²")+"</b>"+"<i style=\"width:")+100*a/AREAS.AFR.geodetic+'%"></i></div>';
  }).join('');
}
function tourButton(id,symbol,title){
  const seconds=CameraTours.duration(id);
  return control('tour-'+id,icon(symbol)+'<span>'+title+'</span><small>'+
    Math.floor(seconds/60)+':'+fmt(seconds%60)+'</small>'+icon('play'),'tour');
}
function panelContent(page){
  switch(page){
    case 'tours':return control('hide-ui',icon('hide')+'<span>'+tr("Hide controls")+'</span><kbd>H</kbd>','tour')+
      '<p>'+tr("Tap the map or press Esc to return")+'</p><h3>'+tr("Looping flights")+'</h3>'+
      tourButton('hive','hive',tr("Worlds beyond the ice"))+
      tourButton('sky','orbit',tr("Under the dome"))+
      tourButton('earth','mountain',tr("Alps to Himalayas"));
    case 'countries':return cityInputs()+
      '<div id="results"></div>'+control('central',icon('map')+(" "+tr("Entire central map")),'chosen')+checkbox('borders',tr("Borders"))+checkbox('names',tr("Country names"))+
      (gpu?control('descent',icon('mountain')+(" "+tr("Descend to terrain"))):("<p>"+tr("Flight requires WebGL 2. You can still use the 2D view.")+"</p>"))+
      ("<p>"+tr("Drag with one finger or the left mouse button to pan. Drag with the right button or hold Shift while dragging to rotate and tilt")+"</p>")+
      ("<h3>"+tr("Areas within outlines")+"</h3>")+areaPanel()+localScaleReport()+
      ("<p class=\"source\">"+tr("Natural Earth · Areas are approximate. The top view shows all countries at the same area scale. The comparison excludes the ice ring and outer lands.")+"</p>");
    case 'weather':return '<div id="weatherReport" role="status"></div>'+(webSources?checkbox('onlineWeather',tr("Online forecasts")):'')+'<hr>'+range('clouds',tr("Cloud opacity"),0,100)+
      range('cloudHeight',tr("Layer altitude"),0,220)+range('wind',tr("Cloud drift"),-200,200)+
      (gpu?checkbox('volume',tr("Volumetric lighting")):("<p>"+tr("Canvas 2D · flat cloud layer")+"</p>"))+
      ("<p>"+tr("The forecast covers the central dome. If data is missing, clouds are based on a previous forecast from the last 72 hours or simulated. Outer clouds and the vortex are simulated separately.")+"</p>")+
      '<p class="source"><a href="https://registry.opendata.aws/noaa-gfs-bdp-pds/" target="_blank" rel="noopener">NOAA GFS</a></p>';
    case 'belt':return control('ocean',icon('horizon')+(" "+tr("Both rings from above")),'chosen')+
      ("<p>"+tr("Select a land to zoom in on it.")+"</p>")+
      rimGroups.map(({title,places})=>'<h3>'+title+'</h3>'+
        options(places.map(place=>control('rim-'+rimPlaces.indexOf(place),place[0])))).join('')+
      control('back',tr("Back to map layers"));
    case 'rare':return ("<p>"+tr("Select a land to visit. The islands were reconstructed from engravings and travelers’ accounts. Their coordinates are approximate.")+"</p>")+
      rareIslands.map((island,i)=>control('island-'+i,island.name)+'<p>'+island.source+'</p>').join('')+control('back',tr("Back to map layers"));
    case 'layers':return control('central',icon('map')+(" "+tr("Entire central map")),!o.outer&&tiled()?'chosen':'')+control('belt',icon('horizon')+(" "+tr("Lands beyond the ice")),o.outer&&o.expanded&&tiled()&&mode!=='hive'?'chosen':'')+
      control('hive',icon('hive')+(" "+tr("Hive of worlds")),mode==='hive'?'chosen':'')+
      control('north',icon('mountain')+tr("Mercator’s four lands"))+
      control('arctic',icon('map')+(" "+tr("Entire Arctic")))+
      control('rare',icon('map')+(" "+tr("Island guide")))+
      (tiled()?checkbox('lost',tr("Islands on early maps")):'')+
      ("<p>"+tr("Islands from early maps are labeled in gold. Other labels are white.")+"</p>")+
      options([control('two',tr("Two belts"))])+("<h3>"+tr("Model")+"</h3>")+checkbox('outer',tr("Outer lands"))+
      (o.outer?checkbox('hive',tr("Neighboring worlds"))+(tiled()?checkbox('expanded',tr("Outer land details")):'')+checkbox('realmLabels',tr("Land names"))+checkbox('currents',tr("Directions of motion"))+checkbox('extra',tr("Outer celestial bodies")):'')+
      checkbox('grid',tr("Geographic grid"))+checkbox('cities',tr("Cities"))+(o.extra&&o.outer?checkbox('labels',tr("Celestial body names")):'')+
      cityLayers()+
      checkbox('shading',tr("Day and night cycle"))+range('clouds',tr("Cloud cover"),0,100)+range('lights',tr("City lights"),0,200)+
      checkbox('polarNames',tr("Geographic labels"));
    case 'celestial':return control('telescope',icon('scope')+(" "+tr("Telescope and sky map")))+checkbox('sun',tr("Sun"))+range('sunKm',tr("Sun height"),1000,8500,(" "+tr("km")),100)+range('sunSize',tr("Sun size"),30,250)+range('bloom',tr("Glow"),0,180)+
      '<hr>'+checkbox('moon',tr("Moon"))+range('moonKm',tr("Moon height"),1000,8500,(" "+tr("km")),100)+range('moonSize',tr("Moon size"),30,250)+checkbox('autoPhase',tr("Moon phase by date"))+
      (!o.autoPhase?range('phase',tr("Lunar cycle"),0,100):'')+
      '<hr>'+checkbox('orbits',tr("Celestial paths"))+(o.extra&&o.outer?checkbox('labels',tr("Celestial body names")):'')+
      ("<p>"+tr("Heights are measured in model kilometers. Orbits run beneath the dome. Near the edge, the space under the dome limits their height. Celestial bodies are enlarged for visibility.")+"</p>");
    case 'dome':return control('hive',icon('hive')+(" "+tr("Show entire hive")),mode==='hive'?'chosen':'')+
      control('ice',icon('dome')+(" "+tr("To the ice ring")))+
      ("<h3>"+tr("Hive ocean")+"</h3>")+checkbox('ocean',tr("Water above the domes"))+
      (o.ocean?range('waterLevel',tr("Cave water level"),50,70)+range('iceCover',tr("Floating ice"),0,100):'')+
      range('waves',tr("Wave intensity"),0,130)+range('foam',tr("Wave crest foam"),0,120)+
      range('fog',tr("Fog density"),0,150)+("<h3>"+tr("Cells")+"</h3>")+checkbox('shells',tr("Cell domes"))+
      (o.shells?checkbox('nested',tr("Ring domes"))+range('shellOpacity',tr("Glass opacity"),0,100)+range('shellHeight',tr("Dome height"),25,160):'')+
      range('stars',tr("Stars beneath the domes"),0,100)+control('telescope',icon('scope')+(" "+tr("Open telescope")))+
      ("<h3>"+tr("Central dome")+"</h3>")+checkbox('dome',tr("Show dome"))+checkbox('meridians',tr("Dome grid"))+range('opacity',tr("Dome opacity"),0,100)+
      range('domeKm',tr("Vault height"),12000,20000,(" "+tr("km")),100)+checkbox('iceAnchor',tr("Base on ice"))+
      (o.iceAnchor?("<p>"+tr("The dome rests on the Antarctic ridge. As you descend, the glass gradually fades from view.")+"</p>"):
        range('radius',tr("Dome radius"),100,155)+("<p>"+tr("If the radius exceeds 100%, the base may extend beyond the ice belt.")+"</p>"))+
      control('domeReset',tr("Original shape"));
    case 'orloj':return Lookout.help();
    case 'observer':return control('look',icon('horizon')+(" "+tr("Ground")),'primary')+options([control('globeSky',tr("Sky")),control('orloj',tr("Orloj"))])+
      ("<p>"+tr("Choose a point on the map or use the sliders. Select the UTC clock to change the time.")+"</p>")+checkbox('marker',tr("Observer marker"))+
      range('lat',tr("Latitude"),-90,90,'°',.01)+range('lon',tr("Longitude"),-180,180,'°',.01)+checkbox('rays',tr("Lines to celestial bodies"))+
      ("<div class=\"data\" id=\"obResult\">"+"</div>"+"<p>"+tr("Altitudes are calculated using the WGS84 ellipsoid without refraction. You can enable atmospheric correction separately in Ground view.")+"</p>")+control('visit',tr("Zoom to point"));
    case 'date':return ("<label class=\"row\">"+tr("Date")+"<input id=\"dayInput\" type=\"date\" min=\"1410-01-01\" max=\"2100-12-31\" required value=\"")+new Date(time).toISOString().slice(0,10)+'"></label>'+
      '<label class="row">UTC<input id="hourInput" type="time" step="1" required value="'+new Date(time).toISOString().slice(11,19)+'"></label>'+
      control('date',tr("Apply"),'primary')+("<h3>"+tr("Events in the selected year")+"</h3>")+options([tr("Equinox · March"),tr("Solstice · June"),tr("Equinox · September"),tr("Solstice · December")].map((l,i)=>control('season-'+i,l)))+
      control('now',tr("Current time"))+("<p>"+tr("1410–2100 · Gregorian calendar, UTC. Celestial positions are approximate for dates in the distant past.")+"</p>");
    case 'speed':return options([-3600,-60,1,30,60,300,900,3600,7200,86400].map(n=>control('rate:'+n,n+'×',n===speed?'chosen':'')))+
      ("<p>"+tr("A negative speed runs time backward.")+"</p>");
    case 'settings':return HiveI18n.selector()+sourceSettings()+("<h3>"+tr("Camera")+"</h3>")+(gpu?control('descent',icon('mountain')+(" "+tr("Descend to terrain"))):control('retry3d',tr("Retry 3D")))+
      zoomInput()+range('tilt',tr("Tilt"),4,90,'°')+range('yaw',tr("Camera longitude"),-180,180,'°')+range('spin',tr("Auto-rotate"),-15,15,tr("°/s"))+
      ("<h3>"+tr("Graphics")+"</h3>"+"<select aria-label=\""+tr("Graphics quality")+"\" data-key=\"quality\">")+[[.7,tr("Eco")],[1,tr("Standard")],[1.4,tr("High")]].map(([n,l])=>'<option value="'+n+'" '+(o.quality===n?'selected':'')+'>'+l+'</option>').join('')+'</select>'+
      range('stars',tr("Starry sky"),0,100)+range('atmosphere',tr("Atmosphere"),0,150)+
      range('brightness',tr("Map brightness"),50,150)+range('terrain',tr("Terrain"),0,200)+range('glint',tr("Reflections on water"),0,150)+range('wind',tr("Cloud drift"),-100,100)+
      ("<h3>"+tr("Scene presets")+"</h3>")+options([control('cinema',tr("Single dome")),control('north',tr("Four lands")),control('light',tr("Full daylight"))])+
      '<hr>'+control('reset',tr("Reset all settings"))+("<p>"+tr("Graphics mode ·")+" ")+(gpu?(presentation?'Three.js · Canvas 2D':'Three.js · WebGL 2'):'Canvas 2D')+'</p>';
    case 'help':return projectInfo()+("<p>"+tr("Select Hive to see the cave entrance, then Fly inside to explore. Choose To Earth or zoom in on the center to hide neighboring cells")+"</p>"+"<p>"+tr("Open the Island guide in Map layers to visit individual islands. Pole zooms in on the polar archipelago. Lands beyond the ice opens two rings of outer lands.")+"</p>"+"<p>"+tr("The pole is at the center of the overview map. Lines of latitude form rings. Outlines are adjusted toward the south. The grid preserves the relative areas of present-day countries. Lengths and angles depend on location. Antarctica forms an ice ring around the central map.")+"</p>")+
      ("<p>"+tr("The Sun and Moon are projected onto the dome using approximate astronomical coordinates.")+"</p>")+
      ("<h3>"+tr("Hive")+"</h3>"+"<p>"+tr("Zoom out or choose Hive to see neighboring worlds. Select a cell to zoom in. Choose 3D view to return to the center. Adjust the glass height and transparency under Sky dome.")+"</p>")+
      ("<h3>"+tr("Controls")+"</h3>"+"<p>"+tr("Drag with one finger to pan. Pinch to zoom, twist two fingers to rotate, or slide both up or down to tilt")+"</p>"+"<p>"+tr("Drag with the left mouse button to pan. Drag with the right button or hold Shift while dragging to rotate and tilt. Zoom with the wheel or + and −. Use the arrow keys to turn and W, A, S and D to move. The magnifying glass opens the country list. The cloud opens weather controls")+"</p>")+
      ("<p>"+tr("Press G for Ground view or T for the telescope. Select a point on the central map to place the observer, or tap the outer ocean to toggle land names. Space starts or pauses time. R resets the view and Esc closes the panel.")+"</p>")+
      ("<h3>"+tr("Sources")+"</h3>"+"<p>"+"<a href=\"https://walter.bislins.ch/bloge/index.asp?page=Source+Code%3A+FE%2DDome+App\" target=\"_blank\" rel=\"noopener\">"+"Walter Bislin"+"</a>"+"</p>")+
      '<p><a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a> (CC BY 4.0) · Natural Earth</p>'+
      ("<p>"+tr("Satellite data from NASA, GEBCO and VIIRS. Moon ·")+" "+"<a href=\"https://www.solarsystemscope.com/textures/\" target=\"_blank\" rel=\"noopener\">"+"Solar System Scope"+"</a>"+" (CC BY 4.0)."+"</p>");
  }
}
function renderSearch(query=''){
  const {names,city,cc,countryFirst}=countrySearch(query.trim());
  cityFind(city,cc,countryFirst);
  const box=$('#results'),nearby=$('#nearby');
  if(countryFirst)nearby.before(box);else nearby.after(box);
  box.innerHTML=names.map(n=>control('country-'+n.code,'<span>'+n.name+'</span><small>'+n.code+'</small>','country'+(selectedCode===n.code?' chosen':''))).join('');
  box.scrollTop=0;
}
function weatherStatus(){
  const m=meteo.state(),stamp=t=>t?new Date(t).toLocaleString(HiveI18n.language,{timeZone:'UTC',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})+' UTC':'…';
  const wx=$('#weatherReport');if(!wx)return;
  wx.replaceChildren();
  const status=document.createElement('strong');
  status.textContent=m.timeStatus||tr("Checking data…");wx.append(status);
  if(m.forecast)wx.append(document.createElement('br'),(m.gfsLive?tr("GFS forecast ·"):tr("Saved GFS data ·"))+" "+stamp(m.forecast.time));
}
function updatePanel(){
  const scroll=fields.scrollTop;
  fields.innerHTML=panelContent(active);
  if(active==='countries')renderSearch();
  if(active==='weather')weatherStatus();
  fields.querySelectorAll('input[type=range]').forEach(track);
  fields.scrollTop=scroll;
  if(active==='observer')observations(Sky.at(time));
}
function showPanel(page){
  opener=$('[data-panel="'+(['belt','rare'].includes(page)?'layers':page)+'"]');
  active=page;panel.dataset.page=page;
  $('#panelTitle').textContent=captions[page];
  all('[data-panel]').forEach(n=>n.setAttribute('aria-expanded',String(n===opener)));
  $('#tip').hidden=true;panel.hidden=false;
  fields.scrollTop=0;updatePanel();$(page==='countries'?'#countryQuery':'#close').focus({preventScroll:true});
}
function closePanel(focus=true){
  CityCatalog.search("",null);cityResults=[];
  if(!active)return;
  active='';panel.hidden=true;fields.replaceChildren();
  opener?.setAttribute('aria-expanded','false');
  if(focus)opener?.focus({preventScroll:true});
}
$('#close').onclick=()=>closePanel();
all('[data-panel]').forEach(n=>{
  n.setAttribute('aria-controls','panel');n.setAttribute('aria-expanded','false');
  n.onclick=()=>active===n.dataset.panel?closePanel():showPanel(n.dataset.panel);
});
function selectSearchResult(){
  const nearby=$('#nearby');
  if(nearby.hasAttribute('aria-busy'))nearby.dataset.submit='true';
  else $('#results button, #nearby button')?.click();
}
fields.onkeydown=e=>{
  if(e.target.id!=='countryQuery'||e.key!=='Enter'||e.isComposing)return;
  e.preventDefault();
  selectSearchResult();
};
fields.addEventListener('change',event=>{
  if(event.target.id==='language')HiveI18n.change(event.target.value);
  if(event.target.id==='surfaceSource')changeSurfaceSource(event.target.value);
});
fields.oninput=e=>{
  if(e.target.id==='countryQuery'){renderSearch(e.target.value);return}
  const n=e.target,k=n.dataset.key;if(!k)return;
  const val=n.type==='checkbox'?n.checked:k==='zoom'?Math.pow(2,+n.value):+n.value;
  if(n.type==='range')camRead(n,val);
  if(k==='zoom')zoom(val/goal.zoom,null,null,true);
  else if(camValue(k)!==null){turn(k==='yaw'?val:goal.yaw,k==='tilt'?val:goal.tilt);if(k==='yaw'){o.spin=0;const rot=$('[data-key=spin]');rot.value=0;camRead(rot,0)}matchMode()}
  else{
    o[k]=val;
    if(o.beltSky&&Object.hasOwn(o.beltSky,k))o.beltSky[k]=val;
  }
  if(k==='iceAnchor'&&val)o.radius=defaults.radius;
  if(k==='quality')resolution();
  if(k==='onlineCities'||k==='onlineWeather'){
    try{localStorage.setItem('hivemap.'+k,val?'on':'off')}catch{}
    if(k==='onlineWeather')meteo.follow(time,playing?speed:0,val);
  }
  if(k==='lat'||k==='lon'){o.marker=true;$('[data-key=marker]').checked=true}
  if(k==='outer'||k==='hive'){
    if(!val&&(mode==='hive'||beyondCenter(cam)))selectMode('3d',true);
    else if(k==='outer'&&goal.zoom>1)goal.zoom=clamp(goal.zoom*(val?1/OUTER_RATIO:OUTER_RATIO),1,maxZoom());
    goal.zoom=Math.max(goal.zoom,minZoom());constrain();matchMode();
  }
  if(['autoPhase','extra','outer','hive','shells','ocean','iceAnchor'].includes(k)){updatePanel();$('[data-key="'+k+'"]').focus({preventScroll:true})}
  dirty=true;
};
function visitBelt(index=-1){
  // Hide the sky in this overhead chart only. Keep any changes made in
  // the controls when returning to the angled views.
  const skyKeys=['dome','sun','moon','labels','orbits','shading','clouds','realmLabels'];
  const source=!o.dome&&!o.sun&&!o.moon&&!o.outer&&tiled()?defaults:o;
  o.beltSky??=Object.fromEntries(skyKeys.map(k=>[k,source[k]]));
  Object.assign(o,{outer:true,atlas:true,expanded:true,realmLabels:true,currents:false,
    extra:false,marker:false,spin:0,clouds:10,shading:false,orbits:false,
    dome:false,sun:false,moon:false,labels:false});
  selectMode('top');goal.yaw=0;
  if(index<0)return;
  const [name,x,y,width]=rimPlaces[index];
  const dest=getView(goal);
  const room=Math.max(140,Math.min(innerWidth*.81,innerHeight*.63,dest.r*1.76));
  goal.zoom=clamp(room*448/(dest.r*width),2,Math.min(16,maxZoom()));
  [goal.tx,goal.ty]=rimPosition(x,y);
  notice(name+' · '+rimGroups.find(g=>g.places.includes(rimPlaces[index])).title.toLowerCase());
}
fields.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  const cmd=b.dataset.do;
  if(!cmd||cityGo(cmd))return;
  if(cmd==='hide-ui'||cmd.startsWith('tour-')){
    CameraTours.start(cmd==='hide-ui'?null:cmd.slice(5));return;
  }
  if(['look','globeSky','orloj'].includes(cmd)){
    Lookout.open({look:'ground',globeSky:'dome',orloj:'clock'}[cmd]);return;
  }
  if(cmd==='visit'&&Lookout.active())Lookout.exit();
  if(cmd==='telescope'){closePanel(false);Telescope.open();return}
  if(cmd==='retry3d'){closePanel(false);retry3D();return}
  if(cmd==='descent'){descend();return}
  if(cmd==='central'){centralMap();closePanel(false);return}
  if(cmd.startsWith('country-')){visitCountry(NATIONS.find(n=>n.code===cmd.slice(8)));return}
  if(cmd==='back'){showPanel('layers');return}
  if(cmd==='rare'){showPanel('rare');return}
  if(cmd==='belt'){showPanel('belt');return}
  if(cmd==='hive'){visitHive();closePanel(false);stage.focus({preventScroll:true});return}
  if(cmd==='ocean'||cmd.startsWith('rim-')){
    visitBelt(cmd==='ocean'?-1:Number(cmd.slice(4)));closePanel(false);stage.focus({preventScroll:true});return;
  }
  if(cmd.startsWith('island-')){
    const target=rareIslands[+cmd.slice(7)];
    selectMode('north');o.lost=true;
    const dest=getView({...goal,zoom:1});
    const radius=dest.r*(o.outer?OUTER_RATIO:1);
    goal.zoom=clamp(Math.min(innerWidth*.48,innerHeight*.43)/(radius*target.size*2),3,200);
    [goal.tx,goal.ty]=Carto.xy(target.lat,target.lon);
    closePanel(false);notice(target.name);return;
  }
  if(cmd==='north'||cmd==='arctic'){
    selectMode('north');
    if(cmd==='arctic')goal.zoom*=.42;
    closePanel(false);return;
  }
  if(cmd.startsWith('rate:')){setSpeed(+cmd.slice(5));play(true)}
  if(cmd==='date'||cmd.startsWith('season')){
    const di=$('#dayInput'),ti=$('#hourInput');
    if(!di.reportValidity())return;
    if(cmd!=='date'){
      const moment=new Date(Math.ceil(Sky.events(+di.value.slice(0,4))[+cmd.slice(-1)]/1000)*1000).toISOString();
      di.value=moment.slice(0,10);ti.value=moment.slice(11,19);
    }
    if(!di.reportValidity()||!ti.reportValidity())return;
    play(false);setTime(Date.parse(di.value+'T'+ti.value+'Z'));clock();
  }
  if(cmd==='now')now();
  if(cmd==='visit'){
    flyTo(o.lat,o.lon,.038,62,null);o.marker=true;
  }
  if(cmd==='ice'){
    visitIce();closePanel(false);stage.focus({preventScroll:true});return;
  }
  if(cmd==='domeReset'){
    for(const k of ['dome','opacity','meridians','domeKm','ocean','waterLevel','iceCover','waves','foam','stars','nested','iceAnchor','radius','fog','shells','shellOpacity','shellHeight'])o[k]=defaults[k];
    updatePanel();dirty=true;return;
  }
  if(['reset','two','cinema','light'].includes(cmd)){
    o={...defaults,onlineCities:o.onlineCities,onlineWeather:o.onlineWeather};selectMode('3d',true);setSpeed(60);
    setTime(initialTime);cloudShift=0;resolution();if(cmd==='reset')play(!reduced);
    if(cmd==='cinema'){
      Object.assign(o,{meridians:false,opacity:46,labels:false,orbits:false,bloom:42,outer:false,domeKm:12000,clouds:20,moonSize:145,sunSize:145,stars:45});
      goal.tilt=16;setTime(Date.UTC(2026,8,26,7,30));
      o.autoPhase=false;o.phase=16;
    }
    if(cmd==='light'){o.shading=false;o.meridians=false;o.orbits=false}
    if(cmd==='reset'){setSpeed(1);setTime(Date.now());realtime=playing}
    if(cmd==='reset'){
      o.onlineCities=o.onlineWeather=webSources;
      try{
        for(const key of ['onlineCities','onlineWeather','surface'])localStorage.removeItem('hivemap.'+key);
      }catch{}
      if(window.surfaceSource!=='original')return changeSurfaceSource('original',false);
      notice(tr("Default settings restored"));
    }
  }
  dirty=true;closePanel(false);
};
// One tap keeps the existing step. Holding a key advances by elapsed time,
// regardless of the host keyboard's repeat rate or queued repeat events.
function motionKey(key,amount){
  switch(key){
    case '+':case '=':manualZoom(1.25**amount);break;
    case '-':manualZoom(.8**amount);break;
    case 'w':case 'ц':moveByKey(0,amount);break;
    case 's':case 'ы':moveByKey(0,-amount);break;
    case 'a':case 'ф':moveByKey(amount,0);break;
    case 'd':case 'в':moveByKey(-amount,0);break;
    case 'arrowleft':turn(goal.yaw-6*amount,goal.tilt);break;
    case 'arrowright':turn(goal.yaw+6*amount,goal.tilt);break;
    case 'arrowup':turn(goal.yaw,goal.tilt+4*amount);break;
    case 'arrowdown':turn(goal.yaw,goal.tilt-4*amount);break;
  }
}
function repeatMotion(t){
  for(const press of heldKeys.values()){
    if(t<=press.last)continue;
    motionKey(press.key,(t-press.last)*18/1000);
    press.last=t;
  }
}
document.addEventListener('keyup',e=>{
  const code=e.code||e.key;
  if(!heldKeys.has(code))return;
  // A press and release can both arrive before the GPU is ready.
  repeatMotion(e.timeStamp);
  heldKeys.delete(code);
});
window.addEventListener('blur',()=>heldKeys.clear());
document.addEventListener('pointerdown',()=>heldKeys.clear(),true);
document.addEventListener('keydown',e=>{
  const movement=/^(?:Arrow(Left|Right|Up|Down)|[wasdцфыв+=-])$/i.test(e.key);
  if(!movement)heldKeys.clear();
  if(e.ctrlKey||e.altKey||e.metaKey||$('dialog[open]'))return;
  const toggle=e.code==='KeyH'||e.key.toLowerCase()==='h';
  const clean=document.body.classList.contains('clean-view');
  if(clean&&(toggle||e.key==='Escape'||e.key==='Tab')){
    e.preventDefault();
    if(!e.repeat){CameraTours.stop();$('#tours').focus({preventScroll:true})}
    return;
  }
  if(e.key==='Escape'){if(active)closePanel();else if(Lookout.active())Lookout.exit();return}
  if(e.target.matches('input,select,textarea')||e.target.matches('button')&&[' ','Enter'].includes(e.key))return;
  if(Lookout.active()&&Lookout.key(e))return;
  if(toggle&&!Lookout.active()&&ready){
    e.preventDefault();
    if(!e.repeat)CameraTours.start();
    return;
  }
  if(clean){
    if(/^(?:[gtпе]| )$/i.test(e.key)||e.code==='KeyR')CameraTours.stop();
    else if(CameraTours.active()&&movement)CameraTours.stop(true);
  }
  if(movement){
    e.preventDefault();
    if(e.repeat)return;
    const key=e.key.toLowerCase();
    if(!/^[+=-]$/.test(key))takeControl();
    motionKey(key,1);
    heldKeys.set(e.code||e.key,{key,last:e.timeStamp+240});
    return;
  }
  switch(e.key){
    case 'g':case 'G':case 'п':Lookout.open('ground',!o.marker);break;
    case ' ':play(!playing);break;
    case 't':case 'T':case 'е':Telescope.open();break;
    default:if(e.code==='KeyR')homeView();else return;
  }
  matchMode();dirty=true;e.preventDefault();
});
for(const button of all('button[aria-label]')){
  button.addEventListener('pointerenter',e=>{
    if(e.pointerType!=='mouse'||button.innerText.trim()||active||innerWidth<771)return;
    const tip=$('#tip'),r=button.getBoundingClientRect();tip.textContent=button.ariaLabel;
    tip.hidden=false;
    const side=button.closest('.toolbox,.movement');
    const x=side?(r.x<innerWidth/2?r.right+15:r.left-tip.offsetWidth-15):r.left+r.width/2-tip.offsetWidth/2;
    const y=side?r.y+5:r.top<80?r.bottom+10:r.top-tip.offsetHeight-9;
    tip.style.left=clamp(x,5,innerWidth-tip.offsetWidth-5)+'px';tip.style.top=y+'px';
  });
  button.onpointerleave=()=>$('#tip').hidden=true;
}
window.addEventListener('resize',()=>{
  fadeDetail.cancel();
  if(settling){clearTimeout(settle);refining=settling=false}
  if(ready)resize();
});
// A context can be restored while playback is paused. Redraw the affected
// layer without resetting the camera or reallocating the other canvases.
front.addEventListener('contextrestored',()=>{dirty=true});
stars.addEventListener('contextrestored',()=>{starfield(stars);dirty=true});
document.addEventListener('visibilitychange',()=>{
  heldKeys.clear();
  if(document.hidden)renderer?.prepareHive?.(false,false);
  else dirty=true;
  last=null;firstReady=0;fenceBlocked=false;
});
let startupId=0,lastLoss=-Infinity;
function resetScene(retry){
  CameraTours.stop();
  heldKeys.clear();
  // The Three.js renderer and our native programs must share one live
  // context. A fresh canvas also works when the driver never restores it.
  ready=false;last=null;
  cancelAnimationFrame(tickFrame);tickFrame=0;
  activeDraw=playbackDraw=refining=settling=fenceBlocked=false;firstReady=0;
  clearTimeout(settle);fadeDetail.cancel();
  document.body.classList.remove('travelling');
  pointers.clear();gesture=null;moved=false;
  renderer?.districts?.stop();
  renderer?.prepareHive?.(false,false);
  renderer=null;gpu=false;
  dem?.dispose();dem=null;heightAt=()=>0;atlas.clear();
  $('#loading').hidden=false;
  $('#loading').textContent=retry?tr("Restoring 3D…"):tr("Switching to lightweight mode…");
  if(retry){
    const c=earth.cloneNode(false);
    c.width=c.height=1;
    earth.replaceWith(c);earth=c;
    presentation=canvasOutput?earth.getContext('2d'):null;
    sceneCanvas=presentation?document.createElement('canvas'):earth;
  }
}
function retry3D(){
  if(gpu||!ready)return;
  resetScene(true);
  start('retry').catch(showLoadError);
}
function lostScene(event){
  if(event.target!==sceneCanvas)return;
  retireMapContext(sceneCanvas);
  // Do not repeatedly rebuild a map the hardware cannot sustain.
  const now=performance.now(),retry=now-lastLoss>60000;
  lastLoss=now;
  resetScene(retry);
  start(retry?'retry':'cpu').catch(showLoadError);
}
function start(recover=false){
  const id=++startupId;
  return loadScene(id,recover).catch(error=>{
    if(id===startupId)throw error;
  });
}
async function loadScene(id,recover){
  if(recover){
    // Let the recovery message paint before synchronous shader setup.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(id!==startupId)return;
  }
  const fallback=recover==='cpu';
  const small=!!recover||innerWidth<700||navigator.deviceMemory<=4;
  if(!fallback)sceneCanvas.addEventListener('webglcontextlost',lostScene,{once:true});
  // Each renderer owns its handoff, including overlapping context recovery.
  const base={};
  base.ready=loadSurfaceImages(small,!fallback,base);
  const ownsStartup=()=>id===startupId&&!ready;
  const fresh=!recover&&history.state?.hiveView?.source!==window.surfaceSource;
  const starting=fresh&&location.hash==='#hive'&&o.hive&&o.outer?ownsStartup:null;
  const linkedCity=()=>CityGeo.samples.find(a=>'#city-'+a[0]===location.hash);
  const target=fresh&&linkedCity(),canvas=sceneCanvas;
  // Only a direct city link needs the catalogue at startup. Hand the
  // same district window to the first draw.
  let early;
  function cancelCity(){early?.stop();early=null}
  function prepareCity(districts){
    early=districts;
    canvas.addEventListener('webglcontextlost',cancelCity,{once:true});
    void CityCatalog.ready;
    try{early.prime(target[2],target[3],o)}
    catch(error){cancelCity();console.warn(error)}
  }
  const drawing=fallback?null:createSurface(canvas,base,!!recover,starting,target?prepareCity:null)
    .catch(error=>{cancelCity();console.warn(error);return null});
  // Use idle slices during driver setup for the CPU-only island textures.
  // Leave the synchronous path in chartInk available for an early first draw.
  const tasks=rareIslands.filter(i=>i.shape&&!i.image).map(i=>()=>{i.image??=makeLostIsland(i)});
  const schedule=window.requestIdleCallback||((cb)=>setTimeout(cb,45));
  let scheduled=false;
  function scheduleWarmup(){
    if(!scheduled&&tasks.length){scheduled=true;schedule(warm)}
  }
  function warm(){
    if(id!==startupId)return;
    if(document.hidden||activeDraw){setTimeout(warm,220);return}
    scheduled=false;
    tasks.shift()();
    scheduleWarmup();
  }
  if(o.lost&&!recover)scheduleWarmup();
  let [images,initial]=await Promise.all([base.ready,drawing,CityCoast.ready])
    .catch(error=>{cancelCity();throw error})
    .finally(()=>canvas.removeEventListener('webglcontextlost',cancelCity));
  // A context loss during the transition from a direct street link may
  // have started a replacement renderer on another canvas.
  if(id!==startupId){
    cancelCity();
    for(const image of Object.values(images))image.close?.();
    return;
  }
  renderer=initial;
  gpu=!!renderer;
  if(gpu){
    const sample=await readElevation(images.elevation,images.realms,images.overview).catch(error=>{cancelCity();throw error});
    if(id===startupId){heightAt=sample;dem=elevationPatch(renderer,()=>dirty=true)}
    if(early){
      // The centre mesh can finish just behind the base texture uploads.
      // Give it a short handoff, never wait on neighbours or search data.
      const deadline=performance.now()+240;
      while(ownsStartup()&&linkedCity()===target&&performance.now()<deadline&&early.awaitingCenter())
        await new Promise(resolve=>setTimeout(resolve,12));
    }
  }
  if(id===startupId&&!gpu){
    // A late driver/link failure can follow a partial texture upload.
    // In that case recover a small, complete set for the Canvas path.
    if(base.partial){
      for(const image of Object.values(images))image.close?.();
      images=await loadSurfaceImages(true,false);
      if(id!==startupId){for(const image of Object.values(images))image.close?.();return}
    }
    sceneCanvas.removeEventListener('webglcontextlost',lostScene);
    const c=earth.cloneNode(false);earth.replaceWith(c);earth=c;
    presentation=null;sceneCanvas=earth;
    renderer=createFallback(earth,images);
    earth.addEventListener('contextrestored',()=>{dirty=true});
  }
  for(const key of Object.keys(images)){
    const img=images[key];
    if(img instanceof HTMLCanvasElement)img.width=1;
    img?.close?.();delete images[key];
  }
  if(id!==startupId)return;
  // Street links, terrain expansion and context recovery share one loader.
  // It waits for the first paint before fetching or unpacking weather data.
  weatherStartup??=startLocalWeather(meteo);
  playbackDraw=gpu&&playing&&!activeDraw;
  if(recover&&atlasBoot.readyMs!=null){
    cam.zoom=Math.min(cam.zoom,maxZoom());goal.zoom=Math.min(goal.zoom,maxZoom());
    pacing.begin(true);
    resize();Lookout.recover();renderer.setWeather?.(meteo);dirty=true;render();
    if(id!==startupId)return;
    ready=true;$('#loading').hidden=true;Telescope.recover();
    if(active)updatePanel();
    if(!gpu)notice(tr("2D map · WebGL unavailable"));
    nextTick();return;
  }
  resize();
  if(location.hash==='#antarctica'){visitIce();cam={...goal}}
  if(location.hash==='#center'){centralMap();cam={...goal}}
  const code=location.hash.match(/^#country-([a-z]{3})$/i)?.[1]?.toUpperCase();
  const entry=code&&NATIONS.find(n=>n.code===code);
  if(entry){visitCountry(entry);cam={...goal}}
  const city=linkedCity();
  if(city&&gpu){cityVisit(city[2],city[3]);cam={...goal}}
  if(location.hash.startsWith('#view=')&&streetPose(location.hash.slice(6)))cam={...goal};
  if(location.hash==='#flight'){descend();cam={...goal}}
  if(location.hash==='#outer'){visitBelt();cam={...goal}}
  if(location.hash==='#hive'){
    visitHive();
    cam={...goal};
  }
  if(location.hash==='#north'||location.hash==='#arctic'){
    selectMode('north');if(location.hash==='#arctic')goal.zoom*=.42;cam={...goal};
  }
  const restoredView=restoreSurfaceView();
  // Climbing out of a direct street link can need the full regional pass.
  if(cam.zoom>descentZoom)tasks.unshift(()=>renderer.warmFlight?.());
  scheduleWarmup();
  renderer.setWeather?.(meteo);
  // Interleaved driver calls used to run outside the decode interval.
  pacing.begin(gpu&&atlasBoot.imagesMs-atlasBoot.decodeStartMs-(base.uploadMs||0)>1050);
  settleResolution();resolution();
  setSpeed(speed);play(playing);clock();render();
  if(id!==startupId)return;
  ready=true;$('#loading').hidden=true;markAtlasReady();
  if(restoredView){
    showPanel('settings');
    $('#surfaceSource').focus({preventScroll:true});
    nextTick();return;
  }
  if(location.hash==='#about'||location.hash==='#support')showPanel('help');
  if(location.hash==='#stars')Telescope.open();
  if(location.hash==='#ground')Lookout.open('ground');
  if(location.hash==='#orloj')Lookout.open('clock');
  nextTick();
}
function showLoadError(e){
  console.error(e);$('#loading').innerHTML=(tr("Map failed to load.")+"<button class=\"glass\" onclick=\"location.reload()\">"+tr("Retry")+"</button>");
}
Telescope.bind();Lookout.bind();
start().catch(showLoadError);
