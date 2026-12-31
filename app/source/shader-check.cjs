// Optional offline GLSL validation. Requires glslangValidator on PATH.
// Capture the same sources passed to WebGL, including shared shader modules.
const fs=require('node:fs'),{spawnSync}=require('node:child_process');
const read=f=>fs.readFileSync(__dirname+'/../'+f+'.js','utf8');
const Hive=require('../hive.js');
const terrainRanges=['flight','inland','detail','center','ground'];
const surveys=new Set();
const check={
  begin(name){
    return {shader(stage,input){
      if(stage==='frag'&&name==='earth'){
        if(!/^#define SURVEY_PASS$/m.test(input))throw Error('Missing survey shader');
        surveys.add(/^#define SURVEY_RAY$/m.test(input));
      }
      if(stage==='frag'&&name==='inner_survey'&&
        (!/^#define SURVEY_PASS$/m.test(input)||!/^#define INNER_FLIGHT$/m.test(input)))
        throw Error('Missing survey interior');
      if(stage==='frag'&&(name==='flight'||name==='inland')){
        if(!/^#define TRANSIT_PASS$/m.test(input)||/^#define INNER_FLIGHT$/m.test(input)!==(name==='inland'))
          throw Error('Wrong flight shader for '+name);
      }
      // A missing sector define would silently validate the full detail pass twice.
      if(stage==='frag'&&name==='center'&&!/^#define CENTER_PASS$/m.test(input))
        throw Error('Missing central terrain sector');
      // Exercise both WebGL 2 distance attachments, including the fallback
      // used without EXT_color_buffer_float. Validate both grid variants.
      const variants=[input];
      if(/^#define PACKED_AIR$/m.test(input))variants.push(input.replace('#define PACKED_AIR',''));
      if(stage==='frag'&&(name==='plain_center'||name==='plain_march')&&
        (!/^#define PLAIN_TERRAIN$/m.test(input)||
          !(name==='plain_center'?/^#define READ_MARCH$/m:/^#define WRITE_MARCH$/m).test(input)))
        throw Error('Missing interior specialization '+name);
      if(terrainRanges.includes(name)||['earth','inner_survey','resolve','march','plain_march','plain_center'].includes(name))
        variants.push(...variants.map(s=>s.replace('#version 300 es','#version 300 es\n#define LINEAR_GRID')));
      for(const source of variants){
        const r=spawnSync('glslangValidator',['--stdin','-S',stage],{input:source,encoding:'utf8'});
        if(r.error)throw r.error;
        if(r.status)throw Error(name+' '+stage+' '+r.stdout+' '+r.stderr);
        console.log('OK',name,stage,/^#define PACKED_AIR$/m.test(source)?'packed':'',
          /^#define LINEAR_GRID$/m.test(source)?'linear':'');
      }
    }};
  },afterLink(){}
};
const gl={getExtension:()=>null,getParameter:()=>2048,VERTEX_SHADER:'vert',FRAGMENT_SHADER:'frag'};
Function('gl','batch',read('antialias')+';antialiasProgram(gl,batch)')(gl,check);
Function('gl','batch',read('orloj-tower')+';TownHall.program(gl,batch)')(gl,check);
Function('gl','batch',read('optics')+';const o=batch.begin("optics");o.shader(gl.VERTEX_SHADER,opticsVertex);o.shader(gl.FRAGMENT_SHADER,opticsFragment)')(gl,check);
const earth=read('surface').split('  const small=compact||')[0]+`
  // The second context only needs the alternate survey shader.
  if(sharedMarch)return;
  for(const name of terrainRanges){
    terrainProgram(shaders,name);
    terrainProgram(shaders,name,true);
    terrainProgram(shaders,name,true,true);
  }
  terrainProgram(shaders,'march');
  terrainProgram(shaders,'plain_march');
  terrainProgram(shaders,'plain_center',true,true);
  terrainProgram(shaders,'inner_survey');
  terrainProgram(shaders,'resolve');
  vesselProgram(gl,shaders);
}`;
const run=Function('Hive','gl','batch','terrainRanges',[
  'const OUTER_RATIO=123/448,createShaderBatch=()=>batch,THREE={},mapContext=c=>c.getContext("webgl2");',
  'const innerWidth=391,navigator={deviceMemory:8};',
  ...['scene','glacier','atmosphere','skyvolume','cavern','waves','marine','materials','shore','ground','forest','meadow','street-props','city-draw','optics','ocean','basins','shells','mist'].map(read),
  read('cell-lights'),read('cell-sky'),'createCellLights(gl,null,batch);createSkyPoints(gl,null,batch);createMist(gl,null,batch);',
  read('celestial'),'createLuminaries(gl,null,batch);',
  'meadowProgram(gl,batch);cityProgram(gl,batch);',
  earth,
  'createCavern(gl,null,null,batch);createOcean(gl,null,batch);createBasins(gl,null,batch);createShells(gl,null,{},batch);',
  'const mobile={...gl,getExtension:key=>key==="EXT_color_buffer_float"};',
  'return createSurface({getContext:()=>gl}).then(()=>createSurface({getContext:()=>mobile}));'
].join('\n'));
run(Hive,gl,check,terrainRanges).then(()=>{
  if(surveys.size!==2)throw Error('Expected survey shaders with and without shared rays');
}).catch(e=>{console.error(e);process.exitCode=1});
