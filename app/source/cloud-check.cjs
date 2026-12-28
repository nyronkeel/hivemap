'use strict';
// Optional local Playwright check. Render only the shipped cloud field so
// coastlines and the weather forecast cannot hide a periodic noise tile.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {cloudDeckGLSL,noiseVolume}=Function(fs.readFileSync(__dirname+'/../atmosphere.js','utf8')+
  ';return {cloudDeckGLSL,noiseVolume}')();

async function check(){
  const field=noiseVolume(true);
  assert.equal(field.length,(64**3+32**3)*4);
  assert.deepEqual(field.subarray(64**3*4),noiseVolume(),'Terrain noise must not change');
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--enable-gpu','--use-angle=gl']});
  try{
    const page=await browser.newPage();
    const results=await page.evaluate(({source,volume})=>{
      const c=document.createElement('canvas'),lag=80,n=c.width=c.height=lag*3,period=16;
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
        uniform float phase,overview;
        uniform bool volumePass,overcast,mapPass,regional,section;
        out vec4 color;
        ${source}
        void main(){
          vec2 uv=gl_FragCoord.xy/${lag}.0;
          vec2 wind=vec2(.0023,-.0017);
          if(section){
            // A vertical section through 120 km of a uniform weather field.
            // One short ray per pixel measures local extinction, including
            // the sheet that can hide the shape of the individual towers.
            float dz=.000352/${n}.0;
            vec3 start=vec3(vec2(.19,.31)+gl_FragCoord.x*vec2(.000024,.000007),
                            .00008+(gl_FragCoord.y-.5)*dz);
            vec4 v=marchBank(start,vec3(0.,0.,1.),dz,vec2(.00008,.000432),
                             wind,phase,overcast?1.:.72,.33,vec3(0.,0.,1.),1,1.,overview);
            color=vec4((1.-v.a)*20.,0.,0.,1.);
            return;
          }
          if(mapPass){
            // Hold coverage flat to isolate the map's projected cloud
            // relief from the forecast, with both world-to-bank scales.
            vec2 p=mat2(.8,-.6,.6,.8)*gl_FragCoord.xy/${period}.0;
            vec3 lamp=normalize(vec3(.64,.5,.75));
            vec2 earth=deckPattern(p/9.6,vec2(0.),0.,1.).yz;
            vec2 other=deckPattern(p/2.35,vec2(0.),0.,1.).yz;
            float a=bankOnMap(vec3(.1),p,vec2(0.,1.),lamp,1.,earth,1.,1800.).r;
            float b=bankOnMap(vec3(.1),p,vec2(0.,1.),lamp,1.,other*(2.35/9.6),1.,480.).r;
            color=vec4(a,b,0.,1.);
            return;
          }
          if(volumePass){
            vec3 start=vec3(uv*.0015,.00008);
            // Align one screen period with each axis of cloudXY, rather
            // than measuring along an unrelated camera orientation.
            if(overcast)start.xy=vec2(.19,.31)+mat2(.8,-.6,.6,.8)*gl_FragCoord.xy/(${period}.0*759.);
            if(regional)start.xy=vec2(.19,.31)+(uv-1.5)*.017;
            vec3 ray=normalize(vec3(.32,-.24,1.));
            vec3 sun=normalize(vec3(.7,.5,.5));
            vec4 volume=marchBank(start,ray,.00040/ray.z,vec2(.00008,.00048),
                                  wind,phase,overcast?1.:.6,.35,sun,18,1.,overview);
            vec4 clear=marchBank(start,ray,.00040/ray.z,vec2(.00008,.00048),
                                 wind,phase,0.,.35,sun,18,1.,overview);
            color=vec4(volume.r,1.-volume.a,1.-clear.a,1.);
            return;
          }
          vec3 bank=deckPattern(uv/12.-wind*phase,wind,smoothstep(.03,.97,phase),1.);
          color=vec4(deckCover(.50,bank.x),distantDeck(uv/2.7,phase,720.),
                     deckCover(0.,bank.x),deckCover(1.,bank.x));
        }`);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      gl.bindTexture(gl.TEXTURE_3D,gl.createTexture());
      const field=Uint8Array.from(atob(volume),v=>v.charCodeAt(0));
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAX_LEVEL,1);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_NEAREST);
      for(const level of [0,1]){
        const n=64>>level;
        gl.texImage3D(gl.TEXTURE_3D,level,gl.RGBA8,n,n,n,0,gl.RGBA,gl.UNSIGNED_BYTE,field,level*64**3*4);
      }
      const sample=t=>{
        gl.uniform1f(gl.getUniformLocation(program,'phase'),t);
        gl.drawArrays(gl.TRIANGLES,0,3);
        const data=new Uint8Array(4*n*n);
        gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,data);
        if(gl.getError()!==gl.NO_ERROR)throw Error('Cloud rendering failed');
        return data;
      };
      const altitude=gl.getUniformLocation(program,'overview');
      const checks=[0,1,2,3].flatMap(pass=>{
        gl.uniform1i(gl.getUniformLocation(program,'volumePass'),pass>0);
        gl.uniform1f(altitude,Math.max(0,pass-1)*.5);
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
      });
      // Fold 225 banks onto a single period. A repeated stamp survives
      // averaging even if the fine turbulence and the sun change its edges.
      function repetition(sky,channel){
        const fold=new Float64Array(period*period);
        let sum=0,squares=0;
        for(let y=0;y<n;y++)for(let x=0;x<n;x++){
          const v=sky[4*(y*n+x)+channel];
          fold[(y%period)*period+x%period]+=v;
          sum+=v;squares+=v*v;
        }
        const count=n*n,mean=sum/count,variance=squares/count-mean*mean;
        const repeated=fold.reduce((s,v)=>s+(v*fold.length/count-mean)**2,0)/fold.length;
        return {contrast:Math.sqrt(variance),fraction:repeated/variance};
      }
      // The global fold misses nearby copies when the tile drifts across
      // the image. Look for the same fine structure in neighbouring
      // patches, allowing for diagonal displacements and local stretching.
      function adjacentCopies(pixels){
        const detail=new Float32Array(n*n),peaks=[];
        for(let y=3;y<n-3;y++)for(let x=3;x<n-3;x++){
          const p=y*n+x;
          let sum=0;
          for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++)sum+=pixels[4*(p+j*n+i)];
          detail[p]=pixels[4*p]-sum/49;
        }
        const size=2*period;
        for(let y=period;y+size+2*period<n;y+=size)for(let x=period;x+size+2*period<n;x+=size){
          let peak=0;
          for(let distance=10;distance<=23;distance++)for(let cross=-6;cross<=6;cross++){
            for(const shift of [distance*n+cross,cross*n+distance]){
              let aa=0,bb=0,ab=0;
              for(let j=y;j<y+size;j++)for(let i=x;i<x+size;i++){
                const p=j*n+i,a=detail[p],b=detail[p+shift];
                aa+=a*a;bb+=b*b;ab+=a*b;
              }
              peak=Math.max(peak,ab/Math.sqrt(Math.max(1,aa*bb)));
            }
          }
          peaks.push(peak);
        }
        peaks.sort((a,b)=>a-b);
        return {median:peaks[peaks.length>>1],p90:peaks[Math.floor(.9*peaks.length)]};
      }
      gl.uniform1i(gl.getUniformLocation(program,'overcast'),1);
      const far=sample(0);
      gl.uniform1f(altitude,.99999);
      const transition=sample(0);
      let handover=0;
      for(let i=0;i<far.length;i+=4)handover+=Math.abs(far[i]-transition[i]);
      handover/=n*n;
      gl.uniform1f(altitude,0);
      const sky=sample(0);
      // Check lighting on opaque columns separately. Clear breaks alone
      // can otherwise make an all-white cloud deck pass a contrast check.
      const dense=[];
      for(let i=0;i<sky.length;i+=4)if(sky[i+1]>=240)dense.push(sky[i]);
      dense.sort((a,b)=>a-b);
      const relief=dense[Math.floor(.9*dense.length)]-dense[Math.floor(.1*dense.length)];
      // Uniform 60% forecast across ~1,020 km. Average over 68 km
      // squares to reject individual towers. A scatter of identical
      // banks can pass the fold test, yet leave no broad gaps or sheets.
      gl.uniform1i(gl.getUniformLocation(program,'overcast'),0);
      gl.uniform1i(gl.getUniformLocation(program,'regional'),1);
      const fieldView=sample(0),block=16,means=[],runs=[];
      for(let y=0;y<n;y+=block)for(let x=0;x<n;x+=block){
        let sum=0;
        for(let j=0;j<block;j++)for(let i=0;i<block;i++)
          sum+=fieldView[4*((y+j)*n+x+i)+1];
        means.push(sum/(255*block*block));
      }
      for(let y=0;y<n;y++){
        let run=0;
        for(let x=0;x<=n;x++){
          if(x<n&&fieldView[4*(y*n+x)+1]>=128)run++;
          else if(run){runs.push(run);run=0}
        }
      }
      means.sort((a,b)=>a-b);
      const spread={dry:means[Math.floor(means.length*.1)],wet:means[Math.floor(means.length*.9)],
                    small:runs.filter(v=>v<=2).length,large:runs.filter(v=>v>=block).length};
      gl.uniform1i(gl.getUniformLocation(program,'mapPass'),1);
      const map=sample(0);
      gl.uniform1i(gl.getUniformLocation(program,'mapPass'),0);
      gl.uniform1i(gl.getUniformLocation(program,'section'),1);
      const sections=[0,1].map(closed=>{
        gl.uniform1i(gl.getUniformLocation(program,'overcast'),closed);
        const slice=sample(.38),bases=[],tops=[],depths=[],jumps=[];
        let last=-1;
        for(let x=0;x<n;x++){
          let lo=n,hi=-1;
          for(let y=0;y<n;y++)if(slice[4*(y*n+x)]>46){lo=Math.min(lo,y);hi=y}
          if(hi-lo<3){last=-1;continue}
          bases.push(lo);tops.push(hi);depths.push(hi-lo);
          if(last!==-1)jumps.push(Math.abs(lo-last));
          last=lo;
        }
        for(const a of [bases,tops,depths,jumps])a.sort((a,b)=>a-b);
        const metres=(a,q)=>Math.round(a[Math.floor(q*a.length)]*7040/n);
        const range=a=>metres(a,.9)-metres(a,.1);
        return {columns:bases.length,base:range(bases),top:range(tops),depth:range(depths),step:metres(jumps,.9),
                clipped:bases.includes(0)||tops.includes(n-1)};
      });
      const local={flight:adjacentCopies(sky),overview:adjacentCopies(far)};
      return {checks,spread,relief,sections,local,handover,patterns:{volume:repetition(sky,0),overview:repetition(far,0),
        earth:repetition(map,0),outer:repetition(map,1)}};
    },{source:cloudDeckGLSL,volume:Buffer.from(field).toString('base64')});
    console.log('Overcast contrast and repeating variance fraction',results.patterns);
    console.log('Local correlation peaks',results.local);
    assert(results.local.overview.p90<.27,'Neighbouring cloud banks repeat on the overview');
    assert(results.handover<.01,'Lighting jumped at the end of the cloud transition');
    console.log('Overcast opaque-column lighting range',results.relief);
    console.log('Vertical sections, decile ranges and 90th percentile adjacent step in metres',results.sections);
    for(const {columns,base,top,depth,step,clipped} of results.sections){
      assert(columns>180&&!clipped,'Missing columns or clipping at the volume bounds');
      assert(base>400&&base<1200&&step<180,'Cloud bases must vary smoothly across neighbouring banks');
      assert(top>900&&depth>600,'Cloud tops must grow independently of the local base');
    }
    assert(results.relief>10,'Overcast lighting lost its relief');
    console.log('Regional opacity deciles and short/long cloud runs',results.spread);
    const {dry,wet,small,large}=results.spread;
    assert(dry<.22&&wet>.62,'Scattered cloud needs broad openings and dense fronts');
    assert(small>240&&large>24,'Missing small billows or extended cloud sheets');
    for(const [name,pattern] of Object.entries(results.patterns)){
      assert(pattern.contrast>8,name+' lost cloud detail');
      assert(pattern.fraction<.04,name+' has a repeating bank pattern under uniform overcast');
    }
    for(const [i,result] of results.checks.entries()){
      console.log(['Central deck','Outer deck','Volume light','Volume opacity',
                   'Transition light','Transition opacity','Overview light','Overview opacity'][i],result);
      assert(Math.min(result.x,result.y)>30,'Repeated cloud tile');
      assert(result.wrap<.1,'Discontinuity at wind phase wrap');
      assert(result.motion>.5,'Wind did not move the cloud deck');
    }
  }finally{await browser.close()}
}
check().catch(error=>{console.error(error);process.exitCode=1});
