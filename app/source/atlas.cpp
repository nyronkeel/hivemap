// Polar mosaic and multi-resolution tile builder. Input rasters are interleaved RGB8.
// Run from project directory, see README.md. Only a narrow stripe is kept in heap.
#include <cstdint>
#include <cstdio>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <vector>
#include <filesystem>
#include <string>
#include <sys/mman.h>
#include <fcntl.h>
#include <unistd.h>
#include <webp/encode.h>
using namespace std;
using u8=unsigned char;
constexpr double pi=3.14159265358979323846;
struct Color {float r,g,b;
 Color operator*(float v) const {return {r*v,g*v,b*v};}
 Color operator+(Color q) const {return {r+q.r,g+q.g,b+q.b};}
};
float sat(float v){return clamp(v,0.f,1.f);}
float smooth(float v){v=sat(v);return v*v*(3-2*v);}
Color mix(Color a,Color b,float t){return a*(1-t)+b*t;}
#include "blocks.hpp"
struct Image {
 Blocks *blocks=nullptr;
 int w,h;const u8* a;
 Image(int width,int height,const string &path):w(width),h(height){
  if(path=="work/nasa.rgb"&&getenv("ATLAS_BLOCKS")){blocks=new Blocks;a=nullptr;return;}
  int fd=open(path.c_str(),O_RDONLY);
  if(fd<0||lseek(fd,0,SEEK_END)!=long(w)*h*3){fprintf(stderr,"Invalid RGB raster %s\n",path.c_str());exit(1);}
  a=(u8*)mmap(nullptr,long(w)*h*3,PROT_READ,MAP_PRIVATE,fd,0);close(fd);
  if(a==MAP_FAILED)exit(2);
 }
 Color read(int x,int y)const{
  if(blocks)return blocks->read(x,y);
  const auto p=a+3*(y*w+x); return {float(p[0]),float(p[1]),float(p[2])};
 }
 Color sample(float x,float y)const{
  x=clamp(x,0.f,w-1.001f);y=clamp(y,0.f,h-1.001f);
  int i=int(x),j=int(y);float u=x-i,v=y-j;
  return mix(mix(read(i,j),read(i+1,j),u),mix(read(i,j+1),read(i+1,j+1),u),v);
 }
};
float lattice(int x,int y){
 uint32_t v=uint32_t(x)*0x7f4a7c15u+uint32_t(y)*0x695a8b2bu;
 v^=v>>16;v*=0x7feb352du;v^=v>>15;v*=0x846ca68bu;v^=v>>16;
 return (v>>8)/16777216.f-.5f;
}
float noise(float x,float y){
 int i=floor(x),j=floor(y);float a=smooth(x-i),b=smooth(y-j);
 return ((1-a)*lattice(i,j)+a*lattice(i+1,j))*(1-b)+((1-a)*lattice(i,j+1)+a*lattice(i+1,j+1))*b;
}
float fold(float x){return abs(x-2*floor(.5f*x)-1);}
u8 quant(float f){return (u8)clamp(f+.5f,0.f,255.f);}

