'use strict';
const Telescope=(()=>{
  let dialog,field,chart,choice,zoom,wave,focus,current,nextPoint,glowPass;
  let ratio=1,cx=0,cy=0,room=0,diam=0,scale=0,playingLight=true,elapsedLight=0;
  let starX,starY,lit=false,pinch;
  let pending=0,stamp=0,lastFrame=0,refresh=true,pressed=null,heldAt=0,aligned=false;
  const touches=new Map();
  const active=()=>!!dialog?.open;
  const own=id=>document.getElementById(id);
  const title=p=>p.name||'HIP '+p.hip;
  function identify(p){
    current=p;nextPoint=null;aligned=false;lit=false;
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
    Lookout.follow(current,scale,glass,true);
    refresh=true;
  }
  function select(point){
    // Widen the existing field before slewing to a different target.
    if(!reduced&&Math.max(scale,Lookout.magnification())>8)nextPoint=point;
    else identify(point);
    refresh=true;
  }
  function layout(){
    if(!innerWidth||!innerHeight)return;
    ratio=Math.min(devicePixelRatio||1,1.75,Math.sqrt(2800000/(innerWidth*innerHeight)));
    field.width=Math.round(innerWidth*ratio);field.height=Math.round(innerHeight*ratio);
    chart.setTransform(ratio,0,0,ratio,0,0);
    const bottom=dialog.querySelector('.scopeDock').getBoundingClientRect().top;
    const top=innerWidth<650?own('starInfo').getBoundingClientRect().bottom+5:Math.min(70,innerHeight*.08);
    cx=innerWidth/2;cy=innerHeight/2;
    room=Math.max(100,Math.min(innerWidth-14,2*(cy-top),2*(bottom-cy)));
    refresh=true;Lookout.refresh();
  }
  // The reticle stays on the optical axis. Light belongs to the star's
  // actual projected direction, including when a drag moves it off screen.
  const glass={
    project(b,power){
      diam=Math.max(7,room*2**((power-90)/8.5));
      starX=b.x;starY=b.y;
      const edge=diam*.76;
      lit=b.alt>=0&&power>=21&&starX>-edge&&starX<innerWidth+edge&&starY>-edge&&starY<innerHeight+edge;
      return lit&&(!gpu||glowPass?.ready||glowPass?.failed);
    },
    expose(gl,catalog){
      if(glowPass?.gl!==gl){
        glowPass?.release();glowPass=makeOptics(gl,Lookout.refresh);
      }
      if(lit)glowPass.expose(catalog,current,elapsedLight,+wave.value/100,+focus.value/100,starX,starY,diam,room);
    },
    paint(c){
      if(!lit||gpu&&!glowPass?.failed)return;
      const k=diam/c.canvas.width;
      c.save();c.translate(starX-diam*.5,starY-diam*.5);c.scale(k,k);
      drawSoftLight(c,current,elapsedLight,+wave.value/100,+focus.value/100);
      c.restore();
    }
  };
  function drawChart(){
    const c=chart;
    c.clearRect(0,0,innerWidth,innerHeight);
    refresh=false;
    if(!aligned)return;
    const r=Math.max(15,Math.min(room*.48,diam*.46));
    c.strokeStyle=scale<42?'#85e5ff':'#5d849965';c.lineWidth=1.2;
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2;c.beginPath();c.arc(cx,cy,r,a-.19,a+.19);c.stroke();
      c.beginPath();c.moveTo(cx+Math.cos(a)*(r+3),cy+Math.sin(a)*(r+3));
      c.lineTo(cx+Math.cos(a)*(r+8),cy+Math.sin(a)*(r+8));c.stroke();
    }
  }
  function parameters(){
    own('starScale').textContent=Math.round(2**(+zoom.value/8.5)).toLocaleString(HiveI18n.language)+'×';
    own('waveValue').textContent=wave.value+'%';own('focusValue').textContent=focus.value+'%';
    for(const el of [zoom,wave,focus]){
      track(el);el.setAttribute('aria-valuetext',el.previousElementSibling.textContent);
    }
    Lookout.refresh();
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
    // Pausing freezes both the emitter and the atmospheric distortion.
    if(playingLight)elapsedLight+=dt;
    if(!gpu)Lookout.aimSoftware(dt);
    if(nextPoint&&Math.max(scale,Lookout.magnification())<=8)identify(nextPoint);
    const locked=!nextPoint&&Lookout.acquired();
    if(aligned!==locked){aligned=locked;refresh=true}
    const target=aligned?+zoom.value:0;
    const diff=target-scale;
    if(diff){
      scale=reduced||Math.abs(diff)<.25?target:scale+diff*(1-Math.exp(-dt*7.5));refresh=true;
      Lookout.follow(current,scale,glass);
    }
    if(refresh)drawChart();
    if(lit&&playingLight){
      if(!gpu||glowPass?.failed)Lookout.refresh();
      else dirty=true;
    }
  }
  function open(point=Starlight.points[0]){
    if(!ready||active())return;
    if(activePanel())closePanel(false);
    zoom.value=90;scale=0;stamp=performance.now();lastFrame=0;
    identify(point);dialog.showModal();
    elapsedLight=elapsed;playLight(!reduced);
    layout();parameters();pending=requestAnimationFrame(frame);
  }
  function activePanel(){return !own('panel').hidden}
  function setScale(n){
    zoom.value=clamp(n,0,100);parameters()}
  function pan(dx,dy){
    if(nextPoint){nextPoint=null;choice.value=String(current.hip)}
    if(!aligned||Math.abs(scale-zoom.value)>1){
      // Interrupt an automatic approach at the actual camera field.
      scale=clamp(Lookout.magnification(),0,100);setScale(scale);
      Lookout.follow(current,scale,glass);
    }
    Lookout.rotate(dx,dy);
  }
  function save(){
    const out=layer(field.width,field.height);
    Lookout.capture(out);
    out.drawImage(field,0,0);
    out.canvas.toBlob(blob=>{
      if(!blob)return;
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);
      a.download='HiveMap-HIP-'+current.hip+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    });
  }
  function bind(){
    dialog=own('scope');field=own('constellations');chart=field.getContext('2d');
    choice=own('starChoice');zoom=own('starZoom');wave=own('starWave');focus=own('starFocus');
    for(const p of Starlight.points.filter(p=>p.name).sort((a,b)=>a.name.localeCompare(b.name,HiveI18n.language)))
      choice.add(new Option(title(p),String(p.hip)));
    choice.onchange=()=>{
      select(Starlight.byHip.get(+choice.value));
    };
    own('starVisit').onclick=()=>open();
    own('starSave').onclick=save;
    own('starPause').onclick=()=>playLight(!playingLight);
    own('starClose').onclick=()=>dialog.close();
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
      if(touches.size===2)pinch={span:span(),scale:+zoom.value};
    };
    function span(){
      const [a,b]=touches.values();return Math.max(3,Math.hypot(a[0]-b[0],a[1]-b[1]));
    }
    field.onpointermove=e=>{
      if(!touches.has(e.pointerId))return;
      if(touches.size===1){
        const [x,y]=touches.get(e.pointerId);
        if(pressed&&Math.hypot(e.clientX-pressed[0],e.clientY-pressed[1])<=5)return;
        pressed=null;
        pan(e.clientX-x,e.clientY-y);
      }
      touches.set(e.pointerId,[e.clientX,e.clientY]);
      if(touches.size===2)setScale(pinch.scale+8.5*Math.log2(span()/pinch.span));
    };
    field.onpointerup=e=>{
      touches.delete(e.pointerId);
      if(!pressed||Math.hypot(e.clientX-pressed[0],e.clientY-pressed[1])>9)return;
      let target,best=e.pointerType==='touch'?23:14;
      for(const {p,x,y} of Lookout.visible){
        const d=Math.hypot(x-e.clientX,y-e.clientY);
        if(d<best){target=p;best=d}
      }
      if(target){select(target);setScale(90)}
    };
    field.onlostpointercapture=e=>{touches.delete(e.pointerId);pressed=null};
    dialog.onkeydown=e=>{
      if(e.target.matches('input,select'))return;
      if(e.key==='+'||e.key==='=')setScale(+zoom.value+8);
      else if(e.key==='-')setScale(+zoom.value-8);
      else if(e.key.startsWith('Arrow')){
        const step=Math.min(innerWidth,innerHeight)*(e.shiftKey?.025:.12);
        pan(e.key==='ArrowRight'?-step:e.key==='ArrowLeft'?step:0,
          e.key==='ArrowUp'?step:e.key==='ArrowDown'?-step:0);
      }else return;
      e.preventDefault();
    };
    dialog.onclose=()=>{
      Lookout.releaseScope();
      Lookout.selectStar(current);
      cancelAnimationFrame(pending);touches.clear();pressed=null;
      field.width=field.height=1;glowPass?.release();glowPass=null;lit=false;nextPoint=null;dirty=true;
    };
    window.addEventListener('resize',()=>{if(active())layout()});
    dialog.addEventListener('wheel',e=>{if(e.target===field)e.preventDefault()},{passive:false});
  }
  function recover(){
    if(!active())return;
    aligned=false;
    glowPass?.release();glowPass=null;Lookout.follow(current,scale,glass);
    layout();
  }
  return {active,bind,recover,open:p=>{heldAt=performance.now();open(p)}};
})();
