'use strict';
// Tile-local X points east, Y south. Keeping these coordinates separate from
// the projected camera position avoids metre-scale float rounding at street level.
// Self-contained so the exact same function can run in a Blob worker offline.
function cityMesh(buildings,span,focus,southSpan=span,ground){
  if(!(span>0&&Number.isFinite(span))||!Array.isArray(buildings)||!buildings.length)
    return new Float32Array(0);
  const budget=65536, stride=8, steps=6;
  const earcut=triangulator();
  // First reserve only enough storage for this tile. Each segment has two
  // wall triangles. A roof with h holes takes at most n + 2h - 2 triangles.
  let reserved=0;
  const parts=[],round=[],masonry=[],towers=[],roofs=[];
  // Keep the measured roof plane under attached shafts and upper floors.
  const attached=new Array(32*32);
  let wallLimit=0;
  const cell=v=>Math.min(31,Math.max(0,Math.floor(v*32)));
  for(const b of buildings)collect(b);
  function collect(b){
    if(!Array.isArray(b?.rings)||!b.rings.length)return;
    const top=Number(b.height??6),base=Number(b.minHeight??0);
    if(!(base>=0&&top>base&&top<=1500))return;
    let n=0,area=0,winding=0,minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(let j=0;j<b.rings.length;j++){
      const path=b.rings[j];
      if(!Array.isArray(path)||path.length<3||n+path.length>16384){n=0;break}
      let prev=path[path.length-1],sum=0;
      for(const pt of path){
        const x=pt?.[0],y=pt?.[1];
        if(!(Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=4&&Math.abs(y)<=4&&prev)){
          sum=NaN;break;
        }
        if(prev[0]!==x||prev[1]!==y){
          sum+=prev[0]*y-prev[1]*x;n++;
          if(j===0){
            if(x<minX)minX=x;if(x>maxX)maxX=x;
            if(y<minY)minY=y;if(y>maxY)maxY=y;
          }
        }
        prev=pt;
      }
      if(!(Math.abs(sum)>1e-14)){n=0;break}
      if(!j)winding=sum;
      area+=(j?-1:1)*Math.abs(sum);
    }
    // Shared tile buffers keep complete footprints that meet a seam. Skip
    // neighbours lying entirely in the buffer, but never trim a crossing roof.
    if(n<3||!(area>0))return;
    if(maxX<=0||minX>=1||maxY<=0||minY>=1){
      // A wall just across the tile boundary still shelters this side.
      if(base<1&&ground&&Math.max(-maxX,minX-1,-maxY,minY-1)<.011)ground.push(b);
      return;
    }
    const gable=n===4&&b.rings.length===1&&b.gable>0&&top-base>b.gable?b.gable:0;
    const cost=2*n+(n+2*(b.rings.length-1)-2)*(base>0?2:1)+(gable?4:0);
    if(cost>budget)return;
    // Keep street-level geometry close to the camera. Elsewhere preserve
    // footprints with a large visual impact and tall skyline landmarks first.
    const distance=focus?span*Math.hypot(Math.max(minX-focus.x,0,focus.x-maxX),
        Math.max(minY-focus.y,0,focus.y-maxY)):Infinity;
    const priority=distance<220?1e6-distance:area*(12+top);
    // OpenMapTiles may merge hundreds of houses into one feature id.
    // Mix in the footprint position unless a buffer may have clipped it.
    const salt=minX>=0&&minY>=0&&maxX<=1&&maxY<=1?
       (Math.round((minX+maxX)*4096)<<14)^Math.round((minY+maxY)*4096):0;
    // A plinth, a narrow shaft, or a short elevated cap has no room for
    // a floor of windows. Preserve unglazed stone and slate on such parts.
    const metric=maxY>1?southSpan:span;
    const width=Math.max(maxX-minX,maxY-minY)*metric;
    const slate=(b.color==='darkgray'||b.color==='darkgrey')&&base>12;
    const solid=slate||top-base<2.4||width<2.4||width<9&&top>width*6;
    const stone=b.support||top>=30&&(b.color==='#b4a995'||b.color==='sand');
    // Both halves of a buffered roof need the same texture origin, including
    // at the date line. Reserve two bits above the 1500 m height limit.
    const corner=Number(maxX>1)+2*Number(maxY>1);
    const material=b.flatFinish||b.roofMaterial||b['roof:material']||b.roof_material;
    const finish=material==='roof_tiles'||material==='clay_tiles'||material==='concrete_tiles'?'tiles':
      material==='eternit'||material==='asbestos_cement'?'slate':material;
    const shape=b.roofShape||b['roof:shape']||b.roof_shape;
    const part={b,top,base,area,cost,priority,salt,stone,solid,slate,gable,metric,corner,finish,shape,shared:0,
      lot:null,street:0,cap:null,dome:null,spire:null,roof:null,row:false,score:0,
      distantTrim:distance>=220&&width<9&&base>0&&top-base<2.4&&top<27};
    // Keep independently surveyed upper sections on their original
    // supports. Ordinary street façades can share one level roof plane.
    if(!base&&!stone&&!solid&&!gable&&width<=160&&top>=4&&(!b.parcel||top!==9.6))
      part.lot={minX,minY,maxX,maxY};
    if(part.lot&&!b.parcel&&top<27&&n<=48&&minX>0&&minY>0&&maxX<1&&maxY<1&&
       width<=86&&area*span*span>165)part.street=Math.sign(winding);
    parts.push(part);
    if(!b.parcel&&base>0){
      const upper={minX,minY,maxX,maxY,base};
      for(let y=cell(minY);y<=cell(maxY);y++)for(let x=cell(minX);x<=cell(maxX);x++){
        const bucket=attached[32*y+x]??=[];
        if(bucket.length<32)bucket.push(upper);
      }
    }
    if(b.rings.length===1&&b.rings[0].length===n){
      if(!b.parcel&&top>=35&&width<=22&&(n===8||n===4)&&
         Math.min(maxX-minX,maxY-minY)*span>.6*width)
        towers.push({part,width,n,cx:(minX+maxX)*.5,cy:(minY+maxY)*.5});
      // The procedural tower's 9.6 m podium already carries the upper lot.
      if(n>=4&&n<=10&&!solid&&!stone&&!gable&&!b.roof&&
         width>=7&&width<=62&&top>=5&&(n===4||top<27||shape==='pyramidal')&&
         (b.parcel?top!==9.6:!base)&&minX>0&&minY>0&&maxX<1&&maxY<1){
        // A material can suggest a pitch, but never override a known
        // shape. Leave unsupported shapes and explicit flat caps alone.
        const tag=shape==='gable'?'gabled':shape==='hip'?'hipped':shape;
        if(tag?(tag==='gabled'||tag==='hipped'||tag==='pyramidal'):
          finish!=='membrane'&&finish!=='gravel')
          roofs.push({part,minX,minY,maxX,maxY,tag});
      }
    }
    if(solid&&b.color==='#b4a995'&&width<=5&&base<=4&&b.rings.length===1)
      masonry.push({part,width,x:(minX+maxX)*span*.5,y:(minY+maxY)*span*.5});
    reserved+=cost;
    if(!b.parcel)wallLimit+=n;
    // OpenFreeMap carries heights but no roof shape. Look for an unbroken
    // circular or octagonal drum with a much smaller lantern above it.
    // A round office block or tank alone is insufficient evidence.
    if(b.rings.length!==1||top<26||top>180||n<8||n>64)return;
    const w=maxX-minX,h=maxY-minY,r=(w+h)*.25*span;
    if(r<1.6||r>46||Math.min(w,h)<.88*Math.max(w,h))return;
    const cx=(minX+maxX)*.5,cy=(minY+maxY)*.5;
    const ring=b.rings[0];
    let prev=ring[ring.length-1],perimeter=0,sign=0;
    for(const pt of ring){
      const dx=pt[0]-prev[0],dy=pt[1]-prev[1];
      if(dx===0&&dy===0)continue;
      const turn=Math.sign((prev[0]-cx)*dy-(prev[1]-cy)*dx);
      // The centre must lie strictly inside the fan at every edge.
      if(!turn||sign&&sign!==turn){perimeter=Infinity;break}
      sign=turn;perimeter+=Math.hypot(dx,dy);
      prev=pt;
    }
    const threshold=(r<7&&base>0) ? .86 : .92;
    if(2*Math.PI*area>=threshold*perimeter*perimeter)round.push({part,cx,cy,r,n});
  }
  // Rounded MVT heights can leave a one-metre slit below a stone shaft.
  // Extend only the central shaft when a wider collar at that same level
  // and a matching low plinth directly below both identify the support.
  if(masonry.length<=256)for(const {part,width,x,y} of masonry){
    if(!part.base||width>=2.4||part.top-part.base<2.4)continue;
    const aligned=p=>p.width>width*1.4&&Math.hypot(p.x-x,p.y-y)<.5;
    const collar=masonry.find(p=>p.part.base===part.base&&p.part.top-part.base<=1.5&&aligned(p));
    if(!collar)continue;
    const plinth=masonry.find(p=>!p.part.base&&p.part.top<part.base&&part.base-p.part.top<=1&&
      Math.abs(collar.width-p.width)<.6&&aligned(p));
    if(plinth)part.base=plinth.part.top;
  }
  // Only inspect nearby round parts. Limit work on pathological repeated
  // features. Small additions at the apex keep their measured elevations.
  round.sort((a,b)=>a.cx-b.cx);
  for(let i=0;i<round.length;i++){
    const {part,r,n,cx,cy}=round[i];
    if(r<7||part.top-part.base<r||part.top>r*6||(part.shape&&part.shape!=='dome'))continue;
    const tolerance=Math.min(1.8,r*.16)/span;
    const start=Math.max(i-32,0),end=Math.min(i+33,round.length);
    for(let j=start;j<end;j++){
      const other=round[j],lamp=other.part;
      if(other.r<r*.1||other.r>r*.55||lamp.base<=0||lamp.top<=part.top||lamp.base>part.top||
         part.top-lamp.base>r*.35||Math.hypot(cx-other.cx,cy-other.cy)>tolerance)continue;
      part.dome={cx,cy,r,n};
      part.stone=lamp.stone=true;
      // Each segment needs 2 triangles per band, 1 at the apex.
      // The old flat roof already had room for n - 2 triangles.
      const extra=(steps*2-2)*n+2;
      part.cost+=extra;reserved+=extra;
      break;
    }
    // Continue the same material up a multi-part lantern. Its upper
    // sections alone never trigger a dome on a lower building.
    if(part.dome)for(let j=start;j<end;j++){
      const other=round[j],lamp=other.part;
      if(other.r<=r*.55&&lamp.base>=part.top&&lamp.base<part.top+r&&
         Math.hypot(cx-other.cx,cy-other.cy)<=tolerance)lamp.stone=true;
    }
  }
  // An octagonal shaft, a matching square cornice and several corner
  // pinnacles identify a steeple. Preserve the measured apex even when
  // the shaft is encoded from the ground up through the bell chamber.
  if(towers.length<=256)for(const shaft of towers){
    const {part,cx,cy,width,n}=shaft;
    if(n!==8||width<5||part.dome)continue;
    const distance=t=>Math.hypot(t.cx-cx,t.cy-cy)*span;
    const collar=towers.find(t=>t.n===4&&t.part.base>=25&&t.width>=width&&t.width<=width*2.1&&
      t.part.top-t.part.base<=6&&t.part.top<part.top-.6*width&&
      (!part.base||part.base===t.part.top)&&distance(t)<1);
    if(!collar)continue;
    const tips=towers.filter(t=>t.n===4&&t.width<collar.width*.25&&
      t.part.base>=collar.part.base-3&&t.part.top>collar.part.top+1&&t.part.top<=part.top&&
      distance(t)<=collar.width*.74&&distance(t)>=collar.width*.08);
    if(tips.length<3)continue;
    const group=[shaft,...tips];
    if(!group.every(({part,cx,cy,n})=>{
      const ring=part.b.rings[0];
      let direction=0;
      return ring.every(([x,y],i)=>{
        const [u,v]=ring[(i+1)%n],s=Math.sign((x-cx)*(v-cy)-(y-cy)*(u-cx));
        if(!direction)direction=s;
        return s!==0&&s===direction;
      });
    }))continue;
    // Keep the entire landmark together when a dense tile is culled.
    // The tiny upper pinnacles alone would lose to almost any house.
    const support=towers.find(t=>t.n===4&&!t.part.base&&t.part.top===collar.part.base&&distance(t)<1);
    if(support)support.part.priority=1e6;
    collar.part.priority=1e6;
    collar.part.solid=true;
    for(const t of group){
      const p=t.part;
      if(p.spire||(p.shape&&p.shape!=='pyramidal'&&p.shape!=='cone'))continue;
      p.spire={cx:t.cx,cy:t.cy,rise:t===shaft?p.top-collar.part.top-.45:
        Math.min((p.top-p.base)*.72,t.width*3.1)};
      p.solid=p.slate=true;
      p.priority=1e6;
      p.cost+=2;reserved+=2; // n triangular facets replace an n-2 triangle cap
    }
  }
  // Assign roof shapes before sorting by camera proximity. A street
  // refocus must not change a roof that was already visible. Rank by
  // useful roof area per triangle, with a stable mix of building sizes.
  const allocation=Math.min(2304,Math.max(448,budget-reserved));
  let detail=allocation;
  for(const roof of roofs){
    const {part:p}=roof;
    if(p.dome||p.spire||(!p.b.parcel&&hasAttachment(roof)))continue;
    const rank=Math.imul(p.salt^(p.salt>>>16),0x7feb352d)>>>0;
    const shape=roofShape(p,rank/4294967296,roof.tag);
    if(!shape)continue;
    roof.shape=shape;
    // Recorded roofs receive the first share of the same detail budget.
    roof.order=roof.tag?-p.area/shape.cost:shape.cost*(.44+rank/4294967296)/(p.area*(p.top>39?2.8:1));
  }
  roofs.sort((a,b)=>(a.order??Infinity)-(b.order??Infinity));
  for(const {part,order,shape} of roofs){
    if(order===undefined||detail<2)break;
    const {cost}=shape;
    if(cost>detail)continue;
    part.roof=shape;
    part.cost+=cost;reserved+=cost;detail-=cost;
  }
  // Spend only spare triangles, after every ordinary roof has its place.
  // Keep the baked module inside the function transferred to Blob workers.
  const [plantPoints,plantFaces]=cityMesh.penthouse??=/* glTF penthouse */[[[0,0,0],[1000,0,0],[1000,1000,0],[0,1000,0],[0,0,640],[1000,0,640],[1000,1000,640],[0,1000,640],[560,190,640],[902,190,640],[902,810,640],[560,810,640],[560,190,880],[902,190,880],[902,810,880],[560,810,880],[55,85,1000],[445,85,1000],[445,915,1000],[55,915,1000],[55,85,640],[445,85,640],[445,915,640],[55,915,640]],[[3,0,4,-4.5],[3,4,7,-4.5],[0,1,5,-4.5],[0,5,4,-4.5],[1,2,6,-4.5],[1,6,5,-4.5],[2,3,7,-4.5],[2,7,6,-4.5],[11,8,12,-4.5],[11,12,15,-4.5],[8,9,13,-4.5],[8,13,12,-4.5],[9,10,14,-4.5],[9,14,13,-4.5],[10,11,15,-4.5],[10,15,14,-4.5],[4,5,6,-4.25],[4,6,7,-4.25],[16,17,18,-4.25],[16,18,19,-4.25],[12,13,14,-4.25],[12,14,15,-4.25],[23,20,16,-3.25],[23,16,19,-3.25],[20,21,17,-3.25],[20,17,16,-3.25],[21,22,18,-3.25],[21,18,17,-3.25],[22,23,19,-3.25],[22,19,18,-3.25]]]/* end penthouse */;
  const extra=plantFaces.length-10;
  for(const {part} of roofs){
    if(extra>detail||reserved+extra>budget)break;
    if(!part.roof?.tower)continue;
    part.roof.stepped=true;
    part.cost+=extra;reserved+=extra;detail-=extra;
  }
  // Admit whole buildings using exactly the original costs before
  // spending a single triangle on a courtyard. In an overfull tile the
  // same foreground and skyline must survive every change of focus.
  const dense=reserved>budget;
  if(dense)parts.sort((a,b)=>b.priority-a.priority);
  function prepare({b,base,cost,area}){
    const points=[],holes=[],flip=[];
    for(const ring of b.rings){
      const offset=points.length/2;
      if(offset)holes.push(offset);
      let prev=ring[ring.length-1],sum=0;
      for(const pt of ring){
        if(pt[0]!==prev[0]||pt[1]!==prev[1]){
          points.push(pt[0],pt[1]);
          sum+=prev[0]*pt[1]-prev[1]*pt[0];
        }
        prev=pt;
      }
      flip.push((sum<0)!==(offset!==0));
    }
    let indices;
    if(b.parcel)indices=[0,1,2,2,3,0]; // convex lots from the district lattice
    else try{indices=earcut(points,holes)}catch{return}
    const capCount=indices.length/3,edges=points.length/2;
    if(!capCount||capCount*(base>0?2:1)+2*edges>cost)return;
    // Reject malformed roofs instead of filling courtyards or leaving open walls.
    let covered=0;
    for(let i=0;i<indices.length;i+=3){
      const a=indices[i]*2,b=indices[i+1]*2,c=indices[i+2]*2;
      const cross=(points[b]-points[a])*(points[c+1]-points[a+1])-
                  (points[c]-points[a])*(points[b+1]-points[a+1]);
      covered+=Math.abs(cross);
      if(cross<0){indices[i+1]=c/2;indices[i+2]=b/2}
    }
    if(!(Math.abs(covered-area)<area*.001+1e-13))return;
    return {points,indices,holes,flip,edges,keys:null};
  }
  // Two triangles per unique wall before any shared-wall credit.
  // Reserve zero for a missing edge. Keep only the compact indices
  // on the outlines, including duplicate occurrences of the same wall.
  const lots=[],rows=[];
  const size=1+Math.min(wallLimit,budget/2);
  const owners=new Uint32Array(size),offsets=new Uint32Array(size);
  const mate=new Int32Array(size),duplicate=new Uint8Array(size);
  const buckets=new Uint16Array(1<<Math.ceil(Math.log2(size)));
  const from=new Uint32Array(size),to=new Uint32Array(size),link=new Uint16Array(size);
  const exact=new Map();
  let wallCount=0;
  function wall(x,y,u,v,base,create){
    // Each grid endpoint fits in 26 bits. Compare both endpoints in
    // order, even if unrelated walls fall into the same bucket.
    if(!base&&x>=0&&y>=0&&u>=0&&v>=0&&x<1&&y<1&&u<1&&v<1&&
       Number.isInteger(x*8192)&&Number.isInteger(y*8192)&&
       Number.isInteger(u*8192)&&Number.isInteger(v*8192)){
      const a=x*67108864+y*8192,b=u*67108864+v*8192;
      const hash=Math.imul(a,0x9e3779b1)^Math.imul(b,0x85ebca77);
      const slot=(hash^(hash>>>16))&(buckets.length-1);
      for(let i=buckets[slot];i;i=link[i])if(from[i]===a&&to[i]===b)return i;
      if(!create)return 0;
      const id=++wallCount;
      from[id]=a;to[id]=b;link[id]=buckets[slot];buckets[slot]=id;
      return id;
    }
    // Never round finer surveys, buffered cuts or raised storeys.
    const key=[x,y,u,v,base].join(',');
    let id=exact.get(key);
    if(!id&&create){id=++wallCount;exact.set(key,id)}
    return id||0;
  }
  let room=budget,credit=0;
  // A small raised detail beyond the street focus must not flatten a
  // nearby courtyard on refocus. Leave space for its four ridge nodes
  // (two triangles each). Keep ground footprints and the skyline first.
  let trim;
  for(const part of parts){
    if(dense&&part.distantTrim&&part.cost<=room&&room-part.cost<8){
      (trim??=[]).push(part);
    }else admit(part);
  }
  function admit(part){
    if(part.cost>room)return;
    const cap=prepare(part);
    if(!cap)return;
    part.cap=cap;
    lots.push(part);
    const {b,base}=part,{points,holes,flip,edges,indices}=cap;
    room-=part.cost;
    if(!part.dome&&!part.spire&&!part.gable&&(!part.roof||part.roof.plant))
      room+=(edges+2*holes.length-2-indices.length/3)*(base?2:1);
    if(b.parcel)return;
    const keys=cap.keys=[];
    for(let j=0,start=0;j<flip.length;j++){
      const end=holes[j]??edges;
      for(let i=start;i<end;i++){
        const next=i+1===end?start:i+1;
        const a=2*(flip[j]?next:i),c=2*(flip[j]?i:next);
        const x=points[a],y=points[a+1],u=points[c],v=points[c+1];
        if(Math.abs(x-u)+Math.abs(y-v)<1e-10){keys.push(0);continue}
        const before=wallCount,id=wall(x,y,u,v,base,true);
        keys.push(id);
        if(id<=before){
          room+=2;
          duplicate[id]=1;
        }else if(part.street&&!j){
          owners[id]=lots.length;
          const other=wall(u,v,x,y,base,false),owner=owners[other]&&lots[owners[other]-1];
          if(owner&&owner!==part){
            const len=Math.hypot(x-u,y-v)*span;
            if(len>=2){
              part.shared+=len;owner.shared+=len;
              mate[id]=other;mate[other]=-1;
            }
          }
        }
      }
      start=end;
    }
  }
  // A culled neighbour still determines the roof type, but cannot
  // contribute any triangles to the budget. Probe only its outer edges.
  if(dense)for(const part of parts){
    if(part.cap||!part.street)continue;
    const ring=part.b.rings[0];
    let prev=ring[ring.length-1];
    for(const pt of ring){
      const a=part.street>0?pt:prev,b=part.street>0?prev:pt;
      prev=pt;
      const id=wall(a[0],a[1],b[0],b[1],0,false);
      if(!owners[id]||mate[id])continue;
      const len=Math.hypot(a[0]-b[0],a[1]-b[1])*span;
      if(len>=2){lots[owners[id]-1].shared+=len;mate[id]=-1}
    }
  }
  // Opposite ground-floor faces are hidden inside the two solids.
  // Reserve one two-sided fire wall between their exact eaves. If
  // another outline also uses this segment keep normal deduplication.
  if(dense)for(let id=1;id<=wallCount;id++){
    const other=mate[id];
    if(other>0&&!duplicate[other]&&!duplicate[id])credit+=2;
    else mate[id]=0;
  }
  for(const part of lots){
    const {edges,indices,holes}=part.cap;
    const {lot,shape,finish}=part;
    const hip=shape==='hipped'||shape==='hip';
    const court=edges===8&&holes[0]===4&&lot&&lot.minX>0&&lot.minY>0&&lot.maxX<1&&lot.maxY<1&&
      (hip||!shape&&(finish==='tiles'||finish==='slate'));
    if(!court&&(part.shared<5||shape||finish==='membrane'||finish==='gravel'))continue;
    if(part.b.roof||part.dome||part.spire||part.roof?.plant||hasAttachment(lot))continue;
    part.row=true;
    if(part.roof||indices.length/3!==edges+2*holes.length-2)continue;
    part.score=court?10:part.shared/(span*Math.sqrt(.5*part.area))*(part.top>=8?1.3:1)/(1+.02*edges);
    rows.push(part);
  }
  // Rank admitted wings by shared frontage and compactness. Bound
  // the quadratic medial-axis work as well as the final triangle count.
  rows.sort((a,b)=>b.score-a.score||a.salt-b.salt);
  const spare=room;
  room+=credit;
  let halfEdges;
  let work=0,wingsLeft=Math.min(room,2304-allocation+detail);
  // If even a two-point ridge per wing would exceed the budget,
  // require shared frontage comparable to two sides of the footprint.
  // Avoid changing roofs at the last few free triangles as focus moves.
  const crowded=dense&&rows.length*4>wingsLeft;
  for(const part of rows){
    if(crowded&&part.score<1.65)break;
    if(wingsLeft<4||work>=49152)break;
    const {edges,indices,points,holes}=part.cap;
    work+=edges*edges;
    const roof=wings(part,points,indices,holes);
    if(!roof||roof.cost>wingsLeft)continue;
    part.roof=roof;
    wingsLeft-=roof.cost;room-=roof.cost;
  }
  // Raised parts do not share party walls with ground lots. Reuse
  // remaining space without spending the same shared-wall credit twice.
  if(trim){
    const extra=Math.max(0,room-spare);
    room-=extra;
    for(const part of trim)admit(part);
    room+=extra;
  }
  const data=new Float32Array((budget-room)*3*stride);
  let k=0,roofTag=0;
  function vertex(x,y,z,nx,ny,u,seed,height){
    data[k++]=x;data[k++]=y;data[k++]=z;data[k++]=nx;
    data[k++]=ny;data[k++]=u;data[k++]=seed;data[k++]=height<0?height:height+roofTag;
  }
  function mount(model,faces,span,anchor){
    for(const [i,j,l,finish] of faces){
      const p=model[i],q=model[j],r=model[l],h=Math.max(p[2],q[2],r[2]);
      // Recompute normals after scaling. Z is in metres, XY in tile units.
      const x=(q[1]-p[1])*(r[2]-p[2])-(r[1]-p[1])*(q[2]-p[2]);
      const y=(r[0]-p[0])*(q[2]-p[2])-(q[0]-p[0])*(r[2]-p[2]);
      const z=span*((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]));
      const n=Math.hypot(x,y,z);
      for(const t of [p,q,r])
        vertex(t[0],t[1],t[2],x/n,y/n,h,finish,anchor);
    }
  }
  for(const part of lots)emit(part);
  return k===data.length?data:data.slice(0,k);

  function emit(part){
    const {b,top,base,salt,dome,stone,solid,slate,gable,spire,corner,lot,metric:span,finish,roof,row}=part;
    const {points,indices,holes,flip,edges}=part.cap;
    if(base<1)ground?.push(b);
    // Hash the feature id, never the transient decode/arrival order.
    const key=String(b.id||[points[0],points[1],top].join(','));
    let code=2166136261^salt;
    for(let j=0;j<key.length;j++)code=Math.imul(code^key.charCodeAt(j),16777619);
    code=Math.imul(code^(code>>>16),0x7feb352d);
    // Negative material ids keep the original eight-float vertex layout.
    const variation=(code>>>8)/16777216;
    const seed=solid&&!dome?(slate?-4.05:-3.05)-.9*variation:stone?-1.05-.9*variation:variation;
    // Choose a roof independently of its walls, once per footprint.
    // Ordinary pitches stay clear of the dedicated -5.06 steeple tag.
    const covering=b.covering??(Math.imul(code^(code>>>15),0x846ca68b)>>>8)/16777216;
    // Keep weathering inside each shader band, clear of rounding at
    // the thresholds. Tile colour can vary across both clay palettes.
    // Pitched bitumen and aggregate reuse the flat finish bands offset
    // by four, with the negative sign indicating slope coordinates.
    const tile=finish==='membrane'?-6-.99*variation:finish==='gravel'?-7-.99*variation:
      finish==='slate'?-5.11-.20*covering:finish==='metal'?-5.33-.15*covering:
      finish==='tiles'||!finish&&row&&variation<.69?-5.50-.44*covering:-5.10-.85*covering;
    let eaves=top-(roof?.rise||0);
    let quad=roof?.quad,hip=roof?.hip;
    if(gable&&b.parcel&&b.form!=null){
      // Rotate the ridge along elongated lots. On squarer plots either
      // street frontage can carry the gable. A shortened ridge turns the
      // two end triangles into hip faces without adding any geometry.
      const [a,e,c,d]=b.rings[0];
      const width=Math.hypot(e[0]-a[0],e[1]-a[1]);
      const depth=Math.hypot(c[0]-e[0],c[1]-e[1]);
      const turn=depth>1.3*width||depth*1.3>=width&&b.form>.5;
      if(turn)quad=[e,c,d,a];
      const shape=2*b.form%1;
      if(shape<.43)hip=Math.min(.46,(.27+.54*shape)*(turn?width/depth:depth/width));
    }
    const crown=roof?.plant?(top>39?.37+.24*variation:.13+.12*variation):0;
    // Rigid roof assemblies share a single DEM sample. Two 12-bit
    // coordinates fit exactly in the otherwise redundant eave height.
    // The equipment faces carry their own height in the unused bay field.
    let anchor=0;
    if(crown){
      const centre=i=>Math.round(4095*.25*(quad[0][i]+quad[1][i]+quad[2][i]+quad[3][i]));
      anchor=-1-centre(0)-4096*centre(1);
    }else if(lot&&!dome&&!spire&&(!roof||roof.faces)&&(row||!hasAttachment(lot,top+.5))){
      const {minX,minY,maxX,maxY}=lot,ring=b.rings[0];
      anchor=-1-anchorAxis(ring,0,minX,maxX,minY,maxY)-4096*anchorAxis(ring,1,minY,maxY,minX,maxX);
    }
    function pitch(a,b,c,d,material){
      const x=b[0]-a[0],y=b[1]-a[1],length=Math.hypot(x,y);
      const run=Math.abs((c[0]-a[0])*y-(c[1]-a[1])*x)*span/length;
      const fall=Math.hypot(top-eaves,run),slope=(top-eaves)/fall/length;
      for(const p of d?[a,b,c,a,c,d]:[a,b,c]){
        const low=p===a||p===b;
        vertex(p[0],p[1],low?eaves:top,y*slope,-x*slope,low||spire?0:fall,material,top);
      }
    }
    roofTag=corner*2048;
    if(dome){
      const rise=Math.min((top-base)*.55,dome.r*(dome.n===8?1.55:1.13));
      eaves=top-rise;
      const roofSeed=-(dome.n===8&&!b.color&&top>45?2.55:2.05)-.4*variation;
      cap(points,flip[0],dome,eaves,rise,top,roofSeed);
    }else if(spire){
      eaves=top-spire.rise;
      const ring=b.rings[0],peak=[spire.cx,spire.cy];
      for(let j=0;j<ring.length;j++){
        const a=ring[j],d=ring[(j+1)%ring.length];
        pitch(flip[0]?d:a,flip[0]?a:d,peak,null,-5.06);
      }
    }else if(roof?.faces){
      const {faces,xy,planes}=roof;
      for(let i=0;i<faces.length;i+=3){
        const [nx,ny,ridge]=planes[i/3],slope=Math.max(.08,Math.hypot(nx,ny));
        const a=xy[faces[i]],b=xy[faces[i+1]],c=xy[faces[i+2]];
        const high=Math.max(a[2],b[2],c[2]);
        const start=high===c[2]?0:high===a[2]?1:2;
        for(let j=0;j<3;j++){
          const p=xy[faces[i+(start+j)%3]];
          vertex(points[0]+p[0]/span,points[1]+p[1]/span,eaves+p[2],nx,ny,
            (ridge?0:64)+p[2]/slope,tile,anchor);
        }
      }
    }else if(roof?.peak){
      const ring=b.rings[0];
      for(let j=0;j<ring.length;j++){
        const a=ring[j],d=ring[(j+1)%ring.length];
        pitch(flip[0]?d:a,flip[0]?a:d,roof.peak,null,tile);
      }
    }else if(gable||hip!=null){
      // A shared ridge keeps both gables flush with the sloping roof.
      // Keep the wall shade on the ends and orient each plane to the sun.
      if(gable)eaves=top-gable;
      const [a,e,c,d]=quad||b.rings[0];
      const mid=(p,q)=>[(p[0]+q[0])*.5,(p[1]+q[1])*.5];
      const l=mid(a,d),r=mid(e,c);
      if(hip)for(let j=0;j<2;j++){
        const inset=(r[j]-l[j])*hip;
        l[j]+=inset;r[j]-=inset;
      }
      pitch(a,e,r,l,tile);pitch(c,d,l,r,tile);
      for(const [p,q,t] of [[e,c,r],[d,a,l]]){
        if(hip){pitch(p,q,t,null,tile);continue}
        const x=q[0]-p[0],y=q[1]-p[1],n=Math.hypot(x,y);
        for(const point of [p,q,t])
          vertex(point[0],point[1],point===t?top:eaves,y/n,-x/n,0,-3.05-.9*variation,top);
      }
    }else{
      // Reuse the roof's vacant wall-distance field for a parapet. Each
      // triangle carries three boundary bits and, at the opposite vertex,
      // the distance to the edge in metres. Interpolation gives the exact
      // perpendicular distance without drawing the tessellation diagonals.
      // Closing a courtyard must never connect it to the outer ring.
      const next=holes.length?new Uint16Array(edges):null;
      if(next)for(let j=0,start=0;j<=holes.length;j++){
        const end=holes[j]??edges;
        for(let i=start;i<end;i++)next[i]=i+1===end?start:i+1;
        start=end;
      }
      function boundary(a,b){
        if(next)return next[a]===b||next[b]===a;
        const d=Math.abs(a-b);
        return d===1||d===edges-1;
      }
      // [1,2) identifies generated caps. Explicit flat-roof materials
      // occupy separate bands with an ID-based fraction for weathering.
      // Keep that code out of wall and pitched-roof vertices.
      const band=finish==='membrane'?2:finish==='gravel'?3:finish==='metal'?4:0;
      // Keep the 5.x finish when the pitch cannot be built (courtyards,
      // buffered copies or exhausted detail budget). A reconstructed
      // support inherits the parent outline's tags, not its covering.
      const courses=!roof&&!b.support&&(row||finish==='tiles'||finish==='slate');
      const slab=band?band+.99*variation:courses?-tile:b.parcel&&b.covering!=null?1+covering:
        seed<0||b.roof||part.shape?seed:covering;
      // Flat caps have no horizontal normal. Reuse those two channels
      // for metric coordinates along the longest exterior edge. A single
      // basis covers every triangle, even across a courtyard or tile seam.
      let ux=0,uy=0,longest=-1,ox=points[0],oy=points[1];
      const end=(holes[0]??edges)*2;
      for(let p=end-2,q=0;q<end;p=q,q+=2){
        // A buffered copy may start on a different corner or run in
        // reverse. Canonicalize the origin, direction and equal-length ties.
        if(points[p]<ox||points[p]===ox&&points[p+1]<oy){ox=points[p];oy=points[p+1]}
        const x=points[q]-points[p],y=points[q+1]-points[p+1];
        const sign=x<0||x===0&&y<0?-1:1;
        const length=Math.round((x*x+y*y)*1e14);
        if(length>longest||length===longest&&(sign*x>ux||sign*x===ux&&sign*y>uy)){
          longest=length;ux=sign*x;uy=sign*y;
        }
      }
      const metres=span/Math.hypot(ux,uy);
      ux*=metres;uy*=metres;
      for(let j=0;j<indices.length;j+=3){
        const a=indices[j],b=indices[j+1],c=indices[j+2];
        const mask=boundary(b,c)|(boundary(c,a)<<1)|(boundary(a,b)<<2);
        const twice=span*Math.abs((points[2*b]-points[2*a])*(points[2*c+1]-points[2*a+1])-
                                  (points[2*c]-points[2*a])*(points[2*b+1]-points[2*a+1]));
        for(let v=0;v<3;v++){
          const i=indices[j+v]*2;
          let d=0;
          if(mask&(1<<v)){
            const l=2*indices[j+(v+1)%3],r=2*indices[j+(v+2)%3];
            const dx=points[l]-points[r],dy=points[l+1]-points[r+1];
            d=Math.min(4095,twice/Math.sqrt(dx*dx+dy*dy));
          }
          const x=points[i]-ox,y=points[i+1]-oy;
          vertex(points[i],points[i+1],eaves,x*ux+y*uy,y*ux-x*uy,-1-mask*4096-d,slab,anchor||eaves);
        }
      }
      if(roof?.stepped){
        // Align the unit square to the same axis as the slab. The winding
        // and starting corner of a footprint may vary between sources.
        let start=0,best=-Infinity;
        for(let i=0;i<4;i++){
          const a=quad[i],b=quad[(i+1)%4],dot=(b[0]-a[0])*ux+(b[1]-a[1])*uy;
          if(dot>best){best=dot;start=i}
        }
        // Bilinear placement keeps the feet strictly on the supporting
        // convex roof, including slightly skewed surveyed rectangles.
        const [a,b,c,d]=quad.slice(start).concat(quad.slice(0,start));
        const model=plantPoints.map(([x,y,z])=>{
          const u=.5+roof.scale*(x*.001-.5),v=.5+roof.scale*(y*.001-.5);
          const axis=i=>((1-u)*a[i]+u*b[i])*(1-v)+((1-u)*d[i]+u*c[i])*v;
          return [axis(0),axis(1),eaves+(top-eaves)*z*.001];
        });
        mount(model,plantFaces,span,anchor);
      }else if(crown){
        // A utility enclosure or recessed upper storey sits on the roof slab.
        // Both use the building's existing height as their upper bound.
        // A convex combination keeps even an off-centre service enclosure
        // strictly within all four walls, with its feet on the roof slab.
        const t=top>39?.5:.23+.54*variation;
        const cx=quad[0][0]*(1-t)+quad[2][0]*t,cy=quad[0][1]*(1-t)+quad[2][1]*t;
        const inset=quad.map(([x,y])=>[cx+(x-cx)*crown,cy+(y-cy)*crown]);
        for(let j=0;j<4;j++){
          const a=inset[j],e=inset[(j+1)%4],x=e[0]-a[0],y=e[1]-a[1],n=Math.hypot(x,y);
          for(const [p,z] of [[a,eaves],[e,eaves],[e,top],[a,eaves],[e,top],[a,top]])
            vertex(p[0],p[1],z,y/n,-x/n,top,-4.5,anchor);
        }
        for(const i of [0,1,2,2,3,0])vertex(inset[i][0],inset[i][1],top,0,0,top,-4.5,anchor);
      }
    }
    if(base>0)for(let i=indices.length-1;i>=0;i--){
      const p=indices[i]*2;
      vertex(points[p],points[p+1],base,0,0,0,seed,top);
    }
    roofTag=0;
    walls(part.cap,span,base,eaves,seed,anchor,gable||roof?eaves:top);
  }
  function walls({points,flip,holes,keys},span,base,eaves,seed,anchor,wallHeight){
    for(let j=0;j<flip.length;j++){
      const begin=j?holes[j-1]*2:0,end=j<holes.length?holes[j]*2:points.length;
      for(let p=begin;p<end;p+=2){
        const q=p+2===end?begin:p+2;
        const a=flip[j]?q:p,b=flip[j]?p:q;
        const x=points[a],y=points[a+1],u=points[b],v=points[b+1];
        const d=Math.hypot(u-x,v-y);
        if(d<1e-10)continue;
        // MVT can retain both the main outline and a lower part along
        // exactly the same façade. Keep the taller wall in either order.
        // Opposite-facing courtyard edges and distinct bases stay intact.
        const id=keys?.[p/2]||0,previous=offsets[id]-1,endVertex=k;
        if(dense&&mate[id]){
          // Reuse the earlier wall's slot. Its top edge and this one
          // can have different DEM origins on sloping terrain.
          k=offsets[mate[id]]-1;
          const h=data[k+18],tag=data[k+23],dir=eaves>=h?1:-1;
          const nx=dir*(v-y)/d,ny=dir*(x-u)/d,topWall=Math.max(eaves,h);
          vertex(x,y,h,nx,ny,topWall,-3.5,tag);
          vertex(u,v,h,nx,ny,topWall,-3.5,tag);
          vertex(u,v,eaves,nx,ny,topWall,-3.5,anchor||eaves);
          vertex(x,y,h,nx,ny,topWall,-3.5,tag);
          vertex(u,v,eaves,nx,ny,topWall,-3.5,anchor||eaves);
          vertex(x,y,eaves,nx,ny,topWall,-3.5,anchor||eaves);
          k=endVertex;
          continue;
        }
        if(previous>=0){
          if(eaves<=data[previous+2*stride+2])continue;
          k=previous;
        }else if(id)offsets[id]=k+1;
        const nx=(v-y)/d,ny=(x-u)/d,width=d*span;
        vertex(x,y,base,nx,ny,0,seed,wallHeight);
        vertex(u,v,base,nx,ny,width,seed,wallHeight);
        vertex(u,v,eaves,nx,ny,width,seed,anchor||wallHeight);
        vertex(x,y,base,nx,ny,0,seed,wallHeight);
        vertex(u,v,eaves,nx,ny,width,seed,anchor||wallHeight);
        vertex(x,y,eaves,nx,ny,0,seed,anchor||wallHeight);
        if(previous>=0)k=endVertex;
      }
    }
  }

  // The buffer clips each side of a crossing footprint differently.
  // Sample the middle of the shared cut rather than either clipped box.
  function anchorAxis(ring,axis,lo,hi,a,b){
    if(lo<0)return 0;
    if(hi>1)return 4095;
    if(a>=0&&b<=1)return Math.round((lo+hi)*2047.5);
    const seam=a<0?0:1,cross=1-axis;
    let min=1,max=0,p=ring[ring.length-1];
    for(const q of ring){
      if((p[cross]<seam)!==(q[cross]<seam)){
        const x=p[axis]+(q[axis]-p[axis])*(seam-p[cross])/(q[cross]-p[cross]);
        min=Math.min(min,x);max=Math.max(max,x);
      }
      p=q;
    }
    return Math.round((min+max)*2047.5);
  }
  function hasAttachment({minX,minY,maxX,maxY},ceiling=Infinity){
    // A broad-phase cell can span an entire street. An antenna on the
    // opposite block does not require this roof to stay flat. Preserve
    // contact at shared eaves, and keep crowded cells conservative.
    for(let y=cell(minY);y<=cell(maxY);y++)for(let x=cell(minX);x<=cell(maxX);x++){
      const bucket=attached[32*y+x];
      if(!bucket)continue;
      if(bucket.length===32)return true;
      for(const upper of bucket)if(upper.base<=ceiling&&upper.minX<=maxX&&upper.maxX>=minX&&
         upper.minY<=maxY&&upper.maxY>=minY)return true;
    }
    return false;
  }

  // A row of attached houses can wrap around alleys and inner courts.
  // Place ridge points on the medial axis. Starting at an eave, the
  // largest inscribed circle tangent there stops at a second wall.
  function wings(part,points,indices,holes){
    const count=points.length/2,ringEnds=holes.concat(count);
    const xy=[],sides=[],nodes=[];
    const x0=points[0],y0=points[1];
    for(let i=0;i<points.length;i+=2)xy.push([(points[i]-x0)*span,(points[i+1]-y0)*span,0]);
    if(count===8&&holes[0]===4){
      const hip=courtHip(part,xy);
      if(hip)return hip;
    }
    let first=0;
    for(const end of ringEnds){
      let sign=0;
      for(let i=first,j=end-1;i<end;j=i++)sign+=xy[j][0]*xy[i][1]-xy[j][1]*xy[i][0];
      const flip=(sign<0)!==(first>0);
      for(let i=first,j=end-1;i<end;j=i++){
        const [x,y]=xy[flip?i:j],[u,v]=xy[flip?j:i];
        const n=Math.hypot(u-x,v-y);
        if(n<.08)return;
        sides.push({x,y,n,dx:(u-x)/n,dy:(v-y)/n});
      }
      first=end;
    }
    function sample(side,t){
      const x=side.x+t*side.dx,y=side.y+t*side.dy,nx=-side.dy,ny=side.dx;
      let r=Infinity;
      for(const s of sides){
        if(s===side)continue;
        // A vertex limits the radius on a reflex corner. Otherwise
        // intersect the two inward offsets and check their contact.
        const u=s.x-x,v=s.y-y,d=u*nx+v*ny;
        if(d>1e-6)r=Math.min(r,(u*u+v*v)/(2*d));
        const k=1+nx*s.dy-ny*s.dx;
        if(k<1e-8)continue;
        const radius=(u*s.dy-v*s.dx)/k;
        if(radius<=0||radius>=r)continue;
        const along=(radius*nx-u)*s.dx+(radius*ny-v)*s.dy;
        if(along>=0&&along<=s.n)r=radius;
      }
      if(r>=1.55&&r<22)nodes.push([x+r*nx,y+r*ny,r]);
      return r;
    }
    for(const s of sides)if(s.n>=3.2){
      const r=sample(s,.5*s.n);
      if(r>=1.55&&s.n>2.95*r){sample(s,r);sample(s,s.n-r)}
    }
    if(!nodes.length)return;
    nodes.sort((a,b)=>b[2]-a[2]||a[0]-b[0]||a[1]-b[1]);
    const radius=nodes[0][2],rise=Math.min(5,radius*.73,part.top*.29);
    const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    const faces=indices.slice();
    const maxNodes=Math.min(8,Math.ceil(count*.48));
    // Prefer spatial coverage to lexicographic order. In a symmetric
    // courtyard each wing has the same width.
    const spacing=nodes.map(()=>Infinity);
    for(let i=0;i<nodes.length&&xy.length-count<maxNodes;i++){
      let best=-1;
      for(let j=0;j<nodes.length;j++)if(spacing[j]>0&&(best<0||spacing[j]*nodes[j][2]>spacing[best]*nodes[best][2]))best=j;
      if(best<0)break;
      const p=nodes[best];
      spacing[best]=0;
      for(let j=0;j<nodes.length;j++){
        const q=nodes[j],x=p[0]-q[0],y=p[1]-q[1],d=x*x+y*y;
        spacing[j]=d<.68*p[2]*p[2]?0:Math.min(d,spacing[j]);
      }
      // Split only a triangle containing the centre. If the centre
      // falls on a diagonal, split its neighbour as well.
      for(let i=0;i<faces.length;i+=3){
        const a=faces[i],b=faces[i+1],c=faces[i+2];
        const x=cross(xy[a],xy[b],p),y=cross(xy[b],xy[c],p),z=cross(xy[c],xy[a],p);
        if(Math.min(x,y,z)<-1e-7)continue;
        const v=xy.length;
        if(Math.min(x,y,z)<.001){
          const j=x<=y&&x<=z?0:y<=z?1:2;
          const l=faces[i+j],r=faces[i+(j+1)%3],h=faces[i+(j+2)%3];
          let other=-1;
          for(let k=0;k<faces.length;k++)if(faces[k]===r&&faces[next(k)]===l){other=k;break}
          if(other<0)break;
          const o=faces[next(next(other))];
          faces[i]=l;faces[i+1]=v;faces[i+2]=h;
          faces[next(other)]=v;
          faces.push(v,r,h,v,l,o);
        }else{
          faces[i+2]=v;
          faces.push(b,c,v,c,a,v);
        }
        xy.push(p);
        break;
      }
    }
    if(xy.length===count)return;
    function next(i){return i%3===2?i-2:i+1}
    // Locally Delaunay diagonals connect adjacent ridges without
    // crossing a wall. Only flip strict convex interior quadrilaterals.
    const dot=(p,q,r)=>(p[0]-r[0])*(q[0]-r[0])+(p[1]-r[1])*(q[1]-r[1]);
    // At most 48 exterior and interior vertices plus eight ridge nodes.
    const half=halfEdges??=new Int16Array(56*56);
    for(let pass=0;pass<12;pass++){
      half.fill(0,0,xy.length*xy.length);
      let changed=false;
      for(let i=0;i<faces.length;i++){
        const a=faces[i],b=faces[next(i)],j=half[b*xy.length+a]-1;
        if(j<0){half[a*xy.length+b]=i+1;continue}
        if(faces[j]!==b||faces[next(j)]!==a)continue;
        const c=faces[next(next(i))],d=faces[next(next(j))];
        const u=xy[a],v=xy[b],s=xy[c],t=xy[d];
        if(cross(s,u,t)<.001||cross(s,t,v)<.001)continue;
        if(dot(u,v,s)*cross(v,u,t)+dot(u,v,t)*cross(u,v,s)>=-1e-6)continue;
        faces[next(i)]=d;
        faces[next(j)]=c;
        changed=true;
      }
      if(!changed)break;
    }
    for(let i=count;i<xy.length;i++)xy[i][2]=rise*Math.min(1,1.14*xy[i][2]/radius);
    return wingPlanes(part,xy,faces,rise);
  }

  // With nested rectangles the two eaves of a wing determine its ridge
  // exactly. Off-centre yards otherwise pull the generic medial samples
  // too close to an inside wall and produce a nearly vertical valley.
  function courtHip(part,xy){
    const {flip}=part.cap;
    const outer=i=>flip[0]?3-i:i,inner=i=>flip[1]?4+i:7-i;
    let offset=0,width=Infinity,widest=0;
    for(let i=0;i<4;i++){
      const a=xy[outer(i)],b=xy[outer((i+1)%4)],c=xy[outer((i+2)%4)];
      const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
      const u=c[0]-b[0],v=c[1]-b[1];
      if(length<3||dx*v-dy*u<=0||Math.abs(dx*u+dy*v)>.025*length*Math.hypot(u,v))return;
      // Match directions, independent of ring winding and first corner.
      if(!i)for(let j=0;j<4;j++){
        const p=xy[inner(j)],q=xy[inner((j+1)%4)];
        const x=q[0]-p[0],y=q[1]-p[1];
        if(dx*x+dy*y>Math.abs(dx*y-dy*x)){offset=j;break}
      }
      const p=xy[inner((i+offset)%4)],q=xy[inner((i+offset+1)%4)];
      const run=dx*(q[0]-p[0])+dy*(q[1]-p[1]);
      if(run<length||Math.abs(dx*(q[1]-p[1])-dy*(q[0]-p[0]))>.025*run)return;
      for(const r of [p,q]){
        const gap=(dx*(r[1]-a[1])-dy*(r[0]-a[0]))/length;
        width=Math.min(width,gap);
        widest=Math.max(widest,gap);
      }
    }
    if(width<2.4)return;
    const rise=Math.min(5,width*.365,part.top*.29);
    // Extremely asymmetric wings need separate ridges. Keep one broad
    // side from falling below the renderer's .08 minimum pitch.
    if(widest>24*rise)return;
    const faces=[],nodes=xy.slice();
    for(let i=0;i<4;i++){
      const j=(i+1)%4,a=outer(i),b=outer(j),d=inner((i+offset)%4),c=inner((j+offset)%4);
      nodes.push([.5*(xy[a][0]+xy[d][0]),.5*(xy[a][1]+xy[d][1]),rise]);
      faces.push(a,b,8+j,a,8+j,8+i,c,d,8+i,c,8+i,8+j);
    }
    return wingPlanes(part,nodes,faces,rise);
  }
  function wingPlanes(part,xy,faces,rise){
    let flat=0,covered=0;
    const planes=[],n=xy.length;
    const half=halfEdges??=new Int16Array(56*56);
    half.fill(0,0,n*n);
    for(let j=0;j<faces.length;j+=3){
      const a=xy[faces[j]],b=xy[faces[j+1]],c=xy[faces[j+2]];
      const z=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      if(z<=.0001)return;
      covered+=z;
      if(!a[2]&&!b[2]&&!c[2])flat+=z;
      const x=(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]);
      const y=(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]);
      const length=Math.hypot(x,y,z);
      if(z<.38*length)return;
      // Only a pair of ridge nodes carries a rolled cap. Keep isolated
      // hip tips out of the highlights.
      const high=Math.max(a[2],b[2],c[2]);
      planes.push([x/length,y/length,high>0&&a[2]+b[2]+c[2]-high>=.86*high]);
      if(high>0&&a[2]+b[2]+c[2]===high){
        // Index only the two diagonals that reach the eave from above.
        const k=a[2]?0:b[2]?1:2,tip=faces[j+k];
        half[tip*n+faces[j+(k+1)%3]]=planes.length;
        half[faces[j+(k+2)%3]*n+tip]=planes.length;
      }
    }
    if(flat>.17*covered||Math.abs(covered-part.area*span*span)>.001*covered)return;
    // A long eave and a slightly skewed ridge can split one sheet
    // diagonally. Use the eave's texture basis and shading normal on
    // both halves. Never smooth across a ridge, valley or sharp fold.
    for(let j=0;j<faces.length;j+=3){
      const p=planes[j/3];
      if(!p[2])continue;
      for(let k=0;k<3;k++){
        const a=faces[j+k],b=faces[j+(k+1)%3];
        const id=half[b*n+a];
        if(!id||!xy[faces[j+(k+2)%3]][2])continue;
        const q=planes[id-1];
        const dot=p[0]*q[0]+p[1]*q[1],dx=p[0]-q[0],dy=p[1]-q[1];
        if(q[2]||dot<.04||dx*dx+dy*dy>.0016||Math.abs(p[0]*q[1]-p[1]*q[0])>.05*dot)continue;
        q[2]=true;
        planes[j/3]=q;
        break;
      }
    }
    return {xy,faces,planes,rise,cost:2*(xy.length-part.cap.edges)};
  }

  function roofShape({b,top,base,finish},rank,tag){
    const ring=b.rings[0],n=ring.length;
    let cx=0,cy=0;
    for(const p of ring){cx+=p[0];cy+=p[1]}
    cx/=n;cy/=n;
    let direction=0,rect=n===4,radius=Infinity,far=0,short=Infinity,long=0;
    let first=0,second=0;
    // The peak must see every edge from inside the footprint. A narrow
    // notch or reversal disqualifies a fan, so faces cannot overlap.
    for(let i=0;i<n;i++){
      const a=ring[i],q=ring[(i+1)%n],d=ring[(i+n-1)%n];
      const x=q[0]-a[0],y=q[1]-a[1],u=cx-a[0],v=cy-a[1];
      const cross=x*v-y*u,len=Math.sqrt(x*x+y*y);
      if(!direction)direction=Math.sign(cross);
      if(!(cross*direction>0&&len>0))return;
      radius=Math.min(radius,Math.abs(cross)*span/len);
      far=Math.max(far,u*u+v*v);
      if(rect){
        const dx=d[0]-a[0],dy=d[1]-a[1];
        rect=direction*(x*dy-y*dx)>3*Math.abs(x*dx+y*dy);
        short=Math.min(short,len*span);long=Math.max(long,len*span);
        if(!i)first=len;else if(i===1)second=len;
      }
    }
    if(rect&&short>5&&tag!=='pyramidal'){
      const quad=ring.slice();
      if(direction<0)quad.reverse();
      if(first<second)quad.push(quad.shift());
      if(!tag&&finish!=='slate'&&finish!=='tiles'&&(top>=27||(top>=16&&short>15&&rank<.19)))
        return {quad,plant:true,tower:top>39&&short>=12,scale:.37+.24*rank,
          cost:10,rise:top>39?Math.min(3,(top-base)*.1):.85};
      return {quad,hip:tag==='gabled'?0:Math.min(.46,.5*short/long),cost:4,
        rise:Math.min(4.5,.32*short,.26*(top-base))};
    }
    // A compact irregular roof needs n faces instead of an n-2 cap.
    if((!tag&&top<27||tag==='pyramidal')&&radius>2.1&&far*span*span<12*radius*radius)
      return {peak:[cx,cy],cost:2,rise:Math.min(4.4,.69*radius,.26*(top-base))};
  }

  // Shrink the measured footprint towards its own centre. The two
  // horizontal components encode the smooth ellipsoid surface normal.
  function cap(points,flip,{cx,cy,r},eaves,rise,top,seed){
    function point(p,scale,z,normal){
      const dx=points[p]-cx,dy=points[p+1]-cy;
      const m=normal/Math.hypot(dx,dy);
      vertex(cx+dx*scale,cy+dy*scale,z,dx*m,dy*m,0,seed,top);
    }
    let scale=1,z=eaves,normal=1;
    for(let j=1;j<=steps;j++){
      const theta=Math.PI*.5*j/steps,up=Math.sin(theta);
      const s=Math.cos(theta),h=eaves+rise*up;
      const slope=rise*s/Math.hypot(rise*s,r*up);
      for(let p=0;p<points.length;p+=2){
        const q=(p+2)%points.length,a=flip?q:p,b=flip?p:q;
        point(a,scale,z,normal);point(b,scale,z,normal);
        if(j===steps){vertex(cx,cy,top,0,0,0,seed,top);continue}
        point(b,s,h,slope);
        point(a,scale,z,normal);point(b,s,h,slope);point(a,s,h,slope);
      }
      scale=s;z=h;normal=slope;
    }
  }

  function triangulator(){
    // Vendored Mapbox Earcut 3.2.4, dist/earcut.min.js, UMD wrapper removed.
    // https://github.com/mapbox/earcut/tree/v3.2.4
    /*
ISC License

Copyright (c) 2026, Mapbox

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
    */
    const library={};
    (function(t){"use strict";const n=new Set;let e=!1;function r(t,n,e,r,x){let o=null;if(x===C(t,n,e,r)>0)for(let x=n;x<e;x+=r)o=L(x/r|0,t[x],t[x+1],o);else for(let x=e-r;x>=n;x-=r)o=L(x/r|0,t[x],t[x+1],o);return o&&P(o,o.next)&&(q(o),o=o.next),o}function x(t,r=t){const x=r===t;let o,i=t;do{o=!1,i===i.next||0!==n.size&&n.has(i)||!P(i,i.next)&&0!==O(i.prev,i,i.next)?(x||i!==r)&&(i=i.next,o=!x):((x||i===r)&&(r=i.prev),e=!0,q(i),i=i.prev,o=!0)}while(o||i!==r);return r}function o(t,n,r,o,c){c&&function(t,n,e,r){let x=t,o=0;do{x.z=j(x.x,x.y,n,e,r),Z[o++]=x,x=x.next}while(x!==t);!function(t){if(t<=32){for(let n=1;n<t;n++){const t=Z[n],e=t.z;let r=n-1;for(;r>=0&&Z[r].z>e;)Z[r+1]=Z[r],r--;Z[r+1]=t}return}A.length<t&&(A=new Uint32Array(t),z=new Uint32Array(t),b=new Array(t));for(let n=0;n<t;n++)A[n]=Z[n].z;I(t,Z,A,b,z,0),I(t,b,z,Z,A,8),I(t,Z,A,b,z,16),I(t,b,z,Z,A,24)}(o);let i=null;for(let t=0;t<o;t++){const n=Z[t];n.prevZ=i,i&&(i.nextZ=n),i=n}i.nextZ=null,Z.fill(null,0,o),b.fill(null,0,o)}(t,r,o,c);let y=t,s=!1;for(;t.prev!==t.next;){const a=t.prev,h=t.next;if(O(a,t,h)<0&&(c?l(t,r,o,c):i(t)))n.push(a.i,t.i,h.i),q(t),t=h,y=h;else if((t=h)===y){if(e=!1,t=x(t),e){y=t;continue}if(!s){y=t=f(t,n),s=!0;continue}u(t,n,r,o,c);break}}}function i(t){const n=t.prev,e=t,r=t.next,x=n.x,o=e.x,i=r.x,l=n.y,f=e.y,u=r.y,c=Math.min(x,o,i),y=Math.min(l,f,u),s=Math.max(x,o,i),a=Math.max(l,f,u);let h=r.next;for(;h!==n;){if(h.x>=c&&h.x<=s&&h.y>=y&&h.y<=a&&(x!==h.x||l!==h.y)&&F(x,l,o,f,i,u,h.x,h.y)&&O(h.prev,h,h.next)>=0)return!1;h=h.next}return!0}function l(t,n,e,r){const x=t.prev,o=t,i=t.next,l=x.x,f=o.x,u=i.x,c=x.y,y=o.y,s=i.y,a=Math.min(l,f,u),h=Math.min(c,y,s),p=Math.max(l,f,u),v=Math.max(c,y,s),M=j(a,h,n,e,r),d=j(p,v,n,e,r);let g=t.prevZ;for(;g&&g.z>=M;){if(g.x>=a&&g.x<=p&&g.y>=h&&g.y<=v&&g!==i&&(l!==g.x||c!==g.y)&&F(l,c,f,y,u,s,g.x,g.y)&&O(g.prev,g,g.next)>=0)return!1;g=g.prevZ}let m=t.nextZ;for(;m&&m.z<=d;){if(m.x>=a&&m.x<=p&&m.y>=h&&m.y<=v&&m!==i&&(l!==m.x||c!==m.y)&&F(l,c,f,y,u,s,m.x,m.y)&&O(m.prev,m,m.next)>=0)return!1;m=m.nextZ}return!0}function f(t,n){let e=t,r=!1;do{const x=e.prev,o=e.next.next;S(x,e,e.next,o,!1)&&_(x,o)&&_(o,x)&&(n.push(x.i,e.i,o.i),q(e),q(e.next),e=t=o,r=!0),e=e.next}while(e!==t);return r?x(e):e}function u(t,n,e,r,i){let l=t;do{let t=l.next.next;for(;t!==l.prev;){if(l.i!==t.i&&N(l,t)){let f=E(l,t);return l=x(l,l.next),f=x(f,f.next),o(l,n,e,r,i),void o(f,n,e,r,i)}t=t.next}l=l.next}while(l!==t)}let c=!1;function y(t,n){return t.x-n.x||t.y-n.y||(t.next.y-t.y)/(t.next.x-t.x)-(n.next.y-n.y)/(n.next.x-n.x)}function s(t,n){const e=function(t,n){let e=n;const r=t.x,x=t.y;let o,i=-1/0;if(P(t,e))return e;for(let n=0,l=0;n<p;n++,l+=4){if(x<h[l+1]||x>h[l+3]||h[l]>r||h[l+2]<=i)continue;const f=g(n);e=m(n);do{if(e.prev.next===e){if(P(t,e.next))return e.next;if(x<=e.y&&x>=e.next.y&&e.next.y!==e.y){const t=e.x+(x-e.y)*(e.next.x-e.x)/(e.next.y-e.y);if(t<=r&&t>i&&(i=t,o=e.x<e.next.x?e:e.next,t===r))return o}}e=e.next}while(e!==f)}if(!o)return null;const l=o.x,f=o.y,u=Math.min(x,f),c=Math.max(x,f);let y=1/0;for(let n=0,s=0;n<p;n++,s+=4){if(h[s+2]<l||h[s]>r||h[s+3]<u||h[s+1]>c)continue;const a=g(n);e=m(n);do{if(e.prev.next===e&&r>=e.x&&e.x>=l&&r!==e.x&&F(x<f?r:i,x,l,f,x<f?i:r,x,e.x,e.y)){const n=Math.abs(x-e.y)/(r-e.x);(_(e,t)||e.y===x&&e.next.y===x&&e.next.x>r)&&(n<y||n===y&&(e.x>o.x||e.x===o.x&&w(o,e)))&&(o=e,y=n)}e=e.next}while(e!==a)}return o}(t,n);if(!e)return n;const r=E(e,t);return d(e,r.next.next),x(r,r.next),x(e,e.next)}const a=16;let h=new Float64Array(0),p=0;const v=[],M=[];function d(t,n){let e=t;do{const t=p++;v[t]=e;let r=e.x,x=e.y,o=e.x,i=e.y,l=0;do{const n=e.next;e.z=t,n.x<r&&(r=n.x),n.x>o&&(o=n.x),n.y<x&&(x=n.y),n.y>i&&(i=n.y),e=n}while(++l<a&&e!==n);M[t]=e;const f=4*t;h[f]=r,h[f+1]=x,h[f+2]=o,h[f+3]=i}while(e!==n)}function g(t){let n=M[t];for(;n.prev.next!==n;)n=n.next;return M[t]=n,n}function m(t){let n=v[t];for(;n.prev.next!==n;)n=n.next;return v[t]=n,n}function w(t,n){return O(t.prev,t,n.prev)<0&&O(n.next,t,t.next)<0}const Z=[];let b=[],A=new Uint32Array(0),z=new Uint32Array(0);const U=new Uint32Array(256);function I(t,n,e,r,x,o){U.fill(0);for(let n=0;n<t;n++)U[e[n]>>>o&255]++;let i=0;for(let t=0;t<256;t++){const n=U[t];U[t]=i,i+=n}for(let i=0;i<t;i++){const t=e[i],l=U[t>>>o&255]++;r[l]=n[i],x[l]=t}}function j(t,n,e,r,x){return(t=1431655765&((t=858993459&((t=252645135&((t=16711935&((t=(t-e)*x|0)|t<<8))|t<<4))|t<<2))|t<<1))|(n=1431655765&((n=858993459&((n=252645135&((n=16711935&((n=(n-r)*x|0)|n<<8))|n<<4))|n<<2))|n<<1))<<1}function k(t){let n=t,e=t;do{(n.x<e.x||n.x===e.x&&n.y<e.y)&&(e=n),n=n.next}while(n!==t);return e}function F(t,n,e,r,x,o,i,l){return(x-i)*(n-l)>=(t-i)*(o-l)&&(t-i)*(r-l)>=(e-i)*(n-l)&&(e-i)*(o-l)>=(x-i)*(r-l)}function N(t,n){const e=P(t,n)&&O(t.prev,t,t.next)>0&&O(n.prev,n,n.next)>0;return t.next.i!==n.i&&(e||_(t,n)&&_(n,t)&&(0!==O(t.prev,t,n.prev)||0!==O(t,n.prev,n)))&&!function(t,n){const e=Math.min(t.x,n.x),r=Math.max(t.x,n.x),x=Math.min(t.y,n.y),o=Math.max(t.y,n.y);let i=t;do{const l=i.next;if(i.x>r&&l.x>r||i.x<e&&l.x<e||i.y>o&&l.y>o||i.y<x&&l.y<x)i=l;else{if(i.i!==t.i&&l.i!==t.i&&i.i!==n.i&&l.i!==n.i&&S(i,l,t,n))return!0;i=l}}while(i!==t);return!1}(t,n)&&(e||function(t,n){let e=t,r=!1;const x=(t.x+n.x)/2,o=(t.y+n.y)/2;do{const t=e.next;e.y>o!=t.y>o&&x<(t.x-e.x)*(o-e.y)/(t.y-e.y)+e.x&&(r=!r),e=t}while(e!==t);return r}(t,n))}function O(t,n,e){return(n.y-t.y)*(e.x-n.x)-(n.x-t.x)*(e.y-n.y)}function P(t,n){return t.x===n.x&&t.y===n.y}function S(t,n,e,r,x=!0){const o=O(t,n,e),i=O(t,n,r),l=O(e,r,t),f=O(e,r,n);return(o>0&&i<0||o<0&&i>0)&&(l>0&&f<0||l<0&&f>0)||!!x&&(!(0!==o||!T(t,e,n))||(!(0!==i||!T(t,r,n))||(!(0!==l||!T(e,t,r))||!(0!==f||!T(e,n,r)))))}function T(t,n,e){return n.x<=Math.max(t.x,e.x)&&n.x>=Math.min(t.x,e.x)&&n.y<=Math.max(t.y,e.y)&&n.y>=Math.min(t.y,e.y)}function _(t,n){return O(t.prev,t,t.next)<0?O(t,n,t.next)>=0&&O(t,t.prev,n)>=0:O(t,n,t.prev)<0||O(t,t.next,n)<0}function E(t,n){const e=B(t.i,t.x,t.y),r=B(n.i,n.x,n.y),x=t.next,o=n.prev;return t.next=n,n.prev=t,e.next=x,x.prev=e,r.next=e,e.prev=r,o.next=r,r.prev=o,r}function L(t,n,e,r){const x=B(t,n,e);return r?(x.next=r.next,x.prev=r,r.next.prev=x,r.next=x):(x.prev=x,x.next=x),x}function q(t){t.next.prev=t.prev,t.prev.next=t.next,t.prevZ&&(t.prevZ.nextZ=t.nextZ),t.nextZ&&(t.nextZ.prevZ=t.prevZ),c&&function(t,n){const e=4*t.z;n.x<h[e]&&(h[e]=n.x),n.y<h[e+1]&&(h[e+1]=n.y),n.x>h[e+2]&&(h[e+2]=n.x),n.y>h[e+3]&&(h[e+3]=n.y)}(t.prev,t.next)}function B(t,n,e){return{i:t,x:n,y:e,prev:null,next:null,z:0,prevZ:null,nextZ:null}}function C(t,n,e,r){let x=0;for(let o=n,i=e-r;o<e;o+=r)x+=(t[i]-t[o])*(t[o+1]+t[i+1]),i=o;return x}let D,G,H,J,K,Q=0,R=0;function V(t,n,e,r,x,o){return(e-t)*(o-n)-(r-n)*(x-t)}function W(t,n,e,r,x,o,i,l){const f=t-i,u=n-l,c=e-i,y=r-l,s=x-i,a=o-l,h=f*f+u*u,p=c*c+y*y,v=s*s+a*a,M=h+p+v;return f*(y*v-p*a)-u*(c*v-p*s)+h*(c*a-y*s)<=1e-13*M*M}function X(t){return t-t%3+(t+1)%3}t.default=function(t,e,i=2){const l=e&&e.length,f=l?e[0]*i:t.length;n.size&&n.clear();let u=r(t,0,f,i,!0);const v=[];if(!u||u.next===u.prev)return v;let M=0,g=0,m=0;if(l&&(u=function(t,e,o,i){const l=[];for(let x=0,o=e.length;x<o;x++){const f=r(t,e[x]*i,x<o-1?e[x+1]*i:t.length,i,!1);f===f.next&&n.add(f),l.push(k(f))}l.sort(y),function(t,n){const e=Math.ceil((t+2*n)/a)+n+2;h.length<4*e&&(h=new Float64Array(4*e));p=0}(t.length/i,e.length),d(o,o),c=!0;for(let t=0;t<l.length;t++)o=s(l[t],o);return c=!1,x(o)}(t,e,u,i)),t.length>80*i){M=t[0],g=t[1];let n=M,e=g;for(let r=i;r<f;r+=i){const x=t[r],o=t[r+1];x<M&&(M=x),o<g&&(g=o),x>n&&(n=x),o>e&&(e=o)}m=Math.max(n-M,e-g),m=0!==m?32767/m:0}return o(u,v,M,g,m),v},t.deviation=function(t,n,e,r){const x=n&&n.length,o=x?n[0]*e:t.length;let i=Math.abs(C(t,0,o,e));if(x)for(let r=0,x=n.length;r<x;r++){const o=n[r]*e,l=r<x-1?n[r+1]*e:t.length;i-=Math.abs(C(t,o,l,e))}let l=0;for(let n=0;n<r.length;n+=3){const x=r[n]*e,o=r[n+1]*e,i=r[n+2]*e;l+=Math.abs((t[x]-t[i])*(t[o+1]-t[x+1])-(t[x]-t[o])*(t[i+1]-t[x+1]))}if(0===l){let n=0;for(let r=0;r<t.length;r+=e)n=Math.max(n,Math.abs(t[r]),Math.abs(t[r+1]));return Math.abs(i)<=t.length*n*n*Number.EPSILON?0:1}return Math.abs((l-i)/i)},t.flatten=function(t){const n=[],e=[],r=t[0][0].length;let x=0,o=0;for(const i of t){for(const t of i)for(let e=0;e<r;e++)n.push(t[e]);o&&(x+=o,e.push(x)),o=i.length}return{vertices:n,holes:e,dimensions:r}},t.refine=function(t,n,e=2){const r=t,x=r.length;if(x<6)return;!function(t){(!D||D.length<t)&&(D=new Int32Array(t));(!G||G.length<t)&&(G=new Int32Array(t));(!K||K.length<t)&&(K=new Uint8Array(t));let n=1;for(;n<4*t;)n<<=1;(!H||H.length<n)&&(H=new Int32Array(n),J=new Uint32Array(n));Q=n-1}(x),R++,G.fill(-1,0,x);let o=0;for(let t=0;t<x;t++){const n=r[t],e=r[X(t)],x=n<e?n:e,i=n<e?e:n;let l=(Math.imul(x,2654435761)^Math.imul(i,2246822507))&Q;for(;J[l]===R;){const n=H[l];if(-1!==n){const e=r[n],f=r[X(n)];if(e===x&&f===i||e===i&&f===x){G[t]=n,G[n]=t,H[l]=-1,K[n]=1,D[o++]=n;break}}l=l+1&Q}J[l]!==R&&(H[l]=t,J[l]=R)}for(;o>0;){const t=D[--o];K[t]=0;const x=G[t];if(-1===x)continue;const i=t-t%3,l=x-x%3,f=i+(t+2)%3,u=i+(t+1)%3,c=l+(x+2)%3,y=l+(x+1)%3,s=r[f],a=r[t],h=r[u],p=r[c],v=n[s*e],M=n[s*e+1],d=n[a*e],g=n[a*e+1],m=n[h*e],w=n[h*e+1],Z=n[p*e],b=n[p*e+1];if(!W(v,M,d,g,m,w,Z,b)&&V(v,M,d,g,Z,b)>0&&V(v,M,Z,b,m,w)>0){r[t]=p,r[x]=s;const n=G[c],e=G[f];G[t]=n,-1!==n&&(G[n]=t),G[x]=e,-1!==e&&(G[e]=x),G[f]=c,G[c]=f,-1!==n&&0===K[t]&&(K[t]=1,D[o++]=t),-1!==e&&0===K[x]&&(K[x]=1,D[o++]=x),-1!==G[u]&&0===K[u]&&(K[u]=1,D[o++]=u),-1!==G[y]&&0===K[y]&&(K[y]=1,D[o++]=y)}}},Object.defineProperty(t,"__esModule",{value:!0})})(library);
    return library.default;
  }
}

