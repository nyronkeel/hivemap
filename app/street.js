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
  streetTarget(lat,lon,heading);
  Lookout.restoreLens(config);
  o.shading=true;dirty=true;
  return true;
}
// A direction change rotates around the eye, including at the zenith.
// The target on the disk is one focal length ahead of the observer.
function streetTarget(lat,lon,heading){
  const [tx,ty]=Carto.xy(lat,lon);
  const yaw=nearestYaw(Carto.forward(lat,lon)-heading,cam.yaw);
  const pose={tx,ty,tilt:4,zoom:maxZoom(),yaw};
  const {ex,ey}=centralView(pose).flight;
  Object.assign(goal,pose,{tx:tx+(tx-ex),ty:ty+(ty-ey)});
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
// Keep a raised camera above its requested height while the regular flight
// catches up. Fading a 200 m offset over the last few metres of zoom would
// dive down to street level on departure and climb again on arrival.
function streetWeight(lens,altitude){
  if(!lens)return 0;
  const start=lens.observer ? .12 : .55,extra=lens.height-1.8;
  const close=ease01((cam.zoom/maxZoom()-start)/(1-start));
  return extra>0?Math.max(close,1-ease01((altitude-1.8)/(2*extra))):close;
}
function streetFrame(v){
  if(!streetLens)return;
  if(!gpu||!o.districts||!tiled()){streetLens=null;return}
  const f=v.flight,base=f.alt*2e7,blend=streetWeight(streetLens,base);
  if(goal.zoom<maxZoom()&&blend<=0){streetLens=null;return}
  const aperture=streetLens.aperture??1,weight=blend*aperture;
  if(weight<=0)return;
  // A preset can steer the orbit toward vertical during lift-off. Keep
  // the retiring lens on this side of the zenith throughout that turn.
  const tilt=Math.min(90,cam.tilt-(streetLens.pitch+4)*weight)*RAD;
  const focal=innerWidth*.5/Math.tan(streetLens.field*RAD*.5);
  const extra=streetLens.height-1.8;
  const lift=extra>0?extra*Math.max(0,1-(base-1.8)/(2*extra))**2:extra*blend;
  f.street={weight,tilt,focal,height:base+aperture*lift};
}
