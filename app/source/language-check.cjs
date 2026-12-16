'use strict';
// Run with Node. The dictionary must also work in the offline edition.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
const strings=Function(read('translations.js')+';return hiveStrings')();
const names=['ru','uk','fr','de','pl','es','pt'];
for(const [key,row] of Object.entries(strings)){
  assert.equal(row.length,names.length,key);
  row.forEach((value,i)=>{
    assert(value.trim()&&!/[<>]/.test(value),names[i]+' '+key);
  });
}
for(const file of fs.readdirSync(root).filter(name=>name.endsWith('.js')&&fs.statSync(path.join(root,name)).size<350000)){
  for(const [,quote,key] of read(file).matchAll(/\b(?:tr|translate|sceneText|legendsText|citiesText|meteorologyText|localweatherText|skyText)\((["'])(.*?)\1\)/g))
    assert(Object.hasOwn(strings,key),file+' missing '+key);
}
for(const key of ['Support the author','Honeycomb Earth Map','Interface language','View licenses'])
  assert(Object.hasOwn(strings,key),key);
console.log('OK — English and '+names.length+' translations for '+Object.keys(strings).length+' labels');
