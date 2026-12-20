'use strict';
// Waterline at z = 0. Metres to starboard, forward and up. Build once per
// hull, then move the whole mesh with the sampled wave height and attitude.
function vesselMesh(kind){
  const ship=kind===1,vertices=[],indices=[];
  const ivory=0xf5f2e7,steel=0xb1c3c9,trim=0x51616a,navy=0x15344a,glass=0x193649;
  const teak=0xb28762,slate=0x6a8189,black=0x132129,orange=0xe85c29;
  const sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const mix=(a,b,t)=>a.map((v,i)=>v+t*(b[i]-v));
  const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
  const unit=a=>{const d=Math.hypot(...a);return a.map(v=>v/d)};
  function vertex(p,n,color){
    vertices.push(...p,...n,(color>>16)/255,(color>>8&255)/255,(color&255)/255);
    return vertices.length/9-1;
  }
  function face(points,color){
    const [a,b,c]=points,n=unit(cross(sub(b,a),sub(c,a)));
    const start=vertices.length/9;
    for(const p of points)vertex(p,n,color);
    for(let i=2;i<points.length;i++)indices.push(start,start+i-1,start+i);
  }
  // Two matching counterclockwise outlines. On a glazed tier, divide the
  // wall itself into panes and frames to avoid overlapping glass at distance.
  function loft(low,high,color,spacing=0){
    for(let i=0;i<low.length;i++){
      const j=(i+1)%low.length,a=low[i],b=low[j],c=high[j],d=high[i];
      if(!spacing){face([a,b,c,d],color);continue}
      const count=Math.max(1,Math.round(Math.hypot(...sub(b,a))/spacing));
      let u=a,v=d;
      for(let k=0;k<count;k++){
        const t=(k+1)/count,l=mix(a,b,t),r=mix(d,c,t);
        const l1=mix(u,l,.1),r1=mix(v,r,.1);
        face([u,l1,r1,v],color);
        face([l1,l,r,r1],k%3?glass:0x26485a);
        u=l;v=r;
      }
    }
  }
  function solid(low,high,color,top=color){
    loft(low,high,color);
    face(low.slice().reverse(),color);
    face(high,top);
  }
  function plan(z,w,a,b,cut=0,x=0){
    const l=x-w,r=x+w;
    return cut?[[l+cut,a,z],[r-cut,a,z],[r,a+cut,z],[r,b-cut,z],
      [r-cut,b,z],[l+cut,b,z],[l,b-cut,z],[l,a+cut,z]]:
      [[l,a,z],[r,a,z],[r,b,z],[l,b,z]];
  }
  function block(z,h,w,a,b,color,cut=0,x=0){
    solid(plan(z,w,a,b,cut,x),plan(z+h,w,a,b,cut,x),color);
  }
  function bar(a,b,width,color=steel){
    const n=unit(sub(b,a)),u=unit(cross(n,Math.abs(n[2])>.9?[1,0,0]:[0,0,1])),v=cross(n,u);
    const ring=p=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>
      p.map((d,i)=>d+width*.5*(u[i]*x+v[i]*y)));
    solid(ring(a),ring(b),color);
  }
  function rail(path,height,width){
    let prev,mid;
    for(const p of path){
      const top=[p[0],p[1],p[2]+height];
      bar(p,top,width);
      if(prev){
        bar(prev,top,width,ivory);
        if(ship)bar(mid,mix(p,top,.5),width*.7);
      }
      if(ship)mid=mix(p,top,.5);
      prev=top;
    }
  }

  // Longitudinal stations give y, half beam, sheer, draft and stem rake.
  // Below the boot stripe the hull narrows into a V with a short flat keel.
  const stations=ship?[
    [-21,3.2,2.95,1.34,0],[-20,3.96,2.92,1.72,0],[-17,4.36,2.89,2.16,0],
    [-13,4.5,2.86,2.45,0],[0,4.5,2.86,2.45,0],[7,4.48,2.92,2.44,0],
    [11,4.31,3.05,2.37,0],[14,3.91,3.26,2.22,.16],[17,2.87,3.58,1.96,.68],
    [19,1.66,3.88,1.62,1.19],[20.35,.61,4.13,1.24,1.53],[21,.04,4.26,.94,1.72]
  ]:[
    [-5,1.26,.79,.51,0],[-4.67,1.41,.81,.56,0],[-3.4,1.54,.84,.65,0],
    [-1.6,1.6,.86,.75,0],[.5,1.59,.89,.73,0],[1.8,1.51,.94,.67,.05],
    [2.8,1.34,1.03,.59,.19],[3.6,1.04,1.15,.51,.38],[4.3,.6,1.28,.4,.61],
    [5,.022,1.42,.25,.84]
  ];
  const hull=stations.map(([y,w,z,d,r])=>[
    [.04*w,y-r,-d],[.69*w,y-.86*r,-.63*d],[.91*w,y-.6*r,-.09*d],
    [.94*w,y-.51*r,.055*z],[.95*w,y-.48*r,.106*z],[w,y-.06*r,.88*z],
    [w,y-.04*r,.93*z],[.985*w,y,z]
  ]);
  const paint=[0x612832,0x923437,0xa03b35,ivory,ship?navy:0x156173,ship?0xe0aa59:navy,ivory];
  const mirror=([x,y,z])=>[-x,y,z],last=hull.length-1;
  for(let i=0;i<last;i++){
    const a=hull[i][7],b=hull[i+1][7],c=hull[i][0],d=hull[i+1][0];
    face([mirror(a),a,b,mirror(b)],ship?slate:teak);
    face([c,mirror(c),mirror(d),d],paint[0]);
  }
  for(let j=0;j<paint.length;j++){
    const a=hull[0][j],b=hull[0][j+1],c=hull[last][j],d=hull[last][j+1];
    face([mirror(a),a,b,mirror(b)],paint[j]);
    face([c,mirror(c),mirror(d),d],paint[j]);
    // Smooth only fore and aft. Keep the chine, rub rail and keel sharp.
    for(const sign of [-1,1]){
      for(let i=0;i<=last;i++){
        const left=hull[Math.max(0,i-1)],right=hull[Math.min(last,i+1)];
        const l=mix(left[j],left[j+1],.5),r=mix(right[j],right[j+1],.5);
        const p=hull[i][j],q=hull[i][j+1],n=unit(cross(sub(r,l),sub(q,p)));
        const normal=sign>0?n:mirror(n);
        const k=vertex(sign>0?p:mirror(p),normal,paint[j]);
        vertex(sign>0?q:mirror(q),normal,paint[j]);
        if(i)indices.push(...(sign>0?[k-2,k,k+1,k-2,k+1,k-1]:[k-2,k+1,k,k-2,k-1,k+1]));
      }
    }
  }
  // Fit the portlights to the flared sides. The inset glass and its rim
  // share an indexed ring so they stay aligned even on a rolling hull.
  for(let i=2;i<(ship?7:6);i++){
    const a=hull[i],b=hull[i+1],side=sub(b[5],a[5]),up=sub(a[5],a[4]);
    const n=unit(cross(side,up)),u=unit(side),v=cross(n,u);
    const count=Math.max(1,Math.round((b[5][1]-a[5][1])/(ship?2.45:1.55)));
    for(let j=0;j<count;j++){
      const centre=mix(mix(a[4],a[5],.63),mix(b[4],b[5],.63),(j+.5)/count);
      for(const sign of [-1,1]){
        const normal=sign>0?n:mirror(n),k=vertices.length/9;
        const at=(x,y,d)=>centre.map((p,l)=>(l===0?sign:1)*(p+x*u[l]+y*v[l]+d*n[l]));
        vertex(at(0,0,ship?.04:.015),normal,black);
        for(let l=0;l<8;l++){
          const angle=sign*l*Math.PI/4,x=Math.cos(angle)*(ship?.32:.173),y=Math.sin(angle)*(ship?.32:.103);
          vertex(at(.68*x,.68*y,ship?.044:.016),normal,black);
          vertex(at(x,y,ship?.04:.015),normal,steel);
          const p=k+1+2*l,q=k+1+2*((l+1)%8);
          indices.push(k,p,q,p,p+1,q+1,p,q+1,q);
        }
      }
    }
  }
  // Follow the sheer along the side decks, adding stanchions on long spans.
  for(const sign of [-1,1]){
    const path=[];
    for(let i=ship?0:3;i<last;i++){
      const a=hull[i][7],b=hull[i+1][7];
      const count=Math.ceil((b[1]-a[1])/(ship?2.45:1.45));
      for(let j=0;j<count;j++){
        const [x,y,z]=mix(a,b,j/count);
        path.push([sign*(x-(ship?.14:.064)),i?y:y+.09,z]);
      }
    }
    path.push([sign*(ship?.08:.036),hull[last][7][1]-.12,hull[last][7][2]-.02]);
    rail(path,ship?.93:.54,ship?.056:.032);
  }
  // Cabin outlines use a tapered sill, a raked window band and an
  // overhanging cap. The passenger bridge flares out above its wings.
  function cabin(base,sill,lintel,cap,spacing){
    loft(plan(...base),plan(...sill),ivory);
    loft(plan(...sill),plan(...lintel),trim,spacing);
    loft(plan(...lintel),plan(...cap),ivory);
    face(plan(...cap),ivory);
  }
  if(ship){
    rail([[-3,-20.91,2.95],[-1,-20.91,2.95],[1,-20.91,2.95],[3,-20.91,2.95]],.93,.056);
    cabin([2.8,3.53,-17.4,13,.85],[3.84,3.5,-17.2,12.6,.85],
      [5.26,3.44,-17,12.1,.85],[5.66,3.44,-17,12.1,.85],1.66);
    solid(plan(5.58,4.06,-18.95,13.4,1.7),plan(5.93,4.1,-19,13.5,1.7),ivory,teak);
    cabin([5.9,3.2,-11.6,10.5,1],[6.62,3.18,-11.5,10.3,1],
      [8.04,3.1,-11,9.6,1],[8.32,3.1,-11,9.6,1],1.82);
    solid(plan(8.27,3.64,-12,10.5,1.2),plan(8.58,3.65,-12,10.5,1.2),ivory,slate);
    cabin([8.55,3.08,-.9,8.4,1.16],[9.36,3.21,-.9,8.32,1.16],
      [10.67,3.58,-.8,8.94,1.36],[10.78,3.6,-.8,9,1.36],1.4);
    block(10.73,.26,3.82,-1.16,9.4,ivory,1.5);
    // Funnel, twin exhausts, radar mast and foredeck mooring gear.
    const stack=(z,w,y)=>plan(z,w,y-2,y+2,.76);
    loft(stack(8.52,1.84,-5.7),stack(11.45,1.51,-6.58),orange);
    loft(stack(11.45,1.51,-6.58),stack(11.86,1.45,-6.71),ivory);
    solid(stack(11.86,1.45,-6.71),stack(12.49,1.4,-6.9),black);
    bar([0,2,10.92],[0,1.14,15.3],.24,ivory);
    bar([-2.14,1.55,13.2],[2.14,1.55,13.2],.14,ivory);
    block(12.47,.36,1.64,1.68,2.31,steel,.14);
    bar([0,1.14,15.26],[0,1.14,16.9],.077);
    block(3.21,.38,.84,14.4,15.65,navy,.17);
    for(const s of [-1,1]){
      block(12.47,.48,.41,-7.42,-6.38,trim,.24,s*.7);
      bar([s*1.84,1.55,13.22],[s*1.84,1.55,14.29],.065);
      bar([s*1.86,1.7,10.95],[s*1.32,1.5,13.21],.12);
      block(10.98,.19,.16,3.4,3.92,s>0?0x37e1a3:0xff4928,.06,3.54*s);
      // Enclosed rescue boats on the aft promenade.
      block(5.92,.38,.66,-16.22,-13.21,trim,.22,s*2.39);
      solid(plan(6.23,.57,-16.45,-13,.47,s*2.39),plan(6.78,1,-17.32,-12.1,.86,s*2.39),orange);
      solid(plan(6.78,1,-17.32,-12.1,.86,s*2.39),plan(7.46,.63,-16.64,-12.81,.48,s*2.39),0xff9641);
      block(7.43,.09,.43,-15.58,-14.05,ivory,.18,s*2.39);
      rail(Array.from({length:15},(_,j)=>[s*3.94,-17.2+j*2.06,5.93]),.98,.057);
      rail(Array.from({length:10},(_,j)=>[s*3.53,-10.65+j*2.16,8.58]),.94,.054);
      for(const y of [15.14,16.6]){
        block(y<16?3.29:3.49,.47,.29,y-.33,y+.33,trim,.18,s*1.66);
      }
    }
  }else{
    cabin([.78,1.23,-2.61,2.61,.39],[1.39,1.13,-2.52,2.18,.38],
      [2.35,1.01,-2.33,1.24,.31],[2.46,1.04,-2.37,1.27,.31],1.09);
    solid(plan(2.42,1.21,-2.87,1.54,.34),plan(2.6,1.13,-2.79,1.47,.34),ivory);
    block(2.59,.05,.79,-.56,1.16,glass,.18);
    block(2.6,.25,.31,-2.13,-1.5,steel,.17);
    block(2.84,.12,.58,-1.94,-1.67,ivory,.085);
    bar([0,-2.24,2.6],[0,-2.44,3.65],.055);
    block(3.6,.12,.08,-2.51,-2.36,ivory,.04);
    // Cockpit bench and coamings.
    block(.78,.28,1.1,-4.75,-4.14,trim,.1);
    block(1.05,.17,1.12,-4.74,-4.13,ivory,.1);
    block(1.17,.37,1.1,-4.81,-4.63,ivory,.08);
    for(const s of [-1,1]){
      block(.8,.42,.092,-4.74,-2.54,ivory,.05,s*1.27);
      block(2.59,.084,.06,-1.78,-1.44,s>0?0x37e1a3:0xff4928,.04,s*1.026);
    }
  }
  return {vertices:new Float32Array(vertices),indices:new Uint16Array(indices)};
}
