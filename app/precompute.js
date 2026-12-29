'use strict';

// One short-lived worker, including in the standalone file:// edition.
// Only the small boundary samples cross to it. The completed mesh buffers
// return by ownership transfer, with no duplicate cell polygons attached.
function precomputeScene(zones,state){
  const {regionSize}=state;
  let worker,url,timer,resolve;
  state.ready=new Promise(done=>{resolve=done});
  function finish(result){
    if(!state.pending)return;
    clearTimeout(timer);
    worker?.terminate();
    if(url)URL.revokeObjectURL(url);
    if(result?.shells&&result?.cavern){
      const {shells,cavern}=result;
      for(const batch of shells.batches){
        batch.cell=Hive.cells[batch.owner];
        delete batch.owner;
      }
      state.shells=shells;state.cavern=cavern;
      state.regions=result.regions;
    }
    // Missing meshes are computed lazily by the same synchronous builders.
    state.pending=false;
    if(typeof dirty!=='undefined')dirty=true;
    resolve();
  }
  try{
    if(typeof Worker==='undefined'){finish();return state}
    const source=`'use strict';
      const contact=${contact},capRows=${capRows},shellAltitude=${shellAltitude};
      const shellShapes=new WeakMap();
      self.onmessage=({data})=>{
        const {cells,sites,slope,perimeter,span,centralRims}=data;
        ${Hive.offset}
        ${Hive.lift}
        ${Hive.wall}
        ${Hive.cliff}
        ${Hive.crest}
        const Hive={cells,sites,slope,perimeter,span,centralRims,lift,wall,cliff,crest,offset,lakes:data.lakes};
        ${shellProfile}
        ${shellShape}
        ${beltRims}
        ${innerCap}
        ${shellRecords}
        ${shellMesh}
        ${cavernMesh}
        ${waterPlanes}
        ${basinLevels}
        const regions=basinLevels(data.zones,span,data.regionSize,true);
        const shells=shellMesh(cells),cavern=cavernMesh();
        const buffers=[regions.buffer,shells.data.buffer,shells.indices.buffer,shells.elevation.buffer,shells.bounds.buffer,
                       shells.colony.buffer,cavern.vertices.buffer,cavern.indices.buffer,cavern.glass.buffer];
        for(const batch of shells.batches){
          batch.owner=batch.cell.id;
          delete batch.cell;
        }
        self.postMessage({shells,cavern,regions},buffers);
      };`;
    url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
    worker=new Worker(url,{name:'Hive Map geometry'});
    worker.onmessage=event=>finish(event.data);
    worker.onerror=event=>{event.preventDefault();finish()};
    worker.onmessageerror=()=>finish();
    timer=setTimeout(()=>finish(),6000);
    worker.postMessage({cells:Hive.cells,sites:Hive.sites,lakes:Hive.lakes,slope:Hive.slope,perimeter:Hive.perimeter,
                        span:Hive.span,centralRims:Hive.centralRims,zones,regionSize});
  }catch{finish()}
  return state;
}

// Generate terrain, clouds and both projection tables while images decode.
// Fallback uses the same deterministic functions in environments blocking Blob workers.
function prepareFields(linear=false){
  return new Promise((resolve,reject)=>{
    let url,worker,timer,done=false;
    const warmWeather=typeof simulatedWeather==='function'&&typeof meteo!=='undefined'&&
      typeof meteo?.prime==='function';
    function finish(fields){
      if(done)return;
      done=true;clearTimeout(timer);
      worker?.terminate();if(url)URL.revokeObjectURL(url);
      if(fields){
        ridgeData=fields.ridges;iceField=fields.shelf;
        if(warmWeather&&fields.weather)meteo.prime(fields.weather);
        resolve(fields);
      }else{
        try{resolve({noise:noiseVolume(true),...Carto.textureFields(linear)})}
        catch(error){reject(error)}
      }
    }
    try{
      if(typeof Worker==='undefined'){finish();return}
      const code=`'use strict';let ridgeData;const clamp=${clamp},ease01=${ease01};
        ${randomSeries}
        ${makeRidges}
        ${ridgesAt}
        ${makeGlacier}
        ${noiseVolume}
        ${createProjection}
        ${warmWeather?simulatedWeather:''}
        const ridges=makeRidges(),shelf=makeGlacier(),noise=noiseVolume(true);
        const {offsets,encoded}=createProjection(${OUTER_RATIO}).textureFields(${!!linear});
        const buffers=[ridges.buffer,shelf.buffer,noise.buffer,offsets.buffer,encoded.buffer];
        const weather=${warmWeather?'simulatedWeather()':'null'};
        if(weather)buffers.push(weather.bands.buffer,weather.wind.buffer);
        self.postMessage({ridges,shelf,noise,offsets,encoded,weather},buffers);`;
      url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
      worker=new Worker(url,{name:'Hive Map relief'});
      worker.onmessage=e=>finish(e.data);
      worker.onmessageerror=()=>finish();
      worker.onerror=e=>{e.preventDefault();finish()};
      timer=setTimeout(finish,5000);
    }catch{finish()}
  });
}
