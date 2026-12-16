'use strict';
// Tile-local X points east, Y south. Keeping these coordinates separate from
// the projected camera position avoids metre-scale float rounding at street level.
// Self-contained so the exact same function can run in a Blob worker offline.
function cityMesh(buildings,span,focus){
  if(!(span>0&&Number.isFinite(span))||!Array.isArray(buildings)||!buildings.length)
    return new Float32Array(0);
  const budget=65536, stride=8, steps=6;
  const earcut=triangulator();
  // First reserve only enough storage for this tile. Each segment has two
  // wall triangles. A roof with h holes takes at most n + 2h - 2 triangles.
  let reserved=0;
  const parts=[],round=[],masonry=[];
  for(const b of buildings){
    if(!Array.isArray(b?.rings)||!b.rings.length)continue;
    const top=Number(b.height??6),base=Number(b.minHeight??0);
    if(!(base>=0&&top>base&&top<=1500))continue;
    let n=0,area=0,minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(let j=0;j<b.rings.length;j++){
      const path=b.rings[j];
      if(!Array.isArray(path)||path.length<3||n+path.length>16384){n=0;break}
      let prev=path[path.length-1],sum=0;
      for(const pt of path){
        const x=pt?.[0],y=pt?.[1];
        if(!(Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=4&&Math.abs(y)<=4&&prev)){
          sum=NaN;break;
        }
        if(prev[0]!==x||prev[1]!==y){
          sum+=prev[0]*y-prev[1]*x;n++;
          if(j===0){
            if(x<minX)minX=x;if(x>maxX)maxX=x;
            if(y<minY)minY=y;if(y>maxY)maxY=y;
          }
        }
        prev=pt;
      }
      if(!(Math.abs(sum)>1e-14)){n=0;break}
      area+=(j?-1:1)*Math.abs(sum);
    }
    // Shared tile buffers keep complete footprints that meet a seam. Skip
    // neighbours lying entirely in the buffer, but never trim a crossing roof.
    if(n<3||!(area>0)||maxX<=0||minX>=1||maxY<=0||minY>=1)continue;
    const cost=2*n+(n+2*(b.rings.length-1)-2)*(base>0?2:1);
    if(cost>budget)continue;
    // Keep street-level geometry close to the camera. Elsewhere preserve
    // footprints with a large visual impact and tall skyline landmarks first.
    const distance=focus?span*Math.hypot(Math.max(minX-focus.x,0,focus.x-maxX),
        Math.max(minY-focus.y,0,focus.y-maxY)):Infinity;
    const priority=distance<220?1e6-distance:area*(12+top);
    // OpenMapTiles may merge hundreds of houses into one feature id.
    // Mix in the footprint position unless a buffer may have clipped it.
    const salt=minX>=0&&minY>=0&&maxX<=1&&maxY<=1?
       (Math.round((minX+maxX)*4096)<<14)^Math.round((minY+maxY)*4096):0;
    // A plinth, a narrow shaft, or a short elevated cap has no room for
    // a floor of windows. Preserve unglazed stone and slate on such parts.
    const width=Math.max(maxX-minX,maxY-minY)*span;
    const slate=(b.color==='darkgray'||b.color==='darkgrey')&&base>12;
    const solid=slate||top-base<2.4||width<2.4||width<9&&top>width*6;
    const stone=b.support||top>=30&&(b.color==='#b4a995'||b.color==='sand');
    const part={b,top,base,area,cost,priority,salt,stone,solid,slate};
    parts.push(part);
    if(solid&&b.color==='#b4a995'&&width<=5&&base<=4&&b.rings.length===1)
      masonry.push({part,width,x:(minX+maxX)*span*.5,y:(minY+maxY)*span*.5});
    reserved+=cost;
    // OpenFreeMap carries heights but no roof shape. Look for an unbroken
    // circular or octagonal drum with a much smaller lantern above it.
    // A round office block or tank alone is insufficient evidence.
    if(b.rings.length!==1||top<26||top>180||n<8||n>64)continue;
    const w=maxX-minX,h=maxY-minY,r=(w+h)*.25*span;
    if(r<1.6||r>46||Math.min(w,h)<.88*Math.max(w,h))continue;
    const cx=(minX+maxX)*.5,cy=(minY+maxY)*.5;
    const ring=b.rings[0];
    let prev=ring[ring.length-1],perimeter=0,sign=0;
    for(const pt of ring){
      const dx=pt[0]-prev[0],dy=pt[1]-prev[1];
      if(dx===0&&dy===0)continue;
      const turn=Math.sign((prev[0]-cx)*dy-(prev[1]-cy)*dx);
      // The centre must lie strictly inside the fan at every edge.
      if(!turn||sign&&sign!==turn){perimeter=Infinity;break}
      sign=turn;perimeter+=Math.hypot(dx,dy);
      prev=pt;
    }
    const threshold=(r<7&&base>0) ? .86 : .92;
    if(2*Math.PI*area>=threshold*perimeter*perimeter)round.push({part,cx,cy,r,n});
  }
  // Rounded MVT heights can leave a one-metre slit below a stone shaft.
  // Extend only the central shaft when a wider collar at that same level
  // and a matching low plinth directly below both identify the support.
  if(masonry.length<=256)for(const {part,width,x,y} of masonry){
    if(!part.base||width>=2.4||part.top-part.base<2.4)continue;
    const aligned=p=>p.width>width*1.4&&Math.hypot(p.x-x,p.y-y)<.5;
    const collar=masonry.find(p=>p.part.base===part.base&&p.part.top-part.base<=1.5&&aligned(p));
    if(!collar)continue;
    const plinth=masonry.find(p=>!p.part.base&&p.part.top<part.base&&part.base-p.part.top<=1&&
      Math.abs(collar.width-p.width)<.6&&aligned(p));
    if(plinth)part.base=plinth.part.top;
  }
  // Only inspect nearby round parts. Limit work on pathological repeated
  // features. Small additions at the apex keep their measured elevations.
  round.sort((a,b)=>a.cx-b.cx);
  for(let i=0;i<round.length;i++){
    const {part,r,n,cx,cy}=round[i];
    if(r<7||part.top-part.base<r||part.top>r*6)continue;
    const tolerance=Math.min(1.8,r*.16)/span;
    const start=Math.max(i-32,0),end=Math.min(i+33,round.length);
    for(let j=start;j<end;j++){
      const other=round[j],lamp=other.part;
      if(other.r<r*.1||other.r>r*.55||lamp.base<=0||lamp.top<=part.top||lamp.base>part.top||
         part.top-lamp.base>r*.35||Math.hypot(cx-other.cx,cy-other.cy)>tolerance)continue;
      part.dome={cx,cy,r,n};
      part.stone=lamp.stone=true;
      // Each segment needs 2 triangles per band, 1 at the apex.
      // The old flat roof already had room for n - 2 triangles.
      const extra=(steps*2-2)*n+2;
      part.cost+=extra;reserved+=extra;
      break;
    }
    // Continue the same material up a multi-part lantern. Its upper
    // sections alone never trigger a dome on a lower building.
    if(part.dome)for(let j=start;j<end;j++){
      const other=round[j],lamp=other.part;
      if(other.r<=r*.55&&lamp.base>=part.top&&lamp.base<part.top+r&&
         Math.hypot(cx-other.cx,cy-other.cy)<=tolerance)lamp.stone=true;
    }
  }
  if(reserved>budget)parts.sort((a,b)=>b.priority-a.priority);
  const data=new Float32Array(Math.min(reserved,budget)*3*stride);
  let k=0;
  function vertex(x,y,z,nx,ny,u,seed,height){
    data[k++]=x;data[k++]=y;data[k++]=z;data[k++]=nx;
    data[k++]=ny;data[k++]=u;data[k++]=seed;data[k++]=height;
  }
  const walls=new Map();
  for(const {b,top,base,area,cost,salt,dome,stone,solid,slate} of parts){
    if((k+cost*3*stride)>data.length)continue;
    const points=[],holes=[],flip=[];
    for(const ring of b.rings){
      const offset=points.length/2;
      if(offset)holes.push(offset);
      let prev=ring[ring.length-1],sum=0;
      for(const pt of ring){
        if(pt[0]!==prev[0]||pt[1]!==prev[1]){
          points.push(pt[0],pt[1]);
          sum+=prev[0]*pt[1]-prev[1]*pt[0];
        }
        prev=pt;
      }
      flip.push((sum<0)!==(offset!==0));
    }
    let indices;
    try{indices=earcut(points,holes)}catch{continue}
    const capCount=indices.length/3,edges=points.length/2;
    if(!capCount||capCount*(base>0?2:1)+2*edges>cost)continue;
    // Reject malformed roofs instead of filling courtyards or leaving open walls.
    let covered=0;
    for(let i=0;i<indices.length;i+=3){
      const a=indices[i]*2,b=indices[i+1]*2,c=indices[i+2]*2;
      const cross=(points[b]-points[a])*(points[c+1]-points[a+1])-
                  (points[c]-points[a])*(points[b+1]-points[a+1]);
      covered+=Math.abs(cross);
      if(cross<0){indices[i+1]=c/2;indices[i+2]=b/2}
    }
    if(!(Math.abs(covered-area)<area*.001+1e-13))continue;
    // Hash the feature id, never the transient decode/arrival order.
    const key=String(b.id||[points[0],points[1],top].join(','));
    let code=2166136261^salt;
    for(let j=0;j<key.length;j++)code=Math.imul(code^key.charCodeAt(j),16777619);
    code=Math.imul(code^(code>>>16),0x7feb352d);
    // Negative material ids keep the original eight-float vertex layout.
    const variation=(code>>>8)/16777216;
    const seed=solid&&!dome?(slate?-4.05:-3.05)-.9*variation:stone?-1.05-.9*variation:variation;
    let eaves=top;
    if(dome){
      const rise=Math.min((top-base)*.55,dome.r*(dome.n===8?1.55:1.13));
      eaves=top-rise;
      const roofSeed=-(dome.n===8&&!b.color&&top>45?2.55:2.05)-.4*variation;
      cap(points,flip[0],dome,eaves,rise,top,roofSeed);
    }else for(const i of indices)vertex(points[i*2],points[i*2+1],top,0,0,0,seed,top);
    if(base>0)for(let i=indices.length-1;i>=0;i--){
      const p=indices[i]*2;
      vertex(points[p],points[p+1],base,0,0,0,seed,top);
    }
    for(let j=0;j<flip.length;j++){
      const begin=j?holes[j-1]*2:0,end=j<holes.length?holes[j]*2:points.length;
      for(let p=begin;p<end;p+=2){
        const q=p+2===end?begin:p+2;
        const a=flip[j]?q:p,b=flip[j]?p:q;
        const x=points[a],y=points[a+1],u=points[b],v=points[b+1];
        const d=Math.hypot(u-x,v-y);
        if(d<1e-10)continue;
        // MVT can retain both the main outline and a lower part along
        // exactly the same façade. Keep the taller wall in either order.
        // Opposite-facing courtyard edges and distinct bases stay intact.
        const key=[x,y,u,v,base].join(',');
        const previous=walls.get(key),endVertex=k;
        if(previous!==undefined){
          if(eaves<=data[previous+2*stride+2])continue;
          k=previous;
        }else walls.set(key,k);
        const nx=(v-y)/d,ny=(x-u)/d,width=d*span;
        vertex(x,y,base,nx,ny,0,seed,top);
        vertex(u,v,base,nx,ny,width,seed,top);
        vertex(u,v,eaves,nx,ny,width,seed,top);
        vertex(x,y,base,nx,ny,0,seed,top);
        vertex(u,v,eaves,nx,ny,width,seed,top);
        vertex(x,y,eaves,nx,ny,0,seed,top);
        if(previous!==undefined)k=endVertex;
      }
    }
  }
  return k===data.length?data:data.slice(0,k);

  // Shrink the measured footprint towards its own centre. The two
  // horizontal components encode the smooth ellipsoid surface normal.
  function cap(points,flip,{cx,cy,r},eaves,rise,top,seed){
    function point(p,scale,z,normal){
      const dx=points[p]-cx,dy=points[p+1]-cy;
      const m=normal/Math.hypot(dx,dy);
      vertex(cx+dx*scale,cy+dy*scale,z,dx*m,dy*m,0,seed,top);
    }
    let scale=1,z=eaves,normal=1;
    for(let j=1;j<=steps;j++){
      const theta=Math.PI*.5*j/steps,up=Math.sin(theta);
      const s=Math.cos(theta),h=eaves+rise*up;
      const slope=rise*s/Math.hypot(rise*s,r*up);
      for(let p=0;p<points.length;p+=2){
        const q=(p+2)%points.length,a=flip?q:p,b=flip?p:q;
        point(a,scale,z,normal);point(b,scale,z,normal);
        if(j===steps){vertex(cx,cy,top,0,0,0,seed,top);continue}
        point(b,s,h,slope);
        point(a,scale,z,normal);point(b,s,h,slope);point(a,s,h,slope);
      }
      scale=s;z=h;normal=slope;
    }
  }

  function triangulator(){
    // Vendored Mapbox Earcut 3.2.4, dist/earcut.min.js, UMD wrapper removed.
    // https://github.com/mapbox/earcut/tree/v3.2.4
    /*
ISC License

Copyright (c) 2026, Mapbox

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
    */
    const library={};
    (function(t){"use strict";const n=new Set;let e=!1;function r(t,n,e,r,x){let o=null;if(x===C(t,n,e,r)>0)for(let x=n;x<e;x+=r)o=L(x/r|0,t[x],t[x+1],o);else for(let x=e-r;x>=n;x-=r)o=L(x/r|0,t[x],t[x+1],o);return o&&P(o,o.next)&&(q(o),o=o.next),o}function x(t,r=t){const x=r===t;let o,i=t;do{o=!1,i===i.next||0!==n.size&&n.has(i)||!P(i,i.next)&&0!==O(i.prev,i,i.next)?(x||i!==r)&&(i=i.next,o=!x):((x||i===r)&&(r=i.prev),e=!0,q(i),i=i.prev,o=!0)}while(o||i!==r);return r}function o(t,n,r,o,c){c&&function(t,n,e,r){let x=t,o=0;do{x.z=j(x.x,x.y,n,e,r),Z[o++]=x,x=x.next}while(x!==t);!function(t){if(t<=32){for(let n=1;n<t;n++){const t=Z[n],e=t.z;let r=n-1;for(;r>=0&&Z[r].z>e;)Z[r+1]=Z[r],r--;Z[r+1]=t}return}A.length<t&&(A=new Uint32Array(t),z=new Uint32Array(t),b=new Array(t));for(let n=0;n<t;n++)A[n]=Z[n].z;I(t,Z,A,b,z,0),I(t,b,z,Z,A,8),I(t,Z,A,b,z,16),I(t,b,z,Z,A,24)}(o);let i=null;for(let t=0;t<o;t++){const n=Z[t];n.prevZ=i,i&&(i.nextZ=n),i=n}i.nextZ=null,Z.fill(null,0,o),b.fill(null,0,o)}(t,r,o,c);let y=t,s=!1;for(;t.prev!==t.next;){const a=t.prev,h=t.next;if(O(a,t,h)<0&&(c?l(t,r,o,c):i(t)))n.push(a.i,t.i,h.i),q(t),t=h,y=h;else if((t=h)===y){if(e=!1,t=x(t),e){y=t;continue}if(!s){y=t=f(t,n),s=!0;continue}u(t,n,r,o,c);break}}}function i(t){const n=t.prev,e=t,r=t.next,x=n.x,o=e.x,i=r.x,l=n.y,f=e.y,u=r.y,c=Math.min(x,o,i),y=Math.min(l,f,u),s=Math.max(x,o,i),a=Math.max(l,f,u);let h=r.next;for(;h!==n;){if(h.x>=c&&h.x<=s&&h.y>=y&&h.y<=a&&(x!==h.x||l!==h.y)&&F(x,l,o,f,i,u,h.x,h.y)&&O(h.prev,h,h.next)>=0)return!1;h=h.next}return!0}function l(t,n,e,r){const x=t.prev,o=t,i=t.next,l=x.x,f=o.x,u=i.x,c=x.y,y=o.y,s=i.y,a=Math.min(l,f,u),h=Math.min(c,y,s),p=Math.max(l,f,u),v=Math.max(c,y,s),M=j(a,h,n,e,r),d=j(p,v,n,e,r);let g=t.prevZ;for(;g&&g.z>=M;){if(g.x>=a&&g.x<=p&&g.y>=h&&g.y<=v&&g!==i&&(l!==g.x||c!==g.y)&&F(l,c,f,y,u,s,g.x,g.y)&&O(g.prev,g,g.next)>=0)return!1;g=g.prevZ}let m=t.nextZ;for(;m&&m.z<=d;){if(m.x>=a&&m.x<=p&&m.y>=h&&m.y<=v&&m!==i&&(l!==m.x||c!==m.y)&&F(l,c,f,y,u,s,m.x,m.y)&&O(m.prev,m,m.next)>=0)return!1;m=m.nextZ}return!0}function f(t,n){let e=t,r=!1;do{const x=e.prev,o=e.next.next;S(x,e,e.next,o,!1)&&_(x,o)&&_(o,x)&&(n.push(x.i,e.i,o.i),q(e),q(e.next),e=t=o,r=!0),e=e.next}while(e!==t);return r?x(e):e}function u(t,n,e,r,i){let l=t;do{let t=l.next.next;for(;t!==l.prev;){if(l.i!==t.i&&N(l,t)){let f=E(l,t);return l=x(l,l.next),f=x(f,f.next),o(l,n,e,r,i),void o(f,n,e,r,i)}t=t.next}l=l.next}while(l!==t)}let c=!1;function y(t,n){return t.x-n.x||t.y-n.y||(t.next.y-t.y)/(t.next.x-t.x)-(n.next.y-n.y)/(n.next.x-n.x)}function s(t,n){const e=function(t,n){let e=n;const r=t.x,x=t.y;let o,i=-1/0;if(P(t,e))return e;for(let n=0,l=0;n<p;n++,l+=4){if(x<h[l+1]||x>h[l+3]||h[l]>r||h[l+2]<=i)continue;const f=g(n);e=m(n);do{if(e.prev.next===e){if(P(t,e.next))return e.next;if(x<=e.y&&x>=e.next.y&&e.next.y!==e.y){const t=e.x+(x-e.y)*(e.next.x-e.x)/(e.next.y-e.y);if(t<=r&&t>i&&(i=t,o=e.x<e.next.x?e:e.next,t===r))return o}}e=e.next}while(e!==f)}if(!o)return null;const l=o.x,f=o.y,u=Math.min(x,f),c=Math.max(x,f);let y=1/0;for(let n=0,s=0;n<p;n++,s+=4){if(h[s+2]<l||h[s]>r||h[s+3]<u||h[s+1]>c)continue;const a=g(n);e=m(n);do{if(e.prev.next===e&&r>=e.x&&e.x>=l&&r!==e.x&&F(x<f?r:i,x,l,f,x<f?i:r,x,e.x,e.y)){const n=Math.abs(x-e.y)/(r-e.x);(_(e,t)||e.y===x&&e.next.y===x&&e.next.x>r)&&(n<y||n===y&&(e.x>o.x||e.x===o.x&&w(o,e)))&&(o=e,y=n)}e=e.next}while(e!==a)}return o}(t,n);if(!e)return n;const r=E(e,t);return d(e,r.next.next),x(r,r.next),x(e,e.next)}const a=16;let h=new Float64Array(0),p=0;const v=[],M=[];function d(t,n){let e=t;do{const t=p++;v[t]=e;let r=e.x,x=e.y,o=e.x,i=e.y,l=0;do{const n=e.next;e.z=t,n.x<r&&(r=n.x),n.x>o&&(o=n.x),n.y<x&&(x=n.y),n.y>i&&(i=n.y),e=n}while(++l<a&&e!==n);M[t]=e;const f=4*t;h[f]=r,h[f+1]=x,h[f+2]=o,h[f+3]=i}while(e!==n)}function g(t){let n=M[t];for(;n.prev.next!==n;)n=n.next;return M[t]=n,n}function m(t){let n=v[t];for(;n.prev.next!==n;)n=n.next;return v[t]=n,n}function w(t,n){return O(t.prev,t,n.prev)<0&&O(n.next,t,t.next)<0}const Z=[];let b=[],A=new Uint32Array(0),z=new Uint32Array(0);const U=new Uint32Array(256);function I(t,n,e,r,x,o){U.fill(0);for(let n=0;n<t;n++)U[e[n]>>>o&255]++;let i=0;for(let t=0;t<256;t++){const n=U[t];U[t]=i,i+=n}for(let i=0;i<t;i++){const t=e[i],l=U[t>>>o&255]++;r[l]=n[i],x[l]=t}}function j(t,n,e,r,x){return(t=1431655765&((t=858993459&((t=252645135&((t=16711935&((t=(t-e)*x|0)|t<<8))|t<<4))|t<<2))|t<<1))|(n=1431655765&((n=858993459&((n=252645135&((n=16711935&((n=(n-r)*x|0)|n<<8))|n<<4))|n<<2))|n<<1))<<1}function k(t){let n=t,e=t;do{(n.x<e.x||n.x===e.x&&n.y<e.y)&&(e=n),n=n.next}while(n!==t);return e}function F(t,n,e,r,x,o,i,l){return(x-i)*(n-l)>=(t-i)*(o-l)&&(t-i)*(r-l)>=(e-i)*(n-l)&&(e-i)*(o-l)>=(x-i)*(r-l)}function N(t,n){const e=P(t,n)&&O(t.prev,t,t.next)>0&&O(n.prev,n,n.next)>0;return t.next.i!==n.i&&(e||_(t,n)&&_(n,t)&&(0!==O(t.prev,t,n.prev)||0!==O(t,n.prev,n)))&&!function(t,n){const e=Math.min(t.x,n.x),r=Math.max(t.x,n.x),x=Math.min(t.y,n.y),o=Math.max(t.y,n.y);let i=t;do{const l=i.next;if(i.x>r&&l.x>r||i.x<e&&l.x<e||i.y>o&&l.y>o||i.y<x&&l.y<x)i=l;else{if(i.i!==t.i&&l.i!==t.i&&i.i!==n.i&&l.i!==n.i&&S(i,l,t,n))return!0;i=l}}while(i!==t);return!1}(t,n)&&(e||function(t,n){let e=t,r=!1;const x=(t.x+n.x)/2,o=(t.y+n.y)/2;do{const t=e.next;e.y>o!=t.y>o&&x<(t.x-e.x)*(o-e.y)/(t.y-e.y)+e.x&&(r=!r),e=t}while(e!==t);return r}(t,n))}function O(t,n,e){return(n.y-t.y)*(e.x-n.x)-(n.x-t.x)*(e.y-n.y)}function P(t,n){return t.x===n.x&&t.y===n.y}function S(t,n,e,r,x=!0){const o=O(t,n,e),i=O(t,n,r),l=O(e,r,t),f=O(e,r,n);return(o>0&&i<0||o<0&&i>0)&&(l>0&&f<0||l<0&&f>0)||!!x&&(!(0!==o||!T(t,e,n))||(!(0!==i||!T(t,r,n))||(!(0!==l||!T(e,t,r))||!(0!==f||!T(e,n,r)))))}function T(t,n,e){return n.x<=Math.max(t.x,e.x)&&n.x>=Math.min(t.x,e.x)&&n.y<=Math.max(t.y,e.y)&&n.y>=Math.min(t.y,e.y)}function _(t,n){return O(t.prev,t,t.next)<0?O(t,n,t.next)>=0&&O(t,t.prev,n)>=0:O(t,n,t.prev)<0||O(t,t.next,n)<0}function E(t,n){const e=B(t.i,t.x,t.y),r=B(n.i,n.x,n.y),x=t.next,o=n.prev;return t.next=n,n.prev=t,e.next=x,x.prev=e,r.next=e,e.prev=r,o.next=r,r.prev=o,r}function L(t,n,e,r){const x=B(t,n,e);return r?(x.next=r.next,x.prev=r,r.next.prev=x,r.next=x):(x.prev=x,x.next=x),x}function q(t){t.next.prev=t.prev,t.prev.next=t.next,t.prevZ&&(t.prevZ.nextZ=t.nextZ),t.nextZ&&(t.nextZ.prevZ=t.prevZ),c&&function(t,n){const e=4*t.z;n.x<h[e]&&(h[e]=n.x),n.y<h[e+1]&&(h[e+1]=n.y),n.x>h[e+2]&&(h[e+2]=n.x),n.y>h[e+3]&&(h[e+3]=n.y)}(t.prev,t.next)}function B(t,n,e){return{i:t,x:n,y:e,prev:null,next:null,z:0,prevZ:null,nextZ:null}}function C(t,n,e,r){let x=0;for(let o=n,i=e-r;o<e;o+=r)x+=(t[i]-t[o])*(t[o+1]+t[i+1]),i=o;return x}let D,G,H,J,K,Q=0,R=0;function V(t,n,e,r,x,o){return(e-t)*(o-n)-(r-n)*(x-t)}function W(t,n,e,r,x,o,i,l){const f=t-i,u=n-l,c=e-i,y=r-l,s=x-i,a=o-l,h=f*f+u*u,p=c*c+y*y,v=s*s+a*a,M=h+p+v;return f*(y*v-p*a)-u*(c*v-p*s)+h*(c*a-y*s)<=1e-13*M*M}function X(t){return t-t%3+(t+1)%3}t.default=function(t,e,i=2){const l=e&&e.length,f=l?e[0]*i:t.length;n.size&&n.clear();let u=r(t,0,f,i,!0);const v=[];if(!u||u.next===u.prev)return v;let M=0,g=0,m=0;if(l&&(u=function(t,e,o,i){const l=[];for(let x=0,o=e.length;x<o;x++){const f=r(t,e[x]*i,x<o-1?e[x+1]*i:t.length,i,!1);f===f.next&&n.add(f),l.push(k(f))}l.sort(y),function(t,n){const e=Math.ceil((t+2*n)/a)+n+2;h.length<4*e&&(h=new Float64Array(4*e));p=0}(t.length/i,e.length),d(o,o),c=!0;for(let t=0;t<l.length;t++)o=s(l[t],o);return c=!1,x(o)}(t,e,u,i)),t.length>80*i){M=t[0],g=t[1];let n=M,e=g;for(let r=i;r<f;r+=i){const x=t[r],o=t[r+1];x<M&&(M=x),o<g&&(g=o),x>n&&(n=x),o>e&&(e=o)}m=Math.max(n-M,e-g),m=0!==m?32767/m:0}return o(u,v,M,g,m),v},t.deviation=function(t,n,e,r){const x=n&&n.length,o=x?n[0]*e:t.length;let i=Math.abs(C(t,0,o,e));if(x)for(let r=0,x=n.length;r<x;r++){const o=n[r]*e,l=r<x-1?n[r+1]*e:t.length;i-=Math.abs(C(t,o,l,e))}let l=0;for(let n=0;n<r.length;n+=3){const x=r[n]*e,o=r[n+1]*e,i=r[n+2]*e;l+=Math.abs((t[x]-t[i])*(t[o+1]-t[x+1])-(t[x]-t[o])*(t[i+1]-t[x+1]))}if(0===l){let n=0;for(let r=0;r<t.length;r+=e)n=Math.max(n,Math.abs(t[r]),Math.abs(t[r+1]));return Math.abs(i)<=t.length*n*n*Number.EPSILON?0:1}return Math.abs((l-i)/i)},t.flatten=function(t){const n=[],e=[],r=t[0][0].length;let x=0,o=0;for(const i of t){for(const t of i)for(let e=0;e<r;e++)n.push(t[e]);o&&(x+=o,e.push(x)),o=i.length}return{vertices:n,holes:e,dimensions:r}},t.refine=function(t,n,e=2){const r=t,x=r.length;if(x<6)return;!function(t){(!D||D.length<t)&&(D=new Int32Array(t));(!G||G.length<t)&&(G=new Int32Array(t));(!K||K.length<t)&&(K=new Uint8Array(t));let n=1;for(;n<4*t;)n<<=1;(!H||H.length<n)&&(H=new Int32Array(n),J=new Uint32Array(n));Q=n-1}(x),R++,G.fill(-1,0,x);let o=0;for(let t=0;t<x;t++){const n=r[t],e=r[X(t)],x=n<e?n:e,i=n<e?e:n;let l=(Math.imul(x,2654435761)^Math.imul(i,2246822507))&Q;for(;J[l]===R;){const n=H[l];if(-1!==n){const e=r[n],f=r[X(n)];if(e===x&&f===i||e===i&&f===x){G[t]=n,G[n]=t,H[l]=-1,K[n]=1,D[o++]=n;break}}l=l+1&Q}J[l]!==R&&(H[l]=t,J[l]=R)}for(;o>0;){const t=D[--o];K[t]=0;const x=G[t];if(-1===x)continue;const i=t-t%3,l=x-x%3,f=i+(t+2)%3,u=i+(t+1)%3,c=l+(x+2)%3,y=l+(x+1)%3,s=r[f],a=r[t],h=r[u],p=r[c],v=n[s*e],M=n[s*e+1],d=n[a*e],g=n[a*e+1],m=n[h*e],w=n[h*e+1],Z=n[p*e],b=n[p*e+1];if(!W(v,M,d,g,m,w,Z,b)&&V(v,M,d,g,Z,b)>0&&V(v,M,Z,b,m,w)>0){r[t]=p,r[x]=s;const n=G[c],e=G[f];G[t]=n,-1!==n&&(G[n]=t),G[x]=e,-1!==e&&(G[e]=x),G[f]=c,G[c]=f,-1!==n&&0===K[t]&&(K[t]=1,D[o++]=t),-1!==e&&0===K[x]&&(K[x]=1,D[o++]=x),-1!==G[u]&&0===K[u]&&(K[u]=1,D[o++]=u),-1!==G[y]&&0===K[y]&&(K[y]=1,D[o++]=y)}}},Object.defineProperty(t,"__esModule",{value:!0})})(library);
    return library.default;
  }
}
