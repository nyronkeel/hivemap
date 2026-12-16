// Fictional outer continents. UV = .5 + (chartXY - [444,447])/896, Y down.
// Alpha is coastline coverage, RGB is normalized elevation. Ocean = (0,0,0,0).
// Sample unpremultiplied RGBA. No projection, terrain color or ice baked in.
function realmsMask(N) {
  'use strict';
  const scale = N / 896, leftEdge = 444-448, topEdge = 447-448;
  const warpScale = scale / (4096 / 896);
  const pad = Math.ceil(11 * warpScale) + 3;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = N;
  const ctx = canvas.getContext('2d');
  // Browser image writes replace whole rectangles. Composite there in memory,
  // while the offline writer already merges individual regions by coverage.
  const surface = ctx.getImageData && ctx.createImageData(N,N);
  const grid = new Float32Array(65536);
  let seed = 135587;
  for (let i=0; i<grid.length; i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    grid[i] = seed/2147483648-1;
  }
  function noise(x,y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const i = (ix+iy*256)&65535;
    x -= ix; y -= iy;
    x *= x*(3-2*x); y *= y*(3-2*y);
    return (1-y)*((1-x)*grid[i]+x*grid[(i+1)&65535]) +
      y*((1-x)*grid[(i+256)&65535]+x*grid[(i+257)&65535]);
  }
  const smooth = v => v <= 0 ? 0 : v >= 1 ? 1 : v*v*(3-2*v);

  // Each region is rasterized independently to bound temporary memory.
  // The ridgelines are polylines, with the half width as their first value.
  function region(shapes, ridgelines = [], lakes = [], warp=1) {
    let left=896, top=896, right=0, bottom=0;
    for (const shape of shapes) {
      for (let i=0; i<shape.length; i+=2) {
        left=Math.min(left,shape[i]); top=Math.min(top,shape[i+1]);
        right=Math.max(right,shape[i]); bottom=Math.max(bottom,shape[i+1]);
      }
    }
    const X=Math.floor((left-leftEdge)*scale)-pad, Y=Math.floor((top-topEdge)*scale)-pad;
    const w=Math.ceil((right-leftEdge)*scale)-X+pad, h=Math.ceil((bottom-topEdge)*scale)-Y+pad;
    const n=w*h;
    const img=surface || ctx.createImageData(w,h), out=img.data;
    const inside=new Uint8Array(n), dist=new Float32Array(n);
    function fill(shape, value) {
      const points=shape.map((p,i)=>i%2 ? (p-topEdge)*scale-Y : (p-leftEdge)*scale-X);
      const cuts=[];
      for (let y=.5; y<h; y++) {
        cuts.length=0;
        for (let j=points.length-2,i=0; i<points.length; j=i,i+=2) {
          const a=points[j+1], b=points[i+1];
          if ((a>y)!==(b>y))
            cuts.push(Math.round(points[j]+(points[i]-points[j])*(y-a)/(b-a)));
        }
        cuts.sort((a,b)=>a-b);
        const row=(y-.5)*w;
        for (let i=0; i<cuts.length; i+=2) inside.fill(value,row+cuts[i],row+cuts[i+1]);
      }
    }
    for (const polygon of shapes) fill(polygon,1);
    for (const polygon of lakes) fill(polygon,0);

    // Signed distance in texels, sampled with the same displacement on both
    // sides of each strait so that small islands and inlets stay connected.
    dist.fill(999);
    const d=Math.SQRT2;
    for (let i=w+1; i<n-w-1; i++) {
      const v=inside[i];
      if (v!==inside[i-1] || v!==inside[i+1] || v!==inside[i+w] || v!==inside[i-w]) dist[i]=.5;
      else dist[i]=Math.min(dist[i-1]+1,dist[i-w]+1,dist[i-w-1]+d,dist[i-w+1]+d);
    }
    for (let i=n-w-2; i>w; i--)
      dist[i]=Math.min(dist[i],dist[i+1]+1,dist[i+w]+1,dist[i+w+1]+d,dist[i+w-1]+d);
    for (let i=0; i<n; i++) if (!inside[i]) dist[i]=-dist[i];
    const ranges=[];
    for (const line of ridgelines) {
      for (let i=1; i<line.length-2; i+=2) {
        const x=line[i], y=line[i+1], dx=line[i+2]-x, dy=line[i+3]-y;
        ranges.push({x,y,dx,dy,inv:1/(dx*dx+dy*dy),width:1/(line[0]*line[0])});
      }
    }
    function height(x,y,shore,grain) {
      const u=x+2.7*noise(x*.16+29,y*.16)+.53*grain;
      const v=y+2.1*noise(x*.15,y*.15+49)+.5*noise(x*.55,y*.55);
      let r=1;
      for (let i=0; i<ranges.length; i++) {
        const line=ranges[i], sx=u-line.x, sy=v-line.y;
        const t=Math.max(0,Math.min(1,(sx*line.dx+sy*line.dy)*line.inv));
        const a=sx-line.dx*t, b=sy-line.dy*t;
        r=Math.min(r,(a*a+b*b)*line.width);
      }
      const ridge=1-Math.abs(noise(u*.23,v*.23));
      const rock=1-Math.abs(noise(u*.61+v*.16,v*.61-u*.16));
      const base=.14+.075*noise(x*.09,y*.09)+.055*ridge+.025*grain;
      const relief=(1-r)**2*(.12+.55*ridge*ridge+.25*rock*rock);
      return 255*(base+relief)*(.16+.84*smooth(shore/(7*warpScale)));
    }
    function pixel(i,x,y) {
      if (dist[i] < 2-pad) return;
      const u=(X+x+.5)/scale+leftEdge, v=(Y+y+.5)/scale+topEdge;
      const grain=grid[(x*231+y*1379)&65535];
      const ax=x+warp*warpScale*(6.4*noise(u*.17,v*.17)+2.7*noise(u*.55,v*.55)+1.4*noise(u*1.38,v*1.38));
      const ay=y+warp*warpScale*(6.4*noise(u*.19+91,v*.19)+2.7*noise(u*.52,v*.52+39)+1.4*noise(u*1.44+33,v*1.44));
      const j=Math.floor(ax), k=Math.floor(ay), p=j+k*w;
      const a=ax-j, b=ay-k;
      const shore=(1-b)*(dist[p]*(1-a)+dist[p+1]*a)+b*(dist[p+w]*(1-a)+dist[p+w+1]*a)
        + warp*warpScale*.83*grain;
      if (shore <= -.68) return;
      const q=surface ? 4*((Y+y)*N+X+x) : 4*i;
      const alpha=255*smooth(.5+shore*.735);
      if(out[q+3]>=alpha) return;
      out[q]=out[q+1]=out[q+2]=height(u,v,shore,grain);
      out[q+3]=alpha;
    }
    for (let y=1; y<h-1; y++) for (let x=1; x<w-1; x++) pixel(y*w+x,x,y);
    if (!surface) ctx.putImageData(img,X,Y);
  }

  // Two independent chains and a remote pair of islands. Angles increase
  // clockwise from north. Generate in polar coordinates to follow the ice.
  function islandChain(count, radius, offset, width, depth) {
    for(let i=0;i<count;i++){
      const a=offset+i*Math.PI*2/count;
      const phase=noise(17+i,radius)*Math.PI;
      function xy(u,v){
        const angle=a+u/radius, r=radius+v;
        return [444+r*Math.sin(angle),447-r*Math.cos(angle)];
      }
      function coast(x,y,w,h){
        const points=[];
        for(let k=0;k<96;k++){
          const t=k*Math.PI/48, c=Math.cos(t), d=Math.sin(t);
          const f=.86+.16*Math.cos(3*t+phase)+.12*Math.sin(5*t-phase)
            +.24*noise(4*c+x+i,4*d+y+radius)+.13*noise(13*c+i,13*d+y);
          points.push(...xy(x+w*f*c,y+h*f*d+.18*h*Math.sin(4*c+phase)));
        }
        return points;
      }
      const land=[coast(0,0,width,depth)];
      const ridges=[[depth*.32]];
      for(let j=-4;j<=4;j++)
        ridges[0].push(...xy(j*width*.16,depth*.34*Math.sin(phase+j*.71)));
      for(let j=0;j<16;j++){
        const t=phase+j*2.4;
        land.push(coast(1.09*width*Math.cos(t),depth*Math.sin(t),width*.1,depth*.13));
      }
      const lakes=i%3 ? [coast(-width*.31,depth*.18,width*.12,depth*.17)] : [];
      region(land,ridges,lakes,.85);
    }
  }
  islandChain(4,177,-.64,95,36);
  islandChain(12,322,-.37,63,62);
  islandChain(2,414,1.20,44,18);
  if (surface) ctx.putImageData(surface,0,0);
  return canvas;
}
