// Bake the shared WebGL woodland material. No input images or external models.
// c++ -O2 -std=c++17 app/source/woodland.cpp -lwebp -o /tmp/woodland
// /tmp/woodland app/terrain/base/woodland.webp
#include <webp/encode.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <vector>

using std::max;
using std::min;
struct V {
  double x,y,z;
  V operator+(V b)const{return {x+b.x,y+b.y,z+b.z};}
  V operator-(V b)const{return {x-b.x,y-b.y,z-b.z};}
  V operator*(double k)const{return {x*k,y*k,z*k};}
  double dot(V b)const{return x*b.x+y*b.y+z*b.z;}
  double norm()const{return std::sqrt(dot(*this));}
  V unit()const{return *this*(1/max(1e-10,norm()));}
};
constexpr V up{0,0,1};
uint32_t state;
double random01(){
  state^=state<<13;state^=state>>17;state^=state<<5;
  return state*(1./4294967296.);
}
double range(double a,double b){return a+(b-a)*random01();}
V polar(double a,double z=0){return {cos(a),sin(a),z};}
V ball(){
  V v;
  do v={range(-1,1),range(-1,1),range(-1,1)};while(v.dot(v)>1);
  return v;
}
// Tapered woody segments, leaf blades and fine sprays of needles.
struct Shoot {V a,b; double radius; bool leaf; double value;};
struct Tree {
  std::vector<Shoot> parts;
  int species;
  double leafSize;
  void twig(V a,V b,double width){parts.push_back({a,b,width,false,range(.79,1.1)});}
  void spray(V centre,V along,double size,int count,bool needles){
    double tone=range(.58,1.36);
    for(int i=0;i<count;i++){
      V off=ball();
      V root=centre+(off+along*(off.dot(along)*.32))*size;
      double r=leafSize*range(.48,1.35);
      V dir=(off+ball()+along*.65).unit()*r*(needles?2.45:1.55);
      parts.push_back({root-dir,root+dir,r*(needles?.53:.75),true,tone*range(.51,1.45)});
    }
  }
  void fork(V origin,V dir,double length,double r,int depth){
    V mid=origin+(dir+ball()*.22)*length*.46;
    V end=mid+(dir+ball()*.20)*length*.54;
    twig(origin,mid,r);
    twig(mid,end,r*.81);
    if(depth==0){
      spray(end,dir,length*.94,48,false);
      spray(mid,dir,length*.77,28,false);
      return;
    }
    const double a=range(0,6.283);
    for(int branch=0;branch<3;branch++){
      V side=polar(a+branch*2.095,range(-.63,.66));
      V direction=(dir*.80+side*.82+up*(species==1?.36:.17)).unit();
      fork(branch==1?mid:end,direction,length*range(.56,.82),r*.59,depth-1);
    }
  }
  void deciduous(){
    V t{};
    double bend=range(0,6.28);
    for(int i=1;i<=16;i++){
      double z=i/16.;
      V next=t+V{.0,.0,.051}+(polar(bend+z*2.3)+ball()*1.7)*(.004+.008*z);
      // Align the root axis shared with the six-sided close-up trunk.
      // Permit the leader to bend above the first branching tier.
      if(i<=6)next.x=0;
      double radius=.001+(species==1?.012:.020)*pow(1.-z,1.3);
      twig(t,next,radius*(i==1?1.32:1.));
      t=next;
      if(i<(species==2?4:6))continue;
      int count=(i%2==0?2:1);
      for(int j=0;j<count;j++){
        V dir=polar(2.40*i+j*3.+range(-.34,.34),range(.18,.79)+z*z*.64).unit();
        double len=range(.134,.192)*(1.-.56*z*z)*(species==1?.85:1.);
        fork(t,dir,len,.6*radius+.002,4);
      }
    }
  }
  void bough(V p,V d,double length,double lift,double scale){
    V side{-d.y,d.x,0};
    for(int i=0;i<8;i++){
      double t=(i+1)/8.;
      V tip=p+(d+up*(lift+.50*t*t)+ball()*.14)*(length/8.);
      twig(p,tip,(.0022-.0019*t)*scale);
      for(int sign:{-1,1}){
        V dir=(d*.63+side*(sign*range(.37,1.12))+up*range(-.69,.13)).unit();
        V q=tip+dir*(length*range(.20,.43)*(1.12-t));
        twig(tip,q,.00075*scale);
        spray(q,dir,(.006+.012*(1-t))*scale,22,true);
        spray((tip+q)*.5,dir,.010*scale,16,true);
      }
      p=tip;
    }
    spray(p,d,.012*scale,25,true);
  }
  void evergreen(){
    V trunk{};
    double a=range(0,6.28);
    for(int i=1;i<=34;i++){
      double t=i/34.;
      V next=trunk+(up+ball()*.060+polar(a)*.024)*(1./34.);
      if(i<=13)next.x=0;
      twig(trunk,next,.013*pow(1.02-t,1.14)+.0009);
      trunk=next;
      if(t<(species==4?.38:species==3?.09:.18))continue;
      double w=species==4?.19*pow(1.-t,.26):.245*pow(1.-t,.83);
      if(species==5)w*=.74;
      double length=(.009+w)*range(.70,1.21);
      for(int j=0;j<6;j++){
        if(random01()<(species==4?.30:.13))continue;
        V dir=polar(a+j*1.047+range(-.24,.24));
        bough(trunk+up*range(-.011,.011),dir,length*range(.59,1.21),
              range(-.28,.04)+(species==4?.19:-.07)+t*.16,.58+.48*(1-t));
      }
      a+=2.39996;
    }
  }
  Tree(int kind,bool detail): species(kind),leafSize(kind<3?.00235:.00142){
    state=0x44ac943bu+uint32_t(kind)*104729u;
    if(!detail){
      if(kind<3)deciduous();else evergreen();
    }else if(kind<3){
      leafSize=.0051;
      fork({},up,.303,.016,5);
    }else{
      leafSize=.0032;
      for(int i=1;i<=13;i++){
        V t=up*(i*.069);
        twig(t-up*.07,t,.014*(1-i*.064));
        for(int sign:{-1,1}){
          V d=V{sign*range(.47,1.1),range(-.34,.34),range(.23,.72)}.unit();
          bough(t,d,.4*(1.12-i/14.)*range(.73,1.23),-.18,1.95);
        }
      }
    }
    double height=.01,width=.01;
    for(auto &s:parts){
      height=max(height,s.b.z);
      width=max({width,std::abs(s.b.x),std::abs(s.b.y)});
    }
    double k=.95/max(height,width*2.);
    for(auto &s:parts){s.a=s.a*k;s.b=s.b*k;s.radius*=k;}
  }
};
// Voxelize only once per model. The same density determines sky visibility
// and filtered sunlight for both viewing directions.
constexpr int grid=64,side=512,n=side*3;
float canopy[grid][grid][grid];
int cell(double t){return std::clamp(int(grid*(t+.5)),0,grid-1);}
float &density(V p){return canopy[cell(p.z-.5)][cell(p.y)][cell(p.x)];}
void illuminate(Tree &tree){
  for(auto &plane:canopy)for(auto &row:plane)std::fill_n(row,grid,0.f);
  for(auto &s:tree.parts)density((s.a+s.b)*.5)+=s.radius*(s.b-s.a).norm()*grid*grid;
  for(auto &s:tree.parts){
    V p=(s.a+s.b)*.5;
    double sky=0,sun=0;
    for(int i=1;i<=28;i++){
      double t=i/double(grid);
      sky+=density(p+up*t);
      sun+=density(p+V{-.62,-.48,.67}*t);
    }
    s.value*=.32+.25*exp(-sky*.97)+.60*exp(-sun*2.35);
  }
}
struct Pixel {float z=-2; uint8_t r=0,g=0,b=0;};
using Bytes=std::vector<uint8_t>;
void render(const Tree &tree,int slot,bool top,Bytes &atlas){
  V palette[]={{114,140,64},{142,156,76},{106,133,66},{78,103,63},{104,126,69},{79,112,77}};
  const V foliage=palette[tree.species];
  std::vector<Pixel> buf(n*n);
  auto project=[top](V v){
    return V{n*(.5+v.x),n*(top?.5-v.y:.984-v.z),top?v.z:-v.y};
  };
  auto byte=[](double v){return uint8_t(std::clamp(v,0.,255.));};
  for(auto &s:tree.parts){
    V a=project(s.a),d=project(s.b)-a;
    double inv=1./max(1e-8,d.x*d.x+d.y*d.y);
    double r=max(.52,s.radius*n);
    V paint=s.leaf?foliage:(tree.species==1?V{174,164,143}:V{113,86,59});
    int x0=max(0,int(a.x+min(0.,d.x)-r)),x1=min(n-1,int(a.x+max(0.,d.x)+r));
    int y0=max(0,int(a.y+min(0.,d.y)-r)),y1=min(n-1,int(a.y+max(0.,d.y)+r));
    for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++){
      double u=x+.5-a.x,v=y+.5-a.y,t=std::clamp((u*d.x+v*d.y)*inv,0.,1.);
      auto &p=buf[y*n+x];
      double z=a.z+d.z*t;
      if(z<=p.z)continue;
      double i=(u-d.x*t)/r,j=(v-d.y*t)/r;
      double q=i*i+j*j;
      if(q>(s.leaf?.09+3.68*t*(1-t):1.-.39*t))continue;
      double k=s.leaf?1.-.32*q:1.-.34*q-.22*i+.14*sin(x*2.7+.17*y);
      V c=paint*(s.value*k)+V{7,10,14};
      p={float(z),byte(c.x),byte(c.y),byte(c.z)};
    }
  }
  for(int y=0;y<side;y++)for(int x=0;x<side;x++){
    int r=0,g=0,b=0,m=0;
    for(int i=0;i<3;i++)for(int j=0;j<3;j++){
      auto p=buf[(3*y+i)*n+3*x+j];
      if(p.z<=-2)continue;
      m++;r+=p.r;g+=p.g;b+=p.b;
    }
    if(!m)continue;
    int pos=4*((y+side*(slot/4))*(4*side)+x+side*(slot%4));
    atlas[pos]=r/m;atlas[pos+1]=g/m;atlas[pos+2]=b/m;atlas[pos+3]=255*m/9;
  }
}
int main(int argc,char **argv){
  if(argc!=2)return 2;
  int width=4*side;
  Bytes atlas(4*width*width);
  for(int i=0;i<10;i++){
    Tree tree(i<6?i:i<8?i-6:i-5,i>=6);
    illuminate(tree);
    render(tree,i<6?i:i+6,false,atlas);
    if(i<6)render(tree,i+6,true,atlas);
  }
  uint8_t *webp=nullptr;
  size_t bytes=WebPEncodeRGBA(atlas.data(),width,width,width*4,93,&webp);
  if(!bytes)return 1;
  std::ofstream out(argv[1],std::ios::binary);
  out.write(reinterpret_cast<char*>(webp),bytes);
  WebPFree(webp);
  return out.good()?0:1;
}
