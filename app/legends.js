'use strict';
const legendsText=typeof tr==="function"?tr:String;
// Shapes are interpretations of historical motifs. Positions in the polar
// drawing are artistic choices and do not describe modern land.
const rareIslands=[
  {name:legendsText("Groclant"),lat:83.42,lon:-61.2,size:.0044,source:legendsText("A crescent-shaped island north of Greenland in Mercator’s engraving. Its open side faces the central archipelago.")},
  {name:legendsText("Willoughby Land"),lat:81.69,lon:34.1,size:.009,source:legendsText("An elongated island shown in two editions of Mercator’s map. It lies between Spitsbergen and Franz Josef Land.")},
  {name:legendsText("Matsin"),lat:82.76,lon:51.1,size:.0046,source:legendsText("A small group of islands near Willoughby Land. The reading of the historical name is tentative.")},
  {name:legendsText("Crocker Land"),lat:82.8,lon:-109,size:.0064,cold:true,source:legendsText("Based on Robert Peary’s 1906 accounts. The model shows a snow-covered ridge northwest of Ellesmere Island. Its shape is illustrative."),shape:'M20 157 L46 100 59 92 65 74 125 73 123 61 165 51 203 71 239 70 229 99 194 104 178 145 142 154 126 186 84 171 64 203 30 180 Z'},
  {name:legendsText("Sannikov Land"),lat:78.9,lon:142,size:.008,cold:true,source:legendsText("A chain of peaks with low saddles north of the New Siberian Islands, reconstructed from descriptions by Sannikov and Toll."),shape:'M21 112 L34 80 82 96 98 68 142 72 160 110 194 100 233 132 224 155 166 171 156 196 104 182 103 162 47 157 Z M212 180 l17 9 -9 14 -14 -15 Z'},
  {name:legendsText("Frisland"),lat:59,lon:-24,size:.012,source:legendsText("The 1558 Zeno map and Mercator’s inset show an island south of Iceland with a deep western bay and small offshore islands."),shape:'M54 43 Q74 23 105 53 L142 45 185 70 182 92 199 116 171 119 195 134 188 161 228 191 210 209 182 192 147 207 85 194 119 171 86 165 72 140 77 103 44 120 31 88 Z M32 148 l21 -9 9 23 -16 6 Z M56 188 l13 -9 13 9 -17 13 Z'},
  {name:legendsText("Hy-Brasil"),lat:52.1,lon:-17.3,size:.0078,source:legendsText("João Teixeira Albernaz’s map of 1630 shows two rounded shores separated by a narrow channel west of Ireland."),shape:'M40 172 A99 99 0 0 1 207 68 Q171 100 123 113 Q69 133 40 172 Z M48 185 Q78 142 128 127 Q166 116 216 85 A99 99 0 0 1 48 185 Z'}
];
function makeLostIsland(island){
  const n=256,ctx=layer(n,n,true),result=ctx.createImageData(n,n);
  ctx.fillStyle='white';ctx.fill(new Path2D(island.shape));
  const mask=ctx.getImageData(0,0,n,n).data;
  const rand=randomSeries(Math.round(island.lat*1020));
  const tex=new Float32Array(65536);
  for(let i=0;i<tex.length;i++)tex[i]=rand()-.5;
  function noise(x,y){
    const u=Math.floor(x),w=Math.floor(y),i=(u+256*w)&65535;
    x-=u;y-=w;x=x*x*(3-2*x);y=y*y*(3-2*y);
    return (tex[i]*(1-x)+tex[(i+1)&65535]*x)*(1-y)+(tex[(i+256)&65535]*(1-x)+tex[(i+257)&65535]*x)*y;
  }
  const h=new Float32Array(n*n);
  for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){
    let i=y*n+x,rx=x+12*noise(x/13,y/13)+7*noise(x/4,y/4)+3*tex[i],ry=y+15*noise(y/17,x/17)+9*noise(y/6,x/6)+3*tex[65535-i];
    if(!mask[(n*Math.round(ry)+Math.round(rx))*4+3])continue;
    let r=0;
    for(let k=0;k<4;k++){
      r+=Math.pow(1-Math.abs(2*noise(rx/29,ry/29)),2)/(1+k*1.1);
      const t=rx*1.69+ry*1.31;ry=ry*1.69-rx*1.31;rx=t;
    }
    const ridge=Math.max(0,1-Math.abs(y-129-25*noise(x/34,6))/77);
    h[i]=.6+(1+ridge*ridge*4)*r+.33*tex[i];
  }
  for(let i=n+1;i<n*n-n-1;i++){
    if(h[i]===0)continue;
    const dx=h[i+1]-h[i-1],dy=h[i+n]-h[i-n];
    const sun=.8+clamp(.19*dx+.15*dy,-.35,.49)+.13*tex[i];
    const t=clamp((h[i]-(island.cold?1.06:3.64))*.7,0,1);
    const base=island.cold?[95,109,117]:[82,107,55];
    for(let j=0;j<3;j++)result.data[4*i+j]=(base[j]*(1-t)+[206,226,240][j]*t)*sun;
    result.data[4*i+3]=255;
  }
  ctx.putImageData(result,0,0);
  return ctx.canvas;
}
function paintRareIslands(ctx,v){
  for(const island of rareIslands){
    if(!island.shape)continue;
    const [x,y]=project(v,island.lat,island.lon),r=island.size*v.r;
    if(r<.85||x< -r||y< -r||x>ctx.canvas.width+r||y>ctx.canvas.height+r)continue;
    island.image??=makeLostIsland(island);
    ctx.save();ctx.translate(x,y);ctx.scale(1,v.s);ctx.rotate(v.a);
    ctx.shadowColor='#228691';ctx.shadowBlur=Math.min(13,r*.073);
    ctx.drawImage(island.image,-r,-r,r*2,r*2);
    ctx.restore();
  }
}
