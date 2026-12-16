'use strict';
const repository='https://github.com/nyronkeel/hivemap';
const supportURL='';
function projectInfo(){
  const link=(url,title)=>'<a target="_blank" rel="noopener noreferrer" href="'+url+'">'+tr(title)+'</a>';
  return '<section class="projectInfo">'+
    '<p>'+tr('Explore the flat Earth and neighboring worlds beyond the ice walls on an interactive 3D map. Watch day turn to night, track the weather and explore the night sky.')+'</p>'+
    '<p>'+tr('Hive Map is open source. You can copy, change, share and sell the original code under 0BSD. Maps, data and libraries have their own licenses.')+'</p>'+
    '<div>'+link(repository,'Project on GitHub')+link(repository+'#sources-and-licenses','View licenses')+'</div>'+
    '<h3>'+tr('Support the author')+'</h3>'+
    '<p>'+tr('I built Hive Map in Ukraine, where I live through the war and missile attacks. I currently have no income and I’m in debt. If you enjoy the map and are able to help, any donation supports me personally and helps me keep working on the project. Thank you.')+'</p>'+
    (supportURL?'<div class="support">'+link(supportURL,'Support the author')+'</div>':'')+
    '</section><hr>';
}
