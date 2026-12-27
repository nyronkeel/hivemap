'use strict';
// Run with Node. The dictionary must also work in the offline edition.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
const strings=Function(read('translations.js')+';return hiveStrings')();
const names=['ru','uk','fr','de','pl','es','pt'];
// Old browser profiles can still have a language saved by an earlier release.
const load=Function('location','localStorage','document','NodeFilter','hiveStrings',
  read('i18n.js')+';return HiveI18n');
const storage={getItem:()=>'uk',setItem(){this.written=true}};
function openMap(href){
  const location={href,replace(url){this.href=url}};
  const document={documentElement:{},body:{querySelectorAll:()=>[]},createTreeWalker:()=>({nextNode:()=>null})};
  const map=load(location,storage,document,{},strings);
  assert.equal(document.documentElement.lang,map.language);
  return {map,location};
}
for(const base of ['https://example.test/','file:///HiveMap.html']){
  for(const query of ['','?lang=','?lang=unknown'])assert.equal(openMap(base+query).map.language,'en');
  assert.equal(openMap(base+'?lang=UK-UA').map.language,'uk');
  const start=base+'?canvas=1#hive';
  let page=openMap(start);
  for(const code of [...names,'en']){
    page.map.change(code);
    assert.equal(page.location.href,base+'?canvas=1&lang='+code+'#hive');
    page=openMap(page.location.href);
    assert.equal(page.map.language,code);
  }
  assert.equal(openMap(start).map.language,'en');
}
assert(!storage.written);
for(const [key,row] of Object.entries(strings)){
  assert.equal(row.length,names.length,key);
  row.forEach((value,i)=>{
    assert(value.trim()&&!/[<>]/.test(value),names[i]+' '+key);
  });
}
for(const file of fs.readdirSync(root).filter(name=>name.endsWith('.js')&&fs.statSync(path.join(root,name)).size<350000)){
  for(const [,quote,key] of read(file).matchAll(/\b(?:tr|translate|sceneText|legendsText|citiesText|meteorologyText|skyText)\((["'])(.*?)\1\)/g))
    assert(Object.hasOwn(strings,key),file+' missing '+key);
}
for(const key of ['Support the author','Honeycomb Earth Map','Interface language','View licenses'])
  assert(Object.hasOwn(strings,key),key);
console.log('OK — English and '+names.length+' translations for '+Object.keys(strings).length+' labels');
