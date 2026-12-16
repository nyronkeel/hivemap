'use strict';
// Values describe the camera (not the point on the ground under the cursor).
let streetLens=null;
function parseStreetPose(text){
  const values=text.split(',').map(s=>s.trim());
  if(![6,7].includes(values.length)||values.some(v=>!v))return;
  const [lat,lon,heading,pitch,height,field]=values.slice(0,6).map(Number);
  if(![lat,lon,heading,pitch,height,field].every(Number.isFinite)||Math.abs(lat)>84||Math.abs(lon)>180||
     Math.abs(heading)>360||pitch< -75||pitch>75||height<1||height>500||field<5||field>125)return;
  const utc=values[6],stamp=utc?Date.parse(utc):null;
  if(utc&&(!/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(utc)||!Number.isFinite(stamp)||
     new Date(stamp).toISOString().slice(0,16)!==utc.slice(0,16)||stamp<Date.UTC(1410,0)||stamp>=Date.UTC(2101,0)))return;
  return {lat,lon,heading,pitch,height,field,stamp};
}
function streetPose(text){
  const config=parseStreetPose(text);
  if(!gpu||!config){notice(tr("Check coordinates and camera settings"));return false}
  const {lat,lon,heading,stamp}=config;
  if(stamp!==null){play(false);setTime(stamp);clock()}
  cityVisit(lat,lon,30,4);
  const yaw=Carto.forward(lat,lon)-heading;
  goal.yaw=cam.yaw+wrapX((yaw-cam.yaw)/180)*180;
  goal.zoom=maxZoom();
  const next=centralView(goal).flight;
  goal.tx+=goal.tx-next.ex;goal.ty+=goal.ty-next.ey;
  streetLens=config;
  o.shading=true;dirty=true;
  return true;
}
function streetFields(){
  return ("<div class=\"streetForm\">"+"<h3>"+tr("Camera at this point")+"</h3>")+
    [[tr("Azimuth, °"),0,-360,360],[tr("Upward tilt, °"),5,-75,75],[tr("Altitude, m"),1.8,1,500],[tr("Field of view, °"),74,5,125]].map(([name,value,min,max])=>
    '<label>'+name+'<input type="number" step="any" min="'+min+'" max="'+max+'" required value="'+value+'"></label>').join('')+
    control('street-pose',tr("View from here"),'chosen')+'</div>';
}
function applyStreetFields(){
  const controls=[...document.querySelectorAll('.streetForm input')];
  if(controls.length!==4||controls.some(input=>!input.reportValidity()))return;
  const [lat,lon]=cityResults[0];
  streetPose([lat,lon,...controls.map(input=>input.value)].join(','));
}
// Blend the local camera and the regular uninterrupted descent over the
// last few metres. Return exactly to map projection when leaving the street.
function streetFrame(v){
  if(!streetLens)return;
  if(!gpu||!o.districts||!tiled()){streetLens=null;return}
  if(goal.zoom<maxZoom()&&cam.zoom<maxZoom()*.55){streetLens=null;return}
  const weight=ease01((cam.zoom/maxZoom()-.55)/.45);
  if(weight<=0)return;
  const f=v.flight;
  const tilt=(cam.tilt-(streetLens.pitch+4)*weight)*RAD;
  const focal=innerWidth*.5/Math.tan(streetLens.field*RAD*.5);
  f.street={weight,tilt,focal,height:f.alt*2e7+(streetLens.height-1.8)*weight};
}

// A direct #view link needs the same city renderer but no world textures,
// distant terrain, caverns or global weather until the user pulls back.
function startStreetLayer(canvas){
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:false,depth:true,premultipliedAlpha:false});
  if(!gl)return;
  const districts=createDistricts(gl,null);
  const antialias=createAntialias(gl,null,()=>{dirty=true});
  let fence;
  function paint(v,opts,sky){
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.clearColor(.17,.24,.31,1);gl.clear(gl.COLOR_BUFFER_BIT);
    districts.draw(v,opts,sky,v.flight.scale);
    antialias();
    if(fence)gl.deleteSync(fence);
    fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gl.flush();
  }
  paint.busy=()=>fence&&gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED;
  paint.release=()=>{
    if(fence)gl.deleteSync(fence);
    antialias.release();
    districts.dispose();
    gl.clearColor(0,0,0,0);
  };
  return Object.assign(paint,{districts,cityStats:districts.stats,quick:true});
}
