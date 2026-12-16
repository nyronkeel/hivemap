'use strict';
// Serialized with decodeCity and cityMesh into the same local Blob. The
// canvas stays in the worker. Only the detached pixel and vertex buffers
// and a bounded set of names travel back to the renderer.
function cityWorker(){
  let ctx;
  const palette={
    residential:'#bcb9a8',industrial:'#aaa9a1',commercial:'#c5bbac',farm:'#a19965',
    park:'#819864',grass:'#98a96d',forest:'#426647',sand:'#d5c59d',sports:'#73957a',
    parking:'#9f9e96',paved:'#b7b3a9',ocean:null,water:'#396779'
  };
  const major=new Set(['motorway','trunk','primary','secondary','tertiary']);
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

  function raster(data,span,size){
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
      ctx.fillStyle='#78836078';
      ctx.fillRect(0,0,size,size);
    }
    const patches=Object.create(null);
    for(const {rings,kind} of areas){
      const path=patches[kind]??=new Path2D();
      for(const ring of rings)trace(path,ring,true);
    }
    for(const kind in palette){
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
      if(kind==='water')stroke(path,'#64796c',Math.max(1.3,scale*4));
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
    for(const {kind,width,bridge,path} of roads){
      const key=kind+'_'+width+'_'+bridge;
      if(!batches.has(key))batches.set(key,{kind,width,bridge,path:new Path2D()});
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
        normal.push({path:b.path,w,artery,walk});
      }
      for(const {path,w,artery,walk} of normal){
        stroke(path,walk?'#c9bfa9':artery?'#646669':'#777977',w);
      }
      if(data.markings)data.markings(elevated,stroke);
      else if(scale>.17){
        ctx.lineCap='butt';
        ctx.setLineDash([3.8*scale,5.2*scale]);
        for(const {path,w,artery} of normal){
          if(artery&&w>1.8)stroke(path,'#e7e4caa8',Math.max(.43,.32*scale));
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
    roadLights(pixels,roads,span,size);
    return pixels;
  }

  // The lower half of alpha stores ground coverage, the upper half
  // lamp intensity on opaque pavement. No second colour map or draw
  // call is needed, and the same mask works when UTC changes at runtime.
  function roadLights(pixels,roads,span,size){
    for(let i=3;i<pixels.length;i+=4)pixels[i]=(pixels[i]+1)>>1;
    const scale=size/span,radius=Math.max(2,14*scale);
    let remaining=5000,samples=20000;
    for(const {path,kind,width} of roads){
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
          if(--samples<0)return;
          const cx=(x+(dx*next-dy*width*.46)/length)*size;
          const cy=(y+(dy*next+dx*width*.46)/length)*size;
          if(cx< -radius||cx>size+radius||cy< -radius||cy>size+radius)continue;
          if(--remaining<0)return;
          const x0=Math.max(0,Math.floor(cx-radius)),x1=Math.min(size,cx+radius);
          const y0=Math.max(0,Math.floor(cy-radius)),y1=Math.min(size,cy+radius);
          const gain=artery?127:91;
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
  }

  function streetPatch(data,span,size,focus,width){
    if(!Number.isFinite(focus?.x)||!Number.isFinite(focus?.y)||!(width>=50&&width<=500))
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
      areas:polygons(data.areas),buildings:polygons(data.buildings),roads,rivers:lines(data.rivers),
      land:!!(data.buildings.length||data.roads.length||data.rivers.length||data.areas.some(a=>a.kind!=='ocean')),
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
        // Break edge paint there. The tile does not specify crosswalks,
        // turn arrows or lane counts, so lane widths are estimates only.
        const nodes=new Map();
        for(const {path,width} of network){
          for(let i=0;i<path.length;i++){
            const key=path[i].join(','),node=nodes.get(key)??{degree:0,radius:0};
            node.degree+=(i===0||i===path.length-1)?1:2;
            node.radius=Math.max(node.radius,width*.5+.5);
            nodes.set(key,node);
          }
        }
        const edge=new Path2D(),lane=new Path2D(),centre=new Path2D(),divider=new Path2D();
        for(const {path,kind,width:w} of network){
          if(!major.has(kind)||w<4.8)continue;
          const points=path.map(([x,y],i)=>{
            const node=nodes.get(path[i].join(','));
            return {x:x*width,y:y*width,gap:node.degree>2?node.radius:0};
          });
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
        stroke(edge,'#e1decbba',.14*scale);
        stroke(divider,'#dedbca',.21*scale);
        ctx.setLineDash([3.8*scale,5.2*scale]);
        stroke(centre,'#ece8d6d5',.17*scale);
        stroke(lane,'#ece8d6c6',.14*scale);
        ctx.setLineDash([]);
        ctx.lineCap='round';
      }
    };
    return raster(patch,width,size);
  }

  function finish(pixels,span,size,z,x,y){
    // Use the *visible* opaque vegetation colours as the planting mask
    // before tinting the ground. Roads, sports fields, courtyards, roofs,
    // water and even the antialiased edges of those features stay clear.
    const mask=new Uint8Array(size*size);
    let cover=0;
    let seed=Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791);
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
        u++;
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
        if(!pixels[p+3])continue;
        const rgb=(pixels[p]<<16)|(pixels[p+1]<<8)|pixels[p+2];
        const density=rgb===0x426647?255:rgb===0x819864?106:rgb===0x98a96d?23:0;
        if(density){mask[index]=density;cover+=density}
        const natural=density||rgb===0xa19965||rgb===0xd5c59d;
        const tint=(natural?row[i]:row[i]*.32)+(rand()-.5)*(natural?17:8);
        pixels[p]+=tint;pixels[p+1]+=tint;pixels[p+2]+=tint*.9;
      }
    }
    if(!cover)return new Float32Array();
    // A jittered grid avoids dense clumps. Reservoir sampling preserves
    // coverage across the *whole* tile if a forest reaches the GPU budget.
    const budget=18000,buffer=new Float32Array(budget*4);
    const cells=Math.min(Math.ceil(span/7.6),Math.ceil(Math.sqrt(budget*255*size*size/cover)),size>>1);
    let count=0;
    for(let j=0;j<cells;j++)for(let i=0;i<cells;i++){
      const u=(i+.1+rand()*.8)/cells,v=(j+.1+rand()*.8)/cells;
      const col=Math.floor(u*size),r=Math.floor(v*size),p=r*size+col;
      const d=mask[p];
      if(!d||rand()*255>=d)continue;
      if((col&&!mask[p-1])||(col+1<size&&!mask[p+1])||(r&&!mask[p-size])||(r+1<size&&!mask[p+size]))continue;
      const idx=count<budget?count:Math.floor(rand()*(count+1));
      count++;
      if(idx>=budget)continue;
      const h=d===255?10+rand()*13:d===106?6+rand()*10:4+rand()*7;
      const k=idx*4;
      buffer[k]=u;buffer[k+1]=v;buffer[k+2]=h;buffer[k+3]=rand();
    }
    return count<budget?buffer.slice(0,count*4):buffer;
  }

  function names(data,focus){
    const dx=focus?.x??.5,dy=focus?.y??.5;
    const dist=t=>(t.x-dx)**2+(t.y-dy)**2;
    const rank=t=>t.layer==='place'?0:t.layer==='housenumber'?3:t.layer==='poi'?2:1;
    const labels=data.labels.sort((a,b)=>rank(a)-rank(b)||dist(a)-dist(b)).slice(0,200);
    const best=new Map();
    for(const s of data.streets){
      if(s.x<0||s.x>=1||s.y<0||s.y>=1)continue;
      const old=best.get(s.name);
      if(!old||dist(old)>dist(s))best.set(s.name,s);
    }
    // Street geometry is sent once as a transferred Float32Array below.
    const streets=[...best.values()].sort((a,b)=>major.has(b.kind)-major.has(a.kind)||dist(a)-dist(b))
      .slice(0,400).map(({name,ru,en,x,y,kind})=>({name,ru,en,x,y,kind}));
    return {streets,labels};
  }

  self.onmessage=async({data:{id,z,x,y,bytes,span,size,focus,patch,width,refine}})=>{
    try{
      if(!(span>0&&Number.isFinite(span))||!(size===512||size===640||size===768||size===1024))throw Error('Invalid city tile dimensions');
      const data=decodeCity(await unpack(bytes),z,x,y);
      if(patch){
        const pixels=streetPatch(data,span,size,focus,width);
        const mesh=refine?cityMesh(data.buildings,span,focus):null;
        self.postMessage({id,patch:true,pixels,mesh},mesh?[pixels.buffer,mesh.buffer]:[pixels.buffer]);
        return;
      }
      const counts={buildings:data.buildings.length,roads:data.roads.length,areas:data.areas.length,
        tallest:data.buildings.reduce((h,b)=>Math.max(h,b.height),0)};
      const pixels=raster(data,span,size);
      const trees=finish(pixels,span,size,z,x,y);
      const mesh=cityMesh(data.buildings,span,focus);
      const {streets,labels}=names(data,focus);
      // Visible labels are thinned. Snapping needs all named street segments.
      let coordinates=0;
      for(const s of data.streets)if(s.kind!=='rail'&&s.kind!=='transit')
        coordinates+=Math.max(0,s.path.length-1)*4;
      const lines=new Float32Array(Math.min(80000,coordinates));
      let k=0;
      for(const s of data.streets){
        if(s.kind==='rail'||s.kind==='transit')continue;
        for(let i=1;i<s.path.length&&k<lines.length;i++){
          const a=s.path[i-1],b=s.path[i];
          lines[k++]=a[0];lines[k++]=a[1];lines[k++]=b[0];lines[k++]=b[1];
        }
      }
      self.postMessage({id,mesh,trees,pixels,streets,labels,counts,paths:lines},[mesh.buffer,trees.buffer,pixels.buffer,lines.buffer]);
    }catch(error){self.postMessage({id,error:String(error.message||error)})}
  };
}
