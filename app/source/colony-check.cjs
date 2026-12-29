'use strict';
// Verify the worker payload, sampled glass and both terrain resolutions.
const assert=require('node:assert/strict');
const fs=require('node:fs'),Hive=require('../hive.js');
const read=name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8');
const {vertices,glass}=Function('Hive',read('cavern')+';return cavernMesh()')(Hive);
const width=Math.sqrt(glass.length/4);
assert(Number.isInteger(width)&&width<=512);
const pixel=t=>Math.floor((.5+t/(2*Hive.span))*width);
const at=(x,y,k)=>glass[4*(pixel(y)*width+pixel(x))+k];
let joints=0,belts=0;
for(const cell of Hive.cells){
  for(let k=0;k<2;k++)assert(Math.abs(at(cell.x,cell.y,k)-127.5)<5,'tilted crown');
  for(const [x,y] of cell.edge){
    assert(at(x,y,2)>200,'missing wall in distant basin');
    joints++;
  }
  for(const {rim} of cell.bands){
    for(const [x,y] of rim)assert(at(x,y,3)>145,'missing nested shelf');
    belts++;
  }
}
for(const radius of [Hive.firstRadius,Hive.secondRadius])for(let i=0;i<64;i++){
  const u=Math.cos(i*Math.PI/32),v=Math.sin(i*Math.PI/32),r=radius(u,v);
  assert(at(u*r,v*r,3)>145,'missing central shelf');
}
// Frozen basins should favour topographic lows on the upper plateau.
for(const step of [1,2]){
  let low=0,high=0,countLo=0,countHi=0;
  for(let j=60;j<92;j+=step)for(let i=0;i<448;i+=step){
    const k=8*(j*448+i),z=vertices[k+2],amount=2*(vertices[k+6]-j);
    assert(amount>=0&&amount<=1,'bad packed flow value');
    if(z<4.22){low+=amount;countLo++}
    if(z>4.26){high+=amount;countHi++}
  }
  assert(low/countLo>high/countHi+.18,'plateau ice detached from relief');
}
console.log('OK — distant colony atlas',width,'px,',joints,'contacts,',belts+2,'nested shelves');

// The cavern and the central basin must link the same material. Exercise
// both real sampler initializers, including WebGL's 16-unit minimum.
{
  const programs={},linked=[];
  const gl={VERTEX_SHADER:'vert',FRAGMENT_SHADER:'frag',useProgram(){},
    getUniformBlockIndex(){return 0},uniformBlockBinding(){},
    getUniformLocation:(program,name)=>({program,name}),
    uniform1i({program,name},value){program.slots[name]=value}};
  const batch={afterLink(fn){linked.push(fn)},begin(name){
    const program=programs[name]={slots:{}};
    return {program,shader(stage,source){program[stage]=source}};
  }};
  const material=Function('Hive','gl','batch','THREE',[
    ...['scene','glacier','atmosphere','cavern','waves','materials','ocean','basins','cell-sky'].map(read),
    'createCavern(gl,null,{},batch);createBasins(gl,null,batch,{});return basinFloorGLSL();'
  ].join('\n'))(Hive,gl,batch,{});
  for(const init of linked)init();
  const {basins,cavern}=programs;
  // Freeze the lens while the drawing buffer changes. Coverage uses the
  // same logical radius as the relief, including the perspective of a
  // cached depth hit and each neighbour's chart transform.
  const radius=Function(read('basins')+';return basinRadius')();
  for(const ratio of [1,123/448]){
    const flight={R:140*ratio,ratio};
    for(const scale of [1,.6,1/3,2]){
      assert.equal(radius({flight,r:140*scale}),140);
    }
  }
  assert(basins.frag.includes('chartRadius*reciprocal'));
  assert(cavern.frag.includes('chartRadius*gl_FragCoord.w/scale'));
  assert(material.includes('float cover=max(1.,chartPixels*eye.z)'));
  const ice=material.slice(material.indexOf('float driftIce='),material.indexOf('float lead='));
  const snow=material.slice(material.indexOf('N=basinNormal('),material.indexOf('vec3 rockFace='));
  const edge=material.slice(material.indexOf('float grain=textureLod(rock,p*.91'),material.indexOf('rgb*=(.73'));
  assert(ice.includes('packIce=smoothstep')&&snow.includes('float snow=')&&edge.includes('glacierFringe('));
  assert.doesNotMatch(ice+snow+edge,/\b(density|pixels|frame|gl_FragCoord)\b/);
  for(const {frag,slots} of [basins,cavern]){
    assert(frag.includes(material),'basin material missing');
    assert.equal(frag.split('basinFloor(').length,3,'expected one material call');
    const units=Object.values(slots);
    assert(units.every(i=>i>=0&&i<16)&&new Set(units).size===units.length);
  }
  for(const key of ['heightMap','levels','centralCoast','vaporNoise']){
    assert(Number.isInteger(cavern.slots[key]));
    assert.equal(cavern.slots[key],basins.slots[key]);
  }
  assert.equal(cavern.slots.stone,basins.slots.rock);
  assert.equal(cavern.slots.colony,basins.slots.atlas);
  assert.equal(cavern.slots.bed,3);
  assert.equal(cavern.slots.colonyCaps,8);
}
