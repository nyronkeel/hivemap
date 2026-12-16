'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const Astronomy=require('../vendor/astronomy.js');
const source=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const {Sky,Drive}=Function('Astronomy','const RAD=Math.PI/180;'+['observer-math','sky','drive'].map(source).join('\n')+';return {Sky,Drive:OrlojDrive}')(Astronomy);
const near=(x,y)=>assert(Math.abs(x-y)<1e-6,[x,y]);
near(1/(1-Drive.early),379/13);near(1/(1-Drive.corrected),29.532293);
near(57/(2*Drive.corrected),29.498868);
const turns=t=>t-Math.floor(t);
for(const year of [1410,1570,1856,1866,1900,2026,2100]){
  const start=Date.UTC(year,1,16,12),zero=Drive.align(start);
  const event=Sky.events(year)[0];
  assert.equal(Sky.season(event-1,36),'Winter');assert.equal(Sky.season(event,36),'Spring');
  assert.equal(Sky.season(event,-36),'Autumn');
  for(const fixed of [true,false]){
    let prev=zero.phase;
    for(let i=0;i<380;i++){
      const s=Drive.advance(zero,start+86400000*i,14,fixed);
      assert(s.lst>=0&&s.lst<360&&s.phase>=0&&s.phase<1);
      if(!i){near(s.moon,zero.moon);near(s.sun,zero.sun);near(s.phase,zero.phase)}
      else assert(turns(s.phase-prev)<.065);
      prev=s.phase;
    }
  }
}
console.log('OK — Orloj drive ratios, 1410–2100, alignment, phases and season boundaries');
