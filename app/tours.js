'use strict';
// Times in seconds, yaw and tilt in degrees, magnification and disk target.
// Pull away from the terrain before crossing continents. At each summit the
// target travels only a few kilometres while the camera arcs around it.
const CameraTours=(()=>{
  const neighbour=Hive.cells[1],x=neighbour.x/OUTER_RATIO,y=neighbour.y/OUTER_RATIO;
  const routes={
    hive:{duration:84,speed:360,frames:[
      [0,-19,54,.067,0,0],
      [14,22,42,.133,.62*x,.62*y],
      [25,77,32,.258,x,y],
      [36,137,46,.223,x,y],
      [49,188,65,.164,.25*x,.25*y],
      [60,229,40,.35,0,0],
      [70,282,27,.56,0,0]
    ]},
    sky:{duration:72,speed:900,frames:[
      [0,8,36,1.55,0,0],
      [13,60,21,2.85,.08,.08],
      [26,137,13,3.35,.04,.16],
      [38,202,26,2.35,-.11,.1],
      [51,267,59,1.06,-.34,-.06],
      [62,328,52,.83,-.18,-.07]
    ]},
    earth:{duration:120,speed:60,frames:[
      [0,0,62,18,0,0],
      [10,23,49,33,...Carto.xy(71,12)],
      [19,57,38,86,...Carto.xy(46,7)],
      [33,109,23,1970,...Carto.xy(45.83,6.86)],
      [42,154,17,3470,...Carto.xy(45.84,6.87)],
      [55,188,40,58,...Carto.xy(45.9,6.9)],
      [63,204,62,14,...Carto.xy(43,47)],
      [73,224,45,73,...Carto.xy(28,87)],
      [86,264,24,1600,...Carto.xy(27.93,86.91)],
      [97,303,18,2600,...Carto.xy(27.99,86.925)],
      [109,337,47,37,...Carto.xy(28.1,86.95)]
    ]}
  };
  // Periodic Hermite curves. Limit tangents at each key to avoid overshooting
  // a narrow peak. Unwrap heading across the seam and dolly in log space.
  for(const route of Object.values(routes)){
    const {frames,duration}=route;
    for(const frame of frames)frame[3]=Math.log(frame[3]);
    const wrap=(frame,sign)=>[frame[0]+duration*sign,frame[1]+360*sign,...frame.slice(2)];
    const previous=wrap(frames.at(-1),-1);
    frames.push(wrap(frames[0],1));
    const slopes=frames.slice(0,-1).map((b,i)=>{
      const a=frames[i-1]||previous,c=frames[i+1];
      return b.map((value,k)=>{
        const left=(value-a[k])/(b[0]-a[0]),right=(c[k]-value)/(c[0]-b[0]);
        return left*right>0?2*left*right/(left+right):0;
      });
    });
    slopes.push(slopes[0]);
    route.slopes=slopes;
  }
  function pose(id,seconds){
    const {duration,frames,slopes}=routes[id];
    const cycle=Math.floor(seconds/duration),t=seconds-cycle*duration;
    let i=0;
    while(i<frames.length-2&&frames[i+1][0]<=t)i++;
    const a=frames[i],b=frames[i+1],h=b[0]-a[0],u=(t-a[0])/h;
    const mix=k=>a[k]+(b[k]-a[k])*u*u*(3-2*u)+
      h*u*(1-u)*((1-u)*slopes[i][k]-u*slopes[i+1][k]);
    return {yaw:mix(1)+cycle*360,tilt:mix(2),zoom:Math.exp(mix(3)),tx:mix(4),ty:mix(5)};
  }
  let tour=null;
  function step(dt){
    // Sample the spline once at the current visible time, even if a slow
    // frame crossed a key or the loop seam. The UTC clock can be paused.
    tour.seconds+=dt;
    Object.assign(cam,pose(tour.id,tour.seconds));
    cam.zoom=Math.min(cam.zoom,maxZoom());
    Object.assign(goal,cam);
    dirty=true;
  }
  function start(id){
    closePanel(false);
    $('#tip').hidden=true;
    document.body.classList.add('clean-view');
    stage.focus({preventScroll:true});
    if(!id)return;
    tour={id,seconds:0,restore:{o,cam,goal,selectedCode,streetLens,time,speed,playing,realtime,
      cloudShift,lastCloudTime,elapsed,mistClock}};
    cam={};goal={};selectedCode=streetLens=null;
    o={...defaults,quality:o.quality,extra:true,meridians:false,labels:false,
      orbits:false,borders:false,names:false,polarNames:false,districts:false,clouds:27};
    setTime(Date.UTC(2026,8,26,id==='earth'?7:9));
    setSpeed(routes[id].speed);play(true);
    step(0);
  }
  function stop(takeOver=false){
    document.body.classList.remove('clean-view');
    if(!tour)return;
    const visible=cam,s=tour.restore;
    tour=null;
    ({o,cam,goal,selectedCode,streetLens,time,cloudShift,lastCloudTime,elapsed,mistClock}=s);
    setSpeed(s.speed);play(s.playing);realtime=s.realtime;
    pacing.resetClock();clock();
    if(takeOver){
      // Hand the current shot directly to a drag, pinch or wheel gesture.
      // Retain the projection that the gesture started in.
      cam=visible;goal={...cam};selectedCode=streetLens=null;
      Object.assign(o,{outer:true,hive:true,atlas:true,spin:0});
      matchMode();
    }
  }
  return {start,stop,step,pose,active:()=>!!tour,duration:id=>routes[id].duration};
})();
