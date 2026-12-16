const c=require('../projection.js'),fs=require('fs');
const input=require('./area-test.json');
const report={};
for(const [id,parts] of Object.entries(input)){
  let area=0,flat=0;
  for(const polygon of parts)for(let k=0;k<polygon.length;k++){
    const ring=polygon[k];
    let A=0,F=0;
    for(let i=1;i<ring.length;i++){
      let [x,y]=ring[i-1], [xx,yy]=ring[i];
      const n=Math.max(1,Math.ceil(Math.hypot(xx-x,yy-y)*10)),dx=(xx-x)/n,dy=(yy-y)/n;
      let [u,v]=c.xy(y,x);
      for(let j=1;j<=n;j++){
        const [U,V]=c.xy(y+j*dy,x+j*dx);
        A+=dx*Math.PI/180*c.q(y+(j-.5)*dy)/c.qp;
        F+=.5*(u*V-U*v);u=U;v=V;
      }
    }
    area+=(k?-1:1)*Math.abs(A)*(c.km*c.K)**2;flat+=(k?-1:1)*Math.abs(F)*c.km**2;
  }
  report[id]={geodetic:Math.round(area),projected:Math.round(flat),errorPct:+((flat/area-1)*100).toFixed(4)};
}
console.table(report);
if(process.argv.includes('--save'))fs.writeFileSync(__dirname+'/areas.json',JSON.stringify(report,null,2)+'\n');
