'use strict';
// Self-contained so the exact same function can run in a Blob worker and in
// Node. See https://github.com/mapbox/vector-tile-spec/tree/master/2.1 and
// https://openmaptiles.org/docs/schema/ . Coordinates stay local to each
// XYZ tile, +Y south. Retain the buffer past the edge for seamless clipping.
function decodeCity(bytes,z,x,y){
  if(bytes instanceof ArrayBuffer)bytes=new Uint8Array(bytes);
  const out={buildings:[],roads:[],areas:[],streets:[],labels:[],rivers:[]};
  const outlines=[];
  const text=new TextDecoder(),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const limit=bytes.length;
  let p=0,vertices=0,features=0;
  function invalid(){throw Error('Invalid vector tile '+z+'/'+x+'/'+y)}
  if(limit>8*1024*1024)invalid();
  // Parse only the subset of protobuf wire types needed by Mapbox Vector
  // Tiles. Feature ids can exceed 32 bits. Never use bit shifts on the id.
  function uint(end){
    let n=0,factor=1;
    for(let i=0;i<10&&p<end;i++){
      const b=bytes[p++];
      n+=(b&127)*factor;
      if(b<128)return n;
      factor*=128;
    }
    invalid();
  }
  function stop(end){
    const len=uint(end);
    if(len>end-p)invalid();
    return p+len;
  }
  function str(end){
    const next=stop(end);
    const value=text.decode(bytes.subarray(p,Math.min(next,p+512)));
    p=next;return value;
  }
  function skip(tag,end){
    switch(tag&7){
      case 0:uint(end);break;
      case 1:p+=8;break;
      case 2:p=stop(end);break;
      case 5:p+=4;break;
      default:invalid();
    }
    if(p>end)invalid();
  }
  const zig=n=>n%2?-(n+1)/2:n/2;
  function value(end){
    let v;
    while(p<end){
      const tag=uint(end);
      if(tag===10)v=str(end);
      else if(tag===21&&end-p>=4){v=view.getFloat32(p,true);p+=4}
      else if(tag===25&&end-p>=8){v=view.getFloat64(p,true);p+=8}
      else if(tag===32||tag===40)v=uint(end);
      else if(tag===48)v=zig(uint(end));
      else if(tag===56)v=!!uint(end);
      else skip(tag,end);
    }
    return v;
  }
  function geometry(end,extent){
    let u=0,v=0,path;
    const paths=[];
    while(p<end){
      const command=uint(end),id=command&7,count=Math.floor(command/8);
      if(!count)invalid();
      if(id===7&&count===1)continue; // rings are closed implicitly
      if((id!==1&&id!==2)||count*2>end-p||(vertices+=count)>480000)invalid();
      for(let j=0;j<count;j++){
        u+=zig(uint(end));v+=zig(uint(end));
        if(Math.max(Math.abs(u),Math.abs(v))>extent*16)invalid();
        if(id===1){path=[];paths.push(path)}
        else if(!path)invalid();
        path.push([u/extent,v/extent]);
      }
    }
    return paths;
  }
  function polygons(paths,emit){
    let group;
    for(const ring of paths){
      let n=ring.length;
      if(n>1&&ring[0][0]===ring[n-1][0]&&ring[0][1]===ring[n-1][1]){ring.pop();n--}
      if(n<3)continue;
      let area=0;
      for(let a=ring[n-1],i=0;i<n;i++){
        const b=ring[i];
        area+=a[0]*b[1]-b[0]*a[1];a=b;
      }
      // Clockwise in tile coordinates is positive. Each new outside ring
      // starts a polygon, followed by any counter-clockwise courtyards.
      if(area>0){group=[ring];emit(group,area*.5)}
      else if(area<0&&group)group.push(ring);
    }
  }
  const widths={motorway:14,trunk:12,primary:10,secondary:9,tertiary:8,minor:6,
    service:4,track:3,path:1.9,rail:3.3,transit:3,raceway:9,busway:6};
  const kinds={wood:'forest',forest:'forest',park:'park',garden:'park',cemetery:'park',
    recreation_ground:'park',grave_yard:'park',grass:'grass',grassland:'grass',
    meadow:'grass',wetland:'grass',scrub:'grass',heath:'grass',farmland:'farm',
    farm:'farm',farmyard:'farm',orchard:'farm',vineyard:'farm',sand:'sand',beach:'sand',
    residential:'residential',neighbourhood:'residential',industrial:'industrial',
    railway:'industrial',construction:'industrial',quarry:'industrial',commercial:'commercial',
    retail:'commercial',hospital:'commercial',school:'commercial',university:'commercial',
    pitch:'sports',sports_centre:'sports',stadium:'sports',playground:'sports',parking:'parking',
    pedestrian:'paved',footway:'paved',paved:'paved',plaza:'paved',aerodrome:'paved'};
  const layers=new Set(['landcover','landuse','water','park','transportation','transportation_name',
    'waterway','building','place','water_name','poi','housenumber','aeroway','hive_survey']);
  // Shortbread and OpenMapTiles carry different layer and attribute names.
  // Convert the small common subset before classifying individual features.
  const shortbread={land:'landcover',sites:'landuse',ocean:'water',water_polygons:'water',
    water_lines:'waterway',streets:'transportation',street_polygons:'transportation',
    street_labels:'transportation_name',buildings:'building',addresses:'housenumber',
    place_labels:'place',pois:'poi'};
  for(const name in shortbread)layers.add(name);
  const streetKinds={residential:'minor',unclassified:'minor',living_street:'minor',
    footway:'path',cycleway:'path',steps:'path',pedestrian:'path',bridleway:'path',
    light_rail:'rail',tram:'transit',subway:'transit'};
  // A pedestrian zone describes access. Only the surface tag describes
  // its finish. Keep the original kind for occupancy, routing and lights.
  const surfaces=new Map([
    ['paving_stones','pavers'],['sett','pavers'],['bricks','pavers'],
    ['asphalt','asphalt'],['concrete','paved'],['paved','paved'],
    ['gravel','gravel'],['fine_gravel','gravel'],['unpaved','gravel'],
    ['dirt','earth'],['earth','earth'],['ground','earth'],['compacted','earth'],
    ['sand','sandyPath'],['grass','turf']
  ]);
  const flatFinishes=new Map([
    ['bitumen','membrane'],['asphalt','membrane'],['tar_paper','membrane'],
    ['membrane','membrane'],['gravel','gravel'],['metal','metal'],['zinc','metal'],
    ['steel','metal'],['copper','metal'],['metal_sheet','metal'],['tin','metal']
  ]);
  // Keep the worker independent of the current UI language. A street may
  // be searched by its original or any of its localized spellings.
  const languages=new Map();
  for(const code of ['en','ru','uk','fr','de','pl','es','pt','latin']){
    languages.set('name:'+code,code);
    languages.set('name_'+code,code);
  }
  languages.set('name_int','international');
  languages.set('int_name','international');
  const desired=new Set(['class','subclass','water','surface','name','addr:housenumber',
    'roof:shape','roof_shape','roof:material','roof_material',
    'kind','height','min_height','tunnel','bridge','link',
    'ref','housenumber','brunnel','service','indoor','ramp','oneway','rank',
    'render_height','render_min_height','hide_3d','colour','width_m','source','version','license']);
  const clean=v=>String(v??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,120).trim();
  const roofTag=(raw,alias)=>(typeof raw==='string'&&clean(raw)||typeof alias==='string'&&clean(alias)||'').toLowerCase();
  const yes=v=>v===true||v===1||v==='true'||v==='yes'||v==='1';
  function midpoint(path){
    let total=0;
    for(let i=1;i<path.length;i++)total+=Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]);
    let remaining=total/2;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],dx=path[i][0]-a[0],dy=path[i][1]-a[1];
      const length=Math.hypot(dx,dy);
      if(length>0&&remaining<=length)return [a[0]+remaining*dx/length,a[1]+remaining*dy/length];
      remaining-=length;
    }
    return path[0];
  }
  function add(layer,props,type,id,paths){
    if(Object.hasOwn(shortbread,layer)){
      const k=props.kind||'';
      props.class=layer==='ocean'?'ocean':k;
      if(layer==='streets'||layer==='street_labels'){
        const road=String(k).replace(/_link$/,'');
        props.class=Object.hasOwn(streetKinds,road)?streetKinds[road]:road;
        props.subclass=k;
        props.ramp=props.link||k!==road;
      }
      props.brunnel=yes(props.tunnel)?'tunnel':yes(props.bridge)?'bridge':'';
      props.render_height=props.height;
      props.render_min_height=props.min_height;
      layer=shortbread[layer];
    }
    if(type===1&&layer==='hive_survey'){
      const {source,version,license}=props;
      if(![source,version,license].every(s=>typeof s==='string'&&s.trim()))invalid();
      out.survey={source,version,license};
      return;
    }
    const kind=props.class||'',subclass=props.subclass||'';
    // Derived fields can repeat the original in every target language.
    // They must not mask a translation on another segment of this street.
    const original=clean(props.name);
    if(props.derived)for(const [code,text] of Object.entries(props.derived)){
      if(text!==original)(props.names??={})[code]??=text;
    }
    const names=props.names;
    const name=original||names?.en||names?.international||(names&&Object.values(names)[0])||clean(props.ref);
    const number=clean(props.housenumber??props['addr:housenumber']);
    function labelAt(x,y,layer,text=name){
      if(!text||x<0||y<0||x>=1||y>=1)return;
      const house=layer==='housenumber';
      out.labels.push({name:text,...(house?null:names),x,y,kind:house?layer:kind||layer,layer});
    }
    function street(path){
      const [x,y]=midpoint(path);
      out.streets.push({name,...names,x,y,path,kind,layer:'transportation_name'});
    }
    if(type===3&&layer==='building'){
      const top=+props.render_height,base=+props.render_min_height;
      const minHeight=base>0&&base<1400?base:0;
      const height=top>minHeight&&top<=1500?top:minHeight+7;
      const color=clean(props.colour);
      const hidden=yes(props.hide_3d);
      if(hidden&&(height<30||minHeight>0))return;
      // Some providers flatten OSM keys. Keep the actual values even when
      // the mesh has no safe representation for this particular outline.
      const roofShape=roofTag(props['roof:shape'],props.roof_shape);
      const roofMaterial=roofTag(props['roof:material'],props.roof_material);
      const finish=roofMaterial&&flatFinishes.get(roofMaterial);
      polygons(paths,(rings,area)=>{
        const building={id,rings,height,minHeight,color};
        if(roofShape)building.roofShape=roofShape;
        if(roofMaterial)building.roofMaterial=roofMaterial;
        if(finish)building.flatFinish=finish;
        if(out.survey&&top===0&&!minHeight){
          // A measured outline need not have a measured roof. Estimate a
          // low-rise envelope from the outer footprint. The first point's
          // absolute latitude and the stable ID are identical in the gutter.
          const n=2**z,lat=Math.PI*(1-2*(y+rings[0][0][1])/n);
          const metres=40075016.69/(n*Math.cosh(lat));
          const size=area*metres*metres;
          const variation=(Math.imul(id^(id>>>16),0x9e3779b1)>>>0)/4294967296;
          const floors=size<65?1:size<190?1+Math.round(variation):
            size<2500?2+Math.floor(variation*3):2;
          building.height=3.2*floors+.6;
          building.estimated=true;
        }
        (hidden?outlines:out.buildings).push(building);
        // A named footprint may be the only source of a building label.
        // Keep it separate from the mesh and never label hidden outlines.
        if(!hidden&&(name||number)){
          let sx=0,sy=0;
          const ring=rings[0];
          for(let a=ring.at(-1),i=0;i<ring.length;i++){
            const b=ring[i],cross=a[0]*b[1]-a[1]*b[0];
            sx+=(a[0]+b[0])*cross;sy+=(a[1]+b[1])*cross;a=b;
          }
          labelAt(sx/(6*area),sy/(6*area),name?'building':'housenumber',name||number);
        }
      });
    }else if(type===3){
      // Some park boundaries are administrative (historic districts).
      // Avoid covering entire old towns with vegetation.
      const park=layer==='park'&&['park','conservation','national_park','nature_reserve','protected_area'].includes(kind);
      // Ocean polygons can fill a whole tile. Their footprint is a cutout
      // for the wave pass, including in ports with a paved background.
      const marine=kind==='ocean'||kind==='sea'||subclass==='ocean'||subclass==='sea';
      const area=layer==='water'?(marine?'ocean':'water'):park?'park':
        layer==='transportation'||layer==='aeroway'?'paved':
        layer==='landcover'||layer==='landuse'?kinds[kind]||kinds[subclass]:null;
      if(typeof area==='string'){
        const waterKind=area==='water'&&(props.water&&!yes(props.water)?props.water:subclass||kind);
        const finish=(area==='paved'||area==='parking')&&surfaces.get(props.surface);
        polygons(paths,rings=>{
          const item={kind:area,rings};
          if(waterKind)item.waterKind=waterKind;
          if(finish)item.finish=finish;
          out.areas.push(item);
        });
      }
    }else if(type===2){
      if(props.brunnel==='tunnel'||yes(props.indoor)||subclass==='corridor')return;
      for(const path of paths){
        if(path.length<2)continue;
        if(layer==='transportation_name'&&name){
          street(path);
        }else if(layer==='transportation'&&Object.hasOwn(widths,kind)){
          let width=widths[kind];
          if(yes(props.ramp)||yes(props.oneway))width=Math.max(2,width*.7);
          if(subclass==='pedestrian')width=5;
          if(props.service==='driveway')width=2.8;
          if(out.survey&&props.width_m>=1&&props.width_m<=60)width=+props.width_m;
          if(name&&(out.survey||original||names))street(path);
          const road={path,kind,subclass,bridge:props.brunnel==='bridge',width,name};
          const finish=surfaces.get(props.surface);
          if(finish&&(kind==='path'||kind==='track'))road.finish=finish;
          out.roads.push(road);
        }else if(layer==='waterway'){
          const width=kind==='river'?9:kind==='canal'?6:kind==='stream'?2.5:1.3;
          out.rivers.push({path,kind,width,name});
        }
      }
    }else if(type===1){
      if(layer==='poi'&&props.rank>12)return;
      for(const [[x,y]] of paths)labelAt(x,y,layer,layer==='housenumber'?number:name);
    }
  }
  function feature(end,layer,extent,keys,values){
    const props=Object.create(null);
    let id=0,type=0,paths;
    while(p<end){
      const tag=uint(end);
      if(tag===8)id=uint(end);
      else if(tag===18){
        const e=stop(end);
        while(p<e){
          const k=uint(e),v=uint(e);
          if(k>=keys.length||v>=values.length)invalid();
          const key=keys[k];
          if(desired.has(key))props[key]=values[v];
          else if(languages.has(key)){
            // OpenMapTiles may provide a derived name_en as well as an
            // explicit name:en. Preserve the latter regardless of tag order.
            const field=key.startsWith('name:')?'names':'derived',text=clean(values[v]);
            if(text)(props[field]??={})[languages.get(key)]=text;
          }
        }
      }else if(tag===24)type=uint(end);
      else if(tag===34)paths=geometry(stop(end),extent);
      else skip(tag,end);
    }
    if(paths?.length)add(layer,props,type,id,paths);
  }
  function layer(end){
    // Features often precede the string dictionaries. Defer their bodies
    // by recording offsets, without copying or unpacking their geometry.
    let name='',extent=4096;
    const keys=[],values=[],starts=[];
    while(p<end){
      const tag=uint(end);
      if(tag===10){
        name=str(end);
        if(!layers.has(name)){p=end;return}
      }else if(tag===18){
        if(++features>70000)invalid();
        starts.push(p);p=stop(end);
      }else if(tag===26){if(keys.length>=65536)invalid();keys.push(str(end))}
      else if(tag===34){if(values.length>=150000)invalid();values.push(value(stop(end)))}
      else if(tag===40)extent=uint(end);
      else skip(tag,end);
    }
    if(!extent||extent>1048576)invalid();
    if(layers.has(name))for(const start of starts){
      p=start;feature(stop(end),name,extent,keys,values);
    }
    p=end;
  }
  while(p<limit){
    const tag=uint(limit);
    if(tag===26)layer(stop(limit));else skip(tag,limit);
  }
  // The bundled Kyiv tile supplies the Russian spelling on the matching
  // metro station, but omits it from the street's multilingual attributes.
  if(z===14&&x===9581&&y===5524&&out.labels.some(p=>p.name==='Хрещатик'&&p.ru==='Крещатик')){
    for(const s of out.streets)if(s.name==='вулиця Хрещатик')s.ru??='улица Крещатик';
  }
  // A hidden outline normally duplicates the visible building parts. Some
  // landmarks, however, only have the upper tower and no supporting block.
  // Keep the original tall-landmark budget on very dense tiles.
  const candidates=outlines.length>256?outlines.filter(b=>b.height>=35):outlines;
  if(candidates.length&&candidates.length<=256){
    const box=b=>{
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
      for(const [x,y] of b.rings[0]){
        x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
      }
      return {b,x:(x0+x1)/2,y:(y0+y1)/2,w:x1-x0,h:y1-y0};
    };
    const caps=out.buildings.filter(b=>b.minHeight>=30&&b.minHeight>.6*b.height).map(box);
    if(caps.length){
      const bases=out.buildings.filter(b=>b.minHeight===0).map(box);
      function contains(base,{x,y}){
        if(Math.abs(x-base.x)>base.w*.5||Math.abs(y-base.y)>base.h*.5)return false;
        let inside=false;
        for(const ring of base.b.rings){
          let a=ring[ring.length-1];
          for(const b of ring){
            if((a[1]>y)!==(b[1]>y)&&x<a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]))inside=!inside;
            a=b;
          }
        }
        return inside;
      }
      function adjoiningWing({b:outline,x,y,w,h}){
        // Exterior rings are clockwise. Neighbours traverse a common
        // wall in opposite directions, duplicate outlines do not.
        const edges=new Set(outline.rings[0].map((p,i,r)=>p+','+r[(i+1)%r.length]));
        return bases.some(q=>q.b.height===outline.height&&
          2*Math.abs(q.x-x)<=q.w+w&&2*Math.abs(q.y-y)<=q.h+h&&
          q.b.rings[0].some((p,i,r)=>edges.has(r[(i+1)%r.length]+','+p)));
      }
      for(const outline of candidates){
        const base=box(outline),{x,y,w,h}=base;
        const cap=outline.height>=35&&caps.find(p=>{
          // A cornice can overhang the shaft and start exactly at its top.
          const joined=Math.abs(p.b.minHeight-outline.height)<.5;
          const limit=joined?1.15:1.05;
          return (joined||Math.abs(p.b.height-outline.height)<2)&&Math.abs(p.x-x)<w*.1&&
            Math.abs(p.y-y)<h*.1&&p.w>w*.65&&p.w<=w*limit&&p.h>h*.65&&p.h<=h*limit;
        });
        if(cap){
          if(bases.some(p=>Math.abs(x-p.x)<p.w*.5&&Math.abs(y-p.y)<p.h*.5))continue;
          const support={...outline,height:cap.b.minHeight,support:true};
          out.buildings.push(support);bases.push(box(support));
        }else{
          // A narrow tower can sit off centre on a much wider roof. Keep
          // the recorded roof height, including up to 1 m of overlap.
          const tower=caps.find(p=>p.w<w*.5&&p.h<h*.5&&p.b.minHeight<=outline.height&&
            p.b.minHeight>=outline.height-1&&contains(base,p));
          if(!tower||bases.some(q=>contains(q,tower))||!adjoiningWing(base))continue;
          out.buildings.push(outline);bases.push(base);
        }
      }
    }
  }
  return out;
}
