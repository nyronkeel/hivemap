'use strict';

// One renderer per drawing surface, shared by street links and the full map.
// The camera for a screen pass covers one triangle. The shaders reconstruct
// world rays from the shared flight pose, including its off-axis projection.
const mapEngines=new WeakMap();
function mapContext(canvas){
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:false,depth:true,
    premultipliedAlpha:false,desynchronized:false,preserveDrawingBuffer:false});
  if(!gl||mapEngines.has(gl))return gl;
  const renderer=new THREE.WebGLRenderer({canvas,context:gl,alpha:true,premultipliedAlpha:false});
  // createShaderBatch checks LINK_STATUS before use and collects the
  // logs on failure. Three's duplicate read on first draw can block on
  // unrelated work queued since the link completed.
  renderer.debug.checkShaderErrors=false;
  renderer.autoClear=false;
  renderer.sortObjects=false;
  renderer.resetState();
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const triangle=new THREE.BufferGeometry();
  triangle.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const mesh=new THREE.Mesh(triangle,null),points=new THREE.Points(triangle,null);
  mesh.frustumCulled=points.frustumCulled=false;
  points.visible=false;
  scene.add(mesh,points);
  mapEngines.set(gl,{renderer,scene,camera,triangle,mesh,points,materials:new Map()});
  return gl;
}
// Detach Three's restoration listener when abandoning a lost canvas. Its
// native programs cannot be shared with the replacement context.
function retireMapContext(canvas){
  mapEngines.get(canvas.getContext('webgl2'))?.renderer.dispose();
}

// Immutable geometry is rebuilt on context recovery. Keep the CPU view
// until Three actually uploads it, including meshes initially off screen.
function releaseMapArray(){this.array=null}

// At most one unfinished predecessor. Query without a driver wait before
// preparing a new camera pose, uploading tiles or starting any passes.
function mapFrameQueue(gl,draw){
  let pending=null,progress=null,waitForEnd=false;
  function release(){
    if(pending)gl.deleteSync(pending);
    if(progress)gl.deleteSync(progress);
    pending=progress=null;
    waitForEnd=false;
  }
  draw.busy=(interactive=false)=>{
    if(!pending)return false;
    // The marker follows every previous frame in this context. Poll
    // just one fence per refresh and retain the tail for screenshots.
    const partial=interactive&&!waitForEnd&&progress;
    if(gl.clientWaitSync(partial||pending,0,0)===gl.TIMEOUT_EXPIRED)return true;
    if(partial)return false;
    release();
    return false;
  };
  draw.lastFrameReady=()=>{
    waitForEnd=true;
    const fence=pending;
    return ()=>fence!==pending||!draw.busy();
  };
  return {
    finish(marker=null){
      // An explicit snapshot may render outside RAF. A later fence
      // includes every preceding command on this context.
      release();
      pending=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      progress=marker;
      // The end of RAF already submits an interactive WebGL frame.
      if(!activeDraw)gl.flush();
    },
    release
  };
}

