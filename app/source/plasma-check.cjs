'use strict';
// Shader syntax is covered by shader-check. Here exercise the alternate
// renderer and verify that the source pulsates independently of the water.
const fs=require('node:fs'),assert=require('node:assert/strict');
const src=['scene','optics'].map(name=>fs.readFileSync(__dirname+'/../'+name+'.js','utf8')).join('\n');
const paint=Function(src+'\nreturn drawSoftLight')();
const star={hip:32349,speed:1,warmth:.28,color:'#88aaff'};
function measure(time,wave=0,yaw=0,pitch=0){
  let reach=0,steps=0,depth=0,checksum=0;
  const ctx={
    canvas:{width:256},save(){depth++},restore(){depth--},
    createRadialGradient(){return {addColorStop(){}}},
    translate(){},scale(){},fillRect(){},beginPath(){},stroke(){},moveTo(){},
    lineTo(x,y){
      assert(Number.isFinite(x)&&Number.isFinite(y));
      reach=Math.max(reach,Math.hypot(x,y));
      checksum+=x*Math.sin(steps++)+y;
    }
  };
  paint(ctx,star,time,wave,.52,yaw,pitch);
  assert(steps>0&&reach>0&&depth===0);
  return {reach,checksum};
}
const calm=measure(0),surge=measure(1);
assert(surge.reach>calm.reach*1.35);
assert.deepEqual(surge,measure(1));
assert.notEqual(surge.checksum,measure(1,.84).checksum);
assert.notEqual(surge.checksum,measure(1,0,1.21,.36).checksum);
console.log('OK — projected gas pulse, ripple, orbit and reproducible pause');
