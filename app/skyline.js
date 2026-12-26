'use strict';
// The regional DEM encodes 25 m per byte level (see source/landscape.py).
// Sample both ends of a sightline in that DEM. The local Terrarium street
// and the exaggerated overview can disagree on the absolute ground height.
function createSkyline(onReady){
  const rad=Math.PI/180,steps=[],metres=255*25;
  for(let distance=2000;distance<=35000;distance*=1.22){
    const arc=distance/6371008.8;
    steps.push({distance,sin:Math.sin(arc),cos:Math.cos(arc)});
  }
  let pending,complete,shown,remaining=0,disposed=false;
  const blend=[new Float32Array(512),new Float32Array(512)];
  function cancel(){
    if(pending)clearTimeout(pending.timer);
    pending=null;
  }
  function discard(){complete=shown=null;remaining=0}
  // Alternate output arrays so the texture upload sees each new profile.
  function display(){
    if(!complete)return null;
    if(remaining<2){remaining=0;return shown=complete.result}
    const line=shown===blend[0]?blend[1]:blend[0];
    for(let i=0;i<512;i++)line[i]=shown[i]+(complete.result[i]-shown[i])/remaining;
    remaining--;
    return shown=line;
  }
  function prepare(job){
    const s=Math.sin(job.lat*rad),c=Math.cos(job.lat*rad);
    job.ground??=heightAt(...Carto.xy(job.lat,job.lon),job.lat,job.lon)*metres;
    const height=job.ground+job.clearance;
    const result=new Float32Array(512),grid=job.grid||new Float32Array(512*steps.length);
    // Follow great-circle bearings in short batches. Pan and tilt can reuse
    // all 512 bearings, independent of the camera's field of view.
    const count=job.grid?512:32;
    function batch(first){
      if(job!==pending)return;
      for(let i=first;i<first+count;i++){
        const az=i*Math.PI/256,north=Math.cos(az),east=Math.sin(az);
        let slope=0,j=i*steps.length;
        for(const q of steps){
          if(!job.grid){
            const v=s*q.cos+c*q.sin*north;
            const lat=Math.asin(v)/rad,lon=(540+job.lon+Math.atan2(east*q.sin*c,q.cos-s*v)/rad)%360-180;
            grid[j]=heightAt(...Carto.xy(lat,lon),lat,lon)*metres;
          }
          slope=Math.max(slope,(grid[j++]-height)/q.distance);
        }
        result[i]=Math.min(1,slope);
      }
      if(first+count<512)job.timer=setTimeout(()=>batch(first+count),0);
      else{
        job.grid=grid;job.result=result;
        complete=job;pending=null;
        remaining=shown?6:0;
        onReady();
      }
    }
    batch(0);
  }
  function sample(lat,lon,clearance){
    if(disposed||typeof heightAt!=='function'||!Number.isFinite(lat+lon+clearance)||Math.abs(lat)>84||
       (typeof dem!=='undefined'&&dem?.loading?.())){
      cancel();discard();return null;
    }
    lon=((lon%360)+540)%360-180;
    // Let a local scan finish as the observer moves. A jump to another
    // site must never borrow a distant ridge, including across ±180°.
    const delta=job=>Math.abs((lon-job.lon+540)%360-180);
    const nearby=job=>Math.abs(clearance-job.clearance)<100&&
      Math.hypot(lat-job.lat,delta(job)*Math.cos(lat*rad))<.002;
    const same=job=>job&&Math.abs(lat-job.lat)<.00025&&delta(job)<.00025;
    const previous=same(complete)?complete:null;
    if(complete&&!nearby(complete))discard();
    if(pending){
      if(nearby(pending))return display();
      cancel();
    }
    if(complete&&previous&&Math.abs(clearance-previous.clearance)<.5)return display();
    // Anchor the grid at its original coordinates so a series of small
    // changes in altitude cannot slide it along the entire flight path.
    const job=pending={lat:previous?.lat??lat,lon:previous?.lon??lon,clearance,
      ground:previous?.ground,grid:previous?.grid};
    job.timer=setTimeout(()=>prepare(job),complete?0:180);
    return display();
  }
  function dispose(){disposed=true;cancel();discard()}
  return {sample,dispose,changing:()=>remaining>0};
}
