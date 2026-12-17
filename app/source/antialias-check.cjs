// The optional pass must be harmless before linking, on resize failures,
// and when switching from a direct street link to the world renderer.
const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(__dirname+'/../antialias.js','utf8');
function fixture(main){
  const pass={},day=main?{}:null;
  const state={draws:0,copies:0,redraws:0,deleted:0,sizes:[],textures:new Set(),bound:day,program:main};
  const gl={
    drawingBufferWidth:960,drawingBufferHeight:540,
    isContextLost:()=>false,getParameter:()=>4096,getTexParameter:()=>!state.fail,
    TEXTURE0:33984,TRIANGLES:4,
    activeTexture(unit){assert.equal(unit,gl.TEXTURE0)},
    createTexture(){const tex={};state.textures.add(tex);return tex},
    deleteTexture(tex){assert(state.textures.delete(tex))},
    bindTexture(_,tex){state.bound=tex},
    texStorage2D(_,levels,fmt,w,h){
      assert.equal(levels,1);assert.equal(state.textures.size,1);
      state.sizes.push([w,h]);
    },
    texParameteri(){},
    copyTexSubImage2D(_,level,x,y,sx,sy,w,h){
      assert(state.textures.has(state.bound));
      assert.deepEqual([level,x,y,sx,sy,w,h],[0,0,0,0,0,gl.drawingBufferWidth,gl.drawingBufferHeight]);
      state.copies++;
    },
    useProgram(p){state.program=p},
    drawArrays(...args){
      assert.equal(state.program,pass);
      assert.deepEqual(args,[gl.TRIANGLES,0,3]);state.draws++;
    },
    deleteProgram(p){assert.equal(p,pass);state.deleted++}
  };
  const batch={begin:()=>({shader(){},program:pass}),ready:()=>Promise.resolve()};
  const create=Function('createShaderBatch','renderMapPass','releaseMapProgram',src+';return createAntialias')(
    ()=>batch,g=>g.drawArrays(g.TRIANGLES,0,3),(g,p)=>g.deleteProgram(p));
  const apply=create(gl,main,()=>state.redraws++);
  function draw(){
    apply(day);
    assert.equal(state.bound,day);assert.equal(state.program,main);
    assert.equal(state.draws,state.copies);
  }
  return {state,gl,draw,release:apply.release};
}
(async()=>{
  for(const main of [null,{}]){
    const {state,gl,draw,release}=fixture(main);
    draw();assert.equal(state.draws,0);
    await Promise.resolve();
    assert.equal(state.redraws,1);
    draw();draw();
    gl.drawingBufferWidth=4100;draw();
    gl.drawingBufferWidth=0;draw();
    gl.drawingBufferWidth=640;state.fail=true;draw();draw();
    assert.equal(state.draws,2);
    assert.equal(state.textures.size,0);
    gl.drawingBufferWidth=800;state.fail=false;draw();
    assert.deepEqual(state.sizes,[[960,540],[640,540],[800,540]]);
    assert.equal(state.draws,3);
    release();release();draw();
    assert.equal(state.textures.size,0);
    assert.equal(state.deleted,1);
  }
  const quick=fixture(null);
  quick.release();await Promise.resolve();quick.draw();
  assert.equal(quick.state.redraws,0);assert.equal(quick.state.deleted,1);
  console.log('OK antialias: reuse, resize, allocation failure, state restoration and pending release');
})().catch(error=>{console.error(error);process.exitCode=1});