// Packed terrain samplers, streamed city batches and the water depth target
// share this context. Reset before selecting any pass-specific framebuffer.
function beginMapFrame(gl,main){
  const {renderer}=mapEngines.get(gl);
  renderer.resetState();
  gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
  gl.useProgram(main);
}
function renderMapMesh(gl,geometry,material,object=mapEngines.get(gl).mesh){
  const {renderer,scene,camera,mesh,points}=mapEngines.get(gl);
  mesh.visible=object===mesh;
  points.visible=object===points;
  object.geometry=geometry;
  object.material=material;
  renderer.render(scene,camera);
  renderer.state.buffers.depth.setTest(false);
  renderer.state.buffers.depth.setFunc(THREE.LessDepth);
  renderer.state.setBlending(THREE.NoBlending);
  renderer.state.disable(gl.CULL_FACE);
  renderer.state.setFlipSided(false);
}
function renderMapPoints(gl,geometry,material){
  renderMapMesh(gl,geometry,material,mapEngines.get(gl).points);
}
// The sector worker already supplies contiguous index ranges in bytes.
// Feed them directly to r187's multi-draw path (which also handles drivers
// without the extension) without copying a second set of terrain indices.
function renderMapBatch(gl,geometry,material,offsets,counts,runs){
  const {mesh}=mapEngines.get(gl);
  mesh.isBatchedMesh=true;
  mesh._colorsTexture=null;
  mesh._multiDrawStarts=offsets;
  mesh._multiDrawCounts=counts;
  mesh._multiDrawCount=runs;
  try{renderMapMesh(gl,geometry,material)}
  finally{
    mesh.isBatchedMesh=false;
    mesh._multiDrawStarts=mesh._multiDrawCounts=null;
  }
}
function renderMapTriangle(gl,material){
  renderMapMesh(gl,mapEngines.get(gl).triangle,material);
}
function renderMapPass(gl,program,weight=1,depth=false){
  const {materials}=mapEngines.get(gl);
  const material=materials.get(program);
  material.depthTest=material.depthWrite=depth;
  material.depthFunc=depth?THREE.AlwaysDepth:THREE.LessDepth;
  material.blending=weight<1?THREE.CustomBlending:THREE.NoBlending;
  if(weight<1){
    material.blendSrc=THREE.ConstantAlphaFactor;
    material.blendDst=THREE.OneMinusConstantAlphaFactor;
    material.blendAlpha=weight;
  }
  renderMapTriangle(gl,material);
}
function releaseMapProgram(gl,program){
  const {materials}=mapEngines.get(gl);
  materials.get(program)?.dispose();
  materials.delete(program);
}

// Submit materials before querying uniforms. A checkpoint waits for work
// already submitted, but defers all initializers until the batch is ready.
// Failed links release the whole batch, including previous groups.
function createShaderBatch(gl){
  const {renderer,scene,camera,mesh,triangle,materials}=mapEngines.get(gl);
  const parallel=gl.getExtension('KHR_parallel_shader_compile');
  const jobs=[],initializers=[];
  let promise;
  function begin(name,options={}){
    if(promise)throw Error('Shader batch already submitted');
    const job={name,shader};
    jobs.push(job);
    function shader(type,source){
      if(promise||job.material)throw Error('Shader already submitted');
      const code=source.replace(/^#version 300 es\s*/,'');
      if(type===gl.VERTEX_SHADER)job.vertexShader=code;
      else job.fragmentShader=code;
      if(!job.vertexShader||!job.fragmentShader)return;
      const material=new THREE.RawShaderMaterial({
        name:name.replace(/\W/g,'_'),glslVersion:THREE.GLSL3,
        vertexShader:job.vertexShader,fragmentShader:job.fragmentShader,
        depthTest:false,depthWrite:false,blending:THREE.NoBlending,
        side:THREE.DoubleSide,forceSinglePass:true,toneMapped:false,...options
      });
      // A street preview can finish linking after expansion has started.
      // Its disposal must never remove the new scene's program or uniforms.
      material.customProgramCacheKey=()=>String(material.id);
      mesh.visible=true;
      mesh.geometry=triangle;
      mesh.material=job.material=material;
      renderer.compile(mesh,camera,scene);
      // The pinned r187 renderer owns the program. Keep the native handle
      // for fixed texture units, uniform blocks and multi-draw extensions.
      job.program=renderer.properties.get(material).currentProgram.program;
      materials.set(job.program,material);
    }
    return job;
  }
  let linked=0;
  async function link(final=true){
    try{
      gl.flush();
      const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      await pause(0);
      for(;linked<jobs.length;linked++){
        const {name,program}=jobs[linked];
        while(parallel&&!gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)){
          if(gl.isContextLost())throw Error('WebGL context lost during linking');
          await pause(12);
        }
        if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
          const logs=[gl.getProgramInfoLog(program),...(gl.getAttachedShaders(program)||[]).map(s=>gl.getShaderInfoLog(s))];
          throw Error(name+' '+(logs.filter(Boolean).join('\n')||'WebGL linking failed'));
        }
      }
      if(final)for(const init of initializers)init();
    }catch(error){
      for(const job of jobs)releaseMapProgram(gl,job.program);
      throw error;
    }finally{
      if(final)jobs.length=initializers.length=0;
    }
  }
  function afterLink(init){
    if(promise)throw Error('Shader batch already submitted');
    initializers.push(init);
  }
  return {begin,afterLink,checkpoint:()=>link(false),ready:()=>promise??=link()};
}
