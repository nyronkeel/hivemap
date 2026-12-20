'use strict';
const Telescope=(()=>{
  let dialog,field,lens,chart,choice,zoom,wave,focus,current,glowPass;
  let ratio=1,cx=0,cy=0,room=0,diam=0,scale=0,playingLight=true,elapsedLight=0;
  let yaw=0,pitch=0;
  let pending=0,stamp=0,lastFrame=0,refresh=true,pressed=null,heldAt=0,aligned=false;
  const visible=[],touches=new Map();
  const active=()=>!!dialog?.open;
  const own=id=>document.getElementById(id);
  const title=p=>p.name||'HIP '+p.hip;
  function identify(p){
    current=p;yaw=pitch=0;
    // Stable optical profile per HIP. The only confirmed name in the
    // footage is Sirius. Other profiles vary by catalogue id and colour.
    const seed=p.phase;
    const profile=p.hip===32349?0:p.warmth>.73?3:Math.floor(seed*5);
    current.profile=profile;
    current.speed=p.hip===32349?1:.72+.56*((seed*271)%1);
    current.strength=clamp(1.12-.062*(p.mag+1),.72,1.1);
    const prior=choice.querySelector('[data-extra]');
    prior?.remove();
    if(!p.name){
      const extra=new Option(title(p),String(p.hip));extra.dataset.extra='';choice.add(extra);
    }
    choice.value=String(p.hip);
    const ra=p.ra/15,degree=Math.abs(p.dec);
    const dms=v=>Math.floor(v)+'° '+fmt(Math.floor((v%1)*60))+'′';
    own('starInfo').textContent='HIP '+p.hip+'   ·   '+p.mag.toFixed(2).replace('.',HiveI18n.decimal)+'ᵐ\n'+
      fmt(Math.floor(ra))+'ʰ '+fmt(Math.floor((ra%1)*60))+'ᵐ   '+(p.dec<0?'−':'+')+dms(degree)+'   ·   J2000';
    if(gpu){
      aligned=false;
      Lookout.follow(current,scale);
    }
    refresh=true;
  }
  function layout(){
    if(!innerWidth||!innerHeight)return;
    ratio=Math.min(devicePixelRatio||1,1.75,Math.sqrt(2800000/(innerWidth*innerHeight)));
    field.width=Math.round(innerWidth*ratio);field.height=Math.round(innerHeight*ratio);
    chart.setTransform(ratio,0,0,ratio,0,0);
    const bottom=dialog.querySelector('.scopeDock').getBoundingClientRect().top;
    const top=innerWidth<650?own('starInfo').getBoundingClientRect().bottom+5:Math.min(70,innerHeight*.08);
    cx=innerWidth/2;cy=gpu?innerHeight*.5:(bottom+top)*.5;
    room=Math.max(100,Math.min(innerWidth-14,2*(cy-top),2*(bottom-cy)));
    lens.style.left=cx+'px';lens.style.top=cy+'px';refresh=true;
  }
  function drawChart(){
    const w=innerWidth,h=innerHeight,c=chart;
    const k=2**(scale/8.5),d=Math.min(w,h)*.57*k;
    const strength=1-ease01((scale-36)/33);
    c.clearRect(0,0,w,h);
    // Only the software fallback needs its own projection. With WebGL the
    // selected object and every other star already share the map frustum.
    if(!gpu){
      const back=c.createRadialGradient(cx,cy,0,cx,cy,Math.max(w,h)*.68);
      back.addColorStop(0,scale>54?'#000103':'#091728');back.addColorStop(1,'#010308');
      c.fillStyle=back;c.fillRect(0,0,w,h);
    }
    visible.length=0;
    if(!gpu&&strength>0){
      const xy=new Map();
      for(const p of Starlight.points){
        const pos=Starlight.aim(p,current);if(!pos)continue;
        const x=cx+d*pos[0],y=cy+d*pos[1];
        xy.set(p.hip,[x,y]);
        if(x>=-5&&x<w+5&&y>=-5&&y<h+5)visible.push({x,y,p});
      }
      c.strokeStyle='rgba(114,188,235,'+strength*.34+')';c.lineWidth=.85;c.beginPath();
      const lines=StarCatalog.lines;
      for(let i=0;i<lines.length;i+=2){
        const a=xy.get(lines[i]),b=xy.get(lines[i+1]);
        if(a&&b){c.moveTo(...a);c.lineTo(...b)}
      }
      c.stroke();
      c.font='500 12px Inter, sans-serif';c.textAlign='left';c.textBaseline='middle';
      const labels=[];
      for(const {x,y,p} of visible){
        if(p!==current||scale<26)Starlight.dot(c,p,x,y,Math.min(2.4,1.1+k*.16));
        if(!p.name||p===current||y<85||x<240&&y<155||y>cy+room*.5-12||x>w-108||Math.hypot(x-cx,y-cy)<62)continue;
        if(labels.some(a=>Math.abs(a.x-x)<108&&Math.abs(a.y-y)<24))continue;
        labels.push({x,y});c.fillStyle='rgba(192,214,231,'+strength*.93+')';c.fillText(p.name,x+9,y-2);
      }
    }
    diam=Math.max(7,room*Math.min(1.13,2**((scale-90)/12)));
    lens.style.width=lens.style.height=diam+'px';
    lens.hidden=scale<21||!aligned;
    if(!aligned){refresh=false;return}
    if(glowPass&&!lens.hidden){
      // Do not ray march a full lens for a pinprick on the star chart.
      // Consider the requested zoom too, so a flight allocates only once.
      const need=Math.max(diam,room*2**((+zoom.value-90)/12))*ratio;
      const small=need<(lens.width===128?124:94);
      const resolution=small?128:innerWidth<650?288:384;
      if(lens.width!==resolution)lens.width=lens.height=resolution;
    }
    const r=Math.max(15,Math.min(room*.48,diam*.46));
    c.strokeStyle=scale<42?'#85e5ff':'#5d849965';c.lineWidth=1.2;
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2;c.beginPath();c.arc(cx,cy,r,a-.19,a+.19);c.stroke();
      c.beginPath();c.moveTo(cx+Math.cos(a)*(r+3),cy+Math.sin(a)*(r+3));
      c.lineTo(cx+Math.cos(a)*(r+8),cy+Math.sin(a)*(r+8));c.stroke();
    }
    refresh=false;
  }
  function parameters(){
    own('starScale').textContent=Math.round(2**(+zoom.value/8.5)).toLocaleString(HiveI18n.language)+'×';
    own('waveValue').textContent=wave.value+'%';own('focusValue').textContent=focus.value+'%';
    for(const el of [zoom,wave,focus]){
      track(el);el.setAttribute('aria-valuetext',el.previousElementSibling.textContent);
    }
    for(const [id,on] of [['skyChart',+zoom.value<40],['waterView',+zoom.value>=40&&+focus.value<75],['reflectorView',+zoom.value>=40&&+focus.value>=75]]){
      own(id).setAttribute('aria-pressed',String(on));
    }
    refresh=true;
  }
  function playLight(flag){
    playingLight=flag;
    const button=own('starPause');
    button.innerHTML=icon(flag?'pause':'play');
    button.setAttribute('aria-label',flag?tr("Pause twinkling"):tr("Enable twinkling"));
  }
  function frame(now){
    if(!active())return;
    pending=requestAnimationFrame(frame);
    if(!ready||document.hidden){stamp=now;return}
    if(now-lastFrame<31&&!refresh)return;
    const dt=Math.min(.12,(now-stamp)/1000);
    stamp=now;lastFrame=now;
    // The ripple slider controls the water only. The gas keeps pulsating
    // in still water unless the user pauses the light itself.
    if(playingLight)elapsedLight+=dt;
    const locked=!gpu||Lookout.acquired();
    if(aligned!==locked){aligned=locked;refresh=true}
    const target=aligned?+zoom.value:0;
    const diff=target-scale;
    if(Math.abs(diff)>.01){
      scale=reduced||Math.abs(diff)<.25?target:scale+diff*(1-Math.exp(-dt*7.5));refresh=true;
      if(gpu)Lookout.follow(current,scale);
    }
    const redraw=refresh;
    if(refresh)drawChart();
    if(lens.hidden||!redraw&&!playingLight&&lens.dataset.drawn)return;
    if(glowPass?.failed){
      glowPass.release();glowPass=null;
      const old=lens;lens=old.cloneNode();old.replaceWith(lens);
      lens.width=lens.height=256;layout();
    }
    const a=+wave.value/100,f=+focus.value/100;
    if(glowPass){
      if(glowPass.draw(current,elapsedLight,a,f,yaw,pitch))lens.dataset.drawn='1';
    }else{
      const context=lens.getContext('2d');context.clearRect(0,0,lens.width,lens.height);
      drawSoftLight(context,current,elapsedLight,a,f,yaw,pitch);lens.dataset.drawn='1';
    }
  }
  function open(point=Starlight.points[0]){
    if(!ready||active())return;
    if(activePanel())closePanel(false);
    zoom.value=90;scale=gpu?0:reduced?90:4;stamp=performance.now();lastFrame=0;
    identify(point);dialog.showModal();
    elapsedLight=elapsed;playLight(!reduced);
    lens.width=lens.height=innerWidth<650?288:384;
    delete lens.dataset.drawn;
    glowPass=makeOptics(lens);
    layout();parameters();pending=requestAnimationFrame(frame);
  }
  function activePanel(){return !own('panel').hidden}
  function setScale(n){
    zoom.value=clamp(n,0,100);parameters()}
  function save(){
    const out=layer(field.width,field.height);
    if(gpu)Lookout.capture(out);
    out.drawImage(field,0,0);
    if(!lens.hidden){
      out.globalCompositeOperation='screen';
      out.drawImage(lens,(cx-diam/2)*ratio,(cy-diam/2)*ratio,diam*ratio,diam*ratio);
    }
    out.canvas.toBlob(blob=>{
      if(!blob)return;
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);
      a.download='HiveMap-HIP-'+current.hip+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    });
  }
  function bind(){
    dialog=own('scope');field=own('constellations');chart=field.getContext('2d');
    choice=own('starChoice');zoom=own('starZoom');wave=own('starWave');focus=own('starFocus');lens=own('lens');
    for(const p of Starlight.points.filter(p=>p.name).sort((a,b)=>a.name.localeCompare(b.name,HiveI18n.language)))
      choice.add(new Option(title(p),String(p.hip)));
    choice.onchange=()=>{
      identify(Starlight.byHip.get(+choice.value));
    };
    own('starVisit').onclick=()=>open();
    own('starSave').onclick=save;
    own('starPause').onclick=()=>playLight(!playingLight);
    own('starClose').onclick=()=>dialog.close();
    own('skyChart').onclick=()=>setScale(0);
    own('waterView').onclick=()=>{focus.value=52;wave.value=84;setScale(90)};
    own('reflectorView').onclick=()=>{focus.value=100;wave.value=74;setScale(90)};
    for(const el of [zoom,wave,focus]){
      el.setAttribute('aria-label',el.parentElement.firstChild.textContent.trim());
      el.oninput=parameters;
    };
    field.onwheel=e=>{
      e.preventDefault();
      if(performance.now()-heldAt>350)setScale(+zoom.value-clamp(e.deltaY,-160,160)*.086);
    };
    field.onpointerdown=e=>{
      field.setPointerCapture(e.pointerId);touches.set(e.pointerId,[e.clientX,e.clientY]);
      pressed=touches.size===1?[e.clientX,e.clientY]:null;
    };
    function span(){
      const [a,b]=touches.values();return Math.max(3,Math.hypot(a[0]-b[0],a[1]-b[1]));
    }
    field.onpointermove=e=>{
      if(!touches.has(e.pointerId))return;
      const start=touches.size===2?span():0;
      if(!start&&scale>50){
        const [x,y]=touches.get(e.pointerId);
        yaw+=(e.clientX-x)*.012;pitch=clamp(pitch+(e.clientY-y)*.012,-1.54,1.54);refresh=true;
        if(pressed&&Math.hypot(e.clientX-pressed[0],e.clientY-pressed[1])>7)pressed=null;
      }
      touches.set(e.pointerId,[e.clientX,e.clientY]);
      if(start)setScale(+zoom.value+17*Math.log2(span()/start));
    };
    field.onpointerup=e=>{
      touches.delete(e.pointerId);
      if(!pressed||Math.hypot(e.clientX-pressed[0],e.clientY-pressed[1])>9)return;
      let target,best=e.pointerType==='touch'?23:14;
      for(const {p,x,y} of gpu?Lookout.visible:visible){
        const d=Math.hypot(x-e.clientX,y-e.clientY);
        if(d<best){target=p;best=d}
      }
      if(target){identify(target);setScale(90)}

    };
    field.onlostpointercapture=e=>{touches.delete(e.pointerId);pressed=null};
    dialog.onkeydown=e=>{
      if(e.target.matches('input,select'))return;
      if(e.key==='+'||e.key==='=')setScale(+zoom.value+8);
      else if(e.key==='-')setScale(+zoom.value-8);
      else if(e.shiftKey&&e.key.startsWith('Arrow')){
        yaw+=e.key==='ArrowRight'?.22:e.key==='ArrowLeft'?-.22:0;
        pitch=clamp(pitch+(e.key==='ArrowUp'?-.22:e.key==='ArrowDown'?.22:0),-1.54,1.54);refresh=true;
      }else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        choice.selectedIndex=(choice.selectedIndex+(e.key==='ArrowLeft'?-1:1)+choice.length)%choice.length;
        choice.onchange();
      }else return;
      e.preventDefault();
    };
    dialog.onclose=()=>{
      Lookout.releaseScope();
      Lookout.selectStar(current);
      cancelAnimationFrame(pending);touches.clear();pressed=null;
      field.width=field.height=1;glowPass?.release();glowPass=null;dirty=true;
    };
    window.addEventListener('resize',()=>{if(active())layout()});
    dialog.addEventListener('wheel',e=>{if(e.target===field)e.preventDefault()},{passive:false});
  }
  function recover(){
    if(!active())return;
    aligned=false;
    if(gpu)Lookout.follow(current,scale);
    layout();
  }
  return {active,bind,recover,open:p=>{heldAt=performance.now();open(p)}};
})();
