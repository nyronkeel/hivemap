'use strict';
// Optional local Playwright check. Render only the shipped cloud field so
// coastlines and the weather forecast cannot hide a periodic noise tile.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {cloudDeckGLSL,noiseVolume}=Function(fs.readFileSync(__dirname+'/../atmosphere.js','utf8')+
  ';return {cloudDeckGLSL,noiseVolume}')();

async function check(){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const page=await browser.newPage();
    const results=await page.evaluate(({source,volume})=>{
      const c=document.createElement('canvas'),lag=80,n=c.width=c.height=lag*3;
      const gl=c.getContext('webgl2');
      if(!gl)throw Error('Requires WebGL 2');
      const program=gl.createProgram();
      function compile(stage,code){
        const shader=gl.createShader(stage);
        gl.shaderSource(shader,'#version 300 es\n'+code);
        gl.compileShader(shader);
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program,shader);
      }
      compile(gl.VERTEX_SHADER,`void main(){
        gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
      }`);
      compile(gl.FRAGMENT_SHADER,`precision highp float;
        uniform highp sampler3D vaporNoise;
        uniform float phase;
        out vec4 color;
        ${source}
        void main(){
          vec2 uv=gl_FragCoord.xy/${lag}.0;
          vec2 wind=vec2(.0023,-.0017);
          vec3 bank=deckPattern(uv/12.-wind*phase,wind,smoothstep(.03,.97,phase),1.);
          color=vec4(deckCover(.50,bank.x),distantDeck(uv/2.7,phase,720.),
                     deckCover(0.,bank.x),deckCover(1.,bank.x));
        }`);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      gl.bindTexture(gl.TEXTURE_3D,gl.createTexture());
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,32,32,32,0,gl.RGBA,gl.UNSIGNED_BYTE,
        Uint8Array.from(atob(volume),v=>v.charCodeAt(0)));
      const sample=t=>{
        gl.uniform1f(gl.getUniformLocation(program,'phase'),t);
        gl.drawArrays(gl.TRIANGLES,0,3);
        const data=new Uint8Array(4*n*n);
        gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,data);
        if(gl.getError()!==gl.NO_ERROR)throw Error('Cloud rendering failed');
        return data;
      };
      const a=sample(0),b=sample(1),mid=sample(.38);
      return [0,1].map(ch=>{
        let dx=0,dy=0,wrap=0,motion=0;
        for(let y=0;y<n;y++)for(let x=0;x<n;x++){
          const p=4*(y*n+x),i=p+ch;
          if(a[p+2]!==0||a[p+3]!==255)throw Error('Incorrect clear or overcast sky');
          if(x>=lag)dx+=Math.abs(a[i]-a[i-4*lag]);
          if(y>=lag)dy+=Math.abs(a[i]-a[i-4*lag*n]);
          wrap+=Math.abs(a[i]-b[i]);
          motion+=Math.abs(a[i]-mid[i]);
        }
        const pairs=(n-lag)*n;
        return {x:dx/pairs,y:dy/pairs,wrap:wrap/(n*n),motion:motion/(n*n)};
      });
    },{source:cloudDeckGLSL,volume:Buffer.from(noiseVolume()).toString('base64')});
    for(const [i,result] of results.entries()){
      console.log(i?'Outer deck':'Central deck',result);
      assert(Math.min(result.x,result.y)>30,'Repeated cloud tile');
      assert(result.wrap<.1,'Discontinuity at wind phase wrap');
      assert(result.motion>.5,'Wind did not move the cloud deck');
    }
  }finally{await browser.close()}
}
check().catch(error=>{console.error(error);process.exitCode=1});
