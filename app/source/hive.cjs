const fs=require('node:fs');
const Hive=require('../hive.js');
const out=Hive.sites.map(({id,x,y,ring,belts,water})=>{
  const row=[x,y,ring,belts,water];
  if(belts){
    const {bands}=Hive.cells[id],{x0,y0}=bands[0];
    if(bands.length!==belts)throw Error('Missing ice belt in cell '+id);
    row.push(x0,y0);
    for(const band of bands){
      if(band.x0!==x0||band.y0!==y0||band.rim.length>64||!(band.minRadius>0))
        throw Error('Invalid radial contour in cell '+id);
      row.push(band.rim.length,...band.rim.flat());
    }
  }
  return row.join(' ');
});
fs.writeFileSync('work/sites.dat',[Hive.span,Hive.sites.length,...out].join('\n')+'\n');
fs.writeFileSync('work/rims.dat',Buffer.from(Hive.centralRims.buffer));
