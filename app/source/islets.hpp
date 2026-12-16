// Historic contours in the polar working square, extent ±.098 map radii.
// Piecewise swept coastlines are perturbed at several scales in world space.
// These are deliberate geographic inventions, independent of modern coastlines.
struct Point {float x,y,r;};
struct Island {
 vector<Point> spine; float left=1e6f,top=1e6f,right=-1e6f,bottom=-1e6f;
 Island(initializer_list<Point> a):spine(a){
  for(auto p:spine){left=min(left,p.x-p.r-11);right=max(right,p.x+p.r+11);top=min(top,p.y-p.r-11);bottom=max(bottom,p.y+p.r+11);}
 }
 float field(float x,float y)const{
  float d=-100;
  for(size_t j=1;j<spine.size();j++){
   auto a=spine[j-1],b=spine[j];
   float dx=b.x-a.x,dy=b.y-a.y;
   float t=sat(((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy));
   float u=x-a.x-t*dx,v=y-a.y-t*dy;
   d=max(d,a.r+(b.r-a.r)*t-sqrtf(u*u+v*v));
  }return d;
 }
};
const vector<Island> banks={
 // Groclant, a crescent in the Lincoln Sea opening eastwards.
 {{423,715,3},{418,727,7},{420,742,8},{432,755,10},{447,764,8},{457,765,5},{463,761,2}},
 {{413,713,1},{411,720,2}},{{437,771,2},{443,775,1}},
 // Willoughby's Land, tapered towards Spitsbergen, broken into fjords at the east.
 {{745,924,2},{761,911,6},{777,901,10},{802,894,14},{823,890,15},{845,889,14},{862,898,8},{869,904,1}},
 {{770,913,5},{783,906,4}},{{815,906,2},{824,898,7}},{{849,910,3},{854,899,5}},
 {{739,927,2},{727,932,4},{720,943,2}},{{760,926,1},{752,931,3}},
 // Matsyn and satellite skerries between Willoughby and Novaya Zemlya.
 {{831,821,2},{834,810,8},{841,800,11},{852,797,9},{860,803,2}},
 {{862,811,2},{869,815,4},{875,813,1}},{{865,789,3},{873,788,2}},
 {{845,780,1},{855,781,3}},{{833,785,2},{839,788,1}},
 {{798,842,1},{808,838,3}},{{782,860,2},{789,854,4}}
};
Color archipelago(Color base,float X,float Y){
 float x=640+X*640/.098f,y=640+Y*640/.098f;
 if(y<697||y>961||x<388||x>887)return base;
 float u=0,v=0,d=-100;bool hit=false;
 for(const auto& region:banks){
  if(x<region.left||x>region.right||y<region.top||y>region.bottom)continue;
  if(!hit){
   hit=true;u=x+3.3f*noise(x*.15f,y*.15f)+2*noise(x*.45f,y*.45f);
   v=y+4*noise(y*.17f,x*.17f)+1.2f*noise(y*.44f,x*.43f);
  }
  d=max(d,region.field(u,v));
 }
 if(!hit||d< -9)return base;
 d+=1.3f*noise(u*1.3f,v*1.3f)+.6f*noise(x*3.1f,y*3.1f);
 if(d<0){
  float shelf=smooth(1+d/8)*(.44f+.32f*noise(x*.28f,y*.28f));
  return mix(base,{16,111,125},shelf);
 }
 auto terrain=[](float x,float y){
  float a=1-abs(noise(x*.21f+y*.15f,y*.27f-x*.16f))*2;
  float b=1-abs(noise(x*.71f,y*.72f))*2;
  return (a*.85f+.59f*b+.28f*noise(x*1.9f,y*1.9f));
 };
 float h=terrain(u,v),n=noise(u*.09f,v*.09f);
 float slope=terrain(u+.31f,v+.24f)-terrain(u-.31f,v-.24f);
 Color low={77,80,73},snow={213,233,248};
 auto cliff=mix(low,snow,smooth(.12f+.45f*h+.35f*n+.045f*d+noise(x*2,y*2)*.24f));
 auto p=cliff*clamp(.94f+.68f*slope,.43f,1.26f);
 return mix(Color{91,131,139},p,smooth(d/.85f));
}
