'use strict';
const skyText=typeof tr==="function"?tr:String;
// True equator and equinox of date, apparent sidereal time. Copy only
// the current second; accelerated playback cannot grow this cache.
const Sky=(()=>{
  const wrap=x=>x-360*Math.floor(x/360);
  let second,positions,seasonYear,seasons;
  function at(ms){
    const key=Math.floor(ms/1000);
    if(second===key)return positions;
    const A=Astronomy,t=A.MakeTime(new Date(key*1000)),eq=A.Rotation_EQJ_EQD(t);
    const gast=A.SiderealTime(t)*15;
    const subpoint=name=>{
      const body=A.EquatorFromVector(A.RotateVector(eq,A.GeoVector(name,t,true)));
      return {lat:body.dec,lon:wrap(body.ra*15-gast+180)-180,distance:body.dist*A.KM_PER_AU/6378.137};
    };
    positions={sun:subpoint('Sun'),moon:subpoint('Moon'),phase:A.MoonPhase(t)/360};
    second=key;return positions;
  }
  function events(year){
    if(year!==seasonYear){
      const a=Astronomy.Seasons(year);
      seasons=[a.mar_equinox,a.jun_solstice,a.sep_equinox,a.dec_solstice].map(t=>t.date.getTime());
      seasonYear=year;
    }
    return seasons;
  }
  function season(ms,lat){
    const moments=events(new Date(ms).getUTCFullYear());
    const index=moments.reduce((n,t)=>n+Number(t<=ms),0);
    return [skyText("Winter"),skyText("Spring"),skyText("Summer"),skyText("Autumn")][(index+(lat<0?2:0))%4];
  }
  function observe(body,lat,lon){
    const b=ObserverMath.frame(lat,lon,0,false).body(body);
    return {alt:b.alt,az:b.az};
  }
  return {at,season,events,observe};
})();
