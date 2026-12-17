'use strict';
// Observing a point never starts a point-weather request. The map, observer
// and street camera sample one global cloud field, including in file:// mode.
const assert=require('node:assert/strict'),fs=require('node:fs');
const read=name=>fs.readFileSync(__dirname+'/../'+name,'utf8');
const scopes=['index.html','app.js','observer.js','city-draw.js','city-ui.js'];
for(const name of scopes)assert.doesNotMatch(read(name),/open-meteo|local-weather\.js|LocalWeather\.create/i);
for(const name of ['observer.js','city-draw.js'])assert.match(read(name),/meteo\.cloudAt\(/);
const browser={
  innerWidth:1200,navigator:{},location:{search:''},document:{removeEventListener(){}},
  fetch:()=>assert.fail('Location samples must not use the network'),
  setTimeout:()=>assert.fail('Location samples must not schedule requests')
};
const create=Function(...Object.keys(browser),read('meteorology.js')+';return createMeteo')(...Object.values(browser));
const desktop=create(()=>{}),mobile=create(()=>{}),time=Date.UTC(2026,11,17,0);
for(const [lat,lon] of [[50.45,30.52],[0,-180],[90,90],[-90,180]]){
  const sample=desktop.cloudAt(lat,lon,time);
  assert.deepEqual(sample,mobile.cloudAt(lat,lon,time));
  assert.equal(sample.time,null);
  assert(sample.cloud>=0&&sample.cloud<=100);
  assert(Number.isFinite(sample.wind)&&Number.isFinite(sample.direction));
}
assert.deepEqual(desktop.cloudAt(0,180,time),desktop.cloudAt(0,-180,time));
desktop.dispose();mobile.dispose();
console.log('OK — shared local cloud samples, no point queries');
