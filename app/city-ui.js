'use strict';
let cityResults=[],cityRequest,lastCityQuery=0;
function cityInputs(){
  return "<input id=\"countryQuery\" type=\"search\" aria-label=\""+tr("Country, city, street or coordinates")+"\" placeholder=\""+tr("Country, city, street or coordinates")+"\" maxlength=\"160\" autocomplete=\"off\" spellcheck=\"false\">"+
    (gpu?checkbox('cityOnline',tr("Load online"))+
    '<div id="nearby"></div><div id="addressBox" hidden>'+control('address',icon('search')+(" "+tr("Find an address online")),'chosen')+
    ("<p class=\"source\" id=\"addressState\" role=\"status\">"+tr("Address search via Photon · OpenStreetMap")+"</p>"+"</div>"):'');
}
function cityLayers(){
  return !gpu?'':("<h3>"+tr("Streets and terrain")+"</h3>")+checkbox('districts',tr("Details when zoomed in"))+
    checkbox('buildings',tr("3D buildings"))+checkbox('woods',tr("Trees"))+checkbox('streetNames',tr("Street names"))+
    checkbox('cityOnline',tr("Load online"))+
    ("<p class=\"source\">"+tr("The city centers of Kyiv, Prague, Paris and New York are available offline. Other areas load from OpenFreeMap and Mapzen. Building facades and trees are simulated. Missing heights are estimated.")+"</p>");
}
function cityVisit(lat,lon,range=1100,tilt=54){
  if(!gpu||!Number.isFinite(lat+lon)||Math.abs(lat)>84||Math.abs(lon)>180)return notice(tr("3D city data available up to 84° latitude"));
  if(Lookout.active())Lookout.exit();
  streetLens=null;o.districts=true;o.lat=lat;o.lon=lon;
  flyTo(lat,lon,.0001,tilt,null);goal.yaw+=15;
  let lo=1,hi=maxZoom();
  for(let i=0;i<32;i++){
    const zoom=Math.sqrt(lo*hi);
    if(centralView({...goal,zoom}).flight.D*2e7>range)lo=zoom;else hi=zoom;
  }
  goal.zoom=hi;matchMode();dirty=true;
}
function cityFind(q){
  if(!gpu)return;
  cityRequest?.abort();cityResults=[];
  const box=$('#nearby'),online=$('#addressBox');
  box.replaceChildren();online.hidden=!o.cityOnline||q.length<2;
  $('#addressState').textContent=tr("Address search via Photon · OpenStreetMap");
  const compact=s=>s.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f\s.\-]/g,'').replaceAll('ё','е');
  const term=compact(q);
  const hits=CityGeo.samples.filter(a=>compact(a[1]+' '+a[4]).includes(term));
  if(hits.length){
    const h=document.createElement('h3');h.textContent=tr("Offline cities");box.append(h);
    const grid=document.createElement('div');grid.className='options';
    for(const [id,name] of hits)grid.insertAdjacentHTML('beforeend',control('city-'+id,icon('cube')+name));
    box.append(grid);
  }
  const pair=q.match(/^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$/);
  if(pair){
    addCityResult(+pair[1],+pair[2],pair[1]+'°, '+pair[2]+'°',tr("Point"),320);
    if(cityResults.length)box.insertAdjacentHTML('beforeend',streetFields());
    else box.textContent=tr("Enter a latitude from −84 to 84° and a longitude from −180 to 180°");
    online.hidden=true;return;
  }
  if(!term)return;
  const seen=new Set();
  for(const t of renderer.districts.tiles.values())for(const s of [...(t.streets||[]),...(t.labels||[])]){
    if(seen.size===7)return;
    const name=HiveI18n.streetName(s);
    if(!name||seen.has(name)||!compact([s.name,s.ru,s.en].join(' ')).includes(term))continue;
    seen.add(name);
    addCityResult(...CityGeo.geo(t.x+s.x,t.y+s.y),name,tr("Nearby"),190);
  }
}
function addCityResult(lat,lon,name,place,range){
  if(!Number.isFinite(lat+lon)||Math.abs(lat)>84||Math.abs(lon)>180)return;
  const b=document.createElement('button'),label=document.createElement('span'),side=document.createElement('small');
  label.textContent=name;side.textContent=place;b.append(label,side);b.className='country';
  b.dataset.do='place-'+cityResults.push([lat,lon,range]);
  $('#nearby').append(b);
}
async function addressLookup(){
  const q=$('#countryQuery').value.trim(),status=$('#addressState');
  if(!o.cityOnline||q.length<2||Date.now()-lastCityQuery<1100)return;
  lastCityQuery=Date.now();cityFind(q);status.textContent=tr("Searching OpenStreetMap…");
  const request=cityRequest=new AbortController();
  const url=new URL('https://photon.komoot.io/api/');
  url.search=new URLSearchParams({q,limit:6,...(['en','fr','de'].includes(HiveI18n.language)?{lang:HiveI18n.language}:{})});
  try{
    const response=await fetch(url,{signal:AbortSignal.any([request.signal,AbortSignal.timeout(10000)]),credentials:'omit'});
    if(!response.ok)throw Error('Search unavailable');
    const data=await response.json();
    if(request.signal.aborted||!status.isConnected)return;
    const count=cityResults.length,seen=new Set();
    for(const {properties:p,geometry:g} of data.features){
      const [lon,lat]=g.coordinates;
      const name=[p.name||p.street||p.city,p.housenumber].filter(Boolean).join(' ');
      const place=[p.city!==name?p.city:'',p.country].filter(Boolean).join(', ');
      if(!name||seen.has(name+' '+place))continue;
      seen.add(name+' '+place);
      addCityResult(lat,lon,name,place,p.housenumber?110:p.street||p.osm_key==='highway'?290:1000);
    }
    status.textContent=cityResults.length>count?tr("Results from Photon · OpenStreetMap"):tr("Address not found. Specify the city or enter coordinates.");
  }catch{if(!request.signal.aborted)status.textContent=tr("Search is temporarily unavailable. Try again or enter latitude and longitude.")}
}
function cityGo(cmd){
  if(cmd==='street-pose'){applyStreetFields();return true}
  if(cmd==='address'){addressLookup();return true}
  if(cmd.startsWith('city-')){
    const [,,lat,lon]=CityGeo.samples.find(a=>a[0]===cmd.slice(5));
    cityVisit(lat,lon);return true;
  }
  if(cmd.startsWith('place-')){cityVisit(...cityResults[+cmd.slice(6)-1]);return true}
  return false;
}
// Snap the eye (not the aim point) to the nearest named street segment.
function cityWalk(){
  const a=renderer.districts.current();
  if(!a)return landHere();
  let best=Infinity,choice;
  for(const t of renderer.districts.tiles.values()){
    const path=t.paths;
    if(!path)continue;
    for(let i=0;i<path.length;i+=4){
      const x=path[i],y=path[i+1],dx=path[i+2]-x,dy=path[i+3]-y;
      if(dx===0&&dy===0)continue;
      const k=clamp(((a.x-t.x-x)*dx+(a.y-t.y-y)*dy)/(dx*dx+dy*dy),0,1);
      const px=t.x+x+dx*k,py=t.y+y+dy*k,dist=Math.hypot(a.x-px,a.y-py);
      if(dist<best){
        best=dist;
        const [l,b,c,d]=a.m;
        choice=[px,py,Math.atan2(-dx*l-dy*c,-dx*b-dy*d)/RAD];
      }
    }
  }
  if(!choice||best*a.span>350)return landHere();
  const [x,y,yaw]=choice,[tx,ty]=Carto.xy(...CityGeo.geo(x,y));
  Object.assign(goal,{tx,ty,tilt:5,zoom:maxZoom(),yaw:cam.yaw+wrapX((yaw-cam.yaw)/180)*180});
  const f=centralView(goal).flight;
  goal.tx+=tx-f.ex;goal.ty+=ty-f.ey;
  matchMode();dirty=true;
}
function cityHud(v){
  const scene=renderer?.districts,a=scene?.current(),bar=$('#cityCredit');
  const hide=!a||a.amount<.03;
  if(bar.hidden!==hide)bar.hidden=hide;
  if(bar.hidden)return;
  const s=scene.stats();
  const issue={offline:tr("Outside offline coverage"),network:tr("Can’t connect to map"),timeout:tr("Server didn’t respond"),limited:tr("Request limit reached"),missing:tr("No data for this area"),decode:tr("Data error")};
  const msg=s.errors&&!s.ready?(issue[s.issue]||(o.cityOnline?tr("No data for this area"):tr("Outside offline coverage"))):s.errors+s.ready<9?(tr("Sections")+" ")+s.ready+' / 9':
    s.errors&&s.issue==='offline'?tr("Partial offline coverage"):
    s.errors?tr("Part of this area is unavailable"):s.demError&&o.cityOnline?tr("No local terrain"):
    a.weather&&o.clouds?(a.weather.time===null?tr("Simulated clouds"):tr("GFS clouds ·"))+' '+Math.round(a.weather.cloud)+'%':'';
  if($('#cityState').textContent!==msg)$('#cityState').textContent=msg;
  $('#cityRetry').hidden=!o.cityOnline||!(s.errors||s.demError);
  if(!o.streetNames||a.D>2450||v.s<.26||a.D<55)return;
  const labels=[],[l,b,c,d]=a.m,r=Math.cos(v.a),p=Math.sin(v.a),f=v.flight;
  const focal=f.D*f.scale*Math.min(innerWidth,innerHeight),eye=scene.rise(a.ox,a.oy)+f.alt*2e7;
  for(const t of scene.tiles.values())for(const st of t.streets||[]){
    const u=t.x+st.x-a.left-a.ox,w=t.y+st.y-a.top-a.oy;
    const x=u*l+w*c,y=u*b+w*d,back=x*p+y*r,z=scene.rise(u+a.ox,w+a.oy)-eye;
    const depth=-v.c*back-v.s*z;
    if(depth<6||depth>a.D*2.15)continue;
    const sx=f.x0+(x*r-y*p)*focal/depth,sy=f.y0+(v.s*back-v.c*z)*focal/depth;
    if(sx<81||sx>innerWidth-81||sy<(innerWidth<771?153:100)||sy>innerHeight-(innerWidth<771?260:173))continue;
    const text=HiveI18n.streetName(st);
    if(!text||text.length>38)continue;
    labels.push({text,sx,sy,rank:Math.hypot(sx-f.x0,sy-f.y0)+(['primary','secondary','tertiary','trunk'].includes(st.kind)?0:190)});
  }
  ctx.save();ctx.globalAlpha=a.amount;ctx.font='600 12px Inter, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
  const used=[];
  for(const lab of labels.sort((a,b)=>a.rank-b.rank)){
    const {sx,sy,text}=lab;
    const width=ctx.measureText(text).width+18;
    if(sx<width/2+68||sx>innerWidth-width/2-68||used.some(l=>l.text===text||Math.abs(l.sx-sx)<(l.width+width)/2+48&&Math.abs(l.sy-sy)<85))continue;
    used.push({...lab,width});if(used.length>(innerWidth<771?3:7))break;
    ctx.fillStyle='rgba(9,24,39,.73)';ctx.beginPath();ctx.roundRect(sx-width/2,sy-11,width,22,6);ctx.fill();
    ctx.fillStyle='white';ctx.fillText(text,sx,sy+.2);
  }
  ctx.restore();
}
