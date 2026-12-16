'use strict';
// Static J2000 chart for the observing tools. The fictional lights
// suspended inside the central cell have a separate, random distribution.
const Starlight=(()=>{
  const list=StarCatalog.stars,byHip=new Map();
  const points=list.map(([hip,ra,dec,mag,bv,name],i)=>{
    const a=ra*RAD,lat=dec*RAD,c=Math.cos(lat),z=Math.sin(lat);
    const u=-Math.sin(a),v=Math.cos(a),r=Math.sin((90-dec)*RAD*.5);
    const energy=clamp(Math.pow(10,-.207*(mag+1.46)),0,1);
    const warmth=clamp(((bv??.5)+.24)/1.95,0,1);
    // The telescope keeps the same pulse for each HIP selection.
    const phase=(Math.imul(hip,2654435761)>>>0)/4294967296;
    const rgb=[Math.round(169+86*Math.min(1,warmth*2.4)),
      Math.round(209+37*Math.sin(warmth*4.2)-23*warmth),
      Math.round(255-125*Math.pow(warmth,1.55))];
    const point={i,hip,ra,dec,mag,name:name && typeof tr==="function"?tr(name):name,x:u*r,y:v*r,X:c*v,Y:-c*u,Z:z,energy,warmth,phase,rgb,color:'rgb('+rgb+')'};
    byHip.set(hip,point);
    return point;
  });
  function dot(ctx,p,x,y,scale=1){
    const k=Math.sqrt(p.energy),r=(.34+1.35*k)*scale;
    if(p.mag<2.6){
      glow(ctx,x,y,r*6,[[0,'rgba('+p.rgb+',.94)'],[.2,'rgba('+p.rgb+',.34)'],[1,'rgba('+p.rgb+',0)']]);
    }
    ctx.globalAlpha=Math.min(1,.32+k*1.6);ctx.fillStyle=p.color;
    ctx.beginPath();ctx.arc(x,y,r,0,TAU);ctx.fill();ctx.globalAlpha=1;
  }
  function sky(ctx,w,h){
    const r=Math.hypot(w,h)*.5;
    for(const p of points){
      const x=w/2+p.x*r,y=h/2+p.y*r;
      if(x>=-12&&x<w+12&&y>=-12&&y<h+12)dot(ctx,p,x,y);
    }
  }
  // A stereographic eyepiece preserves local angles at any selected star.
  function aim(p,center){
    const a=center.ra*RAD,lat=center.dec*RAD,s=Math.sin(a),c=Math.cos(a);
    const along=p.X*c+p.Y*s;
    const depth=along*Math.cos(lat)+p.Z*Math.sin(lat);
    if(depth<-.04)return null;
    return [(p.X*s-p.Y*c)/(1+depth),(along*Math.sin(lat)-p.Z*Math.cos(lat))/(1+depth)];
  }
  return {points,byHip,dot,sky,aim};
})();
