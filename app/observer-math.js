'use strict';
// All public angles are in degrees. Longitude is positive east of Greenwich.
// J2000 mean equator -> mean equator of date -> local east, north and up.
const ObserverMath = (() => {
  const rad=Math.PI/180, arcsec=rad/3600, epoch=Date.UTC(2000,0,1,12);
  const wrap=a=>((a%360)+360)%360;

  // Sæmundsson optical refraction at 10 °C and 1010 hPa. Fade below the
  // visible horizon, away from the empirical expression's singularity.
  function bend(h){
    if(h<=-2||h>=90)return 0;
    const x=Math.max(-1,h);
    const correction=.017/Math.tan(rad*(x+10.3/(x+5.11)));
    return Math.max(0,correction)*Math.min(1,h+2);
  }

  function frame(lat,lon,utcMs=Date.now(),refraction=true){
    const d=(utcMs-epoch)/86400000,t=d/36525;
    const strength=Math.min(1,Math.max(0,+refraction));
    // Earth rotation angle and IAU 2006 GMST. UTC approximates UT1 and TT.
    const era=360*(d%1+.779057273264+.00273781191135448*d);
    const offset=.014506+4612.156534*t+1.3915817*t*t-.00000044*t**3-.000029956*t**4-.0000000368*t**5;
    const lst=wrap(era+offset/3600+lon);
    const sl=Math.sin(lat*rad),cl=Math.cos(lat*rad);
    // Sea-level WGS84 position projected on local up and north, in units
    // of the equatorial radius used by Sky.at for solar and lunar distances.
    const f=1/298.257223563,e2=f*(2-f);
    const siteUp=Math.sqrt(1-e2*sl*sl),siteNorth=-e2*sl*cl/siteUp;

    // P03 Euler angles. Fold the last z rotation into the local hour angle.
    const zeta=arcsec*(2.650545+2306.083227*t+.2988499*t*t+.01801828*t**3-.000005971*t**4-.0000003173*t**5);
    const z=arcsec*(-2.650545+2306.077181*t+1.0927348*t*t+.01826837*t**3-.000028596*t**4-.0000002904*t**5);
    const theta=arcsec*(2004.191903*t-.4294934*t*t-.04182264*t**3-.000007089*t**4-.0000001274*t**5);
    const a=Math.cos(zeta),b=Math.sin(zeta),c=Math.cos(theta),s=Math.sin(theta);
    const C=Math.cos(lst*rad-z),S=Math.sin(lst*rad-z);
    // Cache the three local basis vectors once per observation time.
    const ex=C*b-S*c*a,ey=C*a+S*c*b,ez=S*s;
    const mx=C*c*a+S*b,my=S*a-C*c*b,mz=-C*s;
    const px=s*a,py=-s*b,pz=c;
    const nx=cl*px-sl*mx,ny=cl*py-sl*my,nz=cl*pz-sl*mz;
    const ux=sl*px+cl*mx,uy=sl*py+cl*my,uz=sl*pz+cl*mz;

    function horizontal(e,n,u,out){
      const r=Math.sqrt(e*e+n*n);
      const h=Math.atan2(u,r)/rad;
      out.az=r<1e-12?0:wrap(Math.atan2(e,n)/rad);
      out.trueAlt=h;
      out.alt=h+(strength?strength*bend(h):0);
      if(r<1e-12){
        out.east=out.north=0;out.up=u<0?-1:1;
      }else if(out.alt===h){
        const k=1/Math.sqrt(r*r+u*u);
        out.east=e*k;out.north=n*k;out.up=u*k;
      }else{
        const k=Math.cos(out.alt*rad)/r;
        out.east=e*k;out.north=n*k;out.up=Math.sin(out.alt*rad);
      }
      return out;
    }
    function at({X,Y,Z},out={}){
      return horizontal(ex*X+ey*Y+ez*Z,nx*X+ny*Y+nz*Z,ux*X+uy*Y+uz*Z,out);
    }
    function relative(delta,dec,parallax,out){
      const x=Math.cos(dec*rad),pole=Math.sin(dec*rad),m=x*Math.cos(delta*rad);
      return horizontal(x*Math.sin(delta*rad),cl*pole-sl*m-parallax*siteNorth,
                        sl*pole+cl*m-parallax*siteUp,out);
    }
    function ofDate(ra,dec,out={}){
      return relative(ra-lst,dec,0,out);
    }
    // Sky.at returns Earth-fixed subpoints and geocentric distances in Earth radii.
    function body(p,out={}){
      return relative(p.lon-lon,p.lat,1/(p.distance||Infinity),out);
    }
    return {lst,at,ofDate,body};
  }
  return {frame};
})();
