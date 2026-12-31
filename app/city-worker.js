'use strict';
// Serialized with decodeCity and cityMesh into the same local Blob. The
// canvas stays in the worker. Only the detached pixel and vertex buffers
// and a bounded set of names travel back to the renderer.
function cityWorker(){
  let ctx;
  const palette={
    residential:'#bcb9a8',industrial:'#aaa9a1',commercial:'#c5bbac',farm:'#a19965',
    garden:'#74855b',lawn:'#919763',park:'#819864',grass:'#98a96d',forest:'#426647',
    sand:'#d5c59d',sports:'#73957a',parking:'#9f9e96',paved:'#b7b3a9',
    // Keep beach run-up and tree planting off surveyed paths.
    sandyPath:'#c8ba99',turf:'#94a077',
    // Pavers alone have R-G = 29. This survives finish()'s shared tint,
    // and lets district-grid filter their joints with the colour footprint.
    walk:'#b1aa98',earth:'#a48f6d',gravel:'#ae9f83',asphalt:'#777977',pavers:'#c2a596',
    ocean:null,water:'#396779',pond:'#395279',still:'#395279'
  };
  const major=new Set(['motorway','trunk','primary','secondary','tertiary']);
  // Preserve the actual carriageways before flattening paths for camera
  // snapping. One bit per terrain cell, including roads on an adjacent
  // dry tile. A bridge does not cut a roadbed into the river bank.
  function markRoad(cells,a,b){
    const x=a[0]*64,y=a[1]*64,dx=b[0]*64-x,dy=b[1]*64-y;
    const steps=Math.min(192,Math.max(1,Math.ceil(2*Math.max(Math.abs(dx),Math.abs(dy)))));
    for(let k=0;k<=steps;k++){
      const i=Math.floor(x+dx*k/steps),j=Math.floor(y+dy*k/steps);
      if(i>=0&&i<64&&j>=0&&j<64)cells[2*j+(i>>5)]|=1<<(i&31);
    }
    return steps+1;
  }
  async function unpack(bytes){
    const src=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    if(src[0]!==31||src[1]!==139)return src;
    const reader=new Response(src).body.pipeThrough(new DecompressionStream('gzip')).getReader();
    const chunks=[];
    let length=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>8*1024*1024){await reader.cancel();throw Error('Oversized city tile')}
      chunks.push(value);
    }
    const data=new Uint8Array(length);
    let offset=0;
    for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length}
    return data;
  }

  function inRing(ring,u,v){
    let hit=false,a=ring.at(-1);
    for(const b of ring){
      if((a[1]>v)!==(b[1]>v)&&u<(b[0]-a[0])*(v-a[1])/(b[1]-a[1])+a[0])hit=!hit;
      a=b;
    }
    return hit;
  }
  // Only lift whole spans crossing mapped inland water. A clipped way, a
  // grade separation on land, or a tight bend retains the ground fallback.
  function bridgeDecks({roads,areas},span){
    if(!roads.some(r=>r.bridge))return;
    const water=areas.filter(a=>a.kind==='water');
    if(!water.length)return;
    const candidates=[],decks=[],lifted=new Map();
    let budget=262144;
    for(const road of roads){
      if(!road.bridge||road.kind==='rail'||road.path.length<2||road.path.length>32)continue;
      const [x,y]=road.path[0],[u,v]=road.path.at(-1),length=Math.hypot(u-x,v-y)*span;
      if(!(length>=18&&length<=260&&Math.min(x,y,u,v,1-x,1-y,1-u,1-v)>0))continue;
      const dx=(u-x)*span/length,dy=(v-y)*span/length;
      if(road.path.some(([a,b])=>Math.abs((a-x)*dy-(b-y)*dx)*span>.8))continue;
      const foot=road.kind==='path',tram=road.kind==='transit';
      if(tram&&road.subclass!=='tram')continue;
      candidates.push({road,x,y,u,v,dx,dy,length,foot,tram});
      if(candidates.length>96)return;
    }
    // Side paths and parallel tram tracks belong to the same structure.
    // Test both ends so a crossing street cannot widen a bridge.
    candidates.sort((a,b)=>(a.tram-b.tram)||(a.foot-b.foot)||b.road.width-a.road.width);
    if(candidates.length*water.length>32768)return;
    for(const c of candidates){
      const {x,y,u,v,dx,dy,length,foot,tram,road}=c;
      let host,offset,distance=Infinity;
      for(const d of decks){
        if(d.foot||Math.abs(dx*d.dx+dy*d.dy)<.99||length<d.length*.82)continue;
        // A broad crossing may have a cycle track and another footway
        // outside it. Join carriageways only if their aprons overlap.
        const margin=foot?d.lane+Math.min(10,4+d.length*.04):d.half+road.width*.5+1.55;
        const ax=(x-d.x)*span,ay=(y-d.y)*span,bx=(u-d.x)*span,by=(v-d.y)*span;
        const s=ax*d.dx+ay*d.dy,t=bx*d.dx+by*d.dy;
        const left=ay*d.dx-ax*d.dy,right=by*d.dx-bx*d.dy;
        if(Math.min(s,t)< -6||Math.max(s,t)>d.length+6||
           Math.max(Math.abs(left),Math.abs(right))>margin)continue;
        const shift=((y+v-2*d.y)*d.dx-(x+u-2*d.x)*d.dy)*span*.5;
        if(Math.abs(shift)<distance){host=d;offset=shift;distance=Math.abs(shift)}
      }
      if(host){
        if(tram)host.tram=true;
        else if(foot)host.half=Math.max(host.half,distance+road.width*.5+.22);
        else{
          // Re-centre a pair of opposed one-way carriageways. Never
          // stack two nearly coplanar surfaces or railings across a lane.
          const lo=Math.min(-host.lane,offset-road.width*.5),hi=Math.max(host.lane,offset+road.width*.5);
          const move=.5*(lo+hi)/span;
          host.x-=move*host.dy;host.y+=move*host.dx;
          host.lane=.5*(hi-lo);host.half=host.lane+1.55;
        }
        lifted.set(road,host);
        continue;
      }
      if(tram||decks.length>=12)continue;
      const wet=water.some(({rings})=>{
        let hit=false;
        for(const ring of rings){
          if((budget-=ring.length)<0)return false;
          if(inRing(ring,(x+u)*.5,(y+v)*.5))hit=!hit;
        }
        return hit;
      });
      if(budget<0)return;
      if(!wet)continue;
      const lane=foot?0:road.width*.5,half=foot?Math.max(1.46,road.width*.5+.2):lane+1.55;
      decks.push({x,y,dx,dy,length,lane,half,foot,tram:false});
      lifted.set(road,decks.at(-1));
    }
    // A side lane can push the parapet into the next tile even when
    // both endpoints are inside. Fall back as a group, including tracks.
    const whole=decks.filter(d=>{
      const w=d.half/span,du=Math.abs(d.dy*w),dv=Math.abs(d.dx*w);
      for(const s of [0,d.length/span]){
        const u=d.x+s*d.dx,v=d.y+s*d.dy;
        if(u<du||u>1-du||v<dv||v>1-dv)return false;
      }
      return true;
    });
    if(whole.length)return {decks:whole,roads:roads.filter(r=>!whole.includes(lifted.get(r)))};
  }

  // Every block is addressed in the same wrapped Mercator lattice. Shared
  // junctions are pure functions of their world indices, even across a
  // catalogue boundary or the date line. Keep a gutter for seam-crossing lots.
  function cityPlan(x,y,districts,dry){
    const buildings=[],roads=[],areas=[];
    const data={buildings,roads,areas,land:false,dry,rivers:[],labels:[],streets:[]};
    if(!districts.length)return data;
    const nx=16,ny=18,period=16384*nx,edges=new Set();
    function noise(i,j,k){
      let h=Math.imul(i&(period-1),374761393)^Math.imul(j,668265263)^Math.imul(k,135631);
      h=Math.imul(h^(h>>>13),1274126177);
      return ((h^(h>>>16))>>>0)/4294967296;
    }
    function junction(i,j){
      const u=i+x*nx,v=j+y*ny;
      const bend=Math.PI*(u&127)/64;
      return [(i+.52*Math.sin(v*.37)+.33*Math.sin(v*.63+bend)+.13*noise(u,v,1))/nx,
              (j+.70*Math.sin(bend*6)+.28*Math.sin(bend*9+v*.45)+.12*noise(u,v,2))/ny];
    }
    function road(a,b,i,j,horizontal){
      const id=((j+3)*32+i+3)*2+Number(horizontal);
      if(edges.has(id))return;
      edges.add(id);
      const arterial=(horizontal?j+y*ny:i+x*nx)%4===0;
      roads.push({path:[a,b],bridge:false,width:arterial?11:5.7,kind:arterial?'primary':'minor'});
    }
    for(let i=-2;i<=nx+1;i++)for(let j=-2;j<=ny+1;j++){
      const a=junction(i,j),b=junction(i+1,j),c=junction(i+1,j+1),d=junction(i,j+1);
      const point=(u,v)=>[0,1].map(k=>(1-v)*(a[k]*(1-u)+b[k]*u)+v*(d[k]*(1-u)+c[k]*u));
      const [u,v]=point(.5,.5);
      if(u<-.08||u>1.08||v<-.08||v>1.08)continue;
      let density=-1,city;
      for(const region of districts){
        if(u<region.left||u>region.right||v<region.top||v>region.bottom||!inRing(region.ring,u,v))continue;
        const distance=Math.hypot(u-region.x,v-region.y)/region.radius;
        const weight=Math.min(1,Math.sqrt(region.population/360000))/(1+4*distance*distance);
        if(weight>density){density=weight;city=region}
      }
      if(!city)continue;
      if(dry){
        const land=(x,y)=>dry[Math.round(x*8)+2+(Math.round(y*8)+2)*13];
        if(!land(u,v)||!land(...a)||!land(...b)||!land(...c)||!land(...d))continue;
      }
      road(a,b,i,j,true);road(b,c,i+1,j,false);
      road(d,c,i,j+1,true);road(a,d,i,j,false);
      const gx=(x*nx+i)&(period-1),gy=y*ny+j;
      const hash=k=>noise(gx,gy,k);
      const mass=noise(gx>>2,gy>>2,7);
      const artery=(gx&3)===0||(gy&3)===0||(gx&3)===3||(gy&3)===3;
      // Separate the broad urban footprint from much smaller office clusters.
      // A dense centre need not imply high-rises on every street.
      const cluster=noise(gx>>3,gy>>3,27);
      const intensity=density*(.53+.31*mass+.12*cluster)+(artery?.095:0);
      // Large parks, industrial parcels, commercial centres and residential
      // courts share the road frontages. No invented street or place names.
      const square=districts.some(p=>Math.abs(p.x-u)*nx<.45&&Math.abs(p.y-v)*ny<.45);
      const park=square||hash(12)<.073+.064*(1.-density);
      const factory=!park&&mass<.12&&intensity<.35;
      const business=intensity>.46&&!factory;
      // Plant residential plots before paving. The shared raster then
      // excludes entrances, curbs and buildings from the tree mask.
      const soil=.62*hash(52)+.38*mass;
      const court=soil<.34?'lawn':soil<.82-.36*intensity?'garden':'residential';
      const kind=square?'paved':park?'park':factory?'industrial':business?'commercial':court;
      const quad=(l,t,r,b)=>[point(l,t),point(r,t),point(r,b),point(l,b)];
      areas.push({kind,rings:[[a,b,c,d]]});
      if(park)continue;
      // Metric setbacks, dimensions and heights use the block latitude,
      // never the moving lens or the quality selected by the device.
      const span=40075016.69/(16384*Math.cosh(Math.PI*(1-2*(y+v)/16384)));
      const width=span/nx,depth=span/ny;
      const side=Math.min(.29,9.5/width),front=Math.min(.29,9.5/depth);
      const columns=factory?1:Math.max(1,Math.min(3,Math.floor(width/(business?38:29))));
      const rows=factory||depth<56?1:2;
      if(rows>1)areas.push({kind:business||hash(53)<.56?'park':'grass',rings:[quad(side,.435,1-side,.565)]});
      if(artery&&width>64&&hash(48)>.32)
        areas.push({kind:'park',rings:[quad(.063,front,side,1-front)]});
      for(let col=0;col<columns;col++)for(let row=0;row<rows;row++){
        const lot=col*2+row,variation=hash(21+lot);
        if(!factory&&columns>1&&variation<.07)continue;
        const w=(1-2*side)/columns,depthLot=(1-2*front)/rows;
        const inset=(business?.035:.09)+.09*hash(31+lot);
        const l=side+w*(col+inset),r=side+w*(col+1-inset);
        const h=depthLot*(factory?.9:(business?.72:.51)+.21*hash(41+lot));
        const t=row?1-front-h:front;
        const id=(gy*period+gx)*16+lot*2;
        const skyline=variation**5*intensity*28*Math.max(0,cluster*2.7-1.42);
        const height=factory?9:3.2*Math.max(1,Math.round(1+variation*1.7+
          intensity*(1.6+mass*4.15+skyline)));
        const tower=height>39,base=tower?9.6:height;
        const gable=!factory&&height<14&&variation>.29?Math.min(3.2,h*depth*.25):0;
        // The overview uses this same lot address and finish. Choose the
        // roof material independently from its shape and the wall colour.
        // The distant pass recognises industrial blocks by mass alone.
        // Restrict those lots to the cool slate and zinc range at all scales.
        const covering=hash(51+lot)*(mass<.12?.45:1),form=hash(61+lot);
        const flat=factory||!gable&&!tower&&form<(business?.56:.26);
        // Follow the same bilinear lot lines at every zoom. Walks end
        // under the sidewalk and do not become roads or traffic routes.
        if(!business&&!factory&&width>38&&depth>32){
          const middle=(l+r)*.5,half=Math.min((r-l)*.32,(.94+.87*hash(61+lot))/width);
          const dx=1.28/width,dy=1.28/depth;
          areas.push({kind:'walk',owner:id,rings:[
            quad(middle-half,row?t+h:0,middle+half,row?1:t),
            quad(l-dx,t-dy,r+dx,t+h+dy)
          ]});
        }
        buildings.push({id,parcel:true,rings:[quad(l,t,r,t+h)],height:base+gable,minHeight:0,
          gable,form,covering,roofShape:flat?'flat':undefined});
        if(tower)buildings.push({id:id+1,parcel:true,rings:[quad(l+w*.10,t+.14*h,r-w*.10,t+.86*h)],
          height,minHeight:base,covering});
      }
    }
    return data;
  }

  // Use the same polygon coverage for the coast probes and individual
  // lots. Pair crossings on each row to preserve islands and inner courts.
  function fillArea(rings,mask,size,scale,offset,value){
    const limit=x=>Math.max(0,Math.min(size,Math.ceil(scale*x+offset)));
    let top=Infinity,bottom=-Infinity;
    for(const [,v] of rings[0]){top=Math.min(top,v);bottom=Math.max(bottom,v)}
    const cuts=[];
    for(let row=limit(top),end=limit(bottom);row<end;row++){
      const y=(row-offset)/scale;
      cuts.length=0;
      for(const ring of rings){
        let a=ring[ring.length-1];
        for(const b of ring){
          if((a[1]>y)!==(b[1]>y))cuts.push(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]));
          a=b;
        }
      }
      cuts.sort((a,b)=>a-b);
      for(let i=1;i<cuts.length;i+=2)
        mask.fill(value,row*size+limit(cuts[i-1]),row*size+limit(cuts[i]));
    }
  }
  function surveyCoast(areas){
    if(!areas.some(a=>a.kind==='ocean'))return;
    const mask=new Uint8Array(169).fill(1);
    for(const area of areas)if(area.kind==='ocean')fillArea(area.rings,mask,13,8,2,0);
    return mask;
  }
  const openSpace=new Set(['water','forest','park','grass','sports','parking','paved','sand','farm']);

  // Image detections in a marina can include vessels. Never infer a
  // ground-level house fully offshore from that layer alone. Test the
  // detailed coastline, including island holes, not the coarse dry mask.
  function reconcileFootprints(data,span,extra){
    if(!data.survey?.source?.startsWith('Microsoft Global ML Building Footprints'))return;
    const sea=data.areas.filter(a=>a.kind==='ocean');
    if(!sea.length)return;
    const margin=1.5/span; // shoreline simplification tolerance
    data.buildings=data.buildings.filter(building=>{
      if(building.minHeight)return true;
      const ring=building.rings[0],[x,y]=ring[0];
      let l=x,r=x,t=y,b=y;
      for(const [u,v] of ring){
        l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);b=Math.max(b,v);
      }
      // Check the actual footprint along a diagonal quay. Keep it if
      // any segment could touch it within the shoreline tolerance.
      function touches(path,pad,closed){
        let a=closed?path.at(-1):path[0];
        for(const p of path){
          if(Math.min(a[0],p[0])<=r+pad&&Math.max(a[0],p[0])>=l-pad&&
             Math.min(a[1],p[1])<=b+pad&&Math.max(a[1],p[1])>=t-pad){
            const dx=p[0]-a[0],dy=p[1]-a[1];
            const limit=pad*Math.hypot(dx,dy);
            let low=Infinity,high=-Infinity;
            for(const [u,v] of ring){
              const cross=(u-a[0])*dy-(v-a[1])*dx;
              low=Math.min(low,cross);high=Math.max(high,cross);
            }
            if(low<=limit&&high>=-limit)return true;
          }
          a=p;
        }
        return false;
      }
      if(!sea.some(({rings})=>{
        let wet=false;
        for(const coast of rings){
          if(inRing(coast,x,y))wet=!wet;
        }
        return wet&&!rings.some(coast=>touches(coast,margin,true));
      }))return true;
      return data.roads.some(s=>touches(s.path,margin+.5*s.width/span,false))||
        extra?.some(o=>touches(o.rings[0],margin,true)||inRing(o.rings[0],x,y));
    });
  }

  // An import can cover just a few blocks. Reserve measured footprints
  // and rights of way first. Test whole procedural lots (including a
  // tower's podium), never clip a building at the survey boundary.
  function mergeSurvey(data,plan,span,extra){
    reconcileFootprints(data,span,extra);
    const grid=new Uint8Array(160*160);
    const cell=u=>Math.max(0,Math.min(159,16+Math.floor(u*128)));
    function occupied(points,margin,mark=false){
      let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
      for(const [u,v] of points){
        l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);b=Math.max(b,v);
      }
      const d=margin/span,x0=cell(l-d),x1=cell(r+d),y1=cell(b+d);
      for(let y=cell(t-d);y<=y1;y++){
        if(mark)grid.fill(1,y*160+x0,y*160+x1+1);
        else for(let x=x0;x<=x1;x++)if(grid[y*160+x])return true;
      }
      return false;
    }
    if(data.survey){
      data.survey.buildings=data.buildings.length;
      data.survey.roads=data.roads.length;
    }
    // Reserve only the corridor a line crosses on each row. A long
    // diagonal avenue must not empty the whole rectangle between its ends.
    function reserve(path,margin,closed=false){
      const d=margin/span;
      for(let i=closed?0:1;i<path.length;i++){
        let a=path[i?i-1:path.length-1],b=path[i];
        if(a[1]>b[1]){const p=a;a=b;b=p}
        const slope=b[1]===a[1]?0:(b[0]-a[0])/(b[1]-a[1]);
        for(let y=cell(a[1]-d),end=cell(b[1]+d);y<=end;y++){
          const low=(y-16)/128-d,high=(y-15)/128+d;
          const u=low<=a[1]?a[0]:a[0]+slope*(low-a[1]);
          const v=high>=b[1]?b[0]:a[0]+slope*(high-a[1]);
          grid.fill(1,y*160+cell(Math.min(u,v)-d),y*160+cell(Math.max(u,v)+d)+1);
        }
      }
    }
    function reserveArea(area){
      fillArea(area.rings,grid,160,128,15.5,1);
      // Include channels and verges narrower than one cell.
      for(const ring of area.rings)reserve(ring,0,true);
    }
    for(const area of data.areas)if(area.kind==='ocean')reserveArea(area);
    for(const b of data.buildings)occupied(b.rings[0],1,true);
    // Keep survey footprints. Add only street-map buildings beyond
    // their bounds, then reserve both before filling procedural lots.
    if(extra){
      const additions=extra.filter(b=>!occupied(b.rings[0],0));
      for(const b of additions){
        data.buildings.push(b);
        occupied(b.rings[0],1,true);
      }
    }
    // Mapped buildings and bridges can stand within a park or over water.
    // Apply land-use exclusions only to generated lots and streets.
    if(plan.buildings.length||plan.roads.length){
      for(const area of data.areas)if(openSpace.has(area.kind))reserveArea(area);
      for(const river of data.rivers)reserve(river.path,river.width*.5+2);
      for(const road of data.roads)reserve(road.path,road.width*.5+2);
    }
    const kept=new Set();
    for(const b of plan.buildings){
      if(b.minHeight?!kept.has(b.id-1):occupied(b.rings[0],1.5))continue;
      kept.add(b.id);data.buildings.push(b);
    }
    for(const road of plan.roads)if(!occupied(road.path,road.width*.5+2))data.roads.push(road);
    for(const area of plan.areas)if(area.kind!=='walk'||kept.has(area.owner))data.areas.push(area);
    // On a surveyed coast the raster's ocean cutouts replace coarse
    // 1-arcminute guesses in the transparent pixels below street level.
    if(data.areas.some(a=>a.kind==='ocean'))data.land=true;
    else if(data.survey&&!extra)data.land=false;
    data.dry=data.land?undefined:plan.dry;
    return data;
  }

  // Classify once in source tile coordinates, before projecting street
  // patches. A clipped fragment cannot establish the size of a lake.
  function markStillWater(areas,span){
    for(const area of areas){
      if(area.kind!=='water')continue;
      const type=area.waterKind;
      if(type==='pond'||type==='swimming_pool'||type==='pool'||type==='fountain'){
        area.still=true;
        continue;
      }
      // Some providers use "lake" even for tiny ornamental pools.
      // Keep short reaches of flowing water connected to their river.
      if(type==='river'||type==='riverbank'||type==='stream'||type==='canal'||type==='drain'||type==='ditch')continue;
      let left=1,top=1,right=0,bottom=0;
      for(const [x,y] of area.rings[0]){
        left=Math.min(left,x);top=Math.min(top,y);
        right=Math.max(right,x);bottom=Math.max(bottom,y);
      }
      if(left>0&&top>0&&right<1&&bottom<1&&Math.max(right-left,bottom-top)*span<=85)area.still=true;
    }
  }
  function raster(data,span,size,lamps){
    if(ctx?.canvas.width!==size){
      ctx=new OffscreenCanvas(size,size).getContext('2d',{willReadFrequently:true});
    }
    ctx.resetTransform();
    ctx.clearRect(0,0,size,size);
    ctx.lineJoin=ctx.lineCap='round';
    const scale=size/span; // pixels per ground metre
    const {areas,buildings,roads,rivers}=data;
    function trace(target,line,close){
      target.moveTo(line[0][0]*size,line[0][1]*size);
      for(let i=1;i<line.length;i++)target.lineTo(line[i][0]*size,line[i][1]*size);
      if(close)target.closePath();
    }
    function paint(path,color){
      ctx.fillStyle=color;
      ctx.fill(path); // MVT exterior and hole rings have opposite winding
    }
    function stroke(path,color,width){
      ctx.strokeStyle=color;
      ctx.lineWidth=width;
      ctx.stroke(path);
    }

    // Let the surrounding terrain show through gaps in mapped land use.
    // A tile-wide urban/rural switch creates sharp squares at town edges.
    if(data.land??(buildings.length||roads.length||rivers.length||areas.some(a=>a.kind!=='ocean'))){
      ctx.fillStyle=data.surveyGround?'#879165':'#78836010';
      ctx.fillRect(0,0,size,size);
    }
    const patches=Object.create(null);
    for(const {rings,kind,still,waterKind,finish} of areas){
      // Separate natural banks from pool decks and fountain surrounds.
      const pool=waterKind==='swimming_pool'||waterKind==='pool'||waterKind==='fountain';
      const material=still?(pool?'still':'pond'):finish||kind;
      const path=patches[material]??=new Path2D();
      for(const ring of rings)trace(path,ring,true);
    }
    for(const kind in palette){
      // Paint damp earth underneath beaches, plazas, quays and paths.
      // The water itself still clips their exact inner edge below.
      if(kind==='sand'){
        if(patches.water)stroke(patches.water,'#756848',Math.max(1.3,scale*4));
        if(patches.pond)stroke(patches.pond,'#756848',Math.max(.7,scale*1.6));
      }
      const path=patches[kind];
      if(!path)continue;
      if(kind==='ocean'){
        // Cut back even overlapping land use, before inland water and
        // bridges. Do not outline the clipped perimeter of a sea tile.
        ctx.globalCompositeOperation='destination-out';
        paint(path,'#000');
        ctx.globalCompositeOperation='source-over';
        continue;
      }
      paint(path,palette[kind]);
      if(kind==='water')stroke(path,'#527d82',Math.max(.7,scale*1.6));
    }
    for(const {path,width} of rivers){
      const line=new Path2D();
      trace(line,path);
      stroke(line,palette.water,Math.max(.8,width*scale));
    }

    // Batch the road network by material and width. A common casing pass
    // leaves intersections open. Bridge decks go above the ground network.
    const batches=new Map();
    for(const {kind,width,bridge,path,finish} of roads){
      const key=kind+'_'+width+'_'+bridge+'_'+(finish||'');
      if(!batches.has(key))batches.set(key,{kind,width,bridge,finish,path:new Path2D()});
      trace(batches.get(key).path,path);
    }
    const groups=[...batches.values()].sort((a,b)=>a.width-b.width);
    for(const elevated of [false,true]){
      const normal=[],rail=[];
      for(const b of groups){
        if(b.bridge!==elevated)continue;
        if(b.kind==='rail'||b.kind==='transit'){rail.push(b);continue}
        const w=Math.max(.68,b.width*scale);
        const walk=b.kind==='path'||b.kind==='track',artery=major.has(b.kind);
        if(elevated)stroke(b.path,'#383d4280',w+Math.max(1.6,6*scale));
        if(!walk&&scale>.12){
          const curb=w+Math.max(1.25,scale*(artery?4:2.7));
          stroke(b.path,'#85847b',curb+.75);
          stroke(b.path,'#ccc8ba',curb);
          data.curb?.(b.path,curb,w,stroke);
        }
        normal.push({path:b.path,w,artery,walk,finish:b.finish});
      }
      for(const {path,w,artery,walk,finish} of normal){
        // A 6.3 m avenue is just 2.2 texels at the compact tile size.
        // Offset the bright kerbs blended into its edges before linear
        // filtering. Keep surveyed widths and full-resolution paint.
        const narrow=w<3.6;
        const asphalt=artery?(narrow?'#505458':'#646669'):(narrow?'#626565':'#777977');
        stroke(path,walk?palette[finish]||'#c9bfa9':asphalt,w);
      }
      if(data.markings)data.markings(elevated,stroke);
      else if(scale>.17){
        ctx.lineCap='butt';
        ctx.setLineDash([3.8*scale,5.2*scale]);
        for(const {path,w,artery} of normal){
          if(artery&&w>1.8)stroke(path,w<3.6?'#e7e4ca40':'#e7e4caa8',Math.max(.43,.32*scale));
        }
        ctx.setLineDash([]);
        ctx.lineCap='round';
      }
      for(const {path,width} of rail){
        const w=Math.max(.8,width*scale);
        stroke(path,'#7c7568',w+.45);
        if(w>1){
          ctx.lineCap='butt';
          ctx.setLineDash(data.markings?[.22*scale,.44*scale]:[.7,Math.max(1.1,scale*2)]);
          stroke(path,'#504f49',w+.7);
          ctx.setLineDash([]);
          ctx.lineCap='round';
          stroke(path,'#dad8cd',data.markings?1.56*scale:w*.9);
          stroke(path,'#615f5a',data.markings?1.34*scale:w*.52);
        }
      }
    }

    // Only the contact line is baked. Directional shadows follow the
    // current sun and the visible geometry, including the buildings toggle.
    if(buildings.length){
      const footprint=new Path2D();
      for(const {rings,minHeight} of buildings)if(minHeight<1)
        for(const ring of rings)trace(footprint,ring,true);
      if(data.markings||buildings.length<1600)stroke(footprint,'#332f2c60',Math.max(1.1,scale*.58));
      paint(footprint,'#a69b90');
    }
    const pixels=ctx.getImageData(0,0,size,size).data;
    const opaque=roadLights(pixels,roads,span,size,data,lamps);
    return {pixels,opaque};
  }

  function structures(data,span,focus,southSpan,size){
    // Collect only ground-floor walls that passed mesh validation and
    // the triangle budget. A dense tile may be rebuilt around a new focus.
    // Keep its shelter field in sync without repainting the street inset.
    const ground=[],mesh=cityMesh(data.buildings,span,focus,southSpan,ground);
    const n=size>>1,contact=new Uint8Array(n*n);
    if(ground.length){
      const pad=2;
      const footprint=new Path2D();
      for(const {rings} of ground)for(const ring of rings){
        footprint.moveTo(ring[0][0],ring[0][1]);
        for(let i=1;i<ring.length;i++)footprint.lineTo(ring[i][0],ring[i][1]);
        footprint.closePath();
      }
      ctx.clearRect(0,0,n+2*pad,n+2*pad);
      ctx.save();
      ctx.translate(pad+.5,pad+.5);
      ctx.scale(n-1,n-1);
      ctx.fillStyle='#000';
      ctx.fill(footprint);
      ctx.restore();
      const width=n+2*pad;
      blurFootprint(ctx.getImageData(0,0,width,width).data,contact,n,span);
    }
    return {mesh,contact,groups:buildingGroups(mesh)};
  }

  // Keep the accepted vertices and draw order intact. Each conservative
  // box encloses a contiguous run of whole triangles, including every
  // roof vertex. The camera and light test these bounds separately.
  function buildingGroups(mesh){
    const step=18*3,stride=8*step;
    const bounds=new Float32Array(5*Math.ceil(mesh.length/stride));
    for(let i=0,b=0;i<mesh.length;i+=stride,b+=5){
      let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity,h=0;
      const end=Math.min(i+stride,mesh.length);
      for(let j=i;j<end;j+=8){
        x=Math.min(x,mesh[j]);y=Math.min(y,mesh[j+1]);
        u=Math.max(u,mesh[j]);v=Math.max(v,mesh[j+1]);h=Math.max(h,mesh[j+2]);
      }
      bounds[b]=x;bounds[b+1]=y;bounds[b+2]=u;bounds[b+3]=v;bounds[b+4]=h;
    }
    return {bounds,step};
  }

  // Gaussian with a two-texel gutter. Transpose the first pass to
  // keep both sets of filter taps adjacent. Sample the shared boundary
  // in both tiles, including walls just outside the original viewport.
  function blurFootprint(mask,contact,n,span){
    const stride=n+4,pad=2;
    const sigma=Math.max(.56,Math.min(1.7,3.55*n/span));
    const a=Math.exp(-.5/(sigma*sigma)),b=a**4,gain=1/(1+2*(a+b));
    const temp=new Uint8Array(n*stride);
    for(let i=0;i<stride;i++)for(let j=0,p=4*(i*stride+pad)+3;j<n;j++,p+=4){
      temp[i+j*stride]=Math.round((mask[p]+a*(mask[p-4]+mask[p+4])+b*(mask[p-8]+mask[p+8]))*gain);
    }
    for(let i=0;i<n;i++)for(let j=0,p=i*stride+pad;j<n;j++,p++){
      contact[i+j*n]=Math.round((temp[p]+a*(temp[p-1]+temp[p+1])+b*(temp[p-2]+temp[p+2]))*gain);
    }
  }

  // The lower half of alpha stores ground coverage, the upper half
  // lamp intensity on opaque pavement. No second colour map or draw
  // call is needed, and the same mask works when UTC changes at runtime.
  // Open land is a tint over the world material. Keep the palette RGB
  // intact for tree placement and encode coverage before collecting cutouts.
  function landAlpha(r,g,b,a){
    // Include the antialiased edge over the translucent rural background.
    if(g-b<20)return a;
    if(Math.abs(r-161)<=3&&Math.abs(g-153)<=3&&Math.abs(b-101)<=3)return Math.min(a,40);
    if(a<255||Math.abs(r-152)<=3&&Math.abs(g-169)<=3&&Math.abs(b-109)<=3||
       Math.abs(r-66)<=3&&Math.abs(g-102)<=3&&Math.abs(b-71)<=3)return Math.min(a,64);
    return a;
  }
  function roadLights(pixels,roads,span,size,{dry,left=0,top=0,zoom=1}={},lamps){
    // Only 255 maps to full ground coverage (128). Lamps can only raise
    // alpha on those same pixels. Check the inset in this existing pass.
    let alpha=255;
    for(let i=3;i<pixels.length;i+=4){
      pixels[i]=landAlpha(pixels[i-3],pixels[i-2],pixels[i-1],pixels[i]);
      alpha&=pixels[i];
      // Pad the cutout with marine RGB for linear filtering across the
      // shore and street inset. Keep zero alpha to reveal the world in flight.
      if(!pixels[i]){
        // In flight, transparent areas reveal the world below. The street
        // sky pass needs a land colour too, including just beyond the city.
        const pos=i>>2;
        const land=dry&&dry[28+Math.round(8*(left+pos%size/(size*zoom)))+
          13*Math.round(8*(top+Math.floor(pos/size)/(size*zoom)))];
        pixels[i-3]=land?97:24;pixels[i-2]=land?115:69;pixels[i-1]=land?72:99;
      }
      else pixels[i]=(pixels[i]+1)>>1;
    }
    const scale=size/span,radius=Math.max(2,14*scale);
    let remaining=5000,samples=20000;
    for(const road of roads){
      const {path,kind,width}=road;
      const artery=major.has(kind);
      if(!artery&&kind!=='minor')continue;
      const step=artery?54:82;
      // Start on the original MVT line so that the street inset preserves
      // lamp positions. Place the lamps by the kerb, not in the driving lane.
      let next=step*.36;
      for(let j=1;j<path.length;j++){
        const [x,y]=path[j-1],dx=path[j][0]-x,dy=path[j][1]-y;
        const length=Math.hypot(dx,dy)*span;
        if(!length)continue;
        for(;next<length;next+=step){
          if(--samples<0)return alpha===255;
          const cx=(x+(dx*next-dy*width*.46)/length)*size;
          const cy=(y+(dy*next+dx*width*.46)/length)*size;
          if(cx< -radius||cx>size+radius||cy< -radius||cy>size+radius)continue;
          if(--remaining<0)return alpha===255;
          const x0=Math.max(0,Math.floor(cx-radius)),x1=Math.min(size,cx+radius);
          const y0=Math.max(0,Math.floor(cy-radius)),y1=Math.min(size,cy+radius);
          const gain=artery?127:91;
          if(lamps)lamps.push({road,x:(x+dx*next/length)*span,y:(y+dy*next/length)*span,
            ux:dx*span/length,uy:dy*span/length});
          for(let v=y0;v<y1;v++)for(let u=x0;u<x1;u++){
            const p=(v*size+u)*4+3;
            if(pixels[p]<128||pixels[p-1]>pixels[p-3]+24)continue;
            const r=((u+.5-cx)**2+(v+.5-cy)**2)/(radius*radius);
            if(r<1)pixels[p]=Math.max(pixels[p],128+gain*(1-r)**2/(1+16*r));
          }
        }
        next-=length;
      }
    }
    return alpha===255;
  }

  // Fit a closed course to actual opaque inland water, after roads and
  // bridge decks have cut the raster but before finish() tints it.
  function waterRoute(pixels,span,size,buildings,decks=[]){
    const scale=size/span;
    const rgba=new Uint32Array(pixels.buffer,pixels.byteOffset,size*size);
    const water=new Uint32Array(Uint8Array.of(57,103,121,128).buffer)[0];
    const wet=(x,y)=>rgba[Math.floor(y)*size+Math.floor(x)]===water;
    // The full ellipse, inflated for the hull, must fit in the tile.
    // Check scan lines, not just evenly spaced samples of its perimeter.
    function clear(x,y,u,v,a,b,h){
      const skew=u*v*(a*a-b*b)/(h*h),radius=a*b/h;
      for(let j=Math.ceil(y-h-.5);j+.5<=y+h;j++){
        const d=j+.5-y,c=x+d*skew;
        const r=radius*Math.sqrt(Math.max(0,1-(d/h)**2));
        const end=j*size+Math.floor(c+r-.5);
        for(let i=j*size+Math.ceil(c-r-.5);i<=end;i++)if(rgba[i]!==water)return false;
      }
      // Raised decks no longer interrupt the water paint. Reject a
      // course if its envelope could bring the hull against a pier.
      for(const d of decks){
        const dx=x-d.x*size,dy=y-d.y*size;
        const along=Math.max(0,Math.min(d.length*scale,dx*d.dx+dy*d.dy));
        if(Math.hypot(dx-along*d.dx,dy-along*d.dy)<=a+d.half*scale)return false;
      }
      // Elevated building parts have no footprint in the colour raster.
      for(const building of buildings)if(building.minHeight>=1){
        let outside=15;
        for(const [px,py] of building.rings[0]){
          const dx=px*size-x,dy=py*size-y;
          const l=dx*u+dy*v,w=dy*u-dx*v;
          outside&=(l< -a?1:l>a?2:0)|(w< -b?4:w>b?8:0);
          if(!outside)return false;
        }
      }
      return true;
    }
    // Largest first. A low-discrepancy sequence gives the same candidates
    // on desktop and compact tiles. Minimum turn radius b²/a exceeds 21m.
    let remaining=24;
    for(const [length,width] of [[250,112],[164,72],[110,54],[76,40]]){
      const b=(width+8)*scale+1,a=b*length/width;
      if(a*2>=size)continue;
      for(let i=0;i<896;i++){
        const x=((.5+i*.754877666)%1)*size,y=((.5+i*.569840291)%1)*size;
        if(x<b||y<b||x+b>=size||y+b>=size||!wet(x,y)||
           !wet(x-b,y)||!wet(x+b,y)||!wet(x,y-b)||!wet(x,y+b))continue;
        for(let k=0;k<8;k++){
          const u=Math.cos(k*Math.PI/8),v=Math.sin(k*Math.PI/8);
          const w=Math.hypot(u*a,v*b),h=Math.hypot(v*a,u*b);
          if(x<w||y<h||x+w>=size||y+h>=size||!wet(x-a*u,y-a*v)||!wet(x+a*u,y+a*v)||
             !wet(x-b*v,y+b*u)||!wet(x+b*v,y-b*u))continue;
          if(clear(x,y,u,v,a,b,h))return [x/size,y/size,u,v,length,width];
          if(!--remaining)return;
        }
      }
    }
  }

  // Bits W/N/E/S. Only an opaque river or lake can seed an extension.
  // Ocean cutouts retain marine RGB too, but have no coverage.
  function riverEdges(pixels,size){
    const wet=i=>pixels[i+3]>=120&&pixels[i+2]-pixels[i]>=46;
    let edges=0;
    for(let i=0;i<size&&edges!==15;i++){
      if(wet(4*i*size))edges|=1;
      if(wet(4*i))edges|=2;
      if(wet(4*((i+1)*size-1)))edges|=4;
      if(wet(4*((size-1)*size+i)))edges|=8;
    }
    return edges;
  }
  function streetPatch(data,span,size,focus,width){
    if(!Number.isFinite(focus?.x)||!Number.isFinite(focus?.y)||!(width>=50&&width<=640))
      throw Error('Invalid street patch extent');
    const zoom=span/width,scale=size/width;
    const left=focus.x-.5/zoom,top=focus.y-.5/zoom;
    const project=line=>line.map(([x,y])=>[(x-left)*zoom,(y-top)*zoom]);
    // Keep complete intersecting lines to preserve dash phase as the
    // observer moves. Don't reject enclosing polygons without vertices
    // inside the patch, or lamps whose light reaches into the view.
    function near(line,pad){
      const loX=left-pad/span,hiX=left+1/zoom+pad/span;
      const loY=top-pad/span,hiY=top+1/zoom+pad/span;
      let outside=15;
      for(const [x,y] of line){
        outside&=(x<loX?1:x>hiX?2:0)|(y<loY?4:y>hiY?8:0);
        if(!outside)return true;
      }
      return false;
    }
    const polygons=arr=>arr.filter(b=>near(b.rings[0],3))
      .map(b=>({...b,rings:b.rings.map(project)}));
    const lines=arr=>arr.filter(r=>near(r.path,r.width*.5+14))
      .map(r=>({...r,path:project(r.path)}));
    const roads=lines(data.roads);
    const patch={
      dry:data.dry,surveyGround:data.surveyGround,left,top,zoom,
      areas:polygons(data.areas),buildings:polygons(data.buildings),roads,rivers:lines(data.rivers),
      land:data.land??!!(data.buildings.length||data.roads.length||data.rivers.length||data.areas.some(a=>a.kind!=='ocean')),
      curb(path,outer,inner,stroke){
        // Slabs, the bevel of the kerb, and its narrow drainage channel.
        // All of these precede the common asphalt pass so junctions stay open.
        ctx.lineCap='butt';
        ctx.setLineDash([.065*scale,1.52*scale]);
        stroke(path,'#716f657d',outer);
        ctx.setLineDash([]);
        ctx.lineCap='round';
        stroke(path,'#99988c',inner+.83*scale);
        stroke(path,'#dedbca',inner+.64*scale);
        stroke(path,'#494c4a',inner+.29*scale);
      },
      markings(elevated,stroke){
        const network=roads.filter(r=>r.bridge===elevated&&r.kind!=='rail'&&r.kind!=='transit'&&
          r.kind!=='path'&&r.kind!=='track');
        // MVT paths sharing a vertex at the same grade form a junction.
        // Estimate paint from street widths. Never infer a crossing just
        // because two projected lines intersect at different elevations.
        const nodes=new Map();
        const urban=kind=>kind==='minor'||kind==='tertiary'||kind==='secondary'||kind==='primary';
        for(const {path,width,kind} of network){
          for(let i=0;i<path.length;i++){
            const key=path[i].join(','),node=nodes.get(key)??{degree:0,radius:0,walk:true};
            node.degree+=(i===0||i===path.length-1)?1:2;
            node.radius=Math.max(node.radius,width*.5+.5);
            node.walk&&=urban(kind);
            nodes.set(key,node);
          }
        }
        const edge=new Path2D(),lane=new Path2D(),centre=new Path2D(),divider=new Path2D();
        const stripes=new Path2D();
        for(const {path,kind,width:w} of network){
          if((!major.has(kind)&&kind!=='minor')||w<4.8)continue;
          const points=path.map(([x,y],i)=>{
            const node=nodes.get(path[i].join(','));
            return {x:x*width,y:y*width,gap:node.degree>2?node.radius:0,
              walk:!elevated&&node.walk&&node.degree===4&&node.radius>=4&&w<=19};
          });
          // Anchor each bar to its junction in metres. Only the worker
          // paints these, into the same fading inset as the lane markings.
          for(let i=0;i<points.length;i++){
            const a=points[i];
            if(!a.walk)continue;
            for(const b of [points[i-1],points[i+1]]){
              if(!b)continue;
              const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
              if(len<a.gap+b.gap+12)continue;
              const ux=dx/len,uy=dy/len,n=Math.floor((w-.65)/.88);
              for(let j=0;j<n;j++){
                const shift=(j-(n-1)*.5)*.88;
                const x=a.x+ux*(a.gap+.55)-uy*shift,y=a.y+uy*(a.gap+.55)+ux*shift;
                stripes.moveTo(x*scale,y*scale);
                stripes.lineTo((x+ux*2.85)*scale,(y+uy*2.85)*scale);
              }
            }
          }
          if(!major.has(kind))continue;
          for(const p of points)if(p.walk)p.gap+=4.2;
          // Use a bounded miter at bends, so parallel stripes stay at a
          // constant distance from the road centre without long spikes.
          for(let i=0;i<points.length;i++){
            const p=points[i],a=points[i-1]||p,b=points[i+1]||p;
            const l=Math.hypot(p.x-a.x,p.y-a.y)||1,r=Math.hypot(b.x-p.x,b.y-p.y)||1;
            const ax=(p.x-a.x)/l,ay=(p.y-a.y)/l,bx=(b.x-p.x)/r,by=(b.y-p.y)/r;
            const factor=1/Math.max(.5,1+ax*bx+ay*by);
            p.nx=-(ay+by)*factor;p.ny=(ax+bx)*factor;
          }
          function parallel(line,offset){
            let join=false;
            for(let i=1;i<points.length;i++){
              const a=points[i-1],b=points[i];
              const length=Math.hypot(b.x-a.x,b.y-a.y);
              if(length<=a.gap+b.gap){join=false;continue}
              const ax=a.x+a.nx*offset,ay=a.y+a.ny*offset;
              const bx=b.x+b.nx*offset,by=b.y+b.ny*offset;
              if(!join)line.moveTo((ax+(bx-ax)*a.gap/length)*scale,(ay+(by-ay)*a.gap/length)*scale);
              line.lineTo((bx+(ax-bx)*b.gap/length)*scale,(by+(ay-by)*b.gap/length)*scale);
              join=!b.gap;
            }
          }
          for(const side of [-1,1]){
            if(w>=6.8)parallel(edge,side*(w*.5-.34));
            if(w>=11.5)parallel(lane,side*w*.25);
          }
          parallel(w>=11.5?divider:centre,0);
        }
        ctx.lineCap='butt';
        stroke(stripes,'#eee9d9cf',.45*scale);
        // A sub-texel line vanishes at oblique angles. Keep its filtered
        // silhouette in the two cheaper rasters without changing the curb.
        stroke(edge,'#e1decbba',Math.max(.49,.14*scale));
        stroke(divider,'#dedbca',Math.max(.58,.21*scale));
        ctx.setLineDash([3.8*scale,5.2*scale]);
        stroke(centre,'#ece8d6d5',Math.max(.58,.17*scale));
        stroke(lane,'#ece8d6c6',Math.max(.49,.14*scale));
        ctx.setLineDash([]);
        ctx.lineCap='round';
      }
    };
    return raster(patch,width,size);
  }

  function finish(pixels,span,size,z,x,y,cutouts,measured,wild){
    // The local window can cross the date line in either direction.
    // Seed from the physical tile, keeping the unwrapped frame for drawing.
    const period=2**z;
    x=(x%period+period)%period;
    // Use the *visible* opaque vegetation colours as the planting mask
    // before tinting the ground. Roads, sports fields, courtyards, roofs,
    // water and even the antialiased edges of those features stay clear.
    const mask=new Uint8Array(size*size);
    let cover=0;
    const tile=Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791);
    let seed=tile;
    function rand(){
      seed=(Math.imul(1664525,seed)+1013904223)|0;
      return (seed>>>0)/4294967296;
    }
    // Low-frequency noise is sampled in global tile coordinates. The
    // shared lattice prevents a colour discontinuity on forest boundaries.
    function lattice(u,v){
      let n=Math.imul(u,374761393)+Math.imul(v,668265263);
      n=Math.imul(n^(n>>>13),1274126177);
      return (n^(n>>>16))/2147483648;
    }
    const row=new Float32Array(size);
    function noise(j,step,amp){
      const v=y*(size/step)+Math.floor(j/step),fy=(j%step)/step;
      let u=x*(size/step);
      let a=lattice(u,v)*(1-fy)+lattice(u,v+1)*fy;
      for(let p=0;p<size;p+=step){
        if(++u===period*(size/step))u=0;
        const b=lattice(u,v)*(1-fy)+lattice(u,v+1)*fy;
        for(let i=0;i<step;i++)row[p+i]+=amp*(a+(b-a)*i/step);
        a=b;
      }
    }
    for(let j=0;j<size;j++){
      row.fill(0);
      noise(j,32,8);noise(j,8,6);
      for(let i=0;i<size;i++){
        const index=j*size+i,p=index*4;
        // A single translucent texel keeps the underlying terrain visible
        // in this whole cell. Collect the 32-byte mask during the tint pass.
        if(cutouts&&pixels[p+3]<128)cutouts[(j*16/size)|0]|=1<<((i*16/size)|0);
        // A 32x32 bitset tells the mesh pass where any texel may
        // admit an unsurveyed tree (coverage <= .10 in the shader).
        if(wild&&pixels[p+3]<=26)wild[j*32/size|0]|=1<<(i*32/size|0);
        if(!pixels[p+3])continue;
        const rgb=(pixels[p]<<16)|(pixels[p+1]<<8)|pixels[p+2];
        const density=rgb===0x426647?255:rgb===0x819864?106:rgb===0x98a96d?23:
          rgb===0x74855b?79:rgb===0x919763?34:0;
        if(density){mask[index]=density;cover+=density}
        const natural=density||rgb===0xa19965||rgb===0xd5c59d;
        const tint=(natural?row[i]:row[i]*.32)+(rand()-.5)*(natural?17:8);
        pixels[p]+=tint;pixels[p+1]+=tint;pixels[p+2]+=tint*.9;
      }
    }
    if(!cover)return measured||new Float32Array();
    // Reserve measured trunks before planting parks, including neighbours
    // at sub-pixel distances on the coarsest district paint.
    if(measured){
      const pad=Math.ceil(3*size/span);
      for(let k=0;k<measured.length;k+=4){
        const u=measured[k]*size|0,v=measured[k+1]*size|0;
        for(let r=Math.max(0,v-pad);r<=Math.min(size-1,v+pad);r++)
          mask.fill(0,r*size+Math.max(0,u-pad),r*size+Math.min(size,u+pad+1));
      }
    }
    // A jittered grid avoids dense clumps. Reservoir sampling preserves
    // coverage across the *whole* tile if a forest reaches the GPU budget.
    const first=measured?measured.length/4:0,budget=18000-first,buffer=new Float32Array(18000*4);
    if(first)buffer.set(measured);
    const cells=Math.min(Math.ceil(span/7.6),256);
    let count=0;
    for(let j=0;j<cells;j++)for(let i=0;i<cells;i++){
      // Planting decisions must not consume the paint RNG or depend on
      // whether an earlier cell was rejected by a different raster size.
      seed=tile^Math.imul(i,374761393)^Math.imul(j,668265263);
      const u=(i+.1+rand()*.8)/cells,v=(j+.1+rand()*.8)/cells;
      const col=Math.floor(u*size),r=Math.floor(v*size),p=r*size+col;
      const d=mask[p];
      if(!d||rand()*255>=d)continue;
      if((col&&!mask[p-1])||(col+1<size&&!mask[p+1])||(r&&!mask[p-size])||(r+1<size&&!mask[p+size]))continue;
      const sample=rand(),idx=count<budget?count:Math.floor(sample*(count+1));
      count++;
      if(idx>=budget)continue;
      const h=d===255?10+rand()*13:d===106?6+rand()*10:4+rand()*7;
      const k=(first+idx)*4;
      buffer[k]=u;buffer[k+1]=v;buffer[k+2]=h;buffer[k+3]=rand();
    }
    return count<budget?buffer.slice(0,(first+count)*4):buffer;
  }

  // Stamp only the retained roots (including surveyed trees). The R8
  // canopy shares the foundation grid's endpoints, never its height data.
  function crownMask(trees,span,size){
    if(!trees.length)return;
    const side=size>>1,last=side-1,scale=last/span,mask=new Uint8Array(side*side);
    for(let i=0;i<trees.length;i+=4){
      const x=trees[i]*last,y=trees[i+1]*last,seed=trees[i+3];
      // Match the species and width in forest.js. Pine tapers faster
      // from its centre than the broad, rounded maple canopy.
      const maple=seed<.72,width=.87+.26*(Math.fround(seed*Math.fround(17.3))%1);
      const radius=Math.min(20,trees[i+2]*scale*width*(maple?.31:.21));
      // Widen subpixel crowns without increasing integrated coverage.
      const area=1.5*radius*radius,extent2=area+1.5,extent=Math.sqrt(extent2);
      const peak=255*area/extent2;
      const left=Math.max(0,Math.ceil(x-extent)),right=Math.min(last,Math.floor(x+extent));
      const top=Math.max(0,Math.ceil(y-extent)),bottom=Math.min(last,Math.floor(y+extent));
      for(let v=top;v<=bottom;v++){
        const dy2=(v-y)*(v-y);
        for(let u=left,k=v*side+left;u<=right;u++,k++){
          const t=1-((u-x)*(u-x)+dy2)/extent2;
          if(t>0)mask[k]=Math.min(255,mask[k]+Math.round(peak*(maple?t:t*t)));
        }
      }
    }
    return mask;
  }

  function names(data,focus){
    const dx=focus?.x??.5,dy=focus?.y??.5;
    const dist=t=>(t.x-dx)**2+(t.y-dy)**2;
    const rank=t=>t.layer==='place'?0:t.layer==='housenumber'?3:t.layer==='poi'||t.layer==='building'?2:1;
    const labels=data.labels.sort((a,b)=>rank(a)-rank(b)||dist(a)-dist(b)).slice(0,200);
    const best=new Map();
    for(const s of data.streets){
      if(s.x<0||s.x>=1||s.y<0||s.y>=1)continue;
      const old=best.get(s.name);
      // Separate segments of the same road often have different sets
      // of translations. Keep the nearest anchor and fill missing names.
      if(!old)best.set(s.name,s);
      else if(dist(old)>dist(s))best.set(s.name,{...old,...s});
      else best.set(s.name,{...s,...old});
    }
    // Street geometry is sent once as a transferred Float32Array below.
    const streets=[...best.values()].sort((a,b)=>major.has(b.kind)-major.has(a.kind)||dist(a)-dist(b))
      .slice(0,400).map(({path,...label})=>label);
    return {streets,labels};
  }

  function streetProps(data,pixels,span,size,x,y,lamps=[],census){
    // Leave room inside the tile for a whole car, even at a pack boundary.
    // Candidate centres live in metre cells. Sweep intersecting roads and
    // building envelopes over them before committing a single instance.
    const roads=data.roads;
    if((!roads.length&&!census)||!(span>32&&span<=4096))return new Float32Array();
    const scale=size/span,step=16,n=Math.ceil(span/step),limit=census?census.byteLength/5:1536;
    const heads=new Int32Array(n*n),next=new Int32Array((census?limit:limit*2)+1);
    const owner=new Int32Array(next.length),out=new Float32Array(next.length*4);
    // Bound the multiplicative work on unusually long buffered roads or
    // highly detailed coastlines. Never publish partially checked locations.
    let count=0,available=0,budget=1500000;
    const street=r=>!r.bridge&&
      (r.kind==='minor'||r.kind==='primary'||r.kind==='secondary'||r.kind==='tertiary');
    const eligible=r=>r.width>=5.4&&street(r);
    const owners=new Map();
    for(let i=0;!census&&i<roads.length;i++){
      if(street(roads[i]))owners.set(roads[i],-1-i);
      if(!eligible(roads[i]))continue;
      const path=roads[i].path;
      for(let j=1;j<path.length;j++){
        const a=path[j-1],b=path[j],dx=b[0]-a[0],dy=b[1]-a[1];
        available+=Math.max(0,span*Math.sqrt(dx*dx+dy*dy)-16);
      }
    }
    if(!available&&!lamps.length&&!census)return new Float32Array();
    // Reserve room for lamps and screened spaces near intersections.
    // A dense district previously lost most of its cars before screening.
    const density=Math.min(1,22000/available);
    const salt=Math.imul(x&16383,73856093)^Math.imul(y,19349663);
    let state;
    function rand(){
      state=(Math.imul(1664525,state)+1013904223)|0;
      return (state>>>0)/4294967296;
    }
    function clear(u,v){
      const p=4*((u*scale|0)+size*(v*scale|0));
      const field=landAlpha(pixels[p],pixels[p+1],pixels[p+2],255)<255;
      return (pixels[p+3]>=110||field)&&pixels[p+2]-pixels[p]<20&&
        !(pixels[p]===166&&pixels[p+1]===155&&pixels[p+2]===144);
    }
    function place(u,v,ux,uy,id,seed){
      if(count>=next.length-1||u<3||v<3||u>=span-3||v>=span-3||!clear(u,v))return;
      if(id>0&&(!clear(u-2.2*ux,v-2.2*uy)||!clear(u+2.2*ux,v+2.2*uy)))return;
      const cell=(u/step|0)+(v/step|0)*n;
      count++;
      next[count]=heads[cell];heads[cell]=count;owner[count]=id;
      const at=count*4;
      out[at]=u;out[at+1]=v;out[at+2]=Math.atan2(uy,ux);out[at+3]=seed;
    }
    // Keep poles on the bright side of the very same baked light samples.
    // Negative owners identify full paths, positive owners individual segments.
    state=salt;
    if(census){
      // NYC Parks records trunk diameter in inches, not tree height.
      // Check the trunk, not the crown. Real street trees grow right next
      // to the kerb and cast shade over traffic and the pavement.
      const points=new DataView(census);
      for(let i=0;i<census.byteLength;i+=5){
        const u=points.getUint16(i,true)*span/65536,v=points.getUint16(i+2,true)*span/65536;
        const cell=(u/step|0)+(v/step|0)*n;
        // A trunk has no owning road. Reserve an ID outside all path IDs.
        count++;next[count]=heads[cell];heads[cell]=count;owner[count]=-2147483648;
        const p=count*4;
        out[p]=u;out[p+1]=v;out[p+2]=Math.min(18,2+2.25*Math.sqrt(points.getUint8(i+4)));
        out[p+3]=rand();
      }
    }
    for(let i=0;i<lamps.length;i++){
      const lamp=lamps[i],id=owners.get(lamp.road);
      if(!id)continue;
      const offset=lamp.road.width*.5+.5;
      place(lamp.x-lamp.uy*offset,lamp.y+lamp.ux*offset,lamp.ux,lamp.uy,id,2+rand());
    }
    let segment=0;
    for(let i=0;!census&&i<roads.length;i++){
      const road=roads[i],path=road.path;
      if(!eligible(road)){segment+=path.length-1;continue}
      for(let j=1;j<path.length;j++){
        segment++;
        const a=path[j-1],b=path[j],dx=b[0]-a[0],dy=b[1]-a[1];
        const d=Math.sqrt(dx*dx+dy*dy),length=span*d;
        if(length<22)continue;
        const ux=dx/d,uy=dy/d;
        // A supplemental road inserted before this segment must not
        // reshuffle the vehicle colours and kerb assignments on it.
        state=salt^Math.imul(Math.round(a[0]*65536),374761393)^
          Math.imul(Math.round(a[1]*65536),668265263)^Math.imul(Math.round(b[1]*65536),15485863);
        const ticks=Math.max(1,Math.floor((length-12)/7.6));
        if((budget-=ticks)<0)return new Float32Array();
        const first=(length-(ticks-1)*7.6)*.5;
        let side=rand()<.5?-1:1;
        for(let k=0;k<ticks;k++){
          const chance=rand(),flip=rand(),shift=rand(),paint=rand();
          if(flip<.26)side=-side;
          if(chance>=density*.39)continue;
          const offset=(road.width*.5-1.16)*side;
          const along=first+k*7.6+(shift-.5)*.8;
          const u=a[0]*span+along*ux-uy*offset,v=a[1]*span+along*uy+ux*offset;
          place(u,v,ux*side,uy*side,segment,paint);
        }
      }
    }
    // Clear junctions and driveways, including crossings without an MVT
    // vertex. Do not rely on asphalt colours to detect another road.
    segment=0;
    const rivers=data.rivers||[];
    for(let i=0;i<roads.length+rivers.length;i++){
      const road=i<roads.length?roads[i]:rivers[i-roads.length],path=road.path;
      if(!census&&(road.kind==='path'||road.kind==='track'||road.bridge)){segment+=path.length-1;continue}
      for(let j=1;j<path.length;j++){
        segment++;
        const a=path[j-1],b=path[j],ax=a[0]*span,ay=a[1]*span,bx=b[0]*span,by=b[1]*span;
        const dx=bx-ax,dy=by-ay,inv=1/Math.max(1e-8,dx*dx+dy*dy);
        const guard=road.width*.5+(census ? .26 : 4.15);
        const x0=Math.max(0,(Math.min(ax,bx)-guard)/step|0),x1=Math.min(n-1,(Math.max(ax,bx)+guard)/step|0);
        const y0=Math.max(0,(Math.min(ay,by)-guard)/step|0),y1=Math.min(n-1,(Math.max(ay,by)+guard)/step|0);
        if(x1<x0||y1<y0)continue;
        if((budget-=(x1-x0+1)*(y1-y0+1))<0)return new Float32Array();
        for(let t=y0;t<=y1;t++)for(let s=x0;s<=x1;s++){
          for(let k=heads[s+t*n];k;k=next[k]){
            if(--budget<0)return new Float32Array();
            if(!owner[k]||owner[k]===segment||owner[k]===-i-1)continue;
            const u=out[k*4]-ax,v=out[k*4+1]-ay;
            const f=Math.min(1,Math.max(0,(u*dx+v*dy)*inv));
            const rx=u-f*dx,ry=v-f*dy;
            if(rx*rx+ry*ry<guard*guard)owner[k]=0;
          }
        }
      }
    }
    // At a diagonal street, the building box may stretch across both
    // lanes. Use the actual walls, including the car's corner clearance.
    function touches(rings,x,y,radius){
      let hit=false;
      for(const ring of rings){
        if((budget-=ring.length)<0)return true;
        let a=ring[ring.length-1];
        for(let j=0;j<ring.length;j++){
          const b=ring[j],dx=b[0]-a[0],dy=b[1]-a[1],u=x-a[0],v=y-a[1];
          if((a[1]>y)!==(b[1]>y)&&u<dx*v/dy)hit=!hit;
          const t=Math.max(0,Math.min(1,(dx*u+dy*v)/Math.max(1e-14,dx*dx+dy*dy)));
          const rx=u-t*dx,ry=v-t*dy;
          if(rx*rx+ry*ry<radius*radius)return true;
          a=b;
        }
      }
      return hit;
    }
    const areas=data.areas||[],buildings=data.buildings||[];
    for(let i=0;i<buildings.length+areas.length;i++){
      const wet=i>=buildings.length;
      const area=wet?areas[i-buildings.length]:buildings[i];
      if(wet&&area.kind!=='water'&&area.kind!=='ocean')continue;
      const ring=area.rings[0];
      let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
      for(let j=0;j<ring.length;j++){
        const u=ring[j][0],v=ring[j][1];
        if(u<l)l=u;if(u>r)r=u;if(v<t)t=v;if(v>b)b=v;
      }
      const margin=census ? .52 : 2.7;
      l=l*span-margin;r=r*span+margin;t=t*span-margin;b=b*span+margin;
      const x0=Math.max(0,l/step|0),x1=Math.min(n-1,r/step|0);
      const y0=Math.max(0,t/step|0),y1=Math.min(n-1,b/step|0);
      if(x1<x0||y1<y0)continue;
      if((budget-=(x1-x0+1)*(y1-y0+1))<0)return new Float32Array();
      for(let v=y0;v<=y1;v++)for(let u=x0;u<=x1;u++){
        for(let k=heads[u+v*n];k;k=next[k]){
          if(--budget<0)return new Float32Array();
          if(!owner[k])continue;
          const x=out[k*4],y=out[k*4+1];
          const radius=census ? margin : owner[k]<0 ? .66 : 2.7;
          if(x>=l&&x<=r&&y>=t&&y<=b&&touches(area.rings,x/span,y/span,radius/span))owner[k]=0;
          if(budget<0)return new Float32Array();
        }
      }
    }
    // Lamps win over parking spaces. Also remove duplicate lamps at the
    // joins of separately encoded pieces of one uninterrupted street.
    for(let k=1;k<=count;k++)if(owner[k]<0){
      const u=out[k*4],v=out[k*4+1],a=u/step|0,b=v/step|0;
      for(let j=Math.max(0,b-1);j<=Math.min(n-1,b+1);j++)
        for(let i=Math.max(0,a-1);i<=Math.min(n-1,a+1);i++)
          for(let t=heads[j*n+i];t>k;t=next[t]){
            const dx=out[t*4]-u,dy=out[t*4+1]-v;
            if(dx*dx+dy*dy<(census?4:owner[t]<0?100:10.24))owner[t]=0;
          }
    }
    // Spread a saturated budget over the whole pack instead of dropping
    // the last blocks in source order. Census input already fits.
    let remaining=0;
    for(let k=1;k<=count;k++)if(owner[k])remaining++;
    let at=0,credit=0;
    for(let k=1;k<=count;k++)if(owner[k]){
      if(remaining>limit){
        credit+=limit;
        if(credit<remaining)continue;
        credit-=remaining;
      }
      out[at++]=out[k*4]/span;out[at++]=out[k*4+1]/span;
      out[at++]=out[k*4+2];out[at++]=out[k*4+3];
    }
    return out.slice(0,at);
  }

  // Merge providers by layer, never concatenate two copies of a road
  // network. The secondary tile is only fetched for incomplete coverage.
  // The regional atlas and the close-up fallback share the same surveyed
  // channels. Keep only the last z9 parent per worker. Padded bounds cover
  // the neighbouring parcels that can extend into the current z14 tile.
  let inlandParent;
  function regionalWater(inland,x,y){
    if(!inland)return [];
    if(inlandParent?.key!==inland.key){
      try{inlandParent={key:inland.key,polygons:inlandContours(inland.encoded)}}
      catch{return []}
    }
    const ox=(x&31)*128,oy=(y&31)*128,areas=[];
    for(const p of inlandParent.polygons){
      if(p.right<ox-24||p.bottom<oy-24||p.left>ox+152||p.top>oy+152)continue;
      const rings=p.rings.map(ring=>ring.map(([u,v])=>[(u-ox)/128,(v-oy)/128]));
      areas.push({kind:'water',rings});
    }
    return areas;
  }
  async function compose({z,x,y,bytes,span,districts,infill,dry,layers,canFill,inland}){
    const local=districts?null:decodeCity(await unpack(bytes),z,x,y);
    let remote;
    for(const layer of layers||[]){
      let tile;
      try{tile=decodeCity(await unpack(layer),z,x,y)}
      catch{continue}
      if(tile.survey)continue; // Private pack metadata is local only.
      if(!remote){remote=tile;continue}
      for(const key of ['buildings','roads','streets','rivers','labels']){
        if(!remote[key].length)remote[key]=tile[key];
      }
      // Land use can be present without hydrography, or vice versa.
      // Keep every polygon in a missing class, never duplicate a class.
      const covered=new Set(remote.areas.map(a=>a.kind));
      for(const area of tile.areas)if(!covered.has(area.kind))remote.areas.push(area);
    }
    const regions=infill||districts||[];
    const roads=local?.roads.length||remote?.roads.length;
    const buildings=local?.buildings.length||remote?.buildings.length;
    if(canFill&&(!remote||(!roads||!buildings)&&
      (regions.length||roads||buildings||!remote.areas.length)))return;
    let data=local||remote,extra;
    if(!data){
      const plan=cityPlan(x,y,regions,dry);
      const areas=regionalWater(inland,x,y);
      if(!areas.length)return plan;
      // Reserve banks before accepting streets, entire buildings and walks.
      // Explicit bridges and shorelines from finer surveys stay untouched.
      markStillWater(areas,span);
      return mergeSurvey({...plan,areas,roads:[],buildings:[]},plan,span);
    }
    if(local&&remote){
      for(const key of ['roads','streets','rivers','labels'])if(!local[key].length)local[key]=remote[key];
      const ocean=local.areas.some(a=>a.kind==='ocean');
      for(const area of remote.areas)if(!ocean||area.kind!=='ocean')local.areas.push(area);
      extra=remote.buildings;
    }
    if(inland&&!local&&!data.rivers.length&&!data.areas.some(a=>a.kind==='water'||a.kind==='ocean')){
      data.areas.push(...regionalWater(inland,x,y));
    }
    if(data.survey||remote&&regions.length&&(!roads||!buildings)){
      const coast=surveyCoast(data.areas);
      data.surveyGround=!!coast;
      const plan=cityPlan(x,y,remote&&buildings&&roads?[]:regions,coast||dry);
      if(remote&&roads)plan.roads=[];
      if(remote&&buildings){
        // Avoid invented footprints in measured parks, squares and ports.
        plan.buildings=[];plan.areas=[];
      }
      mergeSurvey(data,plan,span,extra);
    }else if(!buildings&&!roads&&!data.rivers.length){
      // Empty and label-only responses need the same ground mask as
      // a missing tile, both in flight and in the street inset.
      if(!data.areas.length)data.dry=dry;
      else if(data.areas.every(a=>a.kind==='ocean')){
        // Cut the mapped sea out of land so islands and banks survive
        // even in the absence of other land-use polygons.
        data.land=true;
        data.surveyGround=true;
      }
    }
    markStillWater(data.areas,span);
    return data;
  }
  // Keep only the last street source in this worker, never the rendered
  // pixels, paths or mesh. Limit decoded geometry independently of gzip
  // size. A new tile discards it before decoding its own input.
  let street;
  function fitsStreet({roads,rivers,buildings,areas}){
    if(roads.length+rivers.length+buildings.length+areas.length>8192)return false;
    let points=0;
    for(const lines of [roads,rivers])for(const line of lines)
      if((points+=line.path.length)>65536)return false;
    for(const polygons of [buildings,areas])for(const polygon of polygons)
      for(const ring of polygon.rings)if((points+=ring.length)>65536)return false;
    return true;
  }
  async function prepareTile(job){
    const {z,x,y,span,source}=job;
    const cacheable=job.patch&&source&&!job.canFill;
    if(cacheable&&street?.source===source)return street;
    street=null;
    const data=await compose(job);
    if(!data)return;
    if(z===14&&x===8848&&y===5550){
      // Keep the square footprint and its shadow as an inner core.
      // The landmark supplies the projecting bay, roof and pinnacles.
      const parts=new Set([4819865682,4822354382,4819865742,4819865700,4819865692]);
      data.buildings=data.buildings.filter(b=>!parts.has(b.id));
      const core=data.buildings.find(b=>b.id===3913549252);
      if(core){
        core.height=40;core.roofHeight=0;
        core.rings=core.rings.map(r=>r.map(([a,b])=>[.30064+(a-.30064)*.89,.37935+(b-.37935)*.89]));
      }
    }
    const bridges=bridgeDecks(data,span);
    const surface=bridges?{...data,roads:bridges.roads}:data;
    if(cacheable&&fitsStreet(surface)){
      const {roads,rivers,areas,buildings,dry,surveyGround,land}=surface;
      street={source,surface:{roads,rivers,areas,buildings,dry,surveyGround,land}};
    }
    return {data,bridges,surface};
  }
  self.onmessage=async({data:job})=>{
    const {id,z,x,y,span,southSpan,size,focus,patch,width,refine}=job;
    try{
      if(!(span>0&&Number.isFinite(span))||!(size===512||size===640||size===768||size===1024))throw Error('Invalid city tile dimensions');
      const prepared=await prepareTile(job);
      if(!prepared)return self.postMessage({id,more:true});
      const {data,bridges,surface}=prepared;
      if(job.bands){
        const bands=job.bands.map(b=>streetPatch(surface,span,b.size,b,b.width));
        self.postMessage({id,bands},bands.map(b=>b.pixels.buffer));
        return;
      }
      if(patch){
        const {pixels,opaque}=streetPatch(surface,span,1024,focus,width);
        const {mesh,contact,groups}=refine?structures(surface,span,focus,southSpan,size):{};
        self.postMessage({id,patch:true,pixels,opaque,mesh,contact,groups},mesh?[pixels.buffer,mesh.buffer,contact.buffer,groups.bounds.buffer]:[pixels.buffer]);
        return;
      }
      const counts={buildings:data.buildings.length,roads:data.roads.length,areas:data.areas.length,
        survey:data.survey,
        coast:data.areas.some(a=>a.kind==='ocean')&&data.areas.some(a=>a.kind!=='ocean'),
        water:!!data.rivers.length||data.areas.some(a=>a.kind==='water'||a.kind==='ocean'),
        tallest:data.buildings.reduce((h,b)=>Math.max(h,b.height),z===14&&x===8848&&y===5550?69.5:0)};
      const lamps=[],{pixels}=raster(surface,span,size,lamps);
      const props=streetProps(data,pixels,span,size,x,y,lamps);
      if(counts.water)counts.riverEdges=riverEdges(pixels,size);
      const route=data.areas.some(a=>a.kind==='water')?waterRoute(pixels,span,size,data.buildings,bridges?.decks):undefined;
      counts.cutouts=new Uint16Array(16);
      const census=job.census;
      const measured=census?.byteLength&&census.byteLength<=30000&&census.byteLength%5===0
        ?streetProps(data,pixels,span,size,x,y,[],census):undefined;
      counts.wild=new Uint32Array(32);
      const trees=finish(pixels,span,size,z,x,y,counts.cutouts,measured,counts.wild);
      const crowns=crownMask(trees,span,size);
      const {mesh,contact,groups}=structures(data,span,focus,southSpan,size);
      const {streets,labels}=names(data,focus);
      // Label paths can be simplified or come from a different provider.
      // Snap the camera to the same centre lines painted on the ground.
      const paths=data.roads;
      let coordinates=0;
      for(const s of paths)if(s.kind!=='rail'&&s.kind!=='transit')
        coordinates+=Math.max(0,s.path.length-1)*4;
      const lines=new Float32Array(Math.min(80000,coordinates));
      let k=0,roadBudget=262144;
      for(const s of paths){
        if(s.kind==='rail'||s.kind==='transit')continue;
        // Paths for camera snapping have a separate length limit. Do not
        // truncate a bridge mask just because that buffer is full.
        const street=roadBudget>0&&(s.kind==='minor'||major.has(s.kind));
        const key=s.bridge?'bridgeCells':'roadCells';
        const cells=street?(counts[key]??=new Uint32Array(128)):null;
        for(let i=1;i<s.path.length&&(k<lines.length||cells&&roadBudget>0);i++){
          const a=s.path[i-1],b=s.path[i];
          if(cells&&roadBudget>0)roadBudget-=markRoad(cells,a,b);
          if(k===lines.length)continue;
          lines[k++]=a[0];lines[k++]=a[1];lines[k++]=b[0];lines[k++]=b[1];
        }
      }
      if(roadBudget<=0){
        // Discard incomplete coverage on pathologically dense input.
        delete counts.roadCells;delete counts.bridgeCells;
      }
      const transfer=[mesh.buffer,trees.buffer,pixels.buffer,lines.buffer,props.buffer,contact.buffer,groups.bounds.buffer];
      if(crowns)transfer.push(crowns.buffer);
      self.postMessage({id,mesh,trees,crowns,pixels,contact,groups,streets,labels,counts,route,decks:bridges?.decks,paths:lines,props},transfer);
    }catch(error){street=null;self.postMessage({id,error:String(error.message||error)})}
  };
}
