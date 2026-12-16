// Build the surrounding salt-patterned ice cells once, off-line.
// Sites are exported by hive.cjs. Use the same warp as Hive.offset().
#define main atlas_main
#include "atlas.cpp"
#undef main
// Each pair of consecutive vertices spans one angular sector around the
// common pole. Its chord has equation nx*x + ny*y = 1 in local coordinates.
struct Band {
 struct Segment {
   float x,y,u,v,inv;
   float squared(float a,float b)const{
     a-=x;b-=y;
     float t=sat((a*u+b*v)*inv);
     a-=t*u;b-=t*v;
     return a*a+b*b;
   }
 };
 int n;
 float nx[64],ny[64];
 Segment side[64];
 // A segment farther than twice a bin's circumradius from the winning
 // distance at its centre cannot win anywhere inside it (triangle inequality).
 // This leaves only a handful of exact segment tests per raster sample.
 static constexpr int bins=64;
 static constexpr float step=4.f/bins;
 vector<uint64_t> nearby;
 void read(FILE* f,float x0,float y0){
   if(fscanf(f,"%d",&n)!=1||n<3||n>64)exit(1);
   float x[64],y[64];
   for(int i=0;i<n;i++){
     if(fscanf(f,"%f%f",&x[i],&y[i])!=2)exit(1);
     x[i]-=x0;y[i]-=y0;
   }
   for(int i=0;i<n;i++){
     int j=(i+1)%n;
     float det=x[i]*y[j]-y[i]*x[j];
     if(!(det>0))exit(1);
     nx[i]=(y[j]-y[i])/det;ny[i]=(x[i]-x[j])/det;
     float u=x[j]-x[i],v=y[j]-y[i];
     side[i]={x[i],y[i],u,v,1.f/(u*u+v*v)};
   }
   nearby.resize(bins*bins);
   for(int j=0;j<bins;j++)for(int i=0;i<bins;i++){
     float d[64],best=1000;
     for(int k=0;k<n;k++){
       d[k]=side[k].squared((i+.5f)*step-2,(j+.5f)*step-2);
       best=min(best,d[k]);
     }
     float bound=sqrtf(best)+1.415f*step;
     for(int k=0;k<n;k++)if(d[k]<=bound*bound)nearby[j*bins+i]|=uint64_t(1)<<k;
   }
 }
 float signedDistance(float x,float y,float angle,float r,float &radial)const{
   int k=min(n-1,int(angle*n));
   float proj=nx[k]*x+ny[k]*y;
   // Preserve the approved *radial* ice thickness even on steep facets.
   radial=proj>0?abs(r-r/proj):1.f;
   int i=int((x+2)/step),j=int((y+2)/step);
   uint64_t set=abs(x)<2&&abs(y)<2&&i<bins&&j<bins?nearby[j*bins+i]:~uint64_t(0)>>(64-n);
   float best=1000;
   for(;set;set&=set-1)best=min(best,side[__builtin_ctzll(set)].squared(x,y));
   return (proj>=1?1.f:-1.f)*sqrtf(best);
 }
};
struct Site {
 float x,y,level,poleX,poleY,ax,ay;
 int ring,belts;
 Band bands[3];
};
float span;
struct HivePlate{
 Image ice{2048,1536,"work/ice.raw"}, rock{524,250,"work/rock.raw"},field{566,256,"work/field.raw"},center{1152,1152,"work/center.raw"};
 Image taiga{492,168,"work/taiga.raw"},dunes{352,164,"work/dunes.raw"},abyss{590,500,"work/abyss.raw"};
 Site sites[61];
 float rims[512][2];
 float distances[61][61];
 vector<int> nearby[64][64];
 // h remains the legacy relative relief mask used in the overview.
 // floorZ is a signed, absolute world elevation, including the seabed.
 float h=0,floorZ=0,glacier=0;
 HivePlate(){
   FILE* f=fopen("work/sites.dat","rb");int n;
   if(!f||fscanf(f,"%f%d",&span,&n)!=2||n!=61)exit(1);
   for(int i=0;i<n;i++){
     auto &s=sites[i];
     if(fscanf(f,"%f%f%d%d%f",&s.x,&s.y,&s.ring,&s.belts,&s.level)!=5||
        s.belts<0||s.belts>3||!isfinite(s.level))exit(1);
     if(s.belts){
       if(fscanf(f,"%f%f",&s.poleX,&s.poleY)!=2)exit(1);
       for(int j=0;j<s.belts;j++)s.bands[j].read(f,s.poleX,s.poleY);
     }
     float angle=2.f*pi*lattice(i,458);
     s.ax=cosf(angle);s.ay=sinf(angle);
   }
   fclose(f);
   f=fopen("work/rims.dat","rb");
   if(!f||fread(rims,sizeof(float),1024,f)!=1024)exit(1);
   fclose(f);
   for(int i=0;i<n;i++)for(int j=0;j<n;j++)
    distances[i][j]=i==j?0:.5f/hypotf(sites[i].x-sites[j].x,sites[i].y-sites[j].y);
   for(int j=0;j<64;j++)for(int i=0;i<64;i++){
     float x=(i-31.5f)*span/32,y=(j-31.5f)*span/32;
     for(int k=0;k<61;k++)if(hypotf(sites[k].x-x,sites[k].y-y)<3.6f)nearby[j][i].push_back(k);
   }
 }
 float sm(float a,float b,float x){return smooth((x-a)/(b-a));}
 // Invert the same three radial intervals used by the interactive chart.
 // Keep all physical Earth samples unchanged inside the Antarctic shelf.
 Color chart(float x,float y,float r){
   constexpr float inner=123.f/448.f,outer=233.f/448.f,start=.835f*inner,end=.745f;
   if(r>start&&r<end){
     float i=atan2f(y,x)*(256.f/pi),t=i-floorf(i);
     int k=int(floorf(i))&511,j=(k+1)&511;
     float a=(1-t)*rims[k][0]+t*rims[j][0],b=(1-t)*rims[k][1]+t*rims[j][1];
     float src=r<=a?start+(r-start)*(inner-start)/(a-start):
          r<=b?inner+(r-a)*(outer-inner)/(b-a):outer+(r-b)*(end-outer)/(end-b);
     x*=src/r;y*=src/r;
   }
   return center.sample(575.5f+x*512,575.5f+y*512);
 }
 // One pixel scale along both axes. Rotate the source photographs through
 // different angles to avoid repeating the same catchments across biomes.
 Color photo(const Image &image,float x,float y){
   return image.sample(fold(x/(image.w-1))*(image.w-1),fold(y/(image.h-1))*(image.h-1));
 }
 // The same ice facies grow on the inner ridges and the shared divides.
 // Large pressure cracks follow two independent stress directions. Local
 // fractures, grounded floes and blue ice are modulated by a MODIS sample.
 Color iceFace(float x,float y,float uplift,float rough,float rake,float m,float f,float g){
   float line=noise(12*x+4*y+.19f*m,7*y-2*x+.12f*f)+.032f*f+.011f*g;
   float split=noise(7*x-10*y+.16f*m,18*y+8*x+.08f*f)+.04f*rake;
   float crack=sm(.045f,.004f,abs(line))+.68f*sm(.037f,.002f,abs(split-.06f));
   float lip=sm(.045f,.006f,abs(line+.062f));
   float firn=sm(.04f,.78f,uplift+.22f*rough+.12f*m+.17f*rake);
   Color tint=mix(Color{86,154,181},Color{222,237,243},.08f+.9f*firn);
   tint=mix(tint,Color{28,95,127},sat(crack)*(.40f-.13f*firn));
   float grain=clamp(1+.076f*f+.20f*rough+.16f*rake+.04f*g+.038f*m,.67f,1.14f);
   return tint*grain+Color{20,18,14}*lip;
 }
 float fb(float x,float y){
   float k=0,amp=1;
   for(int i=0;i<5;i++){
    k+=amp*noise(x,y);
    float a=1.67f*x+1.29f*y;
    y=1.67f*y-1.29f*x;x=a;amp*=.54f;
   }
   return k;
 }
 Color render(float x,float y){
   h=glacier=floorZ=0;
   float r=sqrtf(x*x+y*y);
   if(r<=1)return chart(x,y,r);
   float bowl=.0128f*clamp(x*x+y*y-2.f,0.f,80.f);
   floorZ=bowl;
   float mass=fb(x*.9,y*.9),m=fb(x*7,y*7),f=fb(x*36,y*36),g=noise(x*394,y*394);
   Color mist=Color{39,68,99}+Color{38,53,62}*(mass+.54f*m+.16f*f);
   if(r>9.29f)return mist;
   auto &local=nearby[int(y*32/span+32)][int(x*32/span+32)];
   // Match Hive.offset at the ice, glass sockets and water boundaries.
   float warp=.18f+.10f*sm(1.65f,2.75f,r);
   float u=x+warp*(.109f*sinf(2.46f*y+1.28f*x)+.033f*sinf(4.36f*x-3.17f*y)+.008f*cosf(9.1f*y+6*x));
   float v=y+warp*(.118f*sinf(2.17f*x-1.03f*y)+.037f*sinf(4.32f*y+2.75f*x)+.009f*sinf(8*x-7.2f*y));
   float z[61],d=999;
   int id=-1;
   for(int j:local){
     float dx=sites[j].x-u,dy=sites[j].y-v;
     z[j]=dx*dx+dy*dy;
     if(z[j]<d){id=j;d=z[j];}
   }
   if(id<0)return mist;
   float edge=5,second=5,highWater=sites[id].level;
   for(int j:local)if(j!=id&&(sites[id].ring!=4||sites[j].ring!=4)){
     float t=(z[j]-d)*distances[id][j];
     // At a triple junction use all three adjacent sea levels. Fade out
     // each constraint in the interior, independently of neighbour order.
     highWater=max(highWater,sites[j].level-3.f*max(t-.05f,0.f));
     if(t<edge){
       second=edge;edge=t;
     }else second=min(t,second);
   }
   const auto &s=sites[id];
   float rough=photo(ice,x*432+21*m,y*432+16*mass).r/255-.57f;
   float rake=photo(ice,(x-y)*161+12*mass,(x+y)*161+9*m).r/255-.57f;
   float bend=f+.55f*rough+.25f*g;
   // Long variations in accumulation interrupted by smaller calving bays.
   // All width and fracture fields use common world coordinates. Adjacent
   // cells share identical ice at the divide, even for unequal water levels.
   float drift=noise(x*1.04f-y*.53f+.16f*m,y*1.48f+x*.31f+.13f*mass);
   float scallop=.036f*m+.015f*bend+.011f*rake+.003f*g;
   // Keep the broad ice shelf. A junction already grows wider where three
   // shelves meet, so give it only a small additional shoulder.
   float radius=clamp(.190f+.095f*drift+.044f*mass+.026f*sm(.5f,.08f,second)+.68f*scallop,.138f,.250f);
   // Leave the corners of the main cell accessible to the coastal shelf.
   radius+=(.164f-radius)*(.64f*(1.f-sm(1.64f,1.98f,r)));
   if(!id)radius=min(radius,edge+max(.0f,r-1.015f)*.92f);
   float wall=sm(radius+.012f,radius-.017f,edge);
   float surf=sm(radius+.18f,radius+.012f,edge);
   float a=x-s.x,b=y-s.y,w=fb(1.57f*x+mass,1.57f*y+m*.21f);
   float km=(lattice(id,981)+.5f);
   float arid=lattice(id,198)+.5f;
   float continent=fb(x*1.64f+mass*.91f+.086f*m,y*1.64f+mass*.54f-.126f*m);
   float peak=fb(x*4.51f+.24f*w,y*4.51f+mass*.28f);
   float range=1-abs(peak*1.85f);
   // A basin lies between its two neighbouring ice fronts. Measure the
   // distance from each bank separately, so a mainland cannot run through
   // a wall even where the width of the ice or the sea changes abruptly.
   float pack=0,shoal=0,band=1000;
   float inner=1000,outer=edge-radius-.012f,spur=1000;
   float dx=s.belts?x-s.poleX:a-.32f*lattice(id,455);
   float dy=s.belts?y-s.poleY:b-.28f*lattice(id,679);
   float dist=hypotf(dx,dy),along=dx*s.ax+dy*s.ay,across=dy*s.ax-dx*s.ay;
   int basin=0;
   if(s.belts){
     float angle=atan2f(dy,dx)*(1.f/(2.f*pi));
     if(angle<0)angle+=1;
     for(int i=0;i<s.belts;i++){
       float width=.0185f+.009f*lattice(id,93+i)+.009f*m+.006f*mass+.004f*bend+.011f*drift;
       width=clamp(width+.012f*sm(.22f,.48f,w),.0125f,.037f);
       float radial,side=s.bands[i].signedDistance(dx,dy,angle,dist,radial);
       band=min(band,radial/width);
       float margin=min(abs(side),radial)-1.16f*width;
       if(side>0){inner=min(inner,margin);basin++;}
       else outer=min(outer,margin);
     }
   }
   // The main finger, its fork and any polar pool have separate end
   // caps. Their true widths set the beach setback, including at a fork.
   if(id&&s.ring<4&&lattice(id,313)<.12f){
     float end=max(0.f,.12f+.64f*lattice(id,117));
     float t=sm(end-.018f,end+.41f,along);
     float trail=across-t*(.19f*w+.053f*m+.015f*bend+.16f*along*lattice(id,197));
     float width=(.005f+.009f*t+.005f*sm(.36f,.063f,edge))*(1+.47f*m+.32f*drift);
     auto ridge=[&](float distance,float halfWidth){
       band=min(band,distance/halfWidth);
       spur=min(spur,distance-1.16f*halfWidth);
     };
     ridge(hypotf(trail,max(0.f,end-along)),max(.004f,width));
     if(lattice(id,192)>.19f){
       float fork=trail-(along-.65f)*(.38f+.21f*arid)-.029f*m;
       ridge(hypotf(fork,max(max(.29f-along,along-.65f),0.f)),.006f+.002f*t);
     }
     if(end==0.f)ridge(hypotf(along,across*1.6f),.039f+.035f*km+.021f*m);
   }
   if(band<2.f){
     pack=sm(1.16f,.84f,band);
     shoal=sm(1.96f,1.02f,band);
   }
   float height=-.39f;
   if(id&&s.ring<4){
     // Allocate a winding passage *before* growing either bank. Adjacent
     // basins favour different arcs. Within the first loop the passage
     // crosses the pole obliquely, avoiding a concentric island at its hub.
     float span=max(.035f,outer+(basin?inner:dist));
     float bias=lattice(id,573+basin);
     float lobe=(basin&1?along:-across)/(.08f+dist);
     float split=clamp(.50f+.20f*lobe+.29f*w+.22f*m+.25f*bias,.19f,.81f);
     float channel=basin?inner-span*split:
       across+.41f*along*along/span+span*(.44f*bias+.31f*w+.15f*m+.037f*f);
     bool low=basin&&channel<0;
     float bank=low?inner:outer;
     float room=basin?span*(low?split:1-split):span*.79f;
     float gap=clamp(span*(.064f+.045f*mass+.067f*w+.04f*f)+.007f,.012f,.084f);
     // Distance across the bank controls the broad shelf. A second,
     // shorter wave cuts it into capes, narrow ranges and scattered keys.
     float arc=(low?-1.f:1.f)*(lobe+.74f*bias);
     float coast=.29f+.17f*arc+.56f*continent+.24f*w+.24f*m+.128f*f+.058f*rough+.022f*g;
     height=coast-.50f*bank/room;
     // Small headlands turn along the fingers instead of ending in a
     // straight cut. Keep the strait clear even at maximum noise uplift.
     float finger=.095f+.24f*w+.18f*m+.10f*f+.07f*rough-2.95f*spur;
     height=max(height,finger);
     float shore=min(min(inner,outer),spur);
     float inlet=clamp(.017f+.082f*room+.083f*m+.047f*f+.024f*rough+.034f*w,.005f,.124f);
     float clear=min(shore-inlet,abs(channel)-gap);
     height=min(height,clear*6.4f-.027f);
   }
   // A shallow continental platform gives way to a steep shelf break,
   // ridged abyssal plain and, near the ice, submerged moraines.
   float offshore=max(0.f,-height);
   float depth=.005f+.041f*sm(.0f,.20f,offshore)+
     (.118f+.065f*km+.031f*w+.019f*mass)*sm(.14f,.59f,offshore);
   depth=clamp(depth+.011f*m*sm(.03f,.35f,offshore),.005f,.27f);
   float toe=max(surf,shoal);
   depth=depth*(1-.82f*toe)+.004f*toe;
   floorZ=s.level-depth;
   // Ocean bathymetry from the Pacific, warped gently into the shelf.
   // Deep water absorbs red first, then green. The visible bottom fades
   // before the open sea instead of tracing a uniform contour on land.
   Color bottom=photo(abyss,229*x+107*y+27*mass,229*y-107*x+10*m);
   float waterDepth=max(0.f,depth+.00022f*(35-clamp(bottom.b,12.f,88.f)));
   float transmission=expf(-24*waterDepth);
   float sediment=sm(-.132f,-.012f,height+.023f*f+.011f*rough);
   float shelf=transmission*(.72f+.24f*km+.17f*m+.1f*f);
   float aqua=.33f+.18f*w+.44f*km+.12f*m+.04f*f;
   Color sea=Color{3,10,26}+Color{1,22,31}*aqua+bottom*(.6f-.23f*transmission);
   sea=sea+Color{1,62,69}*shelf+Color{14,58,50}*(sediment*shelf)+
       Color{6,21,24}*surf+Color{3,10,13}*(rough+.19f*g+.23f*rake);
   if(height>-.02f&&wall<1){
     float alpine=sm(.035f,.46f,height)*sm(.24f,.97f,range+.13f*f+.09f*m);
     float upland=sm(.018f,.67f,height);
     Color basalt=photo(rock,334*x-95*y+9*w,334*y+95*x+7*mass);
     float erosion=clamp((basalt.g-95)/125,-.7f,.7f);
     float peakHeight=.009f+.064f*upland+(.087f+.032f*erosion)*alpine+.011f*m+.007f*bend;
     if(height>0)floorZ=s.level+clamp(peakHeight,.009f,.18f)*sm(0,.039f,height);
     float dry=arid+.48f*w+.44f*mass+.18f*f+.09f*m;
     Color farms=photo(field,324*x+84*y+13*w,324*y-84*x-8*m);
     Color forests=photo(taiga,262*x+172*y+8*m,262*y-172*x+9*mass);
     Color sand=photo(dunes,143*x-221*y-12*m,143*y+221*x+6*w);
     Color low=mix(forests*1.12f+Color{4,20,14},farms+Color{16,17,10},sm(.12f,.56f,dry));
     low=mix(low,sand,sm(.41f,.93f,dry));
     Color land=mix(low,basalt*.87f+Color{19,17,13},alpine);
     float snow=sm(.81f,1.18f,alpine+.23f*height+.16f*f+.12f*rough+.21f*erosion+(.5f-km)*.25f);
     land=mix(land,Color{202,221,228}*(1+.18f*erosion+.1f*rough),snow);
     land=mix(land,Color{204,187,144},.63f*sm(.055f,-.004f,height));
     float shade=clamp(1+.15f*f+.061f*g+.18f*m+.095f*erosion,.69f,1.24f);
     sea=mix(sea,land*shade,sm(-.02f,.017f,height));
     h=sat(.08f+height*.44f+alpine*.66f)*sm(.0,.06,height);
   }
   if(shoal>0){
     float ridge=sm(1.09f,.18f,band-.21f*bend);
     Color iceTint=iceFace(x,y,.23f+.63f*ridge,rough,rake,m,f,g);
     sea=mix(sea,iceTint,pack);
     h=h*(1-pack)+pack*sat(.31f+.30f*ridge+.16f*bend);
     glacier=pack;
     float spire=clamp(.054f+.022f*ridge+.02f*m+.013f*rough+.011f*bend,.055f,.093f);
     float iceZ=s.level+spire*sm(1.1f,.45f,band)-.012f*sm(.85f,1.12f,band);
     floorZ+=sm(1.3f,.93f,band)*(iceZ-floorZ);
   }
   if(!id){
     Color c=center.sample(575.5f+x*512,575.5f+y*512);
     sea=mix(c,sea,sm(.959,1.099,r+.044*m));
   }
   // The last row sits against talus, without phantom exterior basins.
   if(s.ring==4)floorZ=bowl-.007f;
   // Glacial divides have two benches, pressure ridges and broken seracs.
   // The broad cap meets the same absolute elevation from either side.
   float bank=sat(edge/radius);
   if(wall>0){
     float joint=noise(14.f*x+4.7f*y+.29f*m,8.f*y-2.3f*x+.28f*mass);
     float branch=noise(x*6.f-y*10.f+.24f*mass,x*22.f+y*9.f+.14f*m);
     float cracks=max(sm(.072f,.014f,abs(joint+.081f*bend)),.86f*sm(.052f,.008f,abs(branch-.10f+.044f*bend)));
     float seams=sm(.031f,.0f,abs(edge+.008f*bend));
     float shoulder=bank-.061f*m-.048f*rough-.029f*f;
     float relief=.32f*sm(1.05f,.80f,shoulder)+.36f*sm(.87f,.56f,shoulder)+.32f*sm(.59f,.16f,shoulder);
     float pressure=sm(.078f,.012f,abs(shoulder-.59f+.09f*joint));
     float spine=clamp(.103f*drift+.064f*mass+.065f*m+.031f*rough+.019f*f+
                      .019f*seams-.036f*cracks,-.108f,.109f);
     // Keep a continuous load-bearing core at the shared membrane. Enforce
     // the same bound on both sides even across three-way junctions.
     float top=max(max(bowl+.26f+spine,highWater+.069f),bowl+.222f);
     float ramp=s.ring==4?bowl:s.level;
     // Bring the foot of the wall up through the water at the mapped
     // shoreline. Ease the bed into it without a vertical skirt.
     float iceZ=ramp+(top-ramp)*relief+.028f*pressure;
     float coverage=wall*sm(1.001f,1.047f,r);
     floorZ+=coverage*(iceZ-floorZ);
     glacier=max(glacier,coverage);
     Color iceColor=iceFace(x,y,.10f+.8f*relief,rough,rake,m,f,g);
     iceColor=iceColor+Color{19,17,13}*(.57f*seams+.47f*pressure-.65f*cracks);
     sea=mix(sea,iceColor,wall);
     h=max(h,wall*sat(.27f+.49f*relief+.14f*seams+.2f*bend+.15f*rough));
   }
   if(!id)floorZ*=sm(1.f,1.037f,r);
   if(s.ring==4){
     // Only the perimeter touches the talus. Do not extrude the ghost
     // cells' bisectors past the last complete row of inner membranes.
     float melt=sm(.045f,.42f,edge+.07f*m);
     float dirt=sm(.14f,.76f,edge+.21f*m+.13f*mass+.12f*bend);
     Color till=mix(Color{92,135,162},Color{52,46,44},dirt);
     Color band=mix(Color{163,196,210},till,melt);
     float grain=clamp(.86f+.45f*rough+.55f*f+.33f*rake+.17f*g+.14f*m,.39f,1.44f);
     sea=mix(band*grain,sea,wall);
   }
   float shade=sm(7.22f,8.99f,r+.27f*mass+.14f*m);
   sea=sea*(1-.43f*shade)+Color{4,6,9}*shade;
   return mix(sea,mist,sm(8.92f,9.29f,r));
 }
};
void plate(int n){
 HivePlate world;
 FILE* fp=fopen(("work/hive"+to_string(n)+".rgb").c_str(),"wb");
 vector<u8> row(n*3),elevation(n);
 FILE* dem=n==8192?fopen("work/hiveHeight.raw","wb"):nullptr;
 for(int y=0;y<n;y++){
   float v=((2.f*y+1)/n-1)*span;
   for(int x=0;x<n;x++){
     float u=((2.f*x+1)/n-1)*span;
     Color c=world.render(u,v);
     row[3*x]=quant(c.r);row[3*x+1]=quant(c.g);row[3*x+2]=quant(c.b);
     elevation[x]=quant(255*world.h);
   }
   if(fwrite(row.data(),3,n,fp)!=size_t(n))exit(4);
   if(dem&&fwrite(elevation.data(),1,n,dem)!=size_t(n))exit(4);
   if(y%1024==0){printf("Hive row %d / %d\n",y,n);fflush(stdout);}
 }
 fclose(fp);if(dem)fclose(dem);
}
void overview(){
 Image src{2048,2048,"work/hive2048.rgb"};
 FILE* in=fopen("work/hiveHeight.raw","rb");
 vector<u8> data(2048*2048*4),rows(8192*4);
 for(int y=0;y<2048;y++){
   if(fread(rows.data(),8192,4,in)!=4)exit(4);
   for(int x=0;x<2048;x++){
    int sum=0;
    for(int j=0;j<4;j++)for(int i=0;i<4;i++)sum+=rows[j*8192+x*4+i];
    int k=4*(y*2048+x);
    memcpy(&data[k],src.a+(y*2048+x)*3,3);
    data[k+3]=min(255,128+(sum+16)/32);
   }
 }
 fclose(in);
 u8 *encoded=nullptr;
 size_t len=WebPEncodeRGBA(data.data(),2048,2048,8192,91,&encoded);
 FILE* out=fopen("work/hive.webp","wb");
 if(!out||!len||fwrite(encoded,1,len,out)!=len)exit(4);
 fclose(out);WebPFree(encoded);
}
// A separate lossless surface is needed: the legacy texture alpha only
// describes relief above sea level, and does not include basin depths.
void basinMap(){
 constexpr int n=2048;
 HivePlate world;
 vector<u8> data(n*n*3);
 for(int y=0;y<n;y++){
   float v=((2.f*y+1)/n-1)*span;
   for(int x=0;x<n;x++){
     float u=((2.f*x+1)/n-1)*span;
     world.render(u,v);
     int k=(y*n+x)*3;
     int elev=int(roundf((world.floorZ+.5f)*16384.f));
     if(elev<0||elev>65535)exit(4);
     data[k]=u8(elev>>8); data[k+1]=u8(elev&255);
     data[k+2]=quant(255*world.glacier);
   }
 }
 u8 *encoded=nullptr;
 size_t bytes=WebPEncodeLosslessRGB(data.data(),n,n,n*3,&encoded);
 FILE* out=fopen("work/basin.webp","wb");
 if(!out||!bytes||fwrite(encoded,1,bytes,out)!=bytes)exit(4);
 fclose(out);WebPFree(encoded);
}
int main(int argc,char**argv){
 if(argc>1&&string(argv[1])=="basin")basinMap();
 else if(argc>1)plate(atoi(argv[1]));
 else {for(int z=4;z>=0;--z)pyramid(z,false,true);overview();}
}
