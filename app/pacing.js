'use strict';
// Keep resolution stable when the compositor (not the GPU queue) is late.
// Adjacent sizes differ by ~10-13% in linear resolution. Count wall time
// as well as frames to avoid reallocating the ocean target every other RAF.
function framePacer(){
  const pixels=[1370000,1130000,950000,770000,620000,500000,400000,320000,255000,202000,161000,128000,102000];
  let level=2,cost=30,count=0,msSince=0,pressure=0,first=0,last=pixels.length-1;
  return {
    get pixels(){return pixels[level]},
    get preview(){return level>=Math.min(9,last)&&level>first},
    // Keep only one rung at either clamp. Otherwise long, slow flights
    // accumulate invisible steps that delay the next visible recovery.
    fit(floor,ceiling){
      first=0;last=pixels.length-1;
      while(first<last&&pixels[first+1]>=ceiling)first++;
      while(last>first&&pixels[last-1]<=floor)last--;
      level=Math.max(first,Math.min(last,level));
    },
    begin(slow=false){
      count=msSince=pressure=0;cost=30;
      if(slow)level=Math.min(last,Math.max(7,level));
    },
    update(ms,backlog=ms>43){
      if(!(ms>0))return false;
      // Repeated stalls are the strongest signal on slow devices. Limit
      // their weight so a single interruption cannot dominate a flight.
      ms=Math.min(ms,360);
      msSince+=ms;
      cost=.8*cost+.2*Math.min(ms,112);
      count++;
      if(backlog)pressure++;
      const busy=pressure*3>=count;
      const change=cost>36.5&&count>=5&&msSince>=260&&(busy||level<9)?1:
        cost<26&&count>=16&&msSince>=260&&!busy?-1:0;
      if(!change){
        if(count>30){pressure>>=1;count>>=1}
        return false;
      }
      const next=Math.max(first,Math.min(last,level+change));
      count=msSince=pressure=0;
      if(next===level)return false;
      level=next;
      return true;
    }
  };
}

// A single, same-pose snapshot masks the change to full detail. No frame
// readback during travel, no blending two different camera positions.
function detailFade(){
  let cover,fade,wait;
  function cancel(){
    if(wait){cancelAnimationFrame(wait);wait=0}
    if(fade){fade.onfinish=null;fade.cancel();fade=null}
    if(cover){cover.remove();cover.width=1;cover=null}
  }
  function hold(canvas){
    cancel();
    if(reduced||!canvas.animate||!canvas.width||!canvas.height)return;
    const c=document.createElement('canvas');
    c.width=canvas.width;c.height=canvas.height;
    const context=c.getContext('2d',{alpha:true});
    if(!context)return;
    context.drawImage(canvas,0,0);
    c.setAttribute('aria-hidden','true');
    c.style.pointerEvents='none';
    canvas.after(c);cover=c;
  }
  function reveal(complete){
    if(!cover||fade||wait)return;
    // Wait for this specific refinement, not the animation frames that
    // follow it. An input or context loss cancels both the wait and fade.
    const deadline=performance.now()+500;
    function start(){
      wait=0;
      if(complete&&!complete()&&performance.now()<deadline){
        wait=requestAnimationFrame(start);return;
      }
      fade=cover.animate([{opacity:1},{opacity:0}],{duration:320,easing:'ease-in-out',fill:'forwards'});
      fade.onfinish=cancel;
    }
    start();
  }
  return {hold,reveal,cancel};
}