// Both the camera and the ribbons use the same stations. The chord rests on
// the two banks, never on a DEM sample in the middle of the water. Relief
// scales the chord while the span keeps clearance with terrain switched off.
function bridgeRise(d,t){
  const k=4*t*(1-t);
  return .04+Math.min(3.35,d.length*(d.foot?.046:.039))*k*(.82+.18*k);
}
function bridgeFloor(d,s,level){
  const f=Math.min(1,Math.max(0,s/d.length)),i=Math.min(19,Math.floor(f*20));
  const a=bridgeRise(d,i/20),b=bridgeRise(d,(i+1)/20);
  return level*(d.a+(d.b-d.a)*f)+a+(b-a)*(f*20-i);
}
function cityBridgeMesh(decks,span){
  // One indexed buffer per tile. The two last attributes are the bank
  // chord and the material parameter (lane edge or height above deck).
  const vertices=[],indices=[];
  for(const d of decks){
    const {x,y,dx,dy,length,half,foot,lane}=d;
    const depth=foot?.46:.87;
    function vertex(s,w,h,kind){
      const t=s/length;
      vertices.push(x+(s*dx-w*dy)/span,y+(s*dy+w*dx)/span,bridgeRise(d,t)+h,kind,
        s,w,d.a+(d.b-d.a)*t,kind<3?lane:h);
    }
    function pair(){
      const n=vertices.length/8;
      indices.push(n-4,n-3,n-2,n-2,n-3,n-1);
    }
    function ribbon(w0,z0,w1,z1,kind){
      for(let i=0;i<=20;i++){
        const s=i*length/20;
        vertex(s,w0,z0,kind);vertex(s,w1,z1,kind);
        if(i)pair();
      }
    }
    // Wood, asphalt and tram lanes. The underside is a continuous soffit.
    ribbon(-half,0,half,0,foot?0:d.tram?2:1);
    ribbon(-half,-depth,half,-depth,3);
    for(const side of [-1,1]){
      const w=side*half,e=w-side*.13;
      ribbon(w,-depth,w,0,4);
      ribbon(e-.06,1.14,e+.06,1.14,6);
      ribbon(e-side*.06,1.065,e-side*.06,1.14,6);
      ribbon(e+side*.06,1.065,e+side*.06,1.14,6);
      if(!foot){
        ribbon(side*lane,0,side*lane,.14,7);
        ribbon(side*lane,.14,w,.14,7);
        ribbon(w,0,w,.14,7);
      }
    }
    // Pier caps and tapered shafts. Keep a clear central navigation span.
    function pier(s,bottom,top,a,b,width){
      const start=vertices.length/8;
      for(const [u,w] of [[-1,-1],[-1,1],[1,1],[1,-1],[-1,-1]]){
        vertex(s+u*width,w*a,bottom,8);
        vertex(s+u*width,w*b,top,8);
        if(vertices.length/8>start+2)pair();
      }
      indices.push(start+1,start+3,start+5,start+1,start+5,start+7);
    }
    if(length>=45)for(const t of [.25,.75]){
      pier(t*length,-10,-depth-.32,half*.74,half*.61,foot?.47:.83);
      pier(t*length,-depth-.4,-depth+.06,half*.66,half*.95,foot?.65:1.04);
    }
    // Draw the partially covered bars after the deck and fascia.
    for(const side of [-1,1]){
      const e=side*(half-.13);
      ribbon(e,0,e,1.07,5);
    }
  }
  return {vertices:new Float32Array(vertices),indices:new Uint16Array(indices)};
}

