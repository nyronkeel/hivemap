// Offline orthographic texture baking for tree-import.py. A different layer
// owns each depth interval, so branches behind the first one still survive.
#include <algorithm>
#include <cmath>
#include <cstdint>

struct Vertex { float x,y,z,u,v; };
struct Color { uint8_t r,g,b,a; };

extern "C" void project(int w,int h,int layers,Color* out,float* zbuf,int tw,int th,
                        const Color* tex,const Vertex* points,int count,const int* tri){
  for(int n=0;n<count;n++,tri+=3){
    const Vertex a=points[tri[0]],b=points[tri[1]],c=points[tri[2]];
    const float bx=b.x-a.x,by=b.y-a.y,cx=c.x-a.x,cy=c.y-a.y;
    const float det=bx*cy-cx*by;
    if(std::abs(det)<1e-8f)continue;
    int x0=std::max(0,int(std::floor(std::min({a.x,b.x,c.x}))));
    int y0=std::max(0,int(std::floor(std::min({a.y,b.y,c.y}))));
    int x1=std::min(w,int(std::ceil(std::max({a.x,b.x,c.x}))));
    int y1=std::min(h,int(std::ceil(std::max({a.y,b.y,c.y}))));
    for(int y=y0;y<y1;y++)for(int x=x0;x<x1;x++){
      float dx=x+.5f-a.x,dy=y+.5f-a.y;
      float s=(dx*cy-dy*cx)/det,t=(dy*bx-dx*by)/det,r=1-s-t;
      if(r<0||s<0||t<0)continue;
      float z=r*a.z+s*b.z+t*c.z;
      int layer=std::clamp(int(z*layers),0,layers-1);
      int addr=(layer*h+y)*w+x;
      if(zbuf[addr]>=z)continue;
      float u=r*a.u+s*b.u+t*c.u,v=r*a.v+s*b.v+t*c.v;
      int tx=std::min(int((u-std::floor(u))*tw),tw-1);
      int ty=std::min(int((v-std::floor(v))*th),th-1);
      const Color col=tex[ty*tw+tx];
      if(col.a<60)continue;
      out[addr]=col;
      zbuf[addr]=z;
    }
  }
}
