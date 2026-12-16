'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname,'../catalog.js'),'utf8');
const {stars,lines} = Function(source+';return StarCatalog')();
const index = new Map(stars.map(row=>[row[0],row]));
assert.equal(index.size,stars.length);
assert.equal(stars.length,2565);
assert.equal(stars.filter(s=>s[5]).length,62);
assert.equal(stars.filter(s=>s[3]<=5.4).length,2557);
for(const [i,row] of stars.entries()){
  const [hip,ra,dec,mag,bv] = row;
  assert(Number.isInteger(hip) && hip>0);
  assert(ra>=0 && ra<360 && Math.abs(dec)<=90);
  assert(Number.isFinite(mag) && Number.isFinite(bv));
  assert(i===0 || mag>=stars[i-1][3]);
}
const key=(a,b)=>a<b?a+'/'+b:b+'/'+a;
const segments=new Set();
for(let i=0;i<lines.length;i+=2){
  const a=lines[i],b=lines[i+1];
  assert(index.has(a)&&index.has(b)&&a!==b);
  assert(!segments.has(key(a,b)));
  segments.add(key(a,b));
}
assert.equal(segments.size,743);
for(const [hip,ra,dec] of [[32349,101.2872,-16.7161],[11767,37.9545,89.2641],[91262,279.2347,38.7837],[60718,186.65,-63.10]]){
  const star=index.get(hip);
  assert(Math.abs(star[1]-ra)<.01 && Math.abs(star[2]-dec)<.01);
}
for(const chain of [[25930,26311,26727],[746,3179,4427,6686,8886],[54061,53910,58001,59774,62956,65378,67301]]){
  for(let i=1;i<chain.length;i++)assert(segments.has(key(chain[i-1],chain[i])),'Missing '+chain[i-1]+' → '+chain[i]);
}
console.log('OK — 2,565 XHIP entries, 743 distinct edges, 62 names, Orion belt, Cassiopeia and Big Dipper');
