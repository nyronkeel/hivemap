// Synthetic geography outside the Antarctic shelf.
#define main inner_main
#include "atlas.cpp"
#undef main
constexpr float inner=123.f/448.f, wall=233.f/448.f;
struct Belt{
 Image coast{4096,4096,"work/coast.rgb"},ice{2048,1536,"work/ice.raw"};
 Image rock{2080,1000,"work/hills.raw"},plain{1700,890,"work/field.raw"};
 Image middle{4096,4096,"work/base.raw"};
 float sm(float a,float b,float t){return smooth((t-a)/(b-a));}
 float cloud(float x,float y){
   return noise(x,y)+.52f*noise(1.7*x-1.6*y,1.7*y+1.6*x)+.27f*noise(x*5,y*5)+.12f*noise(13*x,13*y);
 }
 float elevation=0,land=0;
 Color render(float x,float y){
  float r=sqrtf(x*x+y*y);
  elevation=land=0;
  if(r<=inner*.894f)return middle.sample((x/inner+1)*2048-.5f,(y/inner+1)*2048-.5f);
  float large=cloud(x*9,y*9),m=cloud(x*47,y*47),f=noise(x*420,y*420),grain=noise(x*3800,y*3800);
  float u=x+.0038f*m+.0016f*f+.00055f*grain;
  float v=y+.0038f*noise(x*51+41,y*51)+.0019f*noise(x*297,y*297)+.0008f*noise(x*1270,y*1270);
  auto mask=coast.sample(2047.5f+2048*u,2047.5f+2048*v);
  if(r>1.0f)mask={0,0,255};
  float shoal=expf(-.019f*mask.b),reef=expf(-.105f*mask.b);
  float fold1=ice.sample(fold(x*2.7+.054*large+.014*m)*2047,fold(y*3.6+.06*large+.015*m)*1535).r;
  float fold2=ice.sample(fold((x-y)*4.3+.012*m)*2047,fold((x+y)*5.7+.012*m)*1535).r;
  float fjord=.0031f*fold1+.0015f*fold2-.66f;
  float coarse=.013f*large+.009f*m+.003f*f;
  float fine=.0038f*f+.0014f*grain+.005f*fjord;
  float radius=r+coarse+fine;
  auto spot=[&](float cx,float cy,float sx,float sy){
   float dx=(444+x*448-cx)/sx,dy=(447+y*448-cy)/sy;
   return sqrtf(dx*dx+dy*dy);
  };
  // Narrow breaches in the first ice wall and a corrugated glacial backbone
  // in the second, including the elbow and the northern natural harbour.
  float gate=sm(.064,.005,abs(x+.025f+m*.014f))*sm(-.22,-.24,y)
            +.76f*sm(.039,.002,abs(y-.017f+m*.007f))*sm(.21,.24,x)
            +.86f*sm(.05,.01,abs(x+.165f+.01f*f))*sm(.13,.2,y);
  float pack1=max(sm(inner+.008f,inner-.007f,radius+.012f*gate),sm(inner+.001f,inner-.004f,r));
  float shelf=abs(r-wall+.0038f*large+.0031f*m+.0024f*f+.0012f*grain+.0035f*fjord);
  float pack2=sm(.016,.008,shelf-.004f*m-.003f*fjord);
  float glacier=sm(.006f,.014f,shelf)*sm(.027f,.014f,shelf-.012f*large-.004f*f);
  float d=spot(423,178,73,60)+coarse*17+fine*21+(.12f*sin(x*48)+.09f*sin(y*71));
  float pass=sm(1.11,.96,d)*sm(.62,.82,d)*sm(.81,.45,spot(423,180,164,135))*.58f;
  float cliff=sm(1.08,.94,spot(650,430,18,44)+coarse*27+fine*21+sin(93*y)*.18f);
  float belt=max(max(cliff,pass),glacier);
  float pack=max(pack1,pack2);
  // The free edge consists of eight regions, not a third circular cutout.
  // Clockwise azimuth, origin at the top of the guide.
  float angle=atan2f(x,-y)*float(180/pi);
  float a=angle+coarse*95+fine*128;
  auto zone=[&](float from,float to){return sm(from-4,from+4,a)*sm(to+4,to-4,a);};
  float forest=zone(-17,13), frozen=zone(13,75), volcano=zone(75,115);
  float abyss=zone(115,160), dunes=zone(-162,-111), steppe=zone(-111,-70), granite=zone(-70,-17);
  float marsh=sat(1-forest-frozen-volcano-abyss-dunes-steppe-granite);
  float frontier=.866f+.018f*marsh+.025f*granite+.011f*dunes-.013f*volcano;
  float margin=radius-frontier+.018f*large+.009f*m;
  float ground=sm(-.009,.001,margin+.008f*fjord+.002f*grain)*(1-abyss);
  // Exposed lagoons in the north-east and west.
  ground*=sm(.91,1.11,min(spot(781,119,27,21),spot(111,139,24,20))+coarse*28+fine*38);
  float mineral=sm(.0,.038,margin+.014f*fjord);
  float tidal=marsh*sm(.82,.95,r)*sm(.6,.03,margin);
  ground*=1-tidal*sm(-.46,.35,.06f+m+.72f*f+.65f*fjord+.34f*grain);
  float shallows=sm(.22,.86,shoal+.26f*fjord+.25f*f+.42f*m)*sm(0,.4,shoal);
  float water=large+.62f*m+.21f*fjord+.115f*f+.03f*grain;
  float seaShelf=expf(-abs(margin)*43)*(1-abyss)+.65f*expf(-shelf*58)+.82f*expf(-abs(r-inner)*49);
  Color c=Color{5,35,72}+Color{4,17,27}*water+Color{5,46,55}*(shoal+.13f*reef)+Color{8,40,47}*seaShelf;
  c=c+Color{12,47,41}*shallows;
  c=mix(c,Color{3,18,43}+Color{3,10,19}*water,.81f*abyss*sm(.79,.99,r)*(1-shoal));
  // Thin reef chains in the two ocean gyres.
  float gyre=max(sm(1,.6,spot(731,347,36,118)),sm(1,.6,spot(279,707,94,90)));
  c=c+Color{20,65,71}*(gyre*sm(.43,.79,.28f+fjord+f*.37f+m*.28f+grain*.17f));
  float k=clamp(.81f+.49f*fjord+.12f*large+.18f*m+.12f*f+.10f*grain,.39f,1.12f);
  Color snow=Color{213,233,245}*k+Color{0,7,9};
  float floes=sm(.48,.89,pack+.39f*fjord+.13f*f+.1f*grain+.38f*m);
  c=mix(c,snow,sat(.76f*pack+.28f*floes));
  elevation=pack*clamp(.23f+fjord*.48f+m*.19f+.15f*f,.08f,.65f);
  land=pack;
  if(ground>0||belt>0||mask.g>0){
    Color alpine=rock.sample(fold(1.25f*u+1.53f*v+.013f*large)*2079,fold(3.06f*v-2.37f*u+.029f*large)*999);
    Color fields=plain.sample(fold(1.73f*u-.47f*v+.056f*large)*1699,fold(.97f*u+3.31f*v+.051f*large)*889);
    Color mountain=mix(Color{78,76,76},alpine,.73f);
    float crag=sm(-.23,.41,large*.42f+fjord+.38f*m+.26f*f+.24f*grain);
    float strata=clamp(1.f+.54f*fjord+.36f*m+.23f*f+.19f*grain,.61f,1.31f);
    if(ground>0){
      Color stone=mix(mountain*.84f,snow,crag*.65f);
      Color taiga=Color{13,41,25}+fields*.41f;
      Color lava=mix(Color{67,40,37}+alpine*.33f,Color{145,66,39},sm(.14,.55,large+fjord+.32f*m));
      Color sand=mix(Color{202,164,103}+fields*.18f,Color{143,98,66},sm(-.25,.39,large+fjord+.47f*m));
      Color tundra=fields*.45f+Color{48,51,20};
      Color swamp=fields*.46f+Color{7,45,28};
      float high=sm(.04,.46,.13f+large+fjord*.34f+m*.6f+f*.26f);
      Color waste=taiga*forest+snow*frozen+lava*volcano+sand*dunes+tundra*steppe
               +mix(stone,snow,high*.36f)*granite+swamp*marsh;
      float surface=max(.001f,1-abyss);
      waste=waste*(1/surface);
      float escarpment=sm(.019,.0,abs(margin))*granite;
      waste=mix(waste,snow*1.05f,escarpment);
      c=mix(c,waste*(.45f+.53f*strata),ground);
      elevation=max(elevation,ground*(.06f+min(1.f,high*.44f+crag*.24f+escarpment*.22f))*min(1.f,.25f+mineral));
      land=max(land,ground);
    }
    Color stone=mix(mountain*.9f,snow*.96f,.18f+.54f*crag);
    c=mix(c,stone*(.47f+.46f*strata),belt*(1-pack2*.81f));
    elevation=max(elevation,belt*(.19f+.5f*crag)*strata);
    land=max(land,belt);
    if(mask.g>0){
      float h=mask.r/255;
      float slope=(coast.sample(2047+2048*u,2047+2048*v).r-coast.sample(2048+2048*u,2048+2048*v).r)/255;
      float dry=sm(-.24,.48,large+.56f*m+.2f*fjord+.14f*f+.17f*x+.18f*sin(16*y));
      Color low=fields*.58f+Color{18,44,19};
      low=mix(low,Color{148,115,65}+fields*.31f,dry*.85f);
      float ridge=sm(.17,.57,h+.14f*m+.13f*fjord);
      float white=sm(.55,.91,h+.13f*m+.11f*f+.48f*(alpine.r/255-.33f));
      float cold=sm(1,.55,spot(369,93,93,38)+m*.23f);
      Color soil=mix(mix(low,mountain,.91f*ridge),snow*1.11f,max(white,cold));
      float shade=clamp(.99f+1.22f*slope+.25f*fjord+.21f*f+.15f*grain+.16f*m,.36f,1.60f);
      soil=mix(soil,Color{202,195,140},.55f*sm(.095,.01,h))*shade;
      c=mix(c,soil,mask.g/255);
      elevation=max(elevation,h*mask.g/255);
      land=max(land,mask.g/255);
    }
  }
  // The ice crest continues across the northern massif.
  float iceCap=sm(.010f,.004f,shelf+.0014f*f)*(.48f+.18f*fjord);
  c=mix(c,snow,iceCap);
  if(r<inner){
    auto base=middle.sample((x/inner+1)*2048-.5f,(y/inner+1)*2048-.5f);
    float change=sm(.894,.965,r/inner)*sm(.903,.988,(r+coarse+fine+.014f*gate)/inner);
    c=mix(base,c,max(change,sm(.973,.999,r/inner)));
  }
  float haze=sm(.964f,1.18f,r+.083f*large+.042f*m+.015f*fjord);
  Color vapor=Color{48,80,105}+Color{48,57,60}*(.68f*large+.33f*m+.28f*fjord+.04f*f);
  return mix(c,vapor,haze);
 }
};
void outside(int N){
 Belt globe;
 vector<u8> row(N*3);
 FILE *sheet=fopen(("work/outer"+to_string(N)+".rgb").c_str(),"wb");
 FILE *ring=N==9216?fopen("work/ring8192.rgb","wb"):nullptr;
 if(!sheet||(N==9216&&!ring))exit(3);
 // Average corresponding four-by-four footprints in the high resolution
 // colour mosaic into a single lossless height/coverage mask.
 vector<u8> height(ring?2048*2048*4:0);
 vector<float> elev(2048),land(2048);
 for(int y=0;y<N;y++){
  float v=((2.f*y+1)/N-1)*1.125f;
  bool strip=ring&&y>=512&&y<N-512;
  for(int x=0;x<N;x++){
    float u=((2.f*x+1)/N-1)*1.125f;
    Color c=globe.render(u,v);
    row[3*x]=quant(c.r);row[3*x+1]=quant(c.g);row[3*x+2]=quant(c.b);
    if(strip&&x>=512&&x<N-512){
      int i=(x-512)/4;
      elev[i]+=sat(globe.elevation);land[i]+=sat(globe.land);
    }
  }
  if(fwrite(row.data(),3,N,sheet)!=size_t(N))exit(4);
  if(strip){
   for(int x=512;x<N-512;x++){
    float u=((2.f*x+1)/N-1)*1.125f;
    if(u*u+v*v<(inner-.012f)*(inner-.012f))memset(row.data()+3*x,0,3);
   }
   if(fwrite(row.data()+1536,3,8192,ring)!=8192)exit(4);
   if(y%4==3)for(int i=0;i<2048;i++){
     int k=4*((y-512)/4*2048+i);
     height[k]=height[k+1]=height[k+2]=quant(255*elev[i]/16);
     height[k+3]=quant(255*land[i]/16);
     elev[i]=land[i]=0;
   }
  }
  if(y%1024==0){printf("row %d / %d\n",y,N);fflush(stdout);}
 }
 fclose(sheet);
 if(ring){
  fclose(ring);
  u8 *encoded=nullptr;
  size_t n=WebPEncodeLosslessRGBA(height.data(),2048,2048,8192,&encoded);
  FILE *out=fopen("work/relief.webp","wb");
  if(!out||!n||fwrite(encoded,1,n,out)!=n)exit(4);
  fclose(out);WebPFree(encoded);
 }
}
int main(int argc,char**argv){
 if(argc>1)outside(atoi(argv[1]));else for(int z=4;z>=0;--z)pyramid(z,true);
}
