// Optional offline GLSL validation. Requires glslangValidator on PATH.
// Capture the same sources passed to WebGL, including shared shader modules.
const fs=require('node:fs'),{spawnSync}=require('node:child_process');
const read=f=>fs.readFileSync(__dirname+'/../'+f+'.js','utf8');
const Hive=require('../hive.js');
const check={
  begin(name){
    return {shader(stage,input){
      const variants=[input];
      if(['earth','flight','detail','ground'].includes(name))
        variants.push(input.replace('#version 300 es','#version 300 es\n#define LINEAR_GRID'));
      for(const source of variants){
        const r=spawnSync('glslangValidator',['--stdin','-S',stage],{input:source,encoding:'utf8'});
        if(r.error)throw r.error;
        if(r.status)throw Error(name+' '+stage+' '+r.stdout+' '+r.stderr);
        console.log('OK',name,stage,source===input?'':'linear');
      }
    }};
  },afterLink(){}
};
const gl={getExtension:()=>null,getParameter:()=>2048,VERTEX_SHADER:'vert',FRAGMENT_SHADER:'frag'};
Function('gl','batch',read('antialias')+';antialiasProgram(gl,batch)')(gl,check);
Function('gl','batch',read('orloj-tower')+';TownHall.program(gl,batch)')(gl,check);
Function('gl','batch',read('optics')+';const o=batch.begin("optics");o.shader(gl.VERTEX_SHADER,opticsVertex);o.shader(gl.FRAGMENT_SHADER,opticsFragment)')(gl,check);
const earth=read('surface').split('  const small=compact||')[0]+`
  for(const name of ['flight','detail','ground'])terrainProgram(shaders,name);
  vesselProgram(gl,shaders);
}`;
const run=Function('Hive','gl','batch',[
  'const OUTER_RATIO=123/448,createShaderBatch=()=>batch,THREE={},mapContext=()=>gl;',
  ...['scene','glacier','atmosphere','skyvolume','cavern','waves','marine','materials','shore','ground','meadow','street-props','city-draw','optics','ocean','basins','shells','mist'].map(read),
  read('cell-lights'),read('cell-sky'),'createCellLights(gl,null,batch);createSkyPoints(gl,null,batch);createMist(gl,null,batch);',
  read('celestial'),'createLuminaries(gl,null,batch);',
  'meadowProgram(gl,batch);cityProgram(gl,batch);',
  earth,
  'createCavern(gl,null,null,batch);createOcean(gl,null,batch);createBasins(gl,null,batch);createShells(gl,null,null,batch);createChartCaps(gl,null,batch);return createSurface({getContext:()=>gl});'
].join('\n'));
run(Hive,gl,check).catch(e=>{console.error(e);process.exitCode=1});
