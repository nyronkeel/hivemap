'use strict';

// A batch belongs to one WebGL context. Submit all stages and programs before
// asking the driver about any of them. Uniform lookups would also force a wait.
function createShaderBatch(gl){
  const parallel=gl.getExtension('KHR_parallel_shader_compile');
  const stages=new Map(),jobs=[],initializers=[];
  let promise;

  function release(failed){
    for(const {program,parts} of jobs){
      if(failed)gl.deleteProgram(program);
      else for(const stage of parts)gl.detachShader(program,stage);
    }
    for(const stage of stages.values())gl.deleteShader(stage);
    stages.clear();
    jobs.length=initializers.length=0;
  }

  function begin(name){
    if(promise)throw Error('Shader batch already submitted');
    const program=gl.createProgram(),parts=[];
    if(!program){release(true);throw Error(name+': cannot create WebGL program')}
    jobs.push({name,program,parts});
    function shader(type,source){
      if(promise)throw Error('Shader batch already submitted');
      // Screen-space passes can share exactly the same vertex stage.
      const key=type+'\n'+source;
      let stage=stages.get(key);
      if(!stage){
        stage=gl.createShader(type);
        if(!stage){release(true);throw Error(name+': cannot create shader')}
        stages.set(key,stage);
        gl.shaderSource(stage,source);
        gl.compileShader(stage);
      }
      gl.attachShader(program,stage);
      parts.push(stage);
    }
    return {program,shader};
  }

  async function link(){
    let failed=true;
    try{
      for(const {program} of jobs)gl.linkProgram(program);
      gl.flush();
      // Yield even on the synchronous fallback, giving decoding and the
      // geometry worker a chance to start before a blocking LINK_STATUS.
      const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      await pause(0);
      if(parallel){
        for(const {program} of jobs){
          while(!gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)){
            if(gl.isContextLost())throw Error('WebGL context lost during linking');
            await pause(12);
          }
        }
      }
      for(const {name,program,parts} of jobs){
        if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
          const logs=[gl.getProgramInfoLog(program),...parts.map(stage=>gl.getShaderInfoLog(stage))];
          throw Error(name+': '+(logs.filter(Boolean).join('\n')||'WebGL linking failed'));
        }
      }
      for(const init of initializers)init();
      failed=false;
    }finally{
      release(failed);
    }
  }

  function afterLink(init){
    if(promise)throw Error('Shader batch already submitted');
    initializers.push(init);
  }
  return {begin,afterLink,ready:()=>promise??=link()};
}
