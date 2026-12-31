'use strict';
// Keep resolution stable when the compositor (not the GPU queue) is late.
// Adjacent sizes differ by ~10-13% in linear resolution. Count wall time
// as well as frames to avoid reallocating the ocean target every other RAF.
function framePacer(){
  const pixels=[4000000,3200000,2600000,2100000,1700000,1370000,1130000,950000,770000,620000,500000,400000,320000,255000,202000,161000,128000,102000];
  const initial=pixels.indexOf(950000),slowStart=pixels.indexOf(320000),lowest=pixels.indexOf(202000);
  const trialDuration=600,maxRetry=4800;
  let terrainLevel,maximum=pixels[0];
  let freeMs=0,trialMs=0,retryMs=0,holdMs=0;
  let debt=0,previous=0,older=0,period=0,clockRate=0;
  let level=initial,cost=30,count=0,msSince=0,pressure=0,late=0,first=0,last=pixels.length-1;
  function resetSamples(){
    freeMs=count=msSince=pressure=late=0;cost=30;
  }
  function advanceTrial(ms){
    if(holdMs>0)holdMs-=ms;
    else if(trialMs>0){
      trialMs-=ms;
      if(trialMs<=0)retryMs=0;
    }
  }
  return {
    get pixels(){return pixels[level]},
    // At 3600× a one-second GPU stall would move the Sun by 15 degrees.
    // Keep a rolling interval for mixed refresh rates. A median alone
    // loses time when every third frame misses two refreshes.
    resetClock(){debt=older=previous=period=clockRate=0},
    clockStep(seconds,speed){
      if(clockRate!==speed||seconds<=0){this.resetClock();clockRate=speed}
      if(Math.abs(speed)<450||seconds<=0)return seconds;
      const steady=Math.abs(seconds-previous)<.001&&(!older||Math.abs(seconds-older)<.001);
      const late=Math.max(.09,1.35*period);
      const sustained=seconds>late&&previous>late;
      if(seconds>.4&&seconds>1.5*period&&!sustained){
        debt=0;previous=seconds;return period||1/30;
      }
      if(!period)period=Math.min(seconds,1/30);
      else if(steady||sustained)period=seconds;
      else if(seconds<=late||debt>period*.2)period+=.15*(seconds-period);
      older=previous;previous=seconds;
      // Repay at most 35% extra per paint. Bound the outstanding time
      // even if frames keep stalling while the browser is throttled.
      const step=Math.min(seconds+debt,period+Math.min(.35*period,steady?debt:.14*debt));
      debt=Math.min(.35,Math.max(0,debt+seconds-step));
      return step;
    },
    get preview(){return level>=Math.min(lowest,last)&&level>first},
    // Keep only one rung at either clamp. Otherwise long, slow flights
    // accumulate invisible steps that delay the next visible recovery.
    fit(floor,ceiling){
      maximum=ceiling;
      first=0;last=pixels.length-1;
      while(first<last&&pixels[first+1]>=ceiling)first++;
      while(last>first&&pixels[last-1]<=floor)last--;
      level=Math.max(first,Math.min(last,level));
    },
    // A fully opaque street replaces the expensive terrain pass. Its
    // extra pixel budget cannot be sustained when the ground returns.
    streetOnly(covered){
      if(covered){
        terrainLevel??=level;
        return false;
      }
      const saved=terrainLevel;
      terrainLevel=undefined;
      if(saved===undefined||level>=saved)return false;
      level=Math.min(last,saved);
      resetSamples();
      return true;
    },
    begin(slow=false){
      resetSamples();
      trialMs=retryMs=holdMs=0;
      if(slow)level=Math.min(last,Math.max(slowStart,level));
    },
    stalled(ms){
      resetSamples();
      advanceTrial(ms);
    },
    update(ms,backlog=ms>43,budget=1000/30,requireBacklog=false,waited=backlog){
      if(!(ms>0))return false;
      // Wheel and pinch samples can arrive farther apart than display
      // refreshes. An idle district GPU must not blur a sharp street or
      // reallocate the depth buffer to match the input device's cadence.
      if(terrainLevel!==undefined)requireBacklog=true;
      // Repeated stalls are the strongest signal on slow devices. Limit
      // their weight so a single interruption cannot dominate a flight.
      if(!requireBacklog)trialMs=retryMs=holdMs=0;
      else advanceTrial(ms);
      ms=Math.min(ms,360);
      msSince+=ms;
      // A free 24–40 Hz display never reaches the fast-frame threshold.
      // Probe one step after a clean interval. A fence that cleared just
      // in time for playback still means we had no spare refresh.
      freeMs=requireBacklog&&!waited?freeMs+ms:0;
      cost=.8*cost+.2*Math.min(ms*(1000/30)/budget,112);
      count++;
      if(backlog)pressure++;
      if(ms>budget*1.015)late++;
      // Old misses can still dominate the average for several refreshes
      // after the queue clears. Do not downshift again on a free frame.
      const busy=pressure*3>=count&&(!requireBacklog||backlog&&pressure>=2);
      // When opaque city geometry has replaced the terrain, a low budget
      // inherited from the descent can leave street details blurred for
      // seconds. Recover only on a run of fast, unblocked submissions.
      const streetRecovery=terrainLevel!==undefined&&level>=lowest&&
        count>=8&&msSince>=125&&cost<21&&!pressure;
      // React early to sustained misses, while allowing a lone missed
      // refresh at 30 Hz to recover without reallocating the targets.
      const sustained=count>=6&&busy&&late>=2&&msSince>count*budget*.94&&cost>31;
      // A low display refresh rate can look like sustained GPU load.
      // In the hive the fence tells us when a frame actually had to wait.
      const failedTrial=trialMs>0&&count>=2&&pressure===count&&late===count;
      // On a slow display a free queue alone is weak evidence. After a
      // rollback wait for a longer clean run, unless fast frames return.
      const headroom=cost<24||freeMs>=(retryMs?maxRetry:trialDuration);
      const recover=holdMs<=0&&headroom&&count>=16&&msSince>=260&&pressure*6<count;
      const change=failedTrial?1:
        cost>60&&count>=3&&busy?2:
        sustained?(cost>44?2:1):
        cost>39&&count>=5&&msSince>=260&&(busy||!requireBacklog&&level<lowest)?1:
        streetRecovery||recover?-1:0;
      if(!change){
        if(count>30){
          msSince*=.5;pressure>>=1;late>>=1;count>>=1;
        }
        return false;
      }
      let next=Math.max(first,Math.min(last,level+change));
      // Skip nearly identical sizes. At 960x540 the first nominal
      // reduction removes 3.5% of the pixels but recreates every target.
      if(change>0&&level===first&&next<last&&pixels[first+1]>.90*maximum)next++;
      if(change<0&&next===first+1&&pixels[next]>.90*maximum)next=first;
      freeMs=count=msSince=pressure=late=0;
      if(next===level)return false;
      // When one size fits within a refresh and the next one misses it,
      // avoid reallocating the same two targets every few frames. Only
      // delay another increase. Input, simulation and reductions continue.
      if(requireBacklog&&change<0){
        if(trialMs>0)retryMs=0;
        trialMs=trialDuration;
      }else if(trialMs>0){
        trialMs=0;
        holdMs=retryMs=Math.min(maxRetry,retryMs?retryMs*2:1200);
      }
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
