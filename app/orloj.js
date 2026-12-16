'use strict';
// South-centred projection of a Prague-type astrolabe. All radii are
// expressed as a fraction of the brass bezel. Noon points straight up.
const Orloj=(()=>{
  const pi=Math.PI,tau=2*pi,d=pi/180,edge=.747;
  const roman='XII I II III IIII V VI VII VIII IX X XI'.split(' ');
  const signs='♈♉♊♋♌♍♎♏♐♑♒♓';
  const polar=(a,r)=>[r*Math.sin(a),-r*Math.cos(a)];
  function geometry({time,lat,lon,sky,frame,mechanical=false}){
    const ob=(23.439291-.013004*(time-Date.UTC(2000,0,1,12))/3155760000000)*d;
    const lst=frame.lst*d,phi=lat*d;
    const eq=edge/Math.tan(pi/4+ob/2);
    const radius=dec=>eq*Math.tan(pi/4+dec/2);
    const z=polar(lst-pi/2,eq*Math.tan(ob)),zr=eq/Math.cos(ob);
    function body(p){
      const ha=(lon-p.lon)*d;
      const dec=mechanical?Math.atan(Math.tan(ob)*Math.sin(lst-ha)):p.lat*d;
      const r=radius(dec);
      return {ha,dec,r,xy:polar(ha,r)};
    }
    // Project true ecliptic longitude rather than dividing the ring into
    // twelve equal angles. Projected five-degree marks are also unequal.
    function angle(lambda){
      const ra=Math.atan2(Math.sin(lambda)*Math.cos(ob),Math.cos(lambda));
      const dec=Math.asin(Math.sin(ob)*Math.sin(lambda));
      const [x,y]=polar(lst-ra,radius(dec));
      return Math.atan2(x-z[0],z[1]-y);
    }
    const sun=body(sky.sun),moon=body(sky.moon);
    const limit=-Math.tan(phi)*Math.tan(sun.dec);
    const sunset=Math.abs(limit)<=1?Math.acos(limit):null;
    // sin(altitude)=(sin(phi)*(r²-eq²)-2*y*eq*cos(phi))/(r²+eq²).
    // At the equator the horizon is a line. Across the equator the visible
    // half changes from the outside of its circle to the inside.
    function altitude(h){
      const k=Math.sin(h),s=Math.sin(phi),c=Math.cos(phi);
      if(Math.abs(s-k)<.0001)return {line:-(s+k)*eq/(2*c)};
      return {y:eq*c/(s-k),r:eq*Math.cos(h)/Math.abs(s-k),outside:s<k};
    }
    return {eq,ob,phi,lst,z,zr,angle,radius,altitude,sun,moon,sunset};
  }
  let stars;
  function paint(ctx,o){
    const {x,y,r,sky}=o,g=geometry(o);
    const {eq,ob,phi,lst,z,zr,sun,moon}=g;
    const tiny=r<192;
    ctx.save();ctx.translate(x,y);ctx.scale(r,r);
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
    const brass=ctx.createLinearGradient(-.62,-.82,.47,.86);
    ['#916132','#f6d692','#b88642','#ffdf94','#95602a','#ecc178'].forEach((c,i)=>brass.addColorStop(i/5,c));
    const ink='#161821',gold='#eac27d',cream='#ffe6a9';
    function stroke(c,w){ctx.strokeStyle=c;ctx.lineWidth=w;ctx.stroke()}
    function fill(c){ctx.fillStyle=c;ctx.fill()}
    function disk(r,c,w=0,s=brass,x=0,y=0){
      ctx.beginPath();ctx.arc(x,y,r,0,tau);
      if(c)fill(c);if(w)stroke(s,w);
    }
    function line(x1,y1,x2,y2,c,w){
      ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);stroke(c,w);
    }
    function mark(a,r1,r2,c,w){line(...polar(a,r1),...polar(a,r2),c,w)}
    function around(text,a,rad,font,color,face='Georgia, "DejaVu Serif", serif'){
      ctx.save();ctx.rotate(a);ctx.translate(0,-rad);
      if(Math.cos(a)<-.05)ctx.rotate(pi);
      ctx.font='bold '+font*1000+'px '+face;
      ctx.scale(.001,.001);ctx.fillStyle=color;ctx.fillText(text,0,0);ctx.restore();
    }
    // Czech hours run from sunset to sunset. A plain graduated bezel
    // replaces the sunset numerals during polar day and polar night.
    disk(.995,ink,.01);disk(.978,null,.004);
    disk(.877,'#24232a',.009);disk(.861,null,.0025);
    for(let i=0;i<24;i++){
      const a=i*pi/12;
      if(g.sunset!==null){
        const old=g.sunset+a;
        around(String(i||24),old,.926,tiny?.064:.055,cream);
        disk(.0064,brass,0,null,...polar(old+pi/24,.923));
      }
      around(roman[i%12],a,.813,tiny?.058:.052,gold);
      for(let j=0;j<4;j++)mark(a+(j-2)*pi/48,.747,j===2?.778:.762,brass,j===2?.005:.003);
    }
    // Day, twilight and astronomical night occupy exact level sets on
    // the rotating sky, independent of the current positions of the hands.
    const enamel=ctx.createLinearGradient(0,-edge,0,.4);
    enamel.addColorStop(0,'#1c5970');enamel.addColorStop(.65,'#498b9a');enamel.addColorStop(1,'#93b7ad');
    disk(edge,enamel);ctx.save();ctx.clip();
    function shade(h,color,outline){
      const a=g.altitude(h);
      ctx.beginPath();
      if(a.line!=null)ctx.rect(-1,a.line,2,2);
      else{
        ctx.arc(0,a.y,a.r,0,tau);
        if(a.outside)ctx.rect(-1,-1,2,2);
      }
      ctx.fillStyle=color;ctx.fill('evenodd');stroke(outline,.006);
    }
    shade(0,'#994830',cream);
    shade(-18*d,'#11192a','#ce965b');
    // Unequal daylight hours. Skip the declinations with no sunrise.
    for(let i=1;i<12;i++){
      ctx.beginPath();
      for(let j=0;j<=48;j++){
        const delta=ob*(j/24-1),k=-Math.tan(phi)*Math.tan(delta);
        if(Math.abs(k)<=1)ctx.lineTo(...polar((i/6-1)*Math.acos(k),g.radius(delta)));
      }
      stroke('#f5d490ab',i===6?.004:.0024);
    }
    for(const rad of [eq,g.radius(-ob)])disk(rad,null,.0045,gold);
    // Bright stars are attached to the sidereal ring. Precess their J2000
    // vectors via the observer frame before converting back to the dial.
    if(typeof Starlight!=='undefined'){
      stars??=Starlight.points.filter(p=>p.mag<2.1);
      const sp=Math.sin(phi),cp=Math.cos(phi);
      for(const p of stars){
        let ha=lst-p.ra*d,dec=p.dec*d;
        if(o.frame.at&&!o.mechanical){
          const b=o.frame.at(p);
          dec=Math.asin(Math.min(1,Math.max(-1,b.north*cp+b.up*sp)));
          ha=Math.atan2(-b.east,b.up*cp-b.north*sp);
        }
        if(dec>ob)continue;
        const [u,v]=polar(ha,g.radius(dec));
        disk((2.8-p.mag)*.0024+.0026,cream,.0018,ink,u,v);
      }
    }
    ctx.restore();disk(edge,null,.009);
    // Eccentric zodiac with alternating five-degree painted divisions.
    ctx.save();ctx.translate(...z);
    disk(zr-.056,null,.108,'#131622');
    disk(zr-.104,null,.005);disk(zr,null,.005);
    for(let i=0;i<72;i++){
      const a=g.angle(i*5*d),b=g.angle((i+1)*5*d);
      ctx.beginPath();ctx.arc(0,0,zr-.01,a,b,true);
      stroke(i%2?'#e6cc98':'#a13627',.012);
      if(i%6===0){
        mark(a,zr-.103,zr,gold,.004);
        around(signs[i/6],g.angle((i*5+15)*d),zr-.059,tiny?.075:.068,cream,'"DejaVu Sans", "Segoe UI Symbol", sans-serif');
      }
    }
    ctx.restore();
    // The short sidereal pointer follows the vernal equinox.
    function rays(n,outer,inner,c,border,w){
      ctx.beginPath();
      for(let i=0;i<n*2;i++)ctx.lineTo(...polar(i*pi/n,i%2?inner:outer));
      ctx.closePath();fill(c);stroke(border,w);
    }
    ctx.save();ctx.rotate(lst);
    line(0,-eq,0,-.705,brass,.009);ctx.translate(0,-.71);
    rays(8,.037,.014,cream,ink,.003);ctx.restore();
    ctx.save();ctx.rotate(moon.ha);
    line(0,.115,0,-moon.r,ink,.023);line(0,.115,0,-moon.r,'#acc4ca',.008);
    ctx.restore();
    ctx.save();ctx.rotate(sun.ha);
    line(0,.137,0,-.899,ink,.03);line(0,.137,0,-.899,brass,.013);
    // A pointing hand, cuff and counterweight on the solar shaft.
    disk(.031,brass,.005,ink,0,.136);disk(.014,ink,0,null,0,.136);
    ctx.beginPath();ctx.moveTo(-.023,-.876);
    for(const xy of [[-.028,-.908],[-.016,-.927],[-.011,-.97],[.001,-.972],[.006,-.934],[.024,-.928],[.031,-.906],[.02,-.876]])ctx.lineTo(...xy);
    ctx.closePath();fill(brass);stroke(ink,.004);
    line(-.029,-.877,.026,-.877,cream,.01);ctx.restore();
    function metal(x,y,r,stops){
      const gradient=ctx.createRadialGradient(x-.32*r,y-.38*r,.05*r,x,y,r);
      stops.forEach((s,i)=>gradient.addColorStop(i/(stops.length-1),s));return gradient;
    }
    ctx.save();ctx.translate(...sun.xy);
    rays(16,.083,.05,brass,'#49230f',.004);
    disk(.051,metal(0,0,.051,['#ffffc6','#ffc148','#af5111']),.004,cream);
    ctx.restore();
    ctx.save();ctx.translate(...moon.xy);
    const m=.052,phase=sky.phase*tau;
    disk(m,'#101427',.005,'#e3cf9b');
    // Signed terminator ellipse. Draw the illuminated limb from the
    // upper cusp to the lower cusp and close it along the terminator.
    ctx.beginPath();
    const side=sky.phase<=.5?1:-1;
    ctx.arc(0,0,m,-pi/2,pi/2,side<0);
    for(let j=0;j<=24;j++){
      const a=pi*j/24;
      ctx.lineTo(side*m*Math.cos(phase)*Math.sin(a),m*Math.cos(a));
    }
    fill(metal(0,0,m,['#fffef1','#d5dfe6','#8193ae']));ctx.restore();
    disk(.051,ink,.006);disk(.034,metal(0,0,.034,['#fff8c7','#e4aa59','#623516']));
    disk(.01,ink);ctx.restore();
  }
  return {paint,geometry};
})();
