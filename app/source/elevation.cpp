// Streams a grayscale GEBCO 21600 x 10800 PGM into 10-degree WebP tiles.
#include <webp/encode.h>
#include <vector>
#include <cstdio>
#include <filesystem>
#include <string>
using namespace std;
int main(int argc,char **argv){
 char header[64];int w,h,maxValue;
 if(argc!=2||!fgets(header,sizeof(header),stdin)||string(header)!="P5\n"||
    scanf("%d %d %d",&w,&h,&maxValue)!=3||getchar()!='\n'||w!=21600||h!=10800||maxValue!=255)return 2;
 vector<unsigned char> rows(600*w),rgb(600*600*3);
 for(int y=0;y<18;y++){
   if(fread(rows.data(),w,600,stdin)!=600)return 3;
   for(int x=0;x<36;x++){
     for(int j=0,k=0;j<600;j++)for(int i=0;i<600;i++){
       unsigned char a=rows[j*w+x*600+i];rgb[k++]=a;rgb[k++]=a;rgb[k++]=a;
     }
     unsigned char *data=nullptr;
     const auto size=WebPEncodeRGB(rgb.data(),600,600,1800,95,&data);
     string dir=string(argv[1])+"/height/"+to_string(x);
     filesystem::create_directories(dir);
     FILE *f=fopen((dir+"/"+to_string(y)+".webp").c_str(),"wb");
     if(!size||!f||fwrite(data,1,size,f)!=size)return 4;
     fclose(f);WebPFree(data);
   }
 }
}
