// Lossless cache of source blocks. A scanline of the polar projection
// otherwise touches thousands of distant pages on the original RGB raster.
#include <zstd.h>
struct Blocks{
 static constexpr int N=144,M=150,K=320,L=N*N*3;
 vector<uint32_t> index;
 vector<int> slot,used;
 vector<u8> blocks;
 int next=0;
 const u8 *ptr;
 Blocks():index(M*M/2+1),slot(index.size(),-1),used(K,-1),blocks(K*L){
  int fd=open("work/packed.rgb",O_RDONLY);
  if(fd<0||pread(fd,index.data(),index.size()*4,0)!=int(index.size()*4)||lseek(fd,0,SEEK_END)!=index.back())exit(9);
  ptr=(u8*)mmap(nullptr,index.back(),PROT_READ,MAP_PRIVATE,fd,0); close(fd);
  if(ptr==MAP_FAILED)exit(8);
 }
 static void compress(){
  FILE *in=getenv("ATLAS_STDIN")?stdin:fopen("work/nasa.rgb","rb"),*out=fopen("work/packed.rgb","wb");
  if(!in||!out)exit(8);
  vector<uint32_t> ix(M*M/2+1);
  vector<u8> rows(M*L),block(L),temp(ZSTD_compressBound(L));
  fseek(out,ix.size()*4,SEEK_SET);
  for(int j=0;j<M/2;j++){
   if(fread(rows.data(),1,rows.size(),in)!=rows.size())exit(9);
   for(int i=0;i<M;i++){
    for(int y=0;y<N;y++)memcpy(block.data()+y*N*3,rows.data()+(y*M+i)*N*3,N*3);
    auto len=ZSTD_compress(temp.data(),temp.size(),block.data(),L,1);
    ix[j*M+i]=ftell(out);
    if(ZSTD_isError(len)||fwrite(temp.data(),1,len,out)!=len)exit(10);
   }
   posix_fadvise(fileno(in),long(j)*M*L,M*L,POSIX_FADV_DONTNEED);
  }
  ix.back()=ftell(out);rewind(out);fwrite(ix.data(),4,ix.size(),out);
  fclose(in);fclose(out);
 }
 Color read(int x,int y){
  int i=y/N*M+x/N,n=slot[i];
  if(n<0){
   n=next;next=(next+1)%K;
   if(used[n]>=0)slot[used[n]]=-1;
   used[n]=i;slot[i]=n;
   if(ZSTD_decompress(blocks.data()+L*n,L,ptr+index[i],index[i+1]-index[i])!=L)exit(11);
  }
  const u8* p=blocks.data()+L*n+((y%N)*N+x%N)*3;
  return {float(p[0]),float(p[1]),float(p[2])};
 }
};
