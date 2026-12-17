// Run only when changing the pinned renderer or its imports. No runtime CDN.
const fs=require('node:fs'),path=require('node:path');
const esbuild=require('esbuild');
const root=path.dirname(require.resolve('three'))+'/..';
const {version}=require(root+'/package.json');
if(version!=='0.187.0'||esbuild.version!=='0.25.12')throw Error('Use three@0.187.0 and esbuild@0.25.12');
const {outputFiles}=esbuild.buildSync({
  entryPoints:[__dirname+'/three-entry.mjs'],bundle:true,format:'iife',globalName:'THREE',
  target:'es2020',supported:{'template-literal':false},minify:true,legalComments:'none',write:false,
  nodePaths:[path.dirname(path.resolve(root))]
});
const license=fs.readFileSync(root+'/LICENSE','utf8');
fs.writeFileSync(__dirname+'/../vendor/three.js','/*! Three.js '+version+'\n'+license+'*/\n'+outputFiles[0].text);
