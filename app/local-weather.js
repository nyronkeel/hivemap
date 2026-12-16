'use strict';
const localweatherText=typeof tr==="function"?tr:String;
// Open-Meteo hourly grid cell, independent of the global satellite overlay.
// Each requested UTC day is fetched at most once while it remains in the LRU.
// Source, units and limits: README.md.
const LocalWeather=(()=>{
  const HOUR=3600000,DAY=24*HOUR,FIRST=Date.UTC(1940,0,1);
  const fields='cloud_cover,temperature_2m,wind_speed_10m,wind_direction_10m,precipitation,weather_code,surface_pressure';
  const offline={status:'offline',source:''},unavailable={status:'unavailable',source:''};
  function urlFor(request){
    const {lat,lon,day,archive}=request,date=new Date(day).toISOString().slice(0,10);
    const address=archive?'https://archive-api.open-meteo.com/v1/archive':'https://api.open-meteo.com/v1/forecast';
    return address+'?'+new URLSearchParams({
      latitude:lat,longitude:lon,start_date:date,end_date:date,hourly:fields,
      wind_speed_unit:'ms',timeformat:'unixtime',timezone:'GMT',cell_selection:'nearest'
    });
  }
  function parseDay(request,h){
    if(!Array.isArray(h?.time))throw Error('Missing hourly data');
    const {day,source}=request;
    const hours=new Array(24).fill({status:'unavailable',source});
    // Match the actual UTC stamp, including negative Unix seconds before 1970.
    // A missing reading must never become a fake zero or shift the next hour.
    for(let i=0;i<h.time.length;i++){
      if(!Number.isFinite(h.time[i]))continue;
      const time=h.time[i]*1000,index=(time-day)/HOUR;
      if(!Number.isInteger(index)||index<0||index>23)continue;
      const cloud=h.cloud_cover?.[i],temp=h.temperature_2m?.[i],wind=h.wind_speed_10m?.[i];
      const direction=h.wind_direction_10m?.[i],precip=h.precipitation?.[i];
      const code=h.weather_code?.[i],pressure=h.surface_pressure?.[i];
      if(![cloud,temp,wind,direction,precip,code,pressure].every(Number.isFinite)||
         cloud<0||cloud>100||wind<0||direction<0||direction>360||precip<0||pressure<=0)continue;
      hours[index]={status:'ready',source,cloud,temp,wind,direction,precip,code,pressure,time};
    }
    return hours;
  }
  function create(onChange=()=>{}){
    const cache=new Map();
    let selected=null,timer=0,controller=null,notBefore=0,disposed=false;
    function cancel(){
      clearTimeout(timer);
      controller?.abort();
      controller=null;
      selected=null;
    }
    async function fetchDay(request){
      const abort=new AbortController();
      controller=abort;
      notBefore=Date.now()+1100;
      const timeout=setTimeout(()=>abort.abort(),12000);
      try{
        const response=await fetch(urlFor(request),{
          signal:abort.signal,credentials:'omit',referrerPolicy:'no-referrer'
        });
        if(controller!==abort)return;
        if(response.status===429)notBefore=Date.now()+60000;
        if(!response.ok)throw Error('Weather HTTP '+response.status);
        const data=await response.json();
        if(controller!==abort)return;
        request.hours=parseDay(request,data.hourly);
      }catch{
        if(controller!==abort)return;
        request.state={status:'error',source:request.source};
      }finally{clearTimeout(timeout)}
      controller=null;
      cache.set(request.key,request);
      if(cache.size>32)cache.delete(cache.keys().next().value);
      onChange();
    }
    function schedule(request){
      selected=request;
      request.state={status:'loading',source:request.source};
      timer=setTimeout(()=>fetchDay(request),Math.max(450,notBefore-Date.now()));
      return request.state;
    }
    function sample(lat,lon,utcMs,online){
      if(disposed||!online){if(selected)cancel();return offline}
      const day=Math.floor(utcMs/DAY)*DAY,today=Math.floor(Date.now()/DAY)*DAY;
      if(!Number.isFinite(utcMs)||!Number.isFinite(lat)||!Number.isFinite(lon)||
         Math.abs(lat)>90||Math.abs(lon)>180||day<FIRST||day>today+15*DAY){
        if(selected)cancel();
        return unavailable;
      }
      // The archive can lag by five days. Use recent forecast model runs in
      // that window, including today's hours before the selected time.
      const archive=day<today-6*DAY;
      lat=Math.round(lat*1000)/1000;
      lon=Math.round(lon*1000)/1000;
      if(lon===180)lon=-180;
      if(!selected||selected.lat!==lat||selected.lon!==lon||selected.day!==day||selected.archive!==archive){
        cancel();
        const key=[lat,lon,day,archive].join('/');
        selected=cache.get(key);
        if(!selected)return schedule({lat,lon,day,archive,key,source:archive?localweatherText("Archive"):localweatherText("Forecast")});
        cache.delete(key);
        cache.set(key,selected);
      }
      return selected.hours?.[Math.floor((utcMs-day)/HOUR)]??selected.state;
    }
    function retry(){
      if(!selected||selected.state.status!=='error'||disposed)return;
      cache.delete(selected.key);
      schedule(selected);
      onChange();
    }
    function dispose(){disposed=true;cancel();cache.clear()}
    return {sample,retry,dispose};
  }
  return {create};
})();