// Two nearest seeds give both a stable ID for the floe and an estimate of
// distance to a fracture. Vary the width along the edge, so some leads
// close entirely and others open into channels bordered by pressure ridges.
struct Floe{float id,gap;};
Floe floe(float x,float y){
 float first=10,second=10,id=0;
 int col=floor(x),row=floor(y);
 for(int j=row-1;j<=row+1;j++)for(int i=col-1;i<=col+1;i++){
  float a=x-i-.5f-.92f*lattice(i,j),b=y-j-.5f-.92f*lattice(j+132,i-515);
  float d=a*a+b*b;
  if(d<first){second=first;first=d;id=lattice(i-871,j+73);}
  else second=min(second,d);
 }
 return {id,sqrtf(second)-sqrtf(first)};
}
void generateIce(){
 auto out=fopen("work/ice.rgb","wbx");
 if(!out)exit(3);
 u8 row[2048*3];
 for(int j=0;j<1536;j++){
  for(int i=0;i<2048;i++){
   float grain=lattice(i,j),chips=noise(i*.31f,j*.31f);
   float x=i+17*noise(i*.013f,j*.013f)+3.6f*noise(i*.081f,j*.081f)+1.6f*chips+1.1f*grain;
   float y=j+14*noise(j*.018f,i*.018f)+3.1f*noise(j*.083f,i*.083f)+1.4f*noise(i*.24f,j*.24f)+.9f*grain;
   float u=.87f*x+.49f*y,v=.87f*y-.49f*x;
   auto slab=floe(u/104,v/63),sheet=floe((x-y*.42f)/42,(y+x*.42f)/18);
   auto rubble=floe(u/7,v/5);
   float stress=noise(u/95,v/72)+.37f*noise(x/24,y/24);
   float lead=slab.gap-.019f-.22f*stress;
   float cut=sheet.gap-.014f-.07f*noise(u/66,v/57);
   float broken=smooth((.094f-lead)*4.3f+.2f*chips);
   float edge=smooth((lead+.03f)/.059f);
   float cracks=smooth((.032f-cut)/.06f)*smooth(.75f+stress);
   float ridge=smooth((.043f-abs(lead-.041f))/.042f);
   float brash=broken*smooth((rubble.gap-.21f)/.24f+.67f*rubble.id);
   float snow=198+23*slab.id+21*sheet.id+19*chips+12*grain+34*ridge-97*cracks+31*stress;
   float dark=27+25*chips+21*grain+140*brash;
   // The two shelf shaders read only rows 11.5–47.5% for offshore ice.
   // Leave the surrounding snow dense for the polar cap and cave relief.
   float offshore=smooth((j-76)/95.f)*smooth((834-j)/102.f);
   float brokenPack=smooth((.097f-.42f*sheet.id-.34f*slab.id-.54f*stress+.12f*rubble.id)*3);
   float density=edge*(1-.83f*offshore*brokenPack);
   float value=dark+(snow-dark)*density;
   row[3*i]=row[3*i+1]=row[3*i+2]=quant(value);
  }
  if(fwrite(row,1,sizeof(row),out)!=sizeof(row))exit(3);
 }
 if(fclose(out))exit(3);
}
#include "islets.hpp"
#include "gaps.hpp"
struct World{
 int pixels=getenv("ATLAS_PREVIEW")?15:60;
 bool packIce=getenv("ATLAS_FLOES")!=nullptr;
 Image day{360*pixels,180*pixels,pixels==15?"work/preview.rgb":"work/nasa.rgb"},green{1254,1254,"work/gr.rgb"},ice{2048,1536,"work/ice.rgb"};
 vector<float> lut, latMap;
 World():lut(2049*1025),latMap(16385){
  auto file=fopen("work/projection.raw","rb");
  if(!file||fread(lut.data(),sizeof(float),lut.size(),file)!=lut.size())exit(6);
  fclose(file); file=fopen("work/lat.raw","rb");
  if(!file||fread(latMap.data(),sizeof(float),latMap.size(),file)!=latMap.size())exit(6);
  fclose(file);
 }
 float longitude(float x,float y){
  float u=clamp((x+180)*2048/360,0.f,2047.999f),v=clamp(y*1024,0.f,1023.999f);
  int k=int(v)*2049+int(u);
  float a=u-int(u),b=v-int(v);
  return x+((1-a)*lut[k]+a*lut[k+1])*(1-b)+((1-a)*lut[k+2049]+a*lut[k+2050])*b;
 }
 // Align the dark rock with the North Pole. Keep the fjords inside the
 // central blank of the historical charts, clear of Greenland and Ellesmere.
 // Everything outside the straits remains in the continuous polar projection.
 Color polar(Color ocean,float x,float y,float r){
  float u=x/.0325f,v=y/(y<0?.0400f:.0317f);
  float limit=max(abs(u),abs(v));
  float micro=noise(20000*x,20000*y),fine=noise(5400*x,5400*y);
  float seabed=12*noise(320*x,320*y)+6*noise(x*1010,y*1010)+3*fine;
  float grain=ice.sample(fold(x*19.7f+.003f*seabed)*2047,fold(y*26.6f+.002f*seabed)*1535).r;
  float iceGlow=smooth((grain+1.55f*seabed-158)/80);
  float shoal=smooth((.064f-r)/.032f);
  float water=smooth((ocean.b-ocean.r-10)/32)*smooth((80-ocean.r)/60);
  Color shelf=Color{5,32,63}+Color{.55,1,1.3}*seabed+Color{20,47,51}*iceGlow;
  Color p=mix(ocean,shelf,water*shoal);
  if(limit>=1)return p;
  float U=u*622+633.f,V=v*621+634.f;
  auto island=green.sample(U,V);
  // A soft chroma key in deep water protects fine skerries, ice and sandbars.
  float cyan=smooth((island.b-island.r-15)/20)*smooth((47-island.r)/32);
  float sea=smooth((max(island.r*2.9f,island.g)-29)/18);
  float dist=hypotf(u,v);
  float weight=max(1-smooth((dist-.59f)/.30f),sea);
  weight*=1-smooth((limit-.984f)/.016f);
  island=island+Color{1,9,13}*cyan;
  float detail=.087f*micro+.054f*fine;
  island=(island+Color{.55,1,1.3}*(cyan*seabed*.45f))*(1+detail*(1-.82f*cyan));
  float snow=smooth((island.r-125)/108)*smooth((island.b-108)/80);
  island=mix(island,island*.87f+Color{12,26,34},snow);
  float ruggedness=clamp(.05f+.095f*micro+.13f*fine,0.f,.21f);
  island=mix(island,Color{144,173,190},ruggedness*smooth((dist-.59f)/.22f)*(1-cyan));
  return mix(p,island,weight);
 }
 Color render(float x,float y) {
  float r=sqrtf(x*x+y*y),micro=noise(x*2450,y*2450),fine=noise(x*713,y*713),detail=micro+.62f*fine;
  float u=x,v=y;
  float f=noise(37*x,37*y)+.55f*noise(118*x,118*y)+.25f*fine;
  Color water={5,29,60},p=water;
  if(r<1.005f){
   float lon=longitude(atan2f(u,v)*(180/pi),r),row=min(16383.99f,r*16384);
   float lat=latMap[int(row)]+(latMap[int(row)+1]-latMap[int(row)])*(row-int(row));
   float X=(lon+180)*pixels-.5f,Y=(90-lat)*pixels-.5f;
   Color earth=day.sample(X,Y);
   float a=smooth((earth.b-earth.r+3)/18)*smooth((120-earth.r)/80);
   Color terrain={earth.r*1.08f+5,earth.g*1.13f+10,earth.b*1.06f+5};
   Color sea={earth.r*.54f+5,earth.g*.78f+23,earth.b*.57f+47};
   if(r>.24f&&a>.01f){
    float ridge=abs(noise(x*92+2*f,y*92+2*f)+fine*.2f);
    float waves=noise(12*x,12*y)+.72f*f+.13f*detail-.46f*ridge;
    float deep=smooth((85-earth.g)/42)*smooth((r-.24f)/.20f);
    auto abyss=Color{6,34,65}+Color{5,17,24}*waves;
    sea=mix(sea,abyss,deep*.975f);
    sea=sea+Color{2,16,19}*smooth((earth.g-37)/46);
   }
   p=mix(terrain,sea,a);
   if(lat<22 && openOcean(lon)){
    float waves=noise(12*x,12*y)+.72f*f+.13f*detail-.46f*abs(noise(x*92+2*f,y*92+2*f)+fine*.2f);
    p=mix(p,Color{6,34,65}+Color{5,17,24}*waves,smooth((22-lat)/5)*(1-smooth((-lat-58)/6)));
   }
   p=p*(1+(1-a)*(.094f*micro+.038f*fine));
   if(r<.235f){
    float frost=smooth((p.r-165)/72)*smooth((p.b-135)/68)*(1-smooth((r-.112f)/.122f));
    float big=noise(x*56,y*56)+.65f*noise(x*153,y*153)+.38f*noise(x*890,y*890);
    float floe=ice.sample(fold(x*3.2f+.03f*big)*2047,fold(y*4.4f+.02f*big)*1535).r;
    float k=clamp(.715f+.00092f*floe+.08f*big+.066f*detail,.58f,1.08f);
    Color firn=Color{204,233,251}*k;
    p=mix(p,firn,frost*.95f);
    float spray=smooth((floe+102*big+21*detail-248)/71)*(1-smooth((r-.055f)/.074f))*a;
    p=mix(p,firn,.43f*spray);
   }
   if(r<.064f)p=polar(p,x,y,r);
  }
  if(r>.79f){
   float depth=noise(12*x,12*y)+.72f*f+.13f*detail-.46f*abs(noise(x*92+2*f,y*92+2*f)+fine*.2f);
   p=mix(p,Color{6,34,65}+Color{5,17,24}*depth,smooth((r-.827f)/.008f));
   if(packIce){
    // Sample complete slabs before clipping them at the shelf. Restrict
    // the transition to the actual edge instead of fading the whole pack.
    float plate=ice.sample(1023.5f+988*x,767.5f+740*y).r;
    float iceAmount=smooth((r-.895f+.052f*f+.00016f*(plate-155)+.005f*detail)/.009f);
    auto shelf=Color{14,55,83}+Color{206,185,170}*sat(.00445f*plate+.05f*detail);
    p=mix(p,shelf,max(iceAmount,smooth((r-.928f)/.024f)));
    p=mix(p,{166,197,215},smooth((r-.976f+.09f*f)/.34f)*.9f);
    return p;
   }
   float a=ice.sample(fold(x*2.7f+.07f*f)*2047,fold(y*3.6f+.03f*f)*1535).r;
   float b=ice.sample(fold((x-y)*7.18f)*2047,fold((x+y)*9.57f)*1535).r;
   float h=clamp(.19f+.0032f*a+.00095f*b+.08f*f+.08f*detail,.02f,1.05f);
   auto shelf=Color{9,36,64}+Color{207,201,187}*h;
   float iceAmount=max(smooth((r-.893f+.047f*f+.00024f*(a-155))/.057f),smooth((r-.79f)/.12f)*smooth((p.r-65)/116)*.9f);
   p=mix(p,shelf,max(iceAmount,smooth((r-.932f)/.053f)));
   p=mix(p,{166,197,215},smooth((r-.976f+.09f*f)/.34f)*.9f);
  }
  return r<.08f?archipelago(p,x,y):p;
 }
};
// Finish land in projected space before any mip reduction. The original
// climate grids vary over many pixels. Recover local slope contrast and
// vary canopy and exposed soil within those cells, without adding RGB
// imagery or any extra browser samples. Keep the existing coasts and ice.
void landDetail(u8* out,const u8* line,const u8* above,const u8* below,int n,int y){
 memcpy(out,line,3*n);
 float v=(2.f*y+1)/n-1.f;
 for(int x=2;x<n-2;x++){
  float u=(2.f*x+1)/n-1.f,r2=u*u+v*v;
  const u8* p=line+3*x;
  if(r2<.0064f||r2>.684f||p[2]>=p[0]||p[1]>211)continue;
  float land=smooth((p[0]-p[2])/18.f)*smooth((211-p[1])/50.f)
             *smooth((r2-.0064f)/.009f)*smooth((.684f-r2)/.024f);
  int i=3*x+1;
  float mean=.25f*(line[i-6]+line[i+6]+above[i]+below[i]);
  float edge=clamp(p[1]-mean,-13.f,13.f);
  float canopy=smooth((p[1]-p[0]+22)/36.f);
  float fleck=lattice(x,y);
  float patch=noise(.447f*x+.312f*y,.447f*y-.312f*x);
  float change=(.44f*edge+(12.f+4.f*canopy)*fleck+12.f*patch)*land;
  out[i-1]=quant(p[0]+change*(1.f+.17f*canopy));
  out[i]=quant(p[1]+change);
  out[i+1]=quant(p[2]+change*.78f);
 }
}
void project(int size,float extent){
 World world;
 vector<u8> row(size*3);
 auto path=(extent<.999f?"work/pole":"work/world")+to_string(size)+".rgb";
 int first=0;
 if(getenv("ATLAS_RESUME")&&filesystem::exists(path)) first=min((long)size,(long)filesystem::file_size(path)/(3*size));
 FILE *file=fopen(path.c_str(),first?"r+b":"wb");
 if(!file || fseek(file,long(first)*size*3,SEEK_SET))exit(3);
 bool finish=size==16384&&extent==1.f&&getenv("ATLAS_FLOES");
 vector<vector<u8>> lines(finish?5:1,vector<u8>(size*3));
 // Regenerate the four context rows if a projection was interrupted.
 int lag=finish?2:0;
 for(int k=max(0,first-2*lag);k<size+lag;k++){
  auto& raw=lines[k%lines.size()];
  if(k<size){
   for(int x=0;x<size;x++){
    auto c=world.render(((2*x+1.f)/size-1)*extent,((2*k+1.f)/size-1)*extent);
    raw[x*3]=quant(c.r);raw[x*3+1]=quant(c.g);raw[x*3+2]=quant(c.b);
   }
  }
  int y=k-lag;
  if(y<first)continue;
  const u8* pixels=lines[y%lines.size()].data();
  if(finish&&y>=2&&y<size-2){
   landDetail(row.data(),pixels,lines[(y-2)%5].data(),lines[(y+2)%5].data(),size,y);
   pixels=row.data();
  }
  if(fwrite(pixels,3,size,file)!=unsigned(size))exit(3);
  if(size>2048&&y%256==255){
    if(world.day.a)madvise((void*)world.day.a,world.day.w*world.day.h*3,MADV_DONTNEED);
    fflush(file);
    posix_fadvise(fileno(file),long(y-255)*3*size,256*3*size,POSIX_FADV_DONTNEED);
  }
  if((y+1)%(size/8)==0){printf("Projected %d/%d\n",y+1,size);fflush(stdout);}
 }
 fclose(file);
}
void pyramid(int z,bool ring=false,bool hive=false){
 int n=z>5?(1<<(z-3)):(1<<z),N=n*512,offset=((1<<z)-n)/2;
 Image full(N,N,(hive?"work/hive":ring?"work/ring":z>5?"work/pole":"work/world")+to_string(N)+".rgb");
 vector<u8> tile(516*516*3);
 for(int j=0;j<n;j++){
  for(int i=0;i<n;i++){
   float dx=max(0,abs(2*i+1-n)-1),dy=max(0,abs(2*j+1-n)-1);
   if(z<=5&&dx*dx+dy*dy>=n*n)continue;
   string dir=string(getenv("ATLAS_DEST")?getenv("ATLAS_DEST"):"outputs/atlas/terrain/")+(hive?"hive/":ring?"ring/":"")+to_string(z)+"/"+to_string(i+offset);
   filesystem::create_directories(dir);
   for(int y=0;y<516;y++){
    int source=3*N*clamp(j*512+y-2,0,N-1);
    for(int x=0;x<516;x++)memcpy(&tile[(y*516+x)*3],full.a+source+3*clamp(i*512+x-2,0,N-1),3);
   }
   u8* encoded=nullptr;
   size_t len=WebPEncodeRGB(tile.data(),516,516,1548,z==5?86:90,&encoded);
   auto file=fopen((dir+"/"+to_string(j+offset)+".webp").c_str(),"wb");
   if(!file||!len||fwrite(encoded,1,len,file)!=len)exit(4);
   fclose(file);WebPFree(encoded);
  }
  madvise((void*)(full.a+long(j)*512*N*3),size_t(512)*N*3,MADV_DONTNEED);
 }
 printf("Level %d ready\n",z);fflush(stdout);
 if(!z||z==6)return;
 auto out=fopen(((hive?"work/hive":ring?"work/ring":z>5?"work/pole":"work/world")+to_string(N/2)+".rgb").c_str(),"wb");
 vector<u8> line(N/2*3);
 for(int y=0;y<N;y+=2){
  auto p=full.a+y*3*N;
  for(int x=0,k=0;x<N*3;x+=6)for(int c=x;c<x+3;c++)
   line[k++]=(p[c]+p[c+3]+p[c+3*N]+p[c+3*N+3]+2)/4;
  if(fwrite(line.data(),3,N/2,out)!=unsigned(N/2))exit(5);
  if(y%256==254)madvise((void*)(full.a+long(y-254)*N*3),size_t(256)*N*3,MADV_DONTNEED);
 }
 fclose(out);
}
int main(int argc,char**argv){
 if(argc>1&&!strcmp(argv[1],"ice")){generateIce();return 0;}
 if(argc>1&&!strcmp(argv[1],"pack")){Blocks::compress();return 0;}
 if(argc>1){if(!strcmp(argv[1],"detail")){pyramid(7);pyramid(6);}else project(atoi(argv[1]),argc>2?atof(argv[2]):1.f);return 0;}
 for(int z=getenv("ATLAS_LEVEL")?atoi(getenv("ATLAS_LEVEL")):5;z>=0;--z)pyramid(z);
 return 0;
}
