'use strict';
let cityResults=[];
function cityInputs(){
  return "<input id=\"countryQuery\" type=\"search\" aria-label=\""+tr("Country, city, street or coordinates")+"\" placeholder=\""+tr("Country, city, street or coordinates")+"\" maxlength=\"160\" autocomplete=\"off\" spellcheck=\"false\">"+
    '<div id="nearby"></div>';
}
function cityLayers(){
  return !gpu?'':("<h3>"+tr("Streets and terrain")+"</h3>")+checkbox('districts',tr("Details when zoomed in"))+
    (webSources?checkbox('onlineCities',tr("Online city data")):'')+
    checkbox('buildings',tr("3D buildings"))+checkbox('woods',tr("Trees"))+checkbox('streetNames',tr("Street names"))+
    ('<p class="source">'+tr("Solid lines show mapped urban areas. Dashed lines show estimates. The browser generates streets and buildings where local data is missing")+'</p>');
}
function cityVisit(lat,lon,range=1100,tilt=54){
  if(!Number.isFinite(lat+lon)||Math.abs(lat)>84||Math.abs(lon)>180)return notice(tr("3D city data available up to 84° latitude"));
  if(!gpu){flyTo(lat,lon,.003,90,null);return}
  if(Lookout.active())Lookout.exit();
  // Keep the departure lens until the climb has blended back into the map.
  o.districts=true;o.lat=lat;o.lon=lon;
  flyTo(lat,lon,.0001,tilt,null);goal.yaw=nearestYaw(goal.yaw+15,cam.yaw);
  let lo=1,hi=maxZoom();
  for(let i=0;i<32;i++){
    const zoom=Math.sqrt(lo*hi);
    if(centralView({...goal,zoom}).flight.D*2e7>range)lo=zoom;else hi=zoom;
  }
  goal.zoom=hi;matchMode();dirty=true;
}
let countryIndex,qualifiers;
function countrySearch(query){
  const fold=CityCatalog.fold;
  if(!countryIndex){
    // XK is present in the gazetteer but has no separate outline.
    qualifiers=new Map();
    countryIndex=[];
    for(const [place,labels] of HiveI18n.countryLabels([...NATIONS,{iso:'XK'}])){
      const keys=[...new Set(labels.map(fold))];
      for(const key of keys)qualifiers.set(key,place.iso);
      if(place.code)countryIndex.push({place,keys});
    }
    countryIndex.sort((a,b)=>a.place.name.localeCompare(b.place.name,HiveI18n.language));
  }
  const term=fold(query),exact=[],prefix=[],other=[];
  for(const {place,keys} of countryIndex){
    if(keys.includes(term))exact.push(place);
    else if(keys.some(key=>key.startsWith(term)))prefix.push(place);
    else if(keys.some(key=>key.includes(term)))other.push(place);
  }
  // A country qualifier filters before ranking, so a less populous
  // namesake cannot be crowded out by suggestions from other countries.
  if(!exact.length){
    // Keep punctuation inside a localized region name. Prefer city, country
    // in ambiguous cases such as Bo, Sierra Leone. An uppercase ISO prefix
    // can explicitly qualify a city that is also a country name.
    let prefix,suffix;
    for(const separator of query.matchAll(/[,;]/g)){
      const left=query.slice(0,separator.index).trim(),right=query.slice(separator.index+1).trim();
      if(!left||!right)continue;
      const a=qualifiers.get(fold(left)),b=qualifiers.get(fold(right));
      if(a)prefix={names:[],city:right,cc:a};
      if(b)suffix??={names:[],city:left,cc:b};
    }
    if(prefix&&/^[A-Z]{2}\s*[,;]/.test(query)&&!/[;,]\s*[A-Z]{2}$/.test(query))return prefix;
    if(suffix||prefix)return suffix||prefix;
  }
  return {names:exact.concat(prefix,other),city:query,countryFirst:exact.length>0};
}
function cityFind(q,cc,countryFirst){
  cityResults=[];CityCatalog.search('',null);
  const box=$('#nearby');
  box.replaceChildren();
  box.removeAttribute('aria-busy');
  delete box.dataset.submit;
  const compact=CityCatalog.fold;
  const term=compact(q);
  const hits=gpu&&!cc?CityGeo.samples.filter(a=>!term||[a[1],a[4]].some(n=>compact(n).includes(term))):[];
  if(hits.length){
    const h=document.createElement('h3');h.textContent=tr("Offline cities");box.append(h);
    const grid=document.createElement('div');grid.className='options';
    for(const [id,name] of hits)grid.insertAdjacentHTML('beforeend',control('city-'+id,icon('cube')+name));
    box.append(grid);
  }
  const pair=q.match(/^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$/);
  if(pair){
    addCityResult(+pair[1],+pair[2],pair[1]+'°, '+pair[2]+'°',tr("Point"),320);
    if(cityResults.length&&gpu)box.insertAdjacentHTML('beforeend',streetFields());
    else if(!cityResults.length)box.textContent=tr("Enter a latitude from −84 to 84° and a longitude from −180 to 180°");
    return;
  }
  if(!term||term.includes('|'))return;
  if(!countryFirst)box.setAttribute('aria-busy','true');
  CityCatalog.search(q,places=>{
    if(!box.isConnected)return;
    const buttons=[];
    function region(place){
      let label=HiveI18n.regionName(place.cc);
      if(places.some(p=>p!==place&&p.name===place.name&&p.cc===place.cc))
        label+=' · '+place.lat+'°, '+place.lon+'°';
      return label;
    }
    for(const place of places){
      // An offline landmark is a shortcut, not the ranked city centre.
      // Keep Paris, France ahead of its namesakes even with the Opéra shortcut.
      if(!place.exact&&hits.some(a=>compact(a[1])===compact(place.name)&&
        Math.abs(a[2]-place.lat)+Math.abs(a[3]-place.lon)<.15))continue;
      const button=addCityResult(place.lat,place.lon,place.name,region(place),1400,place.exact);
      if(button)buttons.push([button,place]);
    }
    // Keep focus, scroll and the original navigation targets intact.
    if(buttons.length)CityCatalog.onLabels(()=>{
      if(!box.isConnected)return;
      for(const [button,place] of buttons){
        button.firstElementChild.textContent=place.name;
        button.lastElementChild.textContent=region(place);
      }
    });
    box.removeAttribute('aria-busy');
    if(!box.querySelector('button')&&!$('#results').children.length)
      $('#results').textContent=tr("No matches. Enter a country name or coordinates.");
    if(box.dataset.submit&&document.activeElement===$('#countryQuery'))selectSearchResult();
  },cc);
  if(!gpu||cc)return;
  const seen=new Set();
  for(const t of renderer.districts.tiles.values())for(const s of [...(t.streets||[]),...(t.labels||[])]){
    if(seen.size===7)return;
    const name=HiveI18n.streetName(s);
    if(!name||seen.has(name)||!HiveI18n.streetNames(s).some(label=>compact(label).includes(term)))continue;
    seen.add(name);
    addCityResult(...CityGeo.geo(t.x+s.x,t.y+s.y),name,tr("Nearby"),190);
  }
}
function addCityResult(lat,lon,name,place,range,exact=false){
  if(!Number.isFinite(lat+lon)||Math.abs(lat)>84||Math.abs(lon)>180)return;
  const b=document.createElement('button'),label=document.createElement('span'),side=document.createElement('small');
  label.textContent=name;side.textContent=place;b.append(label,side);b.className='country';
  b.dataset.do='place-'+cityResults.push([lat,lon,range]);
  const box=$('#nearby');
  if(exact){
    b.dataset.exact='true';
    box.insertBefore(b,box.querySelector(':scope > :not([data-exact])'));
  }else box.append(b);
  return b;
}
function cityGo(cmd){
  if(cmd==='street-pose'){applyStreetFields();return true}
  if(cmd.startsWith('city-')){
    const [,,lat,lon]=CityGeo.samples.find(a=>a[0]===cmd.slice(5));
    cityVisit(lat,lon);return true;
  }
  if(cmd.startsWith('place-')){cityVisit(...cityResults[+cmd.slice(6)-1]);return true}
  return false;
}
// Roads in the other eight tiles can be kilometres away. Share the actual
// 350 m snap test across navigation, the shortcut and its click handler.
const streetDistances=new WeakMap();
function cityStreet(a,exact=false){
  if(!a||a.offline||!(a.span>0))return;
  const radius=350/a.span;
  let best=Infinity,choice;
  for(const t of renderer.districts.tiles.values()){
    const path=t.paths;
    if(!path?.length||t.error||!t.born)continue;
    const u=a.x-t.x,v=a.y-t.y;
    const last=streetDistances.get(path);
    // Distance to the nearest segment cannot change by more than the
    // camera moved. Newly loaded or replaced buffers get a fresh test.
    if(!exact&&last){
      const gap=last.distance-radius;
      const moved=(last.u-u)**2+(last.v-v)**2;
      if(!moved||moved<gap*gap){
        if(gap<=0)return true;
        continue;
      }
    }
    let nearest=Infinity;
    for(let i=0;i<path.length;i+=4){
      const x=path[i],y=path[i+1],dx=path[i+2]-x,dy=path[i+3]-y;
      if(dx===0&&dy===0)continue;
      const k=clamp(((u-x)*dx+(v-y)*dy)/(dx*dx+dy*dy),0,1);
      const px=x+dx*k,py=y+dy*k,dist=(u-px)**2+(v-py)**2;
      if(dist<nearest)nearest=dist;
      if(exact&&dist<best&&dist<=radius*radius){
        best=dist;
        const [l,b,c,d]=a.m;
        choice=[t.x+px,t.y+py,Math.atan2(-dx*l-dy*c,-dx*b-dy*d)/RAD];
      }
    }
    streetDistances.set(path,{u,v,distance:Math.sqrt(nearest)});
    if(!exact&&nearest<=radius*radius)return true;
  }
  return choice;
}
// Snap the eye, not the aim point, to the nearest street segment.
function cityWalk(){
  const choice=cityStreet(renderer.districts.current(),true);
  if(!choice)return landHere();
  const [x,y,yaw]=choice,[tx,ty]=Carto.xy(...CityGeo.geo(x,y));
  Object.assign(goal,{tx,ty,tilt:5,zoom:maxZoom(),yaw:cam.yaw+wrapX((yaw-cam.yaw)/180)*180});
  const f=centralView(goal).flight;
  goal.tx+=tx-f.ex;goal.ty+=ty-f.ey;
  matchMode();dirty=true;
}
function cityHud(v){
  const scene=renderer?.districts,a=scene?.current(),bar=$('#cityCredit');
  const detail=a&&!a.offline&&a.amount>=.03;
  const hide=!detail&&!renderer?.regionalWater;
  if(bar.hidden!==hide)bar.hidden=hide;
  if(bar.hidden)return;
  if(!detail){
    if($('#cityState').textContent)$('#cityState').textContent='';
    $('#cityRetry').hidden=true;
    return;
  }
  const s=scene.stats();
  const msg=s.errors&&!s.ready?tr("Data error"):s.errors+s.ready<9?(tr("Sections")+" ")+s.ready+' / 9':
    s.errors?tr("Part of this area is unavailable"):s.demError?tr("No local terrain"):
    a.weather&&o.clouds&&!Lookout.active()?(a.weather.time===null?tr("Simulated clouds"):tr("GFS clouds ·"))+' '+Math.round(a.weather.cloud)+'%':'';
  if($('#cityState').textContent!==msg)$('#cityState').textContent=msg;
  $('#cityRetry').hidden=!(s.errors||s.demError);
  if(!o.streetNames||a.D>2450||v.s<.26||a.D<55)return;
  const labels=[],[l,b,c,d]=a.m,r=Math.cos(v.a),p=Math.sin(v.a),f=v.flight;
  const focal=f.D*f.scale*Math.min(innerWidth,innerHeight),eye=scene.rise(a.ox,a.oy)+f.alt*2e7+(a.deckLift||0);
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
