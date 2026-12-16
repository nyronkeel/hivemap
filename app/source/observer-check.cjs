'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name+'.js'),'utf8');
const A=require('../vendor/astronomy.js');
const {frame,Sky,stars}=Function('Astronomy',['scene','catalog','starlight','sky','observer-math'].map(read).join('\n')+
  '\nreturn {frame:ObserverMath.frame,Sky,stars:Starlight.points}')(A);
const near=(a,b,eps=1e-9)=>assert(Math.abs(a-b)<eps,a+' != '+b);
const mjd=x=>(x-40587)*86400000;

// Independent IAU 2006 reference values from ERFA t_gmst06 and t_bp06.
// On the equator at LST=0 the local (up,east,north) axes equal (X,Y,Z) of date.
near(frame(0,0,mjd(53736)).lst*Math.PI/180,1.7541749718700912,1e-12);
const ref=mjd(50123.9999),local=frame(0,-frame(0,0,ref).lst,ref,false);
for(const [X,Y,Z,x,y,z] of [
  [1,0,0,.999999550486496,-.000869611256051,-.000377892933556],
  [0,1,0,.000869611257886,.999999621888046,-.000000159455404],
  [0,0,1,.000377892929334,-.000000169164617,.999999928598450]
]){
  const p=local.at({X,Y,Z});
  near(p.up,x,1e-11);near(p.east,y,1e-11);near(p.north,z,1e-11);
}

const date=Date.UTC(2026,11,15,21,15),plain=frame(0,0,date,false),air=frame(0,0,date);
near(plain.ofDate(plain.lst,0).alt,90);
near(plain.ofDate(plain.lst+90,0).az,90);
near(plain.ofDate(plain.lst-90,0).az,270);
near(plain.ofDate(plain.lst,90).az,0);
near(plain.ofDate(plain.lst,-90).az,180);
near(frame(0,90,date,false).ofDate(plain.lst,0).az,270);
near(air.ofDate(air.lst+90,0).alt,.48303,1e-5);
near(frame(0,0,date,.5).ofDate(air.lst+90,0).alt,.48303*.5,1e-5);
assert(air.ofDate(air.lst+90.5,0).alt>0);
assert(air.ofDate(air.lst+90.7,0).alt<0);
near(air.ofDate(air.lst,0).alt,90);
const sky=Sky.at(date),out={};
for(const [lat,lon] of [[50.45,30.52],[-33.87,151.21],[0,-180],[90,0],[-90,180]]){
  const vacuum=frame(lat,lon,date,false),refracted=frame(lat,lon,date);
  for(const name of ['Sun','Moon']){
    const p=vacuum.body(sky[name.toLowerCase()],out);
    const observer=new A.Observer(lat,lon,0),d=new Date(date);
    const eq=A.Equator(name,d,observer,true,true),expected=A.Horizon(d,observer,eq.ra,eq.dec);
    assert.equal(p,out);near(p.az,expected.azimuth,.00001);near(p.alt,expected.altitude,.00001);
  }
  for(const star of stars){
    const a=vacuum.at(star),b=refracted.at(star,out);
    assert.equal(b,out);near(a.az,b.az);near(a.alt,b.trueAlt);
    near(b.east*b.east+b.north*b.north+b.up*b.up,1,1e-12);
    assert(b.az>=0&&b.az<360&&b.alt>=a.alt&&b.alt-a.alt<.65);
  }
}
console.log('OK — GMST06, P03, compass, optical horizon, solar/lunar parallax, '+stars.length+' stars at five sites');