// A walk and a boat can have nearly the same eye height. Pick the deck
// on entry, then keep that surface while looking around on the spot.
function cityBridgeLift(track,tiles,lens,altitude,level,ground){
  for(const t of tiles.values()){
    if(!t.decks||!t.born)continue;
    for(const d of t.decks){
      const x=(lens.x-t.x-d.x)*t.span,y=(lens.y-t.y-d.y)*t.span;
      const s=x*d.dx+y*d.dy,lateral=y*d.dx-x*d.dy,w=Math.abs(lateral);
      const continuing=track.deck===d&&Math.abs(track.s-s)<5&&Math.abs(track.w-lateral)<5;
      if(s<0||s>d.length||w>d.half+(continuing&&track.above?3:0))continue;
      if(!continuing){
        const along=Math.abs(lens.dx*d.dx+lens.dy*d.dy)/Math.hypot(lens.dx,lens.dy);
        track.above=Math.min(s,d.length-s)<1.5||along>.72;
      }
      track.deck=d;track.s=s;track.w=lateral;
      if(!track.above)return 0;
      const curb=d.lane?.14*ease01((w-d.lane+.15)/.3):0;
      const lift=Math.max(0,bridgeFloor(d,s,level)+curb-ground);
      return lift*ease01((10-altitude)/7)*ease01((d.half+3-w)/3);
    }
  }
  track.deck=null;
  return 0;
}
