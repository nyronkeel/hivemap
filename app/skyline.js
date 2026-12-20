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
  let pending,disposed=false;
  function cancel(){
    if(pending)clearTimeout(pending.timer);
    pending=null;
  }
  function prepare(job){
    const s=Math.sin(job.lat*rad),c=Math.cos(job.lat*rad);
    job.ground??=heightAt(...Carto.xy(job.lat,job.lon),job.lat,job.lon)*metres;
    const height=job.ground+job.clearance;
    const result=new Float32Array(512),grid=job.grid||new Float32Array(512*steps.length);
    // Follow great-circle bearings in short batches. Pan and tilt can reuse
    // all 512 bearings, independent of the camera's field of view.
    function batch(first){
      if(job!==pending)return;
      for(let i=first;i<first+32;i++){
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
      if(first+32<512)job.timer=setTimeout(()=>batch(first+32),0);
      else{job.grid=grid;job.result=result;onReady()}
    }
    batch(0);
  }
  function sample(lat,lon,clearance){
    if(disposed||typeof heightAt!=='function'||!Number.isFinite(lat+lon+clearance)||Math.abs(lat)>84||
       (typeof dem!=='undefined'&&dem?.loading?.())){
      cancel();return null;
    }
    lon=((lon%360)+540)%360-180;
    if(pending&&Math.abs(lat-pending.lat)<.00025&&Math.abs(lon-pending.lon)<.00025&&
       Math.abs(clearance-pending.clearance)<.5)return pending.result;
    const previous=pending&&lat===pending.lat&&lon===pending.lon?pending:null;
    cancel();
    const job=pending={lat,lon,clearance,ground:previous?.ground,grid:previous?.grid,result:null};
    job.timer=setTimeout(()=>prepare(job),180);
    return null;
  }
  function dispose(){disposed=true;cancel()}
  return {sample,dispose};
}
