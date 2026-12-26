// The optional pass must be harmless before linking, on resize failures,
// and when switching from a direct street link to the world renderer.
const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(__dirname+'/../antialias.js','utf8');
function fixture(main){
  const pass={},day=main?{}:null;
  const state={draws:0,copies:0,redraws:0,deleted:0,sizes:[],regions:[],checks:0,textures:new Set(),bound:day,program:main};
  const gl={
    drawingBufferWidth:960,drawingBufferHeight:540,
    isContextLost:()=>false,getParameter:()=>4096,getTexParameter(){state.checks++;return !state.fail},
    getUniformLocation(p,name){assert.equal(p,pass);assert.equal(name,'frameUV');return name},
    uniform4f(k,...region){
      assert.equal(state.program,pass);assert.equal(k,'frameUV');
      state.regions.push(region);
    },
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
      const [w,h]=state.sizes.at(-1),x=gl.drawingBufferWidth,y=gl.drawingBufferHeight;
      assert(x<=w&&y<=h&&w*h-x*y<=1000000);
      assert.deepEqual(state.regions.at(-1),[1/w,1/h,(x-.5)/w,(y-.5)/h]);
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
    // Shrink, grow inside the old frame, then return to full resolution.
    gl.drawingBufferWidth=641;gl.drawingBufferHeight=361;draw();draw();
    gl.drawingBufferWidth=800;gl.drawingBufferHeight=450;draw();
    gl.drawingBufferWidth=960;gl.drawingBufferHeight=540;draw();
    assert.equal(state.checks,1);
    assert.equal(state.regions.length,4);
    gl.drawingBufferWidth=4100;draw();
    gl.drawingBufferWidth=0;draw();
    gl.drawingBufferWidth=540;gl.drawingBufferHeight=960;state.fail=true;draw();draw();
    assert.equal(state.checks,2);
    assert.equal(state.draws,6);
    assert.equal(state.textures.size,0);
    // A changed target retries a failed allocation. Drop a large capture
    // target when normal movement resumes even if both dimensions fit.
    gl.drawingBufferWidth=1920;gl.drawingBufferHeight=1080;state.fail=false;draw();
    gl.drawingBufferWidth=640;gl.drawingBufferHeight=360;draw();
    assert.deepEqual(state.sizes,[[960,540],[540,960],[1920,1080],[640,360]]);
    assert.equal(state.draws,8);
    release();release();draw();
    assert.equal(state.textures.size,0);
    assert.equal(state.deleted,1);
  }
  const quick=fixture(null);
  quick.release();await Promise.resolve();quick.draw();
  assert.equal(quick.state.redraws,0);assert.equal(quick.state.deleted,1);
  console.log('OK antialias: reuse, resize, allocation failure, state restoration and pending release');
})().catch(error=>{console.error(error);process.exitCode=1});
