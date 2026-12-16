'use strict';
// Speeds are in turns per mean solar day. The lunar globe and its pointer
// have distinct gear trains; the zodiac's centre is offset from the arbor.
const OrlojDrive=(()=>{
  const turn=x=>x-Math.floor(x),angle=x=>360*turn(x/360+.5)-180;
  const zodiac=366/365,early=366/379,corrected=61*28*157*24/(4*26*169*379);
  function eccentricity(ra,ms){
    const eps=(23.439291-.013004*(ms-Date.UTC(2000,0,1,12))/3155760000000)*RAD;
    const a=angle(ra)*RAD,t=Math.tan(eps),r=Math.tan(Math.PI/4+.5*Math.atan(t*Math.sin(a)));
    return angle(Math.atan2(r*Math.sin(a)-t,r*Math.cos(a))/RAD-ra);
  }
  function align(time){
    const sky=Sky.at(time),lst=ObserverMath.frame(0,0,time,false).lst;
    return {time,sun:sky.sun.lon,moon:sky.moon.lon,lst,phase:sky.phase};
  }
  function advance(zero,time,lon,correct){
    const days=(time-zero.time)/86400000,rotation=360*days,ratio=correct?corrected:early;
    const moon=angle(zero.moon-rotation*ratio),sun=angle(zero.sun-rotation);
    const ra=zero.lst+zero.moon,travel=rotation*(zodiac-ratio);
    const rotationAboutHub=travel+eccentricity(ra+travel,time)-eccentricity(ra,zero.time);
    const phase=turn(zero.phase+(correct?days*ratio*2/57:rotationAboutHub/360*12/13));
    return {sun,moon,phase,lst:turn((zero.lst+lon+rotation*zodiac)/360)*360,days};
  }
  return {align,advance,zodiac,early,corrected};
})();
