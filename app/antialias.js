'use strict';

// Edge-directed FXAA on the completed 3D layer. This includes silhouettes
// traced in fragment shaders, with labels and controls on separate layers.
function antialiasProgram(gl,batch){
  const job=batch.begin('antialias'),{shader}=job;
  shader(gl.VERTEX_SHADER,`#version 300 es
    void main() {
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position=vec4(2.0*p-1.0,0.,1.);
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform highp sampler2D frame;
    uniform vec4 frameUV; // texel size, last active texel centre
    // CLAMP_TO_EDGE handles the lower edges. Upper taps, including the
    // half-pixel searches, must never reach a previous, larger frame.
    vec4 readFrame(vec2 p){return textureLod(frame,min(p,frameUV.zw),0.);}
    out vec4 result;
    // The map and glass sit above a separate dark sky canvas.
    float luma(vec4 c){return c.a*(dot(c.rgb,vec3(.299,.587,.114))+.035);}
    float at(vec2 p){return luma(readFrame(p));}
    void main(){
      vec2 texel=frameUV.xy;
      vec2 uv=gl_FragCoord.xy*texel,dx=vec2(texel.x,0.),dy=vec2(0.,texel.y);
      vec4 center=readFrame(uv);
      result=center;
      float m=luma(center),n=at(uv+dy),s=at(uv-dy),e=at(uv+dx),w=at(uv-dx);
      float hi=max(m,max(max(n,s),max(e,w)));
      float range=hi-min(m,min(min(n,s),min(e,w)));
      if(range<max(.022,.115*hi))return;

      float nw=at(uv+dy-dx),ne=at(uv+dy+dx),sw=at(uv-dy-dx),se=at(uv-dy+dx);
      float horizontal=abs(nw+sw-2.*w)+2.*abs(n+s-2.*m)+abs(ne+se-2.*e);
      float vertical=abs(nw+ne-2.*n)+2.*abs(e+w-2.*m)+abs(sw+se-2.*s);
      bool alongX=horizontal>=vertical;
      vec2 tangent=alongX?dx:dy,normal=alongX?dy:dx;
      float plus=alongX?n:e,minus=alongX?s:w;
      bool positive=abs(plus-m)>abs(minus-m);
      if(!positive)normal=-normal;
      float delta=(positive?plus:minus)-m;
      if(abs(delta)<.001)return;

      // Follow both sides of the discontinuity at half-pixel offsets.
      // A straight run with no end stays sharp even at high contrast.
      vec2 edge=uv+.5*normal;
      float mid=m+.5*delta,threshold=.25*abs(delta);
      const float steps[6]=float[6](1.,2.,3.5,5.5,8.,12.);
      float left=16.,right=16.,a=0.,b=0.;
      for(int i=0;i<6;i++){
        float distancePx=steps[i];
        if(left==16.){
          a=at(edge-distancePx*tangent)-mid;
          if(abs(a)>=threshold)left=distancePx;
        }
        if(right==16.){
          b=at(edge+distancePx*tangent)-mid;
          if(abs(b)>=threshold)right=distancePx;
        }
        if(left<16.&&right<16.)break;
      }
      if(left==16.&&right==16.)return;
      float endDelta=left<right?a:b;
      float coverage=endDelta*delta>0. ? .5-min(left,right)/(left+right) : 0.;
      float avg=(2.*(n+s+e+w)+nw+ne+sw+se)/12.;
      float subpixel=smoothstep(0.,1.,abs(avg-m)/range);
      float weight=max(coverage,.48*subpixel*subpixel);
      if(weight<.005)return;
      // Input and output use straight alpha. Interpolate associated colour
      // so transparent sky pixels cannot introduce black fringes.
      vec4 side=readFrame(uv+normal);
      float alpha=mix(center.a,side.a,weight);
      result=vec4(mix(center.rgb*center.a,side.rgb*side.a,weight)/max(alpha,1e-6),alpha);
    }`);
  const {program}=job;
  return program;
}

function createAntialias(gl,main,redraw){
  const target=gl.TEXTURE_2D;
  let program,texture,width=0,height=0,limit=0,disposed=false;
  let frameUV,activeWidth=0,activeHeight=0;
  // An optional pass must not delay startup or take down the main renderer
  // if the driver cannot link it.
  async function prepare(){
    const batch=createShaderBatch(gl),pass=antialiasProgram(gl,batch);
    await batch.ready();
    if(disposed||gl.isContextLost()){releaseMapProgram(gl,pass);return}
    limit=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    frameUV=gl.getUniformLocation(pass,'frameUV');
    program=pass;
    redraw();
  }
  prepare().catch(error=>{if(!disposed&&!gl.isContextLost())console.warn(error)});

  function apply(dayTexture=null){
    if(!program)return;
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    if(!w||!h||w>limit||h>limit)return;
    // The sampler defaults to unit zero. Restore the main day map for
    // subsequent passes, including asynchronous atlas updates.
    gl.activeTexture(gl.TEXTURE0);
    // Reuse storage between adaptive steps. Validating each new allocation
    // can block behind unrelated links. Retain at most 4 MB of unused RGBA8.
    if(!texture&&width===w&&height===h)return;
    if(!texture||width<w||height<h||width*height-w*h>1000000){
      if(texture)gl.deleteTexture(texture);
      width=w;height=h;activeWidth=0;
      texture=gl.createTexture();
      if(!texture)return;
      gl.bindTexture(target,texture);
      gl.texStorage2D(target,1,gl.RGBA8,w,h);
      if(!gl.getTexParameter(target,gl.TEXTURE_IMMUTABLE_FORMAT)){
        gl.deleteTexture(texture);texture=null;
        gl.bindTexture(target,dayTexture);
        return;
      }
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    }else gl.bindTexture(target,texture);
    gl.copyTexSubImage2D(target,0,0,0,0,0,w,h);
    gl.useProgram(program);
    if(activeWidth!==w||activeHeight!==h){
      gl.uniform4f(frameUV,1/width,1/height,(w-.5)/width,(h-.5)/height);
      activeWidth=w;activeHeight=h;
    }
    renderMapPass(gl,program);
    gl.useProgram(main);
    gl.bindTexture(target,dayTexture);
  }
  apply.release=()=>{
    disposed=true;
    if(texture)gl.deleteTexture(texture);
    if(program)releaseMapProgram(gl,program);
    texture=program=null;
  };
  return apply;
}
