'use strict';
// Exercise the real markup, SVGs, translations, fonts and stylesheet without
// restarting WebGL on every resize. Test input and flights separately.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const sizes=[
  [280,653],[320,568],[355,550],[360,640],[375,812],[384,708],[390,390],[412,744],[430,932],
  [540,540],[541,360],[568,320],[640,360],[667,375],[708,384],[740,360],[770,551],[771,551],
  [800,600],[844,390],[910,560],[960,540],[1024,768],[1180,706],[1280,720],
  [1366,768],[1531,900],[1920,1080],[3840,2160]
];
const locales=['en','ru','uk','fr','de','pl','es','pt'];
function inspect(){
  const failures=[],rect=n=>n.getBoundingClientRect();
  const shown=n=>rect(n).width&&getComputedStyle(n).visibility!=='hidden';
  const label=n=>n.id||n.dataset.mode||n.classList[0]||n.tagName;
  function check(areas,controls){
    const nodes=all(areas).filter(shown);
    nodes.forEach((n,i)=>{
      const r=rect(n);
      if(r.x<-.6||r.y<-.6||r.right>innerWidth+.6||r.bottom>innerHeight+.6)
        failures.push('outside viewport '+label(n));
      for(const m of nodes.slice(i+1)){
        const t=rect(m);
        if(Math.min(r.right,t.right)>Math.max(r.left,t.left)+1&&Math.min(r.bottom,t.bottom)>Math.max(r.top,t.top)+1)
          failures.push('overlap '+label(n)+' '+label(m));
      }
    });
    for(const n of all(controls).filter(shown)){
      if(n.scrollWidth>n.clientWidth+1)failures.push('overflow '+label(n));
    }
  }
  $('#detail').hidden=false;
  const map='h1,#modes,.actions,.clock,.toolbox,#compass,.movement .rail,#resetView,#cityCredit,';
  check(map+'#detail','#modes button,#detail,.clock,.playback,#when,#speed,.rail,.time');
  if(all('#modes svg').filter(shown).length!==5||!shown($('#compass')))failures.push('missing icon');
  $('#detail').hidden=true;
  $('#hiveNav').hidden=false;
  check(map+'#hiveNav','#hiveNav,#hiveNav button');
  $('#hiveNav').hidden=true;
  $('#lookout').hidden=false;
  document.body.classList.add('observing');
  const credit=$('#cityCredit'),clock=$('.clock'),tools=$('.lookTools');
  // Attribution arrives after observer setup. A font swap or a wrapped
  // credit can change the stack again without a viewport resize.
  for(const height of [null,0,24]){
    credit.hidden=height===null;
    credit.style.paddingBottom=(height||0)+'px';
    check('.lookTop>*,.lookTools,.clock,#cityCredit','.lookTop nav,.lookTools,.lookTop button,.lookTools button,#cityCredit');
    if(rect(clock).top-rect(tools).bottom<8)failures.push('observer clock gap');
    if(!credit.hidden&&rect(credit).top-rect(clock).bottom<6)failures.push('observer credit gap');
  }
  credit.style.removeProperty('padding-bottom');
  const buttons=all('.lookTools button').filter(shown);
  for(let i=1;i<buttons.length;i++){
    if(rect(buttons[i]).left-rect(buttons[i-1]).right<3)failures.push('observer button gap');
  }
  tools.hidden=true;
  $('#orlojTools').hidden=false;
  $('#message').textContent=tr('Hands aligned with the sky for the selected time');
  $('#message').hidden=false;
  check('.lookTop>*,#message,#orlojTools,.clock,#cityCredit','#orlojTools');
  $('#message').hidden=true;
  $('#orlojTools').hidden=true;
  tools.hidden=false;
  document.body.classList.remove('observing');
  $('#lookout').hidden=true;
  $('#scope').open=true;
  check('.scopeDock,.scopeTop>*','#scope .scopeTop,.scopeDock,#scope button,.scopeTools,.scopeTools label');
  if(shown($('#cityCredit')))failures.push('street caption in telescope');
  $('#scope').open=false;
  return failures;
}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME,args:['--disable-gpu']});
  try{
    const page=await browser.newPage({reducedMotion:'reduce'}),issues=[];
    page.on('pageerror',err=>issues.push(err.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url()),file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
      if(url.origin!=='http://127.0.0.1'||!file.startsWith(root+path.sep))return route.abort();
      if(file.endsWith('/app.js')){
        const src=fs.readFileSync(file,'utf8');
        assert.ok(src.includes('start().catch(showLoadError);'));
        return route.fulfill({contentType:'text/javascript',body:src.replace('start().catch(showLoadError);','setSpeed(900);clock();')});
      }
      if(/\/(city-data|channel-data)\.js$/.test(file))return route.fulfill({contentType:'text/javascript',body:''});
      return route.fulfill({path:file});
    });
    await page.clock.setFixedTime(new Date('2026-09-26T14:00:00Z'));
    for(const lang of locales){
      await page.goto('http://127.0.0.1/index.html?lang='+lang,{waitUntil:'domcontentloaded'});
      await page.evaluate(async()=>{
        $('#loading').hidden=true;
        $('#lookCoords').textContent='51.51° N, 120.28° W';
        $('#lookSun span').textContent='+29.8°';
        $('#lookMoon span').textContent='−51.6°';
        $('#lookConditions').textContent=tr('Cloud cover')+' · 100%';
        $('#lookModel').textContent=tr('GFS clouds ·')+' 2026-09-26 14:00 UTC';
        const previous=renderer,active=Lookout.active,clouds=o.clouds;
        const state={ready:9,errors:0};
        renderer={districts:{current:()=>({amount:1,D:5000,weather:{cloud:100,time:1}}),stats:()=>state}};
        o.clouds=1;
        cityHud({});
        if(!$('#cityState').textContent.includes('100%'))throw Error('missing map weather');
        Lookout.active=()=>true;
        cityHud({});
        if($('#cityState').textContent)throw Error('duplicate observer weather');
        state.errors=1;
        cityHud({});
        if(!$('#cityState').textContent||$('#cityRetry').hidden)throw Error('missing observer error');
        state.errors=0;
        cityHud({});
        renderer=previous;Lookout.active=active;o.clouds=clouds;
        $('#detailText').textContent=tr('Altitude ≈')+' 165,0 '+tr('km');
        $('#lower').textContent=tr('To the surface');
        for(const id of ['#cityCredit','#groundShortcut','#lower'])$(id).hidden=false;
        await document.fonts.ready;
      });
      for(const [width,height] of sizes){
        await page.setViewportSize({width,height});
        for(const failure of await page.evaluate(inspect))issues.push(lang+' '+width+'×'+height+' '+failure);
      }
    }
    assert.equal(issues.length,0,issues.slice(0,20).join('\n'));
    console.log('Layout OK',sizes.length,'viewports ×',locales.length,'languages');
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
